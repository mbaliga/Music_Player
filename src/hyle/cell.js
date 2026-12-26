// ─────────────────────────────────────────────────────────────────────────────
// cell.js — Hyle's free-standing cell (R4-18): five to seven straight sides with rounded corners, the shape of a swatch, a mark or an info key.
// Ported from the Hyle repo's src/hyle/membrane.ts cellPath() and gene.ts fnv() (24 Dec 2026), plain JS, no import from it. A cell's shape
// comes from its NAME and its organism, never from position, time or chance, so the same swatch has the same face on every screen (and the
// same face as on Hyle's own page: cellPath('Violet', 62, 58) here draws exactly what Hyle draws for that name).
//
//   cellPath(name, w, h, organism = 'cell') -> SVG path data inside a w x h box
// ─────────────────────────────────────────────────────────────────────────────

const n2 = (v) => Math.round(v * 100) / 100 + 0;

/** FNV-1a, 32 bit (Hyle's gene.ts). */
export function fnv(text) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/** The cell's outline: n = 5..7 corners round an ellipse, each a little off its even place and a little in from the edge, every corner rounded. */
export function cellPath(name, w, h, organism = 'cell') {
  let a = fnv(`${organism}/${name}`) >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = 5 + Math.floor(r() * 3), a0 = r() * 6.283, pts = [];
  for (let i = 0; i < n; i++) {
    const an = a0 + ((i + (r() - 0.5) * 0.45) / n) * 6.283, k = 0.93 + 0.07 * r();
    pts.push([w / 2 + Math.cos(an) * (w / 2 - 1) * k, h / 2 + Math.sin(an) * (h / 2 - 1) * k]);
  }
  return `${pts.map((V, i) => {
    const A = pts[(i + n - 1) % n], B = pts[(i + 1) % n], t = 0.24;
    return `${i ? 'L' : 'M'}${n2(V[0] + (A[0] - V[0]) * t)} ${n2(V[1] + (A[1] - V[1]) * t)}Q${n2(V[0])} ${n2(V[1])} ${n2(V[0] + (B[0] - V[0]) * t)} ${n2(V[1] + (B[1] - V[1]) * t)}`;
  }).join('')}Z`;
}

/** How many corners the cell of `name` has (5..7): the same draw as cellPath's first. */
export function cellCorners(name, organism = 'cell') {
  let a = fnv(`${organism}/${name}`) >>> 0;
  a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return 5 + Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * 3);
}
