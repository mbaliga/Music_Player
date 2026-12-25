// songs-arc-model.js — the pure maths behind the Songs arc (src/songs/songs-arc.js): no DOM, no timers.
//
// The arc is a rotary selector hugging one edge of the page: the BOTTOM edge in portrait, the LEFT edge in landscape. Its centre sits
// off-screen, so only a slice of a big dial shows. Two rings share that centre:
//   the value ring (outer)   ticks for the values of the chosen category, spun behind a fixed pointer at the apex
//   the spoke ring (inner)   four fixed spokes, one per category (All / Genre / Artist / Year); the lit one is the category
//
// Angles: θ is measured from the apex (the point of the arc nearest the middle of the page), positive CLOCKWISE on screen. In portrait
// the apex points up, so +θ runs to the right; in landscape it points right, so +θ runs down. Value i sits at θ = i·pitch − rotation, so
// the value under the pointer (θ = 0) is round(rotation / pitch), and values increase to the right (portrait) / downwards (landscape).
//
//   const buckets = bucketize(prepare(tracks), 'genre')     [{ key, label, short, rows: [entry] }]  (entries from songs-model.prepare)
//   const g = arcGeometry(boxW, boxH)                       the dial box's own geometry (landscape when it is wider than tall)
//   const pitch = valuePitch(g, buckets.length)            radians between neighbouring ticks
//   indexAt(rotation, pitch, n)  rotationOf(i, pitch)  clampRotation(r, pitch, n)  thetaAt(g, x, y)  polar(g, r, θ)  ringAt(g, x, y)
import { buildView, fold, letterOf } from './songs-model.js';

export const CATEGORIES = Object.freeze([
  Object.freeze({ id: 'all', label: 'All', unit: 'letter' }),
  Object.freeze({ id: 'genre', label: 'Genre', unit: 'genre' }),
  Object.freeze({ id: 'artist', label: 'Artist', unit: 'artist' }),
  Object.freeze({ id: 'year', label: 'Year', unit: 'year' }),
]);
export const DEFAULT_CATEGORY = 'all';
export const isCategory = (id) => CATEGORIES.some((c) => c.id === id);
export const categoryIndex = (id) => Math.max(0, CATEGORIES.findIndex((c) => c.id === id));

// the order of songs inside a bucket: All reads by title; a genre, an artist or a year reads artist by artist, album by album, in track order
const BUCKET_SORT = { all: 'title', genre: 'artist', artist: 'artist', year: 'artist' };
const NONE = { genre: 'No genre', artist: 'Unknown artist', year: 'No year' };
const SHORT_CHARS = 12;

/** A label cut to `n` characters with an ellipsis (for the ticks; the readout always shows the whole name). */
export function shorten(s, n = SHORT_CHARS) {
  const t = String(s == null ? '' : s).trim();
  return t.length <= n ? t : t.slice(0, Math.max(1, n - 1)).trimEnd() + '\u2026';
}

const yearOf = (t) => { const y = Number(t && t.year); return Number.isFinite(y) && y >= 1000 && y < 3000 ? Math.trunc(y) : 0; };

/**
 * The library's songs grouped by one category, buckets in dial order:
 *   all     the first letter of the title (A–Z, then '#' for digits / other scripts); only letters that have songs
 *   genre   the genre tag, case- and accent-folded together (the first spelling met names it), A–Z, then "No genre"
 *   artist  album artist, else artist, folded the same way, A–Z, then "Unknown artist"
 *   year    the year tag, oldest first, then "No year"
 * Every song lands in exactly one bucket. Rows keep songs-model's entry shape ({ t, ... }) so queueFrom() works on them.
 */
export function bucketize(entries, category = DEFAULT_CATEGORY) {
  const cat = isCategory(category) ? category : DEFAULT_CATEGORY;
  const rows = buildView(Array.isArray(entries) ? entries : [], { sort: BUCKET_SORT[cat] }).rows;
  const map = new Map();
  let none = null;
  const add = (key, label, sortKey, e) => {
    let b = map.get(key);
    if (!b) { b = { key, label, short: shorten(label), sortKey, rows: [] }; map.set(key, b); }
    b.rows.push(e);
  };
  for (const e of rows) {
    if (cat === 'all') {
      const l = letterOf(e.title);
      add(l, l, l === '#' ? '\uffff' : l, e);
    } else if (cat === 'year') {
      const y = yearOf(e.t);
      if (y) add(String(y), String(y), y, e); else (none = none || { key: '', label: NONE.year, short: NONE.year, rows: [] }).rows.push(e);
    } else {
      const raw = cat === 'genre' ? e.t.genre : (e.t.albumArtist || e.t.artist);
      const label = String(raw == null ? '' : raw).trim();
      const k = fold(label);
      if (k) add(k, label, k, e); else (none = none || { key: '', label: NONE[cat], short: shorten(NONE[cat]), rows: [] }).rows.push(e);
    }
  }
  const out = [...map.values()].sort((a, b) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0));
  for (const b of out) delete b.sortKey;
  if (none) out.push(none);
  return out;
}

