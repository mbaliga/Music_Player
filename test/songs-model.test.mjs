import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, buildView, fold, letterOf, letterAt, thinLetters, queueFrom, SORTS, QUEUE_CAP, songCovers } from '../src/songs/songs-model.js';
import { groupTracks, shelfItems } from '../src/albums.js';
import { albumsToCoverflow } from '../src/turntable/library-layout.js';
import { bulkRows } from './support/fake-device-native.mjs';
import { mapRow } from '../src/device/records.js';

const T = (title, over = {}) => ({ id: `id-${title}`, title, artist: 'Zed', album: 'LP', durationSec: 100, added: 1000, ...over });

test('fold + letters: accents, case, punctuation; non-Latin goes under #', () => {
  assert.equal(fold('  Été  Ça '), 'ete ca');
  assert.equal(letterOf(fold('"Quoted"')), 'Q'); assert.equal(letterOf(fold('(Intro)')), 'I'); assert.equal(letterOf(fold('99 Problems')), '#'); assert.equal(letterOf(fold('日本語')), '#'); assert.equal(letterOf(''), '#');
});

test('alphabetical by default, stable for equal titles, letters index for the A-Z rail', () => {
  const tracks = [T('banana'), T('Apple'), T('cherry'), T('Éclair'), T('apple', { artist: 'Aaa' }), T('3 Doors'), T('日本')];
  const v = buildView(prepare(tracks));
  assert.deepEqual(v.rows.map((e) => e.t.title.toLowerCase()), ['3 doors', 'apple', 'apple', 'banana', 'cherry', 'éclair', '日本']);
  assert.deepEqual(v.letters.map((l) => l.letter), ['#', 'A', 'B', 'C', 'E', '#']);
  assert.equal(letterAt(v.letters, 0), '#'); assert.equal(letterAt(v.letters, 3), 'B'); assert.equal(v.total, 7); assert.equal(v.shown, 7);
});

test('sorts: title / artist / album / newest / length, reversible', () => {
  const tracks = [T('b', { artist: 'Y', album: 'Q', durationSec: 50, added: 3 }), T('a', { artist: 'Z', album: 'P', durationSec: 300, added: 1 }), T('c', { artist: 'X', album: 'R', durationSec: 150, added: 2 })];
  const e = prepare(tracks);
  const by = (sort, reverse) => buildView(e, { sort, reverse }).rows.map((r) => r.t.title).join('');
  assert.equal(by('title'), 'abc'); assert.equal(by('artist'), 'cba'); assert.equal(by('album'), 'abc');
  assert.equal(by('added'), 'bca'); assert.equal(by('duration'), 'acb'); assert.equal(by('title', true), 'cba');
  assert.equal(buildView(e, { sort: 'added' }).letters.length, 0, 'no letters on a date sort');
  assert.equal(SORTS.length, 5);
});

test('search: every word, any order, accents and case folded, across title / artist / album', () => {
  const e = prepare([T('Hey Jude', { artist: 'The Beatles', album: 'Past Masters' }), T('Été', { artist: 'Yann' }), T('Other')]);
  assert.equal(buildView(e, { query: 'jude beatles' }).shown, 1);
  assert.equal(buildView(e, { query: 'ete' }).shown, 1);
  assert.equal(buildView(e, { query: 'masters hey' }).shown, 1);
  assert.equal(buildView(e, { query: 'nope' }).shown, 0);
  assert.equal(buildView(e, { query: '   ' }).shown, 3);
});

test('queueFrom: the tapped row and the rest in list order, capped', () => {
  const e = prepare(Array.from({ length: 1000 }, (_, i) => T(`s${String(i).padStart(4, '0')}`)));
  const v = buildView(e);
  const q = queueFrom(v.rows, 10);
  assert.equal(q.tracks[0].title, 's0010'); assert.equal(q.tracks.length, QUEUE_CAP); assert.equal(q.truncated, true);
  assert.equal(queueFrom(v.rows, 999).tracks.length, 1); assert.equal(queueFrom(v.rows, 999).truncated, false);
  assert.equal(queueFrom(v.rows, 5000).tracks[0].title, 's0999', 'out of range clamps');
});

