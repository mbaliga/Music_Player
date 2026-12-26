// cadence.js — steps a minute from motion samples, for phones (and browsers) without the native step sensor. Pure: feed it
// { t: ms, a: |acceleration| m/s^2 } samples and read spm(). The native step detector (DeviceSignalsPlugin) is preferred: it is
// low-power and works with the screen off; this is the fallback while the app is on screen.
//
// A step is a peak of the smoothed acceleration magnitude above a moving baseline, at least 250 ms after the last one (no one takes
// more than 240 steps a minute). The rate is the median interval of the last steps in a 10 s window, so one missed step does not halve it.

export function createCadence({ windowMs = 10000, minGapMs = 250, threshold = 1.2 } = {}) {
  let smooth = null, base = null, prev = null, rising = false, lastStep = -Infinity;
  const steps = [];
  return {
    push(t, a) {
      if (!Number.isFinite(t) || !Number.isFinite(a)) return;
      smooth = smooth == null ? a : smooth * 0.6 + a * 0.4;
      base = base == null ? a : base * 0.98 + a * 0.02;
      const hi = smooth - base;
      if (prev != null) {
        if (hi > prev) rising = true;
        else if (rising && prev > threshold && t - lastStep >= minGapMs) { steps.push(t); lastStep = t; rising = false; }
        else if (hi < prev) rising = false;
      }
      prev = hi;
      while (steps.length && t - steps[0] > windowMs) steps.shift();
    },
    /** steps a minute, or null when fewer than 4 steps in the window */
    spm(now = steps.length ? steps[steps.length - 1] : 0) {
      const s = steps.filter((x) => now - x <= windowMs);
      if (s.length < 4) return null;
      const gaps = [];
      for (let i = 1; i < s.length; i++) gaps.push(s[i] - s[i - 1]);
      gaps.sort((a, b) => a - b);
      const med = gaps[gaps.length >> 1];
      return med > 0 ? Math.round(60000 / med) : null;
    },
    reset() { smooth = base = prev = null; rising = false; lastStep = -Infinity; steps.length = 0; },
  };
}
