// turntable-library-layout.test.mjs — the pure half of the turntable library: layout numbers, coverflow
// geometry, motion maths and the shelf-item adapter. (The expected layout numbers are the prototype's own
// layoutLib formulas worked by hand; see docs/TURNTABLE_LIBRARY.md.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  libraryLayout, coverPose, coverExtent, visibleRange, POOL_SIZE, dragFocus, flingTarget, easeStep, wheelStep, keyStep,
  formatDuration, totalDuration, clipText, albumsToCoverflow, builtinTestPressing, isBuiltinAlbum, TEST_PRESSING_ID, LIB_KNOBS, cleanTrackTitle, FLOW_COL, flowCol, LAND_SIDE_MIN, fanShift,
  flowHalfWidth, spreadFan, peekFit, BOTTOM_KEEP,
} from '../src/turntable/library-layout.js';
import { groupTracks, shelfItems } from '../src/albums.js';
import { hashSeed } from '../src/turntable/covers.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);

// ── layout ───────────────────────────────────────────────────────────────────
// R3-04: the owner's carousel reference at the size the width allows. Portrait: the centre cover a little over half the width (the largest whose
// fan, its covers stepping back in depth, stays in the tray), the tray just under the toolbar, and under the keys as many of the record's
// tracks as the height holds, so no band of empty screen is left (round 3 left 45% of a portrait screen empty). Landscape: the tray takes the
// left FLOW_COL of the width, the cover sized from the full height, the fan opened out to fill the tray. Fonts and rows as the prototype.
const CASES = [
  // [w, h, portrait, f1, f2, mh, pad, rhProto, rh]
  [1241, 561, false, 16, 14.1, 70, 87, 48, 48],
  [561, 1241, true, 16, 14.1, 70, 39, 48, 48],
  [582, 1162, true, 16, 14.1, 70, 41, 48, 48],
  [360, 780, true, 360 / 26, 12.2, 61, 25, 43, 44],
  [412, 915, true, 412 / 26, 13.9, 70, 29, 48, 48],
  [360, 680, true, 360 / 26, 12.2, 61, 25, 43, 44],     // the library's own box on a 360 x 780 phone (under the header and view switch)
  [412, 803, true, 412 / 26, 13.9, 70, 29, 48, 48],     // ... and on a 412 x 915 one
  [320, 640, true, 320 / 26, 10.8, 54, 22, 38, 44],
];
for (const [w, h, portrait, f1, f2, mh, pad, rhProto, rh] of CASES) {
  test(`libraryLayout ${w}x${h}`, () => {
    const L = libraryLayout({ width: w, height: h, portrait }), cs = L.cs;
    near(L.f1, f1); assert.equal(L.f2, f2); assert.equal(L.mh, mh); assert.equal(L.pad, pad);
    assert.equal(L.rhProto, rhProto); assert.equal(L.rh, rh);
    assert.ok(L.rh >= 44, 'touch target');
    assert.equal(L.fh, L.ct + cs + Math.round(cs * 0.07));
    const tray = w * L.col / 2 - LIB_KNOBS.trayInset - LIB_KNOBS.trayPad;
    assert.equal(L.col, portrait ? 1 : flowCol(w));
    assert.ok(coverExtent(3, cs, undefined, L.fan).right <= tray, 'the fan stays in its tray');
    if (portrait) {
      assert.ok(coverExtent(3, cs + 2, undefined, L.fan).right > tray, 'and the cover is as large as the tray allows');
      assert.ok(cs >= w * 0.5 && cs <= w * 0.58, `the centre cover is a little over half the width (${(cs / w).toFixed(2)})`);
      const gap = L.ct - cs * 0.08 - L.tbH;
      assert.ok(gap >= 12 && gap <= 20, `the tray starts just under the toolbar (${Math.round(gap)} px), no dead band`);
      const end = L.fh + L.mh + 58 + 6 + L.peekRows * L.rh;
      assert.ok(L.peekRows >= 2, `tracks stand under the keys (${L.peekRows})`);
      assert.ok(h - end >= BOTTOM_KEEP, 'the block clears the search key at the foot');
      assert.ok(h - end - BOTTOM_KEEP < L.rh, `and leaves no room for one more line (${Math.round(h - end - BOTTOM_KEEP)} px)`);
    } else {
      assert.ok(cs >= h * 0.55, `the cover is sized from the height (${cs} px)`);
      assert.ok(L.ct - cs * 0.08 >= 0 && L.ct + cs * 1.08 <= h, 'the tray stands inside the height');
      assert.equal(L.peekRows, 0, 'no lines under the keys: the column beside the tray holds the title and keys');
      assert.ok(tray - flowHalfWidth(cs, L.fan) <= 2, `the fan opens out to the tray's ends (${Math.round(tray - flowHalfWidth(cs, L.fan))} px short)`);
    }
  });
}

