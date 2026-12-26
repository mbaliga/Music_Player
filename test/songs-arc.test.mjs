// The Songs arc's pure maths (src/songs/songs-arc-model.js): bucketing a library by category, the dial's geometry in portrait and in
// landscape, angle <-> value mapping, snapping, labels and spokes; and the Songs zoom ladder (arc -> list) in songs-view.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare } from '../src/songs/songs-model.js';
import {
  CATEGORIES, bucketize, indexOfKey, shorten, arcGeometry, polar, thetaAt, radiusAt, ringAt, wrapAngle, valuePitch, spokeThetas, spokeAt,
  rotationOf, clampRotation, indexAt, snapRotation, indexAtTheta, dragRotation, visibleRange, labelStride, labelAngle, valueText,
  EDGE_PAD, TICK_MIN_PX, TICK_MAX_PX, VALUE_BAND,
} from '../src/songs/songs-arc-model.js';
import { ZoomCursor } from '../src/vendor/zoom-ladder/index.js';

const T = (title, over = {}) => ({ id: `id-${title}`, title, artist: 'Zed', album: 'LP', durationSec: 100, added: 1000, ...over });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const LIB = [
  T('banana', { genre: 'Jazz', artist: 'Mara', year: 1999 }),
  T('Apple', { genre: 'jazz ', artist: 'Ábel', albumArtist: 'Various', year: 2004 }),
  T('cherry', { genre: 'Rock', artist: 'mara', year: 1999 }),
  T('Éclair', { genre: '', artist: '', year: 0 }),
  T('3 Doors', { genre: 'Jázz', artist: 'Zed', year: '1987' }),
  T('日本', { genre: 'Folk', artist: 'Ábel', year: 'n/a' }),
  T('Avocado', { genre: 'Rock', artist: 'Mara', album: 'A', trackNo: 2, year: 2004 }),
  T('Almond', { genre: 'Rock', artist: 'Mara', album: 'A', trackNo: 1, year: 2004 }),
];
const titles = (b) => b.rows.map((e) => e.t.title);
const everyOnce = (buckets) => { const ids = buckets.flatMap((b) => b.rows.map((e) => e.t.id)); return ids.length === LIB.length && new Set(ids).size === LIB.length; };

test('All: one bucket per first letter of the title that has songs, A-Z then #; songs by title inside', () => {
  const b = bucketize(prepare(LIB), 'all');
  assert.deepEqual(b.map((x) => x.key), ['A', 'B', 'C', 'E', '#']);
  assert.deepEqual(titles(b[0]), ['Almond', 'Apple', 'Avocado']);
  assert.deepEqual(titles(b[4]), ['3 Doors', '日本']);
  assert.ok(everyOnce(b));
});

test('Genre: folded together (case, accents, spaces), named by the first spelling met, A-Z, "No genre" last', () => {
  const b = bucketize(prepare(LIB), 'genre');
  assert.deepEqual(b.map((x) => x.label), ['Folk', b[1].label, 'Rock', 'No genre']);
  assert.equal(b[1].key, 'jazz');
  assert.equal(b[1].rows.length, 3, 'Jazz, "jazz " and Jázz are one genre');
  assert.equal(b[3].key, '');
  assert.deepEqual(titles(b[3]), ['Éclair']);
  // inside a genre: artist by artist, album by album, in track order
  assert.deepEqual(titles(b[2]), ['Almond', 'Avocado', 'cherry']);
  assert.ok(everyOnce(b));
});

test('Artist: album artist first, else artist; folded; "Unknown artist" last', () => {
  const b = bucketize(prepare(LIB), 'artist');
  assert.deepEqual(b.map((x) => x.key), ['abel', 'mara', 'various', 'zed', '']);
  assert.equal(b.find((x) => x.key === 'mara').rows.length, 4, 'Mara and mara are one artist');
  assert.deepEqual(titles(b.find((x) => x.key === 'various')), ['Apple']);
  assert.equal(b[4].label, 'Unknown artist');
  assert.ok(everyOnce(b));
});

test('Year: oldest first, years kept as numbers (not strings), bad / missing years under "No year" last', () => {
  const b = bucketize(prepare(LIB), 'year');
  assert.deepEqual(b.map((x) => x.key), ['1987', '1999', '2004', '']);
  assert.equal(b[3].label, 'No year');
  assert.deepEqual(titles(b[3]).sort(), ['Éclair', '日本'].sort());
  assert.ok(everyOnce(b));
  const many = bucketize(prepare([T('a', { year: 2010 }), T('b', { year: 999 }), T('c', { year: 1990 }), T('d', { year: 3001 })]), 'year');
  assert.deepEqual(many.map((x) => x.key), ['1990', '2010', ''], '999 and 3001 are not years');
});

