import test from 'node:test';
import assert from 'node:assert/strict';
import { targetFor, activityOf, bpmDistance, scoreTrack, pickQueue, targetChanged, daypart } from '../src/context/rules.js';
import { featuresFromPcm, guessFeatures, createFeatureStore, featuresOf, analyseLibrary } from '../src/context/features.js';
import { createCadence } from '../src/context/cadence.js';
import { createSignals } from '../src/context/signals.js';

const at = (h) => new Date(2026, 11, 21, h, 0, 0).getTime();

test('daypart and activity', () => {
  assert.equal(daypart(at(7)), 'morning'); assert.equal(daypart(at(13)), 'day'); assert.equal(daypart(at(19)), 'evening'); assert.equal(daypart(at(2)), 'night');
  assert.equal(activityOf(null), 'still'); assert.equal(activityOf(30), 'still'); assert.equal(activityOf(115), 'walking'); assert.equal(activityOf(165), 'running');
});

test('walking sets a tempo target at the cadence and lifts energy; the label says why', () => {
  const t = targetFor({ now: at(13), cadence: 118 });
  assert.deepEqual(t.bpm, { center: 118, tol: 8 });
  assert.ok(t.energy >= 0.62);
  assert.match(t.label, /walking, 118 steps a minute/);
  const r = targetFor({ now: at(13), cadence: 170 });
  assert.equal(r.activity, 'running'); assert.ok(r.energy >= 0.88);
});

test('heart rate: a fresh high reading lifts energy, a stale one is ignored, a resting one calms a still listener', () => {
  const base = targetFor({ now: at(13) }).energy;
  assert.ok(targetFor({ now: at(13), heartRate: { bpm: 150, ageSec: 60 } }).energy > base);
  assert.equal(targetFor({ now: at(13), heartRate: { bpm: 150, ageSec: 3600 } }).energy, base);
  assert.ok(targetFor({ now: at(13), heartRate: { bpm: 64, ageSec: 60 } }).energy <= 0.4);
});

test('device attributes: low battery prefers short songs, charging at night winds down, headphones named', () => {
  const low = targetFor({ now: at(13), battery: { level: 0.15, charging: false } });
  assert.equal(low.maxSec, 300); assert.match(low.label, /battery at 15 %/);
  assert.equal(targetFor({ now: at(13), battery: { level: 0.15, charging: true } }).maxSec, null);
  assert.ok(targetFor({ now: at(1), battery: { level: 0.5, charging: true } }).energy <= 0.2);
  assert.match(targetFor({ now: at(13), output: 'headphones' }).label, /headphones/);
  assert.ok(targetFor({ now: at(1), output: 'speaker' }).energy < targetFor({ now: at(1), output: 'headphones' }).energy);
  assert.ok(targetFor({ now: at(15), stepsToday: 12000 }).energy <= 0.45);
});

test('tempo matching allows half and double time', () => {
  assert.equal(bpmDistance(60, { center: 120 }), 0);
  assert.equal(bpmDistance(240, { center: 120 }), 0);
  assert.equal(bpmDistance(126, { center: 120 }), 6);
  assert.equal(bpmDistance(0, { center: 120 }), null);
});

test('scoring and picking: close tempo and energy win, artists are spread, excluded and fileless songs are skipped', () => {
  const target = targetFor({ now: at(13), cadence: 120 });
  const mk = (id, artist, bpm, energy) => ({ t: { id, artist, title: id, file: {}, durationSec: 200 }, f: { bpm, conf: 0.6, energy } });
  const lib = [mk('fit1', 'A', 121, 0.7), mk('fit2', 'A', 60, 0.65), mk('fit3', 'B', 119, 0.66), mk('slow', 'C', 72, 0.2), mk('loud', 'D', 175, 0.95), mk('gone', 'E', 120, 0.7)];
  const fmap = new Map(lib.map((x) => [x.t.id, x.f]));
  const tracks = lib.map((x) => x.t).concat([{ id: 'nofile', artist: 'F', title: 'x' }]);
  assert.ok(scoreTrack(lib[0].t, lib[0].f, target) > scoreTrack(lib[3].t, lib[3].f, target));
  let seed = 1; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const q = pickQueue(tracks, (t) => fmap.get(t.id), target, { n: 4, exclude: new Set(['gone']), rand });
  const ids = q.map((t) => t.id);
  assert.equal(ids.length, 4);
  assert.ok(!ids.includes('gone') && !ids.includes('nofile'));
  assert.ok(ids.slice(0, 3).filter((x) => x.startsWith('fit')).length >= 2, ids.join());
  for (let i = 1; i < q.length; i++) assert.ok(q[i].artist !== q[i - 1].artist || q.slice(i).every((x) => x.artist === q[i].artist), 'same artist back to back only when nothing else is left');
  assert.deepEqual(pickQueue([], () => null, target), []);
});

test('targetChanged: activity, energy and tempo jumps count; small drift does not', () => {
  const a = targetFor({ now: at(13), cadence: 115 });
  assert.equal(targetChanged(a, targetFor({ now: at(13), cadence: 120 })), false);
  assert.equal(targetChanged(a, targetFor({ now: at(13), cadence: 165 })), true);
  assert.equal(targetChanged(a, targetFor({ now: at(13) })), true);
  assert.equal(targetChanged(null, a), true);
});

