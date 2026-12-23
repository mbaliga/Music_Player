// A stubbed fetch that answers like a Subsonic / Navidrome server, for the subsonic*.test.mjs tests. No network: every request is answered here.
//
//   const srv = fakeSubsonic({ user: 'me', password: 'pw', albums: [...], songs: [...] });
//   srv.fetch           pass as `fetch`
//   srv.calls           [{ method, params: URLSearchParams, headers }]
//   srv.down = true     every request fails like an unreachable host (fetch rejects)
//   srv.emptySearch     search3 with an empty query returns no songs (a server that cannot list songs that way)
import { md5 } from '../../src/sources/md5.js';

const json = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) }, json: async () => obj, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(obj)).buffer });
const ok = (extra = {}) => json({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', ...extra } });
const fail = (code, message = 'x') => json({ 'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } } });

export function makeAlbum(i, over = {}) {
  return { id: `al-${i}`, name: `Album ${i}`, artist: `Artist ${i % 3}`, artistId: `ar-${i % 3}`, coverArt: `al-${i}`, songCount: 2, year: 2000 + i, created: '2024-01-02T03:04:05Z', ...over };
}
export function makeSong(i, album, over = {}) {
  return { id: `so-${i}`, parent: album.id, title: `Song ${i}`, album: album.name, artist: album.artist, albumId: album.id, track: (i % 2) + 1, discNumber: 1, year: album.year, genre: 'Rock', coverArt: album.coverArt, size: 5000000 + i, contentType: 'audio/flac', suffix: 'flac', duration: 200 + i, path: `${album.artist}/${album.name}/0${(i % 2) + 1} - Song ${i}.flac`, created: '2024-01-02T03:04:05Z', type: 'music', ...over };
}

export function fakeSubsonic({ user = 'me', password = 'pw', albums = [], songs = [], audio = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) } = {}) {
  const srv = { calls: [], down: false, emptySearch: false, refuseStream: false, honourRange: true, albums, songs };
  srv.fetch = async (href, init = {}) => {
    const u = new URL(href);
    const method = u.pathname.replace(/^.*\/rest\//, '');
    const params = u.searchParams;
    srv.calls.push({ method, params, headers: init.headers || {}, href });
    if (srv.down) throw new TypeError(`fetch failed: ${href}`);   // the raw error carries the URL, like a real one can
    if (!u.pathname.includes('/rest/')) return json({}, 404);
    if (params.get('u') !== user || params.get('t') !== md5(password + params.get('s'))) return fail(40, 'Wrong username or password');
    switch (method) {
      case 'ping': return ok();
      case 'getAlbumList2': {
        const off = Number(params.get('offset')) || 0, size = Number(params.get('size')) || 10;
        return ok({ albumList2: { album: srv.albums.slice(off, off + size) } });
      }
      case 'getAlbum': {
        const a = srv.albums.find((x) => x.id === params.get('id'));
        if (!a) return fail(70, 'not found');
        return ok({ album: { ...a, song: srv.songs.filter((s) => s.albumId === a.id) } });
      }
      case 'search3': {
        const q = params.get('query') || '';
        const off = Number(params.get('songOffset')) || 0, n = Number(params.get('songCount')) || 20;
        const pool = q ? srv.songs.filter((s) => s.title.toLowerCase().includes(q.toLowerCase())) : (srv.emptySearch ? [] : srv.songs);
        return ok({ searchResult3: { song: pool.slice(off, off + n) } });
      }
      case 'stream': {
        if (srv.refuseStream) return fail(50, 'not allowed');
        const range = init.headers && init.headers.Range;
        let body = audio, status = 200;
        if (range && srv.honourRange) { const m = /bytes=(\d+)-(\d+)/.exec(range); body = audio.slice(Number(m[1]), Number(m[2]) + 1); status = 206; }
        return { ok: true, status, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'audio/flac' : null) }, arrayBuffer: async () => body.slice().buffer, json: async () => { throw new Error('not json'); } };
      }
      default: return fail(0, 'unknown');
    }
  };
  return srv;
}
