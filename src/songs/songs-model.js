// songs-model.js — the pure model behind the Songs section: every track on the phone as ONE flat list.
// No DOM, no timers. Built to stay smooth at 20,000 rows: sort keys are folded once per library change (not per comparison),
// sorting compares plain strings, search is an indexOf over a prebuilt haystack, and the list is drawn through virtualWindow().
//
//   const entries = prepare(libraryTracks);                     // cached by array identity
//   const view = buildView(entries, { sort: 'title', reverse: false, query: '' });
//   view.rows[i].t           the library track            view.letters  [{ letter, index }] for the A-Z rail ([] when the sort has no letters)
//   view.total / view.shown  all songs / songs after the search
import { hashSeed, coverSpec } from '../turntable/covers.js';
import { stripDiscLabel, groupTracks, shelfItems } from '../albums.js';
import { albumsToCoverflow } from '../turntable/library-layout.js';

export const SORTS = Object.freeze([
  Object.freeze({ id: 'title', label: 'Title', letters: true }),
  Object.freeze({ id: 'artist', label: 'Artist', letters: true }),
  Object.freeze({ id: 'album', label: 'Album', letters: true }),
  Object.freeze({ id: 'added', label: 'Newest', letters: false }),
  Object.freeze({ id: 'duration', label: 'Length', letters: false }),
]);
export const DEFAULT_SORT = 'title';
export const sortIds = () => SORTS.map((s) => s.id);
export const isSort = (id) => SORTS.some((s) => s.id === id);

/** lower case, accents and compatibility forms folded, whitespace collapsed: the form both sorting and searching compare. */
export function fold(s) {
  let x = String(s == null ? '' : s).toLowerCase();
  try { x = x.normalize('NFKD').replace(/[̀-ͯ]/g, ''); } catch { /* no normalize: keep the lower-cased text */ }
  return x.replace(/\s+/g, ' ').trim();
}

/** 'A'..'Z' for a name that starts with a Latin letter (leading punctuation / digits skipped for the letter test only), else '#'. */
export function letterOf(folded) {
  const m = /[^\s"'`([{<*_.\-–—!¡¿?]/.exec(folded || '');
  const c = m ? folded[m.index] : '';
  return c >= 'a' && c <= 'z' ? c.toUpperCase() : '#';
}

const cache = new WeakMap();

/** One entry per track with its folded sort keys. Cached per tracks array (the library hands over a new array when it changes). */
export function prepare(tracks) {
  if (!Array.isArray(tracks)) return [];
  const hit = cache.get(tracks);
  if (hit) return hit;
  const out = new Array(tracks.length);
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const title = fold(t.title), artist = fold(t.albumArtist || t.artist), album = fold(t.album);
    out[i] = { t, i, title, artist, album, added: Number(t.added) || 0, dur: Number(t.durationSec) || 0, hay: `${title}\u0001${fold(t.artist)}\u0001${album}\u0001${fold(t.albumArtist)}` };
  }
  cache.set(tracks, out);
  return out;
}

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const COMPARE = {
  title: (x, y) => cmpStr(x.title, y.title) || cmpStr(x.artist, y.artist) || x.i - y.i,
  artist: (x, y) => cmpStr(x.artist, y.artist) || cmpStr(x.album, y.album) || (x.t.discNo || 1) - (y.t.discNo || 1) || (x.t.trackNo || 1e6) - (y.t.trackNo || 1e6) || cmpStr(x.title, y.title) || x.i - y.i,
  album: (x, y) => cmpStr(x.album, y.album) || cmpStr(x.artist, y.artist) || (x.t.discNo || 1) - (y.t.discNo || 1) || (x.t.trackNo || 1e6) - (y.t.trackNo || 1e6) || cmpStr(x.title, y.title) || x.i - y.i,
  added: (x, y) => y.added - x.added || cmpStr(x.title, y.title) || x.i - y.i,        // newest first
  duration: (x, y) => y.dur - x.dur || cmpStr(x.title, y.title) || x.i - y.i,         // longest first
};

/** Rows matching every word of `query` (any order, in title / artist / album). An empty query keeps all. */
export function filterEntries(entries, query) {
  const words = fold(query).split(' ').filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((e) => words.every((w) => e.hay.includes(w)));
}

export function buildView(entries, { sort = DEFAULT_SORT, reverse = false, query = '' } = {}) {
  const s = isSort(sort) ? sort : DEFAULT_SORT;
  const rows = filterEntries(entries, query).slice().sort(COMPARE[s]);
  if (reverse) rows.reverse();
  const meta = SORTS.find((x) => x.id === s);
  const letters = [];
  if (meta.letters) {
    let last = null;
    for (let i = 0; i < rows.length; i++) {
      const l = letterOf(rows[i][s]);
      if (l !== last) { letters.push({ letter: l, index: i }); last = l; }
    }
  }
  return { rows, letters, sort: s, reverse: !!reverse, total: entries.length, shown: rows.length };
}

