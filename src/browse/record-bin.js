// record-bin.js — vinyl browse as a real record shop does it (owner's spec): in LANDSCAPE a record bin, the sleeves standing packed tight in a
// row in their crate and fanning open around the cursor (the finger's position, or the chosen sleeve), so the sleeve under the finger and its
// neighbours lean apart to show their covers; in PORTRAIT a card file, the sleeves stacked one behind another and flipping forward into depth.
// A tap takes the record out (it rises from the bin / the card lifts) and puts it on the player.
//
// It is the rung next to the coverflow on the albums' pinch ladder (src/browse/shelf.js): carousel -> bin / card file -> grid -> small grid -> list.
//
//   const bin = mountRecordBin(body, { items, art, onPick, landscape, startIndex, matchMedia })   bin.destroy()   bin.cursor   bin.mode
//   items = [{ key, title, sub?, mark? }]   art(item, 'tile') -> Node   onPick(item, index)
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
  tab: 0.13,         // portrait: each card behind stands this much of the card height above the one in front (its tab shows)
  depth: 34,         // px into depth per card
  shrink: 0.03,      // scale lost per card behind
  tilt: 7,           // deg each standing card leans back
  flip: 104,         // deg a card turns forward once flipped past
  behind: 7,         // cards behind the front one that are drawn
  ahead: 2,          // flipped cards still drawn (falling forward)
});

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7): the fan's gaps integrate a Gaussian
function erf(x) {
  const s = x < 0 ? -1 : 1; x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}

/** Landscape bin: for each sleeve i, its x offset from the cursor sleeve (px), lift, turn, lean, stacking and whether it is drawn. */
export function binPoses(n, cursor, size, knobs = BIN) {
  const out = [];
  const g0 = knobs.packed * size, g1 = knobs.open * size, sg = knobs.sigma;
  const X = (d) => g0 * d + (g1 - g0) * sg * Math.sqrt(Math.PI / 2) * erf(d / (sg * Math.SQRT2));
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

/** Portrait card file: cards behind the cursor stand stacked into depth (their tabs show above), cards before it have flipped forward. */
export function cardPoses(n, cursor, height, knobs = CARD) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = i - cursor;
    if (d < -knobs.ahead || d > knobs.behind) { out.push({ i, visible: false }); continue; }
    if (d < 0) {                                             // flipped past: falling forward about its bottom edge, fading
      const f = Math.min(1, -d);
      out.push({ i, visible: true, d, y: 0, zt: 0, scale: 1, rotX: -knobs.flip * f, opacity: clamp(1 + d * 1.25, 0, 1), z: 2000 + Math.round(d * 10), shade: 0 });   // gone by the time it lies flat (it never covers the caption)
      continue;
    }
    out.push({
      i, visible: true, d,
      y: -knobs.tab * height * d,
      zt: -knobs.depth * d,
      scale: 1 - knobs.shrink * d,
      rotX: knobs.tilt * Math.min(1, d),
      opacity: d > knobs.behind - 1 ? clamp(knobs.behind - d, 0, 1) : 1,
      z: 1000 - Math.round(d * 10),
      shade: Math.min(0.6, d * 0.11),
    });
  }
  return out;
}

/** Landscape: which sleeve a finger at x (0..width) points to: the whole row maps across the width, so one sweep reaches every record. */
export const cursorFromX = (x, width, n, pad = 0) => (n <= 1 ? 0 : clamp(((x - pad) / Math.max(1, width - 2 * pad)) * (n - 1), 0, n - 1));
/** The card-file tab's letter: the title's first letter or digit (A..Z, 0..9), '#' otherwise. */
export function tabLetter(title) {
  const m = /[\p{L}\p{N}]/u.exec(String(title || '').replace(/^(the|a|an)\s+/i, ''));
  return m ? m[0].toUpperCase() : '#';
}

export function mountRecordBin(host, opts) {
  const { items = [], art, onPick } = opts;
  const doc = host.ownerDocument;
  const win = doc.defaultView || globalThis;
  const landscape = opts.landscape != null ? !!opts.landscape : (win.innerWidth > win.innerHeight);
  let reduced = false;
  try { reduced = !!(opts.matchMedia || win.matchMedia)('(prefers-reduced-motion: reduce)').matches; } catch { /* */ }
  const n = items.length;
  const el = (tag, cls, parent) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (parent) parent.appendChild(e); return e; };

  const root = el('div', 'rbin ' + (landscape ? 'rbin-bin' : 'rbin-file'));
  root.setAttribute('role', 'listbox'); root.tabIndex = 0;
  root.setAttribute('aria-label', landscape ? 'Record bin: move a finger along to flip through, tap to play' : 'Card file: swipe up or down to flip through, tap to play');
  const stage = el('div', 'rbin-stage', root);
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
    if (!landscape) { const t = el('span', 'rbin-tab', b); t.setAttribute('aria-hidden', 'true'); t.textContent = tabLetter(it.title); t.style.left = (6 + (tabLetter(it.title).charCodeAt(0) % 6) * 13) + '%'; }
    if (it.mark) b.dataset.mark = it.mark;
    b.__i = i;
    nodes[i] = b; return b;
  }
  function measure() {
    const r = root.getBoundingClientRect();
    W = r.width || 360; H = r.height || 400;
    size = landscape ? Math.round(Math.min(H * 0.58, W * 0.3)) : Math.round(Math.min(W * 0.74, H * 0.52));
    root.style.setProperty('--rb-size', size + 'px');
  }
  // landscape: the fan opens where the cursor's sleeve sits along the row (under the finger while it moves along the bin)
  const anchorX = () => { const pad = size * 0.3; return n <= 1 ? W / 2 : pad + (cursor / (n - 1)) * Math.max(1, W - 2 * pad); };
  function paint() {
    const poses = landscape ? binPoses(n, cursor, size) : cardPoses(n, cursor, size);
    const cur = Math.round(cursor);
    for (const p of poses) {
      if (!p.visible) { if (nodes[p.i]) nodes[p.i].style.display = 'none'; continue; }
      const b = node(p.i); b.style.display = '';
      b.style.transform = landscape
        ? `translateX(${(anchorX() + p.x - size / 2).toFixed(1)}px) translateY(${p.y.toFixed(1)}px) perspective(900px) rotateY(${p.rotY.toFixed(1)}deg) rotateZ(${p.rotZ.toFixed(1)}deg)`
        : `translateY(${p.y.toFixed(1)}px) perspective(1000px) rotateX(${p.rotX.toFixed(1)}deg) scale(${p.scale.toFixed(3)})`;   // scaled about its foot: each card behind shows its tab above the one in front
      b.style.zIndex = String(p.z);
      b.style.opacity = p.opacity == null || p.opacity >= 1 ? '' : String(Math.round(p.opacity * 100) / 100);
      b.style.visibility = p.opacity === 0 ? 'hidden' : '';
      b.firstChild.nextSibling.style.opacity = p.shade.toFixed(2);
      const on = p.i === cur;
      b.setAttribute('aria-selected', String(on)); b.tabIndex = -1;
      if (on) root.setAttribute('aria-activedescendant', b.id);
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
    if (landscape) go(cursorFromX(e.clientX - drag.left, W, n, size * 0.3));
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
  root.addEventListener('keydown', (e) => {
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
