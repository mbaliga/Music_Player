// record-bin.js — vinyl browse as a real record shop does it (owner's spec): in LANDSCAPE a record bin, the sleeves standing packed tight in a
// row in their crate and fanning open around the cursor (the finger's position, or the chosen sleeve), so the sleeve under the finger and its
// neighbours lean apart to show their covers; in PORTRAIT a card file, the sleeves stacked one behind another and flipping forward into depth.
// A tap takes the record out (it rises from the bin / the card lifts) and puts it on the player.
//
// It is the rung next to the coverflow on the albums' pinch ladder (src/browse/shelf.js): carousel -> bin / card file -> grid -> small grid -> list.
//
//   const bin = mountRecordBin(body, { items, art, onPick, landscape, startIndex, matchMedia })   bin.destroy()   bin.cursor   bin.mode
//   items = [{ key, title, sub?, mark?, indexBy? }]   art(item, 'tile') -> Node   onPick(item, index)
//   indexBy: the text the records are sorted by (the artist when sorted by artist): the card file's index tabs show its letter, one tab on the
//   first card of each letter, as a thumb index does. null = the sort is not alphabetical (genre, colour): no tabs. Left out = the title.
//
// The poses are pure functions (binPoses, cardPoses) and tested without a DOM (test/record-bin.test.mjs). Titles reach the DOM by textContent.

export const BIN = Object.freeze({
  packed: 0.085,     // landscape: gap between packed sleeves, as a fraction of the sleeve size (a sliver of each one shows)
  open: 0.9,         // the gap the fan opens to at the cursor (the sleeve under the finger shows whole)
  sigma: 0.85,       // how many sleeves either side the fan reaches
  turn: 66,          // packed sleeves are turned this far (deg) toward the cursor; the one under the finger faces you
  lean: 9,           // neighbours lean apart (deg) as the fan opens
  rise: 0.14,        // the sleeve under the finger rises this much of its size out of the crate
  window: 26,        // sleeves either side of the cursor that get a node
});
export const CARD = Object.freeze({
  // portrait: the card file seen from a little above, like sleeves standing in a record bin. Each sleeve behind the front one stands higher by
  // one band and shows that band of its own art (the top of its sleeve, darker the deeper it stands), so the stack fills the screen above
  // the front sleeve the way a real bin's sleeves do (R4-08). The band is the room above the front card shared out among `bands` sleeves.
  tab: 0.13,         // the band, as a fraction of the card, when no room is given (tests, a file not laid out yet)
  minBand: 0.09,     // the band never closes below this much of the card (a sliver of art still reads)...
  maxBand: 0.34,     // ...nor opens past this much: a third of a sleeve (near the end of the library the few left behind show more of their art)
  bands: 6,          // sleeves behind the front one that share the room above it (one more fades in at the top as the file moves)
  recede: 0.88,      // each band further back is this much of the one in front of it
  depth: 34,         // px into depth per card
  shrink: 0.03,      // scale lost per card behind
  tilt: 7,           // deg each standing card leans back
  persp: 1000,       // px: the perspective the cards are drawn in (record-bin.js paint)
  flip: 104,         // deg a card turns forward once flipped past
  behind: 7,         // cards behind the front one that are drawn
  ahead: 2,          // flipped cards still drawn (falling forward)
  shade: 0.085,      // darkening per card behind (the deepest stays readable)
});
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7): the fan's gaps integrate a Gaussian
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}

