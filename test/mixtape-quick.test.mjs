import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tapesFromTracks, appendToTape, albumTapeName, quickMixPick, quickMixName } from '../src/mixtape-quick.js';
import { createMixtape, TAPES, MAX_SONGS_PER_SIDE, MAX_SONGS_PER_SIDE_LP, sideInfo, sideCapacity, songCount, isOverCap, MAX_NAME } from '../src/mixtape.js';

const song = (i, over = {}) => ({ id: `d2-${i.toString(36)}`, title: `Song ${i}`, artist: 'Band', album: 'LP', durationSec: 200, file: {}, mediaId: i, ...over });
const album = (n, over) => Array.from({ length: n }, (_, i) => song(i, over));
let k = 0; const ids = () => `mt-test-${k++}`;
const biggest = Math.max(...Object.values(TAPES).map((t) => t.sideSec).filter(Number.isFinite));   // Long play has no time cap (Infinity): only timed tapes can be "too long"

test('an album becomes ONE tape: side A first, B takes the rest, every cap respected, nothing lost', () => {
  const r = tapesFromTracks(album(12), { name: albumTapeName('LP', 'Band'), ids });
  assert.equal(r.tapes.length, 1); assert.equal(r.leftOff, 0); assert.equal(r.used, 12);
  const m = r.tapes[0];
  assert.equal(songCount(m), 12); assert.equal(m.name, 'LP / Band');
  assert.ok(m.sides.A.length > 0 && m.sides.B.length > 0, 'a 40 minute album splits across both sides');
  assert.equal(isOverCap(m), false);
  assert.deepEqual(m.tracks.map((t) => t.title), Array.from({ length: 12 }, (_, i) => `Song ${i}`), 'order is the album order');
});

test('too many songs for one tape: several tapes, "Name 1/2", still nothing dropped; caps come from the constants', () => {
  const perTape = 2 * MAX_SONGS_PER_SIDE_LP;   // a list that no C-tape holds becomes a Long play tape (2,500 a side); only 5,000+ songs need a second tape
  const r = tapesFromTracks(album(perTape * 2 + 3, { durationSec: 30 }), { name: 'Big', ids });
  assert.ok(r.tapes.length >= 2);
  assert.equal(r.used + r.leftOff, perTape * 2 + 3);
  assert.equal(r.leftOff, 0);
  for (const m of r.tapes) { assert.equal(isOverCap(m), false); assert.ok(songCount(m) <= perTape); assert.ok(m.sides.A.length <= MAX_SONGS_PER_SIDE_LP && m.sides.B.length <= MAX_SONGS_PER_SIDE_LP); }
  assert.match(r.tapes[0].name, /^Big 1\/\d$/);
  assert.equal(new Set(r.tapes.map((m) => m.id)).size, r.tapes.length, 'unique ids');
});

test('long songs: a song longer than any C-tape side makes a Long play tape (no minutes limit): nothing is left off', () => {
  const tooLong = biggest + 60;
  const r = tapesFromTracks([song(1), song(2, { durationSec: tooLong }), song(3)], { name: 'x', ids });
  assert.equal(r.leftOff, 0); assert.equal(r.used, 3); assert.equal(r.tapes.length, 1); assert.equal(r.tapes[0].tape.length, 'LP');
  const day = tapesFromTracks([song(1, { durationSec: 5406 })], { name: 'ninety', ids });       // a 90-minute FLAC
  assert.equal(day.leftOff, 0); assert.equal(day.tapes[0].tape.length, 'LP');
  const small = tapesFromTracks([song(1, { durationSec: 31 * 60 })], { name: 'thirty-one', ids });   // 31 minutes: more than a C60 side holds; one-tap tapes are Long play anyway
  assert.equal(small.tapes[0].tape.length, 'LP'); assert.equal(small.leftOff, 0);
  const tiny = tapesFromTracks(album(4), { name: 'tiny', ids }); assert.equal(tiny.tapes[0].tape.length, 'LP', 'even a 4-song album is Long play, so adding songs later is never refused for time');
  for (const m of r.tapes) for (const side of ['A', 'B']) assert.ok(sideInfo(m, side).sec <= sideCapacity(m));
  const fill = tapesFromTracks(album(30, { durationSec: Math.floor(TAPES.C90.sideSec / 6) }), { name: 'long', ids });
  for (const m of fill.tapes) assert.equal(isOverCap(m), false);
  assert.equal(fill.used + fill.leftOff, 30);
});

