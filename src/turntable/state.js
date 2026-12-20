// state.js — the player's state machine as a PURE reducer: reduce(state, action) -> { state, effects }.
//
// Fields (the handoff's): playing / starting / dragging / dep (arm deploy 0..1) / armS (arm position 0..1 along the chord) /
// frozenS (playhead while stopped) / z, zT, zGest (zoom + target + gesture-driven) / focus, fTarget (library cover focus).
//
// Rules (handoff section 1, rule 5-7):
//   * ONE toggle: Play when idle, Stop when playing or starting. The disc never leaves the platter.
//   * Stop freezes the disc / waveform / dots at the playhead (frozenS); the arm slides back along the rail (armS -> 0) and THEN
//     folds into the slot (dep -> 0). Play lowers the arm (dep -> 1) and audio begins when it is down; it RESUMES at frozenS and
//     restarts from 0 when the record had finished (frozenS > FINISHED).
//   * Pressing Play while the arm is still retracting resumes at frozenS (where it stopped), not wherever the arm happens to be.
//   * The arm lowers only while the player is in view (z < ARM_Z): playing a track from the library waits for the zoom-in.
//
// Effects are plain tags the glue acts on: 'beginAudio' (arm is down: open the bus), 'silence' (lift: bus off), 'focusSettled',
// 'recordOut' (the record now on the platter becomes the outgoing one: the stage snapshots its grooves + label), 'recordPlaced'.
//
// RECORD CHANGE (the owner's spec: "the disc must be placed onto the mat, not dissolve in / out"; "play sequence is arm moves away, disc
// is placed, then the arm moves across to play"). `swap` is null, or { ph, t, ready, id }:
//   park  the arm lifts and folds home into its slot (dep -> 0 in SWAP.PARK_S; armS rides home with the carriage)   [skipped if parked]
//   off   the old record lifts off the mat and slides away (recordLook: height + slide), SWAP.OFF_S
//   wait  the mat is bare until the new record is decoded ('recordReady' with the newest id; a failed load sends it too: the old one returns)
//   on    the new record is lowered onto the mat with a small settle, SWAP.ON_S
// Only then may the arm deploy (fast: SWAP.DEPLOY_S) if Play was asked for meanwhile ('play' / 'toggle' set starting as usual).
// A newer 'changeRecord' mid-sequence keeps the outgoing record leaving and waits for the newest; one during 'on' lifts that record
// off again (jump to the newest). 'changeRecord' with instant (reduced motion, hidden stage, AOD) skips it all: arm home, no swap.
export const FINISHED = 0.985;
export const ARM_Z = 0.3;
export const DEPLOY_S = 1.1;       // seconds for the arm to lower / fold
export const RETRACT_RATE = 1.1;   // armS decay: dt * RETRACT_RATE * (.4 + armS)
export const FOCUS_RATE = 11;
export const NONE = Object.freeze([]);
/** record change timings (seconds) and looks. Total with the arm out and Play asked: ~0.21 + 0.36 + 0.46 + 0.38 = ~1.4 s */
export const SWAP = Object.freeze({
  PARK_S: 0.3,      // dep 1 -> 0 while parking (the arm lifts and folds home)
  PARK_CLEAR: 0.3,  // dep below which the stylus is off the record: the old record may lift
  OFF_S: 0.36,      // old record: lift (first 35 %) then slide away
  ON_S: 0.46,       // new record: lowered onto the mat, the last SETTLE of it a small settle
  SETTLE: 0.24,
  SQUASH: 0.18,     // settle depth (in height units: scale 1 - LIFT * SQUASH * ...)
  DEPLOY_S: 0.38,   // the arm swings across after a change (faster than a plain Play)
  LIFT: 0.07,       // scale gained per unit of height (the height cue; shadows grow with it)
});

export function createPlayer() {
  return {
    playing: false, starting: false, dragging: false, wasPlaying: false,
    dep: 0, armS: 0, frozenS: 0, pendStart: 0,
    z: 0, zT: 0, zGest: false, focus: 0, fTarget: 0, focusDrag: false,
    swap: null, fastArm: false,
  };
}

const out = (state, ...effects) => ({ state, effects: effects.length ? effects : NONE });

