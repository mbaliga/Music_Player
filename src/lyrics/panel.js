// panel.js — the Lyrics sheet and its Karaoke view (DOM). It follows whatever song the engine is playing (album, CD or mixtape), so a
// scratch, a reverse spin or the tonearm moving the needle moves the lyrics with the music: the position comes from the engine, never a clock.
// It sits WITH the player: a glass sheet over it in portrait (the record shows through, blurred), beside it in landscape (the right half),
// with the song's progress under its title. Karaoke shows the line before, the current line filling word by word (accent text and a bar
// under each sung word, so it reads without colour), and the next two lines.
//
//   const p = createLyricsPanel(deps); p.open({ karaoke }); p.close(); p.isOpen
// deps = {
//   getSong() -> { key, track: { id, title, artist, album, durationSec, file }, timeSec, canSeek } | null   (called every frame while open)
//   nowPlaying?() -> { key, title, sub, note } | null   what plays when getSong() has nothing (the demo record, a station), so the sheet names it
//   seek(sec)                       move the playhead (albums only; canSeek says when)
//   find(track) -> Promise<{ lyr, source, instrumental?, offline?, offlineSetting?, error? }>   (provider.findLyrics, bound)
//   vocals: { set(amount), canCut() -> '' | reason }                                            (vocal-cut.js, bound to the engine)
//   reduced() -> bool               reduced motion: no smooth scrolling
//   onOpenSettings?()               the "Turn on Find lyrics online" link
//   transport?: { playing() -> bool, available() -> bool, toggle(), prev(), next() }   R6-08: Previous / Play-Pause / Next on the sheet, acting on whatever plays
// }
// The transport row sits in the foot, the turntable's keys (the CD player's look: hard keys, Play the wide accent key with its word, the
// lit key while it plays), so a singer can pause without closing the sheet. It is in both views and at every size.
import { lineAt, progressAt, karaokeSegments, segmentFills } from './lrc.js';
import { LEVELS } from './vocal-cut.js';
import { trapFocus } from '../ui/focus-trap.js';