/** Where a remembered value key lands in a fresh bucket list (the first bucket when it is gone). */
export function indexOfKey(buckets, key) {
  const i = (buckets || []).findIndex((b) => b.key === key);
  return i < 0 ? 0 : i;
}

// ── geometry ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const EDGE_PAD = 8;          // px between the apex of the value ring and the dial box's inner edge
export const VALUE_BAND = 70;       // px of value ring (ticks + labels) measured inwards from the rim
export const TICK_MIN_PX = 26;      // the closest ticks may sit along the rim
export const TICK_MAX_PX = 64;      // the widest ticks spread when a category has few values
export const SPOKE_GAP_PX = 66;     // px between neighbouring spoke labels along their ring

/**
 * The dial's geometry inside its own box (bw × bh px). landscape = the box hugs the left edge (taller than wide), else the bottom edge.
 * Returns { landscape, cx, cy, R, rValueIn, rSpoke, rSpokeIn, rSpokeOut, apex, half, spokeHalf, span, depth }:
 *   R          rim radius of the value ring; its apex touches the box's inner edge (top in portrait, right in landscape) less EDGE_PAD
 *   half       the half-angle of the value ring that is on screen (it runs off the box's sides)
 *   rSpoke     radius of the spoke labels; spokeHalf the half-angle the spoke ring has on screen
 */
export function arcGeometry(bw, bh, { landscape } = {}) {
  const w = Math.max(1, Number(bw) || 0), h = Math.max(1, Number(bh) || 0);
  const land = landscape == null ? h > w : !!landscape;
  const span = land ? h : w;            // the length of the edge the arc hugs
  const depth = land ? w : h;           // how far the dial reaches into the page
  const R = Math.max(depth * 1.25, span * 0.8);
  const off = R + EDGE_PAD;             // centre to the box's inner edge... the centre sits (off − depth) beyond the outer edge
  const cx = land ? depth - off : span / 2;
  const cy = land ? span / 2 : off;
  const apex = land ? 0 : -Math.PI / 2;
  const behind = off - depth;           // centre to the page edge the arc hugs
  const halfAt = (r) => {
    if (r <= 0) return 0;
    const side = Math.asin(Math.min(1, (span / 2) / r));              // where the ring leaves the box's sides
    const edge = behind >= r ? 0 : Math.acos(Math.max(-1, Math.min(1, behind / r)));   // where it dips under the page edge
    return Math.max(0, Math.min(side, edge));
  };
  const rValueIn = R - VALUE_BAND;
  const rSpokeOut = rValueIn - 10;
  const rSpokeIn = Math.max(R * 0.2, R - (depth - EDGE_PAD) + 6);
  const rSpoke = (rSpokeOut + rSpokeIn) / 2 + 4;
  return { landscape: land, cx, cy, R, rValueIn, rSpoke, rSpokeIn, rSpokeOut, apex, half: halfAt(R), spokeHalf: halfAt(rSpoke), span, depth, bw: w, bh: h };
}

/** Screen point at radius r and dial angle θ. */
export function polar(g, r, theta) {
  const a = g.apex + theta;
  return { x: g.cx + r * Math.cos(a), y: g.cy + r * Math.sin(a) };
}
/** Normalise an angle to (−π, π]. */
export function wrapAngle(a) {
  let x = a % (2 * Math.PI);
  if (x <= -Math.PI) x += 2 * Math.PI; else if (x > Math.PI) x -= 2 * Math.PI;
  return x;
}
/** The dial angle θ (from the apex, clockwise) of a point in the box's coordinates. */
export function thetaAt(g, x, y) { return wrapAngle(Math.atan2(y - g.cy, x - g.cx) - g.apex); }
/** Distance of a point from the dial's centre. */
export function radiusAt(g, x, y) { return Math.hypot(x - g.cx, y - g.cy); }
/** Which ring a point is on: 'value' (outer band), 'spoke' (inner band) or null (off the dial). */
export function ringAt(g, x, y) {
  const r = radiusAt(g, x, y);
  if (r > g.R + 24) return null;
  if (r >= g.rValueIn - 4) return 'value';
  if (r >= g.rSpokeIn - 24) return 'spoke';
  return null;
}

