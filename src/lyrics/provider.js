// provider.js — find a song's lyrics. Order: this session's / saved cache, the song's own tags (synced first), a .lrc file next to the
// song (folder scans), then LRCLIB (lrclib.net: a free, open lyrics database, no account or key) when the "Find lyrics online" setting is
// on and the phone is online. Only the song's title, artist, album and length are sent, never a file or a path.
//
// Every adapter is injectable so the order and the cache are tested without a network or files.

import { fromText, fromSylt, parseLrc } from './lrc.js';

export const LRCLIB = 'https://lrclib.net/api';
const CACHE_KEY = 'runout.lyrics.v1';
const CACHE_MAX = 300;
const MISS_TTL_MS = 7 * 24 * 3600 * 1000;     // "nothing found online" is asked again after a week

/** a small persistent LRU: { [key]: { at, src, text } | { at, miss: true } } in localStorage, bounded */
export function createLyricsCache(storage = (typeof localStorage !== 'undefined' ? localStorage : null), max = CACHE_MAX) {
  let mem = null;
  const load = () => { if (mem) return mem; try { mem = JSON.parse(storage?.getItem(CACHE_KEY) || '{}') || {}; } catch { mem = {}; } return mem; };
  const save = () => {
    const keys = Object.keys(mem);
    if (keys.length > max) { keys.sort((a, b) => (mem[a].at || 0) - (mem[b].at || 0)); for (const k of keys.slice(0, keys.length - max)) delete mem[k]; }
    try { storage?.setItem(CACHE_KEY, JSON.stringify(mem)); } catch { /* full: the session copy still works */ }
  };
  return {
    get(key, now = Date.now()) {
      const e = load()[key];
      if (!e) return null;
      if (e.miss && now - e.at > MISS_TTL_MS) { delete mem[key]; return null; }
      return e;
    },
    put(key, entry, now = Date.now()) { load()[key] = { ...entry, at: now }; save(); },
    forget(key) { if (load()[key]) { delete mem[key]; save(); } },
    clear() { mem = {}; try { storage?.removeItem(CACHE_KEY); } catch { /* */ } },
  };
}

/** cache key: the song's identity, not its id (the same song in two folders shares lyrics) */
export function lyricsKey(t) {
  const n = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  return `${n(t.artist)}|${n(t.title)}|${Math.round(Number(t.durationSec || t.dur) || 0)}`;
}

/** what text an online hit gives: synced LRC wins over plain */
export function pickLrclib(hit) {
  if (!hit || hit.instrumental) return hit && hit.instrumental ? { text: '', instrumental: true } : null;
  if (hit.syncedLyrics) return { text: hit.syncedLyrics };
  if (hit.plainLyrics) return { text: hit.plainLyrics };
  return null;
}

/** LRCLIB lookup: exact /get first, then /search with the closest duration within 4 s. `fetchImpl` is injectable. */
export async function fetchLrclib(t, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (!fetchImpl || !t.title || !t.artist) return null;
  const dur = Math.round(Number(t.durationSec || t.dur) || 0);
  const q = new URLSearchParams({ track_name: t.title, artist_name: t.artist });
  if (t.album) q.set('album_name', t.album);
  if (dur > 0) q.set('duration', String(dur));
  let r = await fetchImpl(`${LRCLIB}/get?${q}`, { signal });
  if (r.ok) { const hit = pickLrclib(await r.json()); if (hit) return hit; }
  else if (r.status !== 404) throw new Error(`lyrics service answered ${r.status}`);
  const s = new URLSearchParams({ track_name: t.title, artist_name: t.artist });
  r = await fetchImpl(`${LRCLIB}/search?${s}`, { signal });
  if (!r.ok) return null;
  const list = await r.json();
  if (!Array.isArray(list) || !list.length) return null;
  const scored = list.filter((h) => h && (h.syncedLyrics || h.plainLyrics || h.instrumental))
    .map((h) => ({ h, d: dur > 0 && h.duration ? Math.abs(h.duration - dur) : 0 }))
    .filter((x) => x.d <= 4)
    .sort((a, b) => (a.d - b.d) || ((b.h.syncedLyrics ? 1 : 0) - (a.h.syncedLyrics ? 1 : 0)));
  return scored.length ? pickLrclib(scored[0].h) : null;
}

/**
 * Find lyrics for a track ({ title, artist, album, durationSec, file }).
 * deps: { cache, readTagLyrics(file) -> { lyrics, syncedLyrics, lrc }, sidecar(track) -> File|null, readText(file) -> string,
 *         online() -> bool, allowOnline() -> bool, fetchOnline(track) -> { text, instrumental } | null }
 * Returns { lyr, source: 'tag'|'file'|'online'|'cache'|'none', instrumental?, error? }.
 */
export async function findLyrics(track, deps) {
  const dur = Number(track.durationSec || track.dur) || 0;
  const key = lyricsKey(track);
  const { cache } = deps;
  // 1. the song's own tags
  try {
    const tag = track.file && deps.readTagLyrics ? await deps.readTagLyrics(track.file) : null;
    if (tag) {
      const lyr = (tag.syncedLyrics && fromSylt(tag.syncedLyrics, dur)) || (tag.lrc && parseLrc(tag.lrc, dur)) || (tag.lyrics && fromText(tag.lyrics, dur));
      if (lyr) return { lyr, source: 'tag' };
    }
  } catch { /* unreadable tags: try the next source */ }
  // 2. a .lrc beside the song
  try {
    const f = deps.sidecar ? deps.sidecar(track) : null;
    if (f && deps.readText) { const lyr = fromText(await deps.readText(f), dur); if (lyr) return { lyr, source: 'file' }; }
  } catch { /* */ }
  // 3. an earlier online answer
  const c = cache && cache.get(key);
  if (c && !c.miss) { const lyr = fromText(c.text, dur); if (lyr) return { lyr, source: 'cache' }; if (c.instrumental) return { lyr: null, source: 'cache', instrumental: true }; }
  if (c && c.miss) return { lyr: null, source: 'none' };
  // 4. online
  if (!deps.allowOnline || !deps.allowOnline()) return { lyr: null, source: 'none', offlineSetting: true };
  if (deps.online && !deps.online()) return { lyr: null, source: 'none', offline: true };
  try {
    const hit = await deps.fetchOnline(track);
    if (!hit) { cache && cache.put(key, { miss: true }); return { lyr: null, source: 'none' }; }
    cache && cache.put(key, { src: 'lrclib', text: hit.text || '', instrumental: !!hit.instrumental });
    if (hit.instrumental) return { lyr: null, source: 'online', instrumental: true };
    return { lyr: fromText(hit.text, dur), source: 'online' };
  } catch (e) {
    return { lyr: null, source: 'none', error: String((e && e.message) || e) };   // a network error is not cached: tried again next time
  }
}
