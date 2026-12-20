// panel.js — the Lyrics sheet and its Karaoke view (DOM). It follows whatever song the engine is playing (album, CD or mixtape), so a
// scratch, a reverse spin or the tonearm moving the needle moves the lyrics with the music: the position comes from the engine, never a clock.
//
//   const p = createLyricsPanel(deps); p.open({ karaoke }); p.close(); p.isOpen
// deps = {
//   getSong() -> { key, track: { id, title, artist, album, durationSec, file }, timeSec, canSeek } | null   (called every frame while open)
//   seek(sec)                       move the playhead (albums only; canSeek says when)
//   find(track) -> Promise<{ lyr, source, instrumental?, offline?, offlineSetting?, error? }>   (provider.findLyrics, bound)
//   vocals: { set(amount), canCut() -> '' | reason }                                            (vocal-cut.js, bound to the engine)
//   reduced() -> bool               reduced motion: no smooth scrolling
//   onOpenSettings?()               the "Turn on Find lyrics online" link
// }
import { lineAt, progressAt } from './lrc.js';
import { LEVELS } from './vocal-cut.js';
import { trapFocus } from '../ui/focus-trap.js';

const SOURCE_TEXT = {
  tag: "From the song's own tags",
  file: 'From the .lrc file next to the song',
  online: 'From LRCLIB, a free lyrics database',
  cache: 'From LRCLIB, saved on this phone',
};

function ensureCss() {
  if (typeof document === 'undefined' || document.getElementById('lyricsCss')) return;
  const l = document.createElement('link');
  l.id = 'lyricsCss'; l.rel = 'stylesheet'; l.href = new URL('./lyrics.css', import.meta.url).href;
  document.head.append(l);
}

