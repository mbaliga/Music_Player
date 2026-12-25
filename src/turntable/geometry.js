// geometry.js — the turntable STAGE: coordinates, tonearm carriage kinematics and the groove spiral's radius/angle maps.
//
// Pure (no DOM / canvas / audio), ported unchanged from the owner's prototype (docs/TURNTABLE.md). Units are "stage units": the
// stage is the phone's visible landscape window, X in [222.5, 1463.5], Y in [-15, 546] (viewBox `222.5 -15 1241 561`, ~2.21:1).
// Portrait is the same stage rotated 90 degrees clockwise (see camera.js).
//
//   disc / mat centre  C = (278, 457), disc radius RDISC = 644 (mat 646)
//   tonearm            carriage Q slides along the slot centreline y = QY = 80; the arm is rigid, angle AD = 22 deg when deployed,
//                      pivot-to-stylus DS = 502; the stylus path is therefore a HORIZONTAL CHORD at TY = QY + sin(AD)*DS.
//   s in 0..1          arm position along that chord: 0 = outer groove (radius 612), 1 = inner (radius 268). Everything that used to be
//                      "radius" (src/model.js, tonearm.js) is expressed through rOf(s).

export const VB = Object.freeze({ x: 222.5, y: -15, w: 1241, h: 561 });
export const C = Object.freeze({ x: 278, y: 457 });
export const RDISC = 644;
export const RMAT = 646;
export const AD = 22 * Math.PI / 180;   // arm angle when deployed
export const DS = 502;                  // pivot -> stylus distance
export const PIN = 0;                   // no pin / cylinder on the arm
export const QY = 80;                   // carriage rail (the slot's centreline)
export const DIMX = 330;                // finger dimple: distance from the pivot along the arm
export const QPARK = 1393;              // carriage x when parked (arm flat in the slot)
export const TURNS = 12;                // spiral turns across the whole record
export const R_START = 612;             // outer groove radius (s = 0)
export const R_END = 268;               // inner groove radius (s = 1)

export const TY = QY + Math.sin(AD) * DS + Math.cos(AD) * PIN;           // y of the stylus chord
export const txAt = (r) => C.x + Math.sqrt(r * r - (TY - C.y) * (TY - C.y));   // x on the chord at disc radius r (the 12-inch layout)

// ── disc sizes (Settings > Appearance > Disc size) ───────────────────────────────────────────────────────────────────────────────────────
// The record is always DRAWN in the reference frame above (centre C, radius RDISC, grooves R_START..R_END, label 217): a smaller disc is that
// frame scaled by k about a new stage centre (cx, cy), so the mat (scaled with it) stays flush and the art is unchanged. The arm keeps its own
// kinematics (rail QY, angle AD, length DS, park QPARK): only where its stylus chord crosses the grooves changes, i.e. the carriage stop QS
// (stylus at the outer groove) and the TRAVEL to the inner groove. Each layout keeps the carriage inside the slot's rail (920..1340), the
// carriage clear of the disc, the disc clear of the dot display, the keys and the now-playing band; the 4-inch disc sits fully inside the stage.
//   rOf(s) is the groove radius in the DISC frame (612 at s = 0 .. 268 at s = 1 for every size), thS(s) the stylus angle about the stage centre.
export const DISC_SIZES = Object.freeze([
  Object.freeze({ id: '12', label: '12″', sub: 'LP', k: 1, cx: 278, cy: 457 }),
  Object.freeze({ id: '10', label: '10″', sub: 'EP', k: 10 / 12, cx: 320, cy: 436 }),
  Object.freeze({ id: '7', label: '7″', sub: 'single', k: 7 / 12, cx: 420, cy: 392 }),
  Object.freeze({ id: '4', label: '4″', sub: 'pocket', k: 4 / 12, cx: 560, cy: 330 }),
]);
export const DISC_SIZE_DEFAULT = '12';
/** The layout for a disc size id (unknown ids -> 12-inch). Pure. */
export function discLayout(id = DISC_SIZE_DEFAULT) {
  const d = DISC_SIZES.find((x) => x.id === String(id)) || DISC_SIZES[0];
  const { k, cx, cy } = d, dy = TY - cy;
  const tx0 = cx + Math.sqrt((R_START * k) ** 2 - dy * dy), tx1 = cx + Math.sqrt((R_END * k) ** 2 - dy * dy);
  const qs = tx0 + Math.cos(AD) * DS - Math.sin(AD) * PIN;
  return Object.freeze({
    id: d.id, label: d.label, sub: d.sub, k, cx, cy, r: RDISC * k,
    TX0: tx0, TX1: tx1, QS: qs, TRAVEL: tx0 - tx1,
    /** the disc frame -> stage matrix [a b c d e f] (canvas order) */
    frame: Object.freeze([k, 0, 0, k, cx - k * C.x, cy - k * C.y]),
  });
}
/** The active layout (live binding: importers see setDiscSize's changes). */
export let DISC = discLayout(DISC_SIZE_DEFAULT);
export let TX0 = DISC.TX0;
export let TX1 = DISC.TX1;
export let QS = DISC.QS;            // carriage x with the stylus at the outer groove
export let TRAVEL = DISC.TRAVEL;
/** Make a disc size the active layout (the stage calls this, then rebuilds the spiral tables). Returns the layout. */
export function setDiscSize(id) {
  DISC = discLayout(id);
  TX0 = DISC.TX0; TX1 = DISC.TX1; QS = DISC.QS; TRAVEL = DISC.TRAVEL;
  return DISC;
}
/** stage point -> disc frame point (for drawing on the record in its own frame) */
export function toDisc(p, L = DISC) { return { x: C.x + (p.x - L.cx) / L.k, y: C.y + (p.y - L.cy) / L.k }; }
/** Is stage point p on the record of layout L? -> distance in DISC-frame units from the centre (compare with RDISC / the label radius) */
export function discDist(p, L = DISC) { return Math.hypot(p.x - L.cx, p.y - L.cy) / L.k; }