test('bucketing: an unknown category is All; empty and missing input give no buckets; remembered keys find their bucket', () => {
  assert.deepEqual(bucketize(prepare(LIB), 'nope').map((x) => x.key), bucketize(prepare(LIB), 'all').map((x) => x.key));
  assert.deepEqual(bucketize([], 'genre'), []);
  assert.deepEqual(bucketize(null, 'year'), []);
  const b = bucketize(prepare(LIB), 'genre');
  assert.equal(indexOfKey(b, 'rock'), 2);
  assert.equal(indexOfKey(b, 'gone'), 0);
  assert.equal(CATEGORIES.map((c) => c.id).join(), 'all,genre,artist,year');
});

test('shorten: labels on the ticks are cut with an ellipsis; the readout keeps the whole name', () => {
  assert.equal(shorten('Short'), 'Short');
  assert.equal(shorten('A Very Long Artist Name Indeed', 12), 'A Very Long\u2026');
  assert.equal(shorten('A Very Long Artist Name Indeed', 12).length, 12);
  const b = bucketize(prepare([T('x', { artist: 'A Very Long Artist Name Indeed' })]), 'artist');
  assert.equal(b[0].label, 'A Very Long Artist Name Indeed');
});

test('portrait geometry: the dial hugs the bottom edge, its apex at the top of its box, centred, the centre off-screen below', () => {
  const g = arcGeometry(412, 200);
  assert.equal(g.landscape, false);
  const apex = polar(g, g.R, 0);
  assert.ok(near(apex.x, 206) && near(apex.y, EDGE_PAD), `apex at (${apex.x}, ${apex.y})`);
  assert.ok(g.cy > 200, 'the centre sits below the box');
  // the visible slice ends on the box's sides (not inside the box), symmetric
  const l = polar(g, g.R, -g.half), r = polar(g, g.R, g.half);
  assert.ok(near(l.x, 0, 1e-6) && near(r.x, 412, 1e-6), `ends ${l.x}, ${r.x}`);
  assert.ok(l.y < 200 && near(l.y, r.y), 'both ends still inside the box, level');
  // +θ runs to the right
  assert.ok(polar(g, g.R, 0.1).x > apex.x);
  assert.ok(g.rValueIn === g.R - VALUE_BAND && g.rSpoke < g.rValueIn && g.rSpokeIn < g.rSpoke);
});

test('landscape geometry: the dial hugs the left edge, its apex at the right of its box, centred, the centre off-screen to the left', () => {
  const g = arcGeometry(200, 340);
  assert.equal(g.landscape, true, 'a box taller than wide is the landscape dial');
  const apex = polar(g, g.R, 0);
  assert.ok(near(apex.x, 200 - EDGE_PAD) && near(apex.y, 170), `apex at (${apex.x}, ${apex.y})`);
  assert.ok(g.cx < 0, 'the centre sits left of the box');
  const top = polar(g, g.R, -g.half), bot = polar(g, g.R, g.half);
  assert.ok(near(top.y, 0, 1e-6) && near(bot.y, 340, 1e-6), `ends ${top.y}, ${bot.y}`);
  assert.ok(polar(g, g.R, 0.1).y > apex.y, '+θ runs down');
  // the orientation can be forced either way
  assert.equal(arcGeometry(200, 340, { landscape: false }).landscape, false);
  assert.equal(arcGeometry(412, 200, { landscape: true }).landscape, true);
});

test('angles: thetaAt inverts polar in both orientations; wrapAngle stays in (−π, π]; rings by radius', () => {
  for (const g of [arcGeometry(412, 200), arcGeometry(200, 340), arcGeometry(915, 230)]) {
    for (const th of [-0.6, -0.2, 0, 0.15, 0.5]) {
      const p = polar(g, g.R - 20, th);
      assert.ok(near(thetaAt(g, p.x, p.y), th, 1e-9), `θ ${th}`);
      assert.ok(near(radiusAt(g, p.x, p.y), g.R - 20, 1e-9));
    }
    assert.equal(ringAt(g, ...Object.values(polar(g, g.R - 10, 0.1))), 'value');
    assert.equal(ringAt(g, ...Object.values(polar(g, g.rSpoke, 0.1))), 'spoke');
    assert.equal(ringAt(g, ...Object.values(polar(g, g.R + 60, 0))), null);
  }
  assert.ok(near(wrapAngle(3 * Math.PI), Math.PI)); assert.ok(near(wrapAngle(-3 * Math.PI / 2), Math.PI / 2)); assert.ok(near(wrapAngle(0.25), 0.25));
});

