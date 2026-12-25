// ─────────────────────────────────────────────────────────────────────────────
// library-layout.js — the pure half of the turntable library (no DOM, no
// browser globals; tested in test/turntable-library-layout.test.mjs).
//
//   libraryLayout()      the prototype's layout formulas (--cs --ct --fh --mh --f1 --f2 --pad --rh)
//   coverPose()          coverflow geometry for a cover at offset o from the focus
//   fanShift()           the sideways shift that keeps the fan balanced at the ends of the library
//   visibleRange()       which album indices get a DOM node (virtualisation)
//   dragFocus / flingTarget / easeStep / wheelStep / keyStep   motion maths
//   albumsToCoverflow()  src/albums.js shelf items -> the album objects the component takes
//   builtinTestPressing()  the single album shown when the library is empty
//   formatDuration / totalDuration / clipText   display helpers
// ─────────────────────────────────────────────────────────────────────────────
import { classifyAlbum, stripDiscLabel, KIND_CD, KIND_VINYL } from '../albums.js';
import { hashSeed } from './covers.js';
import { unsupportedReason } from '../formats.js';

// ── tunables ─────────────────────────────────────────────────────────────────
export const LIB_KNOBS = Object.freeze({
  // The owner's carousel reference (refs/disc-coverflow-reference.jpg): the centre cover flat with its title on it, the covers on each side
  // turned into depth and overlapping like records in a rack, each showing about a quarter of the centre cover's width, the whole fan inside
  // the dark tray (R1-13, R3-04). Round 4 showed three a side as slivers (about an eighth each); the owner asked for the reference's quarter.
  // A portrait phone's width holds the centre cover (about half the width) and two such slices a side; the third cover stands just past the
  // tray's end, where the tray's edge shade takes it (library.css .tl-flow::after), and slides in as the fan moves.
  stepRatio: 0.45,       // centre -> first neighbour distance, as a fraction of the cover size (also the drag scale)
  farRatio: 0.25,        // spacing from the first neighbour to the second
  farLast: 0.22,         // spacing from the second to the third and beyond
  rotateDeg: 52,         // neighbour rotateY
  scaleDrop: 0.12,       // first neighbour scale = 1 - scaleDrop
  depthDrop: 0.12,       // each cover beyond the first steps back this much more (the reference's rack recedes toward the tray's ends)
  shadeMax: 0.32,        // neighbour darkening (an overlay), a little more for each cover further out
  shadeStep: 0.12,
  perspectivePx: 700,
  sideCovers: 3,         // covers with a DOM node and full opacity on each side (the third past the tray's end, under its edge shade)
  fitCovers: 2,          // covers a side that the tray holds whole: the cover size and the landscape spread are fitted to these
  fadeAt: 3.6,           // covers fade out between |offset| sideCovers and fadeAt (no DOM node beyond)
  trayInset: 8,          // px between the tray and the screen / column edge
  trayPad: 4,            // px between the outermost cover and the tray's inner edge
  rowMin: 44,            // minimum track-row height (touch target); the prototype's own is 34..48
  dragSlopPx: 6,         // movement before a press becomes a swipe
  easeRate: 11,          // focus eases to its target at 1 - exp-ish: min(1, dt * easeRate)
  flingGainS: 0.1,       // momentum: target = round(focus + velocity * gain)
  maxFling: 5,           // never fling further than this many albums
  settleEps: 0.003,
  wheelIdleMs: 120,
  maxTrackRows: 1000,    // DOM rows rendered per album (a longer album shows the first 1,000; albums.js pages the loose-file records at 250, and Songs lists everything)
  maxText: 200,          // characters of any library string that reach the DOM
  coverWindow: 4,        // N: covers kept within +-N (+ fade margin) of the focus
});

// ── layout (the prototype's layoutLib, as a pure function) ───────────────────
// R3-04: the carousel is the reference's rack, at the size the width allows: the centre cover about half the width, with two neighbours a side
// that each show a readable slice and a third peeking out. Portrait: the tray sits just under the toolbar (no band of empty screen between them),
// the title and keys right under the tray. Landscape: the tray takes the left FLOW_COL of the width at the full height, the toolbar, title and keys
// stand in the column beside it. One fan for both (the reference's): PORTRAIT_FAN is kept as its name for callers.
export const PORTRAIT_FAN = LIB_KNOBS;
export const FLOW_COL = 0.6;        // landscape: the tray's share of the width, at most
export const LAND_SIDE_MIN = 352;   // landscape: px the column beside the tray keeps at least (the toolbar, and Play album / Make tape / Tracklist in one row)
/** Landscape: the tray's share of the width. FLOW_COL on a wide phone; on a smaller one (780 x 360) the tray gives way so the column beside it
 *  keeps LAND_SIDE_MIN px, and never below half the width (R4-06). */
