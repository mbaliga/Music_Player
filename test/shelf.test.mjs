// The shared shelf's ladder: the bespoke view first, then grid, small grid, list; the remembered rung is never the bespoke view.
import test from 'node:test';
import assert from 'node:assert/strict';
import { shelfLadder, rememberedRung } from '../src/browse/shelf.js';
import { ZoomCursor } from '../src/vendor/zoom-ladder/index.js';

test('shelf ladder runs bespoke -> grid -> small grid -> list', () => {
  const L = shelfLadder('Carousel');
  assert.deepEqual(L.rungs.map((r) => r.key), ['bespoke', 'grid', 'grid-small', 'list']);
  assert.deepEqual(L.rungs.map((r) => r.kind), ['BESPOKE', 'GRID', 'GRID', 'LIST']);
  assert.equal(L.rungs[0].label, 'Carousel');
});

test('remembered rung falls back to the grid and never to the bespoke view', () => {
  const L = shelfLadder();
  assert.equal(rememberedRung(L, null), 1);
  assert.equal(rememberedRung(L, 'nope'), 1);
  assert.equal(rememberedRung(L, 'bespoke'), 1);
  assert.equal(rememberedRung(L, 'list'), 3);
});

test('fingers together step out one rung per ~25% spread change; apart steps back in, closed at the ends', () => {
  const L = shelfLadder();
  const c = new ZoomCursor(L, { startIndex: 1 });
  assert.equal(c.onScale(0.78), 1); assert.equal(c.rung.key, 'grid-small');
  assert.equal(c.onScale(0.78), 1); assert.equal(c.rung.key, 'list');
  assert.equal(c.onScale(0.5), 0); assert.equal(c.rung.key, 'list');     // closed end
  c.endGesture();
  assert.ok(c.onScale(1 / 0.78) < 0); assert.equal(c.rung.key, 'grid-small');
});
