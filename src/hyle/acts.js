// ─────────────────────────────────────────────────────────────────────────────
// acts.js — Hyle's action keys, drawn (R3-05). Ported from the Hyle repo's src/hyle/acts.ts (24 Dec 2026), plain JS, no import from it.
//
//   The square is the thing. The round part is what happens to it.
//
//   send    its right end is round               it goes out that way        (CSS only: a border radius, hyle.css)
//   back    its left end is round                it comes back that way      (CSS only)
//   copy    a second square, rounded where it leaves
//   join    a round end sits in a round hollow   two become one
//   reduce  its right end runs down small        much becomes little
//   find    a disc and a bar                     a lens and its handle
//   share   one round outlet for each way out    the outlets become the choices (data-hy-ways: how many; 3 when unset)
//   keep    a disc inside the square             it is held
//   remove  a disc bitten out of the square      it is let go
//
// Every key with data-hy-act="copy|join|reduce|find|share|keep|remove" gets one <svg aria-hidden> as its first child, sized to the key, with its
// parts as paths (class body / twin / part / glass / held / hole / loose; hyle.css colours them from the key's --act-fill / --act-mark). The
// svg ignores the pointer, so the key's own box stays the target and the tour's audits read the key, not the drawing.
//
// Two places differ from the Hyle sheet on purpose, both so a key can never be read as something else in Runout (review R3-05):
//   keep   the held disc is a record: a centre hole and a seat ring around it, so it never reads as Hyle's disc toggle (a plain disc at the
//          right end of a row is exactly what the toggle looks like when it is off)
//   find   the glass is lighter than the key (hyle.css .glass), with a glint, so in the dark theme the lens never reads as a hole
// and join's seam is a hairline (Hyle's gap is .075 of the height), so the part reads as the socket of one key, not a second blank key.
// Round 7 (review: "a cut-off curve inside a square", "jigsaw pieces cut apart"), so each act reads as one fused, intentional object:
//   join    the socket is the key's own colour a step toward its ink (hyle.css .part), so the round end plainly sits IN it: a plug in its
//           socket, not a curve drawn inside one square
//   reduce  the full height runs down a long, smooth shoulder into the small round end (a spout), never Hyle's short quarter-circle
//           neck, which beside a round-ended key read as a jigsaw tab
//   share   the outlets reach the key's own right edge (x = w - q, not w - h/6, so two outlets stay inside the box); an open key
//           (aria-expanded="true") draws its outlets opened wide, so the state reads by shape, not by colour alone
//
// `act()` is geometry only (no DOM), so it is unit tested under plain Node; `mountActs()` is the only part that touches a document.
// ─────────────────────────────────────────────────────────────────────────────

export const DRAWN = ['copy', 'join', 'reduce', 'find', 'share', 'keep', 'remove'];
export const ACTS = ['send', 'back', ...DRAWN];

const n2 = (v) => Math.round(v * 100) / 100 + 0;
/** Hard, but not sharp enough to shimmer on a screen (Hyle's `hard`). */
const hard = (unit) => Math.max(2, unit * 0.05);
const disc = (x, y, r) => `M${n2(x - r)} ${n2(y)}A${n2(r)} ${n2(r)} 0 1 1 ${n2(x + r)} ${n2(y)}A${n2(r)} ${n2(r)} 0 1 1 ${n2(x - r)} ${n2(y)}Z`;
const ring = (x, y, r) => disc(x, y, r);
/** A hard square w x h at (ox, oy). */
const frame = (w, h, ox = 0, oy = 0) => {
  const c = hard(h);
  return `M${n2(ox + c)} ${n2(oy)}L${n2(ox + w - c)} ${n2(oy)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(ox + w)} ${n2(oy + c)}L${n2(ox + w)} ${n2(oy + h - c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(ox + w - c)} ${n2(oy + h)}`
    + `L${n2(ox + c)} ${n2(oy + h)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(ox)} ${n2(oy + h - c)}L${n2(ox)} ${n2(oy + c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(ox + c)} ${n2(oy)}Z`;
};

/**
 * The parts of one act at w x h. `u` runs 0..1 through a press; 0 and 1 are both at rest, and nothing moves further than a fifth of the height.
 * Returns [{ kind, d, opacity }], drawn in order (later on top).
 */
