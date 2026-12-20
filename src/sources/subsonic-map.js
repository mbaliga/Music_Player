// ─────────────────────────────────────────────────────────────────────────────
// subsonic-map.js — Subsonic albums and songs -> Runout library tracks (pure; no DOM, no network).
//
// A server song becomes the same track shape library.js builds for a folder scan and records.js builds for the phone's own library
//   { id, file, title, artist, albumArtist, album, path, genre, trackNo, discNo, durationSec, size, year, added, coverUrl, hue, color }
// plus  source: 'server', remoteId, albumRemoteId, coverArt, mime, suffix, serverKey.
//
// `path` is the server's own path for the file ("Artist/Album CD1/01 Intro.flac") when it gives one, so albums.js applies the same CD1 / Disc N
// rule as for local files; the album tag ("Album (Disc 2)") does too. With no path, one is made from artist / album / title.
// Ids are `sv-<serverKey>-<song id>`: stable across syncs (mixtape links survive), and two servers (or two accounts) never collide.
// ─────────────────────────────────────────────────────────────────────────────
import { hashHue, hueToHex } from '../library.js';
import { md5 } from './md5.js';

export const SOURCE_SERVER = 'server';
const UNKNOWN_ARTIST = 'Unknown Artist';

const str = (v, max = 300) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const pos = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const intIn = (v, lo, hi) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) && n >= lo && n < hi ? n : 0; };
const safeSeg = (s) => String(s || '').replace(/[\\/]+/g, '-').trim();

/** A short key for one server + account (hex). Not a secret: it only keeps ids from two servers apart. */
export const serverKeyOf = (url, user) => md5(String(url || '').toLowerCase() + '\n' + String(user || '')).slice(0, 8);

export const serverTrackId = (serverKey, songId) => `sv-${serverKey}-${String(songId)}`;

/**
 * One server song -> a library track.
 *   ctx = { serverKey, album?: the album it belongs to (getAlbumList2 / getAlbum item), coverUrl?(coverArtId) -> url, makeFile?(track) -> File-like }
 * Never throws on odd rows: missing fields fall back as for local files. Returns null for a row without an id.
 */
export function mapSong(song, ctx = {}) {
  if (!song || typeof song !== 'object' || song.id == null || song.id === '' || song.isDir === true || song.isVideo === true) return null;
  const album = ctx.album || null;
  const albumName = str(song.album) || str(album && album.name) || '';
  const albumArtist = str(album && album.artist, 200) || str(song.displayAlbumArtist, 200) || '';
  const artist = str(song.artist, 200) || albumArtist || UNKNOWN_ARTIST;
  const suffix = str(song.suffix, 10).toLowerCase().replace(/[^a-z0-9]/g, '');
  const given = str(song.path, 1000).replace(/\\/g, '/').replace(/^\/+/, '');
  const title = str(song.title) || given.slice(given.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') || `Track ${song.id}`;
  const path = given || `${safeSeg(albumArtist || artist)}/${safeSeg(albumName || 'Singles')}/${safeSeg(title)}${suffix ? '.' + suffix : ''}`;
  let genre = str(song.genre, 80);
  if (/^\(?\d+\)?$/.test(genre)) genre = '';
  const year = intIn(song.year, 1000, 3000) || intIn(album && album.year, 1000, 3000);
  const created = Date.parse(song.created || (album && album.created) || '');
  const hue = hashHue(artist + (albumName || path));
  const coverArt = song.coverArt != null && song.coverArt !== '' ? String(song.coverArt) : album && album.coverArt != null && album.coverArt !== '' ? String(album.coverArt) : '';
  const t = {
    id: serverTrackId(ctx.serverKey || 'x', song.id), source: SOURCE_SERVER, serverKey: ctx.serverKey || '',
    remoteId: String(song.id), albumRemoteId: song.albumId != null ? String(song.albumId) : album && album.id != null ? String(album.id) : '',
    title, artist, albumArtist, album: albumName, path, genre,
    size: pos(song.size), year, added: Number.isFinite(created) && created > 0 ? created : 0,
    mime: str(song.contentType, 80), suffix, coverArt,
    coverUrl: null, hue, color: hueToHex(hue), file: null,
  };
  const trackNo = intIn(song.track, 1, 100000), discNo = intIn(song.discNumber, 1, 1000), dur = pos(song.duration);
  if (trackNo) t.trackNo = trackNo;
  if (discNo) t.discNo = discNo;
  if (dur) t.durationSec = dur;
  return live(t, ctx);
}

/** Attach the live parts (cover address, File-like) to a plain track. */
function live(t, ctx) {
  if (t.coverArt && typeof ctx.coverUrl === 'function') { try { t.coverUrl = ctx.coverUrl(t.coverArt) || null; } catch { t.coverUrl = null; } }
  if (typeof ctx.makeFile === 'function') t.file = ctx.makeFile(t);
  return t;
}

/**
 * The whole server library -> tracks. `albums` from getAlbumList2 pages (they carry the album artist and cover), `songs` from search3 pages or
 * from getAlbum(...).song. Songs are joined to their album by albumId; a duplicate song id keeps its first row.
 */
export function mapLibrary(albums, songs, ctx = {}) {
  const byId = new Map();
  for (const a of Array.isArray(albums) ? albums : []) if (a && a.id != null) byId.set(String(a.id), a);
  const out = [], seen = new Set();
  for (const s of Array.isArray(songs) ? songs : []) {
    const album = s && s.albumId != null ? byId.get(String(s.albumId)) : null;
    const t = mapSong(s, { ...ctx, album: album || ctx.album || null });
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id); out.push(t);
  }
  return out;
}

/** getAlbum results ([{ ...album, song: [] }]) -> tracks (the fallback when search3 cannot list every song). */
export function mapAlbums(fullAlbums, ctx = {}) {
  const out = [], seen = new Set();
  for (const a of Array.isArray(fullAlbums) ? fullAlbums : []) {
    for (const s of Array.isArray(a && a.song) ? a.song : []) {
      const t = mapSong(s, { ...ctx, album: a });
      if (!t || seen.has(t.id)) continue;
      seen.add(t.id); out.push(t);
    }
  }
  return out;
}

/** A track -> the plain JSON kept in the on-phone cache (no File, no cover address: those carry a fresh token each time). */
export function toStored(t) {
  const { file, coverUrl, unavailable, ...rest } = t; // eslint-disable-line no-unused-vars
  return rest;
}

/** Cached JSON -> a live track, or null for an unusable row. */
export function fromStored(rec, ctx = {}) {
  if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id.startsWith('sv-') || typeof rec.title !== 'string' || rec.remoteId == null) return null;
  return live({ ...rec, source: SOURCE_SERVER, coverUrl: null, file: null }, ctx);
}