/** Landscape bin: the x offset (px) of the sleeve d places from the cursor: packed gaps, opening to the fan's gap around the cursor. */
export function rowX(d, size, knobs = BIN) {
  const g0 = knobs.packed * size, g1 = knobs.open * size, sg = knobs.sigma;
  return g0 * d + (g1 - g0) * sg * Math.sqrt(Math.PI / 2) * erf(d / (sg * Math.SQRT2));
}
/** Landscape bin: for each sleeve i, its x offset from the cursor sleeve (px), lift, turn, lean, stacking and whether it is drawn. */
export function binPoses(n, cursor, size, knobs = BIN) {
  const out = [];
  const X = (d) => rowX(d, size, knobs), sg = knobs.sigma;
  for (let i = 0; i < n; i++) {
    const d = i - cursor;
    if (Math.abs(d) > knobs.window) { out.push({ i, visible: false }); continue; }
    const w = Math.exp(-(d * d) / (2 * sg * sg));          // 1 at the cursor, falling off either side
    const sgn = d < 0 ? -1 : d > 0 ? 1 : 0;
    out.push({
      i, visible: true, d, w,
      x: X(d),
      y: -knobs.rise * size * w,
      rotY: -sgn * knobs.turn * (1 - w),
      rotZ: sgn * knobs.lean * Math.min(1, Math.abs(d)) * (w > 0.02 ? Math.sqrt(w) : 0),
      z: 1000 - Math.round(Math.abs(d) * 10),
      shade: Math.min(0.55, (1 - w) * 0.55),
    });
  }
  return out;
}

/** The card file's first band: px the first card behind stands above the front one, from the room (px) above the front card's art shared by
 *  `bands` cards (fractional while the file moves); each band further back is `recede` times the one before (a real bin's sleeves close up as
 *  they stand further away). null room = CARD.tab. */
export function cardBand(size, room = null, knobs = CARD, bands = knobs.bands) {
  if (!(room > 0)) return knobs.tab * size;
  let sum = 0; for (let k = 0; k < bands; k++) sum += knobs.recede ** Math.min(k, bands - 1) * Math.min(1, bands - k);
  return clamp(room / sum, knobs.minBand * size, knobs.maxBand * size);
}
/** How many bands (cards behind the front one) the room holds at no less than minBand each: knobs.bands when it is roomy or unknown. */
export function cardFit(size, room = null, knobs = CARD) {
  if (!(room > 0)) return knobs.bands;
  let fit = knobs.bands;
  const sum = (b) => { let t = 0; for (let k = 0; k < b; k++) t += knobs.recede ** Math.min(k, b - 1) * Math.min(1, b - k); return t; };
  while (fit > 1 && room / sum(fit) < knobs.minBand * size - 1e-9) fit--;
  return fit;
}
/** How far above the front card's top edge card d's top edge stands (px), for first band `band`: the receding bands summed, fractional d too. */
export function cardRise(d, band, knobs = CARD) {
  const q = knobs.recede, k = Math.floor(d), f = d - k;
  let y = 0; for (let j = 0; j < k; j++) y += band * q ** j;
  return y + f * band * q ** k;
}
/** How tall a card of scale s and height h shows when leaned back `tilt` deg in perspective P (it is hinged at its foot). */
const leanFactor = (s, h, tilt, P) => { const a = tilt * Math.PI / 180; return Math.cos(a) * P / (P + s * h * Math.sin(a)); };
/**
 * Portrait card file: cards behind the cursor stand stacked into depth, each one band higher, so the top `band` px of each one's art shows
 * above the card in front (record sleeves in a bin seen from above); cards before it have flipped forward. `size` is the card's art height;
 * `room` the px above the front card's art the stack may fill (cardBand). y is the translateY that puts card d's top edge d bands above the
 * front card's, whatever its scale and lean (the card scales and leans about its foot).
 */