// the turntable keys' glyphs (the same paths as src/cd-view.js CD_ICONS, copied so the sheet does not load the CD player)
const ICONS = { prev: 'M-16 -14H-11V14H-16ZM14 -14V14L-10 0Z', next: 'M16 -14H11V14H16ZM-14 -14V14L10 0Z', play: 'M-9 -12 L13 0 L-9 12 Z', pause: 'M-11 -12H-3V12H-11ZM3 -12H11V12H3Z' };
const KEY_SVG = (d) => `<svg class="ly-tk-ico" viewBox="-20 -20 40 40" width="22" height="22" aria-hidden="true" focusable="false"><path d="${d}" fill="currentColor"/></svg>`;
const clock = (sec) => { const n = Math.max(0, Math.floor(Number(sec) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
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
      <button type="button" class="ly-kbtn hy-tog" aria-pressed="false"><span class="ly-kname">Karaoke</span><span class="hy-disc" aria-hidden="true"><i></i></span></button>
    </div>
    <div class="ly-prog" aria-hidden="true"><div class="ly-bar"><i></i></div><span class="ly-time"></span></div>
    <div class="ly-body">
      <div class="ly-msg" role="status"></div>
      <ol class="ly-list"></ol>
      <div class="ly-kara" aria-live="off">
        <div class="ly-k0"><span></span></div>
        <div class="ly-k1"><span class="ly-words"></span></div>
        <div class="ly-k2"><span></span></div>
        <div class="ly-k3"><span></span></div>
      </div>
    </div>
    <div class="ly-foot">
      <div class="ly-trans" role="group" aria-label="Playback">
        <button type="button" class="ly-tk ly-prev" aria-label="Previous song">${KEY_SVG(ICONS.prev)}</button>
        <button type="button" class="ly-tk ly-play" aria-label="Play">${KEY_SVG(ICONS.play)}<span class="ly-tk-l">Play</span></button>
        <button type="button" class="ly-tk ly-next" aria-label="Next song">${KEY_SVG(ICONS.next)}</button>
      </div>
      <div class="ly-src"></div>
      <div class="ly-vocals">
        <span class="ly-vlabel" id="lyVocalsL">Vocals</span>
        <div class="hy-cells dense ly-vcells" role="radiogroup" aria-labelledby="lyVocalsL">
          <button type="button" class="hy-cell" role="radio" data-v="on" aria-checked="true"><span class="hy-cell-l">On</span></button>
          <button type="button" class="hy-cell" role="radio" data-v="low" aria-checked="false"><span class="hy-cell-l">Low</span></button>
          <button type="button" class="hy-cell" role="radio" data-v="off" aria-checked="false"><span class="hy-cell-l">Off</span></button>
        </div>
      </div>
      <div class="ly-vnote"></div>
    </div>`;
  document.body.append(root);
  const $ = (s) => root.querySelector(s);
  const list = $('.ly-list'), msg = $('.ly-msg'), kara = $('.ly-kara');
  const k0s = $('.ly-k0 span'), k1s = $('.ly-k1 span'), k2s = $('.ly-k2 span'), k3s = $('.ly-k3 span');
  const bar = $('.ly-bar i'), timeEl = $('.ly-time');
  const kbtn = $('.ly-kbtn'), src = $('.ly-src'), vnote = $('.ly-vnote');

  const tPlay = $('.ly-play'), tPrev = $('.ly-prev'), tNext = $('.ly-next');
  const tr = deps.transport || null;
  if (!tr) $('.ly-trans').hidden = true;
  let live = null, hasSong = null;
  const syncKeys = (song) => {   // set on change only (called every frame)
    const on = !!(tr && tr.playing());
    if (on !== live) {
      live = on;
      tPlay.querySelector('path').setAttribute('d', on ? ICONS.pause : ICONS.play);
      tPlay.querySelector('.ly-tk-l').textContent = on ? 'Pause' : 'Play';
      tPlay.setAttribute('aria-label', on ? 'Pause' : 'Play');
      tPlay.classList.toggle('live', on);
    }
    const can = !!(tr && (tr.available ? tr.available() : song));   // anything loaded can be paused and played, the demo record too
    if (can !== hasSong) { hasSong = can; for (const b of [tPlay, tPrev, tNext]) b.disabled = !can; }
  };
  let open = false, karaoke = false, raf = 0, release = null;
  let songKey = null, lyr = null, cur = -2, kcur = -2, tok = 0, vocals = 'on';

  const setVocals = (v) => {
    const why = deps.vocals && deps.vocals.canCut ? deps.vocals.canCut() : '';
    if (v !== 'on' && why) { vnote.textContent = why; v = 'on'; } else vnote.textContent = '';
    vocals = v;
    for (const b of root.querySelectorAll('.ly-vocals button')) { const on = b.dataset.v === v; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }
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

  // what plays when it is not a song with lyrics (the demo record, a station): deps.nowPlaying() -> { key, title, sub, note } | null (R7-07)
  const nowPlaying = () => { try { return (deps.nowPlaying && deps.nowPlaying()) || null; } catch { return null; } };
  let other = null;
  function render(song) {
    $('.ly-title').textContent = (song && song.track.title) || (other && other.title) || 'Nothing playing';
    $('.ly-artist').textContent = (song && song.track.artist) || (!song && other && other.sub) || '';
    list.textContent = ''; clearKaraoke();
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
    if (!song) { showMsg((other && other.note) || 'Play a song to see its lyrics.'); return; }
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

  function clearKaraoke() { for (const e of [k0s, k1s, k2s, k3s]) { e.textContent = ''; e._l = undefined; } k1s._segs = null; }
  // a plain karaoke line (the one before, the next two)
  function karaokeLine(el, l) {
    if (el._l === l) return;
    el._l = l;
    el.textContent = l ? (l.text || '♪') : '';
  }
  // the current line: one span a word (or timed syllable), each filled as far as it is sung
  function karaokeNow(l, fill) {
    if (k1s._l !== l) {
      k1s._l = l;
      const segs = l && l.text ? karaokeSegments(l) : [];
      k1s.textContent = '';
      if (!l) k1s._segs = null;
      else if (!segs.length) { k1s.textContent = '♪'; k1s._segs = null; }
      else {
        k1s._segs = segs.map((t) => { const w = document.createElement('span'); w.className = 'ly-w'; w.textContent = t; k1s.append(w); return w; });
        k1s._text = segs;
      }
      k1s._f = null;
    }
    if (!k1s._segs) return;
    const f = segmentFills(k1s._text, fill);
    f.forEach((x, i) => {
      const r = Math.round(x * 1000) / 10;
      if (k1s._f && k1s._f[i] === r) return;
      const w = k1s._segs[i];
      w.style.setProperty('--w', `${r}%`);
      w.classList.toggle('sung', r >= 100); w.classList.toggle('now', r > 0 && r < 100);
    });
    k1s._f = f.map((x) => Math.round(x * 1000) / 10);
  }

  function frame() {
    raf = 0;
    if (!open) return;
    const song = deps.getSong();
    const np = song ? null : nowPlaying();
    const key = song ? song.key : np ? 'now:' + np.key : null;
    if (key !== songKey) { songKey = key; other = np; load(song); }
    syncKeys(song);
    if (song) {   // the song's progress under its title: the sheet sits with the player
      const T = Number(song.track && song.track.durationSec) || 0, t = Math.max(0, Number(song.timeSec) || 0);
      const k = T > 0 ? Math.min(1, t / T) : 0;
      bar.style.transform = `scaleX(${Math.round(k * 1000) / 1000})`;
      const tt = T > 0 ? `${clock(t)} / ${clock(T)}` : clock(t);
      if (timeEl.textContent !== tt) timeEl.textContent = tt;
    } else if (timeEl.textContent) { timeEl.textContent = ''; bar.style.transform = 'scaleX(0)'; }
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
        const idx = p.index, at = idx >= 0 ? idx : 0;   // before the first line: the first line waits, unfilled
        karaokeLine(k0s, idx > 0 ? lyr.lines[idx - 1] : null);
        karaokeNow(lyr.lines[at] || null, idx >= 0 ? p.fill : 0);
        karaokeLine(k2s, lyr.lines[at + 1] || null);
        karaokeLine(k3s, lyr.lines[at + 2] || null);
        kcur = idx;
      }
    } else if (karaoke && lyr && !lyr.synced) {
      if (kcur !== -3) { clearKaraoke(); kcur = -3; }
    }
    raf = requestAnimationFrame(frame);
  }

  // events
  $('.ly-close').addEventListener('click', () => api.close());
  if (tr) {
    tPlay.addEventListener('click', () => { try { tr.toggle(); } catch { /* */ } });
    tPrev.addEventListener('click', () => { try { tr.prev(); } catch { /* */ } });
    tNext.addEventListener('click', () => { try { tr.next(); } catch { /* */ } });
  }
  kbtn.addEventListener('click', () => setKaraoke(!karaoke));
  for (const b of root.querySelectorAll('.ly-vocals button')) b.addEventListener('click', () => setVocals(b.dataset.v));
  $('.ly-vcells').addEventListener('keydown', (e) => {   // a radiogroup: the arrows move the choice
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const order = ['on', 'low', 'off'], v = order[(order.indexOf(vocals) + d + order.length) % order.length];
    setVocals(v);
    const b = root.querySelector(`.ly-vocals button[aria-checked="true"]`); if (b) b.focus();
  });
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
      songKey = undefined; live = null; hasSong = null;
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
