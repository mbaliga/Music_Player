// record-bin.test.mjs — the record bin / card file poses (src/browse/record-bin.js), without a DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binPoses, binLayout, rowX, cardPoses, cursorFromX, tabLetter, indexTabs, BIN, CARD } from '../src/browse/record-bin.js';
import { shelfLadder, rememberedRung } from '../src/browse/shelf.js';

test('bin: packed tight away from the cursor, open around it, the sleeve under the finger faces you and rises', () => {
  const size = 200, P = binPoses(40, 20, size);
  const c = P[20];
  assert.ok(Math.abs(c.x) < 1e-3); assert.ok(Math.abs(c.rotY) < 1e-9); assert.ok(c.y < -0.1 * size);
  const gap = (i) => P[i + 1].x - P[i].x;
  assert.ok(gap(20) > 0.6 * size, 'the fan opens at the cursor');
  assert.ok(gap(30) < 0.1 * size && gap(30) > 0.08 * size, 'packed tight further along');
  assert.ok(P[30].rotY < -BIN.turn * 0.95 && P[10].rotY > BIN.turn * 0.95, 'packed sleeves turn toward the cursor from either side');
  assert.ok(P[21].rotZ > 0 && P[19].rotZ < 0, 'neighbours lean apart');
  assert.ok(P[20].z > P[21].z && P[21].z > P[25].z, 'the cursor sleeve stands in front');
  assert.equal(binPoses(60, 30, size)[0].visible, false, 'far sleeves get no node');
  for (let i = 1; i < P.length; i++) if (P[i].visible && P[i - 1].visible) assert.ok(P[i].x > P[i - 1].x, 'the row keeps its order');
});

test('bin: a cursor between sleeves eases the fan along (continuous)', () => {
  const a = binPoses(10, 4, 200), b = binPoses(10, 4.01, 200);
  for (let i = 0; i < 10; i++) assert.ok(Math.abs(a[i].x - b[i].x) < 3);
});

test('card file: behind the cursor the cards stand stacked into depth, before it they have flipped forward', () => {
  const P = cardPoses(30, 10, 260);
  assert.ok(P[10].rotX === 0 && Math.abs(P[10].y) === 0); assert.equal(P[10].scale, 1);
  assert.ok(P[11].y < 0 && P[12].y < P[11].y, 'each card behind stands higher (its tab shows)');
  assert.ok(P[12].scale < P[11].scale && P[12].zt < P[11].zt, 'and further into depth');
  assert.ok(P[9].rotX <= -CARD.flip + 0.01 && P[9].z > P[10].z, 'the card before it has flipped forward, in front');
  assert.equal(P[10 + CARD.behind + 1].visible, false); assert.equal(P[10 - CARD.ahead - 1].visible, false);
});

test('finger x maps the whole row across the width; tab letters file as the library sorts (no article skipped, accents folded)', () => {
  assert.equal(cursorFromX(0, 900, 50, 50), 0); assert.equal(cursorFromX(900, 900, 50, 50), 49); assert.equal(cursorFromX(450, 900, 51, 50), 25);
  assert.equal(cursorFromX(100, 900, 1), 0);
  assert.equal(tabLetter('The Night Shift'), 'T'); assert.equal(tabLetter('  ...'), '#'); assert.equal(tabLetter('ébène'), 'E'); assert.equal(tabLetter('1999'), '1');
});

test('shelf ladder: a page may add its own rung between its bespoke view and the grid, and it is the first one a pinch reaches', () => {
  const L = shelfLadder('Carousel', [{ key: 'bin', label: 'Record bin', mount: () => ({ destroy() {} }) }]);
  assert.deepEqual(L.rungs.map((r) => r.key), ['bespoke', 'bin', 'grid', 'grid-small', 'list']);
  assert.equal(L.rungs[1].kind, 'BESPOKE'); assert.equal(typeof L.rungs[1].payload.mount, 'function');
  assert.equal(rememberedRung(L, null), 1);
  assert.deepEqual(shelfLadder('Stack').rungs.map((r) => r.key), ['bespoke', 'grid', 'grid-small', 'list']);
});

test('bin layout: the row uses the width; the first and last sleeves stand whole at the ends (landscape, R2 review)', () => {
  const size = 174, W = 915, m = 12;
  const edges = (n, c) => { const L = binLayout(n, c, size, W, m); return [L.anchor + rowX(-c, size, L.knobs) - size / 2, L.anchor + rowX(n - 1 - c, size, L.knobs) + size / 2, L]; };
  // a few records: the packed gap opens up so the row spans most of the bin, centred, every sleeve whole at every cursor
  for (const c of [0, 3, 7]) {
    const [lo, hi, L] = edges(8, c);
    assert.ok(lo >= m - 0.5 && hi <= W - m + 0.5, `8 sleeves, cursor ${c}: ${lo.toFixed(0)}..${hi.toFixed(0)}`);
    assert.ok(hi - lo >= 0.6 * W, `the row uses the width (${(hi - lo).toFixed(0)} px)`);
    assert.ok(L.packed > BIN.packed);
  }
  // a long bin: it slides; the first sleeve is whole at the left when the cursor is on it, the last whole at the right
  const [lo0] = edges(60, 0), [, hiN] = edges(60, 59);
  assert.ok(Math.abs(lo0 - m) < 0.5 && Math.abs(hiN - (W - m)) < 0.5);
  assert.equal(binLayout(60, 0, size, W, m).packed, BIN.packed);
  // the sleeve under the cursor stays on screen as it travels, and the finger mapping lands it under the finger
  for (const c of [0, 10, 30, 59]) {
    const L = binLayout(60, c, size, W, m);
    assert.ok(L.anchor - size / 2 >= m - 0.5 && L.anchor + size / 2 <= W - m + 0.5, `cursor ${c} sleeve on screen`);
    assert.ok(Math.abs(cursorFromX(L.anchor, W, 60, L.pad) - c) < 1e-6, `cursor ${c} under the finger`);
  }
});

test('R8-08: the card file\'s tabs are a thumb index of the active sort: one tab per letter, sides in turn, none for a sort that is not alphabetical', () => {
  const by = (keys) => indexTabs(keys.map((k, i) => ({ title: 'Title ' + i, indexBy: k })));
  const T = by(['Arca', 'Aphex Twin', 'Burial', 'Boards of Canada', 'Brian Eno', 'Caribou', 'The Durutti Column']);
  assert.deepEqual(T.map((t) => t && t.letter), ['A', null, 'B', null, null, 'C', 'T']);
  assert.deepEqual(T.filter(Boolean).map((t) => t.side), ['r', 'l', 'r', 'l'], 'the tabbed cards take turns, right and left');
  assert.ok(by([null, null, null]).every((t) => t === null), 'genre / colour order: no tabs');
  assert.deepEqual(indexTabs([{ title: 'Night Shift' }, { title: 'Nocturne' }]).map((t) => t && t.letter), ['N', null], 'no indexBy: the title');
});
