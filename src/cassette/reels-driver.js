// ─────────────────────────────────────────────────────────────────────────────
// reels-driver.js — drives the drawn reels of ONE mounted cassette from real
// playback. No loop of its own: the host calls frame(p, mul, dt) once per
// animation frame (Runout's main loop -> MixtapeUI.tick), only while the player
// is visible.
//
// Per frame this touches only transforms (SVGTransform.setRotate through the
// cached baseVal item: no strings, no allocation). The pack radii, tape path
// and marker change with progress, which is slow, so they are rewritten only
// when progress moved enough to matter (EPS_P), never every frame.
// ─────────────────────────────────────────────────────────────────────────────

import { famFor, packR, tapeD, markerX, hubStep, rollerStep, toDeg, fx, SPIN, createSpin, stepSpin, spinWindMul } from './reels-physics.js';

const EPS_P = 0.0004;     // progress change worth redrawing the packs / tape path (px-level at 130 px)
const NS = 'http://www.w3.org/2000/svg';

/** Cached no-allocation rotate setter for an element that already has a rotate transform. */
function rotator(el) {
  if (!el) return null;
  try {
    const list = el.transform && el.transform.baseVal;
    if (list && list.numberOfItems > 0) {
      const t = list.getItem(0);
      if (typeof t.setRotate === 'function') return (rad) => t.setRotate(toDeg(rad), 0, 0);
    }
  } catch { /* fall through */ }
  return (rad) => el.setAttribute('transform', 'rotate(' + (toDeg(rad) % 360).toFixed(2) + ')');
}

