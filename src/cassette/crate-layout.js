// crate-layout.js — the pure maths of the Mixtapes crate (src/cassette/crate.js draws it). No DOM, no imports: node tests run it.
//
// The crate is a row of cassette jackets seen as a crate dig: the FOCUSED case is popped out (raised, full size, straight); the
// cases BEHIND it (offset o > 0) recede along a diagonal, smaller and leaning back; the cases already flipped past (o < 0) lean the
// other way and bunch up at the far edge. Portrait runs the row diagonally (behind = up and to the left, past = off to the right);
// landscape lays it out flat (behind = to the left). Offsets are fractional while a finger drags, so every pose is continuous in o.

/** Height / width of a jacket: the clear case with the J-card spine strip on top and the cassette below it. */
export const JACKET_ASPECT = 0.73;

/** Room under the popped case for its name, song count and keys (portrait: stacked; landscape: one row). */
export const INFO_H = { portrait: 124, landscape: 64 };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Where everything sits in a stage of w × h CSS px holding `count` tapes (default: many).
 * -> { w, h, landscape, caseW, caseH, cx, cy, back, front, step, lean, frontLean, lift, info: { x, y, w } }
 *    back / front: the offset of ONE step behind / in front, in case widths. step: px of finger travel per tape.
 */
export function crateGeometry(w, h, count = Infinity) {
  const W = Math.max(1, +w || 0), H = Math.max(1, +h || 0);
  const alone = Number.isFinite(+count) && +count <= 1;   // one tape: nothing recedes behind it, so it sits centred (no empty band above)
  const landscape = W > H * 1.15;
  const info = landscape ? INFO_H.landscape : INFO_H.portrait;
  if (!landscape) return stackGeometry(W, H, count, info);
  let caseW = Math.min(W * 0.4, (H - info - 36) / JACKET_ASPECT, 420);
  caseW = Math.max(96, caseW);
  const side = sideGeometry(W, H, alone);
  if (side && side.caseW > caseW * 1.12) return side;   // R5-12: a short landscape stage gives the case its height and the name a column
  const caseH = caseW * JACKET_ASPECT;
  const back = { x: -0.4, y: -0.03 };
  const front = { x: 0.66, y: 0.02 };
  const cx = W * (alone ? 0.5 : 0.52);
  const lo = caseH / 2 + 16, hi = H - info - 20 - caseH / 2;
  const cy = Math.max(caseH / 2 + 8, Math.min(hi, Math.max(lo, (H - info) / 2)));
  const step = Math.hypot(back.x, back.y) * caseW;
  return {
    w: W, h: H, landscape, stack: false, caseW, caseH, cx, cy, back, front, step,
    lean: 5, frontLean: 6, lift: caseH * 0.05,
    // landscape: the name and the keys share one row under the case, so the row is wider than a small case (never past the stage's edge)
    info: { x: cx - caseW / 2, y: cy + caseH / 2 + 18, w: Math.max(caseW, Math.min(420, W - (cx - caseW / 2) - 12)) },
  };
}

/** Landscape, name beside the case: the narrowest column that still holds Edit look, More and the info key on one row, and the gap to it. */
export const SIDE_INFO_MIN = 236;
export const SIDE_GAP = 20;
/**
 * Landscape with the name and keys in a column BESIDE the popped case (R5-12): the case takes the stage's height (it used to give a band
 * under itself to a one-line name, so a short phone's case was small and the name was cut), and the name wraps in its own column.
 * The cases behind recede to the left as before; the ones flipped past fade at once, since the column stands where they would go.
 * -> the geometry, or null when the stage is too narrow for a column of SIDE_INFO_MIN beside a useful case.
 */
function sideGeometry(W, H, alone) {
  const reach = alone ? 1 : 1.4;   // the case and, when others stand behind it, a peek of the one behind on its left
  let caseW = Math.min((H - 36) / JACKET_ASPECT, 420, (W - 8 - SIDE_GAP - SIDE_INFO_MIN - 12) / reach);
  if (!(caseW >= 120)) return null;
  const caseH = caseW * JACKET_ASPECT;
  const infoW = Math.min(360, W - 12 - (alone ? 0 : caseW * 0.9 + 8) - caseW / 2 - SIDE_GAP - (alone ? caseW / 2 : 0));
  const group = caseW + SIDE_GAP + Math.max(SIDE_INFO_MIN, infoW);
  const cx = alone ? Math.max(caseW / 2 + 8, (W - group) / 2 + caseW / 2) : caseW * 0.9 + 8;
  const cy = Math.max(caseH / 2 + 8, H / 2);
  const back = { x: -0.4, y: -0.03 }, front = { x: 0.5, y: 0.02 };
  const ix = cx + caseW / 2 + SIDE_GAP;
  return {
    w: W, h: H, landscape: true, stack: false, side: true, caseW, caseH, cx, cy, back, front, step: Math.hypot(back.x, back.y) * caseW,
    lean: 5, frontLean: 6, lift: caseH * 0.05,
    info: { x: ix, y: cy - caseH / 2 + 4, w: Math.max(SIDE_INFO_MIN, Math.min(360, W - ix - 12)) },
  };
}

