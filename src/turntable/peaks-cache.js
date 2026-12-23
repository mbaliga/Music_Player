// peaks-cache.js — every album track's REAL waveform on the disc, not only the one that is playing.
//
// The spiral (spiral.js) draws one band per album track. Until now only the decoded track had its own min/max peaks; every other band was a
// quiet placeholder texture, and a track that arrived through a gapless join was drawn from the RMS envelope (a mirrored one-sided shape).
// The owner's brief: "the lines on the disc that represent the music being played are of variable thickness to show the actual music".
//
// A profile is a fixed-resolution min/max summary of a track (PROFILE_BINS bins, raw sample values, plus its peak). It is made once from the
// decoded PCM (whenever the app decodes a track anyway: the current load, the gapless decode-ahead, or the idle back-fill below) and
// resampled into whatever bin range the track's band has on the current record. Profiles are small (2 x 2048 floats = 16 KB), so a
// session keeps up to MAX_ENTRIES of them in memory (LRU by track id). Pure apart from the optional back-fill scheduler.

export const PROFILE_BINS = 2048;
export const MAX_ENTRIES = 240;              // ~3.8 MB worst case
const MAX_PER_BIN = 512;                     // like spiral.computePeaks: long files look at <= 512 samples per bin

/** Build a profile from `frames` mono samples (getSample(i)). */
export function makeProfile(getSample, frames, bins = PROFILE_BINS) {
  const hi = new Float32Array(bins), lo = new Float32Array(bins);
  let pk = 1e-6;
  if (!(frames > 0)) return { bins, hi, lo, pk, frames: 0 };
  for (let k = 0; k < bins; k++) {
    const a = Math.floor(k * frames / bins), b = Math.max(a + 1, Math.floor((k + 1) * frames / bins));
    const step = Math.max(1, Math.floor((b - a) / MAX_PER_BIN));
    let h = 0, l = 0;
    for (let j = a; j < b && j < frames; j += step) { const v = getSample(j); if (v > h) h = v; if (v < l) l = v; }
    hi[k] = h; lo[k] = l;
    if (h > pk) pk = h; if (-l > pk) pk = -l;
  }
  return { bins, hi, lo, pk, frames };
}

/** Build a profile from decoded channels ([L] or [L, R]). */
export function profileFromChannels(channels, frames, bins = PROFILE_BINS) {
  const L = channels && channels[0], R = channels && channels[1];
  if (!L) return null;
  const get = R ? (i) => (L[i] + R[i]) * 0.5 : (i) => L[i];
  return makeProfile(get, Math.min(frames, L.length), bins);
}

/**
 * Write a profile into the spiral's env bins [i0, i1] (inclusive): each env bin takes the max / min of the profile bins it covers, then the
 * same normalisation and pow .8 shaping as spiral.computePeaks (so a cached band looks exactly like a freshly decoded one).
 */
export function applyProfile(env, prof, i0, i1) {
  const n = i1 - i0 + 1;
  if (!prof || n <= 0) return false;
  const B = prof.bins, pk = prof.pk > 1e-6 ? prof.pk : 1e-6;
  for (let k = 0; k < n; k++) {
    const a = Math.floor(k * B / n), b = Math.max(a + 1, Math.floor((k + 1) * B / n));
    let h = 0, l = 0;
    for (let j = a; j < b && j < B; j++) { if (prof.hi[j] > h) h = prof.hi[j]; if (prof.lo[j] < l) l = prof.lo[j]; }
    env.hi[i0 + k] = Math.pow(Math.min(1, h / pk), 0.8);
    env.lo[i0 + k] = -Math.pow(Math.min(1, -l / pk), 0.8);
  }
  return true;
}

/** A small LRU keyed by track id. */
export function createPeaksCache(max = MAX_ENTRIES) {
  const m = new Map();
  return {
    get(id) { if (id == null || !m.has(id)) return null; const v = m.get(id); m.delete(id); m.set(id, v); return v; },
    has(id) { return id != null && m.has(id); },
    set(id, prof) {
      if (id == null || !prof) return;
      if (m.has(id)) m.delete(id);
      m.set(id, prof);
      while (m.size > max) m.delete(m.keys().next().value);
    },
    clear() { m.clear(); },
    get size() { return m.size; },
  };
}

/**
 * Idle back-fill: decode the album's other tracks one at a time, ONLY to make their profiles, and drop the PCM straight away.
 * `items` = [{ id, file, dur }], `decode(item)` -> { channels, frames } (may throw), `onProfile(id)` after each new profile.
 * Skips: items already cached, items without a file, items marked bad, items longer than `maxSec` (they play windowed; their envelope fills
 * the band while they play). `shouldPause()` is asked before each decode (lock / AOD / radio / a newer album) and ends the run.
 * Returns a cancel function. Sequential on purpose: one decode in memory at a time, and a gap of `gapMs` between decodes so playback
 * and gestures keep the main thread.
 */
export function backfillProfiles({ items, cache, decode, onProfile, shouldPause = () => false, maxSec = 900, gapMs = 250, idle = defaultIdle }) {
  let cancelled = false;
  const todo = (items || []).filter((it) => it && it.id != null && it.file && !it.bad && !cache.has(it.id) && !(Number.isFinite(it.dur) && it.dur > maxSec));
  const run = async () => {
    for (const it of todo) {
      if (cancelled || shouldPause()) return;
      await idle(gapMs);
      if (cancelled || shouldPause() || cache.has(it.id)) continue;
      let d = null;
      try { d = await decode(it); } catch { d = null; }
      if (cancelled) return;
      if (!d || !d.channels) continue;
      const prof = profileFromChannels(d.channels, d.frames);
      d.channels = null;
      if (prof) { cache.set(it.id, prof); try { onProfile && onProfile(it.id); } catch { /* */ } }
    }
  };
  const done = run();
  return { cancel() { cancelled = true; }, done };
}

function defaultIdle(ms) {
  return new Promise((res) => {
    const ric = typeof globalThis.requestIdleCallback === 'function' ? globalThis.requestIdleCallback : null;
    setTimeout(() => (ric ? ric(() => res(), { timeout: 1000 }) : res()), ms);
  });
}
