// stage.js — the Albums page's vinyl player: DOM + canvas + SVG wiring around the pure modules (geometry / camera / arm / spiral /
// display / state). It owns NO audio. The app (main.js) feeds it the playhead every frame and acts on its hooks.
//
// Layer stack inside the host (bottom -> top), exactly the prototype's:
//   svg.tt-bot (phone body, phone frame, platter + mat)  ->  .tt-libbg  ->  canvas.tt-disc (disc, spiral, label, display)
//   ->  svg.tt-top (slot, controls, arm, dimple, hit areas)  ->  .tt-lib (the zoom-out library, mounted by main.js)
// Drawing is demand-driven: update() redraws only while something moves (needsFrame) or after a change marks the stage dirty.
import { C, RDISC, PORTRAIT_TRANSFORM, DISC, setDiscSize, discDist, controlLayout } from './geometry.js';
import { camFor, rectOf, viewBoxFor, layers, discPlacement, easeZ, pinchZ, pinchSettle, wheelZ, wheelSettle, ZOOM, sm, PORTRAIT_TOP_PAD, hudBox, HUD_BAND, STAGE_RESERVE } from './camera.js';
import { armPose, armTransform, dimpleTransform, sFromPointer, grabOffset } from './arm.js';
import { createPlayer, reduce, playheadS, needsFrame, ARM_Z, recordLook, SWAP } from './state.js';
import { DiscPainter } from './disc-draw.js';
import { botSvgInner, topSvgInner, LABEL_SVG } from './stage-svg.js';
import { fillSilence, fillPlaceholder, computePeaks, binRange, makeTables } from './spiral.js';
import { applyProfile } from './peaks-cache.js';
import { eqFromBytes, eqFake, EQ_BARS } from './display.js';
import { classifyArmFlick } from '../tonearm.js';
import { paintLabel } from './label-art.js';
import { allowsGesture } from '../devicemode/guard.js';
import { createSeekBar } from '../ui/seekbar.js';   // device mode: frozen gestures while locked (docs/DEVICE_MODE.md)
import { accentNow } from './palette.js';

const NS = 'http://www.w3.org/2000/svg';
const BRAKE_R = 217;   // inside the label = palm brake (hold); disc-frame units (scaled with the disc size)
/** canvas matrix product M∘F ([a b c d e f] order): a point goes through F first */
const mul = (M, F) => [M[0] * F[0] + M[2] * F[1], M[1] * F[0] + M[3] * F[1], M[0] * F[2] + M[2] * F[3], M[1] * F[2] + M[3] * F[3], M[0] * F[4] + M[2] * F[5] + M[4], M[1] * F[4] + M[3] * F[5] + M[5]];

const PAST_STEP = 0.22;   // one step of the shared zoom ladder (Shared-Libraries-asoc web/zoom-ladder PINCH_STEP_THRESHOLD)

