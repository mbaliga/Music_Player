// Round 5 review, the tape engineer's findings: R5-05 (the "Tape made" card belongs to the screen that made it), R5-07 (Long play has no song
// cap in practice: one playlist is one tape), R5-11 (a Long play tape wears the smallest real cassette that holds its music, never C90 for a
// 30-second tape). The card's placement on a real screen is checked by the CI tour; these are its pure parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tapesFromTracks } from '../src/mixtape-quick.js';
import { createMixtape, withTape, addMany, tapeMark, sideGaugeSec, runningTime, songCount, isOverCap, cassetteCfg, MAX_SONGS_PER_SIDE_LP, LONG_PLAY } from '../src/mixtape.js';
import { cardSpot } from '../src/ui/toast.js';
import { Cassette } from '../src/cassette/index.js';

const read = (p) => readFile(new URL('../' + p, import.meta.url), 'utf8');
const song = (i, dur = 200) => ({ id: `r5-${i}`, title: `Song ${i}`, artist: 'Band', album: 'Album', durationSec: dur, file: {}, mediaId: i });
const lp = (A, B = []) => withTape(createMixtape({ id: 'x', name: 'x', sides: { A: A.map((d, i) => ({ title: 'a' + i, artist: 'b', album: 'c', dur: d })), B: B.map((d, i) => ({ title: 'b' + i, artist: 'b', album: 'c', dur: d })) }, tape: 'C120' }), 'LP');

test('R5-07: a 300-song playlist is one Long play tape, nothing split off or dropped', () => {
  const r = tapesFromTracks(Array.from({ length: 300 }, (_, i) => song(i)), { name: 'Big list' });
  assert.equal(r.tapes.length, 1); assert.equal(r.leftOff, 0); assert.equal(r.used, 300);
  const m = r.tapes[0];
  assert.equal(m.tape.length, LONG_PLAY); assert.equal(m.name, 'Big list'); assert.equal(songCount(m), 300); assert.equal(isOverCap(m), false);
});

test('R5-07: a 3,000-song playlist is still one tape, and pouring it is linear (well under a second)', () => {
  const list = Array.from({ length: 3000 }, (_, i) => song(i, 180 + (i % 120)));
  const t0 = Date.now();
  const r = tapesFromTracks(list, { name: 'Everything' });
  const ms = Date.now() - t0;
  assert.equal(r.tapes.length, 1); assert.equal(songCount(r.tapes[0]), 3000);
  assert.ok(ms < 1500, `took ${ms} ms`);
  assert.ok(MAX_SONGS_PER_SIDE_LP >= 2000, 'a side takes thousands of songs');
});

test('R5-07: addMany keeps the caps of a C-tape exactly (time, then 40 songs)', () => {
  const c30 = createMixtape({ id: 'c', name: 'c', tape: { length: 'C30' } });
  const r = addMany(c30, 'A', [song(1, 400), song(2, 400), song(3, 200), song(4, 100)]);
  assert.equal(r.added, 3); assert.equal(r.skipped.length, 1); assert.equal(r.skipped[0].code, 'time');
  const c90 = createMixtape({ id: 'd', name: 'd', tape: { length: 'C90' } });
  const many = addMany(c90, 'A', Array.from({ length: 50 }, (_, i) => song(i, 10)));
  assert.equal(many.added, 40); assert.equal(many.skipped[0].code, 'count');
  assert.equal(addMany(c90, 'A', []).mixtape, c90, 'nothing added: the same tape back');
});

test('R5-11: a Long play tape wears the smallest real cassette that holds its longer side, then a plain running time', () => {
  assert.equal(tapeMark(lp([10, 10, 10])), 'C30', 'a 30-second tape is a C30, never a C90');
  assert.equal(tapeMark(lp([900])), 'C30');
  assert.equal(tapeMark(lp([901])), 'C60');
  assert.equal(tapeMark(lp([600], [2000])), 'C90', 'the longer side decides');
  assert.equal(tapeMark(lp([3600], [3600])), 'C120');
  assert.equal(tapeMark(lp([3601], [3000])), runningTime(6601));
  assert.equal(runningTime(6601), '110 min');
  assert.equal(runningTime(3 * 3600 + 300), '3 h 05 min');
  assert.equal(tapeMark(createMixtape({ id: 'c', name: 'c', tape: { length: 'C90' } })), 'C90', 'a C-tape keeps its own length');
  // the drawn gauge runs against the same cassette, both sides alike
  const m = lp([600], [1000]);
  assert.equal(sideGaugeSec(m, 'A'), 1800); assert.equal(sideGaugeSec(m, 'B'), 1800);
});

test('R5-11: a shell that prints a length (Memphis "90") prints the tape\'s own', () => {
  const m = withTape(createMixtape({ id: 'm', name: 'Tiny', sides: { A: [{ title: 'a', artist: 'b', album: 'c', dur: 30 }], B: [] }, tape: 'C60' }), 'LP');
  const cfg = cassetteCfg({ ...m, cfg: { ...m.cfg, style: 'memphis' } });
  assert.equal(cfg.mark, 'C30');
  const svg = Cassette.render(cfg);
  assert.ok(/>30</.test(svg) && !/>90</.test(svg), 'prints 30, not 90');
  const svg90 = Cassette.render({ ...cfg, mark: 'C90' });
  assert.ok(/>90</.test(svg90));
});

test('R5-05: the card sits centred just above the bottom bar and counts what it would cover', () => {
  const s = cardSpot({ W: 412, bottom: 845, w: 388, h: 64, obstacles: [] });
  assert.deepEqual([s.left, s.top, s.w, s.h, s.overlap], [12, 773, 388, 64, 0]);
  const hit = cardSpot({ W: 412, bottom: 845, w: 388, h: 64, obstacles: [{ left: 20, right: 380, top: 760, bottom: 808 }] });
  assert.ok(hit.overlap > 0);
});

test('R5-05: mixtape cards are pinned to their screen; leaving the screen ends them; the toast stands aside', async () => {
  const ui = await read('src/mixtape-ui.js');
  assert.match(ui, /function cardNote\(text, opts\) \{ const s = showSnackbar\(text, opts\); try \{ pinCard\(lastCard\(\), s\)/);
  assert.ok(!/\n\s+showSnackbar\(/.test(ui.replace(/function cardNote[^\n]+/, '')), 'every mixtape card goes through cardNote');
  const t = await read('src/ui/toast.js');
  assert.match(t, /export function toastScreenChanged\(\) \{ if \(S\.current\) endCurrent\(\); if \(C\.el\) endCard\(\); \}/);
  assert.match(t, /if \(screenSig\(doc\) !== C\.sig\) \{ endCard\(\); return; \}/);
});
