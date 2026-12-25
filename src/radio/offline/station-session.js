// ─────────────────────────────────────────────────────────────────────────────
// station-session.js — the real Session behind aiYouStation(): wires the offline adapters to the app.
//
// Session contract (stations.js): { start(), stop(), onChange(cb), state } with phase
// 'idle'|'connecting'|'playing'|'error', plus additive extras the You panel uses:
//   skip()  setBackground(bool)  voice  getView()  onEvent(cb)  usesEngine=true
// It plays through the app's existing AudioEngine (via env.aiHost, supplied by main.js), so it must NOT mute the vinyl
// bus the way a streamed station does; radio-player.js checks `usesEngine`.
//
// Calls (src/radio/call): `call` is the call sheet's door into the show: submit() a call (the clip and its transcript; a request that
// names a song or an artist in the library is matched with the app's search and queued next), cancel() it, and the ring policy
// (the station may call the listener: Settings > Radio, off by default; schedule.js ringVerdict) runs at the show's breaks.
//
// NO NETWORK: nothing in src/radio/offline touches fetch/XMLHttpRequest/WebSocket (test/radio-offline asserts it).
// All persistence is local: play history (play-history.js), station memory (core memory.js), voice choice (voice.js).
// ─────────────────────────────────────────────────────────────────────────────

import { loadMemory, saveMemory } from '../core/memory.js';
import { createOfflineContext, DEFAULT_PERSONA } from './context.js';
import { createOfflineDirector } from './director.js';
import { createTemplateWriter } from './writer.js';
import { recentLines } from '../core/memory.js';
import { createSystemVoice, webSpeechBackend, capacitorBackend, resolveCapacitorTts, loadVoicePrefs, saveVoicePrefs } from './voice.js';
import { createDuckController } from './ducking.js';
import { createShowRunner } from './show-runner.js';
import { loadHistory, saveHistory } from './play-history.js';
import { createCallQueue, ringVerdict, loadCallLog, saveCallLog } from '../call/schedule.js';
import { matchRequest, extractRequest } from '../call/request.js';
import { getCallInPlugin, phoneInCall } from '../call/native.js';
import { clipFromBlob } from '../call/capture.js';
import { loadStationSettings } from '../cloud/settings-model.js';
import { mulberry32, hashSeed } from '../core/util.js';

export const LOCATION_KEY = 'runout.radio.offline.location.v1';

/** Optional, user-entered, city-level location: {lat, lon, label?} stored locally. Never requested automatically. */
export function loadLocation(storage) {
  try {
    const j = JSON.parse(storage.getItem(LOCATION_KEY));
    if (j && Number.isFinite(j.lat) && Number.isFinite(j.lon) && Math.abs(j.lat) <= 90 && Math.abs(j.lon) <= 180) {
      // city level: round to 0.1 degree (~11 km) so a precise fix is never kept
      return { lat: Math.round(j.lat * 10) / 10, lon: Math.round(j.lon * 10) / 10, label: typeof j.label === 'string' ? j.label.slice(0, 60) : '' };
    }
  } catch { /* none */ }
  return null;
}
export function saveLocation(storage, loc) {
  try {
    if (!loc) { storage.removeItem(LOCATION_KEY); return true; }
    storage.setItem(LOCATION_KEY, JSON.stringify({ lat: loc.lat, lon: loc.lon, label: loc.label || '' }));
    return true;
  } catch { return false; }
}

const PHASE = { idle: 'idle', starting: 'connecting', playing: 'playing', error: 'error', empty: 'error' };

