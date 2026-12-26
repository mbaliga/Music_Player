// ─────────────────────────────────────────────────────────────────────────────
// songs-view.js — the SONGS section. Three rungs of one zoom ladder (Shared-Libraries-asoc's zoom ladder, src/vendor/zoom-ladder), the same
// bespoke -> grid -> list ladder as every other section:
//   arc   the bespoke view (src/songs/songs-arc.js): a rotary selector on the bottom edge (portrait) / left edge (landscape), category
//         spokes All / Genre / Artist / Year, the songs under its pointer listed above it
//   grid  every track as a tile (a small record with the title's initial, the title and artist), in the list's order, search and sort
//   list  every track on the phone as one flat, virtualised list with search, sorting, an A-Z rail and multi-select (below)
// Fingers together (or ctrl+wheel down) step out a rung (arc -> grid -> list); fingers apart step back in. The Arc / Grid / List switch jumps
// straight to a rung, and Back returns to the rung you came from (one rung in after a pinch). That switch is the page's one view switch
// (src/ui/view-switch.js), the same rung bar every collection shows under its header; sort and filter sit behind one key on the grid and list.
// The last view is remembered (runout.songs.layout). The shared shelf (src/browse/shelf.js) is NOT used here: it draws every item as a
// tile and would put 20,000 buttons in the page, while this list is already virtualised and has the search / sort / select tools.
//
//   const songs = mountSongs(hostEl, deps)      -> { onShow, onHide, refresh, markPlaying, selecting, exitSelect, layout, setLayout, zoomIn, state }
//
// deps = {
//   getTracks()            the merged library (library.tracks)         subscribe(fn) -> off   library changed
//   playFrom(tracks)       Promise<bool>  play tracks[0] and queue the rest in this order (main.js)
//   mixtapes()             the MixtapeUI: quickMake(tracks, {name}) / chooseTape(tracks) / recentTapes()
//   songMenu?(track)       a song's menu: Play next, Add to queue, Add to a tape (R5-04); the row's More key opens it
//   toast(text)            nowPlayingId()   the library id that is playing now ('' when none)
//   scanNow()              the empty state's button          allows(kind) -> bool  the device-mode lock gate
//   storage                localStorage-like for the remembered sort and view          buzz?(ms)  a detent tick as the arc passes a value
//   rightNow()             optional: start a Right now queue (src/context/), shown as a chip beside Select
// }
//
// DRAWING: only the rows in view (+ overscan) exist; each is absolutely placed on a spacer as tall as the whole list, so 20,000 songs cost
// ~25 DOM rows. The A-Z rail on the right is a fast scroller: drag it to jump to a letter (or, on a date / length sort, to a position).
// ─────────────────────────────────────────────────────────────────────────────
import { prepare, buildView, SORTS, DEFAULT_SORT, isSort, letterAt, thinLetters, queueFrom, songCovers } from './songs-model.js';
import { paintCover, specForAlbum } from '../turntable/covers.js';
import { virtualWindow } from '../mixtape-pick.js';
import { unsupportedReason } from '../formats.js';
import { mountArc } from './songs-arc.js';
import { createLadder, ZoomCursor, attachPinchLadder } from '../vendor/zoom-ladder/index.js';
import { createViewSwitch, placeViewSwitch } from '../ui/view-switch.js';

export const ROW_H = 56;
const MORE_ICON = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><g transform="translate(2.6 4.5)"><path d="M2 0H12.5V15H2A2 2 0 0 1 0 13V2A2 2 0 0 1 2 0Z" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="15.3" cy="2.6" r="2.1" fill="currentColor"/><circle cx="15.3" cy="7.5" r="2.1" fill="currentColor"/><circle cx="15.3" cy="12.4" r="2.1" fill="currentColor"/></g></svg>';   // Hyle's more (share, acts.js): the thing (a hard square) with one round outlet for each way out set on its right edge, as on the Sort and filter key; a wide square and its column of outlets, never a tall plate of ports (read as a battery or a traffic light, R7-13)
let toolSeq = 0;
const OVERSCAN = 8;
const LONG_PRESS_MS = 480;
const PREF_KEY = 'runout.songs.view';
export const LAYOUT_KEY = 'runout.songs.layout';
export const LAYOUTS = Object.freeze(['arc', 'grid', 'list']);
/** The Songs ladder: the arc (bespoke), the grid of tiles, then the full list. */
export const songsLadder = () => createLadder([{ key: 'arc', kind: 'BESPOKE', label: 'Arc' }, { key: 'grid', kind: 'GRID', label: 'Grid' }, { key: 'list', kind: 'LIST', label: 'List' }]);
/** Grid tiles: the smallest tile width, the tile height and the gap between tiles (px). */
export const TILE_MIN_W = 140, TILE_H = 184, TILE_GAP = 8;   // 184: a record, then the title and the artist on up to two lines each
const RAIL_W = 44;   // the A-Z rail on the right; rows and tiles stay clear of it
/** How many tiles a row of the grid holds in a box `w` px wide (never fewer than two). */
export function gridCols(w) { return Math.max(2, Math.floor((Math.max(0, w - RAIL_W) + TILE_GAP) / (TILE_MIN_W + TILE_GAP))); }
/** The glyph on a tile's record label: the title's first letter or digit, upper-cased ('♪' when it has none). */
export function tileGlyph(title) { const m = /[\p{L}\p{N}]/u.exec(String(title || '')); return m ? m[0].toLocaleUpperCase() : '\u266A'; }
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const dur = (s) => { const n = Math.round(Number(s) || 0); return n > 0 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : ''; };

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