test('flowCol: the tray gives way on a small landscape phone, so the column beside it keeps its room (R4-06)', () => {
  assert.equal(flowCol(915), FLOW_COL); assert.equal(flowCol(1241), FLOW_COL);
  for (const w of [780, 800, 846, 896]) { const c = flowCol(w); assert.ok(c <= FLOW_COL && c >= 0.5 && w * (1 - c) >= LAND_SIDE_MIN - 1e-9, `${w}: ${c}`); }
  assert.equal(flowCol(500), 0.5, 'never under half the width');
  const L = libraryLayout({ width: 780, height: 312, portrait: false });
  assert.ok(L.tight && L.col < FLOW_COL, 'and its toolbar goes compact');
  assert.equal(libraryLayout({ width: 412, height: 803, portrait: true }).col, 1);
});

test('peekFit and spreadFan', () => {
  assert.equal(peekFit(300, 48), 6); assert.equal(peekFit(95, 48), 0, 'one lone line is not shown'); assert.equal(peekFit(-5, 48), 0); assert.equal(peekFit(NaN, 44), 0);
  const cs = 200, base = flowHalfWidth(cs);
  assert.equal(spreadFan(cs, base - 10), LIB_KNOBS, 'never closed up');
  const f = spreadFan(cs, base + 60); near(flowHalfWidth(cs, f), base + 60, 0.5);
  assert.ok(f.stepRatio > LIB_KNOBS.stepRatio && f.rotateDeg === LIB_KNOBS.rotateDeg);
  assert.ok(flowHalfWidth(cs, spreadFan(cs, 5000)) < 5000, 'at most twice as open');
});

