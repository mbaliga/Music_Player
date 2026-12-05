// The owner's report: "it doesn't scan my phone and show everything in the library". These tests run the REAL scan pipeline
// (device source -> records -> library merge -> prefs filter -> albums grouping) over a realistic MediaStore (edge rows, an SD card,
// 20,000 songs) and prove every audio row ends up listed and tappable, and that what is left out is counted with a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LibraryManager } from '../src/library.js';
import { libraryPrefs } from '../src/library-prefs.js';
import { createDeviceLibrary, installDeviceLibrary, autoAskOnce, AUTO_ASK_KEY } from '../src/device/index.js';
import { createMemoryStore } from '../src/device/store.js';
import { describeLibrary, foundToast } from '../src/device/summary.js';
import { unsupportedReason } from '../src/formats.js';
import { createFakeNative, makeRow, edgeRows, bulkRows } from './support/fake-device-native.mjs';

const noYield = { yield: async () => {} };
const boot = async (rows, o = {}) => {
  libraryPrefs.reset();
  const fake = createFakeNative({ permission: 'granted', rows, ...o });
  const dev = createDeviceLibrary({ native: fake, store: createMemoryStore(), scheduler: noYield });
  const lib = new LibraryManager();
  const handle = await installDeviceLibrary(lib, { adapter: dev, autoAsk: false });
  const r = await dev.scan({ force: true });
  return { fake, dev, lib, handle, r };
};

test('default view lists EVERY audio row (IS_MUSIC=0, recordings, podcasts, audiobooks, 1-5 s clips, duration 0, SD card, unicode, duplicates); system sounds stay out', async () => {
  const { rows, listed, system, skip } = edgeRows();
  const { lib, dev, r, handle } = await boot(rows);
  assert.equal(r.error, undefined);
  const titles = new Set(lib.getTracks().map((t) => t.title));
  assert.equal(lib.getTracks().length, listed, `${listed} listed of ${rows.length} rows (${system} system sounds, ${skip} skipped)`);
  for (const row of rows.filter((x) => x.expect === 'listed')) {
    const id = `d2-${row.id.toString(36)}`;
    const t = lib.getTracks().find((x) => x.id === id);
    assert.ok(t, `row ${row.id} "${row.title}" (${row.name}) is in the library`);
    assert.ok(t.file && typeof t.file.arrayBuffer === 'function', `row ${row.id} is tappable (has a DeviceFile)`);
    assert.ok(t.title && t.title.length > 0, 'every listed song has a displayable title');
  }
  assert.ok(!titles.has('Ringtone') && !titles.has('Alarm Tone') && !titles.has('Ding'), 'system sounds are off by default');
  assert.ok(titles.has('Five Second Clip') && titles.has('Zero Dur') && titles.has('Voice memo 1') && titles.has('Not Flagged Music'));
  assert.equal([...titles].filter((x) => x === 'Same Song').length > 0, true);
  assert.equal(lib.getTracks().filter((t) => t.title === 'Same Song').length, 2, 'two real files with one title stay two songs');
  // the formats the WebView cannot decode are listed and greyed, not hidden
  const wma = lib.getTracks().find((t) => t.title === 'Old WMA');
  assert.ok(wma && unsupportedReason(wma));
  // counts: nothing is silent
  const s = dev.source.summary();
  assert.equal(s.songs, listed + system);
  assert.equal(s.skippedCount, skip);
  assert.deepEqual(s.skipReasons, { 'empty file': 1, 'not audio': 1 });
  assert.equal(s.volumes['1A2B-3C4D'], 2, 'SD card rows counted per volume');
  assert.equal(lib.hidden.systemSounds, system); assert.equal(lib.hidden.total, system);
  const d = describeLibrary({ shown: lib.getTracks().length, albums: lib.albumCount, hidden: lib.hidden, summary: s });
  assert.match(d.headline, new RegExp(`^${listed} songs · \\d+ albums$`));
  assert.match(foundToast(d), /^Found \d+ songs · 3 ringtones and notification sounds hidden · skipped 2 \(1 empty file, 1 not audio\)$/);
  handle.detach(); libraryPrefs.reset();
});

