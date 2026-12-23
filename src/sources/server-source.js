// ─────────────────────────────────────────────────────────────────────────────
// server-source.js — the SERVER library source: a self-hosted Subsonic / Navidrome server's songs, registered with the LibraryManager like
// the phone's own library (library.js registerSource: { name, isAvailable(), tracks(), onChange(fn), restore() }).
//
//   const src = createServerSource({ config, fetch, storage });
//   await src.restore()        the songs from the last sync (kept on this phone), shown at once
//   await src.check()          one ping: reachable -> songs play; unreachable -> songs are marked unavailable (no retry loop)
//   await src.sync()           read the whole server library again -> { ok, text, songs, albums }
//   await src.test(cfg?)       ping with the typed (maybe unsaved) account -> { ok, text }
//   src.status.get()/subscribe(fn)   { phase: 'off'|'idle'|'checking'|'syncing'|'offline'|'error', text, songs, albums, lastSyncAt }
//
// OFFLINE. When the server cannot be reached the phone's library keeps working; the server's songs stay listed with `unavailable: true` and no
// cover address (so nothing keeps asking a dead server for pictures). Nothing retries on a timer: the next check happens when the owner taps
// Test / Sync now, when the app starts, or when a play of a server song fails to connect (then once, at most every 30 s).
// ─────────────────────────────────────────────────────────────────────────────
import { createSubsonicClient, SubsonicError } from './subsonic.js';
import { mapLibrary, mapAlbums, toStored, fromStored, serverKeyOf, SOURCE_SERVER } from './subsonic-map.js';
import { RemoteFile } from './remote-file.js';
import { isConfigured } from './server-config.js';

export const SERVER_CACHE_KEY = 'runout.server.library';
const CACHE_VERSION = 1;
const MAX_SONGS = 50000;

const lsDefault = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const plain = (e) => (e instanceof SubsonicError ? e.message : 'Something went wrong talking to the server.');   // never a raw error text (it could hold a URL)

function createStatus(init) {
  let s = { ...init };
  const ls = new Set();
  return {
    get: () => ({ ...s }),
    set(patch) { s = { ...s, ...patch }; for (const fn of [...ls]) { try { fn({ ...s }); } catch { /* ignore */ } } },
    subscribe(fn) { ls.add(fn); return () => ls.delete(fn); },
  };
}

