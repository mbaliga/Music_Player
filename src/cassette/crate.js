// crate.js — the Mixtapes page's own view: the tapes in their jackets as a crate dig (src/cassette/crate-layout.js holds the maths).
// The focused case is popped out; swipe (any direction along the row), the arrow keys or the mouse wheel flip through; a tap on the
// popped case plays it, a tap on another brings it up; touch and hold (or the ⋯ key) opens the tape's menu; "Edit look" opens the
// editor on its Style tab. Pinching the fingers together (or Ctrl + wheel down) steps out of the crate onto the shared zoom ladder
// (opts.onZoomOut('grid' | 'grid-small' | 'list')). Only the cases near the focus are in the document, so 50+ tapes stay light.
//
//   const crate = mountCrate(hostEl, items, { focusId, onOpen(it), onMenu(it, anchor), onEditLook(it), onFocus(it), onZoomOut(rungKey) })
//   crate.focus(idOrIndex, { animate })   crate.focusId   crate.layout()   crate.destroy()
//   item = { id, cfg, name, length, meta, label }
import { Cassette } from './index.js';
import { makeJacket } from './jacket.js';
import { crateGeometry, cratePose, visibleWindow, clampFocus, dragSteps, dragFocus, flingTarget } from './crate-layout.js';
import { longPress } from './shelf.js';
import { allowsGesture } from '../devicemode/guard.js';
import { attachPinchLadder, ZoomCursor } from '../vendor/zoom-ladder/index.js';
import { shelfLadder } from '../browse/shelf.js';

const NS = 'http://www.w3.org/2000/svg';
function ico(d, size = 20) {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  p.setAttribute('d', d); s.append(p); return s;
}
const PEN = 'M4 20l4.2-1 10.6-10.6a2.1 2.1 0 0 0-3-3L5.2 16 4 20zM14.5 6.5l3 3';
const DOTS = 'M5 12h.01M12 12h.01M19 12h.01';
const CACHE = 24;   // built jackets kept off-document for a quick swipe back
const MIN_STAGE_H = 180;   // below this the page scrolls instead of squeezing the cases (a landscape phone with the soft keyboard up)

