// Server songs in the library: mapping to the library model (src/sources/subsonic-map.js), the server source (server-source.js), the config store,
// the Settings glue (sources/index.js) and the merge with local songs (library-model.js appendRemote). Stubbed fetch only: no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapSong, mapLibrary, mapAlbums, toStored, fromStored, serverKeyOf, serverTrackId } from '../src/sources/subsonic-map.js';
import { createServerSource, SERVER_CACHE_KEY } from '../src/sources/server-source.js';
import { createServerConfig, SERVER_KEY, SERVER_PW_KEY, normalizeConfig } from '../src/sources/server-config.js';
import { serverSettings } from '../src/sources/index.js';
import { appendRemote, mergeSources } from '../src/library-model.js';
import { groupTracks, shelfItems, KIND_CD, KIND_VINYL } from '../src/albums.js';
import { unsupportedReason } from '../src/formats.js';
import { fakeSubsonic, makeAlbum, makeSong } from './support/fake-subsonic.mjs';

const URL0 = 'https://music.example.test';
const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const fakePrefs = (sources = { folder: true, device: true, server: true }) => { let p = { sources }; return { get: () => p, set: (x) => { p = { ...p, sources: { ...p.sources, ...x.sources } }; return p; } }; };

function setup({ albums, songs, password = 'pw', config = { url: URL0, user: 'me', password: 'pw' } } = {}) {
  const storage = mem();
  const srv = fakeSubsonic({ password, albums, songs });
  const cfg = createServerConfig({ storage });
  if (config) cfg.set(config);
  let t = 1000;
  const src = createServerSource({ config: cfg, fetch: srv.fetch, storage, now: () => (t += 1000) });
  return { storage, srv, cfg, src };
}