export function createStage(host, hooks = {}) {
  const reducedFn = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  host.classList.add('tt-wrap');
  host.innerHTML = '';
  const mk = (tag, cls, ns) => { const e = ns ? document.createElementNS(NS, tag) : document.createElement(tag); if (cls) e.setAttribute('class', cls); return e; };

  const bot = mk('svg', 'tt-layer tt-bot', true); bot.setAttribute('preserveAspectRatio', 'xMidYMid meet'); bot.setAttribute('viewBox', '222.5 -15 1241 561'); bot.innerHTML = botSvgInner();
  const libBg = mk('div', 'tt-libbg');
  const cv = mk('canvas', 'tt-layer tt-disc'); cv.id = 'disc'; cv.setAttribute('aria-hidden', 'true');
  const top = mk('svg', 'tt-layer tt-top', true); top.setAttribute('preserveAspectRatio', 'xMidYMid meet'); top.setAttribute('viewBox', '222.5 -15 1241 561');
  top.setAttribute('data-lock-surface', ''); top.setAttribute('role', 'group'); top.setAttribute('aria-label', 'Turntable'); top.innerHTML = topSvgInner();
  const libEl = mk('div', 'tt-lib');
  const sr = mk('button', 'tt-sr'); sr.type = 'button'; sr.textContent = 'Open Records';
  // the readable layer: what is playing, and the empty-state card (DOM text, never the SVG: it truncates with CSS and reads with a screen reader)
  const hud = mk('div', 'tt-hud');
  const nowEl = mk('div', 'tt-now', false); nowEl.setAttribute('role', 'group'); nowEl.setAttribute('aria-label', 'Now playing'); nowEl.hidden = true;
  const nowTitle = mk('span', 'tt-now-title', false), nowTime = mk('span', 'tt-now-time', false), nowSub = mk('div', 'tt-now-sub', false);
  // the words sit in an inner span, so a name longer than its row can run past as a ticker (R7-09: never cut with an ellipsis)
  const nowTitleTx = mk('span', 'tt-tx', false), nowSubTx = mk('span', 'tt-tx', false);
  nowTitle.append(nowTitleTx); nowSub.append(nowSubTx);
  // the seek bar (UX review: seek was only the 38 px tonearm dimple): a thin visible bar under the now-playing text, tap or drag; the tonearm gesture stays
  const seek = createSeekBar({ label: 'Seek in this track', onSeek: (f) => { if (allowsGesture('tonearm-drag') && hooks.seekFrac) hooks.seekFrac(f); }, doc: document });
  seek.el.classList.add('tt-seek'); seek.el.setAttribute('data-lock-surface', '');
  nowEl.append(nowTitle, nowSub, nowTime, seek.el);
  const emptyEl = mk('div', 'tt-empty', false); emptyEl.hidden = true;
  const emptyT = mk('div', 'tt-empty-title', false), emptyB = mk('div', 'tt-empty-body', false), emptyBtn = mk('button', 'tt-empty-btn', false); emptyBtn.type = 'button';
  emptyEl.append(emptyT, emptyB, emptyBtn);
  // the first-run prompt lives IN the now-playing band (R2-07): its key takes the time's place at the band's end, so it covers nothing (the dot
  // display, the instrument's face, stays whole) and the demo's name is printed once (the band's title; the card's own title and line are read
  // by a screen reader only)
  nowEl.append(emptyEl);
  hud.append(nowEl);
  host.append(bot, libBg, cv, top, hud, libEl, sr);

  const $ = (id) => host.querySelector('#tt-' + id);
  const platterHit = host.querySelector('#tt-platterHit');
  const botRot = $('botRot'), topRot = $('topRot'), matG = $('matG'), phoneFrame = $('phoneFrame');
  const armG = $('arm'), grabG = $('grab'), playBtn = $('playBtn'), playIcon = $('playIcon'), dispHit = $('dispHit');
  const ctl = { b78: $('b78'), b33: $('b33'), b45: $('b45'), bm: $('bm'), bp: $('bp'), prev: $('prev'), next: $('next') };
  const playFace = $('playFace'), playLbl = $('playLbl');
  const ctx = cv.getContext('2d');
  const painter = new DiscPainter();

  // ── state ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  let P = createPlayer();
  const view = { posS: 0, dust: 0, name: '', trackCount: 1, trackIndex: 0, loading: false, lit: false, dispMode: 0, ana: null, level: 0 };
  let visible = false, W = 0, H = 0, DPR = 1, portrait = false, MX = [1, 0, 0, 1, 0, 0], dirty = true, preview = null, scrollT = 0;
  let ghost = null, drop = null, lib = null, lastLive = null, lastZ = -1, outline = false, libOpen = false, outlineAt = 0, outlineSig = '', pendingLabel, stats = { draws: 0, places: 0 };
  const anaBuf = new Uint8Array(32);
  let labelCv = null, labelTok = 0;
  let lastBands = [];   // the record's bands as last set (grooveSpread)
  let outRec = null, swapSeq = 0;   // record change: the outgoing record's snapshot (grooves + label + playhead) and the change counter
  // R3-12: a bare platter (the mat only, the dot display dark) while the player asks for an album: the built-in record the app holds behind it
  // is not the user's record and is not shown. A record change from a bare platter has no outgoing record to lift off (outBare).
  let bare = false, outBare = false;

  // R3-13: while a record change is under way, what names the record (the now-playing line, its time and the dot display's title and number)
  // keeps naming the record that is leaving; the new record's words are held here and shown when it lands on the mat (the swap ends). The
  // display's LOADING note may show once the mat is bare ('wait'), never while the old record is still lifting off.
  let hold = null;   // null, or { now, time, seek, disp: {} } (now / time / seek undefined = nothing new to show)
  // R8-13: the seek bar's playhead is held with the time beside it, so the bar and "0:04 / 0:09" change together when the new record lands
  const HELD_DISP = ['name', 'msg', 'trackCount', 'trackIndex', 'loading'];
  /** The readable now-playing line: { title, sub, show, mode }. All strings are untrusted and go through textContent. */
  function applyNow(o) {
    const show = o.show !== false && !!(o.title || o.sub);
    if (nowEl.hidden === show) nowEl.hidden = !show;
    if (nowTitleTx.textContent !== (o.title || '')) nowTitleTx.textContent = o.title || '';
    if (nowSubTx.textContent !== (o.sub || '')) nowSubTx.textContent = o.sub || '';
    nowEl.dataset.mode = o.mode || '';
    placeHud();
  }
  function applyNowTime(text) { if (nowTime.textContent !== text) nowTime.textContent = text; }
  function releaseHold(all) {
    if (!hold) return;
    if (!all) {   // the mat is bare: the loading note may show
      if ('loading' in hold.disp) { view.loading = hold.disp.loading; delete hold.disp.loading; dirty = true; }
      return;
    }
    const h = hold; hold = null;
    Object.assign(view, h.disp); dirty = true;
    if (h.now !== undefined) applyNow(h.now);
    if (h.time !== undefined) applyNowTime(h.time);
    if (h.seek !== undefined) { seek.set(h.seek.t, h.seek.T); mirrorSeekAria(); }
  }
  const dispatch = (a) => {
    const r = reduce(P, a); P = r.state;
    for (const e of r.effects) {
      if (e === 'beginAudio') { P = reduce(P, { type: 'audioBegan' }).state; if (hooks.beginAudio) hooks.beginAudio(); }
      else if (hooks.effect) hooks.effect(e);
    }
    if (hold) { if (!P.swap) releaseHold(true); else if (P.swap.ph === 'wait') releaseHold(false); }
    return r;
  };

  // ── camera ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  function applyCam() {
    if (!W) return;
    const L = layers(P.z), cam = camFor(portrait, W, H, L.k, reserveBottom(), topPad()), vb = viewBoxFor(cam, W, H);
    bot.setAttribute('viewBox', vb); top.setAttribute('viewBox', vb);
    MX = cam.M;
    host.style.background = `rgb(${L.bg[0]},${L.bg[1]},${L.bg[2]})`;
    matG.style.opacity = L.matOpacity.toFixed(3);
    topRot.style.opacity = L.controlsOpacity.toFixed(3);
    top.style.pointerEvents = L.topPointerEvents;
    hud.style.opacity = L.controlsOpacity.toFixed(3); hud.dataset.live = L.topPointerEvents ? '' : '1';
    const open = P.z > 0.5; if (open !== libOpen) { libOpen = open; if (hooks.libraryOpen) hooks.libraryOpen(open); }
    phoneFrame.setAttribute('opacity', L.frameOpacity.toFixed(3));
    libBg.style.opacity = L.libBgOpacity.toFixed(3);
    if (lib && lib.setOpacity) lib.setOpacity(L.libOpacity); else libEl.style.opacity = L.libOpacity.toFixed(3);
    libEl.style.pointerEvents = L.libInteractive ? 'auto' : 'none';
    libEl.setAttribute('aria-hidden', String(L.libOpacity < 0.5));
    sr.hidden = false;
    placeHud();
    lastZ = P.z; dirty = true;
  }
  // Controls: every key is a visible shape (bg) inside a larger transparent hit area. geometry.js controlLayout places them for the camera's rest
  // scale: hit areas >= 48 css px both ways wherever the stage has room (the pitch between keys grows as the stage shrinks), never shared by two
  // keys, never under the tonearm's sweep, the display or the now-playing band (test/turntable-arm-clearance.test.mjs). Play is the big key.
  // the strip under the stage that the seek bar needs (the stage is fitted above it): css px
  const RESERVE = STAGE_RESERVE;
  const reserveBottom = () => (portrait ? RESERVE.port : RESERVE.land);
  const topPad = () => (portrait ? PORTRAIT_TOP_PAD : 0);   // portrait: the label's centre and title come down into view (camera.js)
  // SVG text cannot wrap: when the user's text size is larger (CSS px scale with the WebView's text zoom) shrink the label until it fits its key
  function fitKeyText(t, keyW) {
    if (!t) return;
    t.style.fontSize = '';
    let w = 0; try { w = t.getBBox().width; } catch { return; }
    const max = keyW * 0.86;
    if (w > max && w > 0) t.style.fontSize = (parseFloat(getComputedStyle(t).fontSize) * max / w).toFixed(1) + 'px';
  }
  let keys = controlLayout(false, 0).keys;
  function layoutControls() {
    const s0 = camFor(portrait, W, H, 1, reserveBottom(), topPad()).s0;
    keys = controlLayout(portrait, s0).keys;
    for (const [id, k] of Object.entries(keys)) {
      const el = id === 'play' ? playBtn : ctl[id];
      if (!el) continue;
      const hit = el.querySelector('.hit-area'), bg = el.querySelector('.bg');
      // portrait: the key is drawn in a frame turned -90 degrees about its centre, so its local width is its stage height
      const set = (r, R, rx) => {
        const w = portrait ? R.y1 - R.y0 : R.x1 - R.x0, h = portrait ? R.x1 - R.x0 : R.y1 - R.y0;
        const x = portrait ? k.x - w / 2 : R.x0, y = portrait ? k.y - h / 2 : R.y0;
        r.setAttribute('x', +x.toFixed(2)); r.setAttribute('y', +y.toFixed(2)); r.setAttribute('width', +w.toFixed(2)); r.setAttribute('height', +h.toFixed(2));
        if (rx != null) r.setAttribute('rx', rx);
      };
      set(hit, k.hit); set(bg, k.bg, k.rx);
      const tx = el.querySelector('text:not(.lbl)'); if (tx) { tx.setAttribute('x', k.x); tx.setAttribute('y', +(k.y + 11).toFixed(2)); }
      const ico = el.querySelector('.ico'); if (ico) ico.setAttribute('transform', `translate(${k.x} ${+k.y.toFixed(2)})`);
      if (portrait) el.setAttribute('transform', `rotate(-90 ${k.x} ${+k.y.toFixed(2)})`); else el.removeAttribute('transform');
      fitKeyText(el.querySelector('text:not(.lbl)'), portrait ? k.bg.y1 - k.bg.y0 : k.bg.x1 - k.bg.x0);
    }
    const p = keys.play;
    fitKeyText(playLbl, portrait ? p.bg.y1 - p.bg.y0 : p.bg.x1 - p.bg.x0);
    playFace.setAttribute('transform', `translate(${p.x} ${+p.y.toFixed(2)})`);
    playIcon.setAttribute('transform', `translate(0 ${portrait ? -22 : -13})`);
    playLbl.setAttribute('y', portrait ? 30 : 22);
  }
  // the now-playing band: a stage-space rectangle mapped through the camera, so it follows the rotation / letterboxing and never meets the disc or arm
  function placeHud() {
    if (!W) return;
    // the band runs down into the strip the camera keeps free for the seek bar, and stops short of the search key's corner (camera.js hudBox)
    const r = hudBox(MX, portrait ? HUD_BAND.port : HUD_BAND.land, W, H, reserveBottom()), w = r.width, h = r.height;
    const st = nowEl.style;
    // anchored by its BOTTOM edge with a minimum height: at a larger text size the band grows upward instead of laying the seek bar over the artist line
    st.left = r.left.toFixed(1) + 'px'; st.width = w.toFixed(1) + 'px'; st.top = 'auto'; st.height = 'auto'; st.minHeight = h.toFixed(1) + 'px'; st.bottom = Math.max(0, H - (r.top + h)).toFixed(1) + 'px';
    nowEl.dataset.tight = h < 46 ? '1' : ''; nowEl.dataset.compact = '';
    nowEl.dataset.narrow = w < 250 ? '1' : '';   // a 320 px phone: the first-run key leaves the title too little room for a second line beside it
    // a band whose lines need more than its height would grow upward onto the keys: first the two rows a little closer (the artist keeps
    // its own row, R7-09: in the one-line layout it was squeezed to "Built-in …"), else fold it into the one-line layout
    if (!nowEl.dataset.tight && !nowEl.hidden && nowEl.scrollHeight > h + 1) {
      nowEl.dataset.compact = '1';
      if (nowEl.scrollHeight > h + 1) { nowEl.dataset.compact = ''; nowEl.dataset.tight = '1'; }
    }
    tick(nowTitle, nowTitleTx); tick(nowSub, nowSubTx);
  }
  // a name wider than its row runs past as a ticker (out to its end and back, with a pause at each end), never cut with an ellipsis (R7-09)
  function tick(box, tx) {
    if (nowEl.hidden) return;
    const over = tx.getBoundingClientRect().width - box.clientWidth;
    const on = over > 0.5;
    box.classList.toggle('tt-tick', on);
    if (on) { box.style.setProperty('--tick', Math.ceil(over + 4) + 'px'); box.style.setProperty('--tick-s', Math.max(6, Math.round((over + 4) / 18)) + 's'); }
  }
  // the scan card steps aside while a hand is on the arm or the record (and while the record plays: main.js hides it then too)
  function setTouch(on) { const v = on ? '1' : ''; if (hud.dataset.touch !== v) hud.dataset.touch = v; }
  function resize() {
    // layout size, not the transformed box: the shell card is scaled while the drawer opens / closes, and a measurement taken then left the
    // stage (and the now-playing band) laid out for the shrunken card after it settled back
    const r = { width: host.clientWidth, height: host.clientHeight };
    visible = r.width >= 2 && r.height >= 2;
    if (!visible) return;                                   // hidden section: keep the last geometry (the player keeps ticking, nothing is drawn)
    DPR = Math.min(2.5, window.devicePixelRatio || 1);
    W = r.width; H = r.height;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    portrait = H > W;
    const tr = portrait ? PORTRAIT_TRANSFORM : '';
    if (tr) { botRot.setAttribute('transform', tr); topRot.setAttribute('transform', tr); } else { botRot.removeAttribute('transform'); topRot.removeAttribute('transform'); }
    layoutControls();
    if (lib && lib.layout) lib.layout({ width: W, height: H, portrait });
    applyCam();
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(host);
  window.addEventListener('resize', resize);

  // label artwork, rasterised once
  const labelImg = new Image();
  labelImg.onload = () => { painter.label = labelImg; dirty = true; };
  labelImg.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(LABEL_SVG.trim());

  // ── stage point (client px -> stage units), through the SVG's own matrix so rotation is handled ─────────────────────────
  const pt = top.createSVGPoint();
  function stagePt(e) {
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(topRot.getScreenCTM().inverse());
  }

  // ── controls ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const press = (el, fn) => {
    el.addEventListener('click', (e) => { e.stopPropagation(); fn(e); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fn(e); } });
  };
  press(playBtn, () => hooks.toggle && hooks.toggle());
  press(ctl.b78, () => hooks.speed && hooks.speed('78'));
  press(ctl.b33, () => hooks.speed && hooks.speed('33'));
  press(ctl.b45, () => hooks.speed && hooks.speed('45'));
  press(ctl.bm, () => hooks.nudge && hooks.nudge(-1));
  press(ctl.bp, () => hooks.nudge && hooks.nudge(1));
  press(ctl.prev, () => { if (ctl.prev.getAttribute('aria-disabled') !== 'true' && hooks.prev) hooks.prev(); });
  press(ctl.next, () => { if (ctl.next.getAttribute('aria-disabled') !== 'true' && hooks.next) hooks.next(); });
  press(dispHit, () => { view.dispMode = 1 - view.dispMode; painter.eqHold.fill(0); if (view.dispMode && hooks.analyser && !view.ana) view.ana = hooks.analyser(); dirty = true; });
  press(sr, () => { dispatch({ type: 'zoomTo', z: 1 }); kick(); });
  emptyBtn.addEventListener('click', (e) => { e.stopPropagation(); if (allowsGesture('library-chip') && hooks.emptyAction) hooks.emptyAction(); });
  // a press that starts on a control never starts a scratch
  const isCtl = (t) => !!(t.closest && t.closest('.ctl, #tt-playBtn, #tt-dispHit, #tt-grab'));

  // the tonearm is a slider too (TalkBack reads it): it says what the seek bar says, the same value and the same words (R1-26)
  function mirrorSeekAria() {
    for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']) {
      const v = seek.el.getAttribute(a);
      if (v != null && grabG.getAttribute(a) !== v) grabG.setAttribute(a, v);
    }
  }
  mirrorSeekAria();

  // ── the tonearm dimple: the drag handle ───────────────────────────────────────────────────────────────────────────────
  let arm = null;   // { id, grabDX, trail:[] }
  grabG.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || bare || (hooks.canGrab && !hooks.canGrab()) || !allowsGesture('tonearm-drag')) return;   // a bare mat has no groove to set the arm in
    e.preventDefault(); e.stopPropagation();
    const before = P.dragging;
    dispatch({ type: 'dragStart', s: view.posS });
    if (!P.dragging || before) return;
    const p = stagePt(e);
    arm = { id: e.pointerId, grabDX: grabOffset(P.armS, p.x), trail: [{ x: p.x, y: p.y, t: performance.now() }] };
    grabG.classList.add('drag'); setTouch(true);
    try { grabG.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    if (hooks.armGrab) hooks.armGrab(P.armS);
    kick();
  });
  grabG.addEventListener('pointermove', (e) => {
    if (!arm || e.pointerId !== arm.id) return;
    const p = stagePt(e), s = sFromPointer(p.x, arm.grabDX);
    arm.trail.push({ x: p.x, y: p.y, t: performance.now() }); if (arm.trail.length > 48) arm.trail.shift();
    dispatch({ type: 'dragMove', s });
    if (hooks.armMove) hooks.armMove(s);
    dirty = true; kick();
  });
  const endArm = (e) => {
    if (!arm || (e && e.pointerId !== arm.id)) return;
    const a = arm; arm = null; grabG.classList.remove('drag'); setTouch(!!scratch);
    const s = P.armS, flick = classifyArmFlick(a.trail);
    dispatch({ type: 'dragEnd', s });
    if (hooks.armRelease) hooks.armRelease(s, flick.dir, a.trail);
    kick();
  };
  grabG.addEventListener('pointerup', endArm); grabG.addEventListener('pointercancel', endArm);
  grabG.addEventListener('keydown', (e) => {   // keyboard: left/right nudge the playhead a little (inner groove = left)
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' || bare || (hooks.canGrab && !hooks.canGrab()) || !allowsGesture('tonearm-drag')) return;
    e.preventDefault();
    if (hooks.armNudge) hooks.armNudge(e.key === 'ArrowLeft' ? 1 : -1);
  });

  // ── the platter: scratch on the groove annulus, palm brake on the label ───────────────────────────────────────────────
  let scratch = null;   // { id, mode: 'scratch'|'brake', angle }
  top.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || scratch || arm || isCtl(e.target) || P.swap || bare) return;   // no scratching a record that is being changed, or a bare mat
    const p = stagePt(e), d = discDist(p);   // disc-frame units: the same thresholds for every disc size
    if (d > RDISC) return;
    const mode = d <= BRAKE_R ? 'brake' : 'scratch';
    if (!allowsGesture(mode === 'brake' ? 'platter-brake' : 'platter-scrub')) return;   // locked: the record is a frozen face
    scratch = { id: e.pointerId, mode, angle: Math.atan2(p.y - DISC.cy, p.x - DISC.cx) };
    try { top.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    setTouch(true);
    if (mode === 'brake') hooks.brake && hooks.brake(true);
    else hooks.scratchBegin && hooks.scratchBegin(scratch.angle);
    kick();
  });
  top.addEventListener('pointermove', (e) => {
    if (!scratch || e.pointerId !== scratch.id || scratch.mode !== 'scratch') return;
    const p = stagePt(e);
    scratch.angle = Math.atan2(p.y - DISC.cy, p.x - DISC.cx);
    if (hooks.scratchMove) hooks.scratchMove(scratch.angle);
  });
  const endScratch = (e) => {
    if (!scratch || (e && e.pointerId !== scratch.id)) return;
    const m = scratch.mode; scratch = null; setTouch(!!arm);
    if (m === 'brake') hooks.brake && hooks.brake(false); else hooks.scratchEnd && hooks.scratchEnd();
  };
  top.addEventListener('pointerup', endScratch); top.addEventListener('pointercancel', endScratch);

  // ── zoom: two-finger pinch (IN = zoom out), Ctrl+wheel ─────────────────────────────────────────────────────────────────
  const ptrs = new Map(); let pinch = null, wheelT = 0, wheelZ0 = null;
  const dist = () => { const a = [...ptrs.values()]; return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); };
  window.addEventListener('pointerdown', (e) => {
    if (!host.contains(e.target)) return;
    if (!allowsGesture('pinch-zoom')) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) {
      endArm(); endScratch();     // a second finger is the zoom gesture: let go of whatever the first was doing
      if (hooks.pinchStart) hooks.pinchStart();
      pinch = { d0: Math.max(30, dist()), z0: P.z };
      dispatch({ type: 'pinchStart' });
    }
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      pinch.ratio = dist() / pinch.d0;
      dispatch({ type: 'pinchMove', z: pinchZ(pinch.z0, pinch.ratio) });
      applyCam(); kick();
    }
  }, true);
  const ptrEnd = (e) => {
    if (!ptrs.delete(e.pointerId)) return;
    if (pinch && ptrs.size < 2) {
      // Already zoomed out to the carousel and the fingers closed by a whole ladder step more: zoom past it, to the shelf's grid
      // (src/browse/shelf.js, the shared zoom ladder's threshold: ln(1/ratio) >= 0.22).
      const past = pinch.z0 >= 0.99 && pinch.ratio > 0 && -Math.log(pinch.ratio) >= PAST_STEP;
      const z0 = pinch.z0, settle = pinchSettle(P.z, z0); pinch = null;
      if (past && hooks.zoomPast) { hooks.zoomPast(); return; }
      dispatch({ type: 'pinchEnd', settle }); kick();
      if (hooks.pinchEnd) hooks.pinchEnd(settle, z0);   // z0: where the gesture began (an open library closed by the fingers is a user's way back)
    }
  };
  window.addEventListener('pointerup', ptrEnd, true); window.addEventListener('pointercancel', ptrEnd, true);
  host.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    if (!allowsGesture('pinch-zoom')) return;
    if (P.z >= 0.999 && e.deltaY > 0 && hooks.zoomPast && !P.zGest) { hooks.zoomPast(); return; }   // ctrl+wheel out, already at the carousel: the shelf
    if (wheelZ0 === null) wheelZ0 = P.z;
    dispatch({ type: 'pinchStart' });
    dispatch({ type: 'pinchMove', z: wheelZ(P.z, e.deltaY) }); applyCam(); kick();
    clearTimeout(wheelT);
    wheelT = setTimeout(() => { const settle = wheelSettle(P.z), z0 = wheelZ0; wheelZ0 = null; dispatch({ type: 'pinchEnd', settle }); kick(); if (hooks.pinchEnd) hooks.pinchEnd(settle, z0); }, ZOOM.WHEEL_IDLE_MS);
  }, { passive: false });

  // ── frame ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
  function placeArm() {
    const p = armPose(P.armS, P.dep);
    armG.setAttribute('transform', armTransform(p));
    grabG.setAttribute('transform', dimpleTransform(p));
  }
  let playOvr = null;   // null, or true/false: the Play/Stop key shows (and the host acts on) another engine owner (a tape / station), never the idle platter
  function setLiveUI(on) {
    if (playOvr !== null) on = playOvr;
    if (on === lastLive) return; lastLive = on;
    playBtn.classList.toggle('live', on); hud.dataset.playing = on ? '1' : '';
    if (hooks.liveChange) hooks.liveChange(on);
    playIcon.setAttribute('d', on ? 'M-8 -8 H8 V8 H-8 Z' : 'M-7 -9 L10 0 L-7 9 Z');
    playBtn.setAttribute('aria-label', on ? 'Stop' : 'Play'); playLbl.textContent = on ? 'Stop' : 'Play';
  }
  function slotRect() {
    const r = host.getBoundingClientRect(), s = lib && lib.getSlotRect && lib.getSlotRect();
    if (s && s.width > 0) return { left: s.left - r.left, top: s.top - r.top, width: s.width, height: s.height };
    const cs = portrait ? W * 0.62 : H * 0.44;
    return { left: W / 2 - cs / 2, top: H * 0.64 * 0 + cs * 0.64, width: cs, height: cs };
  }
  const setM = (m) => ctx.setTransform(m[0] * DPR, m[1] * DPR, m[2] * DPR, m[3] * DPR, m[4] * DPR, m[5] * DPR);
  function draw() {
    if (!W) return;
    dirty = false; stats.draws++;
    const L = layers(P.z), now = performance.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    if (outline) { drawOutline(L); return; }
    const s = preview ? preview.s : playheadS(P, view.posS);
    if (L.showDisplay) {
      setM(MX); ctx.globalAlpha = L.displayAlpha;
      const eq = view.dispMode === 1;
      let vals = null;
      if (eq) {
        if (view.ana && P.playing) { view.ana.getByteFrequencyData(anaBuf); vals = eqFromBytes(anaBuf, painter.eqVals); }
        else vals = eqFake(view.level, scrollT, painter.eqVals);
      }
      const dark = bare && !P.swap && !view.loading && !view.msg && !preview;   // a bare platter: nothing to number (a short message still shows)
      painter.drawDisplay(ctx, {
        portrait, active: dark ? false : preview ? preview.lit : view.lit, mode: view.dispMode,
        name: view.loading ? 'LOADING...' : dark ? '' : view.name, msg: view.msg, trackCount: dark ? 0 : view.trackCount, trackIndex: view.trackIndex, now: scrollT * 1000, vals,
      });
      ctx.globalAlpha = 1;
    }
    const place = P.z > 0.002 ? discPlacement(P.z, MX, slotRect(), { x: DISC.cx, y: DISC.cy }, DISC.r) : null;
    const base = mul(place ? place.M : MX, DISC.frame);   // the record is drawn in its own frame (geometry.js disc sizes)
    const look = recordLook(P.swap);
    if (look.out && outRec && !outBare) drawRecord(base, outRec.s, look.out.h, look.out.slide, outRec);
    if (look.inn && !bare) drawRecord(base, s, look.inn.h, look.inn.drop * APPROACH, null);
    if (!place && !P.swap && (ghost || drop)) { setM(mul(MX, DISC.frame)); painter.drawGhost(ctx, ghost, drop, portrait, DISC.k); }
  }
  // A record change (state.js recordLook): the record is LIFTED (scale + a growing, offset shadow) and SLID, never faded. The slide runs away from the
  // arm (stage -x, a little down: off the left edge / the top in portrait); zoomed out it rises toward the carousel slot. A new record comes in from
  // APPROACH of that way and is lowered onto the mat.
  const APPROACH = 0.3;
  function swapMatrix(b, h, off) {
    if (h === 0 && off === 0) return b;
    const cx = b[0] * C.x + b[2] * C.y + b[4], cy = b[1] * C.x + b[3] * C.y + b[5];
    const rs = Math.hypot(b[0], b[1]) * RDISC;
    let dx = -b[0] + 0.25 * b[2], dy = -b[1] + 0.25 * b[3];
    let n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    const zf = sm(0.3, 0.6, P.z); dx *= 1 - zf; dy = dy * (1 - zf) - zf;
    n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
    const dist = rs * 2.2 * off, sc = 1 + SWAP.LIFT * h;
    return [sc * b[0], sc * b[1], sc * b[2], sc * b[3], sc * (b[4] - cx) + cx + dx * dist, sc * (b[5] - cy) + cy + dy * dist];
  }
  function drawRecord(b, s, h, off, rec) {
    const m = swapMatrix(b, h, off);
    if (h > 0.001) {
      const rs = Math.hypot(m[0], m[1]) * RDISC;
      setM(m); painter.drawLiftShadow(ctx, h, rs * 0.035 * h * DPR, rs * 0.06 * h * DPR, Math.min(64, rs * (0.02 + 0.08 * h)) * DPR);
    }
    setM(m);
    painter.drawDisc(ctx, s, 1, view.dust, rec);
  }

  // Always-on display (device mode): hairline circles only (platter, disc, label, spindle), the dot display dimmed and static. No spiral, no
  // mat / cover art / label image; the arm and the slot are the SVG layer's hairlines (devicemode.css). Redrawn only when something changed.
  function drawOutline(L) {
    const dmx = mul(MX, DISC.frame);
    setM(dmx);
    ctx.lineWidth = 1.25 / Math.max(0.02, Math.sqrt(Math.abs(dmx[0] * dmx[3] - dmx[1] * dmx[2])));
    ctx.strokeStyle = 'rgba(190,190,205,.75)'; ctx.fillStyle = 'rgba(0,0,0,0)';
    for (const r of [RDISC + 2, RDISC, BRAKE_R, 9]) { ctx.beginPath(); ctx.arc(C.x, C.y, r, 0, Math.PI * 2); ctx.stroke(); }
    setM(MX);
    if (L.showDisplay) {
      ctx.globalAlpha = 0.3;
      painter.drawDisplay(ctx, { portrait, active: view.lit, mode: 0, name: view.loading ? 'LOADING...' : view.name, trackCount: view.trackCount, trackIndex: view.trackIndex, now: 0, vals: null });
      ctx.globalAlpha = 1;
    }
  }

  let lastNow = 0;
  /** called by the app every frame (cheap when idle). input = { posS, dt }. */
  function update(dt, input) {
    if (!W) resize();
    view.posS = input.posS; if (input.dust != null) view.dust = input.dust; if (input.level != null) view.level = input.level;
    if (preview) { if (dirty && visible) { placeArm(); draw(); } return; }
    const was = P;
    if (P.playing || P.starting || P.dragging || view.loading) scrollT += dt;
    const r = dispatch({ type: 'tick', dt, posS: input.posS, easeZ, reduced: reducedFn() });
    if (P.z !== lastZ) applyCam();
    if (drop) { drop.t = (performance.now() - drop.t0) / 340; if (drop.t >= 1) { drop = null; dirty = true; } }
    if (outline) {   // AOD: static. Redraw on a real change (state flags, an explicit kick) at once; while playing, the arm creeps: at most once per 10 s.
      const sig = `${P.playing}|${P.starting}|${P.dragging}|${P.z}|${P.speed}|${view.loading}|${view.name}|${view.trackIndex}`, t = performance.now();
      if (dirty || sig !== outlineSig || (P.playing && t - outlineAt >= 10000)) { outlineSig = sig; outlineAt = t; stats.places++; placeArm(); setLiveUI(P.playing || P.starting); if (visible && W) draw(); }
      return;
    }
    if (needsFrame(P) || dirty || was !== P || drop || view.loading) { placeArm(); setLiveUI(P.playing || P.starting); if (visible && W) draw(); }
  }
  function kick() { dirty = true; if (hooks.wake) hooks.wake(); }
  libEl.addEventListener('scroll', () => kick(), true);   // the coverflow scrolled: the ghost record follows its cover slot (a stale canvas left it drawn across the title and tracks)

  // ── API for the app ───────────────────────────────────────────────────────────────────────────────────────────────────
  const api = {
    host, libHost: libEl, el: { top, cv, grab: grabG, play: playBtn },
    get player() { return P; },
    get portrait() { return portrait; },
    get zoom() { return P.z; },
    get zoomTarget() { return P.zT; },   // where the zoom is heading (0 the player, 1 the library): a close in progress already reads 0
    get size() { return { W, H }; },
    dispatch(a) { const r = dispatch(a); kick(); return r; },
    update, draw, resize, kick,
    isGestureLive: () => !!(scratch || arm || pinch || ptrs.size > 1),
    scratchAngle: () => (scratch && scratch.mode === 'scratch' ? scratch.angle : null),
    isScratching: () => !!(scratch && scratch.mode === 'scratch'),
    setLibrary(l) {   // the component fades its own root, so the wrapper stays fully opaque
      lib = l; if (l && l.setOpacity) libEl.style.opacity = '1';
      if (l && W && l.layout) l.layout({ width: W, height: H, portrait });
      applyCam();
    },
    /** The readable now-playing line: { title, sub, show }. All strings are untrusted and go through textContent. */
    setNow(o = {}) {
      if (hold) { hold.now = { ...o }; return; }   // a record change is under way: shown when the new record lands (R3-13)
      applyNow(o);
    },
    /** elapsed / total of what is playing, "0:42 / 3:21"; '' hides it */
    setNowTime(text) { if (hold) { hold.time = text; return; } applyNowTime(text); },
    /** R3-12: true = the platter is bare (mat only, the display dark) while the player asks for an album; false = the record on it is shown */
    setBare(v) { const b = !!v; if (b === bare) return; bare = b; dirty = true; kick(); },
    get bare() { return bare; },
    /** the stage holds the now line and the display's title while a record change is under way (R3-13) */
    get holdingNow() { return !!hold; },
    /** a tape / station owns the engine: true = it is playing (key says Stop), false = paused (Play), null = the platter's own state */
    setPlayOverride(v) { const n = v == null ? null : !!v; if (n === playOvr) return; playOvr = n; lastLive = null; setLiveUI(!!(P.playing || P.starting)); },
    /** the seek bar under the now-playing text: paint the playhead (seconds) or hide / dim it (a tape, a station or nothing loaded owns the engine) */
    setSeek(o = {}) {
      if (o.enabled !== undefined) { seek.setEnabled(!!o.enabled); nowEl.dataset.seek = o.enabled ? '1' : '0'; grabG.setAttribute('aria-disabled', String(!o.enabled)); }
      if (o.t !== undefined) { if (hold) hold.seek = { t: o.t, T: o.T }; else seek.set(o.t, o.T); }   // held with the time during a record change (R8-13)
      mirrorSeekAria();
    },
    /** the stage's Previous / Next keys: false dims and disarms one (nothing to step to) */
    setTransport(o = {}) {
      for (const k of ['prev', 'next']) if (o[k] !== undefined) { ctl[k].setAttribute('aria-disabled', String(!o[k])); }
    },
    /** the empty-state card: { show, title, body, button } (button = label of the one action, '' for none) */
    setEmpty(o = {}) {
      const show = !!o.show;
      emptyEl.hidden = !show; hud.dataset.empty = show ? '1' : '';
      emptyT.textContent = o.title || ''; emptyB.textContent = o.body || '';
      emptyBtn.textContent = o.button || ''; emptyBtn.hidden = !o.button;
    },
    /** the record label: the album's own art / a generated label, or the default swirl for null / the demo record */
    setLabelArt(album) {
      if (outline) { pendingLabel = album || null; return; }   // AOD: no 868 px canvas, no cover decode; applied when the outline mode ends
      const tok = ++labelTok;
      if (!album || album.builtin) { painter.labelArt = null; dirty = true; kick(); return; }
      if (!labelCv) { labelCv = document.createElement('canvas'); labelCv.width = labelCv.height = 868; }
      painter.labelArt = paintLabel(labelCv, { album });
      dirty = true; kick();
      if (album.coverUrl) {
        const im = new Image();
        im.onload = () => { if (tok !== labelTok) return; painter.labelArt = paintLabel(labelCv, { album, image: im }); dirty = true; kick(); };
        im.onerror = () => { /* unreadable art: the generated label stays */ };
        im.src = album.coverUrl;
      }
    },
    /** what the dot display shows (its title and number wait for the new record to land during a record change: R3-13) */
    setDisplay(o) {
      if (hold && o) {
        const now = {};
        for (const k in o) { if (HELD_DISP.includes(k) && !(k === 'loading' && P.swap && P.swap.ph === 'wait')) hold.disp[k] = o[k]; else now[k] = o[k]; }
        o = now;
      }
      Object.assign(view, o); dirty = true;
    },
    setSpeedUI(id) {
      for (const k of ['b78', 'b33', 'b45']) { const on = k === 'b' + id; ctl[k].classList.toggle('on', on); ctl[k].setAttribute('aria-pressed', String(on)); }
      dirty = true;
    },
    setGhost(g) { if (g && !ghost) painter.accent = accentNow(); ghost = g; dirty = true; kick(); },
    setDrop(s) { drop = s == null ? null : { s, t: 0, t0: performance.now() }; kick(); },
    /**
     * A different record is going onto the platter (state.js 'changeRecord'): the arm parks, this record lifts off and slides away, the mat waits
     * for recordReady(id) (the new record is decoded, or the load failed and this one comes back), the record is lowered onto the mat, and only then
     * may the arm deploy for a Play asked meanwhile. Instant under reduced motion, while the stage is hidden or in the always-on outline.
     * Returns the change id to pass to recordReady.
     */
    changeRecord() {
      const id = ++swapSeq;
      const sNow = preview ? preview.s : playheadS(P, view.posS);
      const r = dispatch({ type: 'changeRecord', id, instant: reducedFn() || !visible || !W || outline });
      if (r.effects.includes('recordOut')) { outRec = painter.snapshot(outRec); outRec.s = sNow; outBare = bare; }   // from a bare mat nothing lifts off
      if (P.swap && !hold) hold = { now: undefined, time: undefined, seek: undefined, disp: {} };   // the old record's words stay until the new one lands
      ghost = null; drop = null; kick();
      return id;
    },
    recordReady(id) { dispatch({ type: 'recordReady', id }); kick(); },
    /** Settings > Appearance > Disc size ('12' | '10' | '7' | '4'): the record, its mat and the platter's hit area move / scale together; the arm's stop follows */
    setDiscSize(id) {
      const was = DISC.id, L = setDiscSize(id);
      if (L.id !== was) painter.tables = makeTables();   // the groove radius along the chord depends on the layout
      applyDiscFrame(); placeArm(); dirty = true; kick();
      return L.id;
    },
    get discSize() { return DISC.id; },
    /** the record change in progress, or null: { ph: 'park'|'off'|'wait'|'on', t, ready, id } (test hook) */
    get swap() { return P.swap; },
    /**
     * Fill the spiral's peaks. layout = buildArmLayout(...) (bands in unit s), current = index of the decoded track, channels/frames its PCM.
     * Other bands get a quiet placeholder groove, gaps stay bare vinyl.
     */
    // Each band, best source first: the decoded PCM of the current track (min/max peaks), a cached peak profile of that track
    // (peaks-cache.js: any track decoded this session, incl. the idle back-fill), the current track's RMS envelope (a windowed long
    // track whose PCM is never whole), else the quiet placeholder. `profileFor(index)` -> profile | null.
    setRecord({ layout, current, channels, frames, profileFor = null, envelope = null }) {
      const env = painter.env; fillSilence(env, 0, env.n - 1);
      const Lc = channels && channels[0], Rc = channels && channels[1];
      const mono = !Lc ? null : Rc ? (i) => (Lc[i] + Rc[i]) * 0.5 : (i) => Lc[i];
      const bands = layout ? layout.bands : [{ index: 0, uA: 0, uB: 1 }];
      let real = 0;
      for (const b of bands) {
        const [i0, i1] = binRange(b.uA, b.uB);
        const prof = profileFor ? profileFor(b.index) : null;
        if (b.index === current && mono) { computePeaks(env, mono, frames, i0, i1); real++; }
        else if (prof && applyProfile(env, prof, i0, i1)) real++;
        else if (b.index === current && envelope && envelope.length) {
          for (let i = i0; i <= i1; i++) { const v = envelope[Math.min(envelope.length - 1, Math.floor((i - i0) / Math.max(1, i1 - i0) * envelope.length))]; env.hi[i] = v; env.lo[i] = -v; }
          real++;
        } else fillPlaceholder(env, i0, i1, b.index + 1);
      }
      stats.realBands = real; stats.bands = bands.length; lastBands = bands.map((x) => ({ index: x.index, uA: x.uA, uB: x.uB }));
      dirty = true; kick();
    },
    /** like setRecord but from the app's RMS envelope for the current band (a windowed long track): a mirrored one-sided shape */
    setRecordFromEnvelope(layout, current, envelope, profileFor = null) {
      api.setRecord({ layout, current, channels: null, frames: 0, profileFor, envelope });
    },
    /** device mode AOD: outline-only draw (see drawOutline); the CSS shows the canvas + hairline SVG while body[data-aod-outline] */
    setOutline(on) { on = !!on; if (on === outline) return; outline = on; outlineSig = ''; if (!on && pendingLabel !== undefined) { const a = pendingLabel; pendingLabel = undefined; api.setLabelArt(a); } cv.dataset.outline = on ? '1' : ''; dirty = true; ghost = null; drop = null; if (visible) { placeArm(); draw(); } kick(); },
    get outline() { return outline; },
    get stats() { return stats; },
    /**
     * How the groove's thickness varies in each band (test hook): the peak-to-peak height (hi - lo, 0..2) of every bin, as
     * { index, min, max, p10, p90 } per band. A real track's band spreads widely; a steady tone or the placeholder stays narrow.
     */
    grooveSpread() {
      const env = painter.env, out = [];
      for (const b of lastBands) {
        const [i0, i1] = binRange(b.uA, b.uB); const v = [];
        for (let i = i0; i <= i1; i += 2) v.push(env.hi[i] - env.lo[i]);
        v.sort((x, y) => x - y);
        if (!v.length) continue;
        const q = (f) => v[Math.min(v.length - 1, Math.floor(f * (v.length - 1)))];
        out.push({ index: b.index, min: v[0], max: v[v.length - 1], p10: q(0.1), p90: q(0.9) });
      }
      return out;
    },
    /** true while the disc wears the album's own label (test hook) */
    get hasLabelArt() { return !!painter.labelArt; },
    layers: () => layers(P.z),
    slotRect,
    startScroll() { scrollT = 0; },
    destroy() { window.removeEventListener('resize', resize); host.innerHTML = ''; },
  };

  // ── test hooks (the prototype's window.__rt, same signatures) ────────────────────────────────────────────────────────
  api.rt = {
    show(s, on) { preview = on === false ? null : { s, lit: true }; P = { ...P, armS: s, frozenS: s, dep: 1 }; placeArm(); setLiveUI(false); dirty = true; draw(); },
    park() { preview = { s: 0, lit: false }; P = { ...P, armS: 0, dep: 0, playing: false, starting: false }; placeArm(); dirty = true; draw(); },
    pose(s, d, a) { preview = { s, lit: a > 0 }; P = { ...P, armS: s, frozenS: s, dep: d }; placeArm(); dirty = true; draw(); },
    setZ(v) { dispatch({ type: 'setZ', z: v }); applyCam(); placeArm(); draw(); },
    focus(i) { dispatch({ type: 'focusSet', index: i }); if (lib && lib.focus) lib.focus(i, { animate: false }); draw(); },
    live() { preview = null; dirty = true; kick(); },
    tip: (s) => armPose(s, 1),
    setName(n) { view.name = n; dirty = true; },
    dotDisplay: () => ({ lit: !!(preview ? preview.lit : view.lit), msg: !!view.msg, trackIndex: view.trackIndex, trackCount: view.trackCount }),   // what the dot display shows (tour: R9-07)
    setScroll(ms) { scrollT = ms / 1000; dirty = true; },
    geom: { C, RDISC, disc: () => DISC },
  };
  function applyDiscFrame() {
    const f = DISC.frame;
    if (f[0] === 1 && f[4] === 0 && f[5] === 0) matG.removeAttribute('transform'); else matG.setAttribute('transform', `matrix(${f.map((v) => +v.toFixed(4)).join(' ')})`);
    if (platterHit) { platterHit.setAttribute('cx', DISC.cx); platterHit.setAttribute('cy', DISC.cy); platterHit.setAttribute('r', +DISC.r.toFixed(2)); }
  }
  applyDiscFrame();
  resize();
  placeArm();
  return api;
}
