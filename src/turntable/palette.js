// palette.js — the Hyle token values the canvas painters need (a canvas cannot read var(--…)): the dot display, the seek ghost, the CD's
// marks. They mirror src/hyle/tokens.css (test/turntable-palette.test.mjs keeps them equal). The accent is the user's (Settings > Accent
// writes --violet on <html>), so it is read live, never assumed. The record's own materials (vinyl, spindle, sheen) stay in disc-draw.js.
export const HY = Object.freeze({
  ink: '#ece8e4',          // --hy-color-palette-ink-pure: lit dots, labels
  void: '#000000',         // --hy-color-palette-field-void: the display's well
  key: '#16161a',          // --hy-control-surface: unlit dots, the ghost's pill
  screenDim: '#5c5a56',    // --hy-control-screen-dim: track pips
  accent: '#8e7bff',       // --hy-color-palette-accent-violet: the default accent
  warning: '#e0941a',      // --hy-color-palette-signal-warning: a seek into a gap between tracks
});

/** '#rgb' / '#rrggbb' -> 'rgba(r,g,b,a)'; anything else is returned as is (a CSS colour the canvas parses itself) */
export function rgba(hex, a = 1) {
  const h = String(hex || '').trim();
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(h);
  if (!m) return h;
  const v = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const n = parseInt(v, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** The accent in force now (the user's choice), as a colour string; the Hyle default where it cannot be read. */
export function accentNow(doc = typeof document !== 'undefined' ? document : null) {
  try {
    const v = doc && getComputedStyle(doc.documentElement).getPropertyValue('--violet').trim();
    return v || HY.accent;
  } catch { return HY.accent; }
}
