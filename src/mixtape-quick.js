// ─────────────────────────────────────────────────────────────────────────────
// mixtape-quick.js — ONE-TAP MIXTAPES (pure; no DOM, no storage, no clock: ids, time and randomness are passed in).
//
//   tapesFromTracks(tracks, { name, ids })   -> { tapes: [mixtape], used, leftOff }   an album / a selection / a queue as one or more tapes
//   appendToTape(mixtape, tracks)            -> { mixtape, added, duplicates, skipped }  onto side A, then side B, caps respected
//   albumTapeName(album, artist)             -> '<Album> / <Artist>' (clipped to the tape-name limit)
//   quickMixPick({ queue, recent, library, rand, n })  -> { tracks, source: 'queue'|'recent'|'random', label }
//
// The caps are READ from mixtape.js (TAPES, MAX_SONGS_PER_SIDE, canAdd / addMany): nothing here knows how long a side is, so a change of the
// caps there is a change here. A selection that does not fit one tape (over 5,000 songs) becomes several ("Name 1/2", "Name 2/2") rather than silently losing songs;
// what could not be placed at all (a song longer than a whole side) is counted in `leftOff` so the UI can say so.
// ─────────────────────────────────────────────────────────────────────────────
import { addMany, withTape, makeTrackRef, trackKey, MAX_NAME, MAX_SONGS_PER_SIDE, MAX_SONGS_PER_SIDE_LP, TAPES, sideCapacity, createMixtape, refSeconds, DEFAULT_TAPE } from './mixtape.js';
import { draftToMixtape } from './mixtape-suggest.js';
import { unsupportedReason } from './formats.js';

const clip = (s, max = MAX_NAME) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, Math.max(1, max - 1)).trimEnd() + '…' : t; };
/** Shortened by whole words, never inside a word and with no ellipsis ("Lift Your Skinny Fists", not "Lift Your Skinny Fis…", R7-09; the
 *  name is a label the person can edit, and the "Tape made" card names it whole: R8-18); a first word longer than `max` alone is cut by
 *  characters, as a last resort. */
const clipWords = (s, max = MAX_NAME) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const words = t.split(' ');
  let out = '';
  for (const w of words) { const next = out ? out + ' ' + w : w; if (next.length > max - 1) break; out = next; }
  out = out.replace(/[\s,.;:·•\/|–—-]+$/, '');
  return out || clip(t, max);
};
const identOf = (t) => (t && t.id) || trackKey(t || {});

/** "<Album> / <Artist>" (the one-tap album tape's name), with the album shortened first so the artist stays readable. */
export function albumTapeName(album, artist, max = MAX_NAME) {
  const al = String(album || '').replace(/\s+/g, ' ').trim(), ar = String(artist || '').replace(/\s+/g, ' ').trim();
  if (al && ar) {
    const full = `${al} / ${ar}`;
    if (full.length <= max) return full;
    const arClip = clipWords(ar, Math.min(ar.length, Math.floor(max * 0.4)));
    return `${clipWords(al, Math.max(8, max - arClip.length - 3))} / ${arClip}`;
  }
  return clipWords(al || ar || 'Mixtape', max);
}

const fitsAll = (tracks) => draftToMixtape({ id: 'probe', name: 'probe', tagline: '', tracks }).tracks.length === tracks.length;

/** How many tracks from the START of `list` fit one tape (an A|B split, any tape length) — a contiguous prefix, so order is kept. */
function prefixThatFits(list) {
  const top = Math.min(list.length, 2 * MAX_SONGS_PER_SIDE_LP);   // a Long play tape holds 2,500 a side: one playlist is one tape (R5-07)
  if (fitsAll(list.slice(0, top))) return top;
  let lo = 0, hi = top;            // fits(lo) holds (0 trivially), fits(hi) does not
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fitsAll(list.slice(0, mid))) lo = mid; else hi = mid; }
  return lo;
}