test('pitch: ticks never closer than the minimum, spread out (up to a maximum) when a category has few values', () => {
  const g = arcGeometry(412, 200);
  assert.ok(near(valuePitch(g, 2000) * g.R, TICK_MIN_PX));
  assert.ok(near(valuePitch(g, 2) * g.R, TICK_MAX_PX));
  const mid = valuePitch(g, 12) * g.R;
  assert.ok(mid > TICK_MIN_PX && mid < TICK_MAX_PX && near(mid, (2 * g.half * g.R) / 12), `12 values spread across the arc (${mid} px)`);
  assert.ok(valuePitch(g, 0) > 0);
});

test('rotation <-> value: the pointer reads round(rotation / pitch), clamped; snapping lands on a value; taps land on the tick', () => {
  const p = 0.08, n = 27;
  assert.equal(indexAt(0, p, n), 0);
  assert.equal(indexAt(rotationOf(5, p), p, n), 5);
  assert.equal(indexAt(5.49 * p, p, n), 5); assert.equal(indexAt(5.51 * p, p, n), 6);
  assert.equal(indexAt(-1, p, n), 0); assert.equal(indexAt(99, p, n), 26);
  assert.equal(indexAt(0.3, p, 0), -1);
  assert.ok(near(snapRotation(5.4 * p, p, n), 5 * p)); assert.ok(near(snapRotation(40, p, n), 26 * p));
  assert.equal(clampRotation(-0.5, p, n), 0); assert.ok(near(clampRotation(9, p, n), 26 * p)); assert.equal(clampRotation(0.5, p, 1), 0);
  // a tap 3 ticks clockwise of the pointer picks the value three on
  assert.equal(indexAtTheta(rotationOf(4, p), 3 * p, p, n), 7);
  assert.equal(indexAtTheta(rotationOf(4, p), -3 * p, p, n), 1);
  for (let i = 0; i < n; i++) assert.equal(indexAt(rotationOf(i, p), p, n), i);
});

test('dragging: the scale follows the finger; portrait finger right shows earlier values, landscape finger down does too', () => {
  for (const g of [arcGeometry(412, 200), arcGeometry(200, 340)]) {
    const p = valuePitch(g, 40), rot0 = rotationOf(10, p);
    const a = polar(g, g.R - 10, 0), b = polar(g, g.R - 10, 2 * p);   // finger moves two ticks clockwise (right / down)
    const rot = dragRotation(rot0, thetaAt(g, a.x, a.y), thetaAt(g, b.x, b.y));
    assert.equal(indexAt(rot, p, 40), 8, `${g.landscape ? 'landscape' : 'portrait'}: the value two ticks back comes under the pointer`);
    assert.equal(indexAt(dragRotation(rot0, 0, -3 * p), p, 40), 13);
  }
  // across the ±π seam the step is still the short way round
  assert.ok(near(dragRotation(1, Math.PI - 0.01, -Math.PI + 0.01), 1 - 0.02, 1e-9));
});

test('visible range: only the ticks on screen (plus a margin) are drawn, clipped to the list', () => {
  const p = 0.08;
  assert.deepEqual(visibleRange(rotationOf(10, p), p, 100, 0.4, 0), [5, 15]);
  assert.deepEqual(visibleRange(rotationOf(10, p), p, 100, 0.4, 2), [3, 17]);
  assert.deepEqual(visibleRange(0, p, 100, 0.4, 2), [0, 7]);
  assert.deepEqual(visibleRange(rotationOf(99, p), p, 100, 0.4, 2), [92, 99]);
  assert.deepEqual(visibleRange(0, p, 0, 0.4), [0, -1]);
});

test('labels: tangential and upright at the apex in portrait (strided so names never overlap), radial and level in landscape', () => {
  const gp = arcGeometry(412, 200), gl = arcGeometry(200, 340);
  assert.ok(near(labelAngle(gp, 0), 0) && near(labelAngle(gl, 0), 0), 'level at the pointer either way');
  assert.ok(near(labelAngle(gp, 0.2), 0.2 * 180 / Math.PI), 'portrait labels turn with the arc');
  const p = valuePitch(gp, 300);
  assert.equal(labelStride(gp, p, 1), 1, 'letters fit on every tick');
  assert.equal(labelStride(gp, p, 4), 2, 'years every other tick');
  const names = labelStride(gp, p, 12);
  assert.ok(names >= 3 && (names * p * gp.R) >= 12 * 7 + 10, `names every ${names} ticks`);
  assert.equal(labelStride(gl, valuePitch(gl, 300), 12), 1, 'radial labels stack along the ring, one per tick');
});