/** the playhead the display/spiral/arm should show right now (0..1) */
export function playheadS(st, posS) {
  if (st.dragging || st.starting) return st.armS;
  return st.playing ? posS : st.frozenS;
}
/** does anything move? (the rAF loop runs only while this is true) */
export function needsFrame(st, eps = 0.0005) {
  return !!st.swap || st.playing || st.starting || st.dragging || st.armS > eps || st.dep > 0.001 || st.z !== st.zT || st.focus !== st.fTarget;
}

export function reduce(st, a) {
  switch (a.type) {
    case 'toggle': {
      if (st.playing || st.starting) return reduce(st, { type: 'stop', s: a.s });
      const s0 = st.frozenS > FINISHED ? 0 : st.frozenS;
      return out({ ...st, starting: true, playing: false, pendStart: s0 });
    }
    case 'play': {   // start at s (a library track pick, album next/prev, a finished-record restart)
      return out({ ...st, starting: true, playing: false, dragging: false, pendStart: clamp01(a.s ?? 0), frozenS: clamp01(a.s ?? 0) });
    }
    case 'audioBegan':
      return out({ ...st, starting: false, playing: true });
    case 'stop': {
      const frozen = st.playing ? clamp01(a.s ?? st.armS) : st.starting ? st.pendStart : st.armS;
      return out({ ...st, playing: false, starting: false, dragging: false, frozenS: frozen }, 'silence');
    }
    case 'finished':
      return out({ ...st, playing: false, starting: false, frozenS: 1 }, 'silence');
    case 'dragStart': {
      if (st.dep < 0.99 || st.dragging || st.swap) return out(st);
      const s = st.playing ? clamp01(a.s ?? st.armS) : st.armS;
      return out({ ...st, dragging: true, wasPlaying: st.playing || st.starting, playing: false, starting: false, armS: s, frozenS: s }, 'silence');
    }
    case 'dragMove':
      return st.dragging ? out({ ...st, armS: clamp01(a.s), frozenS: clamp01(a.s) }) : out(st);
    case 'dragEnd': {
      if (!st.dragging) return out(st);
      const s = clamp01(a.s ?? st.armS);
      if (s > 0.01 || st.wasPlaying) return out({ ...st, dragging: false, starting: true, pendStart: s, armS: s, frozenS: s });
      return out({ ...st, dragging: false, wasPlaying: false, armS: s, frozenS: s });
    }
    case 'changeRecord': {
      const wasLive = st.playing || st.starting || st.dragging;
      const base = { ...st, playing: false, starting: false, dragging: false, wasPlaying: false, frozenS: 0, pendStart: 0 };
      const fx = wasLive ? ['silence'] : [];
      if (a.instant) return out({ ...base, swap: null, fastArm: false, dep: 0, armS: 0 }, ...fx);   // reduced motion / hidden: no choreography
      const id = a.id ?? ((st.swap ? st.swap.id : 0) + 1);
      if (st.swap && st.swap.ph !== 'on') return out({ ...base, fastArm: true, swap: { ...st.swap, ready: false, id } }, ...fx);   // the old record keeps leaving
      // a fresh change, or one while the previous new record is still being lowered: the record now showing becomes the outgoing one
      return out({ ...base, fastArm: true, swap: { ph: base.dep > 0.001 ? 'park' : 'off', t: 0, ready: false, id } }, ...fx, 'recordOut');
    }
    case 'recordReady':
      if (!st.swap || st.swap.ready || (a.id != null && a.id !== st.swap.id)) return out(st);   // a stale load (a newer change is pending) is ignored
      return out({ ...st, swap: { ...st.swap, ready: true } });
    case 'zoomTo': return out({ ...st, zT: clamp01(a.z), zGest: false });
    case 'pinchStart': return out({ ...st, zGest: true, zT: st.z });
    case 'pinchMove': return out({ ...st, z: clamp01(a.z), zT: clamp01(a.z) });
    case 'pinchEnd': return out({ ...st, zGest: false, zT: a.settle ? 1 : 0 });
    case 'setZ': return out({ ...st, z: clamp01(a.z), zT: clamp01(a.z), zGest: false });
    case 'focusTo': return out({ ...st, fTarget: a.index, focusDrag: false });
    case 'focusDrag': return out({ ...st, focus: a.value, fTarget: a.value, focusDrag: true });
    case 'focusSet': return out({ ...st, focus: a.index, fTarget: a.index, focusDrag: false });
    case 'tick': return tick(st, a);
    default: return out(st);
  }
}

