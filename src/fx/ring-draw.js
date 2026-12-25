// ring-draw.js — draws the light ring (canvas 2D). The intensity comes from ring.js (pure) and the colour from the theme's accent
// (Hyle: one accent, never a hue per effect); this only paints. A soft double stroke (halo + core) split into 48 arcs, with a faint
// radial shimmer (off under prefers-reduced-motion) and a bright marker at the finger. Painting is skipped when nothing changed.
import { mix, withAlpha } from './colour.js';
const TAU = Math.PI * 2;
export const RING_SEGMENTS = 48;

/** A cheap signature of everything that changes the picture, so a static ring is painted once. */
export const ringSignature = (st, cx, cy, r, fingerAngle, t, accent = '') => st.on
  ? `${accent}|${st.lift}|${st.alpha}|${st.width}|${cx | 0}|${cy | 0}|${r | 0}|${fingerAngle == null ? '' : fingerAngle.toFixed(2)}`
  : 'off';

/** colours: { accent, lit } as plain CSS colours (the theme's accent and the lit ink, from fx.css's roles). */
export function drawRing(g, w, h, cx, cy, r, st, { t = 0, fingerAngle = null, shimmer = true, clear = true, accent = '#8e7bff', lit = '#ece8e4' } = {}) {
  if (clear) g.clearRect(0, 0, w, h);
  if (!st.on || r <= 4) return;
  const core = Math.max(1.5, r * st.width), halo = core * 3.2;
  const c = st.lift > 0 ? mix(accent, lit, st.lift) : accent;
  const haloCol = withAlpha(c, st.alpha * 0.22), coreCol = withAlpha(c, st.alpha);
  for (let pass = 0; pass < 2; pass++) {
    g.lineWidth = pass === 0 ? halo : core;
    g.lineCap = 'butt';
    g.strokeStyle = pass === 0 ? haloCol : coreCol;
    for (let i = 0; i < RING_SEGMENTS; i++) {
      const a0 = (i / RING_SEGMENTS) * TAU - Math.PI / 2, a1 = ((i + 1) / RING_SEGMENTS) * TAU - Math.PI / 2 + 0.012;
      const sh = shimmer && st.alpha > 0.3 ? Math.sin(i * 1.7 + t / 260) * core * 0.35 * Math.min(1, (st.width - 0.012) * 40) : 0;
      g.beginPath(); g.arc(cx, cy, r + sh, a0, a1); g.stroke();
    }
  }
  if (fingerAngle != null) {
    const x = cx + Math.cos(fingerAngle) * r, y = cy + Math.sin(fingerAngle) * r;
    const gr = g.createRadialGradient(x, y, 0, x, y, core * 4);
    gr.addColorStop(0, withAlpha(mix(c, lit, 0.7), Math.min(1, st.alpha + 0.2))); gr.addColorStop(1, withAlpha(c, 0));
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, core * 4, 0, TAU); g.fill();
  }
}
