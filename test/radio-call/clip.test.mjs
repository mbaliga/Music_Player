// The caller's clip made ready for air (src/radio/call/clip.js): trimmed, level-matched, capped at 20 s. Synthetic tones, no Web Audio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { processClip, CLIP } from '../../src/radio/call/clip.js';

const SR = 16000;
const tone = (sec, amp, f = 220) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / SR));
const silence = (sec, amp = 0) => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * (((i * 7919) % 13) / 13 - 0.5));
const cat = (...a) => { const n = a.reduce((s, x) => s + x.length, 0); const o = new Float32Array(n); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
const rmsOf = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

test('silence before the first word and after the last is cut, with a short pad', () => {
  const x = cat(silence(2, 0.001), tone(3, 0.2), silence(4, 0.001));
  const p = processClip({ channels: [x], sampleRate: SR });
  assert.equal(p.silent, false);
  assert.ok(Math.abs(p.durationSec - (3 + 2 * CLIP.padSec)) < 0.05, `${p.durationSec}`);
  assert.ok(Math.abs(p.startSec - (2 - CLIP.padSec)) < 0.03, `${p.startSec}`);
});

test('at most 20 seconds go on air', () => {
  const p = processClip({ channels: [tone(35, 0.2)], sampleRate: SR });
  assert.ok(p.durationSec <= 20.0001 && p.durationSec > 19.9, `${p.durationSec}`);
});

test('a quiet caller and a loud caller come out at about the same level, no peak above -1 dBFS', () => {
  const quiet = processClip({ channels: [tone(2, 0.02)], sampleRate: SR });
  const loud = processClip({ channels: [tone(2, 0.6)], sampleRate: SR });
  const mid = (p) => p.samples.subarray(Math.round(0.3 * SR), p.samples.length - Math.round(0.3 * SR));
  const a = rmsOf(mid(quiet)), b = rmsOf(mid(loud));
  assert.ok(Math.abs(20 * Math.log10(a / b)) < 1, `${a} vs ${b}`);
  assert.ok(Math.abs(a - CLIP.targetRms) < 0.01);
  for (const p of [quiet, loud]) assert.ok(p.samples.every((v) => Math.abs(v) <= CLIP.peakCeil + 1e-6));
  // a near-silent clip is not blown up into hiss: the gain is capped
  const faint = processClip({ channels: [tone(2, 0.008)], sampleRate: SR });
  assert.equal(faint.gain, CLIP.maxGain);
});

test('stereo is mixed to mono; the ends fade (no click); nothing in it -> silent', () => {
  const p = processClip({ channels: [tone(1, 0.2), tone(1, 0.2)], sampleRate: SR });
  assert.equal(p.samples[0], 0);
  assert.equal(Math.abs(p.samples[p.samples.length - 1]) < 1e-6, true);
  assert.equal(processClip({ channels: [silence(3, 0.002)], sampleRate: SR }).silent, true);
  assert.equal(processClip({ channels: [], sampleRate: SR }).silent, true);
  assert.equal(processClip({}).silent, true);
  assert.equal(processClip({ channels: [Float32Array.from([NaN, 0.5, NaN])], sampleRate: SR }).silent, false);
});