test('Settings switch: ringtones, alarms and notification sounds can be included', async () => {
  const { rows, listed, system } = edgeRows();
  const { lib, handle } = await boot(rows);
  libraryPrefs.set({ includeSystemSounds: true });
  assert.equal(lib.getTracks().length, listed + system);
  assert.equal(lib.hidden.total, 0);
  libraryPrefs.set({ includeSystemSounds: false });
  assert.equal(lib.getTracks().length, listed);
  handle.detach(); libraryPrefs.reset();
});

test('every listed song is in some album or Unsorted record, and the albums hold each track exactly once', async () => {
  const { rows, listed } = edgeRows();
  const { lib, handle } = await boot(rows);
  const seen = new Map();
  for (const a of lib.albums('artist')) for (const t of a.tracks) seen.set(t.id, (seen.get(t.id) || 0) + 1);
  assert.equal(seen.size, listed);
  assert.ok([...seen.values()].every((c) => c === 1));
  handle.detach(); libraryPrefs.reset();
});

test('one poisoned row sinks one row, not the batch: the other 399 land and the scan reports it', async () => {
  const rows = bulkRows(400);
  const fake = createFakeNative({ permission: 'granted', rows });
  fake.poisonIds.add(rows[137].id);
  libraryPrefs.reset();
  const dev = createDeviceLibrary({ native: fake, store: createMemoryStore(), scheduler: noYield });
  const lib = new LibraryManager(); await installDeviceLibrary(lib, { adapter: dev, autoAsk: false });
  const r = await dev.scan({ force: true });
  assert.equal(r.error, undefined);
  assert.equal(lib.getTracks().length, 399);
  assert.equal(dev.source.summary().failedCount, 1);
  assert.equal(dev.status.get().phase, 'idle');
  // the bad row heals (MediaStore fixes it): the next scan picks it up, because an incomplete scan is never remembered as complete
  fake.poisonIds.clear(); fake.bump();
  await dev.scan();
  assert.equal(lib.getTracks().length, 400); assert.equal(dev.source.summary().failedCount, 0);
  libraryPrefs.reset();
});

test('a failure in the middle of a long scan keeps what was read and finishes on the next scan', async () => {
  const rows = bulkRows(1300);
  const fake = createFakeNative({ permission: 'granted', rows });
  libraryPrefs.reset();
  const store = createMemoryStore();
  const dev = createDeviceLibrary({ native: fake, store, scheduler: noYield });
  const lib = new LibraryManager(); await installDeviceLibrary(lib, { adapter: dev, autoAsk: false });
  const orig = fake.records;
  fake.records = async (a) => { if (a.ids.some((id) => id >= rows[800].id)) throw new Error('provider died'); return orig(a); };   // everything past the 800th row fails
  const bad = await dev.scan({ force: true });
  assert.match(bad.error, /provider died|permission/i);
  assert.ok(lib.getTracks().length >= 800, 'the first batches are kept');
  assert.equal((await store.load()).generation, '', 'a partial index is never trusted: it carries no generation');
  fake.records = orig;
  const ok = await dev.scan();
  assert.equal(lib.getTracks().length, 1300);
  assert.equal(ok.unchanged, false);
  libraryPrefs.reset();
});

