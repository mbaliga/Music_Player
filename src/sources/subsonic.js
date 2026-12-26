// ─────────────────────────────────────────────────────────────────────────────
// subsonic.js — a small Subsonic REST client (API 1.16.1, JSON), for a self-hosted Subsonic / Navidrome server.
//
//   const c = createSubsonicClient({ url, user, password, fetch });
//   await c.ping()                                  -> true, or throws a SubsonicError with a plain-language message
//   await c.getAlbumList2({ offset, size })         -> [album]           (alphabetical by name, one page)
//   await c.getAllAlbums({ pageSize, max })         -> [album]           (every page)
//   await c.getAlbum(id)                            -> album with .song[]
//   await c.search3(query, { songCount, songOffset, ... }) -> { artist[], album[], song[] }
//   await c.getAllSongs({ pageSize, max })          -> [song] (search3 with an empty query, paged: Navidrome answers it with every song)
//   c.streamUrl(id, { transcode })                  -> URL string (fresh salt + token, never the password)
//   c.coverArtUrl(id, size)                         -> URL string (same)
//
// AUTH. Token auth only: every request carries u (user), t = md5(password + s), s = a random salt made for that request, v = 1.16.1, c = Runout,
// f = json. The password itself never appears in a URL. A token is still a credential for that one salt, so URLs built here are never logged or
// put in an error message (errors say what went wrong in words; they carry no URL and no cause object that might).
// ─────────────────────────────────────────────────────────────────────────────
import { md5 } from './md5.js';

export const API_VERSION = '1.16.1';
export const CLIENT_NAME = 'Runout';
const PAGE_MAX = 500;          // the largest page getAlbumList2 / search3 hand out
const DEFAULT_TIMEOUT = 15000;

/** An error whose message is fit to show the owner. kind: 'address' | 'network' | 'timeout' | 'auth' | 'server' | 'http' | 'format'. */
export class SubsonicError extends Error {
  constructor(message, { kind = 'server', code = null, status = null } = {}) {
    super(message);
    this.name = 'SubsonicError';
    this.kind = kind;
    this.code = code;
    this.status = status;
  }
  /** true when the server could not be reached at all (as opposed to answering with a refusal) */
  get offline() { return this.kind === 'network' || this.kind === 'timeout'; }
}

// Subsonic error codes (the API's own list) in plain words.
const CODE_TEXT = {
  0: 'The server reported a problem.',
  10: 'The server says a required detail is missing.',
  20: 'This server is too old for Runout. Update the server and try again.',
  30: 'This server is newer than Runout understands. Update Runout and try again.',
  40: 'Wrong user name or password.',
  41: 'This server does not accept token sign-in (it may sign people in through LDAP), so Runout cannot sign in to it yet.',
  42: 'This server does not accept this sign-in method.',
  43: 'This server does not accept this sign-in method.',
  44: 'This server does not accept this sign-in method.',
  50: 'This user is not allowed to do that on the server.',
  60: 'The server needs a licence before it will answer.',
  70: 'The server could not find that item.',
};

import { isLoopbackHost, isHomeNetworkHost } from '../net/home-network.js';
export { isLoopbackHost };

/**
 * Check and tidy a server address typed by the owner. Returns
 *   { ok: true, url, plainHttp? }                      a usable address, no trailing slash (plainHttp: http:// to a home-network server)
 *   { ok: false, error, plainHttp? }                   why not, in words (plainHttp: it was http:// to another machine)
 * Plain http is allowed only to this phone and to servers on the home network (src/net/home-network.js); public addresses need https. An address carrying a
 * user name or password ("https://me:pw@host") is refused too: the password belongs in its own field, where it never becomes part of a URL.
 */
export function checkServerUrl(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, error: 'Enter the server address, like https://music.example.com.' };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: 'That is not a web address. Use one like https://music.example.com.' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'The address must start with https://.' };
  if (u.username || u.password) return { ok: false, error: 'Put the user name and password in their own fields, not in the address.' };
  if (!u.hostname) return { ok: false, error: 'The address has no server name.' };
  if (u.protocol === 'http:' && !isHomeNetworkHost(u.hostname)) {
    return { ok: false, plainHttp: true, error: 'A server on the internet needs https, like https://music.example.com. Plain http works only for a server on your home Wi-Fi, like http://192.168.1.20:4533.' };
  }
  u.search = ''; u.hash = '';
  const url = u.toString().replace(/\/+$/, '').replace(/\/rest$/i, '');   // "…/rest" pasted from a browser: the client adds it
  return u.protocol === 'http:' ? { ok: true, url, plainHttp: true } : { ok: true, url };
}

/** A random salt (hex). Uses crypto.getRandomValues where there is one. */
export function randomSalt(bytes = 8) {
  const u8 = new Uint8Array(bytes);
  try { globalThis.crypto.getRandomValues(u8); } catch { for (let i = 0; i < bytes; i++) u8[i] = Math.floor(Math.random() * 256); }
  return Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The auth query parameters for one request: { u, t, s, v, c, f }. Never includes the password. */
export function authParams({ user, password, salt = randomSalt() }) {
  return { u: String(user || ''), t: md5(String(password == null ? '' : password) + salt), s: salt, v: API_VERSION, c: CLIENT_NAME, f: 'json' };
}

/** Read a Subsonic JSON body: the payload object, or throws a SubsonicError for an error envelope / something that is not Subsonic at all. */
export function readEnvelope(body) {
  const r = body && typeof body === 'object' ? body['subsonic-response'] : null;
  if (!r || typeof r !== 'object') throw new SubsonicError('That address answered, but not like a Subsonic or Navidrome server. Check the address.', { kind: 'format' });
  if (r.status === 'ok') return r;
  const code = Number(r.error && r.error.code);
  const text = CODE_TEXT[code] || 'The server refused the request.';
  throw new SubsonicError(text, { kind: code === 40 || (code >= 41 && code <= 44) ? 'auth' : 'server', code: Number.isFinite(code) ? code : null });
}

const httpText = (status) => (status === 401 || status === 403 ? 'The server refused the sign-in.'
  : status === 404 ? 'No music server answered at that address. Check the address (it is the one you open Navidrome at).'
    : status >= 500 ? 'The server had a problem answering. Try again later.'
      : `The server answered with an error (${status}).`);

const asList = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);