// the owner's coverflow reference (R3-04): three covers a side, each turned into depth and smaller than the one in front (the rack recedes),
// each showing a recognisable slice of its art, overlapping, all inside the tray, with the centre cover clearly the biggest; at both phone
// widths and landscape
for (const [w, h, portrait] of [[360, 724, true], [412, 859, true], [393, 796, true], [915, 364, false], [852, 345, false]]) {
  test(`coverflow ${w}x${h}: three readable covers each side, receding, angled and overlapping, all inside the tray`, () => {
    const L = libraryLayout({ width: w, height: h, portrait }), cs = L.cs, K = LIB_KNOBS, fan = L.fan;
    const tray = w * L.col / 2 - K.trayInset;          // px from the flow's centre to the tray's inner edge
    let prevOuter = coverExtent(0, cs, undefined, fan).right, prevScale = 1;
    near(prevOuter, cs / 2, 1e-6);
    for (let o = 1; o <= 3; o++) {
      for (const sg of [1, -1]) {
        const p = coverPose(sg * o, cs, {}, fan), e = coverExtent(sg * o, cs, undefined, fan);
        assert.equal(p.opacity, 1, `cover ${sg * o} fully shown`);
        assert.ok(Math.abs(p.rot) >= 40 && Math.abs(p.rot) <= 60, `cover ${sg * o} turned into depth as in the reference (${p.rot} deg)`);
        assert.ok(sg > 0 ? e.right <= tray : -e.left <= tray, `cover ${sg * o} inside the tray`);
        assert.ok(sg > 0 ? e.left < prevOuter : -e.right < prevOuter, `cover ${sg * o} overlaps the one in front of it`);
      }
      const p = coverPose(o, cs, {}, fan), e = coverExtent(o, cs, undefined, fan), strip = e.right - prevOuter, art = strip / (e.right - e.left);
      assert.ok(p.scale < prevScale && p.scale <= 0.9, `cover ${o} stands further back than the one in front (scale ${p.scale.toFixed(2)})`);
      assert.ok(strip >= Math.max(20, cs * 0.1), `cover ${o} shows a slice of ${(strip / cs).toFixed(2)} of a cover (${Math.round(strip)} px)`);
      assert.ok(art >= 0.22 && art <= 0.6, `... which is ${(art * 100).toFixed(0)}% of its art`);
      prevOuter = e.right; prevScale = p.scale;
    }
    assert.ok(coverPose(4, cs, {}, fan).opacity === 0 && coverPose(3.3, cs, {}, fan).opacity > 0 && coverPose(3.3, cs, {}, fan).opacity < 1, 'the next cover fades in');
  });
}

test('fanShift: the fan stands balanced in its tray at the ends of the library, centred in the middle', () => {
  const cs = 180, n = 7;
  assert.equal(fanShift(3, n, cs), 0);
  assert.equal(fanShift(0, 1, cs), 0, 'one album: no shift');
  const first = fanShift(0, n, cs), last = fanShift(n - 1, n, cs);
  assert.ok(first < 0 && near(first, -last, 1e-9) === undefined, 'the first album moves the fan left, the last right, by the same');
  near(first, (cs / 2 - coverExtent(3, cs).right) / 2, 1e-9);
  // continuous while the fan moves
  for (let f = 0; f < 3; f += 0.05) assert.ok(Math.abs(fanShift(f + 0.05, n, cs) - fanShift(f, n, cs)) < cs * 0.08, `no jump at ${f.toFixed(2)}`);
});

test('libraryLayout: portrait defaults from the aspect, survives junk', () => {
  assert.equal(libraryLayout({ width: 400, height: 800 }).portrait, true);
  assert.equal(libraryLayout({ width: 800, height: 400 }).portrait, false);
  assert.equal(libraryLayout({ width: 500, height: 500 }).portrait, false);     // the prototype's `pw < ph`
  const z = libraryLayout({}); assert.ok(z.cs >= 0 && Number.isFinite(z.fh));
  assert.equal(libraryLayout({ width: 360, height: 780, portrait: true }).tbRows, 1);   // Scan and one Sort and filter key; the chips open under it
  assert.equal(libraryLayout({ width: 1241, height: 561, portrait: false }).tbRows, 1);   // landscape too: one row in the right-hand column
});

test('libraryLayout: font and row clamps', () => {
  assert.equal(libraryLayout({ width: 200, height: 400, portrait: true }).f1, 11);
  assert.equal(libraryLayout({ width: 4000, height: 2000, portrait: false }).f1, 16);
});