/** The letter shown for row `index` while the list scrolls / the rail is dragged ('' when the sort has no letters). */
export function letterAt(letters, index) {
  let cur = '';
  for (const l of letters) { if (l.index <= index) cur = l.letter; else break; }
  return cur;
}

/** Rail letters thinned to fit `slots` rows of room (always keeps the first and last): [{letter, index}]. */
export function thinLetters(letters, slots) {
  if (slots < 2) return [];
  if (letters.length <= slots) return letters;
  const out = [], step = (letters.length - 1) / (slots - 1);
  for (let k = 0; k < slots; k++) out.push(letters[Math.round(k * step)]);
  return out;
}

/** The tracks to queue for a tap on row `index`: that row and the rest in list order, capped (the vinyl record draws one band per queued song). */
export const QUEUE_CAP = 300;
export function queueFrom(rows, index, cap = QUEUE_CAP) {
  const from = Math.max(0, Math.min(rows.length - 1, index | 0));
  return { tracks: rows.slice(from, from + cap).map((e) => e.t), start: 0, truncated: rows.length - from > cap };
}

// ── a grid tile's record wears its album's art (review R3-10) ──
/** The album a track belongs to, as the Records shelf groups it (album artist, album title without its disc label); '' for none. */
export function albumKeyOf(t) {
  const album = String((t && t.album) || '').trim();
  if (!album) return '';
  const artist = (t.albumArtist && String(t.albumArtist).trim()) || String(t.artist || '').trim() || 'Unknown Artist';
  return `${artist}\u0000${stripDiscLabel(album) || album}`;
}
/**
 * Every album's art for the tiles: { url } when any of its tracks carries embedded artwork, and always the album's own label colours
 * ({ hue: [h0, h1] }, the same pair the record label on the turntable is painted with, src/turntable/label-art.js), so two songs of one
 * album wear the same record. -> Map(albumKey -> { url: string|null, hue: [h0, h1] }). Pure; O(tracks).
 */
export function albumArtMap(tracks) {
  const m = new Map();
  for (const t of tracks || []) {
    const k = albumKeyOf(t);
    if (!k) continue;
    let a = m.get(k);
    if (!a) { a = { url: null, hue: coverSpec(hashSeed(k)).hue }; m.set(k, a); }
    if (!a.url && typeof t.coverUrl === 'string' && t.coverUrl) a.url = t.coverUrl;
  }
  return m;
}
/**
 * R3-10: every song's record as the Records carousel draws it: track -> { id, title, artist, kind, coverSeed, coverUrl? }, built the way the
 * library builds its shelf (src/library.js albums(): groupTracks -> shelfItems, then albumsToCoverflow), so a tile's cover is the very cover
 * the carousel shows for that album (the same seed, title and artist painted by covers.js paintCover, or the same embedded artwork). A song
 * with no album tag is left out: its tile keeps the plain letter disc. -> Map(track object -> album). Pure; O(tracks).
 */
export function songCovers(tracks) {
  const m = new Map();
  const list = Array.isArray(tracks) ? tracks.filter((t) => t && typeof t === 'object') : [];
  const items = shelfItems(groupTracks(list));
  const rows = items.map((it) => ({ id: it.id, kind: it.kind, album: it.label, artist: it.album.artist, coverUrl: (it.tracks.find((t) => t.coverUrl) || {}).coverUrl || null, tracks: [] }));
  const covers = albumsToCoverflow(rows);
  items.forEach((it, i) => {
    const c = covers[i]; if (!c) return;
    const a = { id: c.id, title: c.title, artist: c.artist, kind: c.kind, coverSeed: c.coverSeed, ...(c.coverUrl ? { coverUrl: c.coverUrl } : null) };
    for (const t of it.tracks) if (String(t.album || '').trim()) m.set(t, a);
  });
  return m;
}
/** The CSS background of a tile's label: the artwork, or the album's label gradient (as label-art.js paints it); '' for no album. */
export function tileArtCss(art) {
  if (!art) return '';
  if (art.url) return `center / cover no-repeat url(${JSON.stringify(String(art.url))})`;
  const [h0, h1] = art.hue;
  return `repeating-radial-gradient(circle, transparent 0 9px, rgba(255,255,255,.16) 9px 10px, transparent 10px 14px), linear-gradient(135deg, hsl(${h0} 62% 52%), hsl(${h1} 66% 30%))`;
}
