import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanReading, gainFor, ease, followText, createFollow, RATE_PER_SEC } from '../src/context/concentration.js';
import { createVolumeMix } from '../src/sleep-audio.js';

const at = (level, state = 'between') => ({ state, level, why: null, sample: false });

test('gainFor: both directions stay between the lowest volume and the listener’s own, and no reading means their own', () => {
  assert.equal(gainFor(at(0), 'quieter', 60), 1); assert.equal(gainFor(at(100), 'quieter', 60), 0.6);
  assert.equal(gainFor(at(0), 'louder', 60), 0.6); assert.equal(gainFor(at(100), 'louder', 60), 1);
  for (const mode of ['quieter', 'louder']) for (const low of [20, 40, 60, 80]) for (let l = 0; l <= 100; l += 5) { const g = gainFor(at(l), mode, low); assert.ok(g >= low / 100 - 1e-9 && g <= 1 + 1e-9, `${mode} ${low} ${l} ${g}`); }
  assert.equal(gainFor(cleanReading({ state: 'unknown', level: null, why: 'signal' }), 'quieter', 20), 1);
  assert.equal(gainFor(at(100), 'off', 20), 1);
});

test('cleanReading: anything that is not a known word with a number is unknown', () => {
  assert.equal(cleanReading(null).state, 'unknown');
  for (const bad of [{ state: 'concentrating' }, { state: 'concentrating', level: 140 }, { state: 'furious', level: 50 }, { state: 'resting', level: NaN }]) assert.equal(cleanReading(bad).level, null);
  assert.deepEqual(cleanReading({ state: 'resting', level: 4, sample: true }), { state: 'resting', level: 4, why: null, sample: true });
});

test('ease: a drift, and a long gap is not a jump', () => {
  assert.equal(ease(1, 0.6, 1), 1 - RATE_PER_SEC); assert.equal(ease(0.61, 0.6, 1), 0.6); assert.equal(ease(1, 0.6, 600), 1 - 2 * RATE_PER_SEC);
});

function rig() {
  let send = null, t = 0, fn = null; const calls = [], gains = [], set = { mode: 'off', lowest: '60' };
  const plugin = { addListener: async (n, f) => { send = f; return {}; }, start: async () => { calls.push('start'); }, stop: async () => { calls.push('stop'); }, openAllow: async () => ({ opened: true }) };
  const f = createFollow({ plugin, mode: () => set.mode, lowest: () => set.lowest, apply: (g) => gains.push(g), now: () => t, every: (g) => { fn = g; return 1; }, stop: () => { fn = null; } });
  return { f, set, calls, gains, send: (r) => send(r), run: (s) => { for (let i = 0; i < s && fn; i++) { t += 1000; fn(); } }, get ticking() { return !!fn; } };
}

test('follow: off touches nothing; on drifts down, holds, and lets go when the reading ends', () => {
  const r = rig();
  r.f.sync(); assert.deepEqual([r.calls, r.gains], [[], []]);
  r.set.mode = 'quieter'; r.f.sync(); assert.deepEqual(r.calls, ['start']); assert.equal(r.f.text, 'Ebbflow isn’t on this phone.');
  r.send({ state: 'concentrating', level: 100, why: null, sample: true });
  r.run(4); assert.ok(r.f.gain < 0.91 && r.f.gain > 0.89);
  r.run(60); assert.equal(r.f.gain, 0.6); assert.ok(!r.ticking, 'no timer while it holds');
  assert.equal(r.f.text, 'Sample data. Concentrating. Music at 60% of your volume.');
  r.send({ state: 'unknown', level: null, why: 'stopped' }); r.run(1); assert.ok(r.f.gain > 0.6 && r.f.gain < 0.65, 'back slowly'); r.run(60); assert.equal(r.f.gain, 1);
  assert.ok(Math.max(...r.gains) <= 1);
});

test('follow: switching off in Runout stops listening and gives the volume back at once', () => {
  const r = rig(); r.set.mode = 'quieter'; r.f.sync(); r.send({ state: 'concentrating', level: 100 }); r.run(60);
  r.set.mode = 'off'; r.f.sync(); assert.equal(r.f.gain, 1); assert.deepEqual(r.calls, ['start', 'stop']); assert.equal(r.f.text, '');
  r.send({ state: 'concentrating', level: 100 }); r.run(5); assert.equal(r.f.gain, 1, 'a late reading changes nothing');
});

test('a changed lowest volume moves the music there without a new reading', () => {
  const r = rig(); r.set.mode = 'quieter'; r.f.sync(); r.send({ state: 'concentrating', level: 100 }); r.run(60);
  r.set.lowest = '80'; r.f.sync(); r.run(60); assert.equal(r.f.gain, 0.8);
});

test('followText: what is missing, in a few words', () => {
  assert.equal(followText(cleanReading({ state: 'unknown', why: 'not_allowed' }), 1), 'Switch Runout on in Ebbflow.');
  assert.equal(followText(cleanReading({ state: 'unknown', why: 'signal' }), 0.8), 'Can’t tell right now. Music at 80% of your volume.');
});

test('the volume mix: the sleep fade and the reading multiply, one never undoes the other, nothing is built until it is needed', () => {
  const set = []; let made = 0;
  const mix = createVolumeMix(() => { made++; return { set: (g) => set.push(g) }; });
  mix.set('sleep', 1); mix.set('follow', 1); assert.equal(made, 0);
  mix.set('follow', 0.6); mix.set('sleep', 0.5); assert.ok(Math.abs(set.at(-1) - 0.3) < 1e-9);
  mix.set('sleep', 1); assert.equal(set.at(-1), 0.6); mix.set('follow', 1); assert.equal(set.at(-1), 1); assert.equal(made, 1);
});