export function createLyricsPanel(deps) {
  ensureCss();
  const root = document.createElement('div');
  root.className = 'ly-ov';
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Lyrics');
  root.innerHTML = `
    <div class="ly-head">
      <button type="button" class="ly-close" aria-label="Close lyrics">✕</button>
      <div class="ly-what"><div class="ly-title"></div><div class="ly-artist"></div></div>
      <button type="button" class="ly-kbtn" aria-pressed="false">Karaoke</button>
    </div>
    <div class="ly-body">
      <div class="ly-msg" role="status"></div>
      <ol class="ly-list"></ol>
      <div class="ly-kara" aria-live="off"><div class="ly-k1"><span></span></div><div class="ly-k2"><span></span></div></div>
    </div>
    <div class="ly-foot">
      <div class="ly-src"></div>
      <div class="ly-vocals" role="group" aria-label="Vocals">
        <span class="ly-vlabel">Vocals</span>
        <button type="button" data-v="on" aria-pressed="true">On</button>
        <button type="button" data-v="low" aria-pressed="false">Low</button>
        <button type="button" data-v="off" aria-pressed="false">Off</button>
      </div>
      <div class="ly-vnote"></div>
    </div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const list = $('.ly-list'), msg = $('.ly-msg'), kara = $('.ly-kara'), k1 = $('.ly-k1'), k2 = $('.ly-k2');
  const k1s = k1.firstElementChild, k2s = k2.firstElementChild;
  const kbtn = $('.ly-kbtn'), src = $('.ly-src'), vnote = $('.ly-vnote');

  let open = false, karaoke = false, raf = 0, release = null;
  let songKey = null, lyr = null, cur = -2, kcur = -2, tok = 0, vocals = 'on';

  const setVocals = (v) => {
    const why = deps.vocals && deps.vocals.canCut ? deps.vocals.canCut() : '';
    if (v !== 'on' && why) { vnote.textContent = why; v = 'on'; } else vnote.textContent = '';
    vocals = v;
    for (const b of root.querySelectorAll('.ly-vocals button')) b.setAttribute('aria-pressed', String(b.dataset.v === v));
    try { deps.vocals && deps.vocals.set(karaoke ? LEVELS[v] : 0); } catch { /* */ }
  };
  const setKaraoke = (on) => {
    karaoke = !!on;
    root.classList.toggle('karaoke', karaoke);
    kbtn.setAttribute('aria-pressed', String(karaoke));
    setVocals(vocals);          // the cut only applies inside Karaoke
    cur = kcur = -2;
  };

  const showMsg = (t) => { msg.textContent = t || ''; msg.hidden = !t; };

  function render(song) {
    $('.ly-title').textContent = (song && song.track.title) || 'Nothing playing';
    $('.ly-artist').textContent = (song && song.track.artist) || '';
    list.textContent = ''; k1s.textContent = ''; k2s.textContent = ''; k1s._l = k2s._l = undefined;
    cur = kcur = -2;
    root.classList.toggle('unsynced', !!(lyr && !lyr.synced));
    if (!lyr) return;
    const frag = document.createDocumentFragment();
    lyr.lines.forEach((l, i) => {
      const li = document.createElement('li');
      li.className = 'ly-line' + (l.text ? '' : ' gap');
      li.textContent = l.text || '♪';
      if (lyr.synced) li.dataset.i = String(i);
      frag.append(li);
    });
    list.append(frag);
  }

  async function load(song) {
    const my = ++tok;
    lyr = null; render(song); src.textContent = '';
    if (!song) { showMsg('Play a song to see its lyrics.'); return; }
    showMsg('Looking for lyrics…');
    let r;
    try { r = await deps.find(song.track); } catch (e) { r = { lyr: null, source: 'none', error: String(e) }; }
    if (my !== tok) return;
    lyr = r.lyr || null;
    render(song);
    if (lyr) {
      showMsg(lyr.synced ? '' : "These lyrics have no timing, so they won't follow the song.");
      src.textContent = SOURCE_TEXT[r.source] || '';
    } else if (r.instrumental) showMsg('This song is an instrumental.');
    else if (r.offlineSetting) showMsg('No lyrics are saved in this song. Turn on "Find lyrics online" in Settings to look them up.');
    else if (r.offline) showMsg('No lyrics are saved in this song, and the phone is offline.');
    else if (r.error) showMsg("Couldn't reach the lyrics service just now.");
    else showMsg('No lyrics found for this song.');
  }

  function karaokeLine(el, l, fill) {
    if (el._l !== l) {
      el._l = l;
      el.textContent = l ? (l.text || '♪') : '';
    }
    el.style.setProperty('--fill', `${Math.round(fill * 1000) / 10}%`);
  }

  function frame() {
    raf = 0;
    if (!open) return;
    const song = deps.getSong();
    const key = song ? song.key : null;
    if (key !== songKey) { songKey = key; load(song); }
    if (lyr && lyr.synced && song) {
      const t = song.timeSec;
      const i = lineAt(lyr, t);
      if (!karaoke && i !== cur) {
        const prev = list.querySelector('.ly-line.on'); if (prev) prev.classList.remove('on');
        const li = i >= 0 ? list.children[i] : null;
        if (li) {
          li.classList.add('on');
          try { li.scrollIntoView({ block: 'center', behavior: deps.reduced && deps.reduced() ? 'auto' : 'smooth' }); } catch { /* */ }
        }
        cur = i;
      }
      if (karaoke) {
        const p = progressAt(lyr, t);
        const idx = p.index;
        const l = idx >= 0 ? lyr.lines[idx] : null;
        const next = lyr.lines[idx + 1] || null;
        karaokeLine(k1s, l || lyr.lines[0], l ? p.fill : 0);
        karaokeLine(k2s, l ? next : lyr.lines[1] || null, 0);
        kcur = idx;
      }
    } else if (karaoke && lyr && !lyr.synced) {
      if (kcur !== -3) { k1s.textContent = ''; k2s.textContent = ''; k1s._l = k2s._l = undefined; kcur = -3; }
    }
    raf = requestAnimationFrame(frame);
  }

  // events
  $('.ly-close').addEventListener('click', () => api.close());
  kbtn.addEventListener('click', () => setKaraoke(!karaoke));
  for (const b of root.querySelectorAll('.ly-vocals button')) b.addEventListener('click', () => setVocals(b.dataset.v));
  list.addEventListener('click', (e) => {
    const li = e.target.closest && e.target.closest('.ly-line');
    if (!li || li.dataset.i == null || !lyr) return;
    const song = deps.getSong();
    if (!song || !song.canSeek) return;
    const l = lyr.lines[Number(li.dataset.i)];
    if (l && Number.isFinite(l.t)) deps.seek(Math.max(0, l.t - 0.15));
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); } });

  const api = {
    get isOpen() { return open; },
    get karaoke() { return karaoke; },
    get lyrics() { return lyr; },
    open(o = {}) {
      if (open) { if (o.karaoke != null) setKaraoke(o.karaoke); return; }
      open = true; root.hidden = false;
      songKey = undefined;
      setKaraoke(!!o.karaoke);
      release = trapFocus(root, { onEscape: () => api.close() });
      raf = requestAnimationFrame(frame);
    },
    close() {
      if (!open) return;
      open = false; root.hidden = true;
      if (raf) cancelAnimationFrame(raf); raf = 0;
      try { deps.vocals && deps.vocals.set(0); } catch { /* */ }   // leaving the sheet always gives the vocals back
      tok++;
      if (release) { const r = release; release = null; try { r(); } catch { /* */ } }
    },
    /** the song changed or its lyrics were edited: look again */
    refresh() { songKey = undefined; },
    destroy() { api.close(); root.remove(); },
    root,
  };
  return api;
}