export function mountSongs(host, deps) {
  const allows = deps.allows || (() => true);
  const store = (() => { try { return deps.storage !== undefined ? deps.storage : globalThis.localStorage; } catch { return null; } })();
  const read = () => { try { const [s, r] = String(store && store.getItem(PREF_KEY) || '').split('|'); return { sort: isSort(s) ? s : DEFAULT_SORT, reverse: r === '1' }; } catch { return { sort: DEFAULT_SORT, reverse: false }; } };
  const readLayout = () => { try { const v = store && store.getItem(LAYOUT_KEY); return LAYOUTS.includes(v) ? v : 'arc'; } catch { return 'arc'; } };
  const state = { ...read(), query: '', selecting: false, selected: new Set(), view: null, cursor: 0, playingId: '', layout: readLayout() };
  const save = () => { try { store && store.setItem(PREF_KEY, `${state.sort}|${state.reverse ? 1 : 0}`); } catch { /* blocked */ } };

  // ── DOM ───────────────────────────────────────────────────────────────────
  host.classList.add('sg-host');
  const root = el('div', 'sg'); root.setAttribute('data-songs', '');
  const bar = el('div', 'sg-bar');
  const row1 = el('div', 'sg-row1');
  const search = el('input', 'sg-search');
  search.type = 'search'; search.setAttribute('autocomplete', 'off'); search.setAttribute('autocapitalize', 'off'); search.setAttribute('spellcheck', 'false');
  search.setAttribute('enterkeyhint', 'search'); search.setAttribute('aria-label', 'Filter your songs'); search.placeholder = 'Filter songs';
  const selBtn = el('button', 'sg-chip sg-selbtn', 'Select'); selBtn.type = 'button'; selBtn.setAttribute('aria-pressed', 'false');
  // sort and filter live behind ONE key, the same place on the grid and the list (R2-09): the filter capsule and the sort choice open under it
  const tools = el('div', 'sg-tools'); tools.id = 'sg-tools-' + (++toolSeq); tools.hidden = true;
  const toolKey = el('button', 'sg-chip sg-toolkey'); toolKey.type = 'button';
  toolKey.setAttribute('aria-expanded', 'false'); toolKey.setAttribute('aria-controls', tools.id); toolKey.dataset.form = 'more'; toolKey.dataset.hyAct = 'share'; toolKey.dataset.hyWays = '2';   // two ways out: Sort and Filter
  const toolIc = el('span', 'sg-toolic'); toolIc.setAttribute('aria-hidden', 'true');
  toolIc.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M7 12h10M10 17h4"/></svg>';
  toolKey.append(toolIc, el('span', 'sg-toollbl', 'Sort and filter'));
  const openTools = (open) => { tools.hidden = !open; toolKey.setAttribute('aria-expanded', String(open)); };
  toolKey.addEventListener('click', () => { if (!allows('button')) return; const open = tools.hidden; openTools(open); if (open) { try { search.focus({ preventScroll: true }); } catch { /* */ } } });
  row1.append(toolKey, selBtn);
  if (deps.rightNow) {   // Right now (src/context/): songs picked for this moment from the phone and body readings
    const rn = el('button', 'sg-chip sg-rightnow', 'Right now'); rn.type = 'button'; rn.title = 'Play songs picked for this moment';
    rn.addEventListener('click', () => { if (!allows('button')) return; Promise.resolve(deps.rightNow()).catch(() => {}); });
    row1.insertBefore(rn, selBtn);
  }
  const count = el('div', 'sg-count'); count.setAttribute('role', 'status'); count.setAttribute('aria-live', 'polite');
  // the sort: a Hyle choice capsule (the chosen one filled, its direction beside its name); a press on the chosen one reverses it
  const sorts = el('div', 'hy-cells dense sg-sorts'); sorts.setAttribute('role', 'radiogroup'); sorts.setAttribute('aria-label', 'Sort songs by');
  const sortBtns = SORTS.map((s) => {
    const b = el('button', 'hy-cell sg-sort'); b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.sort = s.id;
    b._lab = el('span', 'hy-cell-l', s.label); b.append(b._lab); b.addEventListener('click', () => setSort(s.id)); sorts.append(b); return b;
  });
  sorts.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = SORTS.findIndex((x) => x.id === state.sort), n = SORTS[(i + d + SORTS.length) % SORTS.length];
    setSort(n.id); try { sortBtns.find((b) => b.dataset.sort === n.id).focus({ preventScroll: true }); } catch { /* */ }
  });
  tools.append(search, sorts);
  const row2 = el('div', 'sg-row2'); row2.append(count);
  bar.append(row1, tools, row2);

  const listWrap = el('div', 'sg-list');
  const scroll = el('div', 'sg-scroll'); scroll.setAttribute('role', 'listbox'); scroll.setAttribute('aria-label', 'All songs'); scroll.tabIndex = 0;
  const spacer = el('div', 'sg-spacer'); scroll.append(spacer);
  const rail = el('div', 'sg-rail'); rail.setAttribute('aria-hidden', 'true');
  const bubble = el('div', 'sg-bubble'); bubble.hidden = true; bubble.setAttribute('aria-hidden', 'true');
  const empty = el('div', 'sg-empty'); empty.hidden = true;
  listWrap.append(scroll, rail, bubble, empty);

  const selbar = el('div', 'sg-selbar'); selbar.hidden = true; selbar.setAttribute('role', 'toolbar'); selbar.setAttribute('aria-label', 'Selected songs');
  const selInfo = el('div', 'sg-selinfo'); selInfo.setAttribute('role', 'status'); selInfo.setAttribute('aria-live', 'polite');
  const selAll = el('button', 'sg-chip', 'Select all'); selAll.type = 'button';
  const selDone = el('button', 'sg-chip', 'Done'); selDone.type = 'button';
  const mkTape = el('button', 'sg-act sg-act-main'); mkTape.type = 'button'; mkTape.setAttribute('data-hy-act', 'join');   // songs become one tape
  const addTape = el('button', 'sg-act', 'Add to tape ▸'); addTape.type = 'button';
  const selTop = el('div', 'sg-seltop'); selTop.append(selInfo, selAll, selDone);
  const selActs = el('div', 'sg-selacts'); selActs.append(mkTape, addTape);
  selbar.append(selTop, selActs);
  root.append(bar, listWrap, selbar);
  host.append(root);

  // ── the arc (the bespoke rung) ─────────────────────────────────────────────
  const arc = mountArc(host, {
    getEntries: () => prepare(deps.getTracks() || []),
    playFrom: (tracks, info) => deps.playFrom(tracks, info),
    toast: (t) => deps.toast && deps.toast(t),
    scanNow: deps.scanNow,
    allows, storage: store, buzz: deps.buzz,
    onZoomOut: () => setLayout('list', { focus: true }),   // "See every song" under a long list
    songMenu: deps.songMenu,   // a held song: its menu (R5-04)
  });

  // ── the view switch: the page's one rung bar (src/ui/view-switch.js), under the header on every rung, the arc included (R2-09) ──
  const viewSw = createViewSwitch({ collection: 'songs', rungs: songsLadder().rungs.map((r) => ({ key: r.key, label: r.key === 'arc' ? 'Arc: the songs dial' : r.label })),
    index: LAYOUTS.indexOf(state.layout), extraClass: 'sg-views', label: 'Songs view',
    onPick: (key, _i, { again }) => { if (again) return; if (allows('button')) setLayout(key, { focus: false }); else viewSw.set(LAYOUTS.indexOf(state.layout)); } });
  placeViewSwitch((host.closest && host.closest('.page')) || host, viewSw);

  // ── state -> view ──────────────────────────────────────────────────────────
  let entries = [], builtFor = null, viewH = 0, arts = null;   // arts: album key -> tile art, rebuilt with the entries
  const tracksNow = () => builtFor || deps.getTracks() || [];
  /** The list's geometry: one 56 px row a song, or (grid) tiles `cols` across. */
  let geo = { cols: 1, rowH: ROW_H, tileW: 0 };
  function measure() {
    if (state.layout !== 'grid') { geo = { cols: 1, rowH: ROW_H, tileW: 0 }; return geo; }
    const w = scroll.clientWidth || listWrap.clientWidth || 360;
    const cols = gridCols(w);
    geo = { cols, rowH: TILE_H + TILE_GAP, tileW: Math.floor((w - RAIL_W - TILE_GAP * (cols - 1) - 8) / cols) };
    return geo;
  }
  const lineCount = () => Math.ceil((state.view ? state.view.shown : 0) / geo.cols);
  const totalH = () => lineCount() * geo.rowH;
  const topOf = (i) => Math.floor(i / geo.cols) * geo.rowH;
  const rows = new Map();        // list index -> row element in the DOM
  const free = [];

  function rebuild({ keepScroll = true } = {}) {
    const tracks = deps.getTracks() || [];
    if (builtFor !== tracks) { entries = prepare(tracks); builtFor = tracks; arts = null; }
    const top = scroll.scrollTop;
    state.view = buildView(entries, { sort: state.sort, reverse: state.reverse, query: state.query });
    measure();
    spacer.style.height = `${totalH()}px`;
    for (const [, r] of rows) { r.remove(); free.push(r); } rows.clear();
    scroll.setAttribute('aria-rowcount', String(state.view.shown));
    paintBar(); paintRail();
    if (!keepScroll) scroll.scrollTop = 0; else scroll.scrollTop = Math.min(top, Math.max(0, totalH() - scroll.clientHeight));
    renderRows();
    paintEmpty();
  }

  function paintBar() {
    const v = state.view;
    count.textContent = v.shown === v.total ? `${fmt(v.total)} ${v.total === 1 ? 'song' : 'songs'}` : `${fmt(v.shown)} of ${fmt(v.total)} songs`;
    search.placeholder = v.total ? `Filter ${fmt(v.total)} songs` : 'Filter songs';
    toolKey.dataset.active = String(!!state.query.trim());   // a filter is on: the key says so while its panel is shut
    sortBtns.forEach((b) => { const on = b.dataset.sort === state.sort; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    const dirWords = state.sort === 'added' ? ['newest first', 'oldest first'] : state.sort === 'duration' ? ['longest first', 'shortest first'] : ['A to Z', 'Z to A'];
    sortBtns.forEach((b) => {   // the active chip shows its direction; tapping it again reverses
      const on = b.dataset.sort === state.sort, base = SORTS.find((x) => x.id === b.dataset.sort).label;
      b._lab.textContent = on ? base + ' ' + (state.reverse ? '\u2191' : '\u2193') : base;
      b.setAttribute('aria-label', on ? `Sorted by ${base}, ${state.reverse ? dirWords[1] : dirWords[0]}. Tap to reverse.` : `Sort by ${base}`);
    });
    selBtn.setAttribute('aria-pressed', String(state.selecting)); selBtn.classList.toggle('active', state.selecting);
    selBtn.textContent = state.selecting ? 'Cancel' : 'Select';
    root.classList.toggle('sg-selecting', state.selecting);
    selbar.hidden = !state.selecting;
    const n = state.selected.size;
    selInfo.textContent = n ? `${fmt(n)} selected` : 'Tap songs to select';
    mkTape.textContent = n ? `Make tape from ${fmt(n)} ${n === 1 ? 'song' : 'songs'}` : 'Make tape';
    mkTape.disabled = !n; addTape.disabled = !n;
    selAll.textContent = n && n >= state.view.shown ? 'Clear' : `Select all ${fmt(state.view.shown)}`;
  }

  function paintEmpty() {
    const v = state.view;
    empty.hidden = v.shown > 0;
    if (v.shown > 0) return;
    empty.textContent = '';
    if (!v.total) {
      empty.append(el('b', '', 'No songs yet'), el('span', '', 'Scan your phone and every song on it shows up here.'));
      if (deps.scanNow) { const b = el('button', 'sg-act sg-act-main', 'Scan music'); b.type = 'button'; b.addEventListener('click', () => { Promise.resolve(deps.scanNow()).catch(() => {}); }); empty.append(b); }
    } else empty.append(el('b', '', 'No songs match'), el('span', '', `Nothing for “${state.query.slice(0, 40)}”. Try fewer words.`));
  }

  // ── rows ───────────────────────────────────────────────────────────────────
  function makeRow() {
    const r = el('div', 'sg-item'); r.setAttribute('role', 'option');
    const chk = el('span', 'sg-chk'); chk.setAttribute('aria-hidden', 'true');
    const main = el('button', 'sg-main'); main.type = 'button';
    const t = el('span', 'sg-title'), s = el('span', 'sg-sub');
    const art = el('span', 'sg-art'); art.setAttribute('aria-hidden', 'true');   // the grid tile's record (hidden in the list)
    const artL = el('span', 'sg-art-l'); art.append(artL);                          // its label, with the title's initial (a song with no album)
    const sleeve = el('span', 'sg-cover'); art.append(sleeve);                       // or its album's sleeve, the record peeking out of it (R3-10)
    main.append(art, t, s);
    const d = el('span', 'sg-dur');
    const add = el('button', 'sg-add'); add.type = 'button';
    if (deps.songMenu) { add.dataset.form = 'more'; add.innerHTML = MORE_ICON; } else add.textContent = '+';   // R5-04: the song's menu (Play next, Add to queue, Add to a tape)
    r.append(chk, main, d, add);
    r._ = { chk, main, t, s, d, add, art, artL, sleeve, cv: null, cover: null, i: -1 };
    bindRow(r);
    return r;
  }

  function bindRow(r) {
    const { main, add } = r._;
    let timer = 0, sx = 0, sy = 0, long = false;
    const clear = () => { clearTimeout(timer); timer = 0; };
    main.addEventListener('pointerdown', (e) => {
      long = false; sx = e.clientX; sy = e.clientY; clear();
      if (!state.selecting && e.pointerType !== 'mouse') timer = setTimeout(() => { timer = 0; long = true; if (allows('button')) enterSelect(r._.i); }, LONG_PRESS_MS);
    });
    main.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) clear(); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) main.addEventListener(ev, clear);
    main.addEventListener('contextmenu', (e) => { e.preventDefault(); });   // the long press is ours, not the browser's menu
    main.addEventListener('click', () => { if (long) { long = false; return; } onRowTap(r._.i); });
    add.addEventListener('click', (e) => { e.stopPropagation(); if (!allows('button')) return; const e2 = state.view.rows[r._.i]; if (!e2) return; if (deps.songMenu) deps.songMenu(e2.t); else addOne(e2.t); });
  }

  const SLEEVE_PX = 88;   // the sleeve's side on the tile (songs.css .sg-cover)
  function paintSleeve(q, a) {
    q.sleeve.style.backgroundImage = a && a.coverUrl ? `url(${JSON.stringify(String(a.coverUrl))})` : '';
    if (!a || a.coverUrl) { if (q.cv) q.cv.hidden = true; return; }
    if (!q.cv) { q.cv = document.createElement('canvas'); q.sleeve.append(q.cv); }
    const S = Math.round(SLEEVE_PX * Math.min(2.5, Math.max(1, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1)));
    q.cv.hidden = false;
    if (q.cv.width !== S) { q.cv.width = S; q.cv.height = S; }
    try { paintCover(q.cv.getContext('2d'), S, specForAlbum(a)); } catch { /* no 2d context: the sleeve's plain face shows */ }
  }

  function bindData(r, i) {
    const e = state.view.rows[i], t = e.t, q = r._;
    q.i = i;
    if (geo.cols > 1) {
      r.style.transform = `translate(${(i % geo.cols) * (geo.tileW + TILE_GAP)}px, ${topOf(i)}px)`;
      r.style.width = `${geo.tileW}px`;
    } else { r.style.transform = `translateY(${i * ROW_H}px)`; r.style.width = ''; }
    r.id = `sg-opt-${i}`;
    r.setAttribute('aria-posinset', String(i + 1)); r.setAttribute('aria-setsize', String(state.view.shown));
    const un = unsupportedReason(t);
    q.t.textContent = t.title || 'Untitled';
    // the tile wears its album's sleeve, the very cover the Records carousel shows for that album (its painted cover, or the embedded
    // artwork), with the record peeking out of it; the title's letter on a plain disc only when the song has no album (R3-10). Drawn only on
    // the grid rung (the list hides it), and repainted only when the tile now shows another album.
    if (geo.cols > 1) {
      if (!arts) arts = songCovers(tracksNow());
      const a = arts.get(t) || null;
      q.art.dataset.art = a ? 'cover' : 'letter';
      q.art.dataset.kind = a && a.kind === 'cd' ? 'cd' : 'vinyl';   // a CD album's songs show a CD peeking out of the sleeve, not a record (R8-09)
      q.artL.textContent = a ? '' : tileGlyph(t.title);
      if (a !== q.cover) { q.cover = a; paintSleeve(q, a); }
    } else q.artL.textContent = tileGlyph(t.title);
    const where = t.source === 'server' ? (t.unavailable ? 'server offline' : 'server') : '';   // a song from the music server says so (and when it cannot play right now)
    q.s.textContent = un ? `${t.artist || ''}${t.artist ? ' · ' : ''}unsupported format` : [t.artist, t.album, where].filter(Boolean).join(' · ');
    q.d.textContent = dur(t.durationSec);
    const sel = state.selected.has(t.id), on = !!t.id && t.id === state.playingId;
    r.className = 'sg-item' + (un || t.unavailable ? ' unsup' : '') + (sel ? ' sel' : '') + (on ? ' on' : '') + (i === state.cursor ? ' cur' : '');
    r.setAttribute('aria-selected', String(state.selecting ? sel : on));
    q.main.setAttribute('aria-label', `${t.title || 'Untitled'}${t.artist ? ', ' + t.artist : ''}${dur(t.durationSec) ? ', ' + dur(t.durationSec) : ''}${un ? ', unsupported format' : where ? ', from your ' + (t.unavailable ? 'music server, offline' : 'music server') : ''}. ${state.selecting ? (sel ? 'Selected. Tap to unselect.' : 'Tap to select.') : 'Tap to play.'}`);
    q.add.setAttribute('aria-label', deps.songMenu ? `More for ${t.title || 'this song'}: play next, add to queue, add to a tape` : `Add ${t.title || 'this song'} to a tape`);
    q.add.tabIndex = state.selecting ? -1 : 0;
  }

  function renderRows() {
    if (!state.view) return;
    viewH = scroll.clientHeight || viewH || 480;
    const lw = virtualWindow({ count: lineCount(), rowH: geo.rowH, scrollTop: scroll.scrollTop, viewH, overscan: geo.cols > 1 ? 2 : OVERSCAN });
    const w = { from: lw.from * geo.cols, to: Math.min(state.view.shown, lw.to * geo.cols) };
    for (const [i, r] of rows) if (i < w.from || i >= w.to) { rows.delete(i); r.remove(); free.push(r); }
    for (let i = w.from; i < w.to; i++) {
      let r = rows.get(i);
      if (!r) { r = free.pop() || makeRow(); rows.set(i, r); scroll.append(r); }
      bindData(r, i);
    }
    railThumb();
  }

  let raf = 0;
  const schedule = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; renderRows(); }); };
  scroll.addEventListener('scroll', schedule, { passive: true });

  // ── interactions ───────────────────────────────────────────────────────────
  async function onRowTap(i) {
    if (!allows('button')) return;
    const e = state.view.rows[i]; if (!e) return;
    state.cursor = i;
    if (state.selecting) { toggle(e.t.id); return; }
    const why = unsupportedReason(e.t);
    if (why) { deps.toast && deps.toast(`Cannot play “${e.t.title || 'this song'}”: ${why}`); return; }
    if (e.t.unavailable) { deps.toast && deps.toast('Your music server cannot be reached right now. The songs on this phone still play.'); return; }
    const q = queueFrom(state.view.rows, i);
    try { await deps.playFrom(q.tracks, { truncated: q.truncated, total: state.view.shown - i }); } catch { /* playFrom reports its own failure */ }
  }

  function toggle(id) {
    if (!id) return;
    if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    paintBar(); for (const [i, r] of rows) bindData(r, i);
  }
  function enterSelect(i) {
    state.selecting = true;
    const e = state.view.rows[i]; if (e && e.t.id) state.selected.add(e.t.id);
    paintBar(); for (const [k, r] of rows) bindData(r, k);
    try { navigator.vibrate && navigator.vibrate(12); } catch { /* */ }
  }
  function exitSelect() {
    if (!state.selecting && !state.selected.size) return false;
    state.selecting = false; state.selected.clear();
    paintBar(); for (const [i, r] of rows) bindData(r, i);
    return true;
  }
  const selectedTracks = () => { const out = []; for (const e of state.view.rows) if (state.selected.has(e.t.id)) out.push(e.t); return out; };

  selBtn.addEventListener('click', () => { if (!allows('button')) return; if (state.selecting) exitSelect(); else { state.selecting = true; paintBar(); for (const [i, r] of rows) bindData(r, i); } });
  selDone.addEventListener('click', () => { exitSelect(); });
  selAll.addEventListener('click', () => {
    if (state.selected.size >= state.view.shown) state.selected.clear(); else for (const e of state.view.rows) if (e.t.id) state.selected.add(e.t.id);
    paintBar(); for (const [i, r] of rows) bindData(r, i);
  });
  mkTape.addEventListener('click', () => {
    if (!allows('button')) return;
    const tracks = selectedTracks(); if (!tracks.length) return;
    const mt = deps.mixtapes && deps.mixtapes(); if (!mt) return;
    const made = mt.quickMake(tracks);
    if (made && made.length) exitSelect();
  });
  addTape.addEventListener('click', () => {
    if (!allows('button')) return;
    const tracks = selectedTracks(); if (!tracks.length) return;
    const mt = deps.mixtapes && deps.mixtapes(); if (!mt) return;
    mt.chooseTape(tracks, { onDone: () => exitSelect() });
  });
  function addOne(t) { const mt = deps.mixtapes && deps.mixtapes(); if (mt) mt.chooseTape([t], { title: `“${(t.title || '').slice(0, 24)}”` }); }

  function setSort(id) {
    if (!allows('button')) return;
    if (state.sort === id) state.reverse = !state.reverse; else { state.sort = id; state.reverse = false; }
    save(); rebuild({ keepScroll: false });
  }

  let qt = 0;
  search.addEventListener('input', () => {
    clearTimeout(qt);
    qt = setTimeout(() => { state.query = search.value; rebuild({ keepScroll: false }); }, 140);
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') search.blur(); });

  // keyboard on the list: arrows / page / home / end move the cursor, Enter plays (or toggles), Space toggles in select mode
  scroll.addEventListener('keydown', (e) => {
    if (!state.view || !state.view.shown) return;
    const page = Math.max(1, Math.floor((scroll.clientHeight || 400) / geo.rowH) - 1) * geo.cols;
    const k = e.key; let c = state.cursor;
    if (k === 'ArrowDown') c += geo.cols; else if (k === 'ArrowUp') c -= geo.cols; else if (geo.cols > 1 && k === 'ArrowRight') c++; else if (geo.cols > 1 && k === 'ArrowLeft') c--;
    else if (k === 'PageDown') c += page; else if (k === 'PageUp') c -= page; else if (k === 'Home') c = 0; else if (k === 'End') c = state.view.shown - 1;
    else if (k === 'Enter' || (k === ' ' && state.selecting)) { e.preventDefault(); onRowTap(state.cursor); return; } else return;
    e.preventDefault();
    c = Math.max(0, Math.min(state.view.shown - 1, c)); state.cursor = c;
    const top = topOf(c);
    if (top < scroll.scrollTop) scroll.scrollTop = top; else if (top + geo.rowH > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + geo.rowH - scroll.clientHeight;
    renderRows();
    scroll.setAttribute('aria-activedescendant', `sg-opt-${c}`);
  });

  // ── the A-Z rail (fast scroller) ───────────────────────────────────────────
  let railLetters = [];
  const thumb = el('div', 'sg-thumb'); rail.append(thumb);
  function paintRail() {
    for (const c of [...rail.querySelectorAll('.sg-rl')]) c.remove();
    const h = listWrap.clientHeight || 400;
    railLetters = thinLetters(state.view.letters, Math.max(0, Math.floor((h - 16) / 17)));
    for (const l of railLetters) { const s = el('span', 'sg-rl', l.letter); rail.insertBefore(s, thumb); }
    rail.classList.toggle('sg-nolet', !railLetters.length);
    railThumb();
  }
  function railThumb() {
    const max = Math.max(1, totalH() - scroll.clientHeight);
    const frac = Math.max(0, Math.min(1, scroll.scrollTop / max));
    const h = listWrap.clientHeight || 400;
    thumb.style.transform = `translateY(${Math.round(frac * Math.max(0, h - 56 - 8))}px)`;
    thumb.hidden = totalH() <= scroll.clientHeight;
  }
  let dragging = false, hideT = 0;
  function jumpTo(clientY) {
    if (!state.view || !state.view.shown) return;
    const r = rail.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientY - r.top - 8) / Math.max(1, r.height - 16)));
    let index;
    if (railLetters.length) { const k = Math.min(railLetters.length - 1, Math.floor(frac * railLetters.length)); index = railLetters[k].index; bubble.textContent = railLetters[k].letter; }
    else { index = Math.round(frac * (state.view.shown - 1)); bubble.textContent = `${fmt(index + 1)}`; }
    scroll.scrollTop = topOf(index);
    renderRows();
    bubble.hidden = false; bubble.classList.toggle('sg-bubble-wide', !railLetters.length);
  }
  rail.addEventListener('pointerdown', (e) => {
    if (!allows('list-scroll') && !allows('button')) return;
    dragging = true; try { rail.setPointerCapture(e.pointerId); } catch { /* */ }
    clearTimeout(hideT); rail.classList.add('on'); jumpTo(e.clientY); e.preventDefault();
  });
  rail.addEventListener('pointermove', (e) => { if (dragging) jumpTo(e.clientY); });
  const endDrag = () => { if (!dragging) return; dragging = false; rail.classList.remove('on'); hideT = setTimeout(() => { bubble.hidden = true; }, 500); };
  rail.addEventListener('pointerup', endDrag); rail.addEventListener('pointercancel', endDrag);
  // while the list scrolls by finger, show the letter of the top row too
  scroll.addEventListener('scroll', () => {
    if (dragging || !state.view || !state.view.letters.length) return;
    bubble.textContent = letterAt(state.view.letters, Math.floor(scroll.scrollTop / geo.rowH) * geo.cols); bubble.classList.remove('sg-bubble-wide'); bubble.hidden = false;
    clearTimeout(hideT); hideT = setTimeout(() => { bubble.hidden = true; }, 650);
  }, { passive: true });

  // ── life cycle ─────────────────────────────────────────────────────────────
  let changeT = 0;
  const off = deps.subscribe ? deps.subscribe(() => { clearTimeout(changeT); changeT = setTimeout(() => { if (!host.hidden) { rebuild(); if (state.layout === 'arc') arc.refresh(); } else dirty = true; }, 250); }) : null;
  let dirty = false;
  function relayout() {   // the width or the rung changed: the grid's columns (and so the spacer) follow
    const was = geo.cols, first = Math.floor(scroll.scrollTop / geo.rowH) * geo.cols;
    measure();
    spacer.style.height = `${totalH()}px`;
    if (was !== geo.cols) { for (const [, r] of rows) { r.remove(); free.push(r); } rows.clear(); scroll.scrollTop = topOf(first); }
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!host.isConnected || !state.view) return; relayout(); viewH = scroll.clientHeight; paintRail(); renderRows(); }) : null;
  if (ro) ro.observe(listWrap);

  // ── the zoom ladder: arc <-> list ───────────────────────────────────────────
  const ladder = songsLadder();
  const cursor = new ZoomCursor(ladder, { startIndex: ladder.indexOfKeyOr(state.layout, 0) });
  let backTo = '';   // the rung Back returns to: the one this rung was reached from, when that one is further in
  function setLayout(key, { focus = false } = {}) {
    if (!LAYOUTS.includes(key)) return;
    const was = state.layout;
    if (was !== key) backTo = LAYOUTS.indexOf(was) < LAYOUTS.indexOf(key) ? was : '';
    state.layout = key;
    cursor.jumpTo(ladder.indexOfKey(key));
    try { store && store.setItem(LAYOUT_KEY, key); } catch { /* private mode */ }
    root.hidden = key === 'arc';
    root.classList.toggle('sg-grid', key === 'grid');
    arc.el.hidden = key !== 'arc';
    host.dataset.songsLayout = key;
    viewSw.set(LAYOUTS.indexOf(key));
    scroll.setAttribute('aria-label', key === 'grid' ? 'All songs, as tiles' : 'All songs');
    if (key === 'arc') {
      exitSelect();
      arc.onShow();
      if (focus && was !== key) arc.focus();
    } else {
      relayout();
      viewH = scroll.clientHeight || viewH; paintRail(); renderRows();
      if (focus && was !== key) try { scroll.focus({ preventScroll: true }); } catch { /* */ }
    }
  }
  const onStep = (_moved, { index }) => {
    if (!allows('button')) { cursor.jumpTo(ladder.indexOfKey(state.layout)); return; }
    setLayout(ladder.rungs[index].key, { focus: true });
  };
  const detachArcPinch = attachPinchLadder(arc.el, { cursor, onStep, touchAction: 'pan-y' });
  const detachListPinch = attachPinchLadder(root, { cursor, onStep });

  rebuild({ keepScroll: false });
  setLayout(state.layout);

  return {
    state,
    onShow() {
      if (dirty || builtFor !== (deps.getTracks() || [])) { dirty = false; rebuild(); } else { viewH = scroll.clientHeight; renderRows(); paintRail(); }
      if (state.layout === 'arc') arc.onShow();
    },
    onHide() { exitSelect(); },
    refresh() { rebuild(); arc.refresh(); },
    markPlaying(id) { if (id === state.playingId) return; state.playingId = id || ''; for (const [i, r] of rows) bindData(r, i); arc.markPlaying(state.playingId); },
    get selecting() { return state.selecting; },
    exitSelect,
    get layout() { return state.layout; },
    setLayout,
    /** Back from the grid or the list: return to the rung it was reached from (the arc after the Arc / List switch, one rung in after a
     *  pinch); true when it did. */
    zoomIn() {
      if (state.layout === 'arc') return false;
      const to = backTo || LAYOUTS[LAYOUTS.indexOf(state.layout) - 1];
      setLayout(to, { focus: true });
      if (to !== 'arc') backTo = 'arc';
      return true;
    },
    /** Back button: leave select mode first; true when it did */
    back() { return exitSelect(); },
    scrollToIndex(i) { scroll.scrollTop = Math.max(0, topOf(i)); renderRows(); },
    destroy() { off && off(); ro && ro.disconnect(); detachArcPinch(); detachListPinch(); arc.destroy(); },
    _rows: rows, _scroll: scroll, _arc: arc,
  };
}
