// ─────────────────────────────────────────────────────────────────────────────
// library.js — the turntable's zoom-out LIBRARY: a coverflow of album covers, the
// album title / meta, the track list below, and a slim toolbar (scan, filter,
// sort). Ported from the prototype's #lib / #flow / .cv / #slot / #meta / #tracks.
// Contract and numbers: docs/TURNTABLE_LIBRARY.md.
//
//   const lib = mountTurntableLibrary(container, deps)
//   lib.setAlbums(albums) · setNowPlaying({albumId, trackIndex}) · focus(i, {animate})
//   lib.getFocus() · setOpacity(o) · show() · hide() · getSlotRect() · layout({width,height,portrait})
//   lib.on('focus' | 'selectTrack' | 'tapCover' | 'scan' | 'filter' | 'sort' | 'makeTape' | 'trackMenu', fn) -> off()
//     trackMenu(albumId, trackIndex): a track on the sleeve's back or under the carousel was held (or right-clicked): its menu (R5-04)
//   lib.destroy()
//
// Library text (titles, artists) is untrusted: everything reaches the DOM through
// textContent / setAttribute, never innerHTML.
// ─────────────────────────────────────────────────────────────────────────────
import {
  libraryLayout, coverPose, visibleRange, POOL_SIZE, LIB_KNOBS, dragFocus, flingTarget, easeStep, wheelStep, keyStep,
  formatDuration, totalDuration, clipText, pad2, builtinTestPressing, isBuiltinAlbum, clampIndex, fanShift, isRing, wrapIndex, nearestTurn, ringOpacity, ringRange, sleeveColumns, BOTTOM_KEEP, FOOT_H,
} from './library-layout.js';
import { allowsGesture as guardAllows } from '../devicemode/guard.js';
import { attachLongPress } from '../shell/song-menu.js';                 // a held track: its menu (R5-04)   // device mode: frozen gestures while locked (docs/DEVICE_MODE.md)
import { createCoverCache, coverPixelSize, revokeCoverUrl, isTrackedCoverUrl, paintCover, specForAlbum } from './covers.js';

export {
  albumsToCoverflow, builtinTestPressing, libraryLayout, isBuiltinAlbum, TEST_PRESSING_ID, LIB_KNOBS,
} from './library-layout.js';
export { coverBlobUrl, revokeCoverUrl, revokeAllCoverUrls, downscaleCoverUrl, hashSeed } from './covers.js';

export const FILTERS = Object.freeze(['all', 'vinyl', 'cd']);
export const SORTS = Object.freeze(['artist', 'album', 'genre', 'colour']);
const FILTER_LABEL = { all: 'All', vinyl: 'Vinyl', cd: 'CD' };
const SORT_LABEL = { artist: 'Artist', album: 'Album', genre: 'Genre', colour: 'Colour' };
const FLIP_SWIPE_PX = 28;   // a swipe this far up or down on the centre cover (or the back's header) turns the sleeve
const FLIP_MS = 380;        // the turn: quick (the owner finds slow state animations heavy); reduced motion turns it at once
const EVENTS = ['focus', 'selectTrack', 'tapCover', 'scan', 'filter', 'sort', 'makeTape', 'trackMenu'];

let uid = 0;