test('a stale or partial persisted index does not hide songs: v1 index is dropped, a partial one is completed', async () => {
  const rows = bulkRows(50);
  const fake = createFakeNative({ permission: 'granted', rows });
  libraryPrefs.reset();
  const store = createMemoryStore();
  await store.save({ version: 1, generation: 'c|50|x|0', savedAt: 1, tracks: [], skipped: [[rows[0].id, `${rows[0].size}:${rows[0].modified}`]] });   // an adb2e8c-era index
  const dev = createDeviceLibrary({ native: fake, store, scheduler: noYield });
  const lib = new LibraryManager(); await installDeviceLibrary(lib, { adapter: dev, autoAsk: false });
  await dev.scan();
  assert.equal(lib.getTracks().length, 50, 'the old index (and its skipped list) was ignored');
  libraryPrefs.reset();
});

test('20,000 songs: all listed, all tappable, scan stays in 400-row batches', async () => {
  const rows = bulkRows(20000);
  const { lib, fake, dev, handle } = await boot(rows);
  assert.equal(lib.getTracks().length, 20000);
  assert.equal(new Set(lib.getTracks().map((t) => t.id)).size, 20000);
  assert.ok(lib.getTracks().every((t) => t.file));
  assert.equal(fake.calls.records, 50);
  assert.equal(lib.albumCount, 2000);
  assert.equal(dev.source.summary().rows, 20000);
  handle.detach(); libraryPrefs.reset();
});

test('thousands of untagged loose files are paged into several Unsorted records, none lost', async () => {
  const rows = Array.from({ length: 1100 }, (_, i) => makeRow(i, { title: '', artist: '<unknown>', album: '<unknown>', name: `loose ${i}.mp3`, relativePath: 'Download/' }));
  const { lib, handle } = await boot(rows);
  const al = lib.albums('artist');
  assert.equal(al.reduce((n, a) => n + a.tracks.length, 0), 1100);
  assert.ok(al.length >= 5 && al.every((a) => a.unsorted && a.tracks.length <= 250));
  handle.detach(); libraryPrefs.reset();
});

test('the library numbers say what is hidden by Settings (never a silent shortfall)', async () => {
  const rows = [makeRow(0, { durationMs: 5000, title: 'blip' }), makeRow(1, { title: 'song' }), makeRow(2, { title: 'memo', relativePath: 'Recordings/' })];
  const { lib, dev, handle } = await boot(rows);
  libraryPrefs.set({ minDurationSec: 30, excludeFolders: ['Recordings'] });
  assert.deepEqual(lib.getTracks().map((t) => t.title), ['song']);
  assert.deepEqual({ ...lib.hidden }, { total: 2, systemSounds: 0, short: 1, folders: 1 });
  const d = describeLibrary({ shown: 1, albums: 1, hidden: lib.hidden, summary: dev.source.summary() });
  assert.match(d.hiddenText, /1 short clip, 1 song in left-out folders/);
  handle.detach(); libraryPrefs.reset();
});

test('first launch without permission asks ONCE by itself (the explanation card stays as the fallback), then never again', async () => {
  const rows = bulkRows(5);
  const fake = createFakeNative({ permission: 'prompt', rows });
  libraryPrefs.reset();
  const dev = createDeviceLibrary({ native: fake, store: createMemoryStore(), scheduler: noYield });
  const lib = new LibraryManager();
  const mem = new Map(); const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  await installDeviceLibrary(lib, { adapter: dev, autoAsk: false });
  assert.equal(fake.requested, 0);
  let blocked = true; const timers = [];
  const setTimer = (fn) => timers.push(fn);
  const p = autoAskOnce(dev, { storage, canAsk: () => !blocked, setTimer, maxWaitMs: 5000, pollMs: 1000 });
  await timers.shift()(); assert.equal(fake.requested, 0, 'held back while the tour is on screen');
  blocked = false; await timers.shift()(); assert.equal(await p, true);
  assert.equal(fake.requested, 1); assert.equal(lib.getTracks().length, 5, 'granted -> scanned straight away');
  assert.equal(mem.get(AUTO_ASK_KEY), '1');
  assert.equal(await autoAskOnce(dev, { storage, setTimer }), false, 'asked once; a refusal is not asked again');
  libraryPrefs.reset();
});