export function mountCrate(host, items, opts = {}) {
  const d = document;
  const mk = (tag, cls, text) => { const e = d.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let list = items.slice();
  const n = () => list.length;
  const idxOf = (id) => list.findIndex((it) => it.id === id);
  let pos = clampFocus(Math.max(0, idxOf(opts.focusId)), n());   // the fractional focus (whole when at rest)
  let g = null;

  // ── stage
  const stage = mk('div', 'tc'); stage.setAttribute('role', 'group'); stage.setAttribute('aria-roledescription', 'crate');
  stage.setAttribute('aria-label', 'Your mixtapes. Arrow keys flip through them.');
  const row = mk('div', 'tc-row');
  const info = mk('div', 'tc-info');
  const nameEl = mk('div', 'tc-name'), metaEl = mk('div', 'tc-meta');
  const keys = mk('div', 'tc-keys');
  const lookBtn = mk('button', 'tc-pill'); lookBtn.type = 'button'; lookBtn.append(ico(PEN, 18), mk('span', null, 'Edit look'));
  const moreKey = mk('button', 'tc-key'); moreKey.type = 'button'; moreKey.setAttribute('aria-haspopup', 'dialog'); moreKey.append(ico(DOTS, 22));
  const tip = mk('button', 'hy-info'); tip.type = 'button'; tip.setAttribute('aria-label', 'How the stack works'); tip.setAttribute('aria-expanded', 'false');
  const note = mk('p', 'hy-note tc-note', 'Swipe along the row to flip through your tapes. Tap the raised tape to play it; touch and hold it for more. Pinch your fingers together to see them all as a grid, then as a list.');
  note.hidden = true; note.id = 'tc-note-' + Math.random().toString(36).slice(2, 8); tip.setAttribute('aria-controls', note.id);
  tip.addEventListener('click', () => { const on = note.hidden; note.hidden = !on; tip.setAttribute('aria-expanded', String(on)); });
  keys.append(lookBtn, moreKey, tip);
  info.append(mk('div', 'tc-text'), keys, note);
  info.firstChild.append(nameEl, metaEl);
  stage.append(row, info);
  host.replaceChildren(stage);

  const current = () => list[clampFocus(pos, n())] || null;
  lookBtn.addEventListener('click', () => { const it = current(); if (it && allowsGesture('shelf-tap')) opts.onEditLook && opts.onEditLook(it); });
  moreKey.addEventListener('click', () => { const it = current(); if (it && allowsGesture('shelf-tap')) opts.onMenu && opts.onMenu(it, moreKey); });

  // ── the cases (built on demand)
  const built = new Map();   // id -> button
  let suppressClick = false;
  function caseFor(it) {
    let b = built.get(it.id);
    if (b) { built.delete(it.id); built.set(it.id, b); return b; }   // LRU touch
    b = mk('button', 'cs-card tc-case'); b.type = 'button';
    b.setAttribute('aria-label', 'Mixtape: ' + (it.name || 'Untitled') + (it.meta ? ', ' + it.meta : ''));
    b.dataset.id = it.id;
    b.append(makeJacket({ cfg: it.cfg, name: it.name, length: it.length }));
    longPress(b, it, { onMenu: (x, anchor) => { cancelDrag(); opts.onMenu && opts.onMenu(x, anchor); } });
    b.addEventListener('click', (e) => {
      if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
      if (!allowsGesture('shelf-tap')) return;
      const i = idxOf(it.id); if (i < 0) return;
      if (i === clampFocus(pos, n())) { opts.onOpen && opts.onOpen(it); return; }
      go(i, true);
    });
    built.set(it.id, b);
    if (built.size > CACHE) for (const [id, x] of built) { if (built.size <= CACHE) break; if (!x.isConnected) built.delete(id); }
    return b;
  }

  // ── layout
  function measure() {
    const body = host.closest('.mt-body') || host.parentElement;
    if (!body || !body.clientHeight || !stage.isConnected) return false;
    const br = body.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const padB = parseFloat(getComputedStyle(body).paddingBottom) || 0;
    // what is left between the crate's top and the end of the page body, less anything that follows the crate (the one-line suggestions):
    // the crate fills the screen and nothing of it ever sits under the mini player (the page's own bottom padding keeps clear of it)
    // rects are read in layout px: while the page slides or scales in, the screen rects are transformed (k = screen px per layout px)
    const k = body.offsetHeight > 0 && br.height > 0 ? br.height / body.offsetHeight : 1;
    let tail = 0;
    const hostTop = host.getBoundingClientRect().top;
    for (let s = host.nextElementSibling; s; s = s.nextElementSibling) {
      const r = s.getBoundingClientRect();
      if (r.top < hostTop + 4 * k) continue;   // beside the crate (a short landscape puts the suggestions in a column), not under it
      const cs = getComputedStyle(s);
      tail += r.height / k + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
    }
    const avail = Math.floor((br.bottom - sr.top) / k - padB - body.scrollTop - tail - 1);
    const h = Math.max(MIN_STAGE_H, avail);
    if (stage.style.height !== h + 'px') stage.style.height = h + 'px';
    g = crateGeometry(stage.clientWidth || br.width, h, n());
    stage.classList.toggle('tc-wide', g.landscape);
    stage.classList.toggle('tc-side', !!g.side);   // the name and keys in a column beside the case (R5-12)
    stage.classList.toggle('tc-stack', !!g.stack);   // the stack lifts each spine strip to its case's top edge (cassette.css)
    return true;
  }
  let lastWhole = -1;
  function paint() {
    if (!g && !measure()) return;
    const [lo, hi] = visibleWindow(pos, n(), 2, g.stack ? g.fit + 2 : 4);   // the portrait stack shows every spine that fits
    const keep = new Set();
    for (let i = lo; i <= hi; i++) {
      const it = list[i], b = caseFor(it), p = cratePose(i - pos, g);
      keep.add(b);
      b.style.width = g.caseW + 'px'; b.style.height = g.caseH + 'px';
      b.style.transform = `translate(${(p.x - g.caseW / 2).toFixed(1)}px,${(p.y - g.caseH / 2).toFixed(1)}px) rotate(${p.rot.toFixed(2)}deg) scale(${p.scale.toFixed(3)})`;
      b.style.opacity = p.opacity.toFixed(3); b.style.zIndex = String(p.z); b.style.setProperty('--dim', p.dim.toFixed(3));
      b.classList.toggle('popped', p.popped);
      b.setAttribute('aria-pressed', String(i === clampFocus(pos, n())));
      b.tabIndex = i === clampFocus(pos, n()) ? 0 : -1;
      b.style.visibility = p.opacity <= 0.01 ? 'hidden' : '';
      if (!b.isConnected) row.append(b);
    }
    for (const b of [...row.children]) if (!keep.has(b)) b.remove();
    info.style.transform = `translate(${g.info.x.toFixed(1)}px,${g.info.y.toFixed(1)}px)`; info.style.width = g.info.w + 'px';
    const whole = clampFocus(pos, n());
    if (whole !== lastWhole) {
      lastWhole = whole;
      const it = list[whole];
      nameEl.textContent = it ? it.name || 'Untitled tape' : '';
      metaEl.textContent = it ? it.meta || '' : '';
      lookBtn.setAttribute('aria-label', 'Edit the look of ' + (it ? it.name || 'this tape' : 'this tape') + ': cassette type, handwriting and ink');
      moreKey.setAttribute('aria-label', 'More for ' + (it ? it.name || 'this tape' : 'this tape') + ': play, songs, edit, export');
      Cassette.refit();
      if (it && opts.onFocus) opts.onFocus(it);
    }
  }
  function layout() { g = null; if (measure()) paint(); }

  function go(i, animate = true) {
    const t = clampFocus(i, n());
    const hadFocus = stage.contains(d.activeElement) && d.activeElement.classList.contains('tc-case');
    stage.classList.toggle('tc-instant', !animate);
    pos = t; paint();
    if (!animate) { void stage.offsetWidth; requestAnimationFrame(() => stage.classList.remove('tc-instant')); }   // the reflow commits the jump untransitioned
    if (hadFocus) { const b = built.get(list[t] && list[t].id); if (b) b.focus({ preventScroll: true }); }
  }

  // ── drag / fling (one finger); a second finger hands over to the pinch
  let drag = null;   // { id, x0, y0, p0, moved, samples: [[t, pos]] }
  function cancelDrag() {
    if (!drag) return;
    const was = drag; drag = null; stage.classList.remove('tc-drag');
    if (was.moved) { pos = clampFocus(pos, n()); paint(); }
  }
  const touches = new Set();
  stage.addEventListener('pointerdown', (e) => {
    touches.add(e.pointerId);
    if (touches.size > 1) { cancelDrag(); return; }
    if (e.button > 0 || !g || !allowsGesture('shelf-tap')) return;
    if (e.target.closest && e.target.closest('.tc-info')) return;   // the keys and the note are not a swipe surface
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, p0: pos, moved: false, samples: [[performance.now(), pos]] };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved) { if (Math.hypot(dx, dy) < 8) return; drag.moved = true; stage.classList.add('tc-drag'); if (!note.hidden) tip.click(); }
    pos = dragFocus(drag.p0, dragSteps(dx, dy, g), n());
    const now = performance.now(); drag.samples.push([now, pos]); while (drag.samples.length > 2 && now - drag.samples[0][0] > 90) drag.samples.shift();
    paint();
  });
  function release(e) {
    touches.delete(e.pointerId);
    if (!drag || e.pointerId !== drag.id) return;
    const was = drag; drag = null; stage.classList.remove('tc-drag');
    if (!was.moved) return;
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 0);
    const s = was.samples, a = s[0], b = s[s.length - 1], dt = (b[0] - a[0]) / 1000;
    const v = dt > 0.008 ? (b[1] - a[1]) / dt : 0;
    go(flingTarget(pos, e.type === 'pointercancel' ? 0 : v, n(), Math.round(was.p0)), true);
  }
  const win = d.defaultView || window;
  win.addEventListener('pointerup', release); win.addEventListener('pointercancel', release);

  // ── keys and the mouse wheel
  stage.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('.tc-info')) return;
    const k = e.key, cur = clampFocus(pos, n());
    const to = k === 'ArrowRight' || k === 'ArrowDown' ? cur + 1 : k === 'ArrowLeft' || k === 'ArrowUp' ? cur - 1 : k === 'Home' ? 0 : k === 'End' ? n() - 1 : null;
    if (to == null) return;
    e.preventDefault(); if (to !== cur) go(to, true);
  });
  let wheelAcc = 0, wheelT = 0;
  stage.addEventListener('wheel', (e) => {
    if (e.ctrlKey || !allowsGesture('shelf-tap')) return;   // Ctrl + wheel is the pinch (the zoom ladder below)
    const dv = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!dv) return;
    e.preventDefault();
    wheelAcc += dv * (e.deltaMode === 1 ? 16 : 1);
    const now = performance.now();
    if (Math.abs(wheelAcc) >= 50 && now - wheelT > 140) { wheelT = now; const dir = Math.sign(wheelAcc); wheelAcc = 0; go(clampFocus(pos, n()) + dir, true); }
  }, { passive: false });

  // ── pinch out (fingers together / Ctrl + wheel down): one rung out of the crate opens the shared shelf on that rung
  const ladder = shelfLadder('Stack');
  const cursor = new ZoomCursor(ladder, { startIndex: 0 });
  let zoomedOut = false;
  const detachPinch = attachPinchLadder(stage, {
    cursor, touchAction: 'none',
    onStep: (moved, { index }) => {
      if (zoomedOut || index <= 0) { cursor.jumpTo(0); return; }
      zoomedOut = true; cursor.jumpTo(0); cancelDrag();
      if (allowsGesture('shelf-tap') && opts.onZoomOut) opts.onZoomOut(ladder.rungs[index].key);
    },
    onEnd: () => { zoomedOut = false; cursor.jumpTo(0); },
  });

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => layout()) : null;
  if (ro) { ro.observe(stage); const body = host.closest('.mt-body'); if (body) ro.observe(body); for (let s = host.nextElementSibling; s; s = s.nextElementSibling) ro.observe(s); }
  layout();
  let dead = false;
  requestAnimationFrame(() => { if (!dead && stage.isConnected) layout(); });   // once more after the page has settled (the bar and the side column move the stage without resizing it)

  const api = {
    el: stage,
    get focusId() { const it = current(); return it ? it.id : null; },
    get index() { return clampFocus(pos, n()); },
    focus(target, { animate = true } = {}) { const i = typeof target === 'number' ? target : idxOf(target); if (i >= 0) go(i, animate); return api; },
    layout,
    destroy() {
      dead = true; detachPinch(); if (ro) ro.disconnect();
      win.removeEventListener('pointerup', release); win.removeEventListener('pointercancel', release);
      built.clear();
    },
  };
  return api;
}