const Dx = -Math.cos(AD), Dy = Math.sin(AD), Px = Math.sin(AD), Py = Math.cos(AD);

/** Carriage position for arm position s. */
export function Qp(s) { return { x: QS - s * TRAVEL, y: QY }; }
/** Stylus (needle tip) position for arm position s, deployed (stage units). */
export function Tp(s) {
  const qx = QS - s * TRAVEL;
  return { x: qx + Dx * DS + Px * PIN, y: QY + Dy * DS + Py * PIN };
}
/** Groove radius under the stylus, in the disc frame (612 .. 268 for every size). */
export function rOf(s) { const t = Tp(s); return Math.hypot(t.x - DISC.cx, t.y - DISC.cy) / DISC.k; }
export const R_OUT = rOf(0);
export const R_IN = rOf(1);
/** radians of spiral angle per unit of radius: TURNS full turns between R_OUT and R_IN */
export const KTH = 2 * Math.PI * TURNS / (R_OUT - R_IN);
/** angle of groove point u (measured on the disc) */
export function thG(u) { return (R_OUT - rOf(u)) * KTH; }
/** angle of the stylus (screen) for arm position s */
export function thS(s) { const t = Tp(s); return Math.atan2(t.y - DISC.cy, t.x - DISC.cx); }
/** Disc rotation that keeps groove point s exactly under the stylus: phi(s) = thS(s) - thG(s). */
export function phiOf(s) { return thS(s) - thG(s); }

/** Control centres (stage units). Counter-rotated about these in portrait. In portrait the columns (stage y) are spread a little (stage.js) so each key keeps a >= 48 px hit area. */
// R4-10: the three speeds stand together, in order, in the left column: 78 at the top, 45, then 33 (faster is up, as on a fader), so in landscape
// the column reads 78 / 45 / 33 from the top and in portrait (the stage turned a quarter, stage y running right to left) the row reads 33 45 78
// from the left. The nudges stand beside them in the right column, + above - (again faster is up; in portrait - then +), under Play.
export const BTN = Object.freeze({
  play: { x: 1321, y: 298 },
  b78: { x: 1215, y: 298 },   // ADDED (the app's 78 rpm)
  b45: { x: 1215, y: 378 },
  b33: { x: 1215, y: 458 },
  bp: { x: 1322, y: 378 },    // rows 80 apart (218 / 298 / 378 / 458): a >= 48 px hit area per key on a phone
  bm: { x: 1322, y: 458 },
  prev: { x: 1215, y: 218 },  // Previous / Next: the transport row above the speed keys (UX review: no visible prev / next on the stage)
  next: { x: 1322, y: 218 },
});
// The dot display sits clear of the tonearm's whole sweep (rest -> innermost groove, every disc size; R1-16) with room for the arm's soft
// shadow, clear of the keys' hit areas and above the landscape now-playing band (y 490). test/turntable-arm-clearance.test.mjs holds it there.
export const DISP = Object.freeze({ x: 1050, y: 372, bezel: 108 });
/** the slot (tonearm-shaped stadium) outer rect */
export const SLOT = Object.freeze({ x: 843, y: 44, w: 594, h: 72, r: 36 });
/** bar of the arm in ITS local frame (x runs from the carriage toward the head) */
export const ARM_BAR = Object.freeze({ x: -36, y: -28, w: 578, h: 56 });
export const PORTRAIT_TRANSFORM = 'translate(561 0) rotate(90) translate(-222.5 15)';

