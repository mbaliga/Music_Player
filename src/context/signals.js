// signals.js — the phone and body readings "Right now" uses, from the native DeviceSignals plugin (Android app) with web fallbacks.
//
//   const sig = createSignals({ plugin, win });  await sig.snapshot();  sig.start(); sig.stop();  await sig.request('activity'|'health')
//
// Native (native/android-signals/DeviceSignalsPlugin.java): battery, the audio output (headphones / Bluetooth / speaker), the step
// detector's live cadence (needs the Physical activity permission), and from Health Connect (Android 14+) the latest heart rate and
// today's steps (needs Health Connect's read permissions). Web: the Battery Status API and the motion sensor while the app is on screen.
// Everything is optional: a missing reading is null, never a guess.

import { createCadence } from './cadence.js';

export function getSignalsPlugin(win = typeof window !== 'undefined' ? window : null) {
  try {
    const cap = win && win.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    return (cap.Plugins && cap.Plugins.DeviceSignals) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('DeviceSignals') : null);
  } catch { return null; }
}

export function createSignals({ plugin = getSignalsPlugin(), win = typeof window !== 'undefined' ? window : null, now = () => Date.now() } = {}) {
  const cad = createCadence();
  let motionOn = false, started = false;
  const onMotion = (e) => {
    const a = e && (e.accelerationIncludingGravity || e.acceleration);
    if (!a || !Number.isFinite(a.x)) return;
    cad.push(now(), Math.hypot(a.x, a.y || 0, a.z || 0));
  };
  const startMotion = () => { if (motionOn || !win || typeof win.addEventListener !== 'function' || !('DeviceMotionEvent' in win)) return; win.addEventListener('devicemotion', onMotion); motionOn = true; };
  const stopMotion = () => { if (!motionOn) return; win.removeEventListener('devicemotion', onMotion); motionOn = false; cad.reset(); };

  async function webBattery() {
    try {
      const nav = win && win.navigator;
      if (!nav || typeof nav.getBattery !== 'function') return null;
      const b = await nav.getBattery();
      return { level: b.level, charging: !!b.charging };
    } catch { return null; }
  }

  const api = {
    get native() { return !!plugin; },
    async snapshot() {
      const out = { now: now(), battery: null, output: null, cadence: null, heartRate: null, stepsToday: null, health: 'unavailable', activity: 'unavailable' };
      if (plugin) {
        try {
          const s = await plugin.getSnapshot();
          if (s) {
            if (s.battery && Number.isFinite(s.battery.level)) out.battery = { level: Math.max(0, Math.min(1, s.battery.level)), charging: !!s.battery.charging };
            if (['headphones', 'bluetooth', 'speaker'].includes(s.output)) out.output = s.output;
            if (Number.isFinite(s.cadence) && s.cadence > 0) out.cadence = s.cadence;
            if (s.heartRate && Number.isFinite(s.heartRate.bpm)) out.heartRate = { bpm: s.heartRate.bpm, ageSec: Number(s.heartRate.ageSec) || 0 };
            if (Number.isFinite(s.stepsToday)) out.stepsToday = s.stepsToday;
            if (s.health) out.health = s.health;
            if (s.activity) out.activity = s.activity;
          }
        } catch { /* the plugin failed: keep the web readings */ }
      }
      if (!out.battery) out.battery = await webBattery();
      if (out.cadence == null && motionOn) out.cadence = cad.spm(now());
      return out;
    },
    /** start live readings (the step sensor, or the motion fallback while on screen) */
    start() {
      if (started) return; started = true;
      if (plugin) { try { const p = plugin.startCadence(); if (p && p.catch) p.catch(() => startMotion()); } catch { startMotion(); } }
      else startMotion();
    },
    stop() {
      if (!started) return; started = false;
      if (plugin) { try { const p = plugin.stopCadence(); if (p && p.catch) p.catch(() => {}); } catch { /* */ } }
      stopMotion();
    },
    /** ask for a permission: 'activity' (live steps) or 'health' (Health Connect heart rate and steps). Resolves to the new state. */
    async request(kind) {
      if (!plugin) return 'unavailable';
      try {
        const r = kind === 'health' ? await plugin.requestHealth() : await plugin.requestActivity();
        return (r && r.state) || 'denied';
      } catch { return 'denied'; }
    },
    /** open Health Connect's own settings (where the listener can review or remove the access) */
    async openHealthSettings() { if (plugin && plugin.openHealthSettings) { try { await plugin.openHealthSettings(); return true; } catch { /* */ } } return false; },
  };
  return api;
}
