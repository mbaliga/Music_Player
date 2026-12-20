import test from 'node:test';
import assert from 'node:assert/strict';
import { pileOffsets } from '../src/browse/stacks-layout.js';

test('the top card of a pile lies straight', () => {
  const p = pileOffsets(4);
  assert.equal(p.length, 4);
  assert.deepEqual(p[3], { x: 0, y: 0, rot: 0 });
});

test('deeper cards turn more and alternate sides', () => {
  const p = pileOffsets(4);
  assert.ok(Math.abs(p[0].rot) > Math.abs(p[1].rot) && Math.abs(p[1].rot) > Math.abs(p[2].rot));
  assert.ok(Math.sign(p[1].rot) !== Math.sign(p[2].rot));
});

test('the pile is the same every time', () => {
  assert.deepEqual(pileOffsets(3), pileOffsets(3));
  assert.deepEqual(pileOffsets(0), []);
});
