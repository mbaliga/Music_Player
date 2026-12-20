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
export const BTN = Object.freeze({
  play: { x: 1321, y: 298 },
  b78: { x: 1215, y: 298 },   // ADDED (the app's 78 rpm): the free cell left of Play
  b33: { x: 1215, y: 378 },
  b45: { x: 1322, y: 378 },
  bm: { x: 1215, y: 458 },    // rows 80 apart (218 / 298 / 378 / 458): a >= 48 px hit area per key on a phone
  bp: { x: 1322, y: 458 },
  prev: { x: 1215, y: 218 },  // Previous / Next: the transport row above the speed keys (UX review: no visible prev / next on the stage)
  next: { x: 1322, y: 218 },
});
export const DISP = Object.freeze({ x: 1050, y: 355, bezel: 108 });
/** the slot (tonearm-shaped stadium) outer rect */
export const SLOT = Object.freeze({ x: 843, y: 44, w: 594, h: 72, r: 36 });
/** bar of the arm in ITS local frame (x runs from the carriage toward the head) */
export const ARM_BAR = Object.freeze({ x: -36, y: -28, w: 578, h: 56 });
export const PORTRAIT_TRANSFORM = 'translate(561 0) rotate(90) translate(-222.5 15)';