export function act(verb, w, h, u = 0, held = 3) {
  const s = u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0, r = h / 2, c = hard(h), out = [];
  const add = (kind, d, opacity = 1) => out.push({ kind, d, opacity });
  /** Two hard corners on the left, then whatever the right side is. Starts at the top right, ends at the foot. */
  const left = (x, right) => `M${n2(c)} 0L${n2(x)} 0${right}L${n2(c)} ${n2(h)}A${n2(c)} ${n2(c)} 0 0 1 0 ${n2(h - c)}L0 ${n2(c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(c)} 0Z`;
  switch (verb) {
    case 'send': { const x = w - r + s * h * 0.12; add('body', left(x, `A${n2(r)} ${n2(r)} 0 0 1 ${n2(x)} ${n2(h)}`)); break; }
    case 'back': { const x = r - s * h * 0.12; add('body', `M${n2(x)} 0L${n2(w - c)} 0A${n2(c)} ${n2(c)} 0 0 1 ${n2(w)} ${n2(c)}L${n2(w)} ${n2(h - c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(w - c)} ${n2(h)}L${n2(x)} ${n2(h)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(x)} 0Z`); break; }
    case 'copy': {
      // the second square steps out down and right from behind, its leaving corner round
      const o = h * (0.11 + 0.12 * s), R = h * 0.42;
      add('twin', `M${n2(o + c)} ${n2(o)}L${n2(o + w - c)} ${n2(o)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(o + w)} ${n2(o + c)}L${n2(o + w)} ${n2(o + h - R)}A${n2(R)} ${n2(R)} 0 0 1 ${n2(o + w - R)} ${n2(o + h)}L${n2(o + c)} ${n2(o + h)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(o)} ${n2(o + h - c)}L${n2(o)} ${n2(o + c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(o + c)} ${n2(o)}Z`);
      add('body', frame(w, h));
      break;
    }
    case 'join': {
      // The hollow is cut to the round end that goes into it, less the seam that closes under a press.
      const g = Math.max(1.5, h * 0.035) * (1 - s), x = w - h * 0.86;
      add('part', `M${n2(x + g)} 0L${n2(w - c)} 0A${n2(c)} ${n2(c)} 0 0 1 ${n2(w)} ${n2(c)}L${n2(w)} ${n2(h - c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(w - c)} ${n2(h)}L${n2(x + g)} ${n2(h)}A${n2(r)} ${n2(r)} 0 0 0 ${n2(x + g)} 0Z`);
      add('body', left(x, `A${n2(r)} ${n2(r)} 0 0 1 ${n2(x)} ${n2(h)}`));
      break;
    }
    case 'reduce': {
      // The full height runs down a long, smooth shoulder (level where it leaves the square, level where it meets the end) into a small
      // round end, which gets smaller still under a press. One spout, never a neck and a knob.
      const R = h * (0.17 - 0.06 * s), L = Math.min(h * 0.8, w * 0.4), x = w - h * 0.17 - L, m = x + L * 0.5, e = w - h * 0.17;
      add('body', left(x, `C${n2(m)} 0 ${n2(m)} ${n2(r - R)} ${n2(e)} ${n2(r - R)}A${n2(R)} ${n2(R)} 0 0 1 ${n2(e)} ${n2(r + R)}C${n2(m)} ${n2(r + R)} ${n2(m)} ${n2(h)} ${n2(x)} ${n2(h)}`));
      break;
    }
    case 'share': {
      // one round outlet for each way out, set side by side down the key's right end; they open wider under a press (and while open)
      const n = Math.max(2, Math.min(5, Math.round(held))), q = h / n / 2, x = w - q;
      add('body', left(x, Array.from({ length: n }, (_, i) => `A${n2(q * (1 + 0.5 * s))} ${n2(q)} 0 0 1 ${n2(x)} ${n2((i + 1) * 2 * q)}`).join('')));
      break;
    }
    case 'find': {
      // the lens is the key's full height at the left, the bar its handle
      const t = h * 0.17, x = r + Math.sqrt(r * r - (r - t) * (r - t)), g = r * (0.62 + 0.14 * s);
      add('body', `M${n2(x)} ${n2(t)}L${n2(w - c)} ${n2(t)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(w)} ${n2(t + c)}L${n2(w)} ${n2(h - t - c)}A${n2(c)} ${n2(c)} 0 0 1 ${n2(w - c)} ${n2(h - t)}L${n2(x)} ${n2(h - t)}A${n2(r)} ${n2(r)} 0 1 1 ${n2(x)} ${n2(t)}Z`);
      add('glass', disc(r, r, g));
      // the glint: a short arc on the glass's upper left, as light catches a lens
      const a = g * 0.66, p = (deg) => { const t = (deg * Math.PI) / 180; return `${n2(r + a * Math.cos(t))} ${n2(r + a * Math.sin(t))}`; };
      add('glint', `M${p(192)}A${n2(a)} ${n2(a)} 0 0 1 ${p(258)}`);
      break;
    }
    case 'keep': {
      // a record held inside the square: the disc in its seat, with its centre hole
      const cx = w - h * 0.42 + s * h * 0.06, R = h * 0.22;
      add('body', frame(w, h));
      add('seat', ring(cx, h / 2, R + h * 0.055));
      add('held', disc(cx, h / 2, R));
      add('hole', disc(cx, h / 2, h * 0.055));
      break;
    }
    case 'remove': {
      const R = h * 0.29, x = w - R - h * 0.05, b = R + h * 0.06, m = r - b;
      add('body', left(x, `L${n2(x)} ${n2(m)}A${n2(b)} ${n2(b)} 0 0 0 ${n2(x)} ${n2(h - m)}L${n2(x)} ${n2(h)}`));
      add('loose', disc(x + h * (0.05 + 0.18 * s), h / 2, R), 1 - 0.35 * s);
      break;
    }
    default: add('body', frame(w, h));
  }
  return out;
}