/**
 * Pour `tracks` (in order) onto as many tapes as it takes. Every tape is LONG PLAY (the decided default: no minutes limit, 2,500 songs a side), poured in an
 * even A|B split (draftToMixtape), so side A fills first and B takes the rest and no song is refused for its length; only a list of more than 5,000
 * songs needs a second tape (R5-07: one playlist is one tape). leftOff counts what cannot be placed at all (nothing, today: kept for a future finite default).
 * opts = { name, ids: () => id, max: number of tapes at most (default 6), autoReverse }
 */
export function tapesFromTracks(tracks, { name = '', ids, max = 6, autoReverse = true, tagline = '' } = {}) {
  const seen = new Set();
  let rest = (Array.isArray(tracks) ? tracks : []).filter((t) => {
    if (!t || typeof t !== 'object' || !t.title) return false;
    const k = identOf(t); if (seen.has(k)) return false; seen.add(k); return true;
  });
  const tapes = [];
  let leftOff = 0;
  const parts = [];
  while (rest.length && parts.length < max) {
    const k = prefixThatFits(rest);
    if (k < 1) { leftOff++; rest = rest.slice(1); continue; }   // one song longer than a whole side
    parts.push(rest.slice(0, k)); rest = rest.slice(k);
  }
  leftOff += rest.length;
  const base = clip(name || 'Mixtape');
  parts.forEach((part, i) => {
    const id = typeof ids === 'function' ? ids() : `mt-q${i}`;
    const title = parts.length > 1 ? `${clip(base, MAX_NAME - 4)} ${i + 1}/${parts.length}` : base;
    const m = withTape(draftToMixtape({ id, name: title, tagline, tracks: part }, { id }), DEFAULT_TAPE);   // decided: Long play (no minutes limit, 2,500 a side) for one-tap tapes; the A|B split stays the even one the smallest cassette gave
    tapes.push({ ...m, name: title, autoReverse });
  });
  return { tapes, used: parts.reduce((n, p) => n + p.length, 0), leftOff };
}

/** Append library tracks to an existing tape: side A first, what does not fit there goes to B. Songs already on the tape are not added twice. */
export function appendToTape(m, tracks) {
  const have = new Set([...m.sides.A, ...m.sides.B].flatMap((r) => [r.id, trackKey(r)]).filter(Boolean));
  const fresh = [];
  let duplicates = 0;
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t || !t.title) continue;
    if ((t.id && have.has(t.id)) || have.has(trackKey(t))) { duplicates++; continue; }
    have.add(identOf(t)); have.add(trackKey(t)); fresh.push(t);
  }
  const a = addMany(m, 'A', fresh);
  const b = addMany(a.mixtape, 'B', a.skipped.map((s) => s.track));
  return { mixtape: b.mixtape, added: a.added + b.added, duplicates, skipped: b.skipped.map((s) => ({ track: s.track, reason: s.reason })) };
}

/** Which songs a "Quick mix" button makes a tape from, in order of preference: the queue, then what was played lately, then 20 at random. */
export function quickMixPick({ queue = [], recent = [], library = [], rand = Math.random, n = 20 } = {}) {
  const ok = (t) => t && t.title && (t.file || t.mediaId != null) && !unsupportedReason(t);
  const uniq = (list) => { const s = new Set(); return list.filter((t) => { const k = identOf(t); if (!ok(t) || s.has(k)) return false; s.add(k); return true; }); };
  const q = uniq(queue);
  if (q.length >= 2) return { tracks: q.slice(0, n), source: 'queue', label: 'your queue' };
  const r = uniq(recent);
  if (r.length >= 5) return { tracks: r.slice(0, n), source: 'recent', label: 'what you played lately' };
  const pool = uniq(library);
  const out = pool.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return { tracks: out.slice(0, n), source: 'random', label: `${Math.min(n, out.length)} random songs` };
}

/** "Quick mix · 4 Jun" */
export function quickMixName(date = new Date()) {
  try { return `Quick mix · ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`; } catch { return 'Quick mix'; }
}

export { sideCapacity, TAPES, refSeconds, makeTrackRef, createMixtape, DEFAULT_TAPE };
