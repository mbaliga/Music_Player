// turntable-arm-clearance.test.mjs — R1-16 / R1-25: the tonearm's whole sweep (parked -> lowered -> innermost groove, and every pose of the
// park / deploy swing in between) never crosses the round dot display or any key, at every disc size, in both orientations; and every key
// keeps a hit area of at least 48 css px on the phones the app is checked at.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/turntable/geometry.js';
import * as K from '../src/turntable/camera.js';
import * as A from '../src/turntable/arm.js';

/** the camera's rest scale for a stage host W x H (camFor, with stage.js's bottom reserve) */
const s0Of = (portrait, W, H) => K.camFor(portrait, W, H, 1, portrait ? 8 : 4, portrait ? K.PORTRAIT_TOP_PAD : 0).s0;
// stage hosts measured from the review tour (the shell header, 48 px + safe area, sits above the stage)
const HOSTS = [[true, 360, 724], [true, 412, 859], [true, 393, 796], [false, 915, 364], [false, 852, 345]];

function sweep(fn) {
  for (const D of G.DISC_SIZES) {
    const L = G.discLayout(D.id);
    for (let i = 0; i <= 60; i++) for (let j = 0; j <= 30; j++) fn(G.armSegment(i / 60, j / 30, L), D.id, i / 60, j / 30);
  }
}

test('armSegment mirrors arm.js: the bar runs from the carriage toward the head at the arm angle', () => {
  for (const [s, d] of [[0, 0], [0, 1], [0.5, 1], [1, 1], [0.3, 0.4]]) {
    const p = A.armPose(s, d), g = G.armSegment(s, d);
    const ux = -Math.cos(p.ang), uy = Math.sin(p.ang);
    assert.ok(Math.abs(g.x0 - (p.qx + ux * (G.ARM_BAR.x + G.ARM_R))) < 1e-9 && Math.abs(g.y0 - (G.QY + uy * (G.ARM_BAR.x + G.ARM_R))) < 1e-9);
    // the dimple lies on the bar's axis
    assert.ok(G.segPointDist(g, p.dimX, p.dimY) < 1e-6);
  }
});

test('the arm never crosses the dot display, shadow included, at any disc size or pose', () => {
  let worst = Infinity;
  sweep((g) => { worst = Math.min(worst, G.segPointDist(g, G.DISP.x, G.DISP.y) - G.ARM_R - G.DISP.bezel); });
  assert.ok(worst >= G.ARM_SHADOW, `clearance ${worst.toFixed(1)} stage units (want >= ${G.ARM_SHADOW})`);
});

for (const [portrait, W, H] of HOSTS) {
  const s0 = s0Of(portrait, W, H), C = G.controlLayout(portrait, s0);
  test(`${portrait ? 'portrait' : 'landscape'} ${W}x${H}: the arm never crosses a key (drawn or hit area) at any disc size or pose`, () => {
    for (const [id, k] of Object.entries(C.keys)) {
      let hit = Infinity, bg = Infinity, at = '';
      sweep((g, disc, s, d) => { const h = G.segRectDist(g, k.hit) - G.ARM_R; if (h < hit) { hit = h; at = `${disc}" s ${s} d ${d}`; } bg = Math.min(bg, G.segRectDist(g, k.bg) - G.ARM_R); });
      assert.ok(hit > 0, `${id}: the arm reaches its hit area (${hit.toFixed(1)} at ${at})`);
      assert.ok(bg >= 8, `${id}: the arm passes ${bg.toFixed(1)} stage units from the drawn key`);
    }
  });
  test(`${portrait ? 'portrait' : 'landscape'} ${W}x${H}: every key's hit area is >= 48 css px both ways, and no two hit areas overlap`, () => {
    const ks = Object.entries(C.keys);
    for (const [id, k] of ks) {
      const w = (k.hit.x1 - k.hit.x0) * s0, h = (k.hit.y1 - k.hit.y0) * s0;
      assert.ok(w >= 48 && h >= 48, `${id}: ${w.toFixed(1)} x ${h.toFixed(1)} px`);
      assert.ok(k.bg.x0 >= k.hit.x0 - 1e-9 && k.bg.x1 <= k.hit.x1 + 1e-9 && k.bg.y0 >= k.hit.y0 - 1e-9 && k.bg.y1 <= k.hit.y1 + 1e-9, `${id}: the drawn key sits inside its hit area`);
    }
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i][1].hit, b = ks[j][1].hit;
      const ov = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6;
      assert.ok(!ov, `${ks[i][0]} and ${ks[j][0]} share a touch`);
    }
  });
  test(`${portrait ? 'portrait' : 'landscape'} ${W}x${H}: keys stay on the stage, off the display, the slot and the now-playing band`, () => {
    const band = portrait ? { x0: 1386, y0: 127, x1: 1463, y1: 536 } : { x0: 950, y0: 490, x1: 1452, y1: 542 };
    for (const [id, k] of Object.entries(C.keys)) {
      const r = k.hit;
      assert.ok(r.x0 >= G.VB.x && r.x1 <= G.VB.x + G.VB.w && r.y0 >= G.VB.y && r.y1 <= G.VB.y + G.VB.h, `${id} on the stage`);
      const cx = Math.max(r.x0, Math.min(r.x1, G.DISP.x)), cy = Math.max(r.y0, Math.min(r.y1, G.DISP.y));
      assert.ok(Math.hypot(cx - G.DISP.x, cy - G.DISP.y) > G.DISP.bezel, `${id} clear of the display`);
      assert.ok(r.y0 > G.SLOT.y + G.SLOT.h, `${id} below the slot`);
      assert.ok(r.x1 <= band.x0 || r.x0 >= band.x1 || r.y1 <= band.y0 || r.y0 >= band.y1, `${id} clear of the now-playing band`);
    }
  });
}

