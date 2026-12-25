// The Mixtapes crate's pure maths (src/cassette/crate-layout.js): poses per offset, the visible window, drag, fling and clamping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  JACKET_ASPECT, INFO_H, crateGeometry, cratePose, visibleWindow, clampFocus, dragSteps, dragFocus, flingTarget,
} from '../src/cassette/crate-layout.js';

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('portrait geometry: the stack of jackets fits, the chosen one whole at the front, the name and keys under it', () => {
  const g = crateGeometry(360, 600, 20);
  assert.equal(g.landscape, false); assert.equal(g.stack, true);
  assert.ok(g.caseW <= 360 * 0.9 + 1e-9 && g.caseW >= 150, `caseW ${g.caseW}`);
  assert.ok(close(g.caseH, g.caseW * JACKET_ASPECT));
  assert.ok(g.cx - g.caseW / 2 >= 0 && g.cx + g.caseW / 2 <= 360, 'the chosen case is fully on screen across');
  assert.ok(g.cy - g.caseH / 2 - g.fit * g.gap >= 0, 'and the stack above it down from the top');
  assert.ok(g.fit >= 4, `a 20-tape stack shows several spines (${g.fit})`);
  assert.ok(g.info.y + INFO_H.portrait <= 600 + 1e-9, `the info block fits under it (${g.info.y})`);
  assert.ok(close(g.info.x, g.cx - g.caseW / 2) && close(g.info.w, g.caseW), 'the info block lines up with the case');
  assert.ok(g.back.x === 0 && g.back.y < 0, 'portrait: the stack rises straight up behind the focus');
  assert.ok(close(g.step, Math.hypot(g.back.x, g.back.y) * g.caseW) && close(g.step, g.gap));
});

test('R3-20: on a 360 px phone the stack runs most of the width and still shows six readable spines', () => {
  // the Mixtapes stage measured in the app: 452 px tall on a 360 x 780 phone, 587 px on a 412 x 915 one
  for (const [w, h] of [[360, 452], [412, 587]]) {
    const g = crateGeometry(w, h, 20);
    assert.ok(g.caseW >= w * 0.6, `${w}x${h}: the case is ${Math.round(g.caseW)} px of ${w}`);
    assert.ok(g.fit >= 6, `${w}x${h}: ${g.fit} spines show above the chosen tape`);
    assert.ok(g.gap >= 17, `${w}x${h}: each spine slice is ${g.gap.toFixed(1)} px tall`);
    // the slice holds the whole handwritten name: the spine strip rides up to .8% and the name (6.6% of the case width, line-height 1.05) sits at its top
    assert.ok(g.gap >= g.caseH * 0.008 + Math.max(12, 0.066 * g.caseW) * 1.05 + 0.003 * g.caseW - 0.5, `${w}x${h}: the name fits the slice`);
    assert.ok(g.info.y + INFO_H.portrait <= h + 1e-9, `${w}x${h}: the info block fits under it`);
  }
  const short = crateGeometry(360, 400, 20);   // a shorter phone still shows six spines; the case gives way first
  assert.ok(short.fit >= 6 && short.caseW >= 360 * 0.5, `360x400: ${short.fit} spines, case ${Math.round(short.caseW)}`);
});

test('portrait geometry at 1, 5 and 20 tapes: one stands alone and larger, more tapes show more spines', () => {
  const g1 = crateGeometry(360, 600, 1), g5 = crateGeometry(360, 600, 5), g20 = crateGeometry(360, 600, 20);
  assert.equal(g1.fit, 0); assert.equal(g5.fit, 4); assert.ok(g20.fit >= g5.fit);
  assert.ok(g1.caseW >= g5.caseW && g5.caseW >= g20.caseW && crateGeometry(360, 420, 1).caseW > crateGeometry(360, 420, 20).caseW, `sizes ${g1.caseW} ${g5.caseW} ${g20.caseW}`);
  assert.ok(Math.abs(g1.cy - (600 - INFO_H.portrait - 20) / 2) < 2, 'one tape sits centred');
});

test('landscape geometry lays the row flat; with room, the case takes the height and the name a column beside it (R5-12)', () => {
  const g = crateGeometry(915, 300);
  assert.equal(g.landscape, true); assert.equal(g.side, true);
  assert.ok(Math.abs(g.back.y) < 0.05 && g.back.x < 0, 'behind = to the left');
  assert.ok(g.caseH + 36 <= 300 + 1e-9, `case ${g.caseH} fits the ${300} px stage`);
  assert.ok(g.info.x >= g.cx + g.caseW / 2 + 19 && g.info.x + g.info.w <= 915 - 12 + 1e-6, `the column stands beside the case, inside the stage (${g.info.x}, ${g.info.w})`);
  assert.ok(g.cy - g.caseH / 2 - g.lift >= 0);
  // a stage too narrow for a column keeps the old row under the case
  const n = crateGeometry(430, 200);
  assert.ok(n.landscape && !n.side, 'narrow: the row under the case');
  assert.ok(n.caseH + INFO_H.landscape + 18 <= 200, `case ${n.caseH} + info fits a 200 px stage`);
  assert.ok(n.info.y + INFO_H.landscape <= 200 + 1, `info y ${n.info.y}`);
});

