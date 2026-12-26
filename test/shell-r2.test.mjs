// Review round 2, the shell engineer's findings: R2-03, R2-04, R2-05, R2-11, R2-14, R2-16, R2-18, R2-25.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexTracksByAlbum, playingRecord, queueLabel } from '../src/shell/playing-album.js';
import { miniBarVisible, pickNowPlaying } from '../src/shell/nowplaying.js';
import { SECTIONS, PLACE, labelOf } from '../src/shell/sections.js';
import { localEmptyNote } from '../src/search/view.js';
import { emptyRecordsText } from '../src/browse/empty-records.js';
import { nudgeTarget, clampNudge, targetFor } from '../src/context/rules.js';
import { markText, learnText } from '../src/shell/rightnow-mark.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// a small library: Orchard Hum (7 songs), Night Shift (7 songs)
const albums = [
  { id: 'orchard', title: 'Orchard Hum', artist: 'Sigur Ros', tracks: Array.from({ length: 7 }, (_, i) => ({ id: 'o' + (i + 1) })) },
  { id: 'night', title: 'Night Shift', artist: 'Mara Quill', coverUrl: 'blob:x', tracks: Array.from({ length: 7 }, (_, i) => ({ id: 'n' + (i + 1) })) },
  { id: 'demo', builtin: true, title: 'Demo record', tracks: [{ id: 'demo-1' }] },
];
const idx = indexTracksByAlbum(albums);
const lookup = (id) => idx.get(id) || null;

test('R2-03: a Right now queue wears the playing song\'s own album and shows its number on that album, never the demo label', () => {
  // Right now picked Orchard Song 4 first, then Harbor Light 2
  const q = { albumId: null, index: 0, name: 'Right now', items: [{ id: 'o4' }, { id: 'n2' }, { id: 'o1' }] };
  let r = playingRecord({ queue: q, albumMeta: null, lookup, queueName: q.name });
  assert.equal(r.label.id, 'orchard');
  assert.equal(r.trackIndex, 3, 'track 4 of Orchard Hum (the display shows 04), not 01 for the first song of the queue');
  assert.equal(r.trackCount, 7);
  assert.ok(r.mixed);
  // at the song boundary the label changes with the song
  q.index = 1;
  r = playingRecord({ queue: q, albumMeta: null, lookup, queueName: q.name });
  assert.equal(r.label.id, 'night'); assert.equal(r.label.coverUrl, 'blob:x'); assert.equal(r.trackIndex, 1);
});

test('R2-03: an All Songs queue does the same; a song in no album gets a neutral Runout label, not the demo swirl', () => {
  const q = { albumId: null, index: 2, name: 'Songs', items: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'loose' }] };
  let r = playingRecord({ queue: q, albumMeta: null, lookup, queueName: 'Songs' });
  assert.equal(r.label.title, 'Night Shift'); assert.equal(r.trackIndex, 2);
  q.index = 3;
  r = playingRecord({ queue: q, albumMeta: null, lookup, queueName: 'Songs' });
  assert.ok(r.label, 'never null (null paints the demo label)');
  assert.ok(!r.label.builtin);
  assert.deepEqual(r.label, queueLabel('Songs'));
  assert.equal(r.trackCount, 1, 'no album number is made up for it');
});

test('R2-03: an album queue keeps its album and its queue position; the demo keeps the demo label', () => {
  const night = albums[1];
  const q = { albumId: 'night', index: 4, items: night.tracks.map((t) => ({ id: t.id })) };
  const r = playingRecord({ queue: q, albumMeta: night, lookup });
  assert.equal(r.label, night); assert.equal(r.trackIndex, 4); assert.equal(r.trackCount, 7); assert.ok(!r.mixed);
  assert.equal(playingRecord({ queue: null, albumMeta: albums[2], lookup }).label, null);
  assert.equal(playingRecord({ queue: null, albumMeta: null, lookup }).label, null);
  assert.ok(!idx.has('demo-1'), 'the demo is never an album a queued song belongs to');
});

