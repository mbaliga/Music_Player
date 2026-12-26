// turntable-search-key.test.mjs — R1-07 on the turntable: the one round search key sits in the bottom-right corner of the full player
// (src/shell/last.css: 48 px, 6 px in, portrait; 56 px, 12 px in, landscape) and nothing of the deck lies under it: no key's hit area or
// drawn face, not the arm's slot, not the arm anywhere in its sweep at any disc size, and not the now-playing band (its time and the end of the
// seek bar). Checked on the stage hosts of the phones the app is toured at, with no mini player (with one, the stage ends 76 px higher).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../src/turntable/geometry.js';
import * as K from '../src/turntable/camera.js';

// [portrait, viewport W, viewport H, header height]: the stage host is the viewport under the header
const PHONES = [[true, 360, 780, 56], [true, 412, 915, 56], [true, 393, 852, 56], [false, 915, 412, 48], [false, 852, 393, 48], [false, 780, 360, 48]];
const ZONE = { port: 48 + 6 + 4, land: K.KEY_ZONE };   // portrait: the 48 px key, 6 px in, and 4 px of air (the arm slot ends 6 px short of the key at 360 px)
const meets = (a, z) => a.left < z.right && a.right > z.left && a.top < z.bottom && a.bottom > z.top;
const box = (M, r) => K.mapRect(M, r.x0, r.y0, r.x1, r.y1);

for (const [portrait, VW, VH, head] of PHONES) {
  test(`${VW}x${VH}: the bottom-right search key covers nothing of the turntable`, () => {
    const W = VW, H = VH - head;
    const cam = K.camFor(portrait, W, H, 1, portrait ? K.STAGE_RESERVE.port : K.STAGE_RESERVE.land, portrait ? K.PORTRAIT_TOP_PAD : 0), M = cam.M;
    const zs = portrait ? ZONE.port : ZONE.land, zone = { left: W - zs, right: W, top: H - zs, bottom: H };
    for (const [id, k] of Object.entries(G.controlLayout(portrait, cam.s0).keys)) {
      assert.ok(!meets(box(M, k.hit), zone), `${id}: hit area under the search key`);
      assert.ok(!meets(box(M, k.bg), zone), `${id}: key face under the search key`);
    }
    assert.ok(!meets(box(M, { x0: G.SLOT.x, y0: G.SLOT.y, x1: G.SLOT.x + G.SLOT.w, y1: G.SLOT.y + G.SLOT.h }), zone), 'the arm slot');
    const r = G.ARM_R * cam.s;
    for (const D of G.DISC_SIZES) {
      const L = G.discLayout(D.id);
      for (let i = 0; i <= 20; i++) for (let j = 0; j <= 10; j++) {
        const g = G.armSegment(i / 20, j / 10, L);
        for (let u = 0; u <= 1; u += 0.05) {
          const p = K.mapRect(M, g.x0 + (g.x1 - g.x0) * u, g.y0 + (g.y1 - g.y0) * u, g.x0 + (g.x1 - g.x0) * u, g.y0 + (g.y1 - g.y0) * u);
          assert.ok(!meets({ left: p.left - r, right: p.left + r, top: p.top - r, bottom: p.top + r }, zone), `the arm (${D.id}", s ${i / 20}, deploy ${j / 10})`);
        }
      }
    }
    const b = K.hudBox(M, portrait ? K.HUD_BAND.port : K.HUD_BAND.land, W, H, portrait ? K.STAGE_RESERVE.port : K.STAGE_RESERVE.land);
    assert.ok(!meets({ left: b.left, right: b.left + b.width, top: b.top, bottom: b.top + b.height }, zone), 'the now-playing band (time, seek bar end)');
    assert.ok(b.width > 200, 'the band keeps room for the title and the seek bar');
  });
}

test('hudBox: a band that reaches the bottom-right corner stops short of the key; one that does not is left alone', () => {
  const M = [1, 0, 0, 1, 0, 0];
  assert.equal(K.hudBox(M, [100, 300, 900, 360], 915, 364, 4).width, 915 - K.KEY_ZONE - 100);
  assert.equal(K.hudBox(M, [100, 100, 900, 160], 915, 364, 4).width, 800, 'high on the screen: full width');
});
