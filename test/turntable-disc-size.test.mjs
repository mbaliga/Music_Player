import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/turntable/geometry.js';
import * as K from '../src/turntable/camera.js';
import * as A from '../src/turntable/arm.js';
import { makeTables } from '../src/turntable/spiral.js';
import { FIELDS, checkField } from '../src/settings/settings.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
const RAIL = { x0: 920, x1: 1340 };                      // the slot's carriage track (stage-svg.js tt-trackLo)
const SCREENS = [[393, 852], [360, 780], [412, 915]];  // phones, portrait; landscape = swapped
const apply = (M, p) => ({ x: M[0] * p.x + M[2] * p.y + M[4], y: M[1] * p.x + M[3] * p.y + M[5] });
/** the arm bar's four corners (+ the dimple) in stage units for pose (s, d) */
function armPoints(s, d) {
  const p = armPoseFor(s, d), a = (180 - p.rotDeg) * Math.PI / 180;
  // local frame: translate(qx QY) rotate(180 - ang): local x -> (-cos ang, sin ang), local y -> (-sin ang, -cos ang)
  const X = (lx, ly) => ({ x: p.qx - Math.cos(a) * lx - Math.sin(a) * ly, y: G.QY + Math.sin(a) * lx - Math.cos(a) * ly });
  const b = G.ARM_BAR;
  return [X(b.x, b.y), X(b.x + b.w, b.y), X(b.x, b.y + b.h), X(b.x + b.w, b.y + b.h), { x: p.dimX, y: p.dimY }];
}
const armPoseFor = (s, d) => A.armPose(s, d);

test('four disc sizes; 12-inch is the default and the reference layout is unchanged', () => {
  assert.deepEqual(G.DISC_SIZES.map((d) => d.id), ['12', '10', '7', '4']);
  assert.equal(G.DISC_SIZE_DEFAULT, '12'); assert.equal(G.DISC.id, '12');
  const L = G.discLayout('12');
  near(L.QS, 1325.5483873980957, 1e-9); near(L.TRAVEL, 392.04198090675663, 1e-9);
  assert.deepEqual([...L.frame], [1, 0, 0, 1, 0, 0]);
  assert.equal(G.discLayout('nope').id, '12');
  // the setting
  assert.deepEqual(FIELDS['turntable.discSize'].values, ['12', '10', '7', '4']);
  assert.equal(FIELDS['turntable.discSize'].default, '12');
  assert.equal(checkField('turntable.discSize', '4'), '4'); assert.equal(checkField('turntable.discSize', 4), undefined);
});