function tick(st, { dt, posS = 0, easeZ, reduced = false }) {
  const n = { ...st };
  const fx = [];
  if (!n.zGest && n.z !== n.zT) n.z = easeZ ? easeZ(n.z, n.zT, dt, reduced) : n.zT;
  if (!n.focusDrag && n.fTarget !== n.focus) {
    n.focus += (n.fTarget - n.focus) * Math.min(1, dt * FOCUS_RATE * (reduced ? 2.5 : 1));
    if (Math.abs(n.fTarget - n.focus) < 0.003) { n.focus = n.fTarget; fx.push('focusSettled'); }
  }
  if (n.swap) stepSwap(n, dt, fx);
  const blocked = !!n.swap;   // a record change owns the arm: it parks, and may not deploy before the new record is down
  const wantOut = !blocked && (n.playing || n.dragging || (n.starting && n.z < ARM_Z));
  if (n.dragging) { /* armS is driven by the pointer */ }
  else if (n.playing) n.armS = clamp01(posS);
  else if (blocked && n.dep > 0) { /* parking: the carriage carries the arm home (armPose eases qx to QPARK with dep) */ }
  else if (n.starting) n.armS = n.pendStart;
  else if (n.armS > 0.0005) n.armS = Math.max(0, n.armS - dt * RETRACT_RATE * (0.4 + n.armS));
  else n.armS = 0;
  if (blocked) { if (n.dep > 0) { n.dep = Math.max(0, n.dep - dt / SWAP.PARK_S); if (n.dep === 0) n.armS = n.starting ? n.pendStart : 0; } }
  else if (wantOut) n.dep = Math.min(1, n.dep + dt / (n.fastArm ? SWAP.DEPLOY_S : DEPLOY_S));
  else if (n.armS <= 0) n.dep = Math.max(0, n.dep - dt / DEPLOY_S);
  if (n.fastArm && (n.dep >= 1 || (!blocked && !n.starting))) n.fastArm = false;
  if (n.starting && n.dep >= 1 && !blocked) fx.push('beginAudio');
  // an unchanged state keeps its identity, so the caller can tell "nothing moved" with ===
  let same = true;
  for (const k in n) if (n[k] !== st[k]) { same = false; break; }
  return fx.length ? { state: same ? st : n, effects: fx } : { state: same ? st : n, effects: NONE };
}

/** advance the record change one tick (mutates the fresh copy n made by tick) */
function stepSwap(n, dt, fx) {
  let w = n.swap;
  if (w.ph === 'park') { if (n.dep <= SWAP.PARK_CLEAR) w = { ...w, ph: 'off', t: 0 }; }
  else if (w.ph === 'off') { const t = w.t + dt; w = t >= SWAP.OFF_S ? { ...w, ph: 'wait', t: 0 } : { ...w, t }; }
  else if (w.ph === 'on') { const t = w.t + dt; if (t >= SWAP.ON_S) { n.swap = null; fx.push('recordPlaced'); return; } w = { ...w, t }; }
  if (w.ph === 'wait' && w.ready) w = { ...w, ph: 'on', t: 0 };
  n.swap = w;
}

/**
 * What the platter shows during a record change (pure; drawn by stage.js):
 *   out: the outgoing record { h: height 0..1 (scale 1 + LIFT * h, shadow), slide: 0..1 of the way off } | null
 *   inn: the record on the platter { h (a small negative dip = the settle), drop: 0..1 of the approach offset left } | null (bare mat)
 */
const RESTING = Object.freeze({ out: null, inn: Object.freeze({ h: 0, drop: 0 }) });
export function recordLook(sw) {
  if (!sw) return RESTING;
  if (sw.ph === 'park') return { out: { h: 0, slide: 0 }, inn: null };
  if (sw.ph === 'off') { const u = clamp01(sw.t / SWAP.OFF_S); return { out: { h: easeS(clamp01(u / 0.35)), slide: easeS(clamp01((u - 0.2) / 0.8)) }, inn: null }; }
  if (sw.ph === 'wait') return { out: null, inn: null };
  const u = clamp01(sw.t / SWAP.ON_S), a = 1 - SWAP.SETTLE;
  if (u < a) { const e = easeS(u / a); return { out: null, inn: { h: 1 - e, drop: 1 - e } }; }
  return { out: null, inn: { h: -SWAP.SQUASH * Math.sin(Math.PI * (u - a) / SWAP.SETTLE), drop: 0 } };
}
const easeS = (d) => d * d * (3 - 2 * d);

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