// ── coverflow geometry ───────────────────────────────────────────────────────
test('coverPose: centre, neighbours, far covers (the prototype updateFlow)', () => {
  const o = {}, cs = 200;
  coverPose(0, cs, o);
  assert.equal(o.x, 0); assert.equal(Math.abs(o.rot), 0); assert.equal(o.scale, 1); assert.equal(o.z, 100); assert.equal(o.shade, 0); assert.equal(o.opacity, 1);
  coverPose(1, cs, o);
  const K = LIB_KNOBS, s1 = cs * K.stepRatio, sf = cs * K.farRatio, sl = cs * K.farLast;
  near(o.x, s1); near(o.rot, -K.rotateDeg); near(o.scale, 1 - K.scaleDrop); assert.equal(o.z, 90); near(o.shade, K.shadeMax);
  coverPose(2, cs, o); assert.ok(o.shade > K.shadeMax, 'further covers are darker');
  coverPose(-1, cs, o);
  near(o.x, -s1); near(o.rot, K.rotateDeg);
  coverPose(3, cs, o);
  near(o.x, s1 + sf + sl); assert.equal(o.opacity, 1);
  coverPose(3.7, cs, o); assert.equal(o.opacity, 0);
  coverPose(.5, cs, o); near(o.x, s1 / 2); near(o.rot, -K.rotateDeg / 2); near(o.scale, 1 - K.scaleDrop / 2);
});

test('coverPose is continuous across |o| = 1', () => {
  const a = {}, b = {}; coverPose(.9999, 200, a); coverPose(1.0001, 200, b);
  assert.ok(Math.abs(a.x - b.x) < .1);
});

test('visibleRange: bounded window, never more nodes than the pool', () => {
  assert.deepEqual(visibleRange(0, 0), { lo: 0, hi: -1 });
  assert.deepEqual(visibleRange(0, 1), { lo: 0, hi: 0 });
  assert.deepEqual(visibleRange(0, 2000), { lo: 0, hi: 4 });
  for (let f = 0; f <= 1999; f += 0.137) {
    const r = visibleRange(f, 2000);
    assert.ok(r.hi - r.lo + 1 <= POOL_SIZE, `range at ${f}`);
    assert.ok(r.lo <= Math.round(f) && Math.round(f) <= r.hi);
    for (let k = r.lo; k <= r.hi; k++) assert.ok(Math.abs(k - f) <= LIB_KNOBS.fadeAt + 1.01);
  }
  // every index that is visible (opacity 1) is inside the range
  const o = {};
  for (let f = 5; f < 9; f += 0.05) {
    const r = visibleRange(f, 20);
    for (let k = 0; k < 20; k++) { coverPose(k - f, 200, o); if (o.opacity) assert.ok(k >= r.lo && k <= r.hi, `k=${k} f=${f}`); }
  }
  const slots = new Set(); const r = visibleRange(10.5, 100);
  for (let k = r.lo; k <= r.hi; k++) slots.add(k % POOL_SIZE);
  assert.equal(slots.size, r.hi - r.lo + 1);
});

// ── motion ───────────────────────────────────────────────────────────────────
test('dragFocus: finger right = previous album; clamped', () => {
  near(dragFocus(2, 0, 200, 5), 2);
  const step = 200 * LIB_KNOBS.stepRatio;
  near(dragFocus(2, step, 200, 5), 1);
  near(dragFocus(2, -step, 200, 5), 3);
  assert.equal(dragFocus(0, 999, 200, 5), 0);
  assert.equal(dragFocus(4, -999, 200, 5), 4);
  assert.equal(dragFocus(0, -50, 200, 0), 0);
});

test('flingTarget: rounds, adds momentum, is capped and clamped', () => {
  assert.equal(flingTarget(2.4, 0, 10), 2);
  assert.equal(flingTarget(2.6, 0, 10), 3);
  assert.equal(flingTarget(2.2, 5, 10), 3);          // 2.2 + .5 = 2.7
  assert.equal(flingTarget(2.2, -9, 10), 1);          // 2.2 - .9 = 1.3
  assert.equal(flingTarget(2, 500, 100), 7);          // capped at +5
  assert.equal(flingTarget(0.2, -50, 10), 0);
  assert.equal(flingTarget(8.7, 50, 10), 9);
  assert.equal(flingTarget(1, NaN, 10), 1);
  assert.equal(flingTarget(0, 3, 0), 0);
});