export function flowCol(width) {
  const w = Math.max(1, +width || 1);
  return Math.max(0.5, Math.min(FLOW_COL, 1 - LAND_SIDE_MIN / w));
}
export const BOTTOM_KEEP = 72;           // px kept clear at the foot for the round search key (bottom right)
const TRAY_GAP = 16;                // portrait: px between the toolbar and the tray's top edge
const PEEK_GAP = 6;                 // portrait: px between the album's keys and its first tracks
export const FOOT_H = 24;           // portrait: the library line under the tracks ('36 songs · ...'), library.css .tl-portrait .tl-foot
/**
 * libraryLayout({width, height, portrait}) -> the CSS variable values.
 *   cs  cover size            ct  cover top (the toolbar sits above it in portrait; the tray is centred in landscape)
 *   fh  flow height           mh  meta (title + sub) height
 *   f1  main font px          f2  small font px      pad  track-list side padding
 *   rh  track row height (>= 44: the prototype's 34..48 clamped up to a touch target); rhProto = the prototype's own
 *   step  px per album while dragging / the first neighbour's x offset;  fan  the fan's spacing (coverPose)
 *   tbRows / tbH  toolbar rows (always 1: Scan and the Sort and filter key; the chips open in a panel over the cover) and height
 *   col   the tray's share of the width (1 in portrait; flowCol() in landscape);  tight  the toolbar's row is under 400 px wide (compact chips)
 *   peekRows  portrait: how many of the centred record's tracks stand under its keys (each a tap to play), filling the height down to the
 *             library line and the search key, so no band of empty screen is left under the carousel (R3-04); 0 in landscape (the tray has
 *             the height, the column beside it the title and keys) and when fewer than two would fit
 */
export function libraryLayout({ width, height, portrait } = {}) {
  const pw = Math.max(1, +width || 1), ph = Math.max(1, +height || 1);
  const port = portrait == null ? pw < ph : !!portrait;
  let fan = LIB_KNOBS;
  const tbRows = 1;
  const tbH = tbRows * 44;
  const f1 = Math.max(11, Math.min(16, pw / (port ? 26 : 70)));
  const mh = Math.round(f1 * 4.4), metaH = mh + 58 + 34;       // title + sub, the keys row, and the line under them
  // the cover: as large as the tray holds its fan, and as the height leaves room for (portrait: toolbar, tray, title and keys)
  const want = Math.round(port ? pw * 0.7 : ph * 0.64);
  const col = port ? 1 : flowCol(pw);
  const room = pw * col / 2 - LIB_KNOBS.trayInset - LIB_KNOBS.trayPad;
  const tall = port ? (ph - tbH - TRAY_GAP - metaH - BOTTOM_KEEP) / 1.16 : (ph - 24) / 1.16;
  const cs = fitCover(Math.max(1, Math.min(want, Math.floor(tall))), room, fan);
  // landscape: the height sets the cover, and the tray (the reference's own wide shape) may be wider than the fan needs: the fan opens out
  // until its third cover a side reaches the tray's end, instead of standing in the middle of an empty tray
  if (!port) fan = spreadFan(cs, room);
  // portrait: the tray's top edge (ct - 0.08 cs) a small gap under the toolbar; landscape: centred in the height
  const ct = port ? tbH + TRAY_GAP + Math.round(cs * 0.08) : Math.max(Math.round(cs * 0.08) + 8, Math.round((ph - cs) / 2));
  const fh = ct + cs + Math.round(cs * 0.07);
  const rhProto = Math.round(Math.max(34, Math.min(48, f1 * 3.1)));
  const rh = Math.max(LIB_KNOBS.rowMin, rhProto);
  const peekRows = port ? peekFit(ph - fh - (mh + 58) - PEEK_GAP - BOTTOM_KEEP, rh) : 0;   // the library line stands beside the search key
  return {
    portrait: port, cs, ct, fh,
    mh,
    f1, f2: Number((f1 * 0.88).toFixed(1)),
    pad: Math.round(pw * 0.07),
    rh, rhProto, peekRows,
    step: cs * fan.stepRatio, fan,
    tbRows, tbH, col,
    tight: (port ? pw : pw * (1 - col)) < 400,   // narrow (a portrait phone, or the column beside the tray): short scan label, tighter chips, no 'Sort' caption
  };
}
/** The fan with its spacing opened out (never closed up) so its outermost shown cover (sideCovers out) reaches `room` px from the centre, at
 *  most twice as wide: a wide landscape tray holds all three a side, like the reference's, instead of standing them in the middle of it. */
