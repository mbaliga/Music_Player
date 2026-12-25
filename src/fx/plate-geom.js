// ─────────────────────────────────────────────────────────────────────────────
// plate-geom.js — where things sit on the Booth's touch plate (pure, no browser globals).
//
// R3-16: no text on the plate crosses a ring or the knob. The plate's words (the division, tempo, hints and axis names) live in a band
// above and a band below the square touch face (fx.css), never on it. The only text drawn on the face is
//   - the slice-zone names (1/1 ... 1/16), one per zone, stacked along one vertical radius: each fits inside its own zone and inside the
//     light ring's core, and the column sits on the side away from the knob (below the centre unless the knob is in the lower half);
//   - HOLD / TAP inside the resting knob, sized to fit inside it, on an opaque cap so no zone line runs through the word.
// Zones, like the gesture (gesture.js divisionFromDrag): inward = a shorter slice, so 1/16 is the innermost zone and 1/1 the outermost.
// All lengths are in CSS pixels from the face's centre; y grows downward.
// ─────────────────────────────────────────────────────────────────────────────

import { DIVISIONS } from './divisions.js';
import { GESTURE_KNOBS as GK } from './gesture.js';

export const FACE = Object.freeze({
  rIn: 0.10, rOut: 0.96,      // the touch annulus, as fractions of the face's half-width R (the same as the pointer surface in ui.js)
  ring: 0.93,                 // the light ring's radius (fraction of R)
  ringCoreMax: 0.04,          // the ring's widest core, as a fraction of its own radius (ring.js RING_KNOBS.maxWidth)
  gap: 1.5,                   // px kept clear between a label and any line
});

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

/** The knob's radius in px for a face R px across half (the same everywhere it is drawn and tested). */
export const knobRadius = (R) => Math.max(13, R * 0.11);

/** Slice zones, outermost first: [{ div, r0, r1 }] in px. 1/1 is the outermost zone, 1/16 the innermost (inward = shorter). */
export function sliceZones(R) {
  const n = DIVISIONS.length, zw = (GK.divOuter - GK.divInner) / n;
  const rIn = R * FACE.rIn, span = R * (FACE.rOut - FACE.rIn);
  return DIVISIONS.map((div, i) => {
    const u0 = GK.divInner + zw * (n - 1 - i), u1 = u0 + zw;
    return { div, r0: i === n - 1 ? rIn : rIn + span * u0, r1: i === 0 ? rIn + span : rIn + span * u1 };
  });
}

/** The inner edge of the light ring's core at its widest (labels stay inside it). */
export const ringInner = (R) => R * FACE.ring * (1 - FACE.ringCoreMax / 2);

/** Font size (px) of the zone names for a face of half-width R. */
export const zoneFont = (R) => clamp(R * 0.068, 8, 11);
/** The drawn height of a zone name: digits and the slash, from the font size. */
export const labelHeight = (font) => font * 0.82;

/** Half the drawn width of a zone name (a bold digit is about 0.62 em; the slash narrower), plus the clear gap. */
export const labelHalfWidth = (div, font) => (String(div).length * 0.62 * font) / 2 + FACE.gap;

/**
 * Where to write the zone names. `dir` is +1 (below the centre) or -1 (above); `pickDir` chooses it from the knob.
 * Each name's box stays inside its own zone, its corners included, and inside the light ring's core. The innermost name (1/16) sits at
 * the outer edge of its zone, as far from the centre as it fits, so the knob (which never comes nearer the centre than the annulus'
 * inner edge) can never touch the names on both sides at once.
 * -> [{ div, x, y, font, top, bottom, hw, rc, lo, hi }] (x is the centre line; top / bottom the drawn extent; hw half the width).
 */
export function zoneLabels(R, dir = 1) {
  const font = zoneFont(R), hh = labelHeight(font) / 2, lim = ringInner(R), zones = sliceZones(R);
  return zones.map((z, i) => {
    const hw = labelHalfWidth(z.div, font) - FACE.gap;
    const lo = z.r0 + FACE.gap + hh;
    const outer = Math.min(z.r1, lim) - FACE.gap;
    const hi = Math.sqrt(Math.max(0, outer * outer - hw * hw)) - hh;
    const rc = i === zones.length - 1 ? hi : (lo + hi) / 2;
    const y = dir * rc;
    return { div: z.div, x: 0, y, font, top: y - hh, bottom: y + hh, hw, rc, lo, hi };
  });
}

/** Does the label's box come within the knob (its radius, the half of its 3 px rim, and the clear gap)? `knob` = { x, y }. */
export function labelHitsKnob(l, knob, R) {
  if (!knob) return false;
  const hw = labelHalfWidth(l.div, l.font), reach = knobRadius(R) + 1.5 + FACE.gap;
  const nx = clamp(knob.x, l.x - hw, l.x + hw), ny = clamp(knob.y, l.top, l.bottom);
  return Math.hypot(knob.x - nx, knob.y - ny) < reach;
}

/**
 * Which side the zone names go: +1 below the centre, -1 above. They stay where they were (`prev`) unless the knob ({ x, y } from the
 * centre; null when it rests) would touch one of them; then they move to the other side, which the knob cannot touch at the same time
 * (it never comes nearer the centre than the inner edge of the touch annulus). So they never flicker and never sit under the knob.
 */
export function pickDir(R, knob, prev = 1) {
  const side = prev === -1 ? -1 : 1;
  if (!knob) return side;
  return zoneLabels(R, side).some((l) => labelHitsKnob(l, knob, R)) ? -side : side;
}

/** Font size (px) that fits `measure(size)` px of text inside a knob of radius r (at most `max`, at least 7). */
export function fitInKnob(r, measure, max = 10) {
  let f = max;
  while (f > 7 && measure(f) > r * 1.5) f -= 0.5;
  return f;
}