test('easeStep converges and snaps', () => {
  let f = 0, steps = 0;
  while (f !== 3 && steps++ < 600) f = easeStep(f, 3, 1 / 60);
  assert.equal(f, 3); assert.ok(steps < 120, `settled in ${steps} frames`);
  assert.equal(easeStep(2.9999, 3, 0.016), 3);
  assert.equal(easeStep(0, 5, 10), 5);                  // dt large: min(1, ..)
});

test('wheelStep / keyStep', () => {
  near(wheelStep(200 * LIB_KNOBS.stepRatio, 200), 1);
  assert.equal(keyStep(2, 'ArrowRight', 5), 3);
  assert.equal(keyStep(2, 'ArrowLeft', 5), 1);
  assert.equal(keyStep(0, 'ArrowLeft', 5), 0);
  assert.equal(keyStep(4, 'ArrowRight', 5), 4);
  assert.equal(keyStep(2, 'Home', 5), 0);
  assert.equal(keyStep(2, 'End', 5), 4);
  assert.equal(keyStep(2, 'PageDown', 5), 4);
  assert.equal(keyStep(2, 'a', 5), null);
  assert.equal(keyStep(2.4, 'ArrowRight', 5), 3);
});

// ── display helpers ──────────────────────────────────────────────────────────
test('formatDuration: m:ss, h:mm:ss, an em dash when unknown', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(59.6), '1:00');
  assert.equal(formatDuration(3725), '1:02:05');
  for (const v of [null, undefined, NaN, -1, Infinity]) assert.equal(formatDuration(v), '—');
});

test('totalDuration: null unless every track is known', () => {
  assert.equal(totalDuration([{ durationSec: 60 }, { durationSec: 30 }]), 90);
  assert.equal(totalDuration([{ durationSec: 60 }, { durationSec: null }]), null);
  assert.equal(totalDuration([]), null);
});