export function spreadFan(cs, room, base = LIB_KNOBS) {
  const reach = (f) => coverExtent(LIB_KNOBS.sideCovers, cs, undefined, f).right;
  const at = (k) => ({ ...base, stepRatio: base.stepRatio * k, farRatio: base.farRatio * k, farLast: base.farLast * k });
  if (!(cs > 0) || !(room > 0) || reach(base) >= room) return base;
  let lo = 1, hi = 2;
  if (reach(at(hi)) <= room) return Object.freeze(at(hi));
  for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (reach(at(mid)) <= room) lo = mid; else hi = mid; }
  return Object.freeze(at(lo));
}
/** How many track rows of height rh fit in `room` px (none when fewer than two would: one lone row reads as a stray line). */
export function peekFit(room, rh) {
  const k = Math.floor(Math.max(0, +room || 0) / Math.max(1, +rh || 1));
  return k >= 2 ? k : 0;
}
/** The largest cover size <= want whose fan (fitCovers a side) reaches no further than `room` px from the centre. */
export function fitCover(want, room, fan = LIB_KNOBS) {
  let cs = Math.max(1, Math.round(want));
  if (!(room > 0)) return cs;
  const r = flowHalfWidth(cs, fan) / cs;             // nearly constant (the perspective is in px): estimate, then step down to be exact
  const top = cs;
  cs = Math.min(cs, Math.max(1, Math.floor(room / r)));
  while (cs > 1 && flowHalfWidth(cs, fan) > room) cs--;
  while (cs < top && flowHalfWidth(cs + 1, fan) <= room) cs++;      // the estimate errs small (the perspective grows with the size): step back up
  return cs;
}

// ── coverflow geometry ───────────────────────────────────────────────────────
/**
 * Pose of the cover at signed offset `o` (index - focus) for cover size `cs`.
 * Writes into `out` (no allocation): {x, rot, scale, z, shade, opacity}.
 * Ported from the prototype's updateFlow; `shade` replaces its brightness filter
 * (a black overlay at that opacity: the same darkening, cheaper to composite).
 */
export function coverPose(o, cs, out, fan = LIB_KNOBS) {
  const K = LIB_KNOBS, ao = Math.abs(o), sg = o < 0 ? -1 : 1, m = Math.min(1, ao);
  const step = fan.stepRatio, far = fan.farRatio, last = fan.farLast ?? far;
  out.x = ao < 1 ? o * cs * step : ao < 2 ? sg * cs * (step + (ao - 1) * far) : sg * cs * (step + far + (ao - 2) * last);
  out.rot = -sg * m * (fan.rotateDeg ?? K.rotateDeg);
  out.scale = 1 - (fan.scaleDrop ?? K.scaleDrop) * m - (fan.depthDrop ?? K.depthDrop) * Math.max(0, Math.min(K.fadeAt, ao) - 1);
  out.z = 100 - Math.round(ao * 10);
  out.shade = K.shadeMax * m + K.shadeStep * Math.max(0, Math.min(K.sideCovers, ao) - 1);
  // fully there out to sideCovers, then a fade (a swipe brings the next cover in softly instead of popping it)
  out.opacity = ao <= K.sideCovers ? 1 : ao >= K.fadeAt ? 0 : (K.fadeAt - ao) / (K.fadeAt - K.sideCovers);
  return out;
}

/**
 * How far the fan reaches on one side when only `count` covers stand on that side (count may be fractional while the fan moves): the outer
 * edge of the outermost of them, px from the centre cover's centre; cs / 2 with none. Used to keep the fan balanced in its tray at the ends
 * of the library (the first album has no covers on its left).
 */
