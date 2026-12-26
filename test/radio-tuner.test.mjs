// The Radio tuner's pure model: the one-band FM/AM scale, snapping and stepping, station placement on spare frequencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FM, AM, BAND_PX, BAND_GAP_PX, SNAP_PX, freqToPos, posToFreq, clampPos, formatFreq, parseDial, hash32, shortName, tileColours,
  offlineStation, placeStations, snapIndex, nearestIndex, stepIndex, labelRows, valueText, ticks, RESERVED, MAX_BAND_EXTRAS,
} from '../src/radio/tuner-model.js';
import { cannedStation, parseStationsIndex } from '../src/radio/canned/catalog.js';

const INDEX = parseStationsIndex(JSON.parse(readFileSync(new URL('../content/stations/index.json', import.meta.url), 'utf8')));
const net = (i) => ({ type: 'radio-browser', id: `uuid-${i}`, name: `Station number ${i}`, country: 'Kenya', tags: ['jazz'] });

test('FM comes first, then a break, then AM, on one strip', () => {
  assert.equal(freqToPos('FM', 87.5), 0);
  assert.equal(freqToPos('FM', 108), (108 - 87.5) * FM.ppu);
  assert.equal(freqToPos('AM', 530), AM.x0);
  assert.equal(AM.x0, freqToPos('FM', 108) + BAND_GAP_PX);
  assert.equal(freqToPos('AM', 1700), BAND_PX);
  assert.ok(freqToPos('FM', 91.5) < freqToPos('FM', 102.7) && freqToPos('FM', 102.7) < freqToPos('AM', 1060) && freqToPos('AM', 1060) < freqToPos('AM', 1400));
  assert.equal(freqToPos('FM', 80), 0, 'clamped to the scale');
  assert.equal(freqToPos('AM', 5000), BAND_PX);
});

test('position <-> frequency round-trips on both scales and rounds to the step', () => {
  for (const f of [87.5, 88.3, 91.5, 98.1, 102.7, 107.9, 108]) assert.deepEqual(posToFreq(freqToPos('FM', f)), { band: 'FM', freq: f });
  for (const f of [530, 1060, 1400, 1700]) assert.deepEqual(posToFreq(freqToPos('AM', f)), { band: 'AM', freq: f });
  assert.deepEqual(posToFreq(freqToPos('FM', 91.5) + 4), { band: 'FM', freq: 91.5 });
  assert.deepEqual(posToFreq(freqToPos('FM', 91.5) + 9), { band: 'FM', freq: 91.6 });
  // the break between the scales belongs half to each
  assert.equal(posToFreq(AM.x0 - BAND_GAP_PX / 2 - 1).band, 'FM');
  assert.equal(posToFreq(AM.x0 - BAND_GAP_PX / 2 + 1).band, 'AM');
  assert.deepEqual(posToFreq(-500), { band: 'FM', freq: 87.5 });
  assert.deepEqual(posToFreq(1e9), { band: 'AM', freq: 1700 });
  assert.equal(clampPos(NaN), 0);
});

test('dial numbers: FM decimals, AM kHz, junk is null', () => {
  assert.deepEqual(parseDial('91.5'), { band: 'FM', freq: 91.5 });
  assert.deepEqual(parseDial('88,3'), { band: 'FM', freq: 88.3 });
  assert.deepEqual(parseDial('1060'), { band: 'AM', freq: 1060 });
  assert.deepEqual(parseDial('1710'), { band: 'AM', freq: 1700 });
  assert.equal(parseDial(''), null); assert.equal(parseDial('FM'), null); assert.equal(parseDial('300'), null); assert.equal(parseDial(undefined), null);
  assert.equal(formatFreq('FM', 91.5), '91.5'); assert.equal(formatFreq('FM', 100), '100.0'); assert.equal(formatFreq('AM', 1060), '1060');
});

test('every offline show sits at its own printed number', () => {
  assert.ok(INDEX.length >= 6);
  const band = placeStations({ offline: INDEX });
  for (const e of INDEX) {
    const s = band.find((b) => b.key === `canned|${e.id}`); const d = parseDial(e.dial);
    assert.ok(s, e.id); assert.equal(s.kind, 'offline'); assert.equal(s.band, d.band); assert.equal(s.freq, d.freq); assert.equal(s.x, freqToPos(d.band, d.freq));
    assert.equal(s.tagline, e.tagline);
  }
  assert.deepEqual(band.map((b) => b.x), band.map((b) => b.x).slice().sort((a, b) => a - b), 'sorted along the strip');
  assert.ok(band.some((b) => b.band === 'AM') && band.some((b) => b.band === 'FM'));
});

test('the offline station object is the one the dial plays (catalog cannedStation)', () => {
  for (const e of INDEX) assert.deepEqual(offlineStation(e), cannedStation(e));
});

