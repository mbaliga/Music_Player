import test from 'node:test';
import assert from 'node:assert/strict';
import { makeProfile, profileFromChannels, applyProfile, createPeaksCache, backfillProfiles, PROFILE_BINS } from '../src/turntable/peaks-cache.js';
import { makeEnv, computePeaks, binRange } from '../src/turntable/spiral.js';

const tone = (frames, f) => (i) => Math.sin(i * f) * (i < frames / 2 ? 0.2 : 0.9);   // quiet first half, loud second half

test('profile keeps the real shape: a quiet half and a loud half', () => {
  const p = makeProfile(tone(48000, 0.05), 48000);
  assert.equal(p.bins, PROFILE_BINS);
  const firstMax = Math.max(...p.hi.slice(0, PROFILE_BINS / 2 - 2)), lastMax = Math.max(...p.hi.slice(PROFILE_BINS / 2 + 2));
  assert.ok(firstMax > 0.15 && firstMax < 0.25, `quiet half ${firstMax}`);
  assert.ok(lastMax > 0.85, `loud half ${lastMax}`);
  assert.ok(p.pk > 0.85 && p.pk <= 0.9 + 1e-6);
});

test('applyProfile matches computePeaks on the same audio within a small tolerance', () => {
  const frames = 96000, get = tone(frames, 0.9);
  const [i0, i1] = binRange(0.2, 0.45);
  const a = makeEnv(), b = makeEnv();
  computePeaks(a, get, frames, i0, i1);
  applyProfile(b, makeProfile(get, frames), i0, i1);
  // the profile is coarser (2048 bins) than a wide band, so only the bins straddling the quiet/loud step may differ
  let off = 0;
  for (let i = i0; i <= i1; i++) if (Math.abs(a.hi[i] - b.hi[i]) > 0.08 || Math.abs(a.lo[i] - b.lo[i]) > 0.08) off++;
  assert.ok(off <= 4, `bins that differ: ${off}`);
  // outside the band nothing was written
  assert.equal(b.hi[i0 - 1], 0); assert.equal(b.hi[i1 + 1], 0);
});

test('profileFromChannels mixes stereo to mono and refuses no channels', () => {
  const L = new Float32Array(1000).fill(0.5), R = new Float32Array(1000).fill(-0.5);
  const p = profileFromChannels([L, R], 1000);
  assert.ok(p.hi.every((v) => v === 0) && p.lo.every((v) => v === 0));   // L + R cancel
  assert.equal(profileFromChannels(null, 10), null);
});

test('cache is an LRU keyed by track id', () => {
  const c = createPeaksCache(2);
  c.set('a', { bins: 1 }); c.set('b', { bins: 1 });
  c.get('a');                 // a is now newest
  c.set('c', { bins: 1 });    // evicts b
  assert.ok(c.has('a') && c.has('c') && !c.has('b'));
  assert.equal(c.get(null), null);
  c.set(null, { bins: 1 }); assert.equal(c.size, 2);
});

test('backfill decodes only what it needs, one at a time, and stops when asked', async () => {
  const cache = createPeaksCache();
  cache.set('t1', makeProfile(() => 0.5, 10));
  const decoded = [], seen = [];
  let live = 0, peak = 0;
  const items = [
    { id: 't1', file: {}, dur: 100 },          // cached already
    { id: 't2', file: {}, dur: 100 },
    { id: 't3', file: null, dur: 100 },        // no file
    { id: 't4', file: {}, dur: 100, bad: true },
    { id: 't5', file: {}, dur: 2000 },          // too long
    { id: 't6', file: {}, dur: 100 },
  ];
  const { done } = backfillProfiles({
    items, cache, maxSec: 900, idle: async () => {},
    decode: async (it) => { live++; peak = Math.max(peak, live); decoded.push(it.id); await null; live--; return { channels: [new Float32Array(100).fill(0.3)], frames: 100 }; },
    onProfile: (id) => seen.push(id),
  });
  await done;
  assert.deepEqual(decoded, ['t2', 't6']);
  assert.deepEqual(seen, ['t2', 't6']);
  assert.equal(peak, 1);
  assert.ok(cache.has('t2') && cache.has('t6'));

  // shouldPause ends the run before the next decode; a decode error is skipped, not fatal
  const c2 = createPeaksCache(); let n = 0;
  const r = backfillProfiles({
    items: [{ id: 'x', file: {} }, { id: 'y', file: {} }, { id: 'z', file: {} }], cache: c2, idle: async () => {},
    decode: async (it) => { n++; if (it.id === 'x') throw new Error('bad'); return { channels: [new Float32Array(10)], frames: 10 }; },
    shouldPause: () => c2.has('y'),
  });
  await r.done;
  assert.equal(n, 2); assert.ok(!c2.has('x') && c2.has('y') && !c2.has('z'));
});

test('cancel stops a running back-fill', async () => {
  const cache = createPeaksCache(); let n = 0; let r;
  r = backfillProfiles({ items: [{ id: 'a', file: {} }, { id: 'b', file: {} }], cache, idle: async () => {},
    decode: async () => { n++; r.cancel(); return { channels: [new Float32Array(10)], frames: 10 }; } });
  await r.done;
  assert.equal(n, 1); assert.equal(cache.size, 0);
});