export function sideReach(count, cs, fan = LIB_KNOBS) {
  const c = Math.max(0, Math.min(LIB_KNOBS.sideCovers, +count || 0));
  return c <= 0 ? cs / 2 : Math.max(cs / 2, coverExtent(c, cs, undefined, fan).right);
}
/**
 * The px to shift the whole fan sideways so it stands balanced in its tray: at the first album its covers all lie to the right, so the fan
 * moves left by half the missing side (and the other way round at the last). 0 in the middle of the library and with one album.
 */
export function fanShift(focus, n, cs, fan = LIB_KNOBS) {
  if (!(n > 1) || !(cs > 0)) return 0;
  const f = Math.max(0, Math.min(n - 1, +focus || 0));
  return (sideReach(f, cs, fan) - sideReach(n - 1 - f, cs, fan)) / 2;
}

/**
 * Where the cover at offset o lands on screen, horizontally: [left, right] px from the flow's centre, after its CSS transform
 * (translateX, perspective, rotateY, scale about the cover's centre). Pure; used to fit the fan into its tray.
 */
export function coverExtent(o, cs, out = { left: 0, right: 0 }, fan = LIB_KNOBS) {
  const p = coverPose(o, cs, {}, fan), a = p.rot * Math.PI / 180, P = LIB_KNOBS.perspectivePx;
  const proj = (lx) => { const x = lx * p.scale, xr = x * Math.cos(a), z = -x * Math.sin(a); return p.x + xr * P / (P - z); };
  const e1 = proj(-cs / 2), e2 = proj(cs / 2);
  out.left = Math.min(e1, e2); out.right = Math.max(e1, e2);
  return out;
}
/** How far the fan reaches from the centre (the outer edge of the outermost cover the tray holds whole, fitCovers out), px. */
export function flowHalfWidth(cs, fan = LIB_KNOBS) { return coverExtent(LIB_KNOBS.fitCovers, cs, undefined, fan).right; }

/** Inclusive index range that needs a DOM node for fractional `focus` among n albums. Empty: lo > hi. */
export function visibleRange(focus, n, N = LIB_KNOBS.coverWindow) {
  if (!(n > 0)) return { lo: 0, hi: -1 };
  const reach = Math.min(N + 0.2, LIB_KNOBS.fadeAt) + 0.0001;
  return { lo: Math.max(0, Math.floor(focus - reach)), hi: Math.min(n - 1, Math.ceil(focus + reach)) };
}

/** Pool slots needed so that indices in any visibleRange map to distinct slots (k % P). */
export const POOL_SIZE = 2 * (LIB_KNOBS.coverWindow + 1) + 1;

/** R3-15: the sleeve's back prints its tracks in two columns (Side A beside Side B; a CD's programme down two columns) once there are enough
 *  to fill them: a vinyl with sides (4 tracks or more, the same rule that prints Side A / Side B), a CD from 6 tracks. */
export function sleeveColumns(kind, count) {
  const c = +count || 0;
  return kind === KIND_CD ? c >= 6 : c >= 4;
}

// ── motion maths ─────────────────────────────────────────────────────────────
export const clampIndex = (i, n) => (n > 0 ? Math.max(0, Math.min(n - 1, i)) : 0);

/** Focus while dragging: pressed at f0, finger moved dx px (right = previous album). */
export function dragFocus(f0, dx, cs, n, ring = false) {
  const f = f0 - dx / (cs * LIB_KNOBS.stepRatio);
  return ring ? f : Math.max(0, Math.min(Math.max(0, n - 1), f));
}

/** Where a released swipe settles: round(focus + v*gain), at most maxFling albums away. v in albums/s (+ = towards higher index). */
export function flingTarget(focus, v, n, ring = false) {
  const K = LIB_KNOBS;
  const base = Math.round(focus);
  let t = Math.round(focus + (Number.isFinite(v) ? v : 0) * K.flingGainS);
  t = Math.max(base - K.maxFling, Math.min(base + K.maxFling, t));
  return ring ? t : clampIndex(t, n);
}

/** One easing step of the focus towards its target; returns the new focus (snaps within settleEps). */
export function easeStep(focus, target, dt) {
  const f = focus + (target - focus) * Math.min(1, dt * LIB_KNOBS.easeRate);
  return Math.abs(target - f) < LIB_KNOBS.settleEps ? target : f;
}