test('duplicates inside the selection are collapsed; empty input makes no tape', () => {
  const r = tapesFromTracks([song(1), song(1), song(2)], { name: 'd', ids });
  assert.equal(songCount(r.tapes[0]), 2);
  assert.deepEqual(tapesFromTracks([], { ids }), { tapes: [], used: 0, leftOff: 0 });
  assert.equal(tapesFromTracks(null, { ids }).tapes.length, 0);
});

test('album tape name: "<Album> / <Artist>", clipped to the name limit with the artist kept readable', () => {
  assert.equal(albumTapeName('Night Shift', 'Mara Quill'), 'Night Shift / Mara Quill');
  const long = albumTapeName('A Very Long Album Title That Goes On And On Forever', 'The Extremely Long Artist Name Band');
  assert.ok(long.length <= MAX_NAME, long); assert.ok(long.includes(' / '));
  assert.equal(albumTapeName('Solo', ''), 'Solo'); assert.equal(albumTapeName('', ''), 'Mixtape');
});

test('add to tape: side A first, then B, duplicates skipped, caps respected, the original untouched', () => {
  const base = createMixtape({ id: 'mt-1', name: 'Mine', tape: { length: 'C30' } });
  const r1 = appendToTape(base, album(3));
  assert.equal(r1.added, 3); assert.equal(r1.mixtape.sides.A.length, 3); assert.equal(base.tracks.length, 0);
  const r2 = appendToTape(r1.mixtape, [song(1), song(9)]);
  assert.equal(r2.added, 1); assert.equal(r2.duplicates, 1);
  const filler = appendToTape(base, album(2 * MAX_SONGS_PER_SIDE + 5, { durationSec: 20 }));
  assert.equal(filler.added + filler.skipped.length, 2 * MAX_SONGS_PER_SIDE + 5);
  assert.ok(filler.mixtape.sides.A.length <= MAX_SONGS_PER_SIDE && filler.mixtape.sides.B.length <= MAX_SONGS_PER_SIDE);
  assert.equal(isOverCap(filler.mixtape), false);
  assert.ok(filler.mixtape.sides.B.length > 0, 'when A is full the rest goes on B');
});

test('quick mix: the queue first, then recent plays, then 20 random playable songs (no unsupported formats, no repeats)', () => {
  const lib = album(60);
  const q = quickMixPick({ queue: lib.slice(5, 12), recent: lib, library: lib });
  assert.equal(q.source, 'queue'); assert.equal(q.tracks.length, 7);
  const r = quickMixPick({ queue: [lib[0]], recent: lib.slice(20, 40), library: lib });
  assert.equal(r.source, 'recent'); assert.equal(r.tracks.length, 20);
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lib2 = [...lib, song(99, { title: 'Old', path: 'x/old.wma', mime: 'audio/x-ms-wma' }), song(100, { file: null, mediaId: undefined, title: 'Ghost' })];
  const z = quickMixPick({ library: lib2, rand });
  assert.equal(z.source, 'random'); assert.equal(z.tracks.length, 20);
  assert.equal(new Set(z.tracks.map((t) => t.id)).size, 20);
  assert.ok(!z.tracks.some((t) => t.title === 'Old' || t.title === 'Ghost'));
  assert.notDeepEqual(z.tracks.map((t) => t.id), lib2.slice(0, 20).map((t) => t.id), 'shuffled');
  assert.equal(quickMixPick({ library: [] }).tracks.length, 0);
  assert.match(quickMixName(new Date(2026, 5, 4)), /^Quick mix · 4 Jun/);
});

test('album tape name: a long album or artist is shortened by whole words, never cut inside a word (R7-09)', () => {
  const n = albumTapeName('Lift Your Skinny Fists Like Antennas to Heaven! (Deluxe Remastered Edition)', 'Godspeed You! Black Emperor');
  assert.ok(n.length <= MAX_NAME, n);
  const words = 'Lift Your Skinny Fists Like Antennas to Heaven! (Deluxe Remastered Edition) Godspeed You! Black Emperor'.split(' ');
  for (const w of n.split(/ \/ | /)) assert.ok(words.includes(w), `"${w}" is a whole word of the names (${n})`);
  assert.equal(n, 'Lift Your Skinny Fists / Godspeed You!', 'R8-18: whole words, no ellipsis');
});