/**
 * A client for one server and account. Options:
 *   url, user, password          the account (url as checkServerUrl returned it)
 *   fetch                        injectable (tests stub it; no real network in tests)
 *   salt                         () -> salt (tests make it deterministic)
 *   timeoutMs                    per request (default 15 s)
 */
export function createSubsonicClient({ url, user, password, fetch: fetchFn = globalThis.fetch, salt = randomSalt, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const chk = checkServerUrl(url);
  const base = chk.ok ? chk.url : null;

  function build(method, params = {}) {
    if (!base) throw new SubsonicError(chk.error, { kind: 'address' });
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(authParams({ user, password, salt: salt() }))) q.set(k, v);
    for (const [k, v] of Object.entries(params)) if (v != null && (v !== '' || k === 'query')) q.set(k, String(v));   // search3 needs query= even when empty (list every song)
    return `${base}/rest/${method}?${q.toString()}`;
  }

  async function call(method, params) {
    const href = build(method, params);
    if (typeof fetchFn !== 'function') throw new SubsonicError('This device cannot reach the internet from Runout.', { kind: 'network' });
    let res;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = ctl && timeoutMs > 0 ? setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs) : null;
    try {
      res = await fetchFn(href, { method: 'GET', headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'omit', ...(ctl ? { signal: ctl.signal } : null) });
    } catch {
      // the underlying error is dropped on purpose: its text can carry the request URL (and the token in it)
      if (timedOut) throw new SubsonicError('The server took too long to answer.', { kind: 'timeout' });
      throw new SubsonicError('Cannot reach the server. Check the address and that this phone is online.', { kind: 'network' });
    } finally { if (timer) clearTimeout(timer); }
    if (!res || !res.ok) throw new SubsonicError(httpText(res ? res.status : 0), { kind: 'http', status: res ? res.status : null });
    let body;
    try { body = await res.json(); } catch { throw new SubsonicError('That address answered, but not like a Subsonic or Navidrome server. Check the address.', { kind: 'format' }); }
    return readEnvelope(body);
  }

  const api = {
    get baseUrl() { return base; },

    async ping() { await call('ping'); return true; },

    /** One page of albums, alphabetical by name (ID3 tags). */
    async getAlbumList2({ offset = 0, size = PAGE_MAX, type = 'alphabeticalByName' } = {}) {
      const r = await call('getAlbumList2', { type, size: Math.min(PAGE_MAX, Math.max(1, size | 0)), offset: Math.max(0, offset | 0) });
      return asList(r.albumList2 && r.albumList2.album);
    },

    /** Every album, page by page, until a short page (or `max`). */
    async getAllAlbums({ pageSize = PAGE_MAX, max = 50000, onPage } = {}) {
      pageSize = Math.min(PAGE_MAX, Math.max(1, pageSize | 0));
      const out = [];
      for (let offset = 0; out.length < max;) {
        const page = await api.getAlbumList2({ offset, size: pageSize });
        out.push(...page.slice(0, max - out.length));
        onPage?.(out.length);
        if (page.length < pageSize) break;
        offset += page.length;
      }
      return out;
    },

    async getAlbum(id) {
      const r = await call('getAlbum', { id });
      const a = r.album && typeof r.album === 'object' ? r.album : null;
      if (!a) throw new SubsonicError('The server sent an album with nothing in it.', { kind: 'format' });
      return { ...a, song: asList(a.song) };
    },

    async search3(query, { artistCount = 0, albumCount = 0, songCount = 20, songOffset = 0, albumOffset = 0, artistOffset = 0 } = {}) {
      const r = await call('search3', { query: query == null ? '' : String(query), artistCount, albumCount, songCount, songOffset, albumOffset, artistOffset });
      const s = r.searchResult3 || {};
      return { artist: asList(s.artist), album: asList(s.album), song: asList(s.song) };
    },

    /** Every song via search3 with an empty query, paged (Navidrome supports this; a server that does not simply returns none). */
    async getAllSongs({ pageSize = PAGE_MAX, max = 50000, onPage } = {}) {
      pageSize = Math.min(PAGE_MAX, Math.max(1, pageSize | 0));
      const out = [];
      for (let songOffset = 0; out.length < max;) {
        const { song } = await api.search3('', { songCount: pageSize, songOffset });
        out.push(...song.slice(0, max - out.length));
        onPage?.(out.length);
        if (song.length < pageSize) break;
        songOffset += song.length;
      }
      return out;
    },

    /** Stream address for a song. transcode: false -> format=raw (the file as it is); true -> MP3 at 192 kbps for weak networks. */
    streamUrl(id, { transcode = false } = {}) {
      return build('stream', transcode ? { id, format: 'mp3', maxBitRate: 192 } : { id, format: 'raw' });
    },

    coverArtUrl(id, size = 0) {
      if (id == null || id === '') return null;
      return build('getCoverArt', size > 0 ? { id, size: Math.round(size) } : { id });
    },
  };
  return api;
}

/** Remove the auth query (u, t, s, p) from a URL-ish string, for anything that might end up in a log. */
export function redactUrl(s) {
  return String(s == null ? '' : s).replace(/([?&])(u|t|s|p)=[^&#\s]*/gi, '$1$2=…');
}
