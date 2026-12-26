// The Subsonic client (src/sources/subsonic.js), md5 and the stream File (remote-file.js). Stubbed fetch only: no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { md5 } from '../src/sources/md5.js';
import { createSubsonicClient, authParams, checkServerUrl, readEnvelope, SubsonicError, redactUrl, API_VERSION } from '../src/sources/subsonic.js';
import { RemoteFile } from '../src/sources/remote-file.js';
import { fakeSubsonic, makeAlbum, makeSong } from './support/fake-subsonic.mjs';

const URL0 = 'https://music.example.test';
let saltN = 0;
const salt = () => `salt${++saltN}`;

test('md5: RFC 1321 vectors, the Subsonic docs example, UTF-8 and multi-block input', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(md5('a'), '0cc175b9c0f1b6a831c399e269772661');
  assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(md5('message digest'), 'f96b697d7cb7938d525a2f31aaf161d0');
  assert.equal(md5('abcdefghijklmnopqrstuvwxyz'), 'c3fcd3d76192e4007dfb496cca67e13b');
  assert.equal(md5('12345678901234567890123456789012345678901234567890123456789012345678901234567890'), '57edf4a22be3c955ac49da2e2107b67a');
  assert.equal(md5('sesame' + 'c19b2d'), '26719a1196d2a940705a59634eb18eab');   // subsonic.org/pages/api.jsp
  assert.equal(md5('héllo ✓'), '21b1ae5bc147bb564254200a4731e337');
  assert.equal(md5('a'.repeat(1000)), 'cabe45dcc9ae5b66ba86600cca6b8ba8');
});

test('authParams: user, token = md5(password + salt), salt, version, client, json; never the password', () => {
  const p = authParams({ user: 'me', password: 'sesame', salt: 'c19b2d' });
  assert.deepEqual(p, { u: 'me', t: '26719a1196d2a940705a59634eb18eab', s: 'c19b2d', v: API_VERSION, c: 'Runout', f: 'json' });
  assert.equal(API_VERSION, '1.16.1');
  assert.ok(!Object.values(p).includes('sesame'));
  const a = authParams({ user: 'me', password: 'x' }), b = authParams({ user: 'me', password: 'x' });
  assert.notEqual(a.s, b.s, 'a fresh random salt per request');
  assert.match(a.s, /^[0-9a-f]{16}$/);
});

test('checkServerUrl: https required except for this device; no credentials in the address; tidied', () => {
  assert.deepEqual(checkServerUrl('https://music.example.test/'), { ok: true, url: 'https://music.example.test' });
  assert.deepEqual(checkServerUrl('music.example.test'), { ok: true, url: 'https://music.example.test' });
  assert.deepEqual(checkServerUrl(' https://x.test/navidrome/rest/ '), { ok: true, url: 'https://x.test/navidrome' });
  assert.deepEqual(checkServerUrl('https://x.test:4533?u=a#b'), { ok: true, url: 'https://x.test:4533' });
  for (const lo of ['http://127.0.0.1:4533', 'http://localhost:4533', 'http://LOCALHOST']) assert.equal(checkServerUrl(lo).ok, true, lo);
  for (const home of ['http://192.168.1.20:4533', 'http://10.0.0.2', 'http://nas.local:4533', 'http://jukebox:4533']) assert.deepEqual(checkServerUrl(home), { ok: true, url: home.replace(/\/$/, ''), plainHttp: true }, home);
  const plain = checkServerUrl('http://203.0.113.9:4533');
  assert.equal(plain.ok, false); assert.equal(plain.plainHttp, true); assert.match(plain.error, /https/);
  assert.equal(checkServerUrl('http://music.example.test').plainHttp, true);
  assert.equal(checkServerUrl('https://me:secret@x.test').ok, false);
  assert.ok(!checkServerUrl('https://me:secret@x.test').error.includes('secret'));
  for (const bad of ['', '   ', 'ftp://x.test', 'javascript:alert(1)', 'https://', null, undefined]) assert.equal(checkServerUrl(bad).ok, false, String(bad));
});