// ── keys: where they sit and how big their hit areas are (pure; stage.js applies it) ─────────────────────────────────────────────────────────
// Every key keeps a hit area of at least KEY_MIN_PX css px in both directions (R1-25) wherever the stage leaves room: the pitch between key
// columns (portrait) / rows (landscape) grows with 1 / scale, up to the room between the tonearm's sweep and the stage edge (portrait) or the
// now-playing band (landscape). The drawn key stays the drawn size. All numbers are STAGE units, in STAGE axes (w along x, h along y); in
// portrait stage.js turns each key -90 degrees about its centre, so a key's local width is its stage height there.
export const KEY_MIN_PX = 48;
const KEY_BASE_PITCH = 80;                         // the prototype's row pitch (BTN rows 218 / 298 / 378 / 458)
const KEY_ROWX = { left: 1215, right: 1322 };      // the two key lines along stage x
export const PLAY_X = 1329;
// portrait: the columns spread along stage y about a centre pushed away from the arm; the stage's far edge (546) bounds them
const PORT = Object.freeze({ minPitch: 86, maxPitch: 90, centre: 404, hitX: 104, hitXPlay: 114, bg: [92, 64], bgPlay: [108, 72] });
// landscape: the rows sit between the tonearm's sweep (the left column's top-left corner) and the now-playing band
const LAND = Object.freeze({ minPitch: 76, maxPitch: 79, centre: 371.5, hitX: 104, hitXPlay: 124, bg: [84, 62], bgPlay: [116, 68], leftInset: 10 });
const stepOf = (y) => (y - 378) / KEY_BASE_PITCH;  // -2 (prev / next) .. +1 (- / +)
/**
 * Key centres, hit rects and drawn rects for an orientation and the camera's rest scale s0 (css px per stage unit).
 * -> { pitch, keys: { id: { x, y, hit: {x0, y0, x1, y1}, bg: {x0, y0, x1, y1}, rx } } }
 */
export function controlLayout(portrait, s0) {
  const C2 = portrait ? PORT : LAND;
  const want = s0 > 0 ? Math.ceil(KEY_MIN_PX / s0) : C2.minPitch;
  const pitch = Math.max(C2.minPitch, Math.min(C2.maxPitch, want));
  const keys = {};
  for (const [id, b] of Object.entries(BTN)) {
    const play = id === 'play', x = play ? PLAY_X : b.x, y = C2.centre + stepOf(b.y) * pitch;
    const hx = play ? C2.hitXPlay : C2.hitX, [bw, bh] = play ? C2.bgPlay : C2.bg;
    let x0 = x - hx / 2;
    const x1 = x + hx / 2;
    if (!portrait && !play && b.x === KEY_ROWX.left) x0 += LAND.leftInset;   // the left column's hit area stops short of the display / the arm's sweep
    keys[id] = {
      x, y,
      hit: { x0, y0: y - pitch / 2, x1, y1: y + pitch / 2 },
      bg: { x0: x - bw / 2, y0: y - bh / 2, x1: x + bw / 2, y1: y + bh / 2 },   // the drawn key (portrait: longer along stage x, so it reads tall once turned)
      rx: Math.round(Math.min(bw, bh) * (play ? 0.3 : 0.26)),
    };
  }
  return { pitch, keys };
}

// ── the tonearm's swept area (pure; R1-16) ────────────────────────────────────────────────────────────────────────────────────────────────
// The arm bar is a capsule of radius ARM_BAR.h / 2 around a segment in its own frame; its soft shadow (stage-svg.js tt-armShadow) reaches
// ARM_SHADOW further on the side facing the keys. armSegment(s, d, L) gives the segment in stage units for arm position s and deploy d
// (0 parked .. 1 lowered), for disc layout L, mirroring arm.js armPose.
export const ARM_R = ARM_BAR.h / 2;
export const ARM_SHADOW = 24;
export function armSegment(s, d, L = DISC) {
  const t = Math.max(0, Math.min(1, d)), e = t * t * (3 - 2 * t), ang = e * AD;
  const qx = QPARK + (L.QS - s * L.TRAVEL - QPARK) * e;
  const ux = -Math.cos(ang), uy = Math.sin(ang);
  const a = ARM_BAR.x + ARM_R, b = ARM_BAR.x + ARM_BAR.w - ARM_R;
  return { x0: qx + ux * a, y0: QY + uy * a, x1: qx + ux * b, y1: QY + uy * b };
}
/** distance from point (px, py) to segment g */
export function segPointDist(g, px, py) {
  const dx = g.x1 - g.x0, dy = g.y1 - g.y0, L2 = dx * dx + dy * dy;
  const u = L2 ? Math.max(0, Math.min(1, ((px - g.x0) * dx + (py - g.y0) * dy) / L2)) : 0;
  return Math.hypot(px - (g.x0 + u * dx), py - (g.y0 + u * dy));
}
/** distance from segment g to axis-aligned rect r ({x0, y0, x1, y1}); 0 when they meet */
export function segRectDist(g, r) {
  const inR = (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  let best = Infinity;
  for (let i = 0; i <= 64; i++) {
    const u = i / 64, x = g.x0 + (g.x1 - g.x0) * u, y = g.y0 + (g.y1 - g.y0) * u;
    if (inR(x, y)) return 0;
    const cx = Math.max(r.x0, Math.min(r.x1, x)), cy = Math.max(r.y0, Math.min(r.y1, y));
    best = Math.min(best, Math.hypot(x - cx, y - cy));
  }
  return best;
}