export function createOfflineSession(station, env = {}) {
  const host = env.aiHost;
  if (!host) throw new Error('offline You station needs env.aiHost');
  const g = (typeof window !== 'undefined' ? window : {});
  const storage = env.storage || (() => { try { return g.localStorage; } catch { return null; } })() || { getItem: () => null, setItem() {}, removeItem() {} };
  const timers = env.timers || { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t), setInterval: (f, ms) => setInterval(f, ms), clearInterval: (t) => clearInterval(t) };
  const now = env.now || (() => Date.now());

  let history = loadHistory(storage);
  let memory = loadMemory(storage, DEFAULT_PERSONA);
  const synth = env.speechSynthesis !== undefined ? env.speechSynthesis : g.speechSynthesis;
  const Utter = env.Utterance || g.SpeechSynthesisUtterance;
  const cap = env.capPlugin !== undefined ? env.capPlugin : resolveCapacitorTts(g.Capacitor);
  const voice = env.voice || createSystemVoice({
    backends: [webSpeechBackend({ synth, Utterance: Utter, timers }), capacitorBackend({ plugin: cap })],
    timers, now, prefs: loadVoicePrefs(storage),
  });
  const baseContext = createOfflineContext({
    getTracks: () => host.getTracks(), getHistory: () => history, getMemory: () => memory, getLocation: () => loadLocation(storage),
    utcOffsetMin: env.utcOffsetMin ?? null,
  });
  // The cloud stations (src/radio/cloud, You and You City) swap in their own context, director rotation and writer through `env.cloud`;
  // every one of them wraps the offline piece, which stays the fallback.
  const cloud = env.cloud || null;
  const context = cloud && cloud.wrapContext ? cloud.wrapContext(baseContext, { storage, loadLocation: () => loadLocation(storage) }) : baseContext;
  const director = createOfflineDirector({ seed: env.seed ?? 1, ...(cloud && cloud.director ? cloud.director : {}) });
  const templateWriter = createTemplateWriter({ seed: env.seed ?? 1, recentIds: () => recentLines(memory) });
  const writer = cloud && cloud.wrapWriter ? cloud.wrapWriter(templateWriter) : templateWriter;
  const duck = (() => { try { const p = host.busParam && host.busParam(); return p ? createDuckController({ param: p, now: () => host.audioNow() }) : null; } catch { return null; } })();

  let state = { phase: 'idle', error: null };
  let cb = () => {};
  const evCbs = new Set();
  const setState = (s) => { state = s; try { cb(state); } catch { /* */ } };
  const emit = (e) => {
    if (e.type === 'state') {
      const phase = PHASE[e.phase] || 'idle';
      if (phase !== state.phase || e.error !== state.error) setState({ phase, error: e.error || null, speech: e.speech });
    }
    for (const f of evCbs) { try { f(e); } catch { /* UI errors never reach the show */ } }
  };
  let voiceInit = null;
  const speechReady = () => Promise.race([voiceInit || Promise.resolve(), new Promise((r) => timers.setTimeout(r, 700))]);

  // ── calls ──
  const calls = createCallQueue();
  let callLog = loadCallLog(storage);
  let sheetOpen = false;
  let callSeq = 0;
  const callNative = env.callNative !== undefined ? env.callNative : getCallInPlugin(g);
  const ringRng = mulberry32(hashSeed(`ring|${now()}|${env.seed ?? 1}`));   // the chance a break rings: seeded, never Math.random
  const random = env.random || ringRng;
  const isHidden = env.isHidden || (() => { try { return typeof document !== 'undefined' && !!document.hidden; } catch { return false; } });
  const callMe = env.callMe || (() => { try { return loadStationSettings(storage).callMe === true; } catch { return false; } });
  async function shouldRing({ showMs, nowMs, speechOn, background }) {
    const input = { enabled: callMe(), nowMs, showStartMs: nowMs - showMs, log: callLog, background: background || isHidden(), speechOn, busy: calls.state !== 'idle' || sheetOpen, roll: random() };
    let v = ringVerdict(input);
    if (v.ok && await phoneInCall(callNative)) v = ringVerdict({ ...input, inPhoneCall: true });
    if (v.ok && isHidden()) v = { ok: false, why: 'background' };
    if (v.ok) { callLog = { ...callLog, lastRingAt: now() }; saveCallLog(storage, callLog); }
    return v.ok;
  }

  const runner = createShowRunner({
    now, timers, context, director, writer, voice, player: host, duck, seed: env.seed ?? 1, calls, shouldRing,
    getTrack: (id) => host.getTracks().find((t) => t.id === id) || null,
    getHistory: () => history, setHistory: (h) => { history = h; saveHistory(storage, h); },
    getMemory: () => memory, setMemory: (m) => { memory = m; saveMemory(storage, m); },
    utcOffsetMin: env.utcOffsetMin ?? null, emit, speechReady,
  });

  return {
    usesEngine: true,
    onChange(fn) { cb = fn; },
    onEvent(fn) { evCbs.add(fn); return () => evCbs.delete(fn); },
    get state() { return state; },
    get voice() { return voice; },
    get runner() { return runner; },
    getView: () => ({ phase: runner.phase, current: runner.current, speech: runner.state.speech, speechAvailable: voice.available, engine: voice.backendName }),
    async start() {
      setState({ phase: 'connecting', error: null });
      voiceInit = voice.init().then((r) => { try { return r; } catch { return null; } }).catch(() => null);
      runner.start();
    },
    stop() { runner.stop(); },
    abandon() { runner.abandon(); }, // the user started their own track on the shared engine: leave the deck alone
    skip() { runner.skip(); },
    setBackground(b) { runner.setBackground(b); },
    saveVoices() { saveVoicePrefs(storage, voice.hosts()); runner.voiceChanged(); },
    setLocation(loc) { return saveLocation(storage, loc); },
    getLocation: () => loadLocation(storage),
    /** The call sheet's door into the show (src/radio/call/sheet.js). */
    call: {
      get state() { return runner.callState; },
      get pending() { const c = runner.pendingCall; return c ? { id: c.id, request: c.request || null } : null; },
      plugin: callNative,
      canClip: !!(host.audioContext),
      setSheetOpen(b) { sheetOpen = !!b; },
      /** duck the music while the listener talks; -> release() */
      holdForRecording() { const h = duck ? duck.hold('call-rec') : null; return () => { if (duck && h) duck.release(h); }; },
      /** recorded Blob -> a clip ready for air (trimmed, level-matched, at most 20 s), or null */
      async makeClip(blob) { try { return await clipFromBlob(blob, host.audioContext ? host.audioContext() : null); } catch { return null; } },
      /** What would this transcript request? (the sheet shows it before sending) */
      match(transcript) { try { return matchRequest(transcript, host.getTracks(), { avoidIds: runner.playedIds.slice(-20) }); } catch { return null; } },
      /**
       * Put a call on air. { transcript, clip|null, direction: 'in'|'out', question?, airNow? } -> { ok, id, request, asked, replaced }
       * The request (if the words name a song or artist in the library) becomes the next song.
       */
      submit({ transcript = '', clip = null, direction = 'in', question = '', airNow = false } = {}) {
        const text = String(transcript || '').replace(/\s+/g, ' ').trim().slice(0, 600);
        if (!text && !clip) return { ok: false, id: null, request: null, asked: null, replaced: false };
        const request = text ? this.match(text) : null;
        const ask = !request && text ? extractRequest(text) : null;
        const asked = ask ? ask.tokens.join(' ').slice(0, 80) : null;
        const id = `c${now().toString(36)}${(++callSeq).toString(36)}`;
        const r = runner.takeCall({ id, transcript: text, clip, request: request ? { trackId: request.trackId, title: request.title, artist: request.artist } : null, asked, direction: direction === 'out' ? 'out' : 'in', question: String(question || '').slice(0, 140) }, { airNow });
        if (r.ok && direction !== 'out') { callLog = { ...callLog, lastCallInAt: now() }; saveCallLog(storage, callLog); }
        return { ok: r.ok, id: r.ok ? id : null, request: r.ok ? request : null, asked: r.ok ? asked : null, replaced: !!r.replaced };
      },
      cancel(id) { return runner.cancelCall(id); },
    },
  };
}