test('URL builders: stream (raw or MP3 192) and cover art carry a token, never the password', () => {
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'hunter2', salt, fetch: async () => { throw new Error('no network in tests'); } });
  const raw = new URL(c.streamUrl('so-1'));
  assert.equal(raw.origin + raw.pathname, `${URL0}/rest/stream`);
  assert.equal(raw.searchParams.get('id'), 'so-1'); assert.equal(raw.searchParams.get('format'), 'raw'); assert.equal(raw.searchParams.get('maxBitRate'), null);
  assert.equal(raw.searchParams.get('t'), md5('hunter2' + raw.searchParams.get('s')));
  const mp3 = new URL(c.streamUrl('so-1', { transcode: true }));
  assert.equal(mp3.searchParams.get('format'), 'mp3'); assert.equal(mp3.searchParams.get('maxBitRate'), '192');
  const art = new URL(c.coverArtUrl('al-1', 600));
  assert.equal(art.pathname, '/rest/getCoverArt'); assert.equal(art.searchParams.get('size'), '600'); assert.equal(art.searchParams.get('c'), 'Runout');
  assert.equal(c.coverArtUrl(''), null);
  for (const u of [raw, mp3, art]) { assert.ok(!u.href.includes('hunter2')); assert.equal(u.searchParams.get('p'), null); }
  assert.notEqual(raw.searchParams.get('s'), mp3.searchParams.get('s'), 'each URL gets its own salt');
});

test('ping / getAlbum / search3 against the stubbed server', async () => {
  const al = makeAlbum(1); const srv = fakeSubsonic({ albums: [al], songs: [makeSong(1, al), makeSong(2, al)] });
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: srv.fetch });
  assert.equal(await c.ping(), true);
  const a = await c.getAlbum('al-1');
  assert.equal(a.name, 'Album 1'); assert.equal(a.song.length, 2);
  const r = await c.search3('song 2', { songCount: 5 });
  assert.deepEqual(r.song.map((s) => s.id), ['so-2']); assert.deepEqual(r.album, []);
  assert.equal(srv.calls[0].method, 'ping'); assert.equal(srv.calls[0].params.get('f'), 'json');
});

test('paging: getAllAlbums and getAllSongs walk pages until a short page, and honour max', async () => {
  const albums = Array.from({ length: 23 }, (_, i) => makeAlbum(i));
  const songs = albums.flatMap((a, i) => [makeSong(i * 2, a), makeSong(i * 2 + 1, a)]);
  const srv = fakeSubsonic({ albums, songs });
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: srv.fetch });
  const all = await c.getAllAlbums({ pageSize: 10 });
  assert.equal(all.length, 23);
  assert.deepEqual(srv.calls.filter((x) => x.method === 'getAlbumList2').map((x) => x.params.get('offset')), ['0', '10', '20']);
  assert.equal(srv.calls.find((x) => x.method === 'getAlbumList2').params.get('type'), 'alphabeticalByName');
  srv.calls.length = 0;
  const s = await c.getAllSongs({ pageSize: 20 });
  assert.equal(s.length, 46);
  assert.deepEqual(srv.calls.map((x) => x.params.get('songOffset')), ['0', '20', '40']);
  assert.equal(srv.calls[0].params.get('query'), '', 'an empty query is sent as query= (Navidrome then lists every song)');
  assert.equal((await c.getAllAlbums({ pageSize: 10, max: 15 })).length, 15);
  srv.calls.length = 0;
  await c.getAllAlbums({ pageSize: 5000 });
  assert.equal(srv.calls[0].params.get('size'), '500', 'a page is at most 500');
});

test('errors: Subsonic error envelopes become plain words', async () => {
  const srv = fakeSubsonic();
  const wrong = createSubsonicClient({ url: URL0, user: 'me', password: 'nope', fetch: srv.fetch });
  await assert.rejects(wrong.ping(), (e) => e instanceof SubsonicError && e.kind === 'auth' && e.code === 40 && /Wrong user name or password/.test(e.message) && !e.offline);
  assert.throws(() => readEnvelope({ 'subsonic-response': { status: 'failed', error: { code: 41 } } }), /token sign-in/);
  assert.throws(() => readEnvelope({ 'subsonic-response': { status: 'failed', error: { code: 70 } } }), /could not find/);
  assert.throws(() => readEnvelope({ 'subsonic-response': { status: 'failed', error: { code: 999, message: '<script>' } } }), (e) => e.message === 'The server refused the request.');
  assert.throws(() => readEnvelope({ hello: 1 }), (e) => e.kind === 'format' && /not like a Subsonic/.test(e.message));
  assert.throws(() => readEnvelope(null), (e) => e.kind === 'format');
});

