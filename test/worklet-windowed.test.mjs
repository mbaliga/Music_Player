// worklet-windowed.test.mjs — the windowed read loop: the logical timeline survives a window swap sample-for-sample, edges only fire for the
// last window, a far seek takes a window immediately, and plain tracks are untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.sampleRate = 48000;
globalThis.registerProcessor = (name, cls) => { globalThis.__RUNOUT_PROC = cls; };
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { onmessage: null, posted: [], postMessage(m) { this.posted.push(m); } }; } };
await import('../src/worklet.js');
const Processor = globalThis.__RUNOUT_PROC;

// the "track": sample i = i / 1e6 (a ramp, so every logical frame is identifiable), TOTAL frames long
const TOTAL = 20000;
const ramp = (from, to) => { const a = new Float32Array(to - from); for (let i = from; i < to; i++) a[i - from] = i / 1e6; return a; };
const mk = (from, to, extra = {}) => new Processor({ processorOptions: { channels: 1, frames: to - from, pcm: ramp(from, to).buffer, control: null, offset: from, total: TOTAL, ...extra } });
const run = (p, blocks) => { const out = []; for (let i = 0; i < blocks; i++) { const o = [new Float32Array(128), new Float32Array(128)]; p.process([], [o]); out.push(...o[0]); } return out; };
const play = (p) => { p.targetRate = 1; p.currentRate = 1; p.playing = 1; };
const queue = (p, from, to, extra = {}) => p.onMessage({ type: 'window', pcm: ramp(from, to).buffer, frames: to - from, channels: 1, offset: from, total: TOTAL, ...extra });

test('a queued window is swapped in at exactly its frame: the output is one unbroken ramp', () => {
  const p = mk(0, 8000); play(p); p.readPosition = 5000;
  queue(p, 6000, 14000, { swapFwd: 7000, swapBack: -Infinity });
  const out = run(p, 40);                             // 5120 frames: crosses 7000
  for (let i = 1; i < out.length; i++) assert.ok(Math.abs((out[i] - out[i - 1]) - 1e-6) < 1e-9, `step at ${i}`);
  assert.ok(p.winOffset === 6000 && p.frames === 8000, 'now on the second window');
  assert.ok(Math.abs(p.readPosition + p.winOffset - 10120) < 2, 'logical position kept counting');
  assert.deepEqual(p.port.posted.filter((m) => m.type === 'winswap').map((m) => m.offset), [6000]);
});
test('the published position and seeks are LOGICAL; a seek into the queued window swaps to it', () => {
  const p = mk(0, 8000); play(p);
  assert.equal(p.control, null);
  queue(p, 6000, 14000, { swapFwd: 7500, swapBack: -Infinity });
  p.onMessage({ type: 'seek', value: 9000 });
  assert.equal(p.winOffset, 6000); assert.equal(p.readPosition, 3000);
  run(p, 1); const o = [new Float32Array(128), new Float32Array(128)]; p.process([], [o]);
  assert.ok(Math.abs(o[0][0] - (9000 + 128 + 1) / 1e6) < 3e-6);
});
test('an immediate window (a far seek) replaces the active one at the target, and releases the hold', () => {
  const p = mk(0, 8000); play(p); p.onMessage({ type: 'hold', value: 1 });
  const silent = run(p, 2); assert.ok(silent.every((v) => v === 0), 'held = silent');
  p.onMessage({ type: 'window', pcm: ramp(12000, 19000).buffer, frames: 7000, channels: 1, offset: 12000, total: TOTAL, immediate: true, seekTo: 15000 });
  assert.equal(p.hold, 0); assert.equal(p.winOffset, 12000); assert.equal(p.readPosition, 3000);
  const o = run(p, 1); assert.ok(Math.abs(o[0] - 15000 / 1e6) < 3e-6 + 128e-6);
});
test('the end of the track is only announced by the LAST window; the end of a middle window is not an end', () => {
  const mid = mk(0, 8000); play(mid); mid.readPosition = 7990; run(mid, 2);
  assert.equal(mid.port.posted.filter((m) => m.type === 'ended' || m.type === 'near').length, 0);
  const last = mk(12000, 20000); play(last); last.readPosition = 7990; run(last, 2);
  assert.ok(last.port.posted.some((m) => m.type === 'ended'));
});
test('backward: a window queued for scratching back swaps at swapBack only while moving backwards', () => {
  const p = mk(6000, 14000); play(p); p.readPosition = 2500;     // logical 8500
  queue(p, 0, 8000, { swapFwd: Infinity, swapBack: 7000 });
  run(p, 4); assert.equal(p.winOffset, 6000, 'moving forward: no swap');
  p.targetRate = -1; p.currentRate = -1; run(p, 20);
  assert.equal(p.winOffset, 0, 'moving back past swapBack: swapped');
  assert.ok(p.readPosition + p.winOffset < 8500);
});
test('plain tracks: no offset, position = readPosition, edges as before', () => {
  const p = new Processor({ processorOptions: { channels: 1, frames: 4000, pcm: ramp(0, 4000).buffer, control: null } }); play(p);
  run(p, 3); assert.equal(p.winOffset, 0); assert.equal(p.total, 0);
  p.readPosition = 3990; run(p, 2); assert.ok(p.port.posted.some((m) => m.type === 'ended'));
});