/** Radians between neighbouring value ticks: spread across the visible arc when there are few values, never closer than TICK_MIN_PX. */
export function valuePitch(g, count) {
  const n = Math.max(1, count | 0);
  const px = Math.max(TICK_MIN_PX, Math.min(TICK_MAX_PX, (2 * g.half * g.R) / n));
  return px / g.R;
}
/** The four spokes' fixed angles, a fan centred on the apex, as far apart as the spoke ring's visible slice allows. */
export function spokeThetas(g, n = CATEGORIES.length) {
  if (n <= 1) return [0];
  const want = SPOKE_GAP_PX / Math.max(1, g.rSpoke);
  const fit = (g.spokeHalf * 0.86 * 2) / (n - 1);
  const p = Math.max(0.05, Math.min(want, fit));
  return Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * p);
}
/** The spoke nearest a dial angle. */
export function spokeAt(g, theta, n = CATEGORIES.length) {
  const th = spokeThetas(g, n);
  let best = 0;
  for (let i = 1; i < th.length; i++) if (Math.abs(th[i] - theta) < Math.abs(th[best] - theta)) best = i;
  return best;
}

// ── rotation ↔ value ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const rotationOf = (index, pitch) => (index | 0) * pitch;
export function clampRotation(rotation, pitch, count) {
  const max = Math.max(0, (count - 1)) * pitch;
  return Math.max(0, Math.min(max, Number(rotation) || 0));
}
/** The value under the pointer. */
export function indexAt(rotation, pitch, count) {
  if (!(count > 0) || !(pitch > 0)) return -1;
  return Math.max(0, Math.min(count - 1, Math.round((Number(rotation) || 0) / pitch)));
}
/** Where a released dial comes to rest: on the nearest value. */
export const snapRotation = (rotation, pitch, count) => rotationOf(Math.max(0, indexAt(rotation, pitch, count)), pitch);
/** The value a tap at dial angle θ lands on. */
export const indexAtTheta = (rotation, theta, pitch, count) => indexAt(rotation + theta, pitch, count);
/** Rotation after a finger moved along the ring from θ0 to θ1: the scale follows the finger. */
export const dragRotation = (rotation, theta0, theta1) => rotation - wrapAngle(theta1 - theta0);
/** The value indices on screen (plus `margin` either side) for a rotation: [lo, hi] inclusive; [0, −1] when empty. */
export function visibleRange(rotation, pitch, count, half, margin = 2) {
  if (!(count > 0) || !(pitch > 0)) return [0, -1];
  const lo = Math.floor((rotation - half) / pitch + 1e-9) - margin, hi = Math.ceil((rotation + half) / pitch - 1e-9) + margin;   // (float slack)
  return [Math.max(0, lo), Math.min(count - 1, hi)];
}
/** Label every `stride`-th tick so the labels never overlap: tangential labels (portrait) need their width, radial ones (landscape) their height. */
export function labelStride(g, pitch, maxChars, charPx = 7) {
  const gap = pitch * g.R;
  if (!(gap > 0)) return 1;
  const need = g.landscape ? 15 : Math.max(1, maxChars) * charPx + 10;
  return Math.max(1, Math.ceil(need / gap));
}
/** The rotation (degrees) for a label at dial angle θ: tangential in portrait (upright at the apex), radial in landscape (level at the apex). */
export function labelAngle(g, theta) {
  const deg = ((g.apex + theta) * 180) / Math.PI;
  return g.landscape ? deg : deg + 90;
}

