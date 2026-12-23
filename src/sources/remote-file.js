// ─────────────────────────────────────────────────────────────────────────────
// remote-file.js — a File-like object whose bytes come from a server stream (Subsonic `stream`), so a server song plugs into the same
// playback path as a local file or a DeviceFile (track.js loadFile -> file.arrayBuffer() -> decodeAudioData; the windowed source and tags.js
// read file.slice(a, b).arrayBuffer()). Only that surface exists:
//   name / size / type / lastModified, arrayBuffer(), slice(a, b).arrayBuffer()
//
// The address is asked for on EVERY read (urlFor()), so each request carries a fresh salt and token, and a change of the "transcode on weak
// networks" setting applies to the next play. A failed read rejects with a SubsonicError in plain words and never with the URL; a read that
// could not reach the server at all also calls onUnreachable() (the server source then checks the server once and marks its songs offline).
// ─────────────────────────────────────────────────────────────────────────────
import { SubsonicError, readEnvelope } from './subsonic.js';

const MAX_READ = 512 * 1024 * 1024;   // the same ceiling DeviceFile uses for a whole-file read

export class RemoteFile {
  /**
   * urlFor()        -> the stream address for this read
   * size            bytes when known (raw stream), else 0
   * fetch           injectable
   * onUnreachable   () => void, called when a read could not reach the server
   */
  constructor({ urlFor, name = 'track', size = 0, type = '', lastModified = 0, fetch: fetchFn = globalThis.fetch, onUnreachable = null } = {}) {
    this._urlFor = urlFor;
    this._fetch = fetchFn;
    this._onUnreachable = onUnreachable;
    this.name = String(name);
    this.size = Number(size) > 0 ? Math.trunc(Number(size)) : 0;
    this.type = String(type || '');
    this.lastModified = Number(lastModified) || 0;
    this.reads = 0;
  }

  async _get(range) {
    if (typeof this._urlFor !== 'function' || typeof this._fetch !== 'function') throw new SubsonicError('This song cannot be streamed from here.', { kind: 'network' });
    let href;
    try { href = this._urlFor(); } catch (e) { throw e instanceof SubsonicError ? e : new SubsonicError('The server address is not set up.', { kind: 'address' }); }
    this.reads++;
    let res;
    try {
      res = await this._fetch(href, { method: 'GET', cache: 'no-store', credentials: 'omit', ...(range ? { headers: { Range: `bytes=${range[0]}-${range[1] - 1}` } } : null) });
    } catch {
      try { this._onUnreachable?.(); } catch { /* ignore */ }
      throw new SubsonicError('Cannot reach your music server right now.', { kind: 'network' });
    }
    if (!res || !(res.ok || res.status === 206)) throw new SubsonicError(res && res.status === 404 ? 'The server no longer has this song. Sync the server again.' : 'The server would not send this song.', { kind: 'http', status: res ? res.status : null });
    const ct = String((res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '').toLowerCase();
    if (/json|xml/.test(ct)) {   // Subsonic answers a refused stream with an error envelope instead of audio
      let body = null;
      try { body = await res.json(); } catch { /* not JSON either */ }
      readEnvelope(body);   // throws the server's reason in words
      throw new SubsonicError('The server sent a message instead of the song.', { kind: 'format' });
    }
    return res;
  }

  /** The whole stream. */
  async arrayBuffer() {
    if (this.size > MAX_READ) throw new SubsonicError('This song is too large to load.', { kind: 'format' });
    const res = await this._get(null);
    return res.arrayBuffer();
  }

  /** A byte window, read with an HTTP Range request (a server that ignores Range still works: the window is cut out of the whole answer). */
  slice(start = 0, end = this.size) {
    const size = this.size;
    const a = Math.max(0, Math.min(size || Infinity, start | 0));
    const b = Math.max(a, Math.min(size || Infinity, end == null ? size : end));
    const self = this;
    return {
      size: Number.isFinite(b - a) ? b - a : 0,
      async arrayBuffer() {
        if (!(b > a) || !Number.isFinite(b)) return new ArrayBuffer(0);
        const res = await self._get([a, b]);
        const buf = await res.arrayBuffer();
        if (res.status === 206) return buf.byteLength > b - a ? buf.slice(0, b - a) : buf;
        return buf.slice(a, b);   // the server ignored Range and sent the whole file
      },
    };
  }
}