/**
 * Portrait stack: of a jacket's height, the slice each tape behind shows above the one in front: the top of its case and the J-card
 * spine with the handwritten name (the stack lifts the spine strip to the case's top edge and writes the name at the strip's top, so
 * this slice holds the whole name). Thinner than the full strip, so a narrow phone's stack can run most of the width and still show
 * six spines or more (refs/cassette-ui-reference-2.jpg is a column of full-width spines).
 */
export const STACK_SLICE = 0.112;
/** Spines kept in view behind the chosen tape (the rest wait further back, faded). */
export const STACK_SHOW = 8;
/** Spines the portrait stack sizes itself to show (when there are that many tapes): the case shrinks only as far as this needs. */
export const STACK_SIZE_FOR = 6;
/** Widest the stack's case runs, as a share of the stage width. */
export const STACK_MAX_W = 0.9;

/**
 * Portrait: the owner's stack of cassette jackets (refs/cassette-ui-reference-2.jpg). The chosen tape stands at the front, whole; every
 * tape behind it is stacked above, each showing just its spine slice (the name on its J-card) over the one in front, like jackets
 * stacked on a shelf. The case is as wide as the stage allows while six spines still fit above it; with one tape it stands alone, larger.
 */
function stackGeometry(W, H, count, info) {
  const n = Number.isFinite(+count) ? Math.max(0, +count | 0) : STACK_SHOW + 1;
  const behind = Math.min(Math.max(0, n - 1), STACK_SHOW);
  const room = H - info - 30;
  let caseW = Math.min(W * STACK_MAX_W, 400, room / (JACKET_ASPECT * (1 + STACK_SLICE * Math.min(behind, STACK_SIZE_FOR) + (behind ? 0.04 : 0))));   // 0.04: the raised case's lift
  caseW = Math.max(96, caseW);
  const caseH = caseW * JACKET_ASPECT, gap = caseH * STACK_SLICE, lift = caseH * 0.04;
  const fit = Math.max(0, Math.min(behind, Math.floor((room - caseH - (behind ? lift : 0)) / gap + 1e-9)));
  const blockH = caseH + fit * gap + (fit ? lift : 0);   // the chosen case is raised by `lift`; the spines above rise with it, so none is covered
  const top = Math.max(8, (H - info - 20 - blockH) / 2);
  const cx = W / 2, cy = top + fit * gap + (fit ? lift : 0) + caseH / 2;
  const back = { x: 0, y: -gap / caseW }, front = { x: 0.04, y: 0.62 };
  return {
    w: W, h: H, landscape: false, stack: true, caseW, caseH, cx, cy, back, front, step: gap, gap, fit,
    lean: 0, frontLean: 3, lift,
    info: { x: cx - caseW / 2, y: cy + caseH / 2 + 16, w: caseW },
  };
}

/**
 * The pose of the case at offset o from the focus (o = index - focus; fractional while dragging).
 * -> { x, y (centre, px), scale, rot (deg), opacity, z, dim (0..1 shade), popped }
 */
