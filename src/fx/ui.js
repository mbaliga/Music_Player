// ─────────────────────────────────────────────────────────────────────────────
// ui.js — the Booth: a hardware-style FX instrument screen (lazy-loaded the first time the section is opened; never imported at app boot).
//   mountFxSection(container, deps) -> { unmount, onShow, onHide, onTrack, setAod, platter, controller }
// SELF-CONTAINED: it lays out in whatever container / size it is given (360 x 780 portrait and 915 x 412 landscape included), makes no
// assumption about where it sits, and prefixes all its CSS with .fx-. It runs its own animation loop while shown.
//
//   The instrument, top to bottom (portrait):
//     deck strip   what is on the deck (record / CD, title, tempo) with the waveform and playhead
//     FX rack      six effects, each a button with an on / live LED (scratch, blend, beat repeat, stutter, filter, echo)
//     XY plate     the touch surface: concentric slice zones (repeat, stutter) or an XY grid (filter, echo) with a lit puck and axis labels;
//                  beside it a blend fader and a level meter
//     pad grid     eight performance pads (effect + beat): hold to play, or tap to latch when Latch is on
//     switches     latch, light ring, half / double tempo, restart-after-release
//     knobs        beat (stepped), gate, delay / room: drag a knob up or down to turn it
//   (landscape: the plate on the left, its words beside it over the fader and meter, then the deck strip over the rack and the pads; fx.css)
//   Idle states (no record on the deck, the record stopped, or a radio / mixtape owns the engine) show a plain message and a button: Play for a
//   stopped record (the Booth never starts playback by itself, R4-05), else one that goes where the record or the owner is.
//
//   deps = { engine: {ctx, musicBus, setFx(p)}, host: { getTrack, envelope, hasRecord, nowPlaying, durationSec, positionSec, nominalRate,
//            omegaNominal, sampleRate, blocked, view, geom, scratch?: { begin(angle), move(angle), end() } }, resume(): Promise,
//            hasPlatter?: () => boolean (read live), play?: () => void, stage?: Element (platter stage for the light ring + HUD),
//            close?: () => void, goto?: (sectionId) => void, haptic?: (ms) => void }
//   platter = { wantsPlatter, grabsPlatter, pointerDown(p, surface, t), pointerMove(p, t), pointerUp(), rateFor(rate) }: what a shell
//   wires to its platter's pointer events and rate (optional: the pad inside the section works without it).
// All decisions are in controller.js / modes.js; this file builds DOM, draws the waveform / plate / meter / light ring and forwards events.
// Lock seams: live buttons and knobs carry `data-lock-ok`; the plate and the pads are gestures (allowsGesture('fx-pad')); registerLockFace
// (src/devicemode/default-faces.js) names the selectors; setAod(true) stops every canvas.
// ─────────────────────────────────────────────────────────────────────────────

import { FxController } from './controller.js';
import { FxBus } from './bus.js';
import { MODES, modeInfo, needsTempo, isPadMode } from './modes.js';
import { DIVISIONS, sliceFraction } from './divisions.js';
import { waveColumns, playheadFrac, sliceSpan } from './waveform.js';
import { drawRing, ringSignature } from './ring-draw.js';
import { parseColour, withAlpha, mix } from './colour.js';
import { formatPercent } from './gesture.js';
import { FACE, sliceZones, zoneLabels, pickDir, knobRadius, fitInKnob } from './plate-geom.js';
import { computeEnvelope } from '../model.js';
import { allowsGesture } from '../devicemode/guard.js';

const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

const CSS_ID = 'fx-css';
function loadCss() {
  if (document.getElementById(CSS_ID)) return;
  const l = document.createElement('link'); l.id = CSS_ID; l.rel = 'stylesheet'; l.href = new URL('./fx.css', import.meta.url).href;
  document.head.append(l);
}

const BLOCK = {
  radio: { text: 'A radio station is playing.', hint: 'Stop it in Radio to use the Booth.', go: 'radio', label: 'Open Radio' },
  mixtape: { text: 'A mixtape is playing.', hint: 'Stop the tape to use the Booth.', go: 'mixtapes', label: 'Open Mixtapes' },
};
const envCache = new WeakMap();

// the rack: id -> short label (two lines at most) and its icon. Hyle (R2-12): every effect is drawn in the one accent; the effects are told
// apart by name and icon, never by a hue of their own.
const RACK = [
  { id: 'scratch', name: 'SCRATCH' }, { id: 'blend', name: 'BLEND' }, { id: 'repeat', name: 'BEAT REPEAT' },
  { id: 'stutter', name: 'STUTTER' }, { id: 'bandpass', name: 'FILTER' }, { id: 'echo', name: 'ECHO' },
];
// 16 x 16 line icons (stroked in currentColor): a record and stylus, two crossing tones, a loop, gated bars, a band-pass bell, fading echoes
export const RACK_ICONS = Object.freeze({
  scratch: [['circle', { cx: 8, cy: 8, r: 6 }], ['circle', { cx: 8, cy: 8, r: 1.2 }], ['path', { d: 'M8 8 13.2 2.8' }]],
  blend: [['circle', { cx: 5.8, cy: 8, r: 4.2 }], ['circle', { cx: 10.2, cy: 8, r: 4.2 }]],
  repeat: [['path', { d: 'M3.6 8a4.4 4.4 0 1 0 1.3-3.1' }], ['path', { d: 'M4.4 2.4v2.9h2.9' }]],
  stutter: [['path', { d: 'M2.5 4v8M6.2 6v4M9.8 4v8M13.5 6v4' }]],
  bandpass: [['path', { d: 'M1.5 13C5 13 6 3.5 8 3.5s3 9.5 6.5 9.5' }]],
  echo: [['circle', { cx: 2.8, cy: 8, r: 1.2 }], ['path', { d: 'M5.6 5a4 4 0 0 1 0 6M8.6 3.2a6.6 6.6 0 0 1 0 9.6M11.6 1.6a8.8 8.8 0 0 1 0 12.8' }]],
});

// the performance pads: effect + beat. Hold = play; with Latch on, tap = on, tap again = off.
const PADS = [
  { mode: 'repeat', div: '1/4', top: 'REPEAT' }, { mode: 'repeat', div: '1/8', top: 'REPEAT' }, { mode: 'repeat', div: '1/16', top: 'REPEAT' }, { mode: 'stutter', div: '1/8', top: 'STUTTER' },
  { mode: 'stutter', div: '1/16', top: 'STUTTER' }, { mode: 'bandpass', div: null, top: 'FILTER', big: 'SWEEP' }, { mode: 'echo', div: '1/4', top: 'ECHO' }, { mode: 'echo', div: '1/2', top: 'ECHO' },
];

// The plate's words sit in the bands above and below the touch face, never on it (R3-16), and each fits two lines at the narrowest plate
// (the 184 px landscape plate): the hint says what the finger does, the axis lines name across (↔) and up (↕) for the XY effects.
export const HINTS = Object.freeze({
  scratch: 'Drag round to scratch · hold an effect pad',
  blend: 'Drag round to scratch: the song plays under it',
  repeat: 'Slide in: shorter · out: longer · spin: faster',
  stutter: 'Slide in: faster · out: slower',
});
// with no platter to scratch, the scratch hint says why BLEND is off instead (two lines at most on the narrowest plate)
export const NO_BLEND = Object.freeze({ cd: 'Hold an effect pad · no BLEND on a CD', vinyl: 'Hold an effect pad · BLEND needs a record' });
// the first-visit tip: says what the two touch surfaces do without saying where they sit (portrait and landscape place them differently, R4-04)
export const TIP_TEXT = 'Hold an effect pad to play it while the record spins. Drag round the big pad to scratch.';
// the plate's cover while the record on the deck is stopped (R4-05): the Booth never starts it; Play does, on the listener's press
export const STOPPED = Object.freeze({ vinyl: 'The record is stopped', cd: 'The CD is stopped', sub: 'The effects play on a spinning record. Nothing plays until you press Play.', go: 'Play' });
export const AXES = Object.freeze({
  bandpass: { x: '↔ LOW ◂ BAND ▸ HIGH', y: '↕ WIDE ◂ Q ▸ NARROW' },
  echo: { x: '↔ DRY ◂ MIX ▸ WET', y: '↕ SHORT ◂ TAIL ▸ LONG' },
});
/** The line under the division: the tempo in force and the loop length, short enough for one line on the narrowest plate. */
export function plateSub({ analysing = false, beat = null, sliceMs = null, tempo = true } = {}) {
  const b = !tempo ? '' : analysing ? 'Finding the tempo…' : beat && beat.fixed ? 'Steady beat' : beat && Number.isFinite(beat.bpm) ? `${Math.round(beat.bpm * 10) / 10} BPM` : '';
  return [b, sliceMs ? `${Math.round(sliceMs)} ms loop` : ''].filter(Boolean).join(' · ');
}

