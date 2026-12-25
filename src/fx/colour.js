// colour.js — the canvases' colour helpers: plain CSS colours (#rgb, #rrggbb, rgb(), rgba()) in, CSS colours out. The colours themselves
// always come from fx.css's token roles (read by ui.js); nothing here decides a colour.
export function parseColour(c) {
  const t = String(c || '').trim();
  let m = /^#([0-9a-f]{3})$/i.exec(t);
  if (m) return [...m[1]].map((x) => parseInt(x + x, 16)).concat(1);
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(t);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(m[2] ? parseInt(m[2], 16) / 255 : 1);
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(t);
  if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]];
  return null;
}
/** `c` at opacity `a` (multiplied with its own); a colour it cannot read comes back unchanged. */
export function withAlpha(c, a) { const k = parseColour(c); return k ? `rgba(${k[0]}, ${k[1]}, ${k[2]}, ${+(k[3] * a).toFixed(3)})` : c; }
/** `a` mixed toward `b` by t (0..1), in sRGB, like CSS color-mix. */
export function mix(a, b, t) {
  const x = parseColour(a), y = parseColour(b);
  if (!x || !y) return a;
  const l = (i) => Math.round(x[i] + (y[i] - x[i]) * t);
  return `rgb(${l(0)}, ${l(1)}, ${l(2)})`;
}