// ── where a spoke's name sits ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export const DIAL_FADE_PX = 32;       // the dial fades out over this much of its open edge (songs.css --sa-fade): portrait, the bottom
export const DIAL_FADE_LAND_PX = 24;  // landscape: the top and the bottom
export const SPOKE_CHAR_PX = 8.7;     // a 12 px mono capital with .12em tracking
export const SPOKE_LABEL_H = 16;
const SPOKE_MARGIN = 6;
/** The extent of a spoke name `chars` long, turned `angleDeg`: its half width and half height on screen. */
export function spokeLabelHalf(chars, angleDeg) {
  const w = Math.max(1, chars) * SPOKE_CHAR_PX + 8, h = SPOKE_LABEL_H, a = (angleDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { hx: (w / 2) * c + (h / 2) * s, hy: (w / 2) * s + (h / 2) * c };
}
/** The extent of a box w x h turned `angleDeg`: its half width and half height on screen. */
export function boxHalf(w, h, angleDeg) {
  const a = (angleDeg * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { hx: (w / 2) * c + (h / 2) * s, hy: (w / 2) * s + (h / 2) * c };
}
/** How far a spoke name sits from the centre (along its spoke): its ring, or further out along the spoke when the ring would put any of it
 *  outside the dial box or in the faded edge, never into the value ring. `box` = { w, h }, the spoke key's own size (its 48 px target, R4-07):
 *  when given, the whole key must also lie inside the dial box, not only its printed name. */
export function spokeLabelRadius(g, theta, angleDeg, chars, box = null) {
  const { hx, hy } = spokeLabelHalf(chars, angleDeg);
  const k = box && box.w > 0 && box.h > 0 ? boxHalf(box.w, box.h, angleDeg) : null;
  const over = (r) => {   // px of the name (or the key) outside where it may sit (0 = fits)
    const p = polar(g, r, theta);
    const y0 = g.landscape ? DIAL_FADE_LAND_PX : SPOKE_MARGIN, y1 = g.bh - (g.landscape ? DIAL_FADE_LAND_PX : DIAL_FADE_PX);
    let o = Math.max(0, SPOKE_MARGIN - (p.x - hx)) + Math.max(0, p.x + hx - (g.bw - SPOKE_MARGIN)) + Math.max(0, y0 - (p.y - hy)) + Math.max(0, p.y + hy - y1);
    if (k) o += Math.max(0, -(p.x - k.hx)) + Math.max(0, p.x + k.hx - g.bw) + Math.max(0, -(p.y - k.hy)) + Math.max(0, p.y + k.hy - g.bh);
    return o;
  };
  const top = g.rSpokeOut - Math.max(hx, hy) - 4;
  let best = g.rSpoke, bestOver = over(g.rSpoke);
  // slide along the spoke, outward first, then inward (never inside the spoke field's inner end): the first place it fits, else the least bad
  for (let d = 2; bestOver > 0 && d <= 120; d += 2) {
    for (const r of [g.rSpoke + d, g.rSpoke - d]) {
      if (r > top || r < g.rSpokeIn + Math.max(hx, hy)) continue;
      const o = over(r); if (o < bestOver - 1e-9) { best = r; bestOver = o; }
    }
  }
  return best;
}
/** Where a spoke key's centre goes: on its spoke at spokeLabelRadius, then, if even the best place along the spoke leaves part of the key
 *  outside the dial box (a short landscape box: the ring curves back to the screen's edge), moved just enough to be wholly on screen (R4-07). */
export function spokeLabelPoint(g, theta, angleDeg, chars, box = null) {
  const p = polar(g, spokeLabelRadius(g, theta, angleDeg, chars, box), theta);
  const t = spokeLabelHalf(chars, angleDeg), k = box && box.w > 0 && box.h > 0 ? boxHalf(box.w, box.h, angleDeg) : { hx: t.hx + SPOKE_MARGIN, hy: t.hy + SPOKE_MARGIN };
  const fit = (v, half, size) => (2 * half >= size ? size / 2 : Math.max(half, Math.min(size - half, v)));
  return { x: fit(p.x, k.hx, g.bw), y: fit(p.y, k.hy, g.bh) };
}

/** What the slider says to a screen reader. */
export function valueText(category, bucket) {
  const c = CATEGORIES.find((x) => x.id === category) || CATEGORIES[0];
  if (!bucket) return `${c.label}: no songs`;
  const n = bucket.rows.length, songs = `${n} ${n === 1 ? 'song' : 'songs'}`;
  if (c.id === 'all') return bucket.key === '#' ? `Titles starting with a digit or another script, ${songs}` : `Titles starting with ${bucket.label}, ${songs}`;
  return `${c.label} ${bucket.label}, ${songs}`;
}