export function cratePose(o, g) {
  if (g.stack) return stackPose(o, g);
  const off = Number.isFinite(o) ? o : 0;
  const a = Math.abs(off), t = Math.min(a, 1), rest = Math.max(0, a - 1), behind = off > 0;
  const v = behind ? g.back : g.front;
  const dist = t + rest * (behind ? 0.62 : 0.22);
  const scale = behind ? Math.max(0.42, 1 - 0.2 * t - 0.07 * rest) : Math.max(0.6, 1 - 0.16 * t - 0.05 * rest);
  const rot = behind ? -(g.lean * t + 1.5 * Math.min(rest, 3)) : g.frontLean * t + 2 * Math.min(rest, 3);
  const lift = g.lift * (1 - t);
  const fadeFrom = behind ? 3.2 : (g.side ? 0 : 1.4), fadeLen = behind ? 1.6 : (g.side ? 0.7 : 1);   // beside the name column, a case flipped past fades as it goes
  return {
    x: g.cx + v.x * g.caseW * dist,
    y: g.cy + v.y * g.caseW * dist - lift,
    scale, rot,
    opacity: a <= fadeFrom ? 1 : Math.max(0, 1 - (a - fadeFrom) / fadeLen),
    z: 1000 - Math.round(a * 20) + (behind ? 0 : 5),
    dim: Math.min(0.45, a * 0.16),
    popped: a < 0.5,
  };
}

/** Portrait stack: behind the focus straight up a spine at a time; flipped past, down off the stack and gone. Continuous in o. */
export function stackPose(o, g) {
  const off = Number.isFinite(o) ? o : 0;
  const a = Math.abs(off), t = Math.min(a, 1), behind = off > 0;
  const lift = g.lift * (1 - t);
  if (behind) {
    return {
      x: g.cx, y: g.cy - g.gap * off - g.lift,   // the whole stack rises with the raised case: a full slice of every spine shows
      scale: 1 - 0.012 * Math.min(off, STACK_SHOW), rot: 0,
      opacity: off <= g.fit ? 1 : Math.max(0, 1 - (off - g.fit) * 2),   // past the spines that fit, gone within half a step (none rests half-faded)
      z: 1000 - Math.round(off * 20), dim: Math.min(0.32, off * 0.06), popped: a < 0.5,
    };
  }
  return {
    x: g.cx + g.front.x * g.caseW * t, y: g.cy + g.front.y * g.caseH * t - lift,
    scale: 1 - 0.06 * t, rot: g.frontLean * t,
    opacity: Math.max(0, 1 - a * 1.4),
    z: 1000 - Math.round(a * 20) + 5, dim: Math.min(0.32, a * 0.2), popped: a < 0.5,
  };
}

/** The indices worth drawing around a (fractional) focus: two flipped past, four behind. -> [lo, hi] inclusive; hi < lo when n is 0. */
export function visibleWindow(focus, n, past = 2, ahead = 4) {
  if (!(n > 0)) return [0, -1];
  const f = Number.isFinite(focus) ? focus : 0;
  return [clamp(Math.floor(f) - past, 0, n - 1), clamp(Math.ceil(f) + ahead, 0, n - 1)];
}

/** A whole index in range (0 for an empty crate). */
export function clampFocus(i, n) {
  if (!(n > 0)) return 0;
  return clamp(Math.round(Number.isFinite(i) ? i : 0), 0, n - 1) + 0;   // + 0: never -0
}

/**
 * Finger travel (dx, dy px) -> tapes moved. Dragging a case toward the front (the opposite of `back`) brings the ones behind
 * forward, so the focus goes UP; the travel is projected on the row's axis, so a plain horizontal or vertical swipe works too.
 */
export function dragSteps(dx, dy, g) {
  const len = Math.hypot(g.back.x, g.back.y) || 1;
  const ux = -g.back.x / len, uy = -g.back.y / len;
  return ((+dx || 0) * ux + (+dy || 0) * uy) / (g.step || 1);
}

/** The focus while dragging: start + steps, with a soft rubber band past either end (never more than `rubber` past it). */
export function dragFocus(start, steps, n, rubber = 0.35) {
  const max = Math.max(0, (n | 0) - 1);
  const raw = (+start || 0) + (+steps || 0);
  if (raw < 0) return -rubber * (1 - Math.exp(raw / rubber));
  if (raw > max) return max + rubber * (1 - Math.exp(-(raw - max) / rubber));
  return raw;
}

/**
 * Where a released drag settles. `velocity` is tapes per second (positive = deeper). A slow release snaps to the nearest case;
 * a flick carries on (at most six), and a clear flick that would round back to where the drag began still moves one tape.
 */
export function flingTarget(focus, velocity, n, from = null) {
  const v = Number.isFinite(velocity) ? velocity : 0, f = Number.isFinite(focus) ? focus : 0;
  let t = Math.abs(v) < 0.6 ? Math.round(f) : Math.round(f + clamp(v * 0.25, -6, 6));
  if (from != null && t === from && Math.abs(v) > 2) t = from + Math.sign(v);
  return clampFocus(t, n);
}
