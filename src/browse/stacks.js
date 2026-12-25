// stacks.js — the Library home: your music as three stacks you can pick up (the owner's design: "home is stacks — vinyls / mixtapes /
// all songs; a back button always returns to the stacks"). Records are the top few album covers in a loose pile, Mixtapes the top few tapes
// in their jackets, Songs a short fan of song cards. Tap a stack to open it. Back from Albums, Songs or Mixtapes comes here.
//
// Every stack is drawn as its object even when it is empty (review R1-14): blank record sleeves with a disc peeking out, an unwritten
// cassette jacket that reads "Make your first tape", and song cards with no words on them yet. With no music at all the home has ONE
// action under the stacks: find the music.
//
//   const home = mountStacks(host, { records: () => albums, recordArt(album) -> Node, tapes: () => [{ cfg, name }], tapeArt(tape) -> Node,
//                                    songCount: () => n, songs: () => [{ title, artist }], go(sectionId), scan?(), scanLabel?,
//                                    playing?() -> { track: { title, artist, album, albumArtist, coverUrl? }, now: bool } | null })
//   home.refresh()
//
// The Songs stack's top card is the song that is playing, or the one that played last (`playing`), named with its album's art: the
// embedded cover, else the album's own label colours (the same art the Songs grid and the record label wear). Every song card wears its
// album's art the same way (review R3-11). Without `playing` the top card is the first song.
import { pileOffsets } from './stacks-layout.js';
import { albumKeyOf, albumArtMap, tileArtCss } from '../songs/songs-model.js';

export const EMPTY_TAPE_NAME = 'Make your first tape';

/** Whether the shell says a song is playing now: an album (vinyl, CD, Right now) or a tape, as its mini bar would show it (src/shell/nav.js). */
export function playingNow(doc) {
  try { const s = doc && doc.getElementById ? doc.getElementById('shell') : null; const v = s && s.dataset ? s.dataset.nowPlaying : ''; return v === 'album' || v === 'mixtape'; } catch { return false; }
}
export const SONG_CARDS = 3;

/** What each stack shows, from the counts alone (pure: the copy and the number of placeholder cards). */
export function stackPlan({ albums = 0, tapes = 0, songs = 0, shownSongs = 0 } = {}) {
  const plural = (k, one, many) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;
  return {
    records: { sub: albums ? plural(albums, 'album', 'albums') : 'No albums yet', blanks: albums ? 0 : 3 },
    tapes: { sub: tapes ? plural(tapes, 'tape', 'tapes') : 'No tapes yet', emptyJacket: !tapes },
    songs: { sub: songs ? plural(songs, 'song', 'songs') : 'No songs yet', blanks: Math.max(0, SONG_CARDS - Math.min(SONG_CARDS, shownSongs)) },
    action: songs ? null : 'scan',
  };
}