test('mapSong: a server song becomes a library track, marked as from the server', () => {
  const al = makeAlbum(1, { artist: 'The Band' });
  const t = mapSong(makeSong(7, al, { artist: 'Guest & The Band' }), { serverKey: 'abcd1234', album: al, coverUrl: (id) => `cover:${id}`, makeFile: (x) => ({ name: x.path }) });
  assert.equal(t.id, 'sv-abcd1234-so-7'); assert.equal(t.id, serverTrackId('abcd1234', 'so-7'));
  assert.equal(t.source, 'server'); assert.equal(t.remoteId, 'so-7'); assert.equal(t.albumRemoteId, 'al-1');
  assert.equal(t.title, 'Song 7'); assert.equal(t.artist, 'Guest & The Band'); assert.equal(t.albumArtist, 'The Band'); assert.equal(t.album, 'Album 1');
  assert.equal(t.trackNo, 2); assert.equal(t.discNo, 1); assert.equal(t.durationSec, 207); assert.equal(t.size, 5000007); assert.equal(t.year, 2001);
  assert.equal(t.genre, 'Rock'); assert.equal(t.mime, 'audio/flac'); assert.equal(t.suffix, 'flac'); assert.equal(t.added, Date.parse('2024-01-02T03:04:05Z'));
  assert.equal(t.coverUrl, 'cover:al-1'); assert.deepEqual(t.file, { name: t.path });
  assert.match(t.color, /^#[0-9a-f]{6}$/); assert.ok(Number.isFinite(t.hue));
  assert.equal(unsupportedReason(t), '');
});

test('mapSong: odd rows degrade instead of throwing; directories, videos and rows without ids are skipped', () => {
  const t = mapSong({ id: 42 }, { serverKey: 'k' });
  assert.equal(t.title, 'Track 42'); assert.equal(t.artist, 'Unknown Artist'); assert.equal(t.album, ''); assert.equal(t.durationSec, undefined); assert.equal(t.coverUrl, null);
  assert.equal(mapSong({ id: 1, title: 'x', genre: '(17)', year: 99999 }, {}).genre, '');
  for (const bad of [null, 'x', {}, { id: '' }, { id: 1, isDir: true }, { id: 2, isVideo: true }]) assert.equal(mapSong(bad, {}), null);
  const noPath = mapSong({ id: 3, title: 'A/B', album: 'X', artist: 'Y', suffix: 'MP3' }, {});
  assert.equal(noPath.path, 'Y/X/A-B.mp3');
  assert.equal(unsupportedReason(mapSong({ id: 4, title: 't', path: 'a/b/t.wma', suffix: 'wma' }, {})), 'unsupported format');
});

test('mapLibrary: songs join their album (album artist, cover); a duplicate id keeps its first row', () => {
  const a = makeAlbum(1, { artist: 'Various Artists' });
  const s1 = makeSong(1, a, { artist: 'Solo', coverArt: undefined });
  const out = mapLibrary([a], [s1, { ...s1 }, makeSong(2, a)], { serverKey: 'k', coverUrl: (id) => id });
  assert.equal(out.length, 2);
  assert.equal(out[0].albumArtist, 'Various Artists'); assert.equal(out[0].coverUrl, 'al-1', 'the album cover when the song has none');
  const viaAlbums = mapAlbums([{ ...a, song: [s1, makeSong(2, a)] }], { serverKey: 'k' });
  assert.deepEqual(viaAlbums.map((t) => t.remoteId), ['so-1', 'so-2']);
});

test('albums: server songs group as records, or CDs where the CD1 / CD2 rule applies (folder or album tag)', () => {
  const lp = makeAlbum(1, { name: 'Long Player', artist: 'A' });
  const box = makeAlbum(2, { name: 'Box', artist: 'B' });
  const tag = makeAlbum(3, { name: 'Live (Disc 2)', artist: 'C' });
  const songs = [
    makeSong(1, lp), makeSong(2, lp),
    makeSong(3, box, { path: 'B/Box/CD1/01 a.flac', track: 1 }), makeSong(4, box, { path: 'B/Box/CD2/01 b.flac', track: 1 }),
    makeSong(5, tag, { path: 'C/Live/01.flac' }),
  ];
  const shelf = shelfItems(groupTracks(mapLibrary([lp, box, tag], songs, { serverKey: 'k' })));
  const kinds = shelf.map((s) => `${s.label}:${s.kind}:${s.disc ?? '-'}:${s.tracks.length}`).sort();
  assert.deepEqual(kinds, ['Box · CD 1:cd:1:1', 'Box · CD 2:cd:2:1', 'Live:cd:2:1', 'Long Player:vinyl:-:2']);
  assert.ok(shelf.some((s) => s.kind === KIND_CD) && shelf.some((s) => s.kind === KIND_VINYL));
});

test('stored form: no File, no cover address, no offline flag; restored rows get fresh live parts', () => {
  const t = mapSong(makeSong(1, makeAlbum(1)), { serverKey: 'k', coverUrl: () => 'https://x/rest/getCoverArt?t=tok', makeFile: () => ({}) });
  const rec = toStored({ ...t, unavailable: true });
  assert.equal(rec.file, undefined); assert.equal(rec.coverUrl, undefined); assert.equal(rec.unavailable, undefined);
  assert.ok(!JSON.stringify(rec).includes('tok'));
  const back = fromStored(JSON.parse(JSON.stringify(rec)), { coverUrl: (id) => 'new:' + id, makeFile: () => 'F' });
  assert.equal(back.coverUrl, 'new:al-1'); assert.equal(back.file, 'F'); assert.equal(back.id, t.id);
  for (const bad of [null, {}, { id: 'd2-1', title: 'x', remoteId: 1 }, { id: 'sv-k-1', remoteId: 1 }]) assert.equal(fromStored(bad), null);
});

test('appendRemote: server songs come after local ones; a song the phone already has is not listed twice', () => {
  const local = mergeSources([[{ id: 'd2-1', title: 'Same', artist: 'A', album: 'X', size: 100 }]], [{ id: 'f1', title: 'Folder', artist: 'A', album: 'X', size: 5 }]);
  const remote = [
    { id: 'sv-k-1', title: 'same', artist: 'a', album: 'x', size: 100, source: 'server' },
    { id: 'sv-k-2', title: 'Only on server', artist: 'A', album: 'X', size: 7, source: 'server' },
    { id: 'sv-k-3', title: 'No size', artist: 'A', album: 'X', size: 0, source: 'server' },
  ];
  const out = appendRemote(local, remote);
  assert.deepEqual(out.map((t) => t.id), ['d2-1', 'f1', 'sv-k-2', 'sv-k-3']);
  assert.equal(appendRemote(local, []), local);
});

test('config: validated, the password kept on the device only, a blank password keeps the saved one', () => {
  const storage = mem();
  const c = createServerConfig({ storage });
  assert.equal(c.configured(), false);
  c.set({ url: 'music.example.test/', user: ' me ', password: 'pw' });
  assert.deepEqual(c.get(), { url: URL0, user: 'me', password: 'pw', transcode: false });
  c.set({ password: '' });
  assert.equal(c.get().password, 'pw');
  assert.equal(storage.getItem(SERVER_PW_KEY), 'pw'); assert.equal(JSON.parse(storage.getItem(SERVER_KEY)).password, undefined, 'the password is kept apart from the settings blob');
  assert.equal(createServerConfig({ storage }).configured(), true, 'read back from storage');
  assert.deepEqual(normalizeConfig({ url: 'http://203.0.113.9', user: 3, password: null, transcode: 'yes' }), { url: '', user: '', password: '', transcode: false });
  c.clear(); assert.equal(storage.getItem(SERVER_KEY), null); assert.equal(c.configured(), false);
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => {} };
  const b = createServerConfig({ storage: broken });
  assert.equal(b.configured(), false); b.set({ url: URL0, user: 'u', password: 'p' }); assert.equal(b.configured(), true);
});