test('internet stations land on free frequencies, never on a show, You Radio or the held slots', () => {
  const extras = Array.from({ length: 30 }, (_, i) => net(i));
  const you = { type: 'ai-you', id: 'you', name: 'You Radio', tags: ['ai'] };
  const band = placeStations({ offline: INDEX, extras, you });
  const yr = band.find((b) => b.key === 'ai-you|you');
  assert.deepEqual([yr.band, yr.freq, yr.kind], ['FM', 107.9, 'you']);
  const placed = band.filter((b) => b.kind !== 'offline' && b.kind !== 'you');
  assert.equal(placed.length, 30);
  const fixed = [...band.filter((b) => b.kind === 'offline' || b.kind === 'you').map((b) => b.x), ...RESERVED.map((r) => freqToPos(r.band, r.freq))];
  for (const p of placed) {
    assert.ok(fixed.every((x) => Math.abs(x - p.x) >= 22), `${p.key} at ${p.freq} ${p.band} keeps clear`);
    assert.ok(p.band === 'FM' ? Math.round(p.freq * 10) % 2 === 1 : p.freq % 20 === 0, `${p.freq} is on the spare grid`);
  }
  const xs = band.map((b) => b.x);
  assert.equal(new Set(xs).size, xs.length, 'no two stations share a frequency');
  assert.ok(placed.every((p) => p.tagline.includes('Kenya')));
});

test('placement is stable: same stations, any order, same frequencies; one more station leaves most where they were', () => {
  const extras = Array.from({ length: 12 }, (_, i) => net(i));
  const a = placeStations({ offline: INDEX, extras });
  const b = placeStations({ offline: INDEX.slice().reverse(), extras: extras.slice().reverse() });
  assert.deepEqual(a.map((s) => [s.key, s.freq, s.band]), b.map((s) => [s.key, s.freq, s.band]));
  const c = placeStations({ offline: INDEX, extras: [...extras, net(99)] });
  const where = (list) => Object.fromEntries(list.map((s) => [s.key, `${s.freq}${s.band}`]));
  const wa = where(a), wc = where(c);
  const moved = Object.keys(wa).filter((k) => wa[k] !== wc[k]);
  assert.ok(moved.length <= 1, `at most one station moves (${moved})`);
  assert.ok(wc['radio-browser|uuid-99']);
});

test('duplicates, canned favourites and junk are not placed twice; the glass has a cap', () => {
  const canned = offlineStation(INDEX[0]);
  const band = placeStations({ offline: INDEX, extras: [net(1), net(1), canned, { type: '', id: 'x', name: 'x' }, null].filter(Boolean) });
  assert.equal(band.filter((b) => b.key === 'radio-browser|uuid-1').length, 1);
  assert.equal(band.filter((b) => b.key === `canned|${INDEX[0].id}`).length, 1);
  assert.equal(band.length, INDEX.length + 1);
  const many = placeStations({ offline: INDEX, extras: Array.from({ length: 120 }, (_, i) => net(i)) });
  assert.equal(many.length, INDEX.length + MAX_BAND_EXTRAS);
  const kinds = placeStations({ extras: [net(1), net(2)], kindOf: (s) => (s.id === 'uuid-1' ? 'favourite' : 'recent') });
  assert.deepEqual(kinds.map((k) => k.kind).sort(), ['favourite', 'recent']);
});

test('snapping: within the radius settles, beyond it stays between stations', () => {
  const band = placeStations({ offline: INDEX });
  const i = band.findIndex((b) => b.freq === 91.5);
  assert.equal(snapIndex(band, band[i].x + SNAP_PX - 1), i);
  assert.equal(snapIndex(band, band[i].x - 20), i);
  assert.equal(snapIndex(band, freqToPos('FM', 95)), -1, 'between 91.5 and 98.1');
  assert.equal(nearestIndex(band, freqToPos('FM', 95)), band.findIndex((b) => b.freq === 98.1), '98.1 is 3.1 MHz away, 91.5 is 3.5');
  assert.equal(snapIndex([], 10), -1); assert.equal(nearestIndex([], 10), -1);
});

test('stepping (arrow keys) moves station to station and stops at the ends', () => {
  const band = placeStations({ offline: INDEX });
  assert.equal(stepIndex(band, -1, 1), 0);
  assert.equal(stepIndex(band, band[0].x, 1), 1);
  assert.equal(stepIndex(band, band[1].x, -1), 0);
  assert.equal(stepIndex(band, band[0].x, -1), -1);
  assert.equal(stepIndex(band, band[band.length - 1].x, 1), -1);
  assert.equal(stepIndex(band, (band[0].x + band[1].x) / 2, 1), 1);
});

test('names on the glass: short names, two rows where they would collide', () => {
  assert.equal(shortName('Gold Pin Radio'), 'Gold Pin Radio', 'R8-23: a name that fits is printed whole, as it reads everywhere else');
  assert.equal(shortName('Blue Moon Radio Network', 12), 'Blue Moon', 'a long one drops its "Radio" tail, then words');
  assert.equal(shortName('Rattletrap Radio'), 'Rattletrap');
  assert.equal(shortName('Lamplight'), 'Lamplight');
  assert.equal(shortName('Salt & Static'), 'Salt & Static');
  assert.equal(shortName('Jazz FM London Smooth Classics'), 'Jazz FM London');
  assert.equal(shortName('Supercalifragilisticexpialidocious'), 'Supercalifrag…');
  assert.equal(shortName('Radio'), 'Radio'); assert.equal(shortName(''), '');
  const rows = labelRows([{ x: 0 }, { x: 40 }, { x: 60 }, { x: 200 }], 84);
  assert.deepEqual(rows, [0, 1, -1, 0]);
});