// Every label on the faceplate fits its cell at 360 and 412 wide and in landscape without breaking inside a word: at most two whole words
// of 12 px caps per switch (l = portrait, s = the narrower landscape strip), the fader named in one short word. Each control's
// aria-label still says in full what it does.
export const SWITCH_LABELS = Object.freeze({
  latch: { l: 'LATCH', s: 'LATCH' }, ring: { l: 'RING', s: 'RING' },
  half: { l: '½× TEMPO', s: '½×' }, double: { l: '2× TEMPO', s: '2×' },
  resume: { l: 'SNAP BACK', s: 'SNAP BACK' },
});
export const FADER_NAME = 'MIX';
/** The tempo readout's unit line: BPM, or STEADY BPM when no beat was found and the fallback steady beat is in use. */
export const bpmUnitLabel = (beat) => (beat && beat.fixed ? 'STEADY BPM' : 'BPM');

/** Fill in whatever the shell's deps leave out, from the engine itself (the shell passes only engine / storage / blocked / a few host accessors). */
function adaptDeps(d) {
  const e = d.engine, h = d.host || {};
  const sr = () => (h.sampleRate ? h.sampleRate() : e.sampleRate);
  const rawBlocked = () => (h.blocked ? h.blocked() : d.blocked ? d.blocked() : null);
  const blocked = () => { const b = rawBlocked(); return b ? (b in BLOCK ? `${BLOCK[b].text} ${BLOCK[b].hint}` : String(b)) : null; };
  const rawTrack = () => (h.getTrack ? h.getTrack() : null);
  return {
    engine: e, stage: d.stage || null, close: d.close || null, storage: d.storage,
    // read live (R4-03): a record put on the platter after the Booth opened, or a switch to the CD player, changes it
    hasPlatter: typeof d.hasPlatter === 'function' ? () => { try { return !!d.hasPlatter(); } catch { return false; } } : () => !!d.hasPlatter,
    goto: d.goto || null, haptic: d.haptic || null, play: d.play || null,
    resume: d.resume || (() => e.resume()),
    host: {
      getTrack: () => { const t = rawTrack(); return t && (t.channels || t.tempoFeed) ? t : null; },
      hasRecord: h.hasRecord || (() => !!rawTrack()),
      nowPlaying: h.nowPlaying || (() => { const t = rawTrack(); return t ? { title: t.name || 'Untitled', sub: '', kind: 'vinyl', rpm: 33.33, playing: true } : null; }),
      envelope: h.envelope || (() => {
        const t = rawTrack();
        if (!t || !t.channels) return null;
        if (!envCache.has(t)) { const [L, R] = t.channels; envCache.set(t, computeEnvelope((i) => (R ? (L[i] + R[i]) * 0.5 : L[i]), t.frames, 1024)); }
        return envCache.get(t);
      }),
      durationSec: h.durationSec || (() => (e.frames > 0 ? e.frames / e.sampleRate : 0)),
      positionSec: h.positionSec || (() => e.position / e.sampleRate),
      nominalRate: h.nominalRate || (() => 1),
      omegaNominal: h.omegaNominal || (() => (2 * Math.PI * (100 / 3)) / 60),
      sampleRate: sr, blocked, blockedRaw: rawBlocked, view: h.view || (() => 'vinyl'), geom: h.geom || (() => null),
      scratch: h.scratch || null,   // { begin(angle) -> bool, move(angle), end() }: the big pad turns the record on the platter (scratch, blend)
    },
  };
}

// the canvas colour helpers live in colour.js (shared with ring-draw.js); re-exported for the tests and anything that imported them here
export { withAlpha, mix };
// fallbacks are the Hyle token values, used only if fx.css has not applied yet
const FALLBACK = { violet: '#8e7bff', lit: '#ece8e4', void: '#000000', glass: '#050506', glassInk: '#dddbd6', hot: '#e5564b', warm: '#e0941a', ok: '#5bbf7a' };
/** The canvases' palette from fx.css's roles: read(name) -> the computed custom property. */
export function paletteFrom(read, fontFamily) {
  const r = (n, d) => { const x = read(n); return x && parseColour(x) ? x : d; };
  return {
    violet: r('--violet', FALLBACK.violet), lit: r('--fx-lit', FALLBACK.lit), void: r('--fx-void', FALLBACK.void), glass: r('--fx-glass', FALLBACK.glass),
    glassInk: r('--fx-glass-ink', FALLBACK.glassInk), hot: r('--fx-hot', FALLBACK.hot), warm: r('--fx-warm', FALLBACK.warm), ok: r('--fx-ok', FALLBACK.ok),
    font: fontFamily || 'Archivo, system-ui, sans-serif',
  };
}