test('sync: reads albums and songs in pages, lists them, keeps them on the phone, and a restart shows them at once', async () => {
  const albums = Array.from({ length: 3 }, (_, i) => makeAlbum(i));
  const songs = albums.flatMap((a, i) => [makeSong(i * 2, a), makeSong(i * 2 + 1, a)]);
  const { src, srv, storage, cfg } = setup({ albums, songs });
  let seen = null; src.onChange((l) => { seen = l; });
  assert.equal(src.isAvailable(), true);
  const r = await src.sync();
  assert.equal(r.ok, true); assert.equal(r.songs, 6); assert.equal(r.albums, 3); assert.match(r.text, /Synced 6 songs from 3 albums/);
  assert.equal(seen.length, 6); assert.ok(seen.every((t) => t.source === 'server' && t.file && /getCoverArt/.test(t.coverUrl)));
  assert.deepEqual(srv.calls.map((c) => c.method), ['ping', 'getAlbumList2', 'search3']);
  const st = src.status.get(); assert.equal(st.phase, 'idle'); assert.equal(st.songs, 6); assert.ok(st.lastSyncAt > 0);
  const cached = storage.getItem(SERVER_CACHE_KEY);
  assert.ok(cached && !cached.includes('"pw"') && !/[?&]t=/.test(cached), 'the cache holds no password, token or URL');
  const again = createServerSource({ config: cfg, fetch: srv.fetch, storage });
  const restored = await again.restore();
  assert.equal(restored.length, 6); assert.equal(restored[0].id, seen[0].id); assert.ok(restored[0].file);
});

test('sync: a server that cannot list every song through search3 is read album by album', async () => {
  const albums = Array.from({ length: 5 }, (_, i) => makeAlbum(i));
  const songs = albums.map((a, i) => makeSong(i, a));
  const { src, srv } = setup({ albums, songs });
  srv.emptySearch = true;
  const r = await src.sync();
  assert.equal(r.ok, true); assert.equal(src.tracks().length, 5);
  assert.equal(srv.calls.filter((c) => c.method === 'getAlbum').length, 5);
  assert.equal(src.tracks().find((t) => t.remoteId === 'so-3').albumArtist, albums[3].artist);
});