// Reel gestures (the hit circles over the hubs):
//   hold   press and hold a reel = rewind (left) / fast-forward (right), as before (a quick tap still winds: the host's minimum)
//   spin   move the finger round the hub (>= SPIN.START_RAD) = wind by the angle turned, rate = the finger's angular velocity
//          (reels-physics.js spinTapeSeconds / spinWindMul), counter-clockwise = forward, either reel. A hold that turns into a circle
//          becomes a spin. Without onSpin* handlers the press is a plain hold at once (the old behaviour).
export function createReelDriver({ onWindStart, onWindEnd, onSpinStart, onSpin, onSpinEnd } = {}) {
  let f = null;
  let els = null;
  let angL = 0, angR = 2.39, angRo = 0;
  let drawnP = -1;
  let rotL = null, rotR = null, rotRo = null;
  // the reel touch circles: at least the family's own radius, larger when the cassette is drawn small (R5-06: a finger must be able to
  // circle a reel, so the circle is at least minHitPx across on screen), never so large that the two reels' circles meet
  let hitPx = 0, unitPx = 0, hitEls = [];
  const hitR = () => {
    if (!f) return 0;
    const span = Math.abs(f.m.right.x - f.m.left.x);
    const want = hitPx > 0 && unitPx > 0 ? hitPx / 2 / unitPx : 0;
    return Math.min(Math.max(f.hit, want), 0.46 * span);
  };
  const stats = { packWrites: 0, tapeWrites: 0, spinWrites: 0 };

  function writePacks(p) {
    for (const side of ['left', 'right']) {
      const e = els[side]; if (!e) continue;
      const r = packR(f, side, p);
      if (e.pack) e.pack.setAttribute('r', fx(r));
      if (e.edge) e.edge.setAttribute('r', fx(r - 2.5));
    }
    if (els.tape && f.tape) { els.tape.setAttribute('d', tapeD(f, packR(f, 'left', p), packR(f, 'right', p))); stats.tapeWrites++; }
    if (els.mark) els.mark.setAttribute('x', fx(markerX(f, p) - 1.3));
    stats.packWrites++;
    drawnP = p;
  }

  const spinOn = typeof onSpin === 'function';
  const nowS = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
  /** the finger's angle round reel m in the cassette's own frame, or null (no matrix, or too near the hub centre to tell) */
  function angleAt(svg, e, m) {
    try {
      const M = svg.getScreenCTM(); if (!M) return null;
      const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
      const q = pt.matrixTransform(M.inverse()), dx = q.x - m.x, dy = q.y - m.y;
      return Math.hypot(dx, dy) < SPIN.MIN_R * f.hit ? null : Math.atan2(dy, dx);   // the hub's dead centre: the family's radius, not the widened circle
    } catch { return null; }
  }

  function addHits(svg) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('data-layer', 'reel-hit');
    hitEls = [];
    for (const side of ['left', 'right']) {
      const m = f.m[side], c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', m.x); c.setAttribute('cy', m.y); c.setAttribute('r', fx(hitR())); hitEls.push(c);
      c.setAttribute('fill', '#000'); c.setAttribute('fill-opacity', '0');
      c.setAttribute('data-hit', side);
      c.style.cursor = 'pointer'; c.style.touchAction = 'none';
      c.setAttribute('aria-label', side === 'left' ? 'Rewind (hold, or spin the reel)' : 'Fast forward (hold, or spin the reel)');
      const dir = side === 'left' ? -1 : 1;
      let gest = null;   // { id, mode: 'pending' | 'hold' | 'spin', sp, timer }
      const startHold = () => { if (!gest || gest.mode !== 'pending') return; clearTimeout(gest.timer); gest.mode = 'hold'; if (onWindStart) onWindStart(dir); };
      c.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (gest) return;
        try { c.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
        const a = spinOn ? angleAt(svg, e, m) : null;
        gest = { id: e.pointerId, mode: 'pending', sp: a == null ? null : createSpin(a, nowS()), timer: 0 };
        if (!spinOn) startHold();
        else gest.timer = setTimeout(startHold, SPIN.HOLD_DELAY_MS);   // wait a moment for circular motion; a still press is the hold
      });
      c.addEventListener('pointermove', (e) => {
        if (!gest || e.pointerId !== gest.id || !spinOn) return;
        const a = angleAt(svg, e, m), t = nowS();
        if (a == null) return;
        if (!gest.sp) { gest.sp = createSpin(a, t); return; }
        gest.sp = stepSpin(gest.sp, a, t);
        if (gest.mode !== 'spin' && gest.sp.spinning) {
          clearTimeout(gest.timer); gest.mode = 'spin';
          if (onSpinStart) onSpinStart(dir);   // a hold that was running becomes the spin (the host keeps its tape position)
        }
        if (gest.mode === 'spin') onSpin(gest.sp.d, gest.sp.dt, spinWindMul(gest.sp.omega));
      });
      const up = (e) => {
        if (e) e.stopPropagation();
        if (!gest || (e && e.pointerId != null && e.pointerId !== gest.id)) return;
        const gs = gest; gest = null; clearTimeout(gs.timer);
        if (gs.mode === 'spin') { if (onSpinEnd) onSpinEnd(); return; }
        if (gs.mode === 'pending' && onWindStart) onWindStart(dir);   // a quick tap: still a (minimum) wind, as before
        if (onWindEnd) onWindEnd();
      };
      c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('lostpointercapture', up);
      c.addEventListener('click', (e) => e.stopPropagation());   // a wind tap must not toggle the song list
      g.appendChild(c);
    }
    svg.appendChild(g);
  }

  const driver = {
    stats,
    /** Re-bind after every Cassette.mount draw (onRender hook). */
    bind(h, style) {
      if (!h || !h.svg) return driver;
      f = famFor(style);
      const svg = h.svg;
      els = {};
      for (const s of ['left', 'right']) {
        const g = h.reels && h.reels[s];
        els[s] = g && { pack: g.querySelector('[data-pack]'), edge: g.querySelector('[data-edge]'), spin: g.querySelector('[data-spin]') };
      }
      els.tape = svg.querySelector('[data-tape]');
      els.rl = svg.querySelector('[data-roller="L"]');
      els.rr = svg.querySelector('[data-roller="R"]');
      els.mark = svg.querySelector('[data-marker]');
      rotL = rotator(els.left && els.left.spin);
      rotR = rotator(els.right && els.right.spin);
      rotRo = [rotator(els.rl), rotator(els.rr)];
      drawnP = -1;
      if (typeof document !== 'undefined' && !(h.cfg && h.cfg.noHits)) addHits(svg);
      return driver;
    },

    /**
     * One animation frame. p = whole-tape progress (real), mul = playback speed
     * multiple (1 play, 0 stopped, <0 reverse, ~24 wind), dt seconds.
     */
    frame(p, mul, dt) {
      if (!els || !f) return;
      if (drawnP < 0 || Math.abs(p - drawnP) > EPS_P) writePacks(p);
      if (mul !== 0) {
        angL += hubStep(f, 'left', p, mul, dt);
        angR += hubStep(f, 'right', p, mul, dt);
        angRo += rollerStep(f, mul, dt);
        if (rotL) rotL(angL);
        if (rotR) rotR(angR);
        if (rotRo[0]) rotRo[0](angRo);
        if (rotRo[1]) rotRo[1](angRo);
        stats.spinWrites++;
      }
    },

    /** Snap the packs to p without spinning (insert / seek / static previews). */
    set(p) { if (els && f) writePacks(p); },
    get family() { return f; },
    /** The reel circles are at least `px` across on screen, the cassette being drawn at `perUnit` px per cassette unit. */
    setHitSize(px, perUnit) {
      hitPx = Number(px) || 0; unitPx = Number(perUnit) || 0;
      const r = fx(hitR()); for (const c of hitEls) c.setAttribute('r', r);
      return driver;
    },
    get hitRadius() { return hitR(); },
    destroy() { els = null; f = null; rotL = rotR = rotRo = null; },
  };
  return driver;
}