export function mountTurntableLibrary(container, deps = {}) {
  const doc = deps.document || container.ownerDocument || document;
  const win = deps.window || doc.defaultView || globalThis;
  const raf = deps.raf || ((f) => win.requestAnimationFrame(f));
  const caf = deps.caf || ((h) => win.cancelAnimationFrame(h));
  const now = deps.now || (() => (win.performance ? win.performance.now() : Date.now()));
  const id = ++uid;
  const K = LIB_KNOBS;

  if (deps.injectCss !== false) ensureStylesheet(doc, deps.cssUrl);

  // ── DOM ────────────────────────────────────────────────────────────────────
  const el = (tag, cls, parent) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };
  const root = el('div', 'tl-lib');
  root.setAttribute('role', 'region'); root.setAttribute('aria-label', 'Records');
  root.style.opacity = '0'; root.style.pointerEvents = 'none';

  const scroll = el('div', 'tl-scroll', root);
  const bar = el('div', 'tl-bar', scroll);
  bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Library controls');
  // one row: Scan and ONE "Sort and filter" key (as Songs has it, R2-09); the filter and the sort open under it, each on its own line
  const row1 = el('div', 'tl-row tl-row1', bar);
  const scanBtn = chip(row1, 'tl-scan', null);
  const toolKey = el('button', 'tl-toolkey', row1); toolKey.setAttribute('type', 'button'); toolKey.setAttribute('aria-expanded', 'false');
  toolKey.setAttribute('data-form', 'more'); toolKey.setAttribute('data-hy-act', 'share'); toolKey.setAttribute('data-hy-ways', '2');   // two ways out: Sort and Filter
  const toolLbl = el('span', 'tl-toollbl', toolKey); toolLbl.textContent = 'Sort and filter';   // its icon (three narrowing bars) and the "a filter is on" mark are CSS
  toolKey.__tl = { kind: 'tools' };
  const tools = el('div', 'tl-tools', bar); tools.hidden = true; tools.id = 'tl-tools-' + id; toolKey.setAttribute('aria-controls', tools.id);
  const row2 = el('div', 'tl-row tl-row2', tools), row3 = el('div', 'tl-row tl-row3', tools);
  const scanLong = el('span', 'tl-long', scanBtn.pill); scanLong.textContent = (deps.scanLabel && deps.scanLabel.long) || 'Scan music folder';
  const scanShort = el('span', 'tl-short', scanBtn.pill); scanShort.textContent = (deps.scanLabel && deps.scanLabel.short) || 'Scan';
  const filterGrp = el('div', 'tl-grp', row2); filterGrp.setAttribute('role', 'group'); filterGrp.setAttribute('aria-label', 'Show');
  const sortGrp = el('div', 'tl-grp', row3); sortGrp.setAttribute('role', 'group'); sortGrp.setAttribute('aria-label', 'Sort by');
  const sortLbl = el('span', 'tl-lbl', sortGrp); sortLbl.textContent = 'Sort'; sortLbl.setAttribute('aria-hidden', 'true');
  const filterBtns = {}, sortBtns = {};
  for (const f of FILTERS) { const b = chip(filterGrp, 'tl-f', FILTER_LABEL[f]); b.btn.__tl = { kind: 'filter', v: f }; filterBtns[f] = b; }
  for (const s of SORTS) { const b = chip(sortGrp, 'tl-s', SORT_LABEL[s]); b.btn.__tl = { kind: 'sort', v: s }; sortBtns[s] = b; }
  scanBtn.btn.__tl = { kind: 'scan' };

  const flow = el('div', 'tl-flow', scroll);
  flow.setAttribute('data-lock-surface', '');
  flow.setAttribute('role', 'listbox'); flow.setAttribute('aria-label', 'Albums'); flow.setAttribute('tabindex', '0');
  const slot = el('div', 'tl-slot', flow); slot.setAttribute('aria-hidden', 'true');
  // the empty library (R2-14): one line on what Runout does with your music, the Scan key as the one primary action (the toolbar's own Scan
  // chip, set out as a full key under the line by library.css), and the demo record as the quieter second choice
  const hint = el('p', 'tl-hint', scroll);
  const hintLead = el('span', 'tl-hint-lead', hint);
  hintLead.textContent = 'Runout turns your albums into records to put on the platter, scratch and make tapes from. ';
  const hintText = el('span', 'tl-hint-how', hint);
  hintText.textContent = (deps.scanLabel && deps.scanLabel.hint) || 'Scan your music folder to play your own music.'; hint.__tl = { kind: 'scan' };
  const meta = el('div', 'tl-meta', scroll);
  const titleEl = el('div', 'tl-title', meta), subEl = el('div', 'tl-sub', meta);
  const playAlb = el('button', 'tl-playalb', meta); playAlb.setAttribute('type', 'button');
  playAlb.textContent = 'Play album';   // the play triangle is CSS (::before): no markup but text from this module
  const tapeBtn = el('button', 'tl-maketape', meta); tapeBtn.setAttribute('type', 'button'); tapeBtn.setAttribute('data-hy-act', 'join'); tapeBtn.textContent = 'Make tape';   // the same words as Songs' key; its aria-label names the album   // one tap: this album becomes a mixtape
  // the third key: turn the sleeve over (a swipe up or down on the centre cover does the same; this is its named key, for TalkBack and keyboards)
  const flipBtn = el('button', 'tl-flip', meta); flipBtn.setAttribute('type', 'button'); flipBtn.setAttribute('aria-expanded', 'false');
  flipBtn.title = 'Tracklist: turn the sleeve over';
  // R3-04 (portrait): under the keys, the centred record's first tracks, each a tap to play it, as many as the height holds (the Nov spec: "the
  // track list sits below ... mostly visible in portrait"); the whole printed tracklist stays on the sleeve's back, and when the record has
  // more tracks than fit, the last line says so and turns the sleeve over. Its rows are this list's own (never the sleeve's).
  const peek = el('ol', 'tl-peek', scroll);
  peek.setAttribute('role', 'listbox'); peek.setAttribute('data-lock-surface', '');
  const peekRows = [];
  // a short record (a CD of three tracks) leaves room under its tracks: the next records on the shelf stand there, the artist's own first, each a
  // tap to bring it to the centre of the carousel, so the screen under a short record is not an empty band either
  const also = el('div', 'tl-also', scroll); also.hidden = true;
  const alsoHead = el('p', 'tl-also-h', also);
  const alsoList = el('ul', 'tl-also-l', also); alsoList.setAttribute('role', 'list');
  const alsoRows = [];
  scroll.insertBefore(hint, null);   // after the title and its keys: in portrait it flows there as its own line (library.css)
  const foot = el('div', 'tl-foot', scroll);                         // "50 songs · last scan 3 min ago" (setScanInfo)

  // ── the sleeve: the tracklist is printed on the BACK of the cover (the owner's spec: never floating beside it). Turning it over lifts the
  // centre cover out of the fan and flips it in 3D to its back, larger, so the print can be read and each track tapped.
  const sleeve = el('div', 'tl-sleeve', root); sleeve.hidden = true;
  const scrim = el('div', 'tl-scrim', sleeve); scrim.setAttribute('aria-hidden', 'true');
  const card = el('div', 'tl-card', sleeve);
  const turnable = el('div', 'tl-turnable', card);
  const front = el('div', 'tl-face tl-front', turnable); front.setAttribute('aria-hidden', 'true');
  const back = el('div', 'tl-face tl-back', turnable);
  back.setAttribute('role', 'group');
  const bhead = el('div', 'tl-bhead', back);                         // a swipe on the printed header turns the sleeve back (the list itself scrolls)
  const btitle = el('div', 'tl-btitle', bhead), bline = el('div', 'tl-bline', bhead);
  // the artist and the sleeve's small print (format, speed, running time) share the line under the title, so the tracks get the room (R3-15)
  const bartist = el('span', 'tl-bartist', bline), bfoot = el('span', 'tl-bfoot', bline);
  const turnBtn = el('button', 'tl-turn', bhead); turnBtn.setAttribute('type', 'button'); turnBtn.setAttribute('aria-label', 'Turn the sleeve back to the cover');
  turnBtn.title = 'Turn back to the cover';
  const list = el('ol', 'tl-tracks', back);
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Tracks'); list.setAttribute('data-lock-surface', '');
  // R4-09: what a printed sleeve back carries besides the tracklist: under a short list, a panel of the record's own picture (washed into the
  // board, as a back reproduces a photo from the front), and along the foot the pressing's small print and a barcode. The panel takes only the
  // room the tracks leave (none on a long album, whose list scrolls); it is decoration, out of the accessibility tree.
  const bpic = el('div', 'tl-bpic', back); bpic.setAttribute('aria-hidden', 'true');
  const bprint = el('div', 'tl-bprint', back); bprint.setAttribute('aria-hidden', 'true');
  const bprintT = el('span', 'tl-bprint-t', bprint); el('i', 'tl-bcode', bprint);
  const pick = el('div', 'tl-pick', root); pick.setAttribute('role', 'status'); pick.hidden = true;   // first-run nudge (setPickHint)

  // covers: a fixed pool of nodes; the node for position v (an album index on a line, a place on the ring) = pool[v mod POOL_SIZE]
  const pool = [];
  for (let p = 0; p < POOL_SIZE; p++) {
    const n = el('div', 'tl-cv', flow);
    n.setAttribute('role', 'option'); n.setAttribute('id', `tl-cv-${id}-${p}`);
    n.style.visibility = 'hidden';
    const sp = el('i', 'tl-sp', n), gl = el('i', 'tl-gl', n), bd = el('span', 'tl-bd', n), sh = el('i', 'tl-sh', n);
    // the caption on the cover (the carousel reference): the album and artist over a soft scrim, shown on the centre cover when the art is a real picture
    const cap = el('span', 'tl-cap', n), capT = el('b', null, cap), capA = el('small', null, cap);
    sp.setAttribute('aria-hidden', 'true'); gl.setAttribute('aria-hidden', 'true'); bd.setAttribute('aria-hidden', 'true'); sh.setAttribute('aria-hidden', 'true'); cap.setAttribute('aria-hidden', 'true');
    const nd = { el: n, bd, sh, capT, capA, canvas: null, idx: -1, lt: '', lz: -1, ls: -1, lo: -1, lv: false, lcd: null, cur: undefined, p };
    n.__tl = { kind: 'cv', nd };
    pool.push(nd);
  }
  container.appendChild(root);

  // ── state ──────────────────────────────────────────────────────────────────
  let albums = [], n = 0;
  let focusPos = 0, target = 0, settledIdx = 0, shownIdx = -1;
  let L = libraryLayout({ width: 360, height: 640 }), laidOut = false, cs = L.cs, pxSize = 256;
  let opacity = 0, shown = true, live = false, destroyed = false;
  let nowPlaying = null, filterState = 'all', sortState = 'artist';
  let rafH = 0, lastT = 0, drag = null, wheelTimer = 0, ro = null, mql = null;
  const pose = { x: 0, rot: 0, scale: 1, z: 0, shade: 0, opacity: 1 };
  let slotT = '';
  // the record in front, and where record k stands nearest the focus: on a ring (src/turntable/library-layout.js isRing) the focus runs on round
  // the shelf, so a record's index is the focus wrapped; on a line (one or two records) it is clamped to the ends
  const ring = () => isRing(n);
  const curIdx = () => (ring() ? wrapIndex(Math.round(focusPos), n) : clampIndex(Math.round(focusPos), n));
  const toward = (k) => (ring() ? nearestTurn(k, focusPos, n) : k);
  const handlers = Object.create(null);
  for (const e of EVENTS) handlers[e] = [];
  const rows = [];

  const cache = createCoverCache({
    makeCanvas: () => doc.createElement('canvas'),
    loadImage: deps.loadImage,
    onChange: () => {},
  });

  function emit(ev, ...args) {
    const hs = handlers[ev]; if (!hs || !hs.length) return;
    for (const h of hs.slice()) { try { h(...args); } catch (err) { (win.console || console).error(err); } }
  }
  const reduced = () => !!(mql && mql.matches);
  try { mql = (deps.matchMedia || win.matchMedia || null) && (deps.matchMedia || win.matchMedia.bind(win))('(prefers-reduced-motion: reduce)'); } catch { mql = null; }

  // ── toolbar ────────────────────────────────────────────────────────────────
  function chip(parent, cls, label) {
    const btn = el('button', 'tl-chip ' + cls, parent); btn.setAttribute('type', 'button');
    const pill = el('span', 'tl-pill', btn);
    if (label) pill.textContent = label;
    return { btn, pill };
  }
  function paintChips() {
    for (const f of FILTERS) filterBtns[f].btn.setAttribute('aria-pressed', String(f === filterState));
    for (const s of SORTS) sortBtns[s].btn.setAttribute('aria-pressed', String(s === sortState));
    toolKey.setAttribute('data-active', String(filterState !== 'all'));   // a filter is on while the panel is shut: the key carries a mark (a shape, not a colour)
  }
  function openTools(open) { tools.hidden = !open; toolKey.setAttribute('aria-expanded', String(!!open)); }
  paintChips();
  function onBarClick(e) {
    if (!may('library-chip')) return;
    const o = ownerOf(e.target, root);
    if (!o || !o.__tl) return;
    const t = o.__tl;
    if (t.kind === 'scan') emit('scan');
    else if (t.kind === 'tools') openTools(tools.hidden);
    else if (t.kind === 'filter') { filterState = t.v; paintChips(); emit('filter', t.v); }
    else if (t.kind === 'sort') { sortState = t.v; paintChips(); emit('sort', t.v); }
  }
  bar.addEventListener('click', onBarClick);
  hint.addEventListener('click', () => { if (may('library-chip')) emit('scan'); });   // the line says how; a tap on it does it too (the key is the named control)
  tapeBtn.addEventListener('click', (e) => { e.stopPropagation(); const a = albums[shownIdx]; if (a && live_() && may('track-row')) emit('makeTape', a.id); });
  playAlb.addEventListener('click', (e) => { e.stopPropagation(); const a = albums[shownIdx]; if (a && live_() && may('track-row')) emit('tapCover', a.id); });

  // ── album display (title / meta / tracks) ──────────────────────────────────
  function rowAt(i) {
    let r = rows[i];
    if (r) return r;
    const li = el('li', 'tl-trk'); li.setAttribute('role', 'option'); li.setAttribute('tabindex', '-1');
    const num = el('span', 'n', li), t = el('span', 't', li), d = el('span', 'd', li);
    num.setAttribute('aria-hidden', 'true');
    li.__tl = { kind: 'row', i };
    r = { li, num, t, d, on: false };
    rows[i] = r; return r;
  }
  function renderAlbum(k) {
    if (flipped) closeSleeve(false);                       // another album came round: the sleeve in hand goes back into the fan
    shownIdx = k;
    const a = albums[k];
    if (!a) { titleEl.textContent = ''; subEl.textContent = ''; playAlb.hidden = true; tapeBtn.hidden = true; flipBtn.hidden = true; setRowCount(0); return; }
    playAlb.hidden = isBuiltinAlbum(a); tapeBtn.hidden = isBuiltinAlbum(a); flipBtn.hidden = isBuiltinAlbum(a);   // the demo has no sleeve to turn: its one track is the record
    flipBtn.setAttribute('aria-label', `Tracklist: turn the sleeve of ${clipText(a.title, 80)} over`);
    btitle.textContent = clipText(a.title); bartist.textContent = clipText(a.artist);
    back.setAttribute('aria-label', `Back of the ${a.kind === 'cd' ? 'case' : 'sleeve'}: ${clipText(a.title, 80)}`);
    tapeBtn.setAttribute('aria-label', `Make a tape from ${clipText(a.title, 80)}`);
    playAlb.setAttribute('aria-label', `Play album ${clipText(a.title, 80)}`);
    titleEl.textContent = clipText(a.title);
    const tot = totalDuration(a.tracks), nt = a.tracks.length;
    const parts = [clipText(a.artist)];
    if (a.meta) parts.push(clipText(a.meta));
    parts.push(nt + (nt === 1 ? ' track' : ' tracks'));
    if (tot != null) parts.push(formatDuration(tot));
    subEl.textContent = parts.join(' · ');
    fitMeta();                                             // a longer title may need the short form of the column (landscape)
    const count = Math.min(nt, K.maxTrackRows);
    for (let i = 0; i < count; i++) {
      const r = rowAt(i), t = a.tracks[i];
      r.num.textContent = pad2(i + 1);
      r.t.textContent = clipText(t.title);
      r.d.textContent = formatDuration(t.durationSec);
      r.li.setAttribute('aria-label', `${i + 1}. ${clipText(t.title, 80)}${t.unsupported ? ' (unsupported format)' : t.unavailable ? ' (music server offline)' : ''}`);
      r.unsup = !!(t.unsupported || t.unavailable); if (t.unsupported) r.d.textContent = 'unsupported'; else if (t.unavailable) r.d.textContent = 'offline'; r.li.className = (r.on ? 'tl-trk on' : 'tl-trk') + (r.unsup ? ' unsup' : '');
    }
    setRowCount(count);
    // sides: a vinyl's tracks split into side A and side B (the first half on A), printed above each side's first track; a CD has one programme
    const sideB = a.kind !== 'cd' && count >= 4 ? Math.ceil(count / 2) : -1;
    for (let i = 0; i < count; i++) {
      const r = rows[i], side = sideB < 0 ? '' : i === 0 ? 'A' : i === sideB ? 'B' : '';
      if (side) r.li.setAttribute('data-side', 'Side ' + side); else r.li.removeAttribute('data-side');
    }
    // R3-15: like a real sleeve, the back reads at a glance: Side A and Side B stand side by side (a CD's programme runs down two columns), so
    // about a dozen tracks show without scrolling on a 360 px phone; only a long album scrolls
    const two = sleeveColumns(a.kind, count);
    list.className = two ? 'tl-tracks tl-two' : 'tl-tracks';
    const ls = list.style;
    if (two) { if (ls.setProperty) ls.setProperty('--tl-rows', String(Math.ceil(count / 2))); } else if (ls.removeProperty) ls.removeProperty('--tl-rows');
    const small = [a.kind === 'cd' ? 'CD' : 'LP', nt + (nt === 1 ? '\u00a0track' : '\u00a0tracks')];   // short, on the artist's line; a number never parts from its word
    if (tot != null) small.push(formatDuration(tot));
    bfoot.textContent = small.join(' · ');
    bprintT.textContent = a.kind === 'cd' ? 'Stereo · Digital' : 'Stereo · 33⅓ rpm';
    renderPeek(a);
    markPlaying(true);
  }
  // ── the first tracks under the keys (portrait) ──────────────────────────────
  let pickShown = false;
  function peekRowAt(j) {
    let r = peekRows[j];
    if (r) return r;
    const li = el('li', 'tl-trk'); li.setAttribute('role', 'option'); li.setAttribute('tabindex', '-1');
    const num = el('span', 'n', li), t = el('span', 't', li), d = el('span', 'd', li);
    num.setAttribute('aria-hidden', 'true');
    li.__tl = { kind: 'peek', i: j };
    r = { li, num, t, d, on: false, unsup: false, more: false };
    peekRows[j] = r; return r;
  }
  /** How many lines stand under the keys now: measured (from the first line's top down to the search key's band at the foot, the library line
   *  under them beside the key), so a one-line title or the "Pick an album" strip gives or takes a line; the layout's estimate where nothing
   *  can be measured (tests, a library not laid out yet). */
  const peekFitNow = (k) => (k >= 2 ? k : 0);
  let peekPx = null;                                         // the measured room (px) of the last renderPeek, null when estimated
  const ALSO_HEAD = 30;                                       // px: the "More by ..." heading over the records under a short record
  function peekRoom() {
    peekPx = null;
    if (!L.portrait) return 0;
    try {
      // measured even when the list is hidden now (the demo record had none): it is shown for the measurement and hidden again (round 4: a
      // scan from Records left the list hidden, the estimate of a layout made before the scan saying there was no room)
      const rr = root.getBoundingClientRect(), sr = scroll.getBoundingClientRect();
      const was = peek.hidden; if (was) peek.hidden = false;
      const ok = rr && sr && rr.height > 0 && sr.height > 0 && peek.offsetParent === scroll;
      const top = ok ? sr.top - scroll.scrollTop + peek.offsetTop + 6 : 0;
      if (was) peek.hidden = true;
      if (ok) {
        const bottom = Math.min(rr.bottom - BOTTOM_KEEP, sr.bottom - FOOT_H);
        peekPx = Math.max(0, bottom - top);
        return peekFitNow(Math.floor(peekPx / L.rh));
      }
    } catch { /* not measurable: the estimate */ }
    return peekFitNow(L.peekRows - (pickShown ? Math.ceil(66 / L.rh) : 0));
  }
  function renderPeek(a) {
    const room = a && !isBuiltinAlbum(a) ? peekRoom() : 0, nt = a ? a.tracks.length : 0;
    const more = nt > room;                                   // the last line says how many more, and turns the sleeve over
    const shown = room === 0 ? 0 : more ? room - 1 : nt, lines = room === 0 ? 0 : shown + (more ? 1 : 0);
    peek.hidden = lines === 0;
    if (a) peek.setAttribute('aria-label', `Tracks of ${clipText(a.title, 80)}`);
    for (let j = 0; j < lines; j++) {
      const r = peekRowAt(j);
      r.more = more && j === lines - 1;
      if (r.more) {
        r.num.textContent = ''; r.d.textContent = '';
        r.t.textContent = `All ${nt} tracks · on the back`;
        r.li.setAttribute('aria-label', `All ${nt} tracks: turn the sleeve over`);
        r.unsup = false; r.on = false; r.li.className = 'tl-trk tl-more'; r.li.removeAttribute('aria-selected');
        continue;
      }
      const t = a.tracks[j];
      r.num.textContent = pad2(j + 1); r.t.textContent = clipText(t.title); r.d.textContent = formatDuration(t.durationSec);
      r.unsup = !!(t.unsupported || t.unavailable); if (t.unsupported) r.d.textContent = 'unsupported'; else if (t.unavailable) r.d.textContent = 'offline';
      r.li.setAttribute('aria-label', `${j + 1}. ${clipText(t.title, 80)}${t.unsupported ? ' (unsupported format)' : t.unavailable ? ' (music server offline)' : ''}`);
      r.li.className = (r.on ? 'tl-trk on' : 'tl-trk') + (r.unsup ? ' unsup' : '');
    }
    while (peek.children.length > lines) peek.removeChild(peek.lastChild);
    for (let j = peek.children.length; j < lines; j++) peek.appendChild(peekRows[j].li);
    for (let j = 0; j < lines; j++) peekRows[j].li.setAttribute('tabindex', j === 0 ? '0' : '-1');
    renderAlso(a, room === 0 ? 0 : peekPx != null ? Math.floor((peekPx - lines * L.rh - ALSO_HEAD) / L.rh) : room - lines - 1);
  }
  /** Records to stand under a short record's tracks: `left` lines under their heading; the artist's other records first, then the shelf's next ones. */
  function renderAlso(a, left) {
    const want = a && left >= 1 ? Math.min(left, 4) : 0;
    const picks = [];
    if (want) {
      const k = shownIdx, same = (b) => b && b !== a && !isBuiltinAlbum(b) && b.artist === a.artist;
      for (let i = 0; i < n && picks.length < want; i++) if (same(albums[i])) picks.push(i);
      for (let d = 1; d < n && picks.length < want; d++) { const i = (k + d) % n, b = albums[i]; if (b && b !== a && !isBuiltinAlbum(b) && !picks.includes(i)) picks.push(i); }
    }
    also.hidden = picks.length === 0;
    if (!picks.length) { while (alsoList.lastChild) alsoList.removeChild(alsoList.lastChild); return; }
    const byArtist = picks.every((i) => albums[i].artist === a.artist);
    alsoHead.textContent = byArtist ? `More by ${clipText(a.artist, 60)}` : 'Next on the shelf';
    alsoList.setAttribute('aria-label', alsoHead.textContent);
    picks.forEach((i, j) => {
      let r = alsoRows[j];
      if (!r) {
        const li = el('li', 'tl-also-i'), b = el('button', 'tl-rec', li); b.setAttribute('type', 'button');
        const th = el('span', 'tl-rec-art', b), t = el('span', 'tl-rec-t', b), d = el('span', 'tl-rec-k', b);
        th.setAttribute('aria-hidden', 'true');
        r = alsoRows[j] = { li, b, th, t, d, cv: null, album: null };
        b.addEventListener('click', () => { if (live_() && may('coverflow-swipe') && r.idx >= 0 && r.idx < n) { target = toward(r.idx); kick(); } });
      }
      const b = albums[i]; r.idx = i;
      r.t.textContent = clipText(b.title, 80);
      r.d.textContent = b.kind === 'cd' ? 'CD' : 'LP';
      r.b.setAttribute('aria-label', `${clipText(b.title, 80)}, ${clipText(b.artist, 60)}, ${b.kind === 'cd' ? 'CD' : 'vinyl'}: bring it to the front`);
      if (r.album !== b) { r.album = b; paintThumb(r, b); }
    });
    while (alsoList.children.length > picks.length) alsoList.removeChild(alsoList.lastChild);
    for (let j = alsoList.children.length; j < picks.length; j++) alsoList.appendChild(alsoRows[j].li);
  }
  function paintThumb(r, b) {
    if (r.th.style) r.th.style.backgroundImage = b.coverUrl ? `url(${JSON.stringify(String(b.coverUrl))})` : '';
    if (b.coverUrl) { if (r.cv) r.cv.hidden = true; return; }
    if (!r.cv) { r.cv = doc.createElement('canvas'); r.th.appendChild(r.cv); }
    const S = Math.round(32 * Math.min(2.5, Math.max(1, deps.dpr || win.devicePixelRatio || 1)));
    r.cv.hidden = false; r.cv.width = S; r.cv.height = S;
    try { const g = r.cv.getContext && r.cv.getContext('2d'); if (g) paintCover(g, S, specForAlbum(b)); } catch { /* the thumbnail's plain face shows */ }
  }
  function setRowCount(count) {
    while (list.children.length > count) list.removeChild(list.lastChild);
    for (let i = list.children.length; i < count; i++) list.appendChild(rows[i].li);
    for (let i = 0; i < count; i++) rows[i].li.setAttribute('tabindex', i === 0 ? '0' : '-1');
  }
  function markPlaying(force) {
    const a = albums[shownIdx];
    const idx = a && nowPlaying && nowPlaying.albumId === a.id && Number.isInteger(nowPlaying.trackIndex) ? nowPlaying.trackIndex : -1;
    for (let i = 0; i < list.children.length; i++) {
      const r = rows[i], on = i === idx;
      if (force || r.on !== on) { r.on = on; r.li.className = (on ? 'tl-trk on' : 'tl-trk') + (r.unsup ? ' unsup' : ''); r.li.setAttribute('aria-selected', String(on)); }
    }
    for (let j = 0; j < peek.children.length; j++) {
      const r = peekRows[j]; if (r.more) continue;
      const on = j === idx;
      if (force || r.on !== on) { r.on = on; r.li.className = (on ? 'tl-trk on' : 'tl-trk') + (r.unsup ? ' unsup' : ''); r.li.setAttribute('aria-selected', String(on)); }
    }
  }
  function syncDisplay() { const k = curIdx(); if (k !== shownIdx) renderAlbum(k); }

  // ── coverflow ──────────────────────────────────────────────────────────────
  function bind(nd, k) {
    const a = albums[k];
    nd.idx = k; nd.lt = ''; nd.lz = -1; nd.ls = -1; nd.lo = -1; nd.cur = undefined;
    const cv = cache.get(a, pxSize);
    if (cv && (nd.canvas !== cv || cv.parentNode !== nd.el)) {   // (a canvas is the album's: on a ring another node may have shown it)
      if (nd.canvas && nd.canvas.parentNode === nd.el) nd.el.removeChild(nd.canvas);
      nd.el.insertBefore(cv, nd.el.firstChild); nd.canvas = cv;
    }
    nd.el.className = (a.kind === 'cd' ? 'tl-cv cd' : 'tl-cv lp') + (a.coverUrl ? ' art' : ''); nd.lcd = a.kind === 'cd';
    nd.capT.textContent = clipText(a.title, 80); nd.capA.textContent = clipText(a.artist, 60);
    nd.bd.textContent = a.kind === 'cd' ? 'CD' : 'LP';
    nd.el.setAttribute('aria-label', `${clipText(a.title, 80)} — ${clipText(a.artist, 60)}, ${a.kind === 'cd' ? 'CD' : 'vinyl'}`);
    nd.el.setAttribute('aria-posinset', String(k + 1)); nd.el.setAttribute('aria-setsize', String(n));
  }
  function updateFlow() {
    const rg = ring(), r = rg ? ringRange(focusPos, n) : visibleRange(focusPos, n, K.coverWindow), cur = curIdx();
    // a line (one or two records): at its ends the fan moves over by half its missing side, so it stands balanced in the tray (R3-04); the
    // slot (the centre cover's place, which the sleeve and the tour measure) moves with it. A ring has records on both sides: no shift.
    const shift = rg ? 0 : fanShift(focusPos, n, cs, L.fan), st = Math.abs(shift) < 0.05 ? '' : 'translateX(' + shift.toFixed(1) + 'px)';
    if (st !== slotT) { slotT = st; slot.style.transform = st; }
    for (let p = 0; p < POOL_SIZE; p++) {
      const nd = pool[p];
      // node p shows position v (v mod POOL_SIZE = p); on a line v is the album's index, on a ring the album is v wrapped round the shelf
      const v = r.lo + ((p - (((r.lo % POOL_SIZE) + POOL_SIZE) % POOL_SIZE) + POOL_SIZE) % POOL_SIZE);
      const k = rg ? wrapIndex(v, n) : v;
      if (v > r.hi || k < 0 || k >= n) { if (nd.lv) { nd.el.style.visibility = 'hidden'; nd.lv = false; } nd.idx = -1; continue; }
      if (nd.idx !== k || (nd.canvas && nd.canvas.parentNode !== nd.el)) bind(nd, k);
      coverPose(v - focusPos, cs, pose, L.fan);
      if (rg) pose.opacity *= ringOpacity(v - focusPos, n);
      if (!pose.opacity) { if (nd.lv) { nd.el.style.visibility = 'hidden'; nd.lv = false; } continue; }
      if (!nd.lv) { nd.el.style.visibility = ''; nd.lv = true; }   // inherit: a hidden library hides its covers too ('visible' would override it)
      const tr = 'translateX(' + (pose.x + shift).toFixed(1) + 'px) perspective(' + K.perspectivePx + 'px) rotateY(' + pose.rot.toFixed(1) + 'deg) scale(' + pose.scale.toFixed(3) + ')';
      if (tr !== nd.lt) { nd.lt = tr; nd.el.style.transform = tr; }
      if (pose.z !== nd.lz) { nd.lz = pose.z; nd.el.style.zIndex = String(pose.z); }
      const sh = pose.shade.toFixed(2);
      if (sh !== nd.ls) { nd.ls = sh; nd.sh.style.opacity = sh; }
      const op = pose.opacity >= 1 ? 1 : Math.round(pose.opacity * 100) / 100;   // the cover beyond the third fades in / out as the fan moves
      if (op !== nd.lo) { nd.lo = op; nd.el.style.opacity = op >= 1 ? '' : String(op); }
      const isCur = k === cur;
      if (nd.cur !== isCur) { nd.cur = isCur; nd.el.setAttribute('aria-selected', String(isCur)); if (isCur) flow.setAttribute('aria-activedescendant', nd.el.id); }
    }
  }

  // ── motion loop (runs only while something moves) ──────────────────────────
  function kick() { if (!rafH && shown && !destroyed) { lastT = now(); rafH = raf(tick); } }
  function tick(t) {
    rafH = 0;
    if (destroyed || !shown) return;
    const dt = Math.min(0.05, Math.max(0, ((typeof t === 'number' ? t : now()) - lastT) / 1000)); lastT = typeof t === 'number' ? t : now();
    if (drag) {
      if (drag.moved && drag.pending != null) { focusPos = drag.pending; target = focusPos; drag.pending = null; updateFlow(); syncDisplay(); }
      kickIfNeeded(); return;
    }
    if (focusPos !== target) {
      focusPos = reduced() ? target : easeStep(focusPos, target, dt);
      updateFlow(); syncDisplay();
    }
    if (focusPos === target) { settle(); return; }
    kick();
  }
  function kickIfNeeded() { if (drag || focusPos !== target) kick(); }
  function settle() {
    if (target !== Math.round(target)) return;           // a wheel gesture still in flight
    const k = ring() ? wrapIndex(target, n) : clampIndex(target, n);
    if (k !== settledIdx) { settledIdx = k; emit('focus', k, albums[k] ? albums[k].id : undefined); }
  }

  // ── pointer: swipe / tap ───────────────────────────────────────────────────
  const live_ = () => live && shown && !destroyed;
  const may = (kind) => (deps.allowsGesture || guardAllows)(kind);   // false while the device is locked
  function onDown(e) {
    if (!live_() || n === 0 || !may('coverflow-swipe')) return;
    if (e.pointerType === 'mouse' && e.button > 0) return;
    if (drag) { cancelDrag(); return; }                  // a second finger: not ours (T1's pinch)
    const o = ownerOf(e.target, flow);
    const ts = e.timeStamp || now();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY || 0, lx: e.clientX, lt: ts, f: focusPos, moved: false, flip: false, dy: 0, v: 0, node: o && o.__tl && o.__tl.kind === 'cv' ? o.__tl.nd : null, nodeIdx: -1, pending: null };
    if (drag.node) drag.nodeIdx = drag.node.idx;
    if (wheelTimer) { win.clearTimeout(wheelTimer); wheelTimer = 0; target = Math.round(target); }
    try { flow.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = (e.clientY || 0) - drag.y;
    if (drag.flip) { drag.dy = dy; return; }
    // up or down on the centre cover turns the sleeve over (its own touch-action keeps the page from scrolling); sideways moves the fan
    if (!drag.moved && Math.abs(dy) > K.dragSlopPx && Math.abs(dy) > Math.abs(dx) && drag.node && drag.nodeIdx === curIdx()) { drag.flip = true; drag.dy = dy; return; }
    if (!drag.moved && Math.abs(dx) > K.dragSlopPx) drag.moved = true;
    if (!drag.moved) return;
    const ts = e.timeStamp || now(), dtm = ts - drag.lt;
    if (dtm > 0) { const inst = -(e.clientX - drag.lx) / (cs * K.stepRatio) / (dtm / 1000); drag.v = drag.v * 0.6 + inst * 0.4; }
    drag.lx = e.clientX; drag.lt = ts;
    drag.pending = dragFocus(drag.f, dx, cs, n, ring());
    kick();
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    try { flow.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (d.flip) { if (Math.abs(d.dy) >= FLIP_SWIPE_PX && may('track-row')) openSleeve(d.dy < 0 ? 1 : -1); return; }
    if (d.moved) {
      const stale = (e.timeStamp || now()) - d.lt > 90;
      if (d.pending != null) { focusPos = d.pending; updateFlow(); syncDisplay(); }
      target = flingTarget(focusPos, stale ? 0 : d.v, n, ring());
      if (reduced()) { focusPos = target; updateFlow(); syncDisplay(); }
      kick(); return;
    }
    if (d.node && d.node.idx === d.nodeIdx && d.nodeIdx >= 0 && d.nodeIdx < n) {
      if (d.nodeIdx === curIdx()) emit('tapCover', albums[d.nodeIdx].id);
      else { target = toward(d.nodeIdx); kick(); }
    }
  }
  function cancelDrag() {
    if (!drag) return;
    const d = drag; drag = null;
    try { flow.releasePointerCapture(d.id); } catch { /* ignore */ }
    if (d.moved) { if (d.pending != null) { focusPos = d.pending; } target = Math.round(focusPos); }
    kick();
  }
  flow.addEventListener('pointerdown', onDown);
  flow.addEventListener('pointermove', onMove);
  flow.addEventListener('pointerup', onUp);
  flow.addEventListener('pointercancel', cancelDrag);
  flow.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.id && !drag.moved) cancelDrag(); });

  function onWheel(e) {
    if (!live_() || e.ctrlKey || n === 0 || !may('coverflow-swipe')) return;
    const unit = e.deltaMode === 1 ? 16 : 1;
    let d = (e.deltaX || 0) * unit;
    if (!d && e.shiftKey) d = (e.deltaY || 0) * unit;
    if (!d || (Math.abs(e.deltaX || 0) < Math.abs(e.deltaY || 0) && !e.shiftKey)) return;   // vertical wheel scrolls the list
    if (e.preventDefault) e.preventDefault();
    target = ring() ? target + wheelStep(d, cs) : Math.max(0, Math.min(n - 1, target + wheelStep(d, cs)));
    if (wheelTimer) win.clearTimeout(wheelTimer);
    wheelTimer = win.setTimeout(() => { wheelTimer = 0; target = ring() ? Math.round(target) : clampIndex(Math.round(target), n); kick(); }, K.wheelIdleMs);
    kick();
  }
  scroll.addEventListener('wheel', onWheel, { passive: false });

  // ── keyboard ───────────────────────────────────────────────────────────────
  flow.addEventListener('keydown', (e) => {
    if (!live_() || n === 0 || !may('coverflow-swipe')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); const k = curIdx();
      emit('tapCover', albums[k].id); return;
    }
    const t = keyStep(wheelTimer ? Math.round(target) : target, e.key, n, ring());
    if (t == null) return;
    e.preventDefault();
    if (wheelTimer) { win.clearTimeout(wheelTimer); wheelTimer = 0; }
    target = t; kick();
  });
  function onRowActivate(i) {
    const a = albums[shownIdx];
    if (a && i >= 0 && i < a.tracks.length) { emit('selectTrack', a.id, i); if (flipped) closeSleeve(false); }   // the record is out: the sleeve goes back
  }

  // ── the sleeve: turn over / back ───────────────────────────────────────────
  let flipped = false, flipDir = 1, anims = [];
  function stopAnims() { for (const a of anims) { try { a.cancel(); } catch { /* */ } } anims = []; }
  function centreNode() { const k = curIdx(); return pool.find((nd) => nd.idx === k && nd.lv) || null; }
  function rel(r, base) { return { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height }; }
  /** where the turned-over sleeve sits: as large a square as the view allows, clear of the header row and the mini player / search key */
  function sleeveBox() {
    const R = root.getBoundingClientRect ? root.getBoundingClientRect() : { left: 0, top: 0, width: 360, height: 780 };
    const W = R.width || 360, H = R.height || 780;
    if (L.portrait) {
      const top = 64, bottom = 104, S = Math.max(200, Math.min(W - 8, H - top - bottom, 560));   // nearly the full width: the back holds two columns of tracks
      return { x: (W - S) / 2, y: top + Math.max(0, (H - top - bottom - S) / 2), w: S, h: S };
    }
    const S = Math.max(200, Math.min(H - 24, W * 0.56, 560));
    return { x: Math.max(56, W * (L.col || 0.6) / 2 - S / 2), y: (H - S) / 2, w: S, h: S };
  }
  function paintFront(nd) {
    while (front.firstChild) front.removeChild(front.firstChild);
    while (bpic.firstChild) bpic.removeChild(bpic.firstChild);
    const src = nd && nd.canvas;
    let tint = '';
    if (src && src.width) {
      try {
        const c = doc.createElement('canvas'); c.width = src.width; c.height = src.height;
        const g = c.getContext && c.getContext('2d');
        if (g) {
          g.drawImage(src, 0, 0); front.appendChild(c);
          tint = coverTint(src);
          // the back's picture panel: the same art, laid in under the board's wash (library.css .tl-bpic)
          const pc = doc.createElement('canvas'); pc.width = src.width; pc.height = src.height;
          const pg = pc.getContext && pc.getContext('2d'); if (pg) { pg.drawImage(src, 0, 0); bpic.appendChild(pc); }
        }
      } catch { /* a tainted or missing canvas: the sleeve front stays plain card */ }
    }
    // the back is the same card stock as the front, printed in the cover's own colour (text contrast is kept by library.css's mix)
    if (tint) back.style.setProperty('--tl-tint', tint); else back.style.removeProperty && back.style.removeProperty('--tl-tint');
    front.className = 'tl-face tl-front' + (albums[shownIdx] && albums[shownIdx].kind === 'cd' ? ' cd' : '');
    back.className = 'tl-face tl-back' + (albums[shownIdx] && albums[shownIdx].kind === 'cd' ? ' cd' : '');
  }
  /** The cover's own colour for its back: the most colourful of an 8 x 8 sampling (a 1 x 1 average of a many-coloured cover is mud), its
   *  lightness held down so the board it washes keeps ink.pure text readable. '' when the canvas cannot be read. */
  function coverTint(src) {
    const t = doc.createElement('canvas'); t.width = 8; t.height = 8; const tg = t.getContext('2d');
    tg.drawImage(src, 0, 0, 8, 8);
    return tintOf(tg.getImageData(0, 0, 8, 8).data);
  }
  function openSleeve(dir = 1, focusFirst = false) {
    if (flipped || !live_() || !albums[shownIdx]) return;
    stopAnims();
    flipped = true; flipDir = dir >= 0 ? 1 : -1;
    const nd = centreNode();
    paintFront(nd);
    const box = sleeveBox();
    const cs2 = card.style; cs2.left = box.x + 'px'; cs2.top = box.y + 'px'; cs2.width = box.w + 'px'; cs2.height = box.h + 'px';
    sleeve.hidden = false; root.className = root.className.replace(' tl-flipped', '') + ' tl-flipped';
    if (nd) nd.el.setAttribute('data-lifted', '');                      // the cover is in your hand now, not in the fan
    turnable.style.transform = `rotateX(${180 * flipDir}deg)`;
    flipBtn.setAttribute('aria-expanded', 'true');
    if (!reduced() && card.animate && nd && root.getBoundingClientRect) {
      const from = rel(nd.el.getBoundingClientRect(), root.getBoundingClientRect());
      const sx = from.w / box.w, tx = from.x + from.w / 2 - (box.x + box.w / 2), ty = from.y + from.h / 2 - (box.y + box.h / 2);
      try {
        anims.push(card.animate([{ transform: `translate(${tx}px, ${ty}px) scale(${sx})` }, { transform: 'none' }], { duration: FLIP_MS, easing: 'cubic-bezier(.2,.7,.2,1)' }));
        anims.push(turnable.animate([{ transform: 'rotateX(0deg)' }, { transform: `rotateX(${180 * flipDir}deg)` }], { duration: FLIP_MS, easing: 'cubic-bezier(.3,.6,.2,1)' }));
        anims.push(scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FLIP_MS }));
      } catch { /* no Web Animations: it simply turns */ }
    }
    const first = rows[0] && rows[0].li;
    if (focusFirst && first && first.focus) {   // a keyboard / TalkBack turn moves focus onto the print; a swipe leaves no focus ring
      try { first.focus({ preventScroll: true }); } catch { /* */ } }
  }
  function closeSleeve(animate = true) {
    if (!flipped) return;
    flipped = false; stopAnims();
    const nd = centreNode();
    const done = () => {
      sleeve.hidden = true; root.className = root.className.replace(' tl-flipped', '');
      for (const p of pool) p.el.removeAttribute('data-lifted');
      turnable.style.transform = '';
    };
    flipBtn.setAttribute('aria-expanded', 'false');
    if (animate && !reduced() && card.animate && nd && root.getBoundingClientRect) {
      const box = rel(card.getBoundingClientRect(), root.getBoundingClientRect());
      const to = rel(nd.el.getBoundingClientRect(), root.getBoundingClientRect());
      const sx = to.w / (box.w || 1), tx = to.x + to.w / 2 - (box.x + box.w / 2), ty = to.y + to.h / 2 - (box.y + box.h / 2);
      try {
        const a1 = card.animate([{ transform: 'none' }, { transform: `translate(${tx}px, ${ty}px) scale(${sx})` }], { duration: FLIP_MS, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
        anims.push(a1, turnable.animate([{ transform: `rotateX(${180 * flipDir}deg)` }, { transform: 'rotateX(0deg)' }], { duration: FLIP_MS, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }),
          scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FLIP_MS, fill: 'forwards' }));
        a1.onfinish = () => { if (!flipped) { done(); stopAnims(); } };
        if (flipBtn.focus) { try { flipBtn.focus({ preventScroll: true }); } catch { /* */ } }
        return;
      } catch { /* fall through: just turn it back */ }
    }
    done();
  }
  turnBtn.addEventListener('click', (e) => { e.stopPropagation && e.stopPropagation(); closeSleeve(true); if (flipBtn.focus) { try { flipBtn.focus({ preventScroll: true }); } catch { /* */ } } });
  flipBtn.addEventListener('click', (e) => { e.stopPropagation && e.stopPropagation(); if (live_() && may('track-row')) openSleeve(1, !e.detail); });
  scrim.addEventListener('click', () => closeSleeve(true));
  let headDrag = null;
  bhead.addEventListener('pointerdown', (e) => { for (let t = e.target; t && t !== bhead; t = t.parentNode) if (t === turnBtn) return; headDrag = { id: e.pointerId, y: e.clientY || 0 }; try { bhead.setPointerCapture(e.pointerId); } catch { /* */ } });
  bhead.addEventListener('pointerup', (e) => { const h = headDrag; headDrag = null; if (h && h.id === e.pointerId && Math.abs((e.clientY || 0) - h.y) >= FLIP_SWIPE_PX) closeSleeve(true); });
  bhead.addEventListener('pointercancel', () => { headDrag = null; });
  sleeve.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault && e.preventDefault(); closeSleeve(true); } });
  list.addEventListener('click', (e) => {
    if (!live_() || !may('track-row')) return;
    const o = ownerOf(e.target, list);
    if (o && o.__tl && o.__tl.kind === 'row') onRowActivate(o.__tl.i);
  });
  list.addEventListener('keydown', (e) => {
    if (!may('track-row')) return;
    const o = ownerOf(e.target, list);
    if (!o || !o.__tl || o.__tl.kind !== 'row') return;
    const i = o.__tl.i;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowActivate(i); return; }
    const j = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.children.length - 1 : -1;
    if (j < 0 || j >= list.children.length) return;
    e.preventDefault();
    rows[i].li.setAttribute('tabindex', '-1'); rows[j].li.setAttribute('tabindex', '0');
    if (rows[j].li.focus) rows[j].li.focus();
    if (rows[j].li.scrollIntoView) rows[j].li.scrollIntoView({ block: 'nearest' });
  });

  function onPeek(j, keyboard) {
    const r = peekRows[j]; if (!r) return;
    if (r.more) { openSleeve(1, keyboard); return; }
    onRowActivate(j);
  }
  peek.addEventListener('click', (e) => {
    if (!live_() || !may('track-row')) return;
    const o = ownerOf(e.target, peek);
    if (o && o.__tl && o.__tl.kind === 'peek') onPeek(o.__tl.i, !e.detail);
  });
  peek.addEventListener('keydown', (e) => {
    if (!may('track-row')) return;
    const o = ownerOf(e.target, peek);
    if (!o || !o.__tl || o.__tl.kind !== 'peek') return;
    const i = o.__tl.i;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPeek(i, true); return; }
    const j = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? peek.children.length - 1 : -1;
    if (j < 0 || j >= peek.children.length) return;
    e.preventDefault();
    peekRows[i].li.setAttribute('tabindex', '-1'); peekRows[j].li.setAttribute('tabindex', '0');
    if (peekRows[j].li.focus) peekRows[j].li.focus();
  });

  // R5-04: hold a track (or right-click it, or press the menu key on it): its menu (Play next, Add to queue, Add to a tape), on the sleeve's
  // back and under the carousel alike; the tap that ends the hold does not also play it
  const onHold = (li) => {
    if (!live_() || !may('track-row') || !li.__tl) return;
    const a = albums[shownIdx], t = li.__tl;
    if (!a || isBuiltinAlbum(a) || (t.kind === 'peek' && peekRows[t.i] && peekRows[t.i].more)) return;
    if (t.i >= 0 && t.i < a.tracks.length) emit('trackMenu', a.id, t.i);
  };
  attachLongPress(list, onHold, { match: '.tl-trk' });
  attachLongPress(peek, onHold, { match: '.tl-trk' });

  const isEmptyState = () => albums.length > 0 && albums.every(isBuiltinAlbum);

  // ── layout ─────────────────────────────────────────────────────────────────
  function applyLayout(next) {
    L = next; cs = L.cs;
    const s = root.style;
    s.setProperty('--cs', L.cs + 'px'); s.setProperty('--ct', L.ct + 'px'); s.setProperty('--fh', L.fh + 'px');
    s.setProperty('--mh', L.mh + 'px'); s.setProperty('--f1', L.f1 + 'px'); s.setProperty('--f2', L.f2 + 'px');
    s.setProperty('--pad', L.pad + 'px'); s.setProperty('--rh', L.rh + 'px'); s.setProperty('--tbh', L.tbH + 'px');
    s.setProperty('--fc', (Math.round((L.col || 1) * 1000) / 10) + '%');   // landscape: the tray's share of the width (library-layout.js flowCol)
    root.className = 'tl-lib' + (L.tbRows === 2 ? ' tl-two' : '') + (L.portrait ? ' tl-portrait' : ' tl-landscape') + (L.tight ? ' tl-tight' : '') + (isEmptyState() ? ' tl-empty' : '');
    if (pickShown) root.className += ' tl-has-pick';   // the state classes the layout does not own stay (the pick strip, the sleeve in hand)
    if (flipped) root.className += ' tl-flipped';
    const dpr = deps.dpr || win.devicePixelRatio || 1;
    const px = coverPixelSize(cs, dpr);
    if (px !== pxSize) { pxSize = px; }
    for (const nd of pool) nd.idx = -1;                  // rebind (repaint at the new pixel size when it changed)
    updateFlow();
    if (albums[shownIdx]) { renderPeek(albums[shownIdx]); markPlaying(true); }   // the height decides how many tracks stand under the keys
    fitMeta();
  }
  /** Landscape: the title, its line and the keys must fit the column's middle row however short the library is (a 780 x 360 phone whose
   *  page made room for a "Tape made" card: about 284 px, or 133 px with the mini player up): it steps down until they do, never letting the
   *  library line under them run over Play album: the title a little smaller, then the library line goes, then the title and the artist
   *  line smaller, then the artist line goes, then the title smaller still. No step cuts the title or the artist with an ellipsis (R7-09). */
  function fitMeta() {
    if (root.removeAttribute) root.removeAttribute('data-fit');
    if (L.portrait || / tl-empty\b/.test(root.className) || typeof win.getComputedStyle !== 'function' || !root.setAttribute) return;
    for (let f = 0; f <= 5; f++) {
      if (f) root.setAttribute('data-fit', String(f));
      let cs0 = null; try { cs0 = win.getComputedStyle(scroll); } catch { return; }
      const rows = String((cs0 && cs0.gridTemplateRows) || '').split(' ').map(parseFloat).filter((v) => !Number.isNaN(v));
      if (rows.length < 2) return;          // not laid out as the landscape grid (no layout engine, or the empty state)
      if (meta.scrollHeight <= rows[1] + 1) return;
    }
  }
  function measure() {
    const r = container.getBoundingClientRect ? container.getBoundingClientRect() : null;
    const w = (r && r.width) || container.clientWidth || 360, h = (r && r.height) || container.clientHeight || 640;
    return { width: w, height: h };
  }
  applyLayout(libraryLayout(measure()));
  if (typeof win.ResizeObserver === 'function' || typeof ResizeObserver === 'function') {
    try { ro = new (win.ResizeObserver || ResizeObserver)(() => { if (!laidOut && !destroyed) applyLayout(libraryLayout(measure())); }); ro.observe(container); } catch { ro = null; }
  }

  // ── inert / opacity / visibility ───────────────────────────────────────────
  function updateLive() {
    const want = shown && opacity >= 0.5;
    root.style.visibility = shown && opacity > 0.001 ? 'visible' : 'hidden';
    if (want === live) return;
    live = want;
    root.style.pointerEvents = live ? 'auto' : 'none';
    if (live) { root.removeAttribute('inert'); root.removeAttribute('aria-hidden'); }
    else { root.setAttribute('inert', ''); root.setAttribute('aria-hidden', 'true'); if (drag) cancelDrag(); if (flipped) closeSleeve(false); }
  }

  // ── public API ─────────────────────────────────────────────────────────────
  function setAlbums(next) {
    if (destroyed) return;
    const prevId = albums[curIdx()] && albums[curIdx()].id;
    let list2 = Array.isArray(next)
      ? next.filter((a) => a && typeof a === 'object' && a.id != null).map((a) => ({ ...a, title: String(a.title ?? 'Untitled'), artist: String(a.artist ?? ''), kind: a.kind === 'cd' ? 'cd' : 'vinyl', tracks: Array.isArray(a.tracks) ? a.tracks : [] }))
      : [];
    if (!list2.length) list2 = [(deps.testPressing ? deps.testPressing() : builtinTestPressing())];
    // artwork object URLs this module minted and nobody uses any more
    const keep = new Set(); for (const a of list2) if (a.coverUrl) keep.add(a.coverUrl);
    for (const a of albums) if (a.coverUrl && !keep.has(a.coverUrl) && isTrackedCoverUrl(a.coverUrl)) revokeCoverUrl(a.coverUrl);
    albums = list2; n = albums.length;
    cache.clear();
    let k = prevId != null ? albums.findIndex((a) => a.id === prevId) : -1;
    if (k < 0) k = curIdx();
    focusPos = target = settledIdx = k;
    const wasEmpty = / tl-empty\b/.test(root.className);
    root.className = root.className.replace(' tl-empty', '') + (isEmptyState() ? ' tl-empty' : '');
    for (const nd of pool) nd.idx = -1;
    shownIdx = -1; updateFlow(); syncDisplay();
    if (drag) { drag = null; }
    if (laidOut && wasEmpty !== isEmptyState()) layoutApi();          // the first albums came in (or the last went): lay out for the library's own box now
  }
  function setNowPlaying(np) {
    nowPlaying = np && np.albumId != null ? { albumId: np.albumId, trackIndex: np.trackIndex } : null;
    markPlaying(false);
  }
  function focusApi(index, opts) {
    if (destroyed) return;
    const k = clampIndex(Math.round(+index || 0), n);
    if (drag) cancelDrag();
    if (wheelTimer) { win.clearTimeout(wheelTimer); wheelTimer = 0; }
    settledIdx = k;                                       // programmatic: no 'focus' event
    if (opts && opts.animate === false || reduced()) { focusPos = target = k; updateFlow(); syncDisplay(); }
    else { target = toward(k); kick(); }                  // on a ring, the shorter way round
  }
  function setOpacity(o) {
    const v = Math.max(0, Math.min(1, +o || 0));
    if (v === opacity) return;
    if (opacity <= 0.001 && v > 0.001) scroll.scrollTop = 0;       // coming back in: the cover is where the disc expects it
    opacity = v;
    root.style.opacity = String(Math.round(v * 1000) / 1000);
    updateLive();
  }
  function show() { if (destroyed) return; shown = true; scroll.scrollTop = 0; updateLive(); updateFlow(); kickIfNeeded(); }
  function hide() { if (destroyed) return; shown = false; openTools(false); if (drag) cancelDrag(); if (flipped) closeSleeve(false); updateLive(); if (rafH) { caf(rafH); rafH = 0; } }
  function layoutApi(size) {
    if (destroyed) return;
    laidOut = true;
    // the stage passes its own size; the library itself may stand lower (under the view-switch row), so its own box wins when it has one,
    // or the tray would run past its foot (landscape: 8 px cut off at 915 x 412)
    let sz = size || {};
    try { const r = root.getBoundingClientRect ? root.getBoundingClientRect() : null; if (r && r.width > 0 && r.height > 0) sz = { ...sz, width: r.width, height: r.height }; } catch { /* keep the stage's */ }
    applyLayout(libraryLayout(sz)); syncDisplay();
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (rafH) { caf(rafH); rafH = 0; }
    if (wheelTimer) { win.clearTimeout(wheelTimer); wheelTimer = 0; }
    if (ro) { try { ro.disconnect(); } catch { /* ignore */ } ro = null; }
    for (const a of albums) if (a.coverUrl && isTrackedCoverUrl(a.coverUrl)) revokeCoverUrl(a.coverUrl);
    cache.destroy();
    if (root.parentNode) root.parentNode.removeChild(root);
    for (const e of EVENTS) handlers[e].length = 0;
    albums = []; n = 0; drag = null;
  }

  setAlbums([]);                                          // starts on the built-in test pressing
  updateLive();

  return {
    setAlbums, setNowPlaying, focus: focusApi, setOpacity, show, hide, layout: layoutApi, destroy,
    getFocus: () => curIdx(),
    /** the sleeve: turned over to its printed back (the tracklist)? openSleeve() / closeSleeve() for Back and the tour */
    isSleeveOpen: () => flipped,
    openSleeve: () => openSleeve(1),
    closeSleeve: (animate = true) => { const was = flipped; closeSleeve(animate); return was; },
    getSlotRect: () => slot.getBoundingClientRect(),
    on(event, fn) {
      if (!handlers[event] || typeof fn !== 'function') return () => {};
      handlers[event].push(fn);
      return () => { const i = handlers[event].indexOf(fn); if (i >= 0) handlers[event].splice(i, 1); };
    },
    // additive (not in the T1 contract): keep the toolbar chips in step with the app's own filter / sort state; the root element
    /** platform wording of the Scan chip (native Android: 'Scan phone'); the web keeps the folder picker wording */
    setScanLabel(o = {}) { if (o.long) scanLong.textContent = o.long; if (o.short) scanShort.textContent = o.short; if (o.hint) hintText.textContent = o.hint; if (o.aria) scanBtn.btn.setAttribute('aria-label', o.aria); },
    /** one line under the track list ('50 songs · last scan 3 min ago'); also the Scan chip's tooltip. '' clears it. */
    /** the count in the library header ('1,234 songs · 87 albums'); '' clears it */
    setScanInfo(text) { foot.textContent = text || ''; foot.hidden = !text; if (text) scanBtn.btn.title = text; else scanBtn.btn.removeAttribute('title'); },
    /** a short nudge pinned to the bottom of the library ('Pick an album'); null / '' hides it */
    setPickHint(text) {
      pick.textContent = text || ''; pick.hidden = !text; root.classList.toggle('tl-has-pick', !!text);
      if (pickShown !== !!text) { pickShown = !!text; if (albums[shownIdx]) { renderPeek(albums[shownIdx]); markPlaying(true); } }
    },
    setFilter(f) { if (FILTERS.includes(f)) { filterState = f; paintChips(); } },
    setSort(s) { if (SORTS.includes(s)) { sortState = s; paintChips(); } },
    get el() { return root; },
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────
/** RGBA pixels -> 'rgb(r, g, b)': the mean of the more colourful half of the pixels (chroma = max - min), scaled down to a relative luminance
 *  of at most 0.45 (a pale cover still prints a board dark enough for light text once library.css mixes it in). '' for no pixels. */
export function tintOf(px) {
  const all = [];
  for (let i = 0; i + 3 < (px ? px.length : 0); i += 4) { if (px[i + 3] < 8) continue; const r = px[i], g = px[i + 1], b = px[i + 2]; all.push([Math.max(r, g, b) - Math.min(r, g, b), r, g, b]); }
  if (!all.length) return '';
  all.sort((a, b) => b[0] - a[0]);
  const top = all.slice(0, Math.max(1, Math.ceil(all.length / 2)));
  let r = 0, g = 0, b = 0; for (const p of top) { r += p[1]; g += p[2]; b += p[3]; }
  r /= top.length; g /= top.length; b /= top.length;
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const Y = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  if (Y > 0.45) { const k = (0.45 / Y) ** (1 / 2.2); r *= k; g *= k; b *= k; }
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}
/** The nearest ancestor-or-self of `e` that carries a `__tl` tag, stopping at `stop`. */
function ownerOf(e, stop) {
  while (e && e !== stop) { if (e.__tl) return e; e = e.parentNode; }
  return null;
}

let cssDone = false;
function ensureStylesheet(doc, cssUrl) {
  if (cssDone || !doc.head || !doc.createElement) return;
  cssDone = true;
  try {
    const href = cssUrl || new URL('./library.css', import.meta.url).href;
    if (doc.querySelector && doc.querySelector('link[data-turntable-library]')) return;
    const l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.setAttribute('data-turntable-library', '');
    doc.head.appendChild(l);
  } catch { /* the host page links library.css itself */ }
}