export function mountFxSection(root, deps) {
  const api = adaptDeps(deps);
  loadCss();
  root.classList.add('fx-root');
  const reducedQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const bus = new FxBus(api.engine);
  const ctl = new FxController({ engine: api.engine, bus, host: api.host, storage: api.storage !== undefined ? api.storage : (() => { try { return localStorage; } catch { return null; } })(), reducedMotion: () => reducedQ.matches });
  const cleanup = [];
  const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); cleanup.push(() => t.removeEventListener(ev, fn, o)); };
  const haptic = (ms) => { try { api.haptic && api.haptic(ms); } catch { /* no haptics */ } };

  // the instrument is a player surface: dark in every theme, like the turntable, the cassette deck and the radio set (Hyle's .hy-deck gives
  // it the dark roles; hyle.css draws its faceplates in the control materials), so its printing never goes dark-on-dark in the light theme
  const screen = h('div', { class: 'fx-screen hy-deck' });
  // First visit: one line saying what the pads and the big pad do, dismissed for good by "Got it" (or by the first effect you play)
  const TIP_KEY = 'runout.boothTip';
  const tipStore = () => { try { return api.storage !== undefined ? api.storage : localStorage; } catch { return null; } };
  const tipSeen = () => { try { const st = tipStore(); return !!st && st.getItem(TIP_KEY) === '1'; } catch { return false; } };
  const tip = h('div', { class: 'fx-tip', role: 'note' },
    h('span', {}, TIP_TEXT),
    h('button', { class: 'hy-btn primary fx-tip-ok', type: 'button', 'data-lock-ok': true, onclick: () => dismissTip() }, 'Got it'));
  // the tip stands in the deck strip's place until it is dismissed (R4-04): it never pushes the plate or the pads below the fold
  function dismissTip() { tip.remove(); screen.classList.remove('has-tip'); try { const st = tipStore(); if (st) st.setItem(TIP_KEY, '1'); } catch { /* private window: it will show again */ } }
  root.replaceChildren(screen);
  if (!tipSeen()) { screen.classList.add('has-tip'); }

  // ── stage overlay: light ring + HUD (only when a shell passes a platter stage) ───────────────────────────────────────
  const stage = api.stage;
  const ringCv = h('canvas', { class: 'fx-stage-ring', 'aria-hidden': 'true', style: 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none' });
  const hudM = h('span', { class: 'm' }), hudD = h('span', { class: 'd' }), hudP = h('span', { class: 'p' });
  const hud = h('div', { class: 'fx-hud hidden', 'aria-hidden': 'true', style: 'position:absolute;left:0;right:0;top:10px;pointer-events:none' }, h('div', { class: 'fx-hud-card' }, hudM, hudD, hudP));
  if (stage) stage.append(ringCv, hud);

  // ── deck strip ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const disc = h('div', { class: 'fx-disc', 'data-kind': 'vinyl', 'aria-hidden': 'true' }, h('i'));
  const deckT = h('div', { class: 'fx-deck-t' }), deckS = h('div', { class: 'fx-deck-s' });
  const bpmV = h('span', { class: 'fx-bpm-v' }), bpmU = h('span', { class: 'fx-bpm-u' }, 'BPM');
  const deckBpm = h('div', { class: 'fx-lcd fx-bpm', role: 'img', 'aria-label': 'Tempo' }, bpmV, bpmU);
  const wave = h('canvas', { class: 'fx-wave', role: 'img', 'aria-label': 'Waveform of the current track with the playhead' });
  const deck = h('section', { class: 'fx-deck fx-panel', 'aria-label': 'Now playing on the deck' },
    h('div', { class: 'fx-deck-row' }, disc, h('div', { class: 'fx-deck-id' }, h('div', { class: 'fx-cap' }, 'DECK'), deckT, deckS), deckBpm),
    wave);

  const rackIcon = (id) => { const svg = sv('svg', { class: 'fx-ic', viewBox: '0 0 16 16', 'aria-hidden': 'true', 'data-icon': id }); for (const [t, at] of RACK_ICONS[id] || []) svg.append(sv(t, at)); return svg; };
  // ── rack ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const rackBtns = [];
  const flash = h('div', { class: 'fx-foot-note', role: 'status', 'aria-live': 'polite' });
  let flashTimer = 0;
  function note(t) { flash.textContent = t; flash.classList.add('on'); clearTimeout(flashTimer); flashTimer = setTimeout(() => flash.classList.remove('on'), 2600); }
  const rack = h('div', { class: 'fx-rack fx-panel', role: 'listbox', 'aria-label': 'FX rack: choose an effect' },
    ...RACK.map((r) => {
      const info = modeInfo(r.id);
      const b = h('button', { class: 'fx-row', type: 'button', role: 'option', 'data-id': r.id, 'data-lock-ok': true, 'aria-selected': 'false', title: info.desc,
        onclick: () => {
          if (r.id === 'blend' && !api.hasPlatter()) { note(api.host.view() === 'cd' ? 'Blend scratch needs a vinyl record: a CD has no scratch.' : 'Blend scratch needs a record on the platter.'); return; }
          haptic(6); ctl.setMode(r.id); api.resume().catch(() => {});
        } },
        rackIcon(r.id), h('span', { class: 'fx-row-t' }, r.name), null);
      rackBtns.push(b); return b;
    }));
  on(rack, 'keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const i = rackBtns.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); const n = rackBtns.length; rackBtns[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : n - 1)) % n].focus();
  });

  // ── XY plate ─────────────────────────────────────────────────────────────────────────────────────────────────────
  const pad = h('canvas', { class: 'fx-pad', tabindex: '0', role: 'button', 'aria-label': 'FX touch plate. Hold to apply the effect; arrow keys move it.' });
  const padG = pad.getContext('2d');
  let padPtr = null;
  const padSurface = () => { const r = pad.getBoundingClientRect(); const R = r.width / 2; return { cx: r.left + R, cy: r.top + R, rIn: R * FACE.rIn, rOut: R * FACE.rOut }; };
  const pLive = h('span', { class: 'fx-live off', text: 'NORMAL' });
  const pDiv = h('span', { class: 'fx-div' }), pPct = h('span', { class: 'fx-pct' }), pSub = h('span', { class: 'fx-psub' });
  const axX = h('div', { class: 'fx-ax fx-ax-x', 'aria-hidden': 'true' }), axY = h('div', { class: 'fx-ax fx-ax-y', 'aria-hidden': 'true' });
  const footHint = h('div', { class: 'fx-hint', 'aria-hidden': 'true' });
  const idleIcon = h('div', { class: 'fx-idle-ic', 'aria-hidden': 'true' }, h('i'));
  const idleT = h('div', { class: 'fx-idle-t' }), idleS = h('div', { class: 'fx-idle-s' });
  const idleBtn = h('button', { class: 'hy-btn primary fx-btn fx-go', type: 'button', onclick: () => (idleKind === 'stopped' ? playIdle() : goIdle()) });
  const idle = h('div', { class: 'fx-idle hidden', role: 'status', 'aria-live': 'polite' }, idleIcon, idleT, idleS, idleBtn);
  // the plate: a band of words above (division, rate, LIVE, tempo and loop), the square touch face, a band below (what the finger does, or
  // the two axes); no word is ever drawn over the face's rings or the knob (R3-16)
  const plateHead = h('div', { class: 'fx-plate-head' }, h('div', { class: 'fx-plate-top' }, h('div', { class: 'fx-readout', 'aria-live': 'off' }, pDiv, pPct), pLive), pSub);
  const plate = h('div', { class: 'fx-plate', 'data-lock-surface': true },
    plateHead,
    h('div', { class: 'fx-face' }, pad),
    h('div', { class: 'fx-plate-foot' }, footHint, axX, axY), flash, idle);

  const keyPad = (e) => {
    const k = e.key;
    if (!allowsGesture('fx-pad')) return;
    if (k === ' ' || k === 'Enter') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { api.resume().catch(() => {}); if (ctl.state.latch && ctl.engaged) ctl.release(); else ctl.keyDown(padSurface(), performance.now()); } return; }
    if (k === 'Escape') { ctl.release(); return; }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
    if (d) { e.preventDefault(); e.stopPropagation(); ctl.nudge(d[0], d[1], performance.now()); }
  };
  // Scratch and Blend (R4-03): the big pad is the record. A turn of the finger round its centre turns the record on the platter (the app's own
  // platter physics, through host.scratch); in Blend the song keeps playing under the scratch at the blend mix.
  let scratching = false, scrAng = 0;
  const padAngle = (p) => { const S = padSurface(); return Math.atan2(p.y - S.cy, p.x - S.cx); };
  function endScratch() { if (!scratching) return; scratching = false; padKey = ''; try { api.host.scratch && api.host.scratch.end(); } catch { /* */ } }
  on(pad, 'pointerdown', async (e) => {
    if (padPtr !== null || idleKind || !allowsGesture('fx-pad')) return;
    e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch { /* */ } padPtr = e.pointerId;
    const id = e.pointerId, p = { x: e.clientX, y: e.clientY };
    try { await api.resume(); } catch { /* */ }
    if (padPtr !== id) return;
    if (ctl.mode === 'scratch' || ctl.mode === 'blend') {
      const sc = api.host.scratch;
      const cd = api.host.view() === 'cd';
      if (!sc || !api.hasPlatter() || !sc.begin((scrAng = padAngle(p)))) { note(cd ? 'A CD has no record to scratch: hold an effect pad.' : 'Put a record on the platter to scratch it.'); return; }
      scratching = true; if (tip.isConnected) dismissTip();
      if (ctl.mode === 'blend') ctl.pointerDown(p, padSurface(), performance.now());   // the song under the scratch: the worklet's second head
      haptic(8);
      return;
    }
    ctl.pointerDown(p, padSurface(), performance.now());
    haptic(10);
    if (padPtr !== id) ctl.pointerUp();                       // lifted while the audio woke up: a short blip, never a stuck effect
  });
  on(pad, 'pointermove', (e) => {
    if (e.pointerId !== padPtr) return;
    const p = { x: e.clientX, y: e.clientY };
    if (scratching) scrAng = padAngle(p);
    ctl.pointerMove(p, performance.now());
  });
  const padUp = (e) => { if (e.pointerId === padPtr) { padPtr = null; endScratch(); ctl.pointerUp(); } };
  on(pad, 'pointerup', padUp); on(pad, 'pointercancel', padUp); on(pad, 'lostpointercapture', padUp);
  on(pad, 'keydown', keyPad);
  on(pad, 'keyup', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !ctl.state.latch) { e.preventDefault(); e.stopPropagation(); ctl.keyUp(); } });
  on(pad, 'blur', () => { if (!ctl.state.latch && padPtr === null) ctl.release(); });

  // ── knobs and faders (drawn controls: drag up / down to turn) ───────────────────────────────────────────────────────
  const A0 = 135, SWEEP = 270;
  const pt = (r, a) => { const t = (a * Math.PI) / 180; return `${(32 + r * Math.cos(t)).toFixed(2)} ${(32 + r * Math.sin(t)).toFixed(2)}`; };
  const arc = (r, a0, a1) => `M ${pt(r, a0)} A ${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${pt(r, a1)}`;
  const knobs = {};
  /** opts: { id, label, owner, min, max, step, value, fmt, onInput, steps?: number (stepped knob) } */
  function knob(o) {
    const track = sv('path', { class: 'fx-k-track', d: arc(27, A0, A0 + SWEEP) });
    const val = sv('path', { class: 'fx-k-val', d: arc(27, A0, A0 + 0.01) });
    const capEl = sv('circle', { class: 'fx-k-cap', cx: 32, cy: 32, r: 20 });
    const ptr = sv('line', { class: 'fx-k-ptr', x1: 32, y1: 32 - 9, x2: 32, y2: 32 - 18 });
    const grp = sv('g', {}, ); grp.append(ptr);
    const svg = sv('svg', { viewBox: '0 0 64 64', class: 'fx-k-svg', 'aria-hidden': 'true' }); svg.append(track, val, capEl, grp);
    for (let i = 0; i <= (o.steps || 10); i++) { const a = A0 + (SWEEP * i) / (o.steps || 10); const t = sv('line', { class: 'fx-k-tick', x1: pt(31, a).split(' ')[0], y1: pt(31, a).split(' ')[1], x2: pt(29.5, a).split(' ')[0], y2: pt(29.5, a).split(' ')[1] }); svg.append(t); }
    const out = h('output', { class: 'fx-lcd fx-k-out', for: o.id });
    const el = h('div', { class: 'fx-knob', id: o.id, role: 'slider', tabindex: '0', 'data-lock-ok': true, 'data-owner': o.owner, 'aria-label': o.label, 'aria-valuemin': o.min, 'aria-valuemax': o.max },
      h('div', { class: 'fx-k-owner' }, o.ownerName), svg, h('div', { class: 'fx-k-name' }, o.label), out);
    let value = o.value, dragging = false;
    const set = (v, emit) => {
      v = o.steps ? clamp(Math.round(v), o.min, o.max) : clamp(Math.round(v / o.step) * o.step, o.min, o.max);
      const f = (v - o.min) / (o.max - o.min);
      const changed = v !== value; value = v;
      val.setAttribute('d', arc(27, A0, A0 + Math.max(0.01, SWEEP * f)));
      grp.setAttribute('transform', `rotate(${(-SWEEP / 2 + SWEEP * f).toFixed(1)} 32 32)`);
      out.textContent = o.fmt(v); el.setAttribute('aria-valuenow', v); el.setAttribute('aria-valuetext', o.fmt(v));
      if (emit && changed) { o.onInput(v); if (o.steps) haptic(4); }
    };
    let y0 = 0, v0 = 0;
    on(el, 'pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); dragging = true; y0 = e.clientY; v0 = value; el.classList.add('drag'); el.focus({ preventScroll: true }); });
    on(el, 'pointermove', (e) => {
      if (!dragging) return;
      const dy = y0 - e.clientY, span = o.max - o.min;
      set(o.steps ? v0 + dy / 26 : v0 + (dy / 150) * span, true);
    });
    const end = () => { dragging = false; el.classList.remove('drag'); };
    on(el, 'pointerup', end); on(el, 'pointercancel', end);
    on(el, 'keydown', (e) => {
      const st = o.steps ? 1 : o.step * (e.shiftKey ? 5 : 1);
      const d = { ArrowUp: st, ArrowRight: st, ArrowDown: -st, ArrowLeft: -st }[e.key];
      if (d) { e.preventDefault(); set(value + d, true); } else if (e.key === 'Home') { e.preventDefault(); set(o.min, true); } else if (e.key === 'End') { e.preventDefault(); set(o.max, true); }
    });
    set(value, false);
    knobs[o.id] = { el, set: (v) => { if (!dragging) set(v, false); }, get: () => value };
    return el;
  }

  const st0 = ctl.state;
  const divLabel = (i) => DIVISIONS[clamp(i, 0, DIVISIONS.length - 1)];
  const curDiv = () => (ctl.mode === 'stutter' ? ctl.state.stutter.div : ctl.mode === 'echo' ? ctl.state.echo.delayDiv : ctl.state.repeat.div);
  const knobRow = h('div', { class: 'fx-knobs fx-panel', role: 'group', 'aria-label': 'Knobs' },
    knob({ id: 'fxKBeat', label: 'BEAT', owner: 'repeat', ownerName: 'REPEAT · STUTTER · ECHO', min: 0, max: DIVISIONS.length - 1, steps: DIVISIONS.length - 1, value: DIVISIONS.indexOf(curDiv()), fmt: (v) => divLabel(v), onInput: (v) => ctl.setDivision(divLabel(v)) }),
    knob({ id: 'fxKGate', label: 'GATE', owner: 'stutter', ownerName: 'STUTTER', min: 10, max: 100, step: 1, value: Math.round(st0.stutter.gate * 100), fmt: (v) => `${v}%`, onInput: (v) => ctl.setParam('stutter', 'gate', v / 100) }),
    knob({ id: 'fxKRoom', label: 'DELAY / ROOM', owner: 'echo', ownerName: 'ECHO', min: 0, max: 100, step: 1, value: Math.round(st0.echo.balance * 100), fmt: (v) => (v <= 3 ? 'DELAY' : v >= 97 ? 'ROOM' : `${v}%`), onInput: (v) => ctl.setParam('echo', 'balance', v / 100) }));

  // blend fader (vertical) + level meter, beside the plate
  const faderCap = h('div', { class: 'fx-f-cap' }, h('i'));
  const faderOut = h('output', { class: 'fx-lcd fx-f-out', for: 'fxFBlend' });
  const fader = h('div', { class: 'fx-fader', id: 'fxFBlend', role: 'slider', tabindex: '0', 'data-lock-ok': true, 'aria-label': 'Blend mix: how loud the song plays under the scratch', 'aria-valuemin': 0, 'aria-valuemax': 100 },
    h('div', { class: 'fx-f-name', 'aria-hidden': 'true' }, FADER_NAME), h('div', { class: 'fx-f-track' }, h('div', { class: 'fx-f-fill' }), faderCap), faderOut);
  let fval = Math.round(st0.blend.amount * 100), fdrag = false;
  const fset = (v, emit) => {
    v = clamp(Math.round(v), 0, 100); const changed = v !== fval; fval = v;
    fader.style.setProperty('--f', String(v / 100)); faderOut.textContent = `${v}%`; fader.setAttribute('aria-valuenow', v);
    if (emit && changed) ctl.setParam('blend', 'amount', v / 100);
  };
  const fromY = (e) => { const r = fader.querySelector('.fx-f-track').getBoundingClientRect(); return (1 - (e.clientY - r.top) / Math.max(1, r.height)) * 100; };
  on(fader, 'pointerdown', (e) => { e.preventDefault(); fader.setPointerCapture(e.pointerId); fdrag = true; fader.classList.add('drag'); fader.focus({ preventScroll: true }); fset(fromY(e), true); });
  on(fader, 'pointermove', (e) => { if (fdrag) fset(fromY(e), true); });
  const fend = () => { fdrag = false; fader.classList.remove('drag'); };
  on(fader, 'pointerup', fend); on(fader, 'pointercancel', fend);
  on(fader, 'keydown', (e) => { const d = { ArrowUp: 5, ArrowRight: 5, ArrowDown: -5, ArrowLeft: -5 }[e.key]; if (d) { e.preventDefault(); fset(fval + d, true); } });
  fset(fval, false);
  const meter = h('canvas', { class: 'fx-meter', role: 'img', 'aria-label': 'Output level' });
  const side = h('div', { class: 'fx-side fx-panel' }, fader, h('div', { class: 'fx-m-wrap' }, h('div', { class: 'fx-f-name' }, 'LEVEL'), meter));

  // ── switches ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const togs = {};
  const tog = (id, label, aria, on_, short) => { const b = h('button', { class: 'fx-tog', type: 'button', 'data-id': id, 'data-lock-ok': true, 'aria-pressed': 'false', 'aria-label': aria, onclick: () => { haptic(5); on_(); } }, h('span', { class: 'fx-led', 'aria-hidden': 'true' }), h('span', { class: 'l', 'aria-hidden': 'true' }, label), h('span', { class: 's', 'aria-hidden': 'true' }, short || label)); togs[id] = b; return b; };
  const switches = h('div', { class: 'fx-switches fx-panel fx-seg', role: 'group', 'aria-label': 'Switches' },
    tog('latch', SWITCH_LABELS.latch.l, 'Latch: tap a pad to switch an effect on, tap again to switch it off', () => ctl.setParam('root', 'latch', !ctl.state.latch)),
    tog('ring', SWITCH_LABELS.ring.l, 'Light ring around the platter', () => { ctl.setParam('root', 'ring', !ctl.state.ring); ringKey = ''; padKey = ''; }),
    tog('half', SWITCH_LABELS.half.l, 'Halve the tempo', () => ctl.setParam('root', 'bpmScale', ctl.state.bpmScale === 0.5 ? 1 : 0.5), SWITCH_LABELS.half.s),
    tog('double', SWITCH_LABELS.double.l, 'Double the tempo', () => ctl.setParam('root', 'bpmScale', ctl.state.bpmScale === 2 ? 1 : 2), SWITCH_LABELS.double.s),
    tog('resume', SWITCH_LABELS.resume.l, 'Snap back: when you let go of beat repeat, the song goes back to where the repeat started instead of keeping time', () => ctl.setParam('repeat', 'resume', ctl.state.repeat.resume === 'capture' ? 'time' : 'capture'), SWITCH_LABELS.resume.s));

  on(togs.resume, 'click', () => { if (togs.resume.classList.contains('dim')) note('SNAP BACK only applies to Beat repeat: pick it in the rack.'); });

  // ── pad grid ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const padBtns = [];
  let held = null;          // { i, pointerId, released }
  let owner = null;         // the press that engaged the effect that is sounding now: a delayed keyUp may only end ITS OWN engagement (per-press token)
  const padSel = (p) => ctl.mode === p.mode && (!p.div || curDivFor(p.mode) === p.div);
  const curDivFor = (m) => (m === 'stutter' ? ctl.state.stutter.div : m === 'echo' ? ctl.state.echo.delayDiv : ctl.state.repeat.div);
  const endOwn = (me) => { if (owner === me && ctl.engaged) { owner = null; ctl.keyUp(); } };
  async function padDown(i, pid) {
    if (held || idleKind || !allowsGesture('fx-pad')) return;
    const p = PADS[i]; held = { i, pointerId: pid, released: false }; const me = held;
    padBtns[i].classList.add('down'); haptic(12);
    try { await api.resume(); } catch { /* */ }
    if (me.released && held && held !== me) return;   // a quick tap that another pad has already replaced: do nothing (never touch its effect)
    if (ctl.state.latch && ctl.engaged && padSel(p)) { ctl.release(); owner = null; finishPad(me); return; }
    ctl.release(); ctl.setMode(p.mode); if (p.div) ctl.setDivision(p.div);
    ctl.keyDown(padSurface(), performance.now()); owner = me;
    if (me.released && !ctl.state.latch) setTimeout(() => endOwn(me), 90);
  }
  function finishPad(me) { if (held === me) held = null; padBtns.forEach((b) => b.classList.remove('down')); }
  function padUpFn(pid) {
    if (!held || (pid != null && held.pointerId !== pid)) return;
    const me = held; me.released = true;
    padBtns.forEach((b) => b.classList.remove('down'));
    if (!ctl.state.latch) { held = null; if (ctl.engaged && owner === me) endOwn(me); else setTimeout(() => endOwn(me), 120); } else held = null;
  }
  const padGrid = h('div', { class: 'fx-pads fx-panel', role: 'group', 'aria-label': 'Performance pads' },
    ...PADS.map((p, i) => {
      const b = h('button', { class: 'fx-perf', type: 'button', 'aria-pressed': 'false', 'data-mode': p.mode, 'data-div': p.div || '', 'aria-label': `${p.top} ${p.div || p.big}` },
        h('span', { class: 'fx-perf-l' }, p.top), h('span', { class: 'fx-perf-v' }, p.div || p.big), h('span', { class: 'fx-led', 'aria-hidden': 'true' }));
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* */ } if (tip.isConnected) dismissTip(); padDown(i, e.pointerId); });
      for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, (e) => padUpFn(e.pointerId));
      b.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); padDown(i, 'key'); } });
      b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); padUpFn('key'); } });
      padBtns.push(b); return b;
    }));

  if (screen.classList.contains('has-tip')) screen.append(tip);
  // On a landscape phone the plate's words go to the top of the column beside the face (fx.css), so the face gets the screen's whole height
  // less the hint band (R4-07); in portrait they are back above the face.
  const LAND = '(orientation: landscape) and (max-height: 640px)';
  const landQ = typeof matchMedia === 'function' ? matchMedia(LAND) : null;
  const placeHead = () => { const land = !!(landQ && landQ.matches); if (land && plateHead.parentNode !== side) side.prepend(plateHead); else if (!land && plateHead.parentNode !== plate) plate.prepend(plateHead); };
  if (landQ) { placeHead(); const f = () => placeHead(); if (landQ.addEventListener) { landQ.addEventListener('change', f); cleanup.push(() => landQ.removeEventListener('change', f)); } }
  screen.append(deck, rack, plate, side, padGrid, switches, knobRow);

  // ── idle / blocked ──────────────────────────────────────────────────────────────────────────────────────────────────
  let idleKind = '', idleGo = null;
  function goIdle() { if (!allowsGesture('section-nav')) return; if (idleGo && api.goto) api.goto(idleGo); else if (api.close) api.close(); }   // a locked device has a fixed face: no navigation from the Booth
  function playIdle() { if (api.play) { haptic(8); Promise.resolve(api.play()).catch(() => {}); } }   // the stopped plate's Play: the listener's own press (R4-05)
  function setIdle(kind) {
    if (kind === idleKind) return;
    idleKind = kind; screen.classList.toggle('is-idle', !!kind); idle.classList.toggle('hidden', !kind);
    if (!kind) return;
    if (kind === 'norecord') { idleT.textContent = 'Nothing on the deck'; idleS.textContent = 'Play a record on the Turntable first. The Booth works on whatever is spinning.'; idleBtn.textContent = 'Go to the Turntable'; idleGo = 'albums'; idleBtn.hidden = !(api.goto || api.close); }
    else if (kind === 'stopped') { idleT.textContent = STOPPED[api.host.view() === 'cd' ? 'cd' : 'vinyl']; idleS.textContent = api.play ? STOPPED.sub : 'Press Play on the Turntable: the effects play on a spinning record.'; idleBtn.textContent = STOPPED.go; idleGo = null; idleBtn.hidden = !api.play; }
    else { const b = BLOCK[kind]; idleT.textContent = b.text; idleS.textContent = b.hint; idleBtn.textContent = b.label; idleGo = b.go; idleBtn.hidden = !api.goto; }
    idle.dataset.kind = kind;
    endScratch();
    if (ctl.engaged) ctl.release();
  }

  // ── waveform ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  let waveBitmap = null, waveKey = '';
  // the canvases take their colours from fx.css's token roles (read once per theme / accent change): no colour is decided here
  let palKey = '', P = null;
  function pal() {
    const de = document.documentElement;
    const key = `${de.dataset.theme || ''}|${de.dataset.tone || ''}|${de.style.getPropertyValue('--violet')}`;
    if (P && key === palKey) return P;
    palKey = key;
    const cs = getComputedStyle(root), v = (n) => cs.getPropertyValue(n).trim();
    P = paletteFrom(v, cs.fontFamily);
    return P;
  }
  function bakeWave(w, hh, env, dpr) {
    const cols = Math.max(8, Math.floor(w / 3));
    const c = waveColumns(env, cols);
    const cv = document.createElement('canvas'); cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr);
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const p = pal(), v = p.violet;
    const gr = g.createLinearGradient(0, 0, 0, hh); gr.addColorStop(0, v); gr.addColorStop(0.5, mix(v, p.lit, 0.55)); gr.addColorStop(1, v);
    g.fillStyle = gr;
    const bw = w / cols;
    for (let i = 0; i < cols; i++) { const a = Math.max(1.2, c[i] * (hh * 0.46)); g.globalAlpha = 0.9; g.fillRect(i * bw + 0.6, hh / 2 - a, Math.max(1, bw - 1.2), a * 2); }
    return cv;
  }
  function drawWave() {
    if (!wave.isConnected || !wave.clientWidth) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, wave.clientWidth), hh = Math.max(1, wave.clientHeight);
    const env = api.host.envelope();
    const key = `${pal() && palKey}|${w}x${hh}@${dpr}|${api.host.durationSec()}|${env ? env.length : 0}|${env ? env[env.length >> 1] : 0}`;
    if (wave.width !== Math.round(w * dpr)) { wave.width = Math.round(w * dpr); wave.height = Math.round(hh * dpr); }
    if (key !== waveKey) { waveKey = key; waveBitmap = env ? bakeWave(w, hh, env, dpr) : null; }
    const g = wave.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, wave.width, wave.height);
    if (waveBitmap) g.drawImage(waveBitmap, 0, 0);
    g.scale(dpr, dpr);
    const p = pal();
    if (!env) { g.fillStyle = withAlpha(p.glassInk, 0.18); g.fillRect(0, hh / 2 - 0.5, w, 1); return; }
    const T = api.host.durationSec(), t = api.host.positionSec();
    const o = ctl.out.readout;
    if ((ctl.mode === 'repeat' || ctl.mode === 'stutter') && ctl.engaged && o.sliceMs) {
      const sp = sliceSpan(ctl.hold.capT || t, o.sliceMs / 1000, T, ctl.mode);
      if (sp) { g.fillStyle = withAlpha(p.lit, 0.26); g.fillRect(sp[0] * w, 0, Math.max(2, (sp[1] - sp[0]) * w), hh); }
    }
    const x = playheadFrac(t, T) * w;
    g.fillStyle = p.lit; g.fillRect(Math.round(x) - 1, 0, 2, hh);
    g.fillStyle = p.violet; g.beginPath(); g.arc(x, 3.5, 3.5, 0, Math.PI * 2); g.fill();
  }

  // ── level meter (a read-only analyser on the music bus: it feeds nothing, so FX-off stays byte-identical) ──────────
  let analyser = null, meterBuf = null, level = 0, peak = 0, peakT = 0;
  function ensureAnalyser() {
    if (analyser || !api.engine.ctx) return;
    try { analyser = api.engine.ctx.createAnalyser(); analyser.fftSize = 512; analyser.smoothingTimeConstant = 0; meterBuf = new Float32Array(analyser.fftSize); api.engine.musicBus.connect(analyser); } catch { analyser = null; }
  }
  function dropAnalyser() { if (!analyser) return; try { api.engine.musicBus.disconnect(analyser); } catch { /* */ } try { analyser.disconnect(); } catch { /* */ } analyser = null; }
  const SEG = 14;
  function drawMeter(now, dt) {
    if (!meter.isConnected || !meter.clientWidth) return;
    let pk = 0;
    if (analyser) { analyser.getFloatTimeDomainData(meterBuf); for (let i = 0; i < meterBuf.length; i++) { const a = Math.abs(meterBuf[i]); if (a > pk) pk = a; } }
    const db = pk > 1e-5 ? 20 * Math.log10(pk) : -90;
    const target = clamp((db + 54) / 54, 0, 1);
    level = target > level ? target : level - dt * 1.4; level = Math.max(level, target);
    if (target >= peak) { peak = target; peakT = now; } else if (now - peakT > 700) peak = Math.max(target, peak - dt * 0.9);
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = meter.clientWidth, hh = meter.clientHeight;
    if (meter.width !== Math.round(w * dpr) || meter.height !== Math.round(hh * dpr)) { meter.width = Math.round(w * dpr); meter.height = Math.round(hh * dpr); }
    const g = meter.getContext('2d'), p = pal(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hh);
    const gap = 2, sh = (hh - gap * (SEG - 1)) / SEG, lit = Math.round(level * SEG), pkSeg = Math.min(SEG - 1, Math.round(peak * SEG) - 1);
    for (let i = 0; i < SEG; i++) {
      const y = hh - (i + 1) * sh - i * gap, hot = i >= SEG - 2, mid = i >= SEG - 5;
      const col = hot ? p.hot : mid ? p.warm : p.ok;
      g.fillStyle = col; g.globalAlpha = i < lit || i === pkSeg ? 1 : 0.14;
      g.beginPath(); g.roundRect ? g.roundRect(0, y, w, sh, 2) : g.rect(0, y, w, sh); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ── plate drawing ────────────────────────────────────────────────────────────────────────────────────────────────────
  let ringKey = '', padKey = '', frameN = 0;
  let labelDir = 1;   // which side of the centre the zone names are written (plate-geom.js pickDir: away from the knob)
  function drawPad(now) {
    if (!pad.isConnected || pad.clientWidth === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), s = pad.clientWidth;
    if (pad.width !== Math.round(s * dpr)) { pad.width = Math.round(s * dpr); pad.height = Math.round(s * dpr); padKey = ''; }
    const st = ctl.ring();
    const hold = ctl.hold, eng = ctl.engaged, m = ctl.mode;
    const R = s / 2;
    const fa = eng ? hold.angle : null;
    const div = hold.engaged && hold.div ? hold.div : curDivFor(m);
    const key = ringSignature(st, R, R, R * FACE.ring, fa, now) + `|${eng}|${hold.x.toFixed(2)}|${hold.y.toFixed(2)}|${hold.u.toFixed(2)}|${m}|${div}|${idleKind}|${ctl.blockedReason ? 1 : 0}|${ctl.state.latch ? 1 : 0}|${scratching ? scrAng.toFixed(2) : ''}|${pal() && palKey}`;
    if (key === padKey) return;
    padKey = key;
    const g = padG, p = pal();
    const col = p.violet, colSoft = withAlpha(col, 0.55), tint = (a) => withAlpha(col, a); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, s, s);
    // the face is the plate's own glass (fx.css): the bands above and below it are the same glass, so the face draws no box of its own
    const rIn = R * FACE.rIn, rOut = R * FACE.rOut, span = rOut - rIn;
    const radial = m === 'repeat' || m === 'stutter';
    // grid (in the slice-zone effects the centre lines are left out: the zone names stand on the vertical one)
    g.strokeStyle = withAlpha(p.lit, 0.055); g.lineWidth = 1;
    for (let i = 1; i < 8; i++) { if (radial && i === 4) continue; const q = Math.round((s * i) / 8) + 0.5; g.beginPath(); g.moveTo(q, 0); g.lineTo(q, s); g.moveTo(0, q); g.lineTo(s, q); g.stroke(); }
    if (!radial) { g.strokeStyle = withAlpha(p.lit, 0.14); g.beginPath(); g.moveTo(R, 10); g.lineTo(R, s - 10); g.moveTo(10, R); g.lineTo(s - 10, R); g.stroke(); }
    // the knob: where the finger is, or resting (at the top in the slice-zone effects, in the centre otherwise)
    let px, py;
    if (eng) {
      px = isPadMode(m) ? R + hold.x * rOut : R + Math.cos(hold.angle) * (rIn + hold.u * span);
      py = isPadMode(m) ? R - hold.y * rOut : R + Math.sin(hold.angle) * (rIn + hold.u * span);
    } else { px = R; py = radial ? R - (rIn + 0.55 * span) : R; }
    const showKnob = m !== 'scratch' && m !== 'blend' && !idleKind;
    if (radial) {
      // slice zones, outermost (1/1) to innermost (1/16): inward = a shorter slice, as the finger steps (gesture.js)
      for (const z of sliceZones(R)) {
        const on = z.div === div;
        g.beginPath(); g.arc(R, R, z.r1, 0, Math.PI * 2); if (z.r0 > 1) g.arc(R, R, z.r0, 0, Math.PI * 2, true);
        g.fillStyle = on ? tint(eng ? 0.26 : 0.14) : 'transparent'; g.fill();
        g.strokeStyle = on ? colSoft : withAlpha(p.lit, 0.13); g.lineWidth = on ? 1.6 : 1; g.beginPath(); g.arc(R, R, z.r1, 0, Math.PI * 2); g.stroke();
      }
      // their names: one column on the side away from the knob, each inside its own zone and inside the light ring (plate-geom.js)
      labelDir = pickDir(R, showKnob ? { x: px - R, y: py - R } : null, labelDir);
      for (const l of zoneLabels(R, labelDir)) {
        const on = l.div === div;
        g.fillStyle = on ? p.lit : withAlpha(p.glassInk, 0.72); g.font = `${on ? 800 : 700} ${l.font}px ${p.font}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(l.div, R + l.x, R + l.y);
      }
    } else if (m === 'bandpass') {
      // resonance curve at the finger: centre frequency across, narrower upward
      const fx = eng ? hold.x : 0, q = eng ? (hold.y + 1) / 2 : 0.4;
      const cxp = R + fx * R * 0.9, wdt = s * (0.34 - 0.27 * q), base = s * 0.9, pk = s * (0.28 + 0.12 * (1 - q));
      g.beginPath(); g.moveTo(0, base);
      for (let x = 0; x <= s; x += 3) { const d = (x - cxp) / wdt; g.lineTo(x, base - (base - pk) * Math.exp(-d * d)); }
      g.lineTo(s, base); g.closePath(); g.fillStyle = tint(eng ? 0.2 : 0.08); g.fill(); g.strokeStyle = eng ? col : colSoft; g.lineWidth = 1.5; g.stroke();
    } else if (m === 'echo') {
      // ripples: more feedback = more repeats
      const ex = eng ? R + hold.x * R * 0.9 : R, ey = eng ? R - hold.y * R * 0.9 : R, fb = eng ? (hold.y + 1) / 2 : 0.4;
      const n = 2 + Math.round(fb * 4);
      for (let i = 1; i <= n; i++) { g.strokeStyle = tint((eng ? 0.5 : 0.18) * (1 - (i - 1) / (n + 1))); g.lineWidth = 1.5; g.beginPath(); g.arc(ex, ey, i * s * 0.07 * (0.6 + (eng ? (hold.x + 1) / 2 : 0.4)), 0, Math.PI * 2); g.stroke(); }
    } else {
      g.strokeStyle = withAlpha(p.lit, 0.08);
      for (let r = R * 0.2; r < R * 0.95; r += R * 0.15) { g.beginPath(); g.arc(R, R, r, 0, Math.PI * 2); g.stroke(); }
    }
    // scratching: the finger's place on the record, a lit spoke from the centre (the record's own label mark)
    if (scratching && (m === 'scratch' || m === 'blend')) {
      const ex = R + Math.cos(scrAng) * R * 0.86, ey = R + Math.sin(scrAng) * R * 0.86;
      g.strokeStyle = col; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(R + Math.cos(scrAng) * R * 0.12, R + Math.sin(scrAng) * R * 0.12); g.lineTo(ex, ey); g.stroke();
      g.fillStyle = p.lit; g.beginPath(); g.arc(ex, ey, Math.max(5, R * 0.06), 0, Math.PI * 2); g.fill();
    }
    // light ring (radial modes, or while held)
    if (radial || eng) drawRing(g, s, s, R, R, R * FACE.ring, st, { t: now, fingerAngle: fa, shimmer: !reducedQ.matches, clear: false, accent: p.violet, lit: p.lit });
    // the knob goes on top of everything: an opaque cap, so no zone line or ring runs through it or through the word on it
    if (showKnob) {
      const pr = knobRadius(R);
      if (eng) {
        const gl = g.createRadialGradient(px, py, 0, px, py, pr * 3.2); const glow = mix(col, p.lit, 0.25); gl.addColorStop(0, withAlpha(glow, 0.8)); gl.addColorStop(1, withAlpha(glow, 0));
        g.fillStyle = gl; g.beginPath(); g.arc(px, py, pr * 3.2, 0, Math.PI * 2); g.fill();
        g.fillStyle = p.glass; g.beginPath(); g.arc(px, py, pr, 0, Math.PI * 2); g.fill();
        g.strokeStyle = col; g.lineWidth = 3; g.stroke();
        g.fillStyle = p.lit; g.beginPath(); g.arc(px, py, pr * 0.32, 0, Math.PI * 2); g.fill();
      } else {
        g.fillStyle = p.glass; g.beginPath(); g.arc(px, py, pr, 0, Math.PI * 2); g.fill();
        g.setLineDash([4, 5]); g.strokeStyle = colSoft; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]);
        const word = ctl.state.latch ? 'TAP' : 'HOLD';
        const f = fitInKnob(pr, (size) => { g.font = `700 ${size}px ${p.font}`; return g.measureText(word).width; });
        g.fillStyle = withAlpha(p.glassInk, 0.72); g.font = `700 ${f}px ${p.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(word, px, py);
      }
    }
  }
  function drawStageRing(now) {
    if (!stage) return;
    const vinyl = api.host.view() === 'vinyl';
    const geom = api.host.geom();
    const st = ctl.ring();
    if (!vinyl || !geom || !st.on) { if (ringKey !== 'off') { ringKey = 'off'; const g = ringCv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ringCv.width, ringCv.height); } return; }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = ringCv.clientWidth, H = ringCv.clientHeight;
    if (ringCv.width !== Math.round(W * dpr) || ringCv.height !== Math.round(H * dpr)) { ringCv.width = Math.round(W * dpr); ringCv.height = Math.round(H * dpr); ringKey = ''; }
    const fa = ctl.engaged && ctl.hold.pointer && !isPadMode(ctl.mode) && padPtr === null ? ctl.hold.angle : null;
    const P2 = pal(), key = ringSignature(st, geom.cx, geom.cy, geom.R || geom.rOut, fa, now, palKey);
    if (key === ringKey) return;
    ringKey = key;
    const g = ringCv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawRing(g, W, H, geom.cx, geom.cy, (geom.R || geom.rOut) * 1.02, st, { t: now, fingerAngle: fa, shimmer: !reducedQ.matches, accent: P2.violet, lit: P2.lit });
  }

  // ── live refresh (readouts, LEDs, knob positions) ───────────────────────────────────────────────────────────────────
  let lastDeck = '';
  function refreshDeck() {
    const np = api.host.nowPlaying();
    const k = np ? `${np.title}|${np.sub}|${np.kind}|${np.playing}|${np.rpm}` : '';
    if (k !== lastDeck) {
      lastDeck = k;
      deckT.textContent = np ? np.title : 'Empty deck';
      deckS.textContent = np ? [np.kind === 'cd' ? 'CD' : `VINYL ${np.rpm ? Math.round(np.rpm * 10) / 10 : ''}`.trim(), np.sub].filter(Boolean).join(' · ') : 'Nothing loaded';
      disc.dataset.kind = np ? np.kind : 'none'; disc.classList.toggle('spin', !!(np && np.playing));
      disc.style.setProperty('--spin', `${np && np.rpm ? 60 / np.rpm : 1.8}s`);
    }
  }
  // a record on the deck that is not turning: the plate says so and offers Play (R4-05). A stop shorter than ~0.4 s (a track change, the arm
  // lowering) is not shown; on arrival it shows at once.
  // BLEND follows the platter live (R4-03): selectable whenever a vinyl record is on it; on the CD player it is off and a chosen Blend falls back to Scratch
  let platterOn = null;
  function syncPlatter() {
    const on = api.hasPlatter();
    if (on === platterOn) return;
    platterOn = on;
    const b = rackBtns.find((x) => x.dataset.id === 'blend');
    if (b) { if (on) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true'); }
    if (!on && ctl.mode === 'blend' && api.host.view() === 'cd') ctl.setMode('scratch');
  }
  let stopT = 0;
  function isStopped(now) {
    const np = api.host.nowPlaying();
    if (!np || np.playing || np.busy) { stopT = 0; return false; }   // a record change or a track loading between songs is not a stop
    if (!stopT) stopT = now;
    return now - stopT >= 400 || !shown || idleKind === 'stopped';
  }
  function refresh() {
    const now = performance.now();
    const kind = ctl.blockedReason ? (api.host.blockedRaw() in BLOCK ? api.host.blockedRaw() : 'radio') : !api.host.hasRecord() ? 'norecord' : isStopped(now) ? 'stopped' : '';
    setIdle(kind);
    syncPlatter();
    const o = ctl.out.readout, m = ctl.mode, why = ctl.blockedReason;
    rackBtns.forEach((b) => {
      const sel = b.dataset.id === m; b.setAttribute('aria-selected', String(sel));
      b.classList.toggle('lit', sel && !idleKind); b.classList.toggle('live', sel && ctl.engaged);
    });
    pLive.textContent = idleKind ? 'OFF' : m === 'scratch' ? 'NORMAL' : ctl.engaged ? 'LIVE' : 'ARMED';
    pLive.classList.toggle('off', !!idleKind || m === 'scratch'); pLive.classList.toggle('on', ctl.engaged);
    plate.dataset.mode = m; plate.classList.toggle('live', ctl.engaged);
    pDiv.classList.toggle('sm', !(m === 'repeat' || m === 'stutter'));
    // at rest an XY effect is named as in the rack (FILTER, ECHO), which fits beside LIVE on the narrowest plate; held, it shows its values
    const rackName = (RACK.find((r) => r.id === m) || {}).name || modeInfo(m).label;
    pDiv.textContent = why ? '' : o.division && (m === 'repeat' || m === 'stutter') ? o.division : (m === 'bandpass' || m === 'echo') && !ctl.engaged ? rackName : (m === 'blend' || m === 'bandpass' || m === 'echo') ? (o.text || '') : rackName;
    pPct.textContent = m === 'repeat' && o.percent != null && !why ? formatPercent(o.percent) : m === 'stutter' && !why ? `gate ${Math.round(ctl.state.stutter.gate * 100)}%` : '';
    const subTxt = why ? '' : plateSub({ analysing: ctl.tempoState === 'analysing', beat: ctl.beat, sliceMs: m === 'repeat' || m === 'stutter' ? o.sliceMs : null, tempo: needsTempo(m) });
    if (pSub.textContent !== subTxt) pSub.textContent = subTxt;
    const ax = AXES[m];
    const hint = ax ? '' : m === 'scratch' && !api.hasPlatter() ? NO_BLEND[api.host.view() === 'cd' ? 'cd' : 'vinyl'] : HINTS[m] || '';
    if (footHint.textContent !== hint) footHint.textContent = hint;
    axX.textContent = ax ? ax.x : ''; axY.textContent = ax ? ax.y : '';
    footHint.hidden = !!ax; axX.hidden = !ax; axY.hidden = !ax;
    plate.classList.toggle('xy', !!ax);
    const bpmTxt = needsTempo(m) || ctl.tempo ? `${Math.round(ctl.beat.bpm)}` : '—';
    if (bpmV.textContent !== bpmTxt) bpmV.textContent = bpmTxt;
    const bpmUnit = bpmUnitLabel(ctl.beat);
    if (bpmU.textContent !== bpmUnit) {
      bpmU.textContent = bpmUnit; deckBpm.classList.toggle('fixed', !!ctl.beat.fixed);
      deckBpm.dataset.u = bpmUnit;   // (kept for anything that read the old attribute)
    }
    const bpmAria = bpmTxt === '—' ? 'Tempo: not needed for this effect' : ctl.beat.fixed ? `Tempo: no beat found, a steady ${bpmTxt} BPM` : `Tempo: ${bpmTxt} BPM`;
    if (deckBpm.getAttribute('aria-label') !== bpmAria) deckBpm.setAttribute('aria-label', bpmAria);
    const b = (id, v, dis) => { const e = togs[id]; e.setAttribute('aria-pressed', String(!!v)); e.classList.toggle('dim', !!dis); };
    b('latch', ctl.state.latch); b('ring', ctl.state.ring); b('half', ctl.state.bpmScale === 0.5); b('double', ctl.state.bpmScale === 2); b('resume', ctl.state.repeat.resume === 'capture', m !== 'repeat');
    // knobs + fader follow the state; the ones that do nothing in this mode are dimmed
    const divMode = m === 'repeat' || m === 'stutter' || m === 'echo';
    knobs.fxKBeat.set(DIVISIONS.indexOf(ctl.hold.engaged && ctl.hold.div ? ctl.hold.div : curDiv()));
    knobs.fxKGate.set(Math.round(ctl.state.stutter.gate * 100)); knobs.fxKRoom.set(Math.round(ctl.state.echo.balance * 100));
    if (!fdrag) fset(Math.round(ctl.state.blend.amount * 100), false);
    knobs.fxKBeat.el.classList.toggle('dim', !divMode); knobs.fxKGate.el.classList.toggle('dim', m !== 'stutter'); knobs.fxKRoom.el.classList.toggle('dim', m !== 'echo');
    fader.classList.toggle('dim', m !== 'blend');
    knobs.fxKBeat.el.dataset.owner = m === 'stutter' ? 'stutter' : m === 'echo' ? 'echo' : 'repeat';
    padBtns.forEach((e, i) => { const sel = padSel(PADS[i]); e.classList.toggle('sel', sel && !idleKind); const pr = sel && ctl.engaged; e.setAttribute('aria-pressed', String(pr)); e.classList.toggle('live', pr); });
    // stage HUD
    const showHud = !why && ctl.engaged && m !== 'scratch';
    hud.classList.toggle('hidden', !showHud);
    if (showHud) { hudM.textContent = modeInfo(m).label; hudD.textContent = (m === 'repeat' || m === 'stutter') ? o.division : ''; hudP.textContent = m === 'repeat' && o.percent != null ? formatPercent(o.percent) : (m === 'repeat' || m === 'stutter') ? '' : o.text; }
  }
  const unsub = ctl.onChange(() => refresh());

  // ── frame loop ───────────────────────────────────────────────────────────────────────────────────────────────────────
  let shown = false, aod = false, raf = 0, lastT = 0, lastTrack = api.host.getTrack();
  const loop = (now) => {
    if (!shown) return;
    const dt = lastT ? Math.min(0.05, Math.max(0.001, (now - lastT) / 1000)) : 0.016; lastT = now;
    const tr = api.host.getTrack();
    if (tr !== lastTrack) { lastTrack = tr; handle.onTrack(); }          // a record / tape was loaded by someone else: nothing survives it
    if (scratching) { try { api.host.scratch.move(scrAng); } catch { /* */ } }   // once a frame: a resting finger reads as a held, still record
    ctl.tick(dt, now);
    frameN++;
    if (!aod && frameN % 2 === 0) { drawStageRing(now); drawWave(); drawPad(now); drawMeter(now, dt * 2); refresh(); if (frameN % 16 === 0) refreshDeck(); }
    raf = requestAnimationFrame(loop);
  };
  const setOverlays = (v) => { ringCv.style.display = v ? '' : 'none'; if (!v) hud.classList.add('hidden'); };
  const handle = {
    controller: ctl, bus,
    onShow() { if (shown) return; shown = true; lastT = 0; ringKey = ''; padKey = ''; waveKey = ''; stopT = 0; platterOn = null; ensureAnalyser(); if (api.host.getTrack() !== lastTrack) { lastTrack = api.host.getTrack(); handle.onTrack(); } setOverlays(true); refresh(); refreshDeck(); raf = requestAnimationFrame(loop); },
    onHide() { if (!shown) return; shown = false; cancelAnimationFrame(raf); endScratch(); padPtr = null; ctl.release(); held = null; owner = null; padBtns.forEach((b) => b.classList.remove("down")); setOverlays(false); dropAnalyser(); },
    /** device mode AOD: no ring / wave / plate / meter drawing while on (the controller keeps ticking; nothing is released) */
    setAod(on) { aod = !!on; ringKey = ''; waveKey = ''; padKey = ''; screen.classList.toggle('is-aod', aod); },   // `on` here is the argument, not the listener helper
    onTrack() { ctl.onTrack(); waveKey = ''; lastDeck = ''; refreshDeck(); refresh(); },
    platter: {
      wantsPlatter: () => shown && ctl.wantsPlatter(),
      grabsPlatter: () => ctl.grabsPlatter(),
      pointerDown: (p, s, t) => ctl.pointerDown(p, s, t),
      pointerMove: (p, t) => ctl.pointerMove(p, t),
      pointerUp: () => ctl.pointerUp(),
      rateFor: (r) => ctl.rateFor(r),
    },
    unmount() {
      shown = false; cancelAnimationFrame(raf); clearTimeout(flashTimer); endScratch();
      unsub(); ctl.dispose(); dropAnalyser();
      for (const f of cleanup.splice(0)) f();
      ringCv.remove(); hud.remove(); root.replaceChildren(); root.classList.remove('fx-root');
      try { if (globalThis.__runoutFx === handle) globalThis.__runoutFx = null; } catch { /* */ }
    },
  };
  try { globalThis.__runoutFx = handle; } catch { /* test hook only */ }
  syncPlatter();
  if (ctl.mode !== 'scratch') ctl.ensureTempo();
  refresh(); refreshDeck();
  return handle;
}