/** Wheel / trackpad: horizontal delta (px) -> change of focus target, in albums. */
export const wheelStep = (deltaPx, cs) => deltaPx / (cs * LIB_KNOBS.stepRatio);

/** Keyboard: the new target index for a key, or null when the key is not ours. */
export function keyStep(target, key, n, ring = false) {
  const t = Math.round(target), c = ring ? (i) => i : (i) => clampIndex(i, n);
  if (key === 'ArrowLeft' || key === 'ArrowUp') return c(t - 1);
  if (key === 'ArrowRight' || key === 'ArrowDown') return c(t + 1);
  if (key === 'Home') return ring ? nearestTurn(0, t, n) : 0;
  if (key === 'End') return ring ? nearestTurn(n - 1, t, n) : clampIndex(n - 1, n);
  if (key === 'PageUp') return c(t - 3);
  if (key === 'PageDown') return c(t + 3);
  return null;
}

// ── the ring: the shelf wraps round, so the carousel always has records on both sides ─────────────────────────────────────────────────────────
// The owner's reference has covers on both sides of the centre one. A shelf that stopped at its first record left the left half of the tray
// empty whenever Records opened on it (the record on the platter, often the first). From RING_MIN records the shelf is a ring: the last
// records stand on the first one's left, as on a real rack turned round. Each record is shown once, at its nearest place to the centre;
// the one a ring of even size has straight opposite the centre is kept out of sight (it would belong to both sides), and a record crossing
// over to the other side does so in the shade (ringOpacity) instead of jumping. Two records cannot fill both sides without one being shown
// twice, so a shelf of two stays a line, balanced in its tray by fanShift. The focus is then a position on the ring (any real number):
// wrapIndex() gives the record, nearestTurn() the position of a record closest to the focus.
export const RING_MIN = 3;
export const isRing = (n) => n >= RING_MIN;
export const wrapIndex = (i, n) => (n > 0 ? ((Math.round(i) % n) + n) % n : 0);
/** The position on the ring of record k nearest to `focus` (the shortest way round). */
export const nearestTurn = (k, focus, n) => (n > 0 ? k + n * Math.round(((+focus || 0) - k) / n) : 0);
/** Ring: the record at offset o from the focus is shown only while it is nearer this side than the other (|o| < n/2), fading over its last
 *  half record before it crosses (1 when the ring is large enough that the crossing lies past the fan). */
export function ringOpacity(o, n) {
  const h = n / 2, a = Math.abs(o);
  return a >= h ? 0 : Math.min(1, (h - a) / 0.5);
}
/** Ring: the positions v (focus + offset) that may need a node: lo..hi, at most 2 * fadeAt + 2 of them, each a different record. */
export function ringRange(focus, n) {
  if (!(n > 0)) return { lo: 0, hi: -1 };
  const R = Math.min(LIB_KNOBS.fadeAt, n / 2), f = +focus || 0;
  return { lo: Math.floor(f - R) + 1, hi: Math.ceil(f + R) - 1 };   // |v - focus| < R, strictly
}

