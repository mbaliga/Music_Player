// logo.js — the Runout mark on screen (the drawer and the walkthrough): the launcher icon's own mark, the striped R in its orange frame
// (assets/icon-192.png, made by scripts/make-web-icons.py from the same art scripts/apply-icon.py puts on the launcher), so a new user meets one logo from the launcher to Settings > About
// (R8-15; it replaces round 1's Hyle-palette redraw, which made a second mark). Static markup only (no user text): safe as innerHTML.
export const LOGO_URL = './assets/icon-192.png';

/** <img> markup for the mark at `size` px, rounded like a launcher's mask; with a label it is an image of that name, else decoration. */
export function logoSvg(size = 44, label = '') {
  const s = Math.round(size) || 44;
  const alt = String(label || '').replace(/[^\w .-]/g, '');
  return `<img class="rt-logo" src="${LOGO_URL}" width="${s}" height="${s}" alt="${alt}"${alt ? '' : ' aria-hidden="true"'} decoding="async" draggable="false">`;
}
