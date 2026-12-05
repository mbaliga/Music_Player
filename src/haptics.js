// haptics.js — one place that decides whether and how hard the phone buzzes. Pure decisions (hapticMs), one tiny side-effecting wrapper (buzz).
//
// DECIDED: haptics are ON by default (physical-control feedback: keys, tape keys, record gaps) at a LIGHT intensity, with the Settings switch to
// turn them off. Light = every pulse is clamped to MAX_MS (a tick, not a rumble) and a pattern is cut to its first few pulses.
// It costs nothing where unsupported: no navigator.vibrate -> returns before doing any work. It is silent when the person asked the system for
// less motion (prefers-reduced-motion, or Settings > Reduce motion = data-motion="reduce"). Android's own "touch vibration / haptic feedback"
// system switch is applied by the OS to the vibrator and cannot be read from a WebView; if it is off, vibrate() simply does nothing.
export const MAX_MS = 12;
export const MAX_PULSES = 3;

/** ms | [ms, gap, ms...] -> a lighter pulse (number or array), or null for "do not buzz". Never throws. */
export function hapticMs(ms) {
  if (Array.isArray(ms)) {
    const a = ms.slice(0, MAX_PULSES * 2 - 1).map((n) => Math.max(0, Math.min(MAX_MS, Number(n) || 0)));
    return a.some((n) => n > 0) ? a : null;
  }
  const n = Number(ms);
  if (!(n > 0)) return null;
  return Math.max(2, Math.min(MAX_MS, Math.round(n)));
}

/** True when motion should be calmed: the system preference or the app's own Reduce motion override. */
export function motionReduced(win = typeof window !== 'undefined' ? window : null) {
  try {
    if (!win) return false;
    if (win.document && win.document.documentElement && win.document.documentElement.dataset.motion === 'reduce') return true;
    return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch { return false; }
}

/** Buzz once if haptics are wanted, supported and motion is not reduced. Returns true when a vibration was requested. */
export function buzz(ms, { enabled = true, nav = typeof navigator !== 'undefined' ? navigator : null, win = typeof window !== 'undefined' ? window : null } = {}) {
  try {
    if (!enabled || !nav || typeof nav.vibrate !== 'function') return false;
    const v = hapticMs(ms);
    if (v === null || motionReduced(win)) return false;
    nav.vibrate(v);
    return true;
  } catch { return false; }
}