/** The markup of one act's drawing at w x h (the svg's inner paths). */
export function actMarkup(verb, w, h, u = 0, held = 3) {
  return act(verb, w, h, u, held).map((p) => `<path class="${p.kind}" d="${p.d}"${p.opacity < 1 ? ` opacity="${p.opacity.toFixed(3)}"` : ''}/>`).join('');
}

const NS = 'http://www.w3.org/2000/svg';
const SEL = DRAWN.map((v) => `[data-hy-act="${v}"]`).join(',');

/** Draw (or redraw) one key. Safe to call often: it only touches the DOM when the size, act or press changed. */
export function drawAct(el, u = 0) {
  const verb = el.getAttribute('data-hy-act');
  let svg = el.firstElementChild && el.firstElementChild.classList && el.firstElementChild.classList.contains('hy-actsvg') ? el.firstElementChild : null;
  if (!DRAWN.includes(verb)) { if (svg) svg.remove(); el.removeAttribute('data-hy-drawn'); return; }
  const w = el.offsetWidth, h = el.offsetHeight;
  if (w < 2 || h < 2) return;
  const ways = Number(el.getAttribute('data-hy-ways')) || 3;
  if (verb === 'share' && !(u > 0) && el.getAttribute('aria-expanded') === 'true') u = 0.5;   // open: the outlets stand opened
  if (!svg) {
    svg = el.ownerDocument.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'hy-actsvg'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false');
    el.insertBefore(svg, el.firstChild);
  }
  const key = `${verb} ${w} ${h} ${u.toFixed(3)} ${ways}`;
  if (svg.getAttribute('data-k') !== key) {
    svg.setAttribute('data-k', key);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('width', String(w)); svg.setAttribute('height', String(h));
    svg.innerHTML = actMarkup(verb, w, h, u, ways);
  }
  if (!el.hasAttribute('data-hy-drawn')) el.setAttribute('data-hy-drawn', '');
}

/** The press: u runs 0 → 1 over 300 ms (none when the phone asks for less motion). */
function press(el) {
  const win = el.ownerDocument.defaultView;
  if (!win || !win.requestAnimationFrame || (win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const t0 = win.performance.now();
  const step = (t) => { const u = Math.min(1, (t - t0) / 300); drawAct(el, u >= 1 ? 0 : u); if (u < 1) win.requestAnimationFrame(step); };
  win.requestAnimationFrame(step);
}

/**
 * Draw every act key in `doc`, now and as keys come, change size, change act or lose their drawing (a key whose words are set by
 * textContent loses its first child). Returns a stop function. Does nothing without a DOM.
 */
export function mountActs(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !doc.documentElement) return () => {};
  const win = doc.defaultView || {};
  const seen = new WeakSet();
  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver((list) => { for (const e of list) drawAct(e.target); }) : null;
  const take = (el) => {
    drawAct(el);
    if (seen.has(el)) return;
    seen.add(el);
    if (ro) ro.observe(el);
    el.addEventListener('click', () => press(el));
  };
  const scan = (root) => {
    if (root.nodeType !== 1) return;
    if (root.matches && root.matches(SEL)) take(root);
    if (root.querySelectorAll) root.querySelectorAll(SEL).forEach(take);
  };
  scan(doc.documentElement);
  let mo = null;
  if (typeof win.MutationObserver === 'function') {
    mo = new win.MutationObserver((recs) => {
      for (const m of recs) {
        if (m.type === 'attributes') { const t = m.target; if (DRAWN.includes(t.getAttribute('data-hy-act'))) take(t); else if (m.attributeName === 'data-hy-act') drawAct(t); continue; }
        const t = m.target;
        if (t.nodeType === 1 && t.matches && t.matches(SEL)) drawAct(t);   // its words were replaced and took the drawing with them
        m.addedNodes.forEach(scan);
      }
    });
    mo.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-hy-act', 'aria-expanded'] });
  }
  // fonts and late layout: draw once more when the page has settled
  if (win.requestAnimationFrame) win.requestAnimationFrame(() => doc.querySelectorAll(SEL).forEach((el) => drawAct(el)));
  return () => { if (mo) mo.disconnect(); if (ro) ro.disconnect(); };
}