export function cardPoses(n, cursor, size, knobs = CARD, room = null) {
  // near the end of the library fewer sleeves stand behind: they share the room among themselves (each band wider, up to maxBand), so the file
  // still fills the space above the front card (shared by at least two, so the last sleeve never stands alone halfway up the screen)
  // a short screen holds fewer bands: never so many that the narrowest band would have to stand above the file's top (R7-03, 360 x 640)
  const fit = cardFit(size, room, knobs), behind = Math.min(knobs.behind, fit + 1);
  const out = [], band = cardBand(size, room, knobs, clamp(n - 1 - cursor, Math.min(2, fit), fit));
  for (let i = 0; i < n; i++) {
    const d = i - cursor;
    if (d < -knobs.ahead || d > behind) { out.push({ i, visible: false }); continue; }
    if (d < 0) {                                             // flipped past: falling forward about its bottom edge, fading
      const f = Math.min(1, -d);
      out.push({ i, visible: true, d, y: 0, zt: 0, scale: 1, rotX: -knobs.flip * f, opacity: clamp(1 + d * 1.25, 0, 1), z: 2000 + Math.round(d * 10), shade: 0, band });   // gone by the time it lies flat (it never covers the caption)
      continue;
    }
    const scale = 1 - knobs.shrink * d, rotX = knobs.tilt * Math.min(1, d);
    const shown = scale * size * leanFactor(scale, size, rotX, knobs.persp);   // the art's height on screen, leaned back
    out.push({
      i, visible: true, d, band,
      y: shown - size - cardRise(d, band, knobs),
      zt: -knobs.depth * d,
      scale, rotX,
      opacity: d > behind - 1 ? clamp(behind - d, 0, 1) : 1,
      z: 1000 - Math.round(d * 10),
      shade: Math.min(0.55, d * knobs.shade),
    });
  }
  return out;
}

/**
 * Landscape: where the row stands in a bin `width` px wide -> { packed, anchor, pad }. The packed gap opens up (to at most a third of a
 * sleeve) when there are few records, so the row uses the bin's width; a row that fits stands centred; a longer one slides under the finger,
 * with the first sleeve standing whole at the left edge when the cursor is on it and the last whole at the right (margin `m` px each side).
 * `anchor` is the x of the cursor sleeve's centre; `pad` is the finger mapping's inset (cursorFromX), the anchor's travel when it slides.
 */
export function binLayout(n, cursor, size, width, m = 12, knobs = BIN) {
  const N = Math.max(0, n - 1), avail = Math.max(1, width - 2 * m), g1 = knobs.open * size;
  const fan = (g1 - knobs.packed * size) * knobs.sigma * Math.sqrt(Math.PI / 2) * 2;   // what the open fan adds to the row, both sides
  let packed = knobs.packed;
  if (N > 2) packed = clamp((avail - size - fan) / (N - 2) / size, knobs.packed, 1 / 3);  // the fan's two big gaps stand in for two packed ones
  const k = packed === knobs.packed ? knobs : { ...knobs, packed };
  const lo = rowX(-cursor, size, k) - size / 2, hi = rowX(N - cursor, size, k) + size / 2;   // the whole row, drawn or not
  const aMin = m - lo, aMax = width - m - hi, pad = m + size / 2;   // aMin: the row's left edge on the margin; aMax: its right edge on it
  let anchor;
  if (aMax >= aMin) anchor = (aMin + aMax) / 2;
  else anchor = clamp(N ? pad + (cursor / N) * Math.max(0, width - 2 * pad) : width / 2, aMax, aMin);
  return { packed, anchor, pad, knobs: k };
}

/** Landscape: which sleeve a finger at x (0..width) points to: the whole row maps across the width, so one sweep reaches every record. */
export const cursorFromX = (x, width, n, pad = 0) => (n <= 1 ? 0 : clamp(((x - pad) / Math.max(1, width - 2 * pad)) * (n - 1), 0, n - 1));
/** The card-file tab's letter: the sort key's first letter or digit (A..Z, 0..9), '#' otherwise. It files the way the library sorts
 *  (library.js: localeCompare, so "The Night Shift" stands under T and "Ébène" beside the E's): no article is skipped, accents fold away. */
export function tabLetter(title) {
  const m = /[\p{L}\p{N}]/u.exec(String(title || '').normalize('NFD').replace(/\p{M}+/gu, ''));
  return m ? m[0].toUpperCase() : '#';
}

/**
 * The card file's thumb index (R8-08): for each item, its tab's letter and side, or null. The letter follows the active sort (item.indexBy, else
 * the title); only the first card of each letter carries a tab, and the tabs take turns right and left (so each has room before the next on its
 * side). A sort that is not alphabetical (indexBy null on every item) gives no tabs at all.
 */