test('features from PCM: a loud 120 bpm click track is energetic and close to 120; silence is low energy', () => {
  const sr = 22050, secs = 30, n = sr * secs, L = new Float32Array(n);
  const beat = Math.round(sr * 0.5);
  for (let i = 0; i < n; i++) { const k = i % beat; L[i] = (k < 800 ? Math.sin(i * 0.3) * (1 - k / 800) : 0) * 0.9 + Math.sin(i * 0.05) * 0.25; }
  const f = featuresFromPcm([L], n, sr);
  assert.ok(f.energy > 0.5, JSON.stringify(f));
  assert.ok(Math.abs(f.bpm - 120) < 4 || Math.abs(f.bpm - 60) < 2 || Math.abs(f.bpm - 240) < 6, JSON.stringify(f));
  const q = featuresFromPcm([new Float32Array(n)], n, sr);
  assert.ok(q.energy < 0.2, JSON.stringify(q));
  assert.equal(featuresFromPcm(null, 10, sr), null);
});

test('genre guesses are marked and ordered', () => {
  assert.ok(guessFeatures({ genre: 'Techno' }).energy > guessFeatures({ genre: 'Pop' }).energy);
  assert.ok(guessFeatures({ genre: 'Ambient' }).energy < guessFeatures({ genre: 'Pop' }).energy);
  assert.equal(guessFeatures({}).guessed, true);
});

function mem() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; }

test('feature store persists compactly; featuresOf falls back to the guess', () => {
  const st = mem();
  const s = createFeatureStore(st, { flushMs: 0 });
  s.set('a', { bpm: 120.5, conf: 0.7, energy: 0.66 });
  assert.deepEqual(createFeatureStore(st).get('a'), { bpm: 120.5, conf: 0.7, energy: 0.66 });
  assert.equal(featuresOf(s)({ id: 'zzz', genre: 'metal' }).guessed, true);
  assert.equal(featuresOf(s)({ id: 'a' }).bpm, 120.5);
});

test('analyseLibrary: skips known, long and fileless songs; stops when it should not run', async () => {
  const s = createFeatureStore(mem(), { flushMs: 0 });
  s.set('known', { bpm: 1, conf: 0, energy: 0 });
  const sr = 8000, pcm = () => ({ channels: [new Float32Array(sr * 2).fill(0.1)], frames: sr * 2, sampleRate: sr });
  let run = true, n = 0;
  const tracks = [{ id: 'known', file: {} }, { id: 'a', file: {} }, { id: 'long', file: {}, durationSec: 3000 }, { id: 'nf' }, { id: 'b', file: {} }, { id: 'c', file: {} }];
  const job = analyseLibrary({ tracks, store: s, gap: async () => {}, decode: async () => { n++; if (n === 2) run = false; return pcm(); }, shouldRun: () => run });
  assert.equal(job.total, 3);
  assert.equal(await job.done, 2);
  assert.ok(s.has('a') && s.has('b') && !s.has('c'));
});

test('cadence from motion: a 2 Hz walk reads about 120 steps a minute; too few steps read null', () => {
  const c = createCadence();
  for (let t = 0; t <= 10000; t += 20) c.push(t, 9.8 + 3 * Math.max(0, Math.sin((2 * Math.PI * 2 * t) / 1000)));
  const spm = c.spm(10000);
  assert.ok(spm >= 112 && spm <= 128, String(spm));
  const d = createCadence(); d.push(0, 9.8); d.push(20, 15); d.push(40, 9.8);
  assert.equal(d.spm(40), null);
});

test('signals: native snapshot is sanitised, web battery fills in, permissions go to the plugin', async () => {
  const calls = [];
  const plugin = {
    getSnapshot: async () => ({ battery: { level: 1.4, charging: true }, output: 'bluetooth', cadence: 0, heartRate: { bpm: 140, ageSec: 30 }, stepsToday: 5000, health: 'granted', activity: 'granted' }),
    startCadence: async () => calls.push('start'), stopCadence: async () => calls.push('stop'),
    requestHealth: async () => ({ state: 'granted' }), requestActivity: async () => ({ state: 'denied' }),
  };
  const s = createSignals({ plugin, win: null, now: () => 5 });
  const snap = await s.snapshot();
  assert.deepEqual(snap.battery, { level: 1, charging: true });
  assert.equal(snap.output, 'bluetooth'); assert.equal(snap.cadence, null); assert.equal(snap.heartRate.bpm, 140); assert.equal(snap.stepsToday, 5000);
  s.start(); s.start(); s.stop();
  assert.deepEqual(calls, ['start', 'stop']);
  assert.equal(await s.request('health'), 'granted'); assert.equal(await s.request('activity'), 'denied');
  const web = createSignals({ plugin: null, win: { navigator: { getBattery: async () => ({ level: 0.3, charging: false }) } }, now: () => 1 });
  assert.deepEqual((await web.snapshot()).battery, { level: 0.3, charging: false });
  assert.equal(await web.request('health'), 'unavailable');
});

test('Right now says how it learns: measured songs are counted, and the start note says early picks lean on genre (R1-39)', async () => {
  const R = await import('../src/context/rules.js');
  assert.match(R.LEARNING_NOTE, /already played/); assert.match(R.LEARNING_NOTE, /charges/); assert.match(R.LEARNING_NOTE, /lean on genre/);
  const tracks = [{ id: 1, file: {} }, { id: 2, file: {} }, { id: 3, file: {} }, { id: 4 }];
  const store = { has: (id) => id === 1 };
  assert.deepEqual(R.learnedCount(tracks, store), { learned: 1, of: 3 }, 'only playable songs count');
  assert.equal(R.startNote({ label: 'Daytime' }, { learned: 0, of: 50 }), 'Right now: Daytime. Still learning your songs, so these picks lean on genre.');
  assert.equal(R.startNote({ label: 'Daytime' }, { learned: 20, of: 50 }), 'Right now: Daytime');
  assert.equal(R.startNote({ label: 'Evening' }), 'Right now: Evening');
});
