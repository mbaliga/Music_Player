// cassette-reel-spin.test.mjs — spinning a reel with a finger winds the tape by the angle turned (the record's scratch affordance on tape).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPIN, OMEGA_MID, angleDelta, spinWindMul, spinTapeSeconds, createSpin, stepSpin, spinMulAt, hubStep, FAMS } from '../src/cassette/reels-physics.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);

test('angleDelta: shortest signed step across the +-PI seam', () => {
  near(angleDelta(0, 0.3), 0.3); near(angleDelta(0.3, 0), -0.3);
  near(angleDelta(Math.PI - 0.1, -Math.PI + 0.1), 0.2);
  near(angleDelta(-Math.PI + 0.1, Math.PI - 0.1), -0.2);
  near(angleDelta(0, 4 * Math.PI + 0.5), 0.5);
  assert.equal(angleDelta(0, NaN), 0);
});

test('tape wound is proportional to the angle turned; counter-clockwise (negative SVG angle) = forward', () => {
  const perRad = SPIN.GAIN / OMEGA_MID;
  near(spinTapeSeconds(-1, 1), perRad);
  near(spinTapeSeconds(1, 1), -perRad);
  near(spinTapeSeconds(-0.2, 0.1) * 2, spinTapeSeconds(-0.4, 0.2));      // twice the angle (same rate) = twice the tape
  // a whole turn in many small steps equals one big step (within the cap): the angle decides, not the event count
  let sum = 0; for (let i = 0; i < 100; i++) sum += spinTapeSeconds(-2 * Math.PI / 100, 0.01);
  near(sum, 2 * Math.PI * perRad, 1e-9);
  // forward on the finger = the direction the hubs turn in play (hubStep: forward is negative = counter-clockwise)
  assert.ok(hubStep(FAMS.baseClear, 'left', 0.5, 1, 1 / 60) < 0 && spinTapeSeconds(-0.1, 0.02) > 0);
});

test('rate follows angular velocity, capped at the fastest hold-wind', () => {
  near(spinWindMul(-OMEGA_MID), SPIN.GAIN);         // one "play" angular velocity counter-clockwise = GAIN x forward
  near(spinWindMul(OMEGA_MID / 2), -SPIN.GAIN / 2);
  assert.equal(spinWindMul(-1e6), SPIN.MAX_MUL); assert.equal(spinWindMul(1e6), -SPIN.MAX_MUL);
  assert.equal(spinWindMul(0), 0);
  // a flick far faster than the cap moves at most MAX_MUL x real time of tape
  near(spinTapeSeconds(-50, 0.016), SPIN.MAX_MUL * 0.016);
  assert.ok(SPIN.MAX_MUL >= 24 && SPIN.MAX_MUL <= 64);
});

test('tracker: small wobble stays a hold; ~20 degrees round the hub becomes a spin; smoothed omega; idle -> 0', () => {
  let s = createSpin(0, 0);
  s = stepSpin(s, 0.1, 0.05); s = stepSpin(s, 0.05, 0.1); s = stepSpin(s, 0.15, 0.15);
  assert.equal(s.spinning, false);
  s = createSpin(0, 0);
  for (let i = 1; i <= 10; i++) s = stepSpin(s, -0.05 * i, i * 0.016);   // counter-clockwise ~3 rad/s
  assert.equal(s.spinning, true); near(s.acc, -0.5, 1e-9);
  assert.ok(s.omega < -1 && s.omega > -3.2, `omega ${s.omega}`);
  assert.ok(spinMulAt(s, s.t + 0.01) > 0, 'forward wind while moving');
  assert.equal(spinMulAt(s, s.t + SPIN.IDLE_S + 0.01), 0, 'finger resting on the reel: the shown rate drops to 0');
  // crossing the atan2 seam does not jump
  s = createSpin(Math.PI - 0.05, 0); s = stepSpin(s, -Math.PI + 0.05, 0.016);
  near(s.d, 0.1, 1e-9);
});