export function indexTabs(items) {
  const out = []; let prev = null, k = 0;
  for (const it of items) {
    const key = it && 'indexBy' in it ? it.indexBy : it && it.title;
    if (key == null) { out.push(null); prev = null; continue; }
    const letter = tabLetter(key);
    if (letter === prev) { out.push(null); continue; }
    out.push({ letter, side: k++ % 2 ? 'l' : 'r' }); prev = letter;
  }
  return out;
}

export function mountRecordBin(host, opts) {
  const { items = [], art, onPick } = opts;
  const doc = host.ownerDocument;
  const win = doc.defaultView || globalThis;
  const landscape = opts.landscape != null ? !!opts.landscape : (win.innerWidth > win.innerHeight);
  let reduced = false;
  try { reduced = !!(opts.matchMedia || win.matchMedia)('(prefers-reduced-motion: reduce)').matches; } catch { /* */ }
  const n = items.length;
  const tabs = indexTabs(items);
  const el = (tag, cls, parent) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };

  // The whole bin takes the finger, but only the sleeves' band is the list (role, focus, keys): the caption under the bin is text, so a note
  // (src/ui/toast.js places notes clear of every control) can stand there instead of in the header (R5-15).
  const root = el('div', 'rbin ' + (landscape ? 'rbin-bin' : 'rbin-file'));
  const stage = el('div', 'rbin-stage', root);
  stage.setAttribute('role', 'listbox'); stage.tabIndex = 0;
  stage.setAttribute('aria-label', landscape ? 'Record bin: move a finger along to flip through, tap to play' : 'Card file: swipe up or down to flip through, tap to play');
  const crate = landscape ? el('div', 'rbin-crate', root) : null;          // the bin's front lip (the sleeves stand inside it)
  if (crate) crate.setAttribute('aria-hidden', 'true');
  const cap = el('div', 'rbin-cap', root); cap.setAttribute('aria-hidden', 'true');
  const capT = el('div', 'rbin-cap-t', cap), capS = el('div', 'rbin-cap-s', cap);
  host.appendChild(root);

  const nodes = new Array(n).fill(null);
  let cursor = clamp(opts.startIndex | 0, 0, Math.max(0, n - 1)), target = cursor, raf = 0, size = 200, H = 400, W = 360;

  function node(i) {
    if (nodes[i]) return nodes[i];
    const it = items[i];
    const b = el('button', 'rbin-sl', stage); b.type = 'button';
    b.setAttribute('role', 'option'); b.setAttribute('aria-label', [it.title, it.sub].filter(Boolean).join(', '));
    b.id = 'rbin-' + i + '-' + Math.random().toString(36).slice(2, 7);
    const a = el('span', 'rbin-art', b); const pic = art && art(it, 'tile'); if (pic) a.appendChild(pic);
    el('i', 'rbin-shade', b).setAttribute('aria-hidden', 'true');
    if (!landscape) {
      // the card's index tab (the sort key's letter, on the first card of that letter: indexTabs), standing out from its side at the top like a
      // thumb-index divider: never above the card, where it sat on the name printed across the top of the sleeve behind it (R7-03). The tabs
      // take turns, right and left, so each has at least two bands of height before the next tab on its side.
      const tb = tabs[i];
      // data-tab says why a card has no tab (for checks): 'same-letter' (the card in front of it carries its letter) or 'none' (not an index sort)
      b.dataset.letter = tb ? tb.letter : (it && 'indexBy' in it && it.indexBy == null ? '' : tabLetter(it && 'indexBy' in it ? it.indexBy : it.title));
      b.dataset.tab = tb ? 'own' : b.dataset.letter ? 'same-letter' : 'none';
      if (tb) { const t = el('span', 'rbin-tab rbin-tab-' + tb.side, b); t.setAttribute('aria-hidden', 'true'); t.textContent = tb.letter; } }
    if (it.mark) b.dataset.mark = it.mark;
    b.__i = i;
    nodes[i] = b; return b;
  }
  // the card file's front card stands FILE_FOOT px above the file's foot (the caption and the search key below it); the bin keeps BIN_CAP px
  // under its crate for the caption (two lines of title and the artist), clear of the round search key at the bottom right (shelf.css)
  const FILE_FOOT = 168, TOP_GAP = 12, BIN_CAP = 76;
  let room = null;
  function measure() {
    // layout sizes, not the box on screen: the shelf zooms in with a transform as the ladder changes rung, and a measure taken mid-zoom
    // (getBoundingClientRect) stacked the file taller than its room, its deepest card under the view switch (R7-03)
    W = root.offsetWidth || 360; H = root.offsetHeight || 400;
    if (landscape) {
      // the crate: the sleeves (and the one rising out of it) over its lip, all above the caption: a sleeve's top rises 0.64 of its size
      // above the row's middle, the lip's foot stands 0.6 below it (shelf.css .rbin-crate)
      const zone = Math.max(120, H - BIN_CAP);
      size = Math.round(Math.max(60, Math.min((zone - 8) / 1.26, W * 0.3)));
      const mid = 4 + 0.64 * size + Math.max(0, zone - 8 - 1.24 * size) / 2;
      root.style.setProperty('--rb-mid', mid.toFixed(1) + 'px');
      root.style.setProperty('--rb-cap', (mid + 0.6 * size + 6).toFixed(1) + 'px');
      room = null;
    } else {
      size = Math.round(Math.min(W * 0.74, H * 0.52));
      // the room above the front card's art that the cards behind fill: up to the file's top, less a margin (the tabs stand at the sides)
      room = Math.max(0, H - FILE_FOOT - size - TOP_GAP);
      root.style.setProperty('--rb-foot', FILE_FOOT + 'px');
    }
    root.style.setProperty('--rb-size', size + 'px');
  }
  // landscape: the row stands across the bin's width (binLayout): centred when it fits, else sliding so the cursor's sleeve sits under the
  // finger and the first and last sleeves stand whole at the ends
  function paint() {
    const BL = landscape ? binLayout(n, cursor, size, W) : null;
    const poses = landscape ? binPoses(n, cursor, size, BL.knobs) : cardPoses(n, cursor, size, CARD, room);
    const cur = Math.round(cursor);
    for (const p of poses) {
      if (!p.visible) { if (nodes[p.i]) nodes[p.i].style.display = 'none'; continue; }
      const b = node(p.i); b.style.display = '';
      b.style.transform = landscape
        ? `translateX(${(BL.anchor + p.x - size / 2).toFixed(1)}px) translateY(${p.y.toFixed(1)}px) perspective(900px) rotateY(${p.rotY.toFixed(1)}deg) rotateZ(${p.rotZ.toFixed(1)}deg)`
        : `translateY(${p.y.toFixed(1)}px) perspective(${CARD.persp}px) rotateX(${p.rotX.toFixed(1)}deg) scale(${p.scale.toFixed(3)})`;   // scaled and leaned about its foot: each card behind shows a band of its art above the one in front
      b.style.zIndex = String(p.z);
      b.style.opacity = p.opacity == null || p.opacity >= 1 ? '' : String(Math.round(p.opacity * 100) / 100);
      b.style.visibility = p.opacity === 0 ? 'hidden' : '';
      b.firstChild.nextSibling.style.opacity = p.shade.toFixed(2);
      if (!landscape && tabs[p.i]) {
        // the tab is as tall as the room before the next tab on its side (the nearest tabbed card in front on the same side: at least two
        // places in front), in the card's own px
        let j = p.i - 1; while (j >= 0 && !(tabs[j] && tabs[j].side === tabs[p.i].side)) j--;
        const ahead = j < 0 ? 2 : p.i - j, dj = Math.max(0, p.d - ahead);
        const gap = p.d >= ahead ? cardRise(p.d, p.band) - cardRise(dj, p.band) : p.band * ahead;
        b.lastChild.style.height = Math.round(clamp(gap / p.scale - 4, 14, 30)) + 'px';
      }
      const on = p.i === cur;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = -1;
      if (on) stage.setAttribute('aria-activedescendant', b.id);
      // a flipped card or a far sleeve is not a tap target (only what can be seen can be pressed)
      b.style.pointerEvents = landscape || p.d >= 0 ? '' : 'none';
    }
    const it = items[cur];
    capT.textContent = it ? it.title : ''; capS.textContent = it && it.sub ? it.sub : '';
  }
  function tick() {
    raf = 0;
    const k = reduced ? 1 : 0.32;
    cursor += (target - cursor) * k;
    if (Math.abs(target - cursor) < 0.002) cursor = target;
    paint();
    if (cursor !== target) raf = win.requestAnimationFrame(tick);
  }
  function go(t) { target = clamp(t, 0, Math.max(0, n - 1)); if (!raf) raf = win.requestAnimationFrame(tick); }

  // ── gestures: landscape follows the finger along the row; portrait flips a card per swipe step; a tap takes the record out ──
  let drag = null;
  function pick(i) {
    const b = nodes[i]; if (!b || !items[i]) return;
    b.classList.add('rbin-out');                              // it rises out of the bin / lifts off the file, then goes to the player
    const done = () => onPick && onPick(items[i], i);
    if (reduced) done(); else win.setTimeout(done, 220);
  }
  root.addEventListener('pointerdown', (e) => {
    if (drag || (e.pointerType === 'mouse' && e.button > 0)) { drag = null; return; }
    const r = root.getBoundingClientRect();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, c0: target, moved: false, left: r.left, top: r.top, multi: false };
    try { root.setPointerCapture(e.pointerId); } catch { /* */ }
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 8) drag.moved = true;
    if (!drag.moved) return;
    if (landscape) go(cursorFromX(e.clientX - drag.left, W, n, binLayout(n, target, size, W).pad));
    else go(Math.round(drag.c0 - dy / (size * 0.32)));
  });
  const end = (e, cancel) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (cancel) return;
    if (!d.moved) {
      // the sleeve under the finger: elementFromPoint finds the top-most one there
      let t = doc.elementFromPoint ? doc.elementFromPoint(e.clientX, e.clientY) : e.target;
      while (t && t !== root && t.__i == null) t = t.parentNode;
      if (t && t.__i != null) { if (t.__i === Math.round(target)) pick(t.__i); else go(t.__i); }
      return;
    }
    go(Math.round(target));
  };
  root.addEventListener('pointerup', (e) => end(e, false));
  root.addEventListener('pointercancel', (e) => end(e, true));
  stage.addEventListener('keydown', (e) => {
    const k = e.key, step = (landscape ? (k === 'ArrowRight' ? 1 : k === 'ArrowLeft' ? -1 : 0) : (k === 'ArrowDown' ? 1 : k === 'ArrowUp' ? -1 : 0))
      || (k === 'PageDown' ? 5 : k === 'PageUp' ? -5 : 0);
    if (step) { e.preventDefault(); go(Math.round(target) + step); return; }
    if (k === 'Home') { e.preventDefault(); go(0); return; }
    if (k === 'End') { e.preventDefault(); go(n - 1); return; }
    if (k === 'Enter' || k === ' ') { e.preventDefault(); pick(Math.round(target)); }
  });

  let ro = null;
  measure(); paint();
  if (win.ResizeObserver) { ro = new win.ResizeObserver(() => { measure(); paint(); }); ro.observe(root); }
  return {
    get cursor() { return Math.round(target); },
    mode: landscape ? 'bin' : 'file',
    go, pick: (i) => pick(i == null ? Math.round(target) : i), el: root,
    destroy() { if (raf) win.cancelAnimationFrame(raf); if (ro) ro.disconnect(); root.remove(); },
  };
}