test('geometry survives nonsense sizes', () => {
  for (const [w, h] of [[0, 0], [NaN, 500], [-5, 900], [100, 100]]) {
    const g = crateGeometry(w, h);
    for (const k of ['caseW', 'caseH', 'cx', 'cy', 'step']) assert.ok(Number.isFinite(g[k]) && g[k] > 0, `${k} for ${w}x${h}`);
  }
});

test('pose at the focus is popped out: full size, straight, raised, on top', () => {
  const g = crateGeometry(360, 600);
  const p = cratePose(0, g);
  assert.equal(p.scale, 1); assert.equal(p.rot, 0); assert.equal(p.opacity, 1); assert.equal(p.popped, true); assert.equal(p.dim, 0);
  assert.ok(close(p.x, g.cx) && close(p.y, g.cy - g.lift));
  for (const o of [-2, -1, -0.5, 0.5, 1, 2, 3]) assert.ok(cratePose(o, g).z < p.z, `z at ${o}`);
});

test('portrait: each case behind stands one spine higher, its J-card strip showing over the one in front', () => {
  const g = crateGeometry(360, 600, 20);
  let prev = cratePose(0, g);
  for (const o of [1, 2, 3, 4]) {
    const p = cratePose(o, g);
    assert.ok(close(p.x, g.cx) && close(prev.y - p.y, g.gap, 1e-6), `one spine up at ${o}`);
    assert.equal(p.rot, 0); assert.ok(p.scale <= prev.scale && p.scale > 0.85);
    assert.ok(p.z < prev.z, 'nearer cases are drawn over farther ones');
    assert.equal(p.popped, false);
    prev = p;
  }
  assert.ok(cratePose(g.fit + 0.3, g).opacity < 1 && cratePose(g.fit, g).opacity === 1, 'beyond the spines that fit, cases fade out');
  assert.equal(cratePose(g.fit + 1, g).opacity, 0, 'none rests half-faded');
  assert.equal(cratePose(g.fit + 2, g).opacity, 0);
});

test('portrait: a case flipped past slides down off the stack and is gone', () => {
  const g = crateGeometry(360, 600, 20);
  const p = cratePose(-0.5, g), p1 = cratePose(-1, g);
  assert.ok(p.y > g.cy - g.lift && p.opacity < 1 && p.opacity > 0);
  assert.equal(p1.opacity, 0);
});

test('landscape: cases behind lean back, shrink and recede left; ones flipped past go right and fade', () => {
  const g = crateGeometry(915, 380, 20);
  let prev = cratePose(0, g);
  for (const o of [1, 2, 3]) { const p = cratePose(o, g); assert.ok(p.scale < prev.scale && p.x < prev.x && p.rot < 0 && p.z < prev.z); prev = p; }
  const q = cratePose(-1, g); assert.ok(q.x > g.cx + g.caseW / 2 - 1e-9 && q.rot > 0); assert.equal(cratePose(-3, g).opacity, 0);
});

test('poses are continuous through the focus (a drag never jumps)', () => {
  const g = crateGeometry(412, 700);
  for (const o of [0, 1, -1, 2]) {
    const a = cratePose(o - 1e-4, g), b = cratePose(o + 1e-4, g);
    for (const k of ['x', 'y', 'scale', 'rot']) assert.ok(Math.abs(a[k] - b[k]) < 0.05, `${k} at ${o}: ${a[k]} vs ${b[k]}`);
  }
  assert.deepEqual(cratePose(NaN, g), cratePose(0, g));
});

test('visible window: two flipped past, four behind, clamped to the list', () => {
  assert.deepEqual(visibleWindow(0, 0), [0, -1]);
  assert.deepEqual(visibleWindow(0, 1), [0, 0]);
  assert.deepEqual(visibleWindow(0, 50), [0, 4]);
  assert.deepEqual(visibleWindow(10, 50), [8, 14]);
  assert.deepEqual(visibleWindow(10.4, 50), [8, 15]);
  assert.deepEqual(visibleWindow(49, 50), [47, 49]);
  assert.deepEqual(visibleWindow(-0.3, 50), [0, 4]);
  assert.deepEqual(visibleWindow(NaN, 3), [0, 2]);
  const [lo, hi] = visibleWindow(25, 200); assert.ok(hi - lo + 1 <= 8, 'a long crate never draws more than a handful');
});