test('ids hash stably; tiles get a colour from the key', () => {
  assert.equal(hash32('canned|meridian-91-5'), hash32('canned|meridian-91-5'));
  assert.notEqual(hash32('a'), hash32('b'));
  assert.equal(hash32(''), 0x811c9dc5);
  const c = tileColours('radio-browser|uuid-1');
  assert.deepEqual(c, tileColours('radio-browser|uuid-1'));
  assert.match(c.top, /^color-mix\(in srgb, var\(--hy-color-palette-[a-z-]+\) 30%, var\(--hy-control-surface-raised\)\)$/, 'a Hyle token, never a hand-typed colour');
  assert.match(c.bottom, /var\(--hy-control-groove\)\)$/);
});

test('the slider names the frequency and the station (or none)', () => {
  const band = placeStations({ offline: INDEX });
  const s = band.find((b) => b.freq === 1060);
  assert.equal(valueText(s.x, s), `1060 AM, ${s.name}`);
  assert.equal(valueText(freqToPos('FM', 96.3), null), '96.3 FM, no station');
});

test('the scales: FM numbers every whole MHz, AM every 100 kHz; at least two numbers on any 300 px of glass (R2-23)', () => {
  const fm = ticks(FM).filter((t) => t.label).map((t) => t.label);
  assert.deepEqual(fm, Array.from({ length: 21 }, (_, i) => String(88 + i)));
  for (const seg of [FM, AM]) {
    const xs = ticks(seg).filter((t) => t.label).map((t) => t.x);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] <= 160, `${seg.band}: numbers at most 160 px apart`);
  }
  const am = ticks(AM).filter((t) => t.label).map((t) => t.label);
  assert.equal(am[0], '600'); assert.equal(am[am.length - 1], '1700');
  assert.ok(ticks(FM).every((t) => t.x >= 0 && t.x <= freqToPos('FM', 108)));
  assert.ok(ticks(AM).every((t) => t.x >= AM.x0 && t.x <= BAND_PX));
});

test('You City sits at 107.5 beside You Radio at 107.9; internet stations never land on either', async () => {
  const m = await import('../src/radio/tuner-model.js');
  const you = { type: 'ai-you', id: 'you', name: 'You Radio' }, city = { type: 'ai-you-city', id: 'you-city:home', name: 'You City Radio' };
  const extras = Array.from({ length: 40 }, (_, i) => ({ type: 'radio-browser', id: 'x' + i, name: 'Station ' + i }));
  const out = m.placeStations({ you, youCity: city, extras, kindOf: () => 'internet' });
  const y = out.find((s) => s.kind === 'you'), c = out.find((s) => s.kind === 'you-city');
  assert.equal(y.freq, m.YOU_FREQ); assert.equal(c.freq, m.YOU_CITY_FREQ); assert.equal(c.band, 'FM');
  for (const s of out.filter((x) => x.kind === 'internet')) assert.ok(Math.abs(s.x - y.x) >= 22 && Math.abs(s.x - c.x) >= 22, s.name);
});

test('presets: You, You City, favourites, offline shows, then the rest; always six slots', async () => {
  const m = await import('../src/radio/tuner-model.js');
  const st = (key, kind, x) => ({ key, kind, x });
  const list = [st('o1', 'offline', 10), st('r1', 'recent', 5), st('f1', 'favourite', 900), st('yc', 'you-city', 2400), st('y', 'you', 2448), st('o2', 'offline', 1)];
  assert.deepEqual(m.presetStations(list).map((s) => s && s.key), ['y', 'yc', 'f1', 'o2', 'o1', 'r1']);
  assert.deepEqual(m.presetStations(list.slice(0, 2)).map((s) => s && s.key), ['o1', 'r1', null, null, null, null]);
  assert.equal(m.PRESET_COUNT, 6);
});

test('the knob: its angle follows the band, the short way round, one turn = KNOB_PX_PER_TURN', async () => {
  const m = await import('../src/radio/tuner-model.js');
  assert.equal(m.knobAngle(0), 0);
  assert.equal(m.knobAngle(m.KNOB_PX_PER_TURN / 4), 90);
  assert.equal(m.knobAngle(m.KNOB_PX_PER_TURN), 0);
  assert.equal(m.angleDelta(170, -170), 20);
  assert.equal(m.angleDelta(-170, 170), -20);
  assert.equal(m.angleDelta(0, 180), 180);
  assert.equal(m.knobToPx(360), m.KNOB_PX_PER_TURN);
  assert.equal(m.knobToPx(-90), -m.KNOB_PX_PER_TURN / 4);
});
