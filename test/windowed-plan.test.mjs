import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, seekPlan, WINDOW_SEC, FIRST_SEC, OVERLAP_SEC, MAX_TRACK_SEC } from '../src/windowed/plan.js';

const sr = 48000, S = (x) => Math.round(x * sr);
const total = S(5400);
test('constants: a 90 s window of 48 kHz stereo is ~35 MB, two resident are far below 250 MB, the guard is 3 h', () => {
  assert.equal(MAX_TRACK_SEC, 10800);
  assert.ok(2 * WINDOW_SEC * sr * 2 * 4 < 250e6 / 3);
  assert.ok(FIRST_SEC < WINDOW_SEC && OVERLAP_SEC >= 2);
});
test('plan: nothing to do early in a window; the next window is requested ~30 % in, overlaps by 3 x overlap, and swaps 2 x overlap before the end', () => {
  const active = { s: 0, e: S(30) };
  assert.equal(plan({ total, sr, active, queued: null, pos: S(5), dir: 1 }), null);
  const r = plan({ total, sr, active, queued: null, pos: S(10), dir: 1 });
  assert.equal(r.role, 'next'); assert.equal(r.s, S(30 - 3 * OVERLAP_SEC)); assert.equal(r.e, r.s + S(WINDOW_SEC));
  assert.equal(r.swapFwd, S(30 - 2 * OVERLAP_SEC)); assert.ok(r.swapFwd - r.s > S(OVERLAP_SEC) / 2, 'margin behind the swap');
  assert.equal(plan({ total, sr, active, queued: { s: r.s, e: r.e }, pos: S(10), dir: 1 }), null, 'already queued');
});
test('plan: the last window is never extended past the track, and a track end needs no next window', () => {
  const r = plan({ total, sr, active: { s: S(5300), e: S(5380) }, queued: null, pos: S(5340), dir: 1 });
  assert.equal(r.e, total);
  assert.equal(plan({ total, sr, active: { s: S(5330), e: total }, queued: null, pos: S(5380), dir: 1 }), null);
});
test('plan: moving backwards near the start of a window asks for the previous one; at the start of the track there is none', () => {
  const active = { s: S(1000), e: S(1090) };
  const r = plan({ total, sr, active, queued: null, pos: S(1010), dir: -1 });
  assert.equal(r.role, 'prev'); assert.equal(r.e, active.s + S(3 * OVERLAP_SEC)); assert.equal(r.swapBack, active.s + S(2 * OVERLAP_SEC));
  assert.equal(plan({ total, sr, active: { s: 0, e: S(90) }, queued: null, pos: S(1), dir: -1 }), null);
  assert.equal(plan({ total, sr, active, queued: null, pos: S(1010), dir: 1 }), null, 'moving forward near the start: nothing');
});
test('seekPlan: inside the active window, inside the queued one, or decode a short window around the target', () => {
  const active = { s: S(18), e: S(108) }, queued = { s: S(96), e: S(186) };
  assert.equal(seekPlan({ total, sr, active, queued: null, target: S(60) }).kind, 'inside');
  assert.equal(seekPlan({ total, sr, active, queued: null, target: S(107) }).kind, 'decode', 'too close to the window edge');
  assert.equal(seekPlan({ total, sr, active, queued, target: S(150) }).kind, 'queued');
  const d = seekPlan({ total, sr, active, queued, target: S(4000) });
  assert.equal(d.kind, 'decode'); assert.ok(d.s < S(4000) && d.e > S(4000) + S(OVERLAP_SEC) && d.e - d.s <= S(FIRST_SEC) + 1);
  assert.equal(seekPlan({ total, sr, active: { s: 0, e: S(30) }, queued: null, target: 0 }).kind, 'inside');
  assert.equal(seekPlan({ total, sr, active: { s: S(5300), e: total }, queued: null, target: total - 1 }).kind, 'inside');
  const clip = seekPlan({ total, sr, active, queued, target: total }); assert.ok(clip.e <= total && clip.s >= 0);
});
