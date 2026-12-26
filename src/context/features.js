// features.js — what "Right now" knows about each song: tempo (bpm, with the detector's confidence) and energy (0..1). Measured from the
// decoded audio whenever the app decodes a song anyway (playing it, the gapless decode-ahead, the disc's waveform back-fill), and by
// "learn my music while charging" (analyseWhileCharging below). Stored per track id in localStorage (about 40 bytes a song).
// A song never decoded gets a GUESS from its genre words (marked guessed, weighed less by rules.js).

import { estimateTempo } from '../fx/tempo.js';

export const FEATURES_KEY = 'runout.features.v1';
const SEGMENT_SEC = 45;                // tempo and loudness from up to 45 s taken from the middle of the song (intros mislead)

/** Pure: features from decoded PCM. */
export function featuresFromPcm(channels, frames, sampleRate) {
  const L = channels && channels[0];
  if (!L || !(frames > 0) || !(sampleRate > 0)) return null;
  const R = channels[1] || null;
  const span = Math.min(frames, Math.round(SEGMENT_SEC * sampleRate));
  const start = Math.max(0, Math.round((frames - span) / 2));
  const m = new Float32Array(span);
  let sq = 0, peakish = 0;
  for (let i = 0; i < span; i++) {
    const v = R ? (L[start + i] + R[start + i]) * 0.5 : L[start + i];
    m[i] = v; sq += v * v;
    const a = Math.abs(v); if (a > peakish) peakish = a;
  }
  const rms = Math.sqrt(sq / span);
  const db = 20 * Math.log10(rms + 1e-9);                       // typical mastered pop: -14..-8 dBFS; quiet classical: -30..-20
  const loud = Math.max(0, Math.min(1, (db + 30) / 22));
  const t = estimateTempo([m], span, sampleRate) || null;
  const bpm = t && t.bpm > 0 ? Math.round(t.bpm * 10) / 10 : 0;
  const conf = t ? t.confidence : 0;
  const pace = bpm > 0 && conf >= 0.15 ? Math.max(0, Math.min(1, (bpm - 70) / 90)) : 0.4;
  const crest = peakish > 0 ? rms / peakish : 0;                 // dense, compressed music has a high rms / peak ratio
  const dense = Math.max(0, Math.min(1, (crest - 0.08) / 0.25));
  const energy = Math.round((0.55 * loud + 0.3 * pace + 0.15 * dense) * 100) / 100;
  return { bpm, conf: Math.round(conf * 100) / 100, energy };
}

const LOW = /(ambient|classical|piano|acoustic|folk|jazz|lo-?fi|chill|sleep|meditat|new age|soundtrack|score|ballad|bossa|lullab|devotional|bhajan|ghazal|carnatic|hindustani)/i;
const HIGH = /(dance|edm|electro|house|techno|trance|drum|bass|dubstep|hardstyle|metal|punk|rock|hip ?hop|rap|trap|grime|reggaeton|disco|funk|workout|bhangra)/i;
/** Pure: a guess from the genre (and album / title words). Marked guessed. */
export function guessFeatures(track) {
  const words = `${track.genre || ''} ${track.album || ''} ${track.title || ''}`;
  const lo = LOW.test(words), hi = HIGH.test(words);
  const energy = hi && !lo ? 0.72 : lo && !hi ? 0.3 : 0.5;
  return { bpm: 0, conf: 0, energy, guessed: true };
}

/** store: { get(id), set(id, f), has(id), size } in a storage (localStorage-like). Writes are batched. */
export function createFeatureStore(storage = (typeof localStorage !== 'undefined' ? localStorage : null), { flushMs = 2000 } = {}) {
  let mem = null, timer = 0;
  const load = () => { if (mem) return mem; try { mem = JSON.parse(storage?.getItem(FEATURES_KEY) || '{}') || {}; } catch { mem = {}; } return mem; };
  const flush = () => { timer = 0; try { storage?.setItem(FEATURES_KEY, JSON.stringify(mem)); } catch { /* full: kept for the session */ } };
  return {
    get(id) { const v = load()[id]; return v ? { bpm: v[0], conf: v[1], energy: v[2] } : null; },
    has(id) { return id != null && !!load()[id]; },
    set(id, f) {
      if (id == null || !f) return;
      load()[id] = [f.bpm, f.conf, f.energy];
      if (!timer) timer = flushMs > 0 ? setTimeout(flush, flushMs) : (flush(), 0);
    },
    get size() { return Object.keys(load()).length; },
    flush,
  };
}

/** features for a track: measured if known, else a guess */
export const featuresOf = (store) => (t) => (t && store.get(t.id)) || guessFeatures(t || {});

/**
 * "Learn my music while charging": decode songs that have no features yet, one at a time, only while `shouldRun()` (charging, the app on
 * screen, nothing else decoding). Returns { cancel, done }. `decode(track)` -> { channels, frames, sampleRate }.
 */
export function analyseLibrary({ tracks, store, decode, shouldRun, onEach, maxSec = 600, gap = (ms) => new Promise((r) => setTimeout(r, ms)), gapMs = 400 }) {
  let cancelled = false;
  const todo = (tracks || []).filter((t) => t && t.id != null && t.file && !store.has(t.id) && !(Number(t.durationSec) > maxSec));
  const done = (async () => {
    let n = 0;
    for (const t of todo) {
      if (cancelled || !shouldRun()) break;
      await gap(gapMs);
      if (cancelled || !shouldRun()) break;
      let d = null;
      try { d = await decode(t); } catch { d = null; }
      if (cancelled) break;
      if (!d || !d.channels) continue;
      const f = featuresFromPcm(d.channels, d.frames, d.sampleRate);
      d.channels = null;
      if (f) { store.set(t.id, f); n++; try { onEach && onEach(t, n, todo.length); } catch { /* */ } }
    }
    return n;
  })();
  return { cancel() { cancelled = true; }, done, total: todo.length };
}