test('the display stays clear of every disc size and of the landscape now-playing band', () => {
  for (const D of G.DISC_SIZES) { const L = G.discLayout(D.id); assert.ok(Math.hypot(G.DISP.x - L.cx, G.DISP.y - L.cy) > L.r + G.DISP.bezel + 10, D.id); }
  assert.ok(G.DISP.y + G.DISP.bezel < 490);
});

test('the first-run scan card sits off every disc size, the arm sweep (with its shadow), the keys and the now-playing band', () => {
  for (const portrait of [false, true]) {
    const r = G.emptySlot(portrait);
    let arm = Infinity; sweep((g) => { arm = Math.min(arm, G.segRectDist(g, r) - G.ARM_R); });
    assert.ok(arm >= G.ARM_SHADOW, `arm ${arm.toFixed(1)}`);
    for (const D of G.DISC_SIZES) {
      const L = G.discLayout(D.id), cx = Math.max(r.x0, Math.min(r.x1, L.cx)), cy = Math.max(r.y0, Math.min(r.y1, L.cy));
      assert.ok(Math.hypot(cx - L.cx, cy - L.cy) > L.r + 4, `${D.id}-inch disc`);
    }
    for (const [W, H] of portrait ? [[360, 724], [412, 859]] : [[915, 364]]) {
      const C = G.controlLayout(portrait, s0Of(portrait, W, H));
      for (const [id, k] of Object.entries(C.keys)) assert.ok(r.x1 <= k.hit.x0 || r.x0 >= k.hit.x1 || r.y1 <= k.hit.y0 || r.y0 >= k.hit.y1, id);
    }
    assert.ok(r.x0 >= G.VB.x && r.y1 <= G.VB.y + G.VB.h);
    if (!portrait) assert.ok(r.y1 <= 490, 'above the landscape band');
  }
});

test('portrait, default 12-inch disc: the label centre and the label title stay on screen (R1-31)', () => {
  for (const [W, H] of [[360, 724], [412, 859], [393, 796]]) {
    const c = K.camFor(true, W, H, 1, 8, K.PORTRAIT_TOP_PAD), M = c.M;
    const at = (x, y) => ({ x: M[0] * x + M[2] * y + M[4], y: M[1] * x + M[3] * y + M[5] });
    const L = G.discLayout('12'), ctr = at(L.cx, L.cy);
    assert.ok(ctr.x > 0 && ctr.y > 0, `${W}: label centre on screen (${ctr.x.toFixed(0)}, ${ctr.y.toFixed(0)})`);
    // the generated label prints the title 112 units from the centre: wherever the record has turned, that point is on screen
    for (let a = 0; a < 360; a += 5) {
      const r = a * Math.PI / 180, p = at(L.cx + Math.cos(r) * 112, L.cy + Math.sin(r) * 112);
      assert.ok(p.x > 0 && p.y > 0 && p.x < W, `${W}: title point at ${a} deg (${p.x.toFixed(0)}, ${p.y.toFixed(0)})`);
    }
    // the stage still fits: its four corners are inside the host
    for (const [x, y] of [[G.VB.x, G.VB.y], [G.VB.x + G.VB.w, G.VB.y + G.VB.h]]) { const p = at(x, y); assert.ok(p.x >= -0.5 && p.x <= W + 0.5 && p.y >= -0.5 && p.y <= H - 8 + 0.5, `${W}: corner (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`); }
  }
});

test('portrait top pad: the SVG viewBox and the canvas matrix agree', () => {
  const W = 360, H = 724, c = K.camFor(true, W, H, 1, 8, K.PORTRAIT_TOP_PAD), [vx, vy, vw, vh] = K.viewBoxFor(c, W, H).split(' ').map(Number);
  for (const [x, y] of [[278, 457], [1215, 300], [843, 265.5], [1463, -15]]) {
    const sx = 561 - (y + 15), sy = x - 222.5;                       // PORTRAIT_TRANSFORM
    const px = (sx - vx) / vw * W, py = (sy - vy) / vh * H;
    const mx = c.M[0] * x + c.M[2] * y + c.M[4], my = c.M[1] * x + c.M[3] * y + c.M[5];
    assert.ok(Math.abs(px - mx) < 0.05 && Math.abs(py - my) < 0.05, `${x},${y}: svg (${px.toFixed(2)}, ${py.toFixed(2)}) canvas (${mx.toFixed(2)}, ${my.toFixed(2)})`);
  }
});