test('errors: unreachable, HTTP errors, non-JSON and timeouts; no URL or token in any message', async () => {
  const srv = fakeSubsonic(); srv.down = true;
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: srv.fetch });
  await assert.rejects(c.ping(), (e) => {
    assert.equal(e.kind, 'network'); assert.equal(e.offline, true);
    assert.ok(!/https?:|music\.example|t=|pw/.test(e.message)); assert.equal(e.cause, undefined);
    return /Cannot reach the server/.test(e.message);
  });
  const http = (status) => async () => ({ ok: false, status, headers: { get: () => null }, json: async () => ({}) });
  await assert.rejects(createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: http(404) }).ping(), (e) => e.kind === 'http' && e.status === 404 && /No music server answered/.test(e.message));
  await assert.rejects(createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: http(502) }).ping(), /had a problem/);
  const html = async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, json: async () => { throw new SyntaxError('Unexpected token <'); } });
  await assert.rejects(createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: html }).ping(), (e) => e.kind === 'format');
  const hang = (_u, init) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted ' + _u))));
  await assert.rejects(createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: hang, timeoutMs: 20 }).ping(), (e) => e.kind === 'timeout' && e.offline && !e.message.includes('http'));
  await assert.rejects(createSubsonicClient({ url: 'http://203.0.113.9', user: 'me', password: 'pw', fetch: srv.fetch }).ping(), (e) => e.kind === 'address' && /https/.test(e.message));
});

test('redactUrl takes the user, token, salt and any password out of a URL', () => {
  assert.equal(redactUrl('https://x.test/rest/stream?id=1&u=me&t=abc&s=def&p=pw&f=json'), 'https://x.test/rest/stream?id=1&u=…&t=…&s=…&p=…&f=json');
});

test('RemoteFile: whole read, ranged slices (206 or a server that ignores Range), fresh URL per read', async () => {
  const al = makeAlbum(1); const srv = fakeSubsonic({ albums: [al] });
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: srv.fetch });
  const f = new RemoteFile({ urlFor: () => c.streamUrl('so-1'), name: '01.flac', size: 10, type: 'audio/flac', fetch: srv.fetch });
  assert.deepEqual([...new Uint8Array(await f.arrayBuffer())], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual([...new Uint8Array(await f.slice(2, 5).arrayBuffer())], [3, 4, 5]);
  assert.equal(srv.calls.at(-1).headers.Range, 'bytes=2-4');
  srv.honourRange = false;
  assert.deepEqual([...new Uint8Array(await f.slice(7).arrayBuffer())], [8, 9, 10]);
  assert.equal(f.slice(4, 4).size, 0);
  const salts = srv.calls.filter((x) => x.method === 'stream').map((x) => x.params.get('s'));
  assert.equal(new Set(salts).size, salts.length);
  assert.equal(f.reads, 3);
});

test('RemoteFile: a refused stream gives the server reason; an unreachable server says so and reports it once per read', async () => {
  const srv = fakeSubsonic(); srv.refuseStream = true;
  const c = createSubsonicClient({ url: URL0, user: 'me', password: 'pw', fetch: srv.fetch });
  let lost = 0;
  const f = new RemoteFile({ urlFor: () => c.streamUrl('so-1'), size: 10, fetch: srv.fetch, onUnreachable: () => lost++ });
  await assert.rejects(f.arrayBuffer(), /not allowed to do that/);
  srv.down = true;
  await assert.rejects(f.arrayBuffer(), (e) => e.kind === 'network' && !/http|t=|pw/.test(e.message));
  assert.equal(lost, 1);
  const gone = new RemoteFile({ urlFor: () => 'x', fetch: async () => ({ ok: false, status: 404, headers: { get: () => null } }) });
  await assert.rejects(gone.arrayBuffer(), /no longer has this song/);
});