export function createServerSource({
  config,
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  storage = lsDefault(),
  makeClient = createSubsonicClient,
  now = () => Date.now(),
  recheckGapMs = 30000,
  albumConcurrency = 4,
} = {}) {
  const listeners = new Set();
  let all = [];            // live tracks of the last sync / cache
  let view = [];           // what the library sees (offline: unavailable copies)
  let reachable = true;    // optimistic until a check says otherwise
  let checking = null, syncing = null, lastCheckAt = 0;
  const status = createStatus({ phase: 'off', text: '', songs: 0, albums: 0, lastSyncAt: 0 });

  const cfg = () => (config ? config.get() : {});
  const keyOf = (c) => serverKeyOf(c.url, c.user);
  const clientFor = (c) => makeClient({ url: c.url, user: c.user, password: c.password, fetch: fetchFn });

  // the live parts: a fresh token on every address, the transcode setting read at play time
  function ctxFor(c) {
    const client = clientFor(c);
    return {
      serverKey: keyOf(c),
      coverUrl: (id) => client.coverArtUrl(id, 600),
      makeFile: (t) => new RemoteFile({
        urlFor: () => clientFor(cfg()).streamUrl(t.remoteId, { transcode: !!cfg().transcode }),
        name: String(t.path || t.title).slice(String(t.path || t.title).lastIndexOf('/') + 1),
        size: cfg().transcode ? 0 : t.size,
        type: cfg().transcode ? 'audio/mpeg' : t.mime,
        lastModified: t.added,
        fetch: fetchFn,
        onUnreachable: () => { api.check({ throttle: true }).catch(() => {}); },
      }),
    };
  }

  const albumCount = (list) => new Set(list.map((t) => t.albumRemoteId || t.album)).size;
  function publish() {
    view = reachable ? all : all.map((t) => ({ ...t, unavailable: true, coverUrl: null }));
    for (const fn of [...listeners]) { try { fn(view); } catch { /* ignore */ } }
  }

  function persist(c) {
    try { storage && storage.setItem(SERVER_CACHE_KEY, JSON.stringify({ v: CACHE_VERSION, key: keyOf(c), savedAt: now(), tracks: all.map(toStored) })); } catch { /* full or blocked: the next sync tries again */ }
  }

  function setReachable(ok, text = '') {
    const changed = reachable !== ok;
    reachable = ok;
    if (ok) status.set({ phase: 'idle', text: '' });
    else status.set({ phase: 'offline', text: text || 'Cannot reach your music server. Its albums show as unavailable; the songs on this phone still play.' });
    if (changed) publish();
  }

  const api = {
    name: SOURCE_SERVER,
    status,
    isAvailable: () => isConfigured(cfg()),
    tracks: () => view,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    get reachable() { return reachable; },

    /** The songs from the last sync, kept on this phone, for the right server and account only. */
    async restore() {
      const c = cfg();
      if (!isConfigured(c)) { all = []; status.set({ phase: 'off', songs: 0, albums: 0 }); publish(); return []; }
      let doc = null;
      try { doc = JSON.parse(storage ? storage.getItem(SERVER_CACHE_KEY) || 'null' : 'null'); } catch { doc = null; }
      if (!doc || doc.v !== CACHE_VERSION || doc.key !== keyOf(c) || !Array.isArray(doc.tracks)) { all = []; publish(); status.set({ phase: 'idle', songs: 0, albums: 0 }); return []; }
      const ctx = ctxFor(c);
      all = doc.tracks.map((r) => fromStored(r, ctx)).filter(Boolean);
      status.set({ phase: 'idle', songs: all.length, albums: albumCount(all), lastSyncAt: Number(doc.savedAt) || 0 });
      publish();
      return view;
    },

    /** One ping. throttle: skip when the last check was under recheckGapMs ago (used after a failed play). */
    check({ throttle = false } = {}) {
      const c = cfg();
      if (!isConfigured(c)) return Promise.resolve(false);
      if (checking) return checking;
      if (throttle && now() - lastCheckAt < recheckGapMs) return Promise.resolve(reachable);
      lastCheckAt = now();
      status.set({ phase: 'checking' });
      checking = (async () => {
        try { await clientFor(c).ping(); setReachable(true); return true; }
        catch (e) {
          if (e instanceof SubsonicError && !e.offline) { reachable = true; status.set({ phase: 'error', text: plain(e) }); publish(); return false; }   // it answered, but refused: songs stay listed, the reason is shown
          setReachable(false); return false;
        } finally { checking = null; }
      })();
      return checking;
    },

    /** Test an account (the form's values, saved or not). Never changes the library. */
    async test(c = cfg()) {
      if (!c || !c.url) return { ok: false, text: 'Enter the server address first.' };
      if (!c.user || !c.password) return { ok: false, text: 'Enter the user name and password first.' };
      try { await clientFor(c).ping(); return { ok: true, text: 'Connected. The server answered and accepted the sign-in.' }; }
      catch (e) { return { ok: false, text: plain(e) }; }
    },

    /** Read the whole library again. Songs come from search3 pages (one request per 500 songs); a server that cannot list songs that way is read album by album. */
    sync({ onProgress } = {}) {
      if (syncing) return syncing;
      syncing = (async () => {
        const c = cfg();
        if (!isConfigured(c)) { status.set({ phase: 'off', text: '' }); return { ok: false, text: 'Add the server address, user name and password first.' }; }
        status.set({ phase: 'syncing', text: '' });
        try {
          const client = clientFor(c);
          await client.ping();
          const albums = await client.getAllAlbums({ max: MAX_SONGS, onPage: (n) => onProgress?.({ albums: n }) });
          let songs = await client.getAllSongs({ max: MAX_SONGS, onPage: (n) => onProgress?.({ songs: n }) });
          const ctx = ctxFor(c);
          let tracks;
          if (!songs.length && albums.length) {   // a server that does not answer an empty search3: one getAlbum per album, a few at a time
            const full = new Array(albums.length);
            let next = 0, done = 0;
            const lane = async () => {
              while (next < albums.length) {
                const i = next++;
                try { full[i] = await client.getAlbum(albums[i].id); }
                catch (e) { if (e instanceof SubsonicError && e.offline) throw e; full[i] = null; }   // one broken album does not stop the sync
                onProgress?.({ albumsRead: ++done });
              }
            };
            await Promise.all(Array.from({ length: Math.max(1, albumConcurrency) }, lane));
            tracks = mapAlbums(full.map((a, i) => (a ? { ...albums[i], ...a } : null)).filter(Boolean), ctx);
          } else tracks = mapLibrary(albums, songs, ctx);
          songs = null;
          all = tracks.slice(0, MAX_SONGS);
          reachable = true;
          persist(c);
          const at = now();
          status.set({ phase: 'idle', text: '', songs: all.length, albums: albumCount(all), lastSyncAt: at });
          publish();
          return { ok: true, songs: all.length, albums: albumCount(all), text: `Synced ${all.length} ${all.length === 1 ? 'song' : 'songs'} from ${albumCount(all)} ${albumCount(all) === 1 ? 'album' : 'albums'}.` };
        } catch (e) {
          if (e instanceof SubsonicError && e.offline) setReachable(false);
          else status.set({ phase: 'error', text: plain(e) });
          return { ok: false, text: plain(e) };
        } finally { syncing = null; }
      })();
      return syncing;
    },

    /** The account changed or was removed: drop the old server's songs and cache. */
    reset() {
      all = []; reachable = true;
      try { storage && storage.removeItem(SERVER_CACHE_KEY); } catch { /* ignore */ }
      status.set({ phase: isConfigured(cfg()) ? 'idle' : 'off', text: '', songs: 0, albums: 0, lastSyncAt: 0 });
      publish();
    },
  };
  return api;
}