for (const D of G.DISC_SIZES) {
  test(`${D.id}-inch: the stylus reaches lead-in (r 612) and lead-out (r 268) in the disc frame; phi keeps the groove under the stylus`, () => {
    G.setDiscSize(D.id);
    try {
      near(G.rOf(0), 612, 1e-6); near(G.rOf(1), 268, 1e-6);
      let prev = Infinity; for (let i = 0; i <= 50; i++) { const r = G.rOf(i / 50); assert.ok(r < prev); prev = r; }
      for (const s of [0, 0.3, 1]) near(G.thG(s) + G.phiOf(s), G.thS(s), 1e-9);
      // the stylus point in the disc frame sits at radius rOf(s) from C
      for (const s of [0, 0.5, 1]) { const q = G.toDisc(G.Tp(s)); near(Math.hypot(q.x - G.C.x, q.y - G.C.y), G.rOf(s), 1e-6); }
      const T = makeTables(64); near(T.rU[0], 612, 1e-3); near(T.rU[63], 268, 1e-3);
    } finally { G.setDiscSize('12'); }
  });

  test(`${D.id}-inch: carriage stays on the rail and clear of the disc; the disc clears the display, keys, slot and now-playing band`, () => {
    const L = G.discLayout(D.id);
    assert.ok(L.QS <= RAIL.x1 && L.QS - L.TRAVEL >= RAIL.x0, `carriage ${(L.QS - L.TRAVEL).toFixed(0)}..${L.QS.toFixed(0)} on the rail`);
    assert.ok(L.QS <= G.QPARK, 'the arm deploys leftward out of its slot');
    for (let i = 0; i <= 40; i++) {
      const qx = L.QS - L.TRAVEL * i / 40;
      assert.ok(Math.hypot(qx - L.cx, G.QY - L.cy) - L.r > 60, `carriage base clear of the disc at s ${i / 40}`);
    }
    assert.ok(Math.hypot(G.DISP.x - L.cx, G.DISP.y - L.cy) > L.r + G.DISP.bezel, 'clear of the dot display');
    assert.ok(L.cx + L.r < Math.min(...Object.values(G.BTN).map((b) => b.x)) - 40, 'clear of the keys');
    assert.ok(L.cx + L.r < 950, 'clear of the landscape now-playing band');
    // under the slot (y 44..116, x 843..1437): the disc's top edge at x = 843 is below the slot
    const dx = G.SLOT.x - L.cx; if (Math.abs(dx) < L.r) assert.ok(L.cy - Math.sqrt(L.r * L.r - dx * dx) > G.SLOT.y + G.SLOT.h, 'clear of the arm slot');
  });

  for (const portrait of [false, true]) {
    test(`${D.id}-inch, ${portrait ? 'portrait' : 'landscape'}: every arm pose from park to lead-out stays on screen`, () => {
      G.setDiscSize(D.id);
      try {
        for (const [w, h] of SCREENS) {
          const W = portrait ? w : h, H = portrait ? h : w;
          const cam = K.camFor(portrait, W, H, 1, portrait ? 8 : 4);
          for (const d of [0, 0.25, 0.5, 0.75, 1]) for (let i = 0; i <= 20; i++) {
            for (const p of armPoints(i / 20, d)) {
              assert.ok(p.x >= G.VB.x - 1e-6 && p.x <= G.VB.x + G.VB.w && p.y >= G.VB.y && p.y <= G.VB.y + G.VB.h, `stage (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) s ${i / 20} d ${d}`);
              const q = apply(cam.M, p);
              assert.ok(q.x >= -0.5 && q.x <= W + 0.5 && q.y >= -0.5 && q.y <= H + 0.5, `screen (${q.x.toFixed(1)}, ${q.y.toFixed(1)}) in ${W}x${H}`);
            }
          }
          // the stylus (lead-in .. lead-out) is on the visible part of the record
          for (const s of [0, 1]) { const t = G.Tp(s), q = apply(cam.M, t); assert.ok(q.x >= 0 && q.x <= W && q.y >= 0 && q.y <= H); }
          // drag mapping round-trips for this layout
          for (const s of [0, 0.4, 1]) near(A.sFromPointer(A.dimpleX(s), 0), s, 1e-9);
        }
      } finally { G.setDiscSize('12'); }
    });
  }
}

test('4-inch: centred further in, the whole record on the stage (12-inch overhangs it)', () => {
  const L4 = G.discLayout('4'), L12 = G.discLayout('12');
  assert.ok(L4.cx > L12.cx + 200 && L4.cy < L12.cy);
  assert.ok(L4.cx - L4.r >= G.VB.x && L4.cx + L4.r <= G.VB.x + G.VB.w && L4.cy - L4.r >= G.VB.y && L4.cy + L4.r <= G.VB.y + G.VB.h);
  assert.ok(L12.cx - L12.r < G.VB.x);
  // sizes shrink in order and move inward
  const Ls = G.DISC_SIZES.map((d) => G.discLayout(d.id));
  for (let i = 1; i < Ls.length; i++) { assert.ok(Ls[i].r < Ls[i - 1].r); assert.ok(Ls[i].cx > Ls[i - 1].cx); }
});

test('the disc frame: stage point <-> disc point, and the matrix agrees with toDisc', () => {
  const L = G.discLayout('7');
  const p = { x: 500, y: 300 }, q = G.toDisc(p, L);
  const back = apply(L.frame, q); near(back.x, p.x, 1e-9); near(back.y, p.y, 1e-9);
  near(G.discDist(p, L), Math.hypot(q.x - G.C.x, q.y - G.C.y), 1e-9);
  near(G.discDist({ x: L.cx + L.r, y: L.cy }, L), G.RDISC, 1e-9);
});