test('clampFocus rounds into range', () => {
  assert.equal(clampFocus(3.4, 10), 3); assert.equal(clampFocus(3.6, 10), 4);
  assert.equal(clampFocus(-2, 10), 0); assert.equal(clampFocus(42, 10), 9);
  assert.equal(clampFocus(5, 0), 0); assert.equal(clampFocus(NaN, 4), 0);
});

test('dragging toward the front brings the tapes behind forward, along the row and on either axis', () => {
  const g = crateGeometry(360, 600);
  const u = { x: -g.back.x, y: -g.back.y }, len = Math.hypot(u.x, u.y);
  assert.ok(close(dragSteps(u.x / len * g.step, u.y / len * g.step, g), 1), 'one step of travel along the row = one tape');
  assert.ok(close(dragSteps(-u.x / len * g.step * 2, -u.y / len * g.step * 2, g), -2));
  assert.ok(dragSteps(0, 80, g) > 0 && Math.abs(dragSteps(80, 0, g)) < 1e-9, 'portrait: a swipe down pulls the next tape off the stack');
  assert.ok(dragSteps(0, -80, g) < 0, 'up puts it back');
  assert.equal(dragSteps(0, 0, g), 0); assert.equal(dragSteps(NaN, undefined, g), 0);
  const l = crateGeometry(915, 300);
  assert.ok(dragSteps(l.step, 0, l) > 0.99 && Math.abs(dragSteps(0, 40, l)) < 0.1, 'landscape: horizontal swipes do the work');
});

test('dragFocus follows the finger inside the crate and rubber-bands past the ends', () => {
  assert.equal(dragFocus(2, 1.5, 10), 3.5);
  const under = dragFocus(0, -3, 10), over = dragFocus(9, 5, 10);
  assert.ok(under < 0 && under > -0.35, `under ${under}`);
  assert.ok(over > 9 && over < 9.35, `over ${over}`);
  assert.ok(dragFocus(0, -0.2, 10) > dragFocus(0, -1, 10), 'more pull, more stretch');
  const one = dragFocus(0, 4, 1); assert.ok(one > 0 && one < 0.35, 'a single tape only stretches');
  assert.ok(Math.abs(dragFocus(0, -1, 0)) < 0.35, 'an empty crate does not run away');
});

test('fling: slow releases snap, flicks carry on, clamped to the crate', () => {
  assert.equal(flingTarget(3.3, 0, 10), 3);
  assert.equal(flingTarget(3.6, 0.3, 10), 4);
  assert.equal(flingTarget(3, 8, 10), 5);
  assert.equal(flingTarget(3, -8, 10), 1);
  assert.equal(flingTarget(3, 400, 10), 9, 'a wild flick stops at the end');
  assert.equal(flingTarget(1, -400, 10), 0);
  assert.equal(flingTarget(3.1, 2.5, 10, 3), 4, 'a clear flick that would round back still moves one tape');
  assert.equal(flingTarget(2.9, -2.5, 10, 3), 2);
  assert.equal(flingTarget(-0.3, 0, 10), 0); assert.equal(flingTarget(9.3, 0, 10), 9);
  assert.equal(flingTarget(0, 5, 0), 0); assert.equal(flingTarget(NaN, NaN, 4), 0);
});

test('the Mixtapes page wires the crate, the shared shelf and the Edit look entry', () => {
  const ui = readFileSync(new URL('../src/mixtape-ui.js', import.meta.url), 'utf8');
  assert.match(ui, /mountCrate\(host, this\._crateItems\(\)/);
  assert.match(ui, /onEditLook: \(it\) => \{ const m = this\.byId\(it\.id\); if \(m\) this\.edit\(m, \{ tab: 'style' \}\); \}/);
  assert.match(ui, /item\('Edit look', /);
  assert.match(ui, /mountShelf\(page, \{\s*id: 'mixtapes'/);
  const ed = readFileSync(new URL('../src/cassette/editor.js', import.meta.url), 'utf8');
  assert.match(ed, /\['tape', 'add', 'tracks', 'style'\]\.includes\(ctx\.tab\) \? ctx\.tab/);
  const crate = readFileSync(new URL('../src/cassette/crate.js', import.meta.url), 'utf8');
  assert.match(crate, /attachPinchLadder\(stage, \{/);
  assert.match(crate, /allowsGesture\('shelf-tap'\)/);
});