export function mountStacks(host, deps) {
  const d = host.ownerDocument;
  const el = (tag, cls, ...kids) => { const e = d.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e; };
  const root = el('div', 'stk-home');
  const list = el('div', 'stk-list'); list.setAttribute('role', 'list');
  const cta = el('div', 'stk-cta'); cta.hidden = true;
  root.append(list, cta);
  host.append(root);

  function stack(id, title, sub, cards, section) {
    const pile = el('span', 'stk-pile stk-' + id); pile.setAttribute('aria-hidden', 'true');
    const offs = pileOffsets(cards.length);
    cards.forEach((c, i) => {
      const card = el('span', 'stk-card', c);
      const o = offs[i];
      card.style.transform = `translate(${o.x}%, ${o.y}%) rotate(${o.rot}deg)`;
      card.style.zIndex = String(10 + i);
      pile.append(card);
    });
    const b = el('button', 'stk', pile, el('span', 'stk-text', el('span', 'stk-title', title), el('span', 'stk-sub', sub)));
    b.type = 'button'; b.dataset.section = section; b.setAttribute('aria-label', `${title}, ${sub}`);
    b.addEventListener('click', () => deps.go(section));
    const li = el('div', 'stk-item', b); li.setAttribute('role', 'listitem');
    return li;
  }

  // the empty objects: a blank sleeve (with the record peeking out of the top one), a song card with rule lines for words
  const sleeve = (top) => el('span', 'stk-sleeve', top ? el('i', 'stk-disc') : null, el('i', 'stk-face'));   // the disc first: the sleeve's face is drawn over it
  const songCard = (s, arts, when = '', recs = []) => {
    // the song's album as the Records stack draws it (its cover, the same object), else its embedded art or the album's label colours
    const album = s && s.id != null ? recs.find((a) => Array.isArray(a.tracks) && a.tracks.some((t) => t && t.id === s.id)) : null;
    let cover = null; if (album) { try { cover = deps.recordArt(album); } catch { cover = null; } }
    const k = albumKeyOf(s), bg = cover ? '' : tileArtCss(k ? arts.get(k) : null);
    const art = el('i', 'stk-song-art' + (cover || bg ? '' : ' stk-note'), cover);
    if (bg && art.style) art.style.background = bg;
    const head = el('span', 'stk-song-head', art, when ? el('em', 'stk-song-when', when) : null);
    return el('span', 'stk-song' + (when ? ' stk-song-now' : ''), head, el('b', null, s.title || 'Untitled'), el('small', null, s.artist || ''));
  };
  const blankSong = () => el('span', 'stk-song stk-song-blank', el('i', 'stk-note'), el('i', 'stk-rule'), el('i', 'stk-rule stk-rule-short'));

  function refresh() {
    const recs = (deps.records() || []).filter((a) => !a.builtin);
    const tapes = deps.tapes() || [];
    const n = deps.songCount();
    // the top song card is what is playing (or played last), then the library's first songs under it, never the same song twice
    let np = null; try { np = typeof deps.playing === 'function' ? deps.playing() : null; } catch { np = null; }
    const top = np && np.track && np.track.title ? np.track : null;
    // "Playing" whenever its song plays, whatever plays it (R4-15): the caller's own word, or the shell's (#shell[data-now-playing], what
    // the mini bar shows: vinyl, CD, Right now and tapes are "album" / "mixtape"; a radio show is not this song)
    const live = !!(np && np.now) || playingNow(d);
    const when = live ? 'Playing' : 'Last played';
    const same = (a, b) => !!a && !!b && (a.id != null && b.id != null ? a.id === b.id : a.title === b.title && a.artist === b.artist);
    const songs = [...(top ? [top] : []), ...(deps.songs() || []).filter((t) => !same(t, top))].slice(0, SONG_CARDS);
    const arts = albumArtMap(songs);
    const plan = stackPlan({ albums: recs.length, tapes: tapes.length, songs: n, shownSongs: songs.length });

    const recCards = recs.length ? recs.slice(0, 4).reverse().map((a) => deps.recordArt(a)) : Array.from({ length: plan.records.blanks }, (_, i) => sleeve(i === plan.records.blanks - 1));
    let tapeCards = tapes.slice(0, 3).reverse().map((t) => deps.tapeArt(t));
    if (plan.tapes.emptyJacket) { let j = null; try { j = deps.tapeArt({ cfg: {}, name: EMPTY_TAPE_NAME }); } catch { j = null; } tapeCards = [j || el('span', 'stk-jacket-blank', EMPTY_TAPE_NAME)]; }
    const songCards = [...Array.from({ length: plan.songs.blanks }, blankSong),
      ...songs.slice().reverse().map((t) => songCard(t, arts, t === top ? when : '', recs))];

    list.replaceChildren(
      stack('records', 'Records', plan.records.sub, recCards, 'albums'),
      stack('tapes', 'Mixtapes', plan.tapes.sub, tapeCards, 'mixtapes'),
      stack('songs', 'Songs', plan.songs.sub, songCards, 'songs'),
    );
    if (top) { const sb = root.querySelector('.stk-songs')?.closest?.('.stk'); if (sb) sb.setAttribute('aria-label', `Songs, ${plan.songs.sub}. ${when}: ${top.title}${top.artist ? ' by ' + top.artist : ''}`); }
    root.dataset.empty = plan.action ? '1' : '0';
    root.querySelector('.stk-tapes')?.classList.toggle('stk-unwritten', plan.tapes.emptyJacket);
    root.querySelector('.stk-records')?.classList.toggle('stk-blank', !recs.length);
    // one clear action when there is nothing to stack yet
    const want = plan.action === 'scan' && typeof deps.scan === 'function';
    cta.hidden = !want;
    if (want && !cta.firstChild) {
      const b = el('button', 'stk-scan', deps.scanLabel || 'Find my music'); b.type = 'button';
      b.addEventListener('click', () => deps.scan());
      cta.append(b, el('p', 'stk-cta-note', 'Your albums, tapes and songs stack up here.'));
    }
  }
  refresh();
  // what plays changed while the home is on screen: the top card follows (a hidden home refreshes when it is shown)
  const shellEl = d.getElementById ? d.getElementById('shell') : null;
  const onNp = () => { if (root.isConnected && root.getClientRects && root.getClientRects().length) refresh(); };
  if (shellEl && shellEl.addEventListener) shellEl.addEventListener('rt-nowplaying', onNp);
  return { refresh, el: root };
}
