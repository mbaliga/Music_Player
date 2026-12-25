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
  let caseW = landscape
    ? Math.min(W * 0.4, (H - info - 36) / JACKET_ASPECT, 420)
    : Math.min(W * 0.76, ((H - info - 40) * 0.62) / JACKET_ASPECT, 400);
  caseW = Math.max(96, caseW);
  const caseH = caseW * JACKET_ASPECT;
  const back = landscape ? { x: -0.4, y: -0.03 } : { x: -0.3, y: -0.27 };
  const front = landscape ? { x: 0.66, y: 0.02 } : { x: 0.62, y: 0.03 };
  const cx = W * (alone ? 0.5 : landscape ? 0.52 : 0.56);
  const lo = caseH / 2 + (landscape || alone ? 16 : 0.62 * caseW), hi = H - info - 20 - caseH / 2;
  const cy = Math.max(caseH / 2 + 8, Math.min(hi, Math.max(lo, landscape || alone ? (H - info) / 2 : H * 0.45)));
  const step = Math.hypot(back.x, back.y) * caseW;
  return {
    w: W, h: H, landscape, caseW, caseH, cx, cy, back, front, step,
    lean: landscape ? 5 : 11, frontLean: landscape ? 6 : 9, lift: caseH * 0.05,
    // landscape: the name and the keys share one row under the case, so the row is wider than a small case (never past the stage's edge)
    info: { x: cx - caseW / 2, y: cy + caseH / 2 + 18, w: landscape ? Math.max(caseW, Math.min(420, W - (cx - caseW / 2) - 12)) : caseW },
  };
}

/**
 * The pose of the case at offset o from the focus (o = index - focus; fractional while dragging).
 * -> { x, y (centre, px), scale, rot (deg), opacity, z, dim (0..1 shade), popped }
 */
export function cratePose(o, g) {
  const off = Number.isFinite(o) ? o : 0;
  const a = Math.abs(off), t = Math.min(a, 1), rest = Math.max(0, a - 1), behind = off > 0;
  const v = behind ? g.back : g.front;
  const dist = t + rest * (behind ? 0.62 : 0.22);
  const scale = behind ? Math.max(0.42, 1 - 0.2 * t - 0.07 * rest) : Math.max(0.6, 1 - 0.16 * t - 0.05 * rest);
  const rot = behind ? -(g.lean * t + 1.5 * Math.min(rest, 3)) : g.frontLean * t + 2 * Math.min(rest, 3);
  const lift = g.lift * (1 - t);
  const fadeFrom = behind ? 3.2 : 1.4, fadeLen = behind ? 1.6 : 1;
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