test('thinLetters keeps first and last and fits the room', () => {
  const l = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('').map((letter, index) => ({ letter, index }));
  assert.equal(thinLetters(l, 40).length, 27);
  const t = thinLetters(l, 9); assert.equal(t.length, 9); assert.equal(t[0].letter, 'A'); assert.equal(t[8].letter, '#');
  assert.deepEqual(thinLetters(l, 1), []);
});

test('20,000 songs: prepare + sort + search stay fast and nothing is lost', () => {
  const tracks = bulkRows(20000).map((r) => mapRow(r));
  let t0 = performance.now();
  const e = prepare(tracks); const tPrep = performance.now() - t0;
  t0 = performance.now(); const v = buildView(e, { sort: 'title' }); const tSort = performance.now() - t0;
  t0 = performance.now(); const f = buildView(e, { query: 'artist 12 song 0012' }); const tFind = performance.now() - t0;
  assert.equal(v.shown, 20000); assert.equal(new Set(v.rows.map((r) => r.t.id)).size, 20000);
  assert.ok(f.shown >= 1);
  assert.ok(prepare(tracks) === e, 'cached by array identity');
  assert.ok(tPrep < 1500 && tSort < 1500 && tFind < 800, `prep ${tPrep | 0} ms, sort ${tSort | 0} ms, find ${tFind | 0} ms`);
  for (const s of ['artist', 'album', 'added', 'duration']) assert.equal(buildView(e, { sort: s }).shown, 20000);
});

// R3-10: each tile wears its album's own sleeve, the very cover the Records carousel shows: the same id, title, artist and seed as the album the
// library builds (src/library.js albums(): groupTracks -> shelfItems, then albumsToCoverflow); a disc of a set is its own record
test('songCovers: every song on an album gets the carousel cover of its record; a song with no album tag gets none', () => {
  const tr = [
    { id: 1, title: 'a', artist: 'X', album: 'One', path: '/m/One/a.mp3' },
    { id: 2, title: 'b', artist: 'X', album: 'One', path: '/m/One/b.mp3', coverUrl: 'blob:one' },
    { id: 3, title: 'c', artist: 'Y', album: 'Set [CD1]', path: '/m/Set/c.mp3' },
    { id: 4, title: 'd', artist: 'Y', album: 'Set [CD2]', path: '/m/Set/d.mp3' },
    { id: 5, title: 'e', artist: 'Z', path: '/m/e.mp3' },
    { id: 6, title: 'f', artist: 'Ann', albumArtist: 'Various Artists', album: 'Mix', path: '/m/Mix/f.mp3' },
  ];
  const m = songCovers(tr);
  const shelf = shelfItems(groupTracks(tr)).map((it) => ({ id: it.id, kind: it.kind, album: it.label, artist: it.album.artist, coverUrl: (it.tracks.find((t) => t.coverUrl) || {}).coverUrl || null, tracks: it.tracks }));
  const carousel = albumsToCoverflow(shelf);
  const of = (t) => carousel.find((a) => shelf.find((s) => s.id === a.id).tracks.includes(t));
  for (const t of tr.filter((x) => x.album)) {
    const c = m.get(t), a = of(t);
    assert.ok(c, t.title);
    assert.deepEqual([c.id, c.title, c.artist, c.kind, c.coverSeed, c.coverUrl], [a.id, a.title, a.artist, a.kind, a.coverSeed, a.coverUrl], t.title);
  }
  assert.equal(m.get(tr[0]), m.get(tr[1]), 'one album, one cover'); assert.equal(m.get(tr[0]).coverUrl, 'blob:one', 'its embedded art');
  assert.notEqual(m.get(tr[2]).coverSeed, m.get(tr[3]).coverSeed, 'each disc of a set is its own record, as on the shelf');
  assert.equal(m.get(tr[5]).artist, 'Various Artists');
  assert.equal(m.has(tr[4]), false, 'no album tag: the plain letter disc');
  assert.equal(songCovers(null).size, 0); assert.equal(songCovers([null, 5]).size, 0);
});
