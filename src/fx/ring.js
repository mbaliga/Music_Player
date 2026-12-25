// ─────────────────────────────────────────────────────────────────────────────
// ring.js — the light ring: intensity from the hand speed (pure; the canvas drawing is in ring-draw.js).
// Hyle (R2-12): the ring is drawn in the one chosen accent, whatever the effect. Effects are told apart by their name and icon, never by a
// hue of their own, and nothing ever breaks into a spectrum. Speed shows as light, not colour: the ring widens, brightens (`lift`, the
// accent mixed toward the lit ink) and gets more opaque. prefers-reduced-motion: no shimmer, no pulsing (the drawing reads `reduced`).
// ─────────────────────────────────────────────────────────────────────────────

export const RING_KNOBS = Object.freeze({
  speedFull: 6,          // |spin| (relative to nominal) that counts as "full speed"
  idleAlpha: 0.38, heldAlpha: 0.55, maxAlpha: 0.95,
  idleWidth: 0.012, maxWidth: 0.04,   // as fractions of the ring radius
  maxLift: 0.45,         // how far toward the lit ink the accent goes at full speed (0 = the accent itself)
});

/** The effects the ring can show (all drawn in the same accent). */
export const RING_MODES = Object.freeze(['scratch', 'blend', 'repeat', 'stutter', 'bandpass', 'echo']);

export const ringSpeed = (spin, K = RING_KNOBS) => Math.max(0, Math.min(1, Math.abs(Number.isFinite(spin) ? spin : 0) / K.speedFull));

/**
 * -> { on, lift, alpha, width }   (lift 0..1 toward the lit ink, alpha 0..1, width as a radius fraction)
 * The mode no longer changes the look: it is accepted so callers need not change, and kept out of the result on purpose.
 */
export function ringStyle({ speed = 0, engaged = false, enabled = true, blocked = false } = {}, K = RING_KNOBS) {
  if (!enabled) return { on: false, lift: 0, alpha: 0, width: 0 };
  const s = Math.max(0, Math.min(1, speed));
  const alphaTarget = blocked ? K.idleAlpha * 0.4 : engaged ? K.heldAlpha + (K.maxAlpha - K.heldAlpha) * s : K.idleAlpha + 0.25 * s;
  return {
    on: true,
    lift: Math.round((engaged ? K.maxLift * s : 0) * 1000) / 1000,
    alpha: Math.round(alphaTarget * 1000) / 1000,
    width: K.idleWidth + (K.maxWidth - K.idleWidth) * (engaged ? 0.4 + 0.6 * s : s * 0.5),
  };
}