// ── display helpers ──────────────────────────────────────────────────────────
/** Seconds -> "m:ss" / "h:mm:ss"; unknown (null / NaN / negative) -> an em dash. */
export function formatDuration(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '—';
  const s = Math.round(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** Sum of all track durations, or null when any is unknown (so a partial total is never shown as the whole). */
export function totalDuration(tracks) {
  if (!tracks || !tracks.length) return null;
  let t = 0;
  for (const x of tracks) { if (x.durationSec == null || !Number.isFinite(x.durationSec)) return null; t += x.durationSec; }
  return t;
}

/** Library strings are untrusted and unbounded: cap what reaches the DOM (CSS ellipsises the rest). */
export function clipText(s, max = LIB_KNOBS.maxText) {
  const t = String(s ?? '');
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

export const pad2 = (n) => (n < 10 ? '0' : '') + n;

// ── albums <-> coverflow ─────────────────────────────────────────────────────
export const TEST_PRESSING_ID = 'builtin:test-pressing';

/**
 * The album shown when nothing has been scanned: the app's built-in synthesized
 * test pressing. `tracks` may be passed (the app's own sub-tracks); the default
 * is one track.  -> { id, title, artist, kind:'vinyl', coverSeed, tracks, builtin:true }
 */
export function builtinTestPressing({ tracks, durationSec = null, artist = 'Runout', title = 'Demo record' } = {}) {
  const list = Array.isArray(tracks) && tracks.length
    ? tracks.map((t) => ({ title: String(t?.title ?? title), durationSec: Number.isFinite(t?.durationSec) ? t.durationSec : null }))
    : [{ title, durationSec: Number.isFinite(durationSec) ? durationSec : null }];
  return { id: TEST_PRESSING_ID, title, artist, kind: KIND_VINYL, coverSeed: hashSeed(artist + '\u0000' + title), tracks: list, builtin: true };
}
export const isBuiltinAlbum = (a) => !!a && (a.builtin === true || a.id === TEST_PRESSING_ID);

/** A track title for display: the disc label some taggers append ("Song [CD1]", "Song (Disc 2)") is noise (the CD grouping reads the original). */
export function cleanTrackTitle(title) {
  const t = String(title ?? '');
  const c = stripDiscLabel(t);
  return c || t.trim();
}

const trackTitleOf = (t, i) => {
  const s = typeof t?.title === 'string' && t.title.trim();
  if (s) return cleanTrackTitle(t.title);
  const base = typeof t?.path === 'string' ? t.path.split(/[\\/]+/).pop().replace(/\.[^.]+$/, '') : '';
  return base || `Track ${i + 1}`;
};

/**
 * src/albums.js shelf items -> album objects for the component:
 *   { id, title, artist, kind:'vinyl'|'cd', coverUrl?, coverSeed, tracks:[{title, durationSec|null, id?}], meta? }
 * One entry per shelf item, in the order given (the caller sorts), so a multi-disc
 * CD is one entry per disc, titled as the shelf labels it ("Title · CD 2"), and its
 * tracks are the disc's, in the order albums.js decided. The cover seed is a hash of
 * artist + album title WITHOUT the disc suffix, so the discs of one set share art.
 * Also accepts LibraryManager.albums() items ({id, kind, album:'label', artist, coverUrl, tracks}).
 * Odd data never throws: missing titles / artists get placeholders, ids are made unique.
 */
export function albumsToCoverflow(shelfItems) {
  const out = [], seen = new Set();
  const list = Array.isArray(shelfItems) ? shelfItems : [];
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it || typeof it !== 'object') continue;
    const grouped = it.album && typeof it.album === 'object';           // albums.js shelf item vs LibraryManager row
    const title = String((grouped ? it.label : (typeof it.album === 'string' ? it.album : it.title)) || (grouped && it.album.title) || '').trim() || 'Untitled';
    const artist = String((grouped ? it.album.artist : it.artist) || '').trim() || 'Unknown Artist';
    const baseTitle = String((grouped && it.album.title) || title);
    const rawTracks = Array.isArray(it.tracks) ? it.tracks : [];
    const kind = it.kind === KIND_CD || it.kind === KIND_VINYL ? it.kind : classifyAlbum({ album: title }).kind;
    let id = String(it.id ?? `album-${i}`);
    if (seen.has(id)) { let n = 2; while (seen.has(`${id}#${n}`)) n++; id = `${id}#${n}`; }
    seen.add(id);
    let coverUrl = typeof it.coverUrl === 'string' && it.coverUrl ? it.coverUrl : null;
    if (!coverUrl) { const t = rawTracks.find((x) => x && typeof x.coverUrl === 'string' && x.coverUrl); coverUrl = t ? t.coverUrl : null; }
    const a = {
      id, title, artist, kind,
      coverSeed: hashSeed(artist + '\u0000' + baseTitle),
      tracks: rawTracks.map((t, k) => ({
        title: trackTitleOf(t, k),
        durationSec: Number.isFinite(t?.durationSec) && t.durationSec > 0 ? t.durationSec : null,
        ...(t && t.id != null ? { id: t.id } : null),
        ...(t && unsupportedReason(t) ? { unsupported: true } : null),   // the WebView cannot decode it (wma, ALAC, ...): the row is greyed and says so
        ...(t && t.unavailable ? { unavailable: true } : null),          // on a music server that cannot be reached right now: greyed, says "offline"
      })),
    };
    if (rawTracks.some((t) => t && t.source === 'server')) a.remote = true;                                  // from the music server (Settings > Sources)
    if (rawTracks.length && rawTracks.every((t) => t && t.unavailable)) a.unavailable = true;
    if (coverUrl) a.coverUrl = coverUrl;
    out.push(a);
  }
  return out;
}