test('clipText bounds length and coerces', () => {
  assert.equal(clipText('x'.repeat(5000)).length, 200);
  assert.ok(clipText('x'.repeat(5000)).endsWith('…'));
  assert.equal(clipText(undefined), '');
  assert.equal(clipText(12), '12');
  assert.equal(clipText('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');   // text, never markup: the DOM uses textContent
});

// ── adapter ──────────────────────────────────────────────────────────────────
const T = (title, o = {}) => ({ title, artist: 'Ann', album: 'Blue', path: `Ann/Blue/${title}.mp3`, ...o });

test('albumsToCoverflow: vinyl + multi-disc CD from the real albums.js pipeline', () => {
  const items = shelfItems(groupTracks([
    T('b', { trackNo: 2, durationSec: 200 }), T('a', { trackNo: 1, durationSec: 100.4 }),
    { title: 'x1', artist: 'Bo', album: 'Wall CD1', path: 'Bo/Wall CD1/1.mp3', trackNo: 1 },
    { title: 'y1', artist: 'Bo', album: 'Wall CD2', path: 'Bo/Wall CD2/1.mp3', trackNo: 1, durationSec: 50 },
  ]));
  const out = albumsToCoverflow(items);
  assert.equal(out.length, 3);
  const blue = out.find((a) => a.title === 'Blue');
  assert.equal(blue.kind, 'vinyl'); assert.equal(blue.artist, 'Ann');
  assert.deepEqual(blue.tracks.map((t) => [t.title, t.durationSec]), [['a', 100.4], ['b', 200]]);   // albums.js order, not input order
  const cds = out.filter((a) => a.kind === 'cd');
  assert.deepEqual(cds.map((a) => a.title), ['Wall · CD 1', 'Wall · CD 2']);
  assert.equal(cds[0].coverSeed, cds[1].coverSeed, 'discs of one set share art');
  assert.notEqual(cds[0].id, cds[1].id);
  assert.equal(cds[0].tracks[0].durationSec, null);       // unknown -> null
  assert.equal(cds[1].tracks[0].durationSec, 50);
  for (const a of out) { assert.equal(typeof a.coverSeed, 'number'); assert.ok(Number.isInteger(a.coverSeed) && a.coverSeed >= 0); }
});

test('albumsToCoverflow: coverSeed is hash(artist + title) and deterministic', () => {
  const [a] = albumsToCoverflow(shelfItems(groupTracks([T('a')])));
  assert.equal(a.coverSeed, hashSeed('Ann\u0000Blue'));
  const [b] = albumsToCoverflow(shelfItems(groupTracks([T('a')])));
  assert.equal(a.coverSeed, b.coverSeed);
  const [c] = albumsToCoverflow(shelfItems(groupTracks([T('a', { artist: 'Zed' })])));
  assert.notEqual(a.coverSeed, c.coverSeed);
});

test('albumsToCoverflow: LibraryManager rows, cover urls, kind fallback', () => {
  const out = albumsToCoverflow([
    { id: 'r1', kind: 'cd', album: 'Set CD2', artist: 'Q', coverUrl: 'blob:abc', tracks: [{ title: 't', durationSec: 12 }] },
    { id: 'r2', album: 'Plain', artist: 'Q', tracks: [{ title: 'u', coverUrl: 'blob:from-track' }] },
    { id: 'r3', album: 'Other CD1', artist: 'Q', tracks: [] },
  ]);
  assert.equal(out[0].coverUrl, 'blob:abc'); assert.equal(out[0].kind, 'cd');
  assert.equal(out[1].coverUrl, 'blob:from-track'); assert.equal(out[1].kind, 'vinyl');
  assert.equal(out[2].kind, 'cd');                         // no kind given: the label rule decides
  assert.equal('coverUrl' in out[2], false);
});

test('albumsToCoverflow: empty / odd data never throws', () => {
  assert.deepEqual(albumsToCoverflow([]), []);
  assert.deepEqual(albumsToCoverflow(undefined), []);
  assert.deepEqual(albumsToCoverflow(null), []);
  assert.deepEqual(albumsToCoverflow([null, 3, 'x', undefined]), []);
  const out = albumsToCoverflow([
    { id: 'a', kind: 'vinyl', label: '', album: { title: '', artist: '' }, tracks: [] },
    { kind: 'vinyl', label: 'No id', album: { title: 'No id', artist: 'Z' }, tracks: [{}, { title: '  ' }, { path: '/m/x/07 song.flac' }, { title: 't', durationSec: -5 }, { title: 'u', durationSec: 'x' }] },
    { id: 'a', kind: 'vinyl', label: 'Dup id', album: { title: 'Dup id', artist: 'Z' }, tracks: null },
  ]);
  assert.equal(out.length, 3);
  assert.equal(out[0].title, 'Untitled'); assert.equal(out[0].artist, 'Unknown Artist'); assert.deepEqual(out[0].tracks, []);
  assert.deepEqual(out[1].tracks.map((t) => t.title), ['Track 1', 'Track 2', '07 song', 't', 'u']);
  assert.ok(out[1].tracks.every((t) => t.durationSec === null));
  assert.equal(new Set(out.map((a) => a.id)).size, 3, 'ids stay unique');
});

test('albumsToCoverflow: duplicate titles stay separate entries; non-Latin and 5000-char titles pass through', () => {
  const long = 'L'.repeat(5000);
  const items = shelfItems(groupTracks([
    T('a', { artist: 'P', album: 'Same' }), T('b', { artist: 'Q', album: 'Same' }),
    T('c', { artist: '山下達郎', album: 'ライド・オン・タイム' }), T('d', { artist: 'Ünïcode', album: 'Ωmega ☂' }),
    T('e', { artist: 'R', album: long }),
  ]));
  const out = albumsToCoverflow(items);
  assert.equal(out.length, 5);
  assert.equal(out.filter((a) => a.title === 'Same').length, 2);
  assert.notEqual(out.find((a) => a.artist === 'P').coverSeed, out.find((a) => a.artist === 'Q').coverSeed);
  assert.ok(out.some((a) => a.title === 'ライド・オン・タイム' && a.artist === '山下達郎'));
  assert.equal(out.find((a) => a.artist === 'R').title.length, 5000);      // the adapter keeps data intact; the component clips for display
});

test('albumsToCoverflow: 500 albums, unique ids, fast', () => {
  const tracks = [];
  for (let i = 0; i < 500; i++) for (let k = 1; k <= 4; k++) tracks.push({ title: `t${k}`, artist: `Artist ${i % 37}`, album: `Album ${i}`, path: `m/${i}/${k}.mp3`, trackNo: k, durationSec: 100 + k });
  const t0 = Date.now();
  const out = albumsToCoverflow(shelfItems(groupTracks(tracks)));
  assert.equal(out.length, 500);
  assert.equal(new Set(out.map((a) => a.id)).size, 500);
  assert.ok(out.every((a) => a.tracks.length === 4));
  assert.ok(Date.now() - t0 < 2000);
});

test('builtinTestPressing: one track by default; the app may supply its own', () => {
  const b = builtinTestPressing();
  assert.equal(b.id, TEST_PRESSING_ID); assert.equal(b.title, 'Demo record'); assert.equal(b.kind, 'vinyl'); assert.equal(b.builtin, true);
  assert.deepEqual(b.tracks, [{ title: 'Demo record', durationSec: null }]);
  assert.ok(isBuiltinAlbum(b)); assert.ok(!isBuiltinAlbum({ id: 'x' })); assert.ok(!isBuiltinAlbum(null));
  assert.equal(builtinTestPressing().coverSeed, b.coverSeed);
  const c = builtinTestPressing({ durationSec: 52.8 }); assert.equal(c.tracks[0].durationSec, 52.8);
  const d = builtinTestPressing({ tracks: [{ title: 'I', durationSec: 10 }, { title: 'II' }] });
  assert.deepEqual(d.tracks, [{ title: 'I', durationSec: 10 }, { title: 'II', durationSec: null }]);
});

test('cleanTrackTitle: the disc label some taggers append is noise in a title; the CD grouping still reads the original', () => {
  assert.equal(cleanTrackTitle('Opener [CD1]'), 'Opener');
  assert.equal(cleanTrackTitle('Opener (Disc 2)'), 'Opener');
  assert.equal(cleanTrackTitle('Opener - CD 2'), 'Opener');
  assert.equal(cleanTrackTitle('Discovery'), 'Discovery');            // "Disc" inside a word is not a label
  assert.equal(cleanTrackTitle('[CD1]'), '[CD1]');                     // nothing left: keep the original
  assert.equal(cleanTrackTitle(null), '');
  const out = albumsToCoverflow([{ id: 'a', kind: 'cd', album: 'Set [CD1]', artist: 'X', tracks: [{ title: 'One [CD1]', durationSec: 5 }, { title: 'Two [CD1]', durationSec: 6 }] }]);
  assert.deepEqual(out[0].tracks.map((t) => t.title), ['One', 'Two']);
  assert.equal(out[0].kind, 'cd');
});

// R3-15: the sleeve's back prints Side A beside Side B (a CD's programme down two columns) once there are enough tracks to fill them
test('sleeveColumns: two columns for a vinyl with sides and a CD of six tracks or more', async () => {
  const { sleeveColumns } = await import('../src/turntable/library-layout.js');
  assert.equal(sleeveColumns('vinyl', 3), false);
  assert.equal(sleeveColumns('vinyl', 4), true);
  assert.equal(sleeveColumns('vinyl', 12), true);
  assert.equal(sleeveColumns('cd', 5), false);
  assert.equal(sleeveColumns('cd', 6), true);
  assert.equal(sleeveColumns('vinyl', undefined), false);
});