test('spokes: four, a fan centred on the apex, all on screen, at least a label apart when there is room; the nearest spoke wins', () => {
  for (const g of [arcGeometry(412, 200), arcGeometry(360, 184), arcGeometry(200, 340), arcGeometry(176, 300)]) {
    const th = spokeThetas(g);
    assert.equal(th.length, 4);
    assert.ok(near(th[0], -th[3]) && near(th[1], -th[2]), 'symmetric');
    assert.ok(th.every((t, i) => i === 0 || t > th[i - 1]), 'in order: All, Genre, Artist, Year clockwise');
    assert.ok(Math.abs(th[3]) < g.spokeHalf, `the outer spokes are on screen (${th[3]} < ${g.spokeHalf})`);
    assert.equal(spokeAt(g, th[2] + 0.01), 2); assert.equal(spokeAt(g, -5), 0); assert.equal(spokeAt(g, 5), 3);
    for (const t of th) { const p = polar(g, g.rSpoke, t); assert.ok(p.x > 0 && p.y > 0 && p.x < g.bw && p.y < g.bh, `spoke label inside the box (${p.x}, ${p.y})`); }
  }
});

test('valueText names the category, the value and its count', () => {
  const b = bucketize(prepare(LIB), 'genre');
  assert.equal(valueText('genre', b[2]), 'Genre Rock, 3 songs');
  const a = bucketize(prepare(LIB), 'all');
  assert.equal(valueText('all', a[1]), 'Titles starting with B, 1 song');
  assert.match(valueText('all', a[4]), /digit or another script, 2 songs/);
  assert.equal(valueText('year', null), 'Year: no songs');
});

test('the Songs ladder: arc (bespoke), grid, then list; fingers together step out a rung at a time, apart step back, the ends are closed', async () => {
  const { songsLadder, LAYOUTS, gridCols, tileGlyph } = await import('../src/songs/songs-view.js');
  const l = songsLadder();
  assert.deepEqual(l.rungs.map((r) => [r.key, r.kind]), [['arc', 'BESPOKE'], ['grid', 'GRID'], ['list', 'LIST']]);
  assert.deepEqual([...LAYOUTS], ['arc', 'grid', 'list']);
  const c = new ZoomCursor(l, { startIndex: 0 });
  assert.equal(c.onScale(0.7), 1, 'fingers together: out to the grid');
  c.endGesture();
  assert.equal(c.onScale(0.7), 1, 'and again: out to the list');
  assert.equal(c.onScale(0.5), 0, 'already at the list: nothing further');
  c.endGesture();
  assert.equal(c.onScale(1.5), -1, 'fingers apart: back in to the grid');
  assert.equal(c.index, 1);
  assert.equal(gridCols(360), 2, 'a 360 px phone: two tiles a row'); assert.equal(gridCols(412), 2);
  assert.ok(gridCols(915) >= 5, 'landscape: more across'); assert.equal(gridCols(0), 2, 'never fewer than two');
  assert.equal(tileGlyph('apple'), 'A'); assert.equal(tileGlyph('  (99) Luftballons'), '9'); assert.equal(tileGlyph('…'), '\u266A'); assert.equal(tileGlyph('été'), 'É');
});

test('spoke names sit wholly inside the dial box and clear of its faded edge, at phone sizes in both orientations (R1-28; the dial is 32vh, 184-248 px)', async () => {
  const M = await import('../src/songs/songs-arc-model.js');
  for (const [w, h, land] of [[360, 248, false], [412, 248, false], [360, 205, false], [412, 230, false], [248, 284, true], [248, 356, true], [200, 284, true], [274, 300, true]]) {
    const g = M.arcGeometry(w, h, { landscape: land });
    M.spokeThetas(g).forEach((t, k) => {
      const ang = M.labelAngle(g, t), n = M.CATEGORIES[k].label.length;
      const r = M.spokeLabelRadius(g, t, ang, n), p = M.polar(g, r, t), e = M.spokeLabelHalf(n, ang);
      const where = `${w}x${h}${land ? ' landscape' : ''} ${M.CATEGORIES[k].label}`;
      assert.ok(p.x - e.hx >= 0 && p.x + e.hx <= w, `${where}: inside left/right (${Math.round(p.x - e.hx)}..${Math.round(p.x + e.hx)})`);
      const fade = land ? M.DIAL_FADE_LAND_PX : M.DIAL_FADE_PX;
      assert.ok(p.y + e.hy <= h - fade + 0.5, `${where}: above the faded bottom edge (${Math.round(p.y + e.hy)} of ${h})`);
      if (land) assert.ok(p.y - e.hy >= fade - 0.5, `${where}: below the faded top edge`);
      assert.ok(r <= g.rSpokeOut, `${where}: never into the value ring`);
    });
  }
});