test('playback: a server track streams raw, or MP3 at 192 kbps when "transcode on weak networks" is on (read at play time)', async () => {
  const al = makeAlbum(1); const { src, srv, cfg } = setup({ albums: [al], songs: [makeSong(1, al)] });
  await src.sync();
  const t = src.tracks()[0];
  assert.equal(t.file.size, 5000001); assert.equal(t.file.name, '02 - Song 1.flac');
  await t.file.arrayBuffer();
  let s = srv.calls.at(-1); assert.equal(s.method, 'stream'); assert.equal(s.params.get('format'), 'raw'); assert.equal(s.params.get('id'), 'so-1');
  cfg.set({ transcode: true });
  await t.file.arrayBuffer();
  s = srv.calls.at(-1); assert.equal(s.params.get('format'), 'mp3'); assert.equal(s.params.get('maxBitRate'), '192');
  for (const c of srv.calls) assert.ok(!c.href.includes('pw') && c.params.get('p') === null, 'no request carries the password');
});

test('offline: the server cannot be reached -> its songs stay listed as unavailable (no covers), no retry loop; it comes back on the next check', async () => {
  const al = makeAlbum(1); const { src, srv, cfg, storage } = setup({ albums: [al], songs: [makeSong(1, al), makeSong(2, al)] });
  await src.sync();
  srv.down = true;
  const lib = createServerSource({ config: cfg, fetch: srv.fetch, storage, recheckGapMs: 30000, now: () => 5000 });
  await lib.restore();
  let emits = 0; lib.onChange(() => emits++);
  assert.equal(await lib.check(), false);
  assert.equal(lib.status.get().phase, 'offline'); assert.match(lib.status.get().text, /songs on this phone still play/);
  assert.ok(lib.tracks().length === 2 && lib.tracks().every((t) => t.unavailable === true && t.coverUrl === null));
  assert.equal(emits, 1);
  const before = srv.calls.length;
  await assert.rejects(lib.tracks()[0].file.arrayBuffer(), /Cannot reach your music server/);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(srv.calls.length, before + 1, 'a failed play does not trigger a second ping inside the gap');
  const r = await lib.sync();
  assert.equal(r.ok, false); assert.match(r.text, /Cannot reach the server/); assert.ok(!/https?:|pw|t=/.test(r.text));
  assert.equal(lib.tracks().length, 2, 'the last sync stays listed');
  srv.down = false;
  assert.equal(await lib.check(), true);
  assert.ok(lib.tracks().every((t) => !t.unavailable && t.coverUrl));
  assert.equal(lib.status.get().phase, 'idle');
});

test('a refused sign-in is an error in words, not "offline"; test() checks typed values without touching the library', async () => {
  const al = makeAlbum(1); const { src, cfg } = setup({ albums: [al], songs: [makeSong(1, al)] });
  assert.deepEqual(await src.test({ url: URL0, user: 'me', password: 'pw' }), { ok: true, text: 'Connected. The server answered and accepted the sign-in.' });
  const bad = await src.test({ url: URL0, user: 'me', password: 'nope' });
  assert.equal(bad.ok, false); assert.equal(bad.text, 'Wrong user name or password.');
  assert.equal((await src.test({ url: URL0, user: '', password: '' })).ok, false);
  assert.equal(src.tracks().length, 0, 'test never syncs');
  cfg.set({ password: 'wrong' });
  assert.equal(await src.check(), false);
  assert.equal(src.status.get().phase, 'error'); assert.equal(src.status.get().text, 'Wrong user name or password.');
  const r = await src.sync(); assert.equal(r.ok, false); assert.equal(r.text, 'Wrong user name or password.');
});

test('not set up: the source lists nothing and makes no request', async () => {
  const { src, srv } = setup({ config: null });
  assert.equal(src.isAvailable(), false);
  assert.deepEqual(await src.restore(), []);
  assert.equal(await src.check(), false);
  assert.equal((await src.sync()).ok, false);
  assert.equal(srv.calls.length, 0);
  assert.equal(src.status.get().phase, 'off');
});