test('R2-03: main.js draws the label and the display from the playing record, and names each mixed queue', () => {
  const main = read('src/main.js');
  assert.match(main, /const m = nowRecord\(\)\.label;/);
  assert.match(main, /trackCount: rec\.trackCount, trackIndex: rec\.trackIndex/);
  assert.doesNotMatch(main, /trackIndex: q \? q\.index : 0, \.\.\.\(extra/);
  assert.match(main, /name: 'Right now'/);
  assert.match(main, /name: 'Songs'/);
});

test('R2-04: the mini bar shows over the records library that covers the player, and its tap goes back to the player', () => {
  const np = pickNowPlaying({ album: { title: 'Tide Table 3', sub: 'Vinyl · 3 of 7' } });
  assert.equal(miniBarVisible(np, 'albums'), false, 'on the player itself it says nothing twice');
  assert.equal(miniBarVisible(np, 'albums', true), true, 'over the carousel, card file, grid or list it shows');
  assert.equal(miniBarVisible(np, 'library'), true);
  assert.equal(miniBarVisible(null, 'albums', true), false);
  const nav = read('src/shell/nav.js');
  assert.match(nav, /miniBarVisible\(np, cur, browsingOver\.has\(cur\)\)/);
  assert.match(nav, /npActions\.show && npActions\.show\(np\.source\)/);
  assert.match(read('src/main.js'), /show\(source\) \{ if \(source === 'album' && stage && stage\.zoom > 0\.5\) closeLibrary\(\); \}/);
});

test('R2-05: the player is inert under the records library, and the library is inert under the player', () => {
  const main = read('src/main.js');
  assert.match(main, /function syncStageInert\(open = stageLibOpen\)/);
  assert.match(main, /page\.classList\.contains\('shelf-open'\)/, 'a rung past the carousel covers the whole stage');
  assert.match(main, /if \(n === stage\.libHost\) setInert\(n, !open \|\| shelfUp\); else if \(!n\.classList\.contains\('tt-libbg'\)\) setInert\(n, !!open \|\| shelfUp\);/);
  assert.match(main, /if \(on\) n\.setAttribute\('aria-hidden', 'true'\)/, 'the SVG layers, which inert does not reach, leave the tree and the Tab order');
  assert.match(main, /libBtnSync\(open\);\n  syncStageInert\(open\);/);
  assert.match(main, /syncStageInert\(stage\.zoom > 0\.5\);/, 'set from the start, not only after the first open');
});

test('R2-11: one name per place: Library, Records, Turntable', () => {
  assert.deepEqual(PLACE, { home: 'Library', records: 'Records', player: 'Turntable' });
  assert.equal(labelOf('albums'), 'Turntable');
  assert.equal(labelOf('library'), 'Library');
  assert.ok(!SECTIONS.some((s) => s.label === 'Albums'), 'no place is called Albums');
  const main = read('src/main.js');
  assert.match(main, /id: 'albums', title: 'Records'/, 'the records rungs are titled Records');
  assert.match(main, /lbl\.textContent = 'Records'/);
  assert.doesNotMatch(main, /'Player' : 'Records'/, 'the key never renames itself');
  const ui = read('src/search/ui.js');
  assert.doesNotMatch(ui, /in Albums|open Albums|Albums could not/);
  assert.match(read('src/walkthrough.js'), /Library, Turntable, Mixtapes, Radio/);
});

test('R2-14: the empty Records library has one primary scan key and offers the demo second', () => {
  const t = emptyRecordsText({ native: false });
  assert.equal(t.scan, 'Scan my music'); assert.equal(t.demo, 'Try the demo record');
  assert.match(t.body, /records/);
  assert.equal(emptyRecordsText({ native: true }).scan, 'Scan my phone');
  assert.equal(emptyRecordsText({ busy: true }).scan, 'Scanning…');
  assert.match(emptyRecordsText({ hidden: 12 }).body, /12 songs are hidden/);
  const css = read('src/shell/last.css');
  for (const sel of ['.tl-bar', '.tl-hint', '.tl-flip']) assert.ok(css.includes(`.tl-lib[data-empty-card="1"] ${sel}`), sel + ' steps aside');
  assert.match(read('src/browse/empty-records.js'), /hy-btn primary er-scan/);
});

test('R2-16: "nothing matches" speaks for this phone only and steps aside once the directory found stations', () => {
  const none = localEmptyNote('jazz', 'stations', { willShow: true, stations: null });
  assert.equal(none.title, 'No station on this phone matches “jazz”');
  assert.match(none.body, /directory below/);
  assert.equal(localEmptyNote('jazz', 'stations', { willShow: true, stations: [{ id: 1 }, { id: 2 }, { id: 3 }] }), null);
  assert.ok(localEmptyNote('jazz', 'stations', { willShow: true, stations: [] }), 'an empty directory answer leaves the local note');
  assert.equal(localEmptyNote('xyzzy', 'all', {}).title, 'Nothing on this phone matches “xyzzy”');
  assert.equal(localEmptyNote('abc', 'songs', {}).title, 'No song on this phone matches “abc”');
  assert.match(read('src/search/ui.js'), /const note = any \? null : localEmptyNote\(r\.text, chip, dir\);/);
});

test('R2-18: the Tracks and options sheet scrolls clear of the search key and its headings share one style', () => {
  const css = read('src/shell/last.css');
  assert.match(css, /#deckSheet > \.panel \{ padding-bottom: calc\(var\(--rt-key-zone\)/);
  assert.match(css, /#deckSheet #ttPlayModeHost > \.st-row > \.st-label \{ font-size: 12px; font-weight: 700; letter-spacing: \.1em; text-transform: uppercase;/);
});

test('R2-25: Right now names itself while it plays, and the listener can nudge it', () => {
  assert.equal(clampNudge(5), 2); assert.equal(clampNudge(-3), -2); assert.equal(clampNudge('x'), 0);
  const base = targetFor({ now: new Date(2026, 11, 25, 8, 0).getTime(), cadence: 118 });
  assert.equal(nudgeTarget(base, 0), base);
  const calm = nudgeTarget(base, -1);
  assert.ok(calm.energy < base.energy);
  assert.equal(calm.bpm.center, base.bpm.center, 'a walking pace keeps its tempo');
  assert.match(calm.label, /you asked for a little calmer$/);
  assert.ok(nudgeTarget(base, 2).energy > base.energy);
  assert.equal(markText(base), 'Right now · Morning · walking');
  assert.equal(markText(calm), 'Right now · Morning · walking');
  assert.equal(markText(nudgeTarget(targetFor({ now: new Date(2026, 11, 25, 21, 0).getTime() }), 1)), 'Right now · Evening · a little more energy');
  const main = read('src/main.js');
  assert.match(main, /isRightNowQueue\(\) \? 'Right now' : q\.kind === 'cd' \? 'CD' : 'Vinyl'/, 'the mini bar says Right now');
  assert.match(main, /sub: isRightNowQueue\(\) \? \['Right now', line\]/, 'so does the player\'s now line');
  assert.match(main, /R\.nudgeTarget\(R\.targetFor\(snap\), rightNow\.nudge\)/);
});

test('R9-09: the Right now card mentions genre only while songs are still unmeasured', () => {
  assert.equal(learnText({ learned: 36, of: 36 }), 'All 36 songs are measured.');
  assert.equal(learnText({ learned: 1, of: 1 }), 'Your one song is measured.');
  assert.match(learnText({ learned: 30, of: 36 }), /^Measured so far: 30 of 36 songs\. Songs not measured yet are judged by their genre\.$/);
  assert.match(learnText({ learned: 2, of: 36 }), /early picks lean on genre/);
  assert.equal(learnText(null), '');
  assert.equal(learnText({ learned: 0, of: 0 }), '');
});
