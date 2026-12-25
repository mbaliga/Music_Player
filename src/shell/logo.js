// logo.js — the Runout mark in the Hyle palette: a bold R cut from runout grooves (radium lines on the Hyle ground), with the record's
// edge as violet rings behind it. Replaces the old orange-red PNG on screen (the drawer and the walkthrough); the launcher icon is the
// native asset. Static markup only (no user text), so it is safe to set as innerHTML.
let n = 0;

/** SVG markup for the mark at `size` px. Colours come from the Hyle tokens (src/hyle/tokens.css) with their values as fallbacks. */
export function logoSvg(size = 44, label = '') {
  const id = 'rtLogo' + (++n);
  const lines = [];
  for (let y = 15; y <= 49; y += 3.4) lines.push(`<rect x="10" y="${y.toFixed(1)}" width="44" height="2.1" rx="1.05"/>`);
  const a11y = label ? `role="img" aria-label="${label.replace(/[^\w .-]/g, '')}"` : 'aria-hidden="true" focusable="false"';
  return `<svg class="rt-logo" viewBox="0 0 64 64" width="${size}" height="${size}" ${a11y}>`
    + `<defs><clipPath id="${id}"><text x="32" y="49.5" text-anchor="middle" font-family="Archivo, system-ui, sans-serif" font-weight="800" font-size="46">R</text></clipPath></defs>`
    + '<rect width="64" height="64" rx="15" style="fill:var(--hy-color-palette-field-near,#0a0809)"/>'
    + '<g fill="none" style="stroke:var(--hy-color-palette-accent-violet,#8e7bff)" stroke-width="1.2" opacity=".55">'
    + '<circle cx="58" cy="58" r="20"/><circle cx="58" cy="58" r="27"/><circle cx="58" cy="58" r="34"/></g>'
    + `<g clip-path="url(#${id})" style="fill:var(--hy-color-palette-provenance-native,#c7ef9e)">${lines.join('')}</g>`
    + '<rect x=".5" y=".5" width="63" height="63" rx="14.5" fill="none" style="stroke:var(--hy-color-border-strong,rgba(255,255,255,.14))"/>'
    + '</svg>';
}
