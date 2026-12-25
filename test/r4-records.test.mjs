// r4-records.test.mjs — round 4 (records): the card file's depth (R4-08), the sleeve back's colour (R4-09), the speed keys' order (R4-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardPoses, cardBand, cardRise, CARD } from '../src/browse/record-bin.js';
import { tintOf } from '../src/turntable/library.js';
import { BTN, controlLayout } from '../src/turntable/geometry.js';

test('card file (R4-08): the cards behind fill the room above the front card, each a band higher, the bands closing up with depth', () => {
  const size = 300, room = 250, P = cardPoses(20, 5, size, CARD, room), band = cardBand(size, room);
  assert.ok(band >= CARD.minBand * size && band <= CARD.maxBand * size);
  // the top edge of card d (the art's top, on screen) stands cardRise(d) above the front card's: translateY + the leaned, scaled height
  const rise = (p) => { const a = p.rotX * Math.PI / 180, s = p.scale; return s * size * Math.cos(a) * CARD.persp / (CARD.persp + s * size * Math.sin(a)) - size - p.y; };
  let prevBand = Infinity;
  for (let d = 1; d <= CARD.bands; d++) {
    const p = P[5 + d], r = rise(p), step = r - rise(P[5 + d - 1]);
    assert.ok(Math.abs(r - cardRise(d, band)) < 0.01, `card ${d} stands ${r.toFixed(1)} px up`);
    assert.ok(step > 0 && step <= prevBand + 1e-9, `card ${d} shows a band of ${step.toFixed(1)} px, no wider than the one in front`);
    assert.ok(p.shade > P[5 + d - 1].shade && p.shade <= 0.55, 'darker the deeper it stands');
    prevBand = step;
  }
  assert.ok(Math.abs(cardRise(CARD.bands, band) - room) < 1, 'the bands fill the room above the front card');
  assert.equal(P[5].y, 0); assert.equal(P[5].rotX, 0);
  // a short screen: the band never closes past minBand; no room given: the old tab height
  assert.equal(cardBand(size, 10), CARD.minBand * size);
  assert.equal(cardBand(size, null), CARD.tab * size);
  // near the end of the library the few cards left behind share the room: wider bands, so the space above the front card is not left bare
  const end = cardPoses(8, 5, size, CARD, room);   // two cards behind
  assert.ok(end[6].band > P[6].band, `wider bands near the end (${end[6].band.toFixed(1)} > ${P[6].band.toFixed(1)})`);
  // a card between two places (the file moving) stands between them
  assert.ok(Math.abs(cardRise(1.5, band) - (band + 0.5 * band * CARD.recede)) < 1e-9);
});

test('sleeve back (R4-09): its colour is the cover\'s most colourful half, never a pale board under light text', () => {
  const px = (...cols) => Uint8ClampedArray.from(cols.flatMap(([r, g, b]) => [r, g, b, 255]));
  // a many-coloured cover: the grey half is set aside, the colour comes from the coloured half
  const t = tintOf(px([128, 128, 128], [128, 128, 128], [200, 40, 120], [180, 30, 110]));
  const [r, g, b] = t.match(/\d+/g).map(Number);
  assert.ok(r > g * 2 && r > b, t);
  // a pale yellow cover is held down to a relative luminance of about 0.45
  const [yr, yg, yb] = tintOf(px([255, 245, 120])).match(/\d+/g).map(Number);
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  assert.ok(0.2126 * lin(yr) + 0.7152 * lin(yg) + 0.0722 * lin(yb) <= 0.455);
  assert.equal(tintOf(new Uint8ClampedArray(0)), '');
  assert.equal(tintOf(Uint8ClampedArray.from([10, 10, 10, 0])), '', 'transparent pixels say nothing');
});

test('speed keys (R4-10): 33, 45 and 78 stand together in one column, in order, the nudges beside them', () => {
  assert.equal(BTN.b33.x, BTN.b45.x); assert.equal(BTN.b45.x, BTN.b78.x);
  // landscape: 78 above 45 above 33 (faster is up); portrait turns the stage a quarter, so the row reads 33 45 78 from the left
  assert.ok(BTN.b78.y < BTN.b45.y && BTN.b45.y < BTN.b33.y);
  assert.equal(BTN.b45.y - BTN.b78.y, BTN.b33.y - BTN.b45.y, 'evenly spaced, no key between them');
  assert.ok(BTN.bp.x === BTN.bm.x && BTN.bp.y < BTN.bm.y, '+ above - beside them');
  assert.equal(BTN.bp.y, BTN.b45.y); assert.equal(BTN.bm.y, BTN.b33.y);
  for (const portrait of [false, true]) {
    const { keys } = controlLayout(portrait, 0.3);
    const cells = Object.values(keys).map((k) => `${Math.round(k.x)},${Math.round(k.y)}`);
    assert.equal(new Set(cells).size, cells.length, 'no two keys share a cell');
  }
});