test('a cache from another server or account is not shown', async () => {
  const al = makeAlbum(1); const { src, cfg, srv, storage } = setup({ albums: [al], songs: [makeSong(1, al)] });
  await src.sync();
  cfg.set({ user: 'someone-else' });
  const other = createServerSource({ config: cfg, fetch: srv.fetch, storage });
  assert.deepEqual(await other.restore(), []);
  assert.equal(serverKeyOf(URL0, 'me') === serverKeyOf(URL0, 'someone-else'), false);
});

test('Settings glue: save validates the address (plain http note), keeps the password out of get(), and a new server drops the old songs', async () => {
  const al = makeAlbum(1); const { src, cfg } = setup({ albums: [al], songs: [makeSong(1, al)] });
  const prefs = fakePrefs();
  const s = serverSettings({ config: cfg, source: src, prefs });
  await src.sync();
  assert.deepEqual(s.get(), { url: URL0, user: 'me', hasPassword: true, transcode: false });
  assert.ok(!JSON.stringify(s.get()).includes('pw'));
  const http = s.save({ url: 'http://music.example.com' });
  assert.equal(http.ok, false); assert.equal(http.plainHttp, true); assert.match(http.text, /needs https/); assert.match(http.text, /https:\/\/music\.example\.com/);
  assert.equal(cfg.get().url, URL0, 'a refused address is not saved');
  assert.equal(s.save({ url: URL0, user: 'me', password: '' }).ok, true);
  assert.equal(src.tracks().length, 1, 'same server and user: songs stay');
  assert.equal(s.save({ url: 'https://other.example.test' }).ok, true);
  assert.equal(src.tracks().length, 0, 'another server: its old songs leave');
  assert.equal((await s.test({ url: 'http://203.0.113.9' })).plainHttp, true);
  s.setTranscode(true); assert.equal(s.transcode(), true);
  s.setShown(false); assert.equal(s.shown(), false);
  s.forget(); assert.equal(cfg.configured(), false); assert.equal(src.status.get().phase, 'off');
});

test('LibraryManager: server albums sit beside the phone’s, are hidden by the Sources switch, and the status line reads plainly', async () => {
  const { LibraryManager } = await import('../src/library.js');
  const { libraryPrefs } = await import('../src/library-prefs.js');
  const { serverStatusText } = await import('../src/settings/page.js');
  libraryPrefs.reset();
  const al = makeAlbum(1, { name: 'Remote LP', artist: 'R' }); const { src } = setup({ albums: [al], songs: [makeSong(1, al), makeSong(2, al)] });
  const lib = new LibraryManager();
  lib.tracks = [{ id: 'f1', title: 'Local', artist: 'L', album: 'Local LP', path: 'L/Local LP/01.mp3', size: 1 }];
  lib.registerSource(src);
  await src.sync();
  assert.equal(lib.getTracks().length, 3);
  const shelf = lib.albums('album');
  assert.deepEqual(shelf.map((a) => a.album), ['Local LP', 'Remote LP']);
  assert.ok(shelf[1].tracks.every((t) => t.source === 'server'));
  libraryPrefs.set({ sources: { server: false } });
  assert.deepEqual(lib.getTracks().map((t) => t.id), ['f1']);
  libraryPrefs.reset();
  assert.equal(lib.getTracks().length, 3);
  assert.equal(serverStatusText({ phase: 'off' }), 'No server added yet.');
  assert.equal(serverStatusText({ phase: 'idle', songs: 0 }), 'Not synced yet. Tap Sync now to add the server’s music.');
  assert.match(serverStatusText({ phase: 'idle', songs: 1, albums: 1, lastSyncAt: 0 }), /^1 song in 1 album from your server\.$/);
  assert.match(serverStatusText({ phase: 'offline', text: 'Cannot reach your music server.' }), /Cannot reach/);
});
