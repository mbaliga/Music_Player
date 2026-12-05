import test from 'node:test';
import assert from 'node:assert/strict';
import { hapticMs, buzz, motionReduced, MAX_MS } from '../src/haptics.js';

test('hapticMs: light clamp, patterns trimmed, junk is silent', () => {
  assert.equal(hapticMs(8), 8); assert.equal(hapticMs(40), MAX_MS); assert.equal(hapticMs(1), 2);
  assert.equal(hapticMs(0), null); assert.equal(hapticMs('x'), null); assert.equal(hapticMs(-3), null);
  assert.deepEqual(hapticMs([10, 40, 10, 40, 10, 40, 10]), [10, 12, 10, 12, 10]);
  assert.equal(hapticMs([0, 0]), null);
});
const win = (reduce, forced = false) => ({ document: { documentElement: { dataset: forced ? { motion: 'reduce' } : {} } }, matchMedia: () => ({ matches: reduce }) });
test('buzz: off when disabled, unsupported, or motion is reduced (system or the app override); never throws', () => {
  const calls = []; const nav = { vibrate: (v) => { calls.push(v); return true; } };
  assert.equal(buzz(10, { enabled: true, nav, win: win(false) }), true); assert.deepEqual(calls, [10]);
  assert.equal(buzz(10, { enabled: false, nav, win: win(false) }), false);
  assert.equal(buzz(10, { enabled: true, nav, win: win(true) }), false);
  assert.equal(buzz(10, { enabled: true, nav, win: win(false, true) }), false);
  assert.equal(buzz(10, { enabled: true, nav: {}, win: win(false) }), false);
  assert.equal(buzz(10, { enabled: true, nav: null, win: win(false) }), false);
  assert.equal(buzz(10, { enabled: true, nav: { vibrate() { throw new Error('x'); } }, win: win(false) }), false);
  assert.equal(calls.length, 1);
  assert.equal(motionReduced(null), false);
});
