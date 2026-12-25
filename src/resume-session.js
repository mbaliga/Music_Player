// resume-session.js — R6-07: "where was I" for everything that plays, not only an album. Pure (storage and timers are injected).
//
// resume.js keeps the album record (album id, track id, position, view). This file keeps ONE more record, of whatever played LAST:
//   { v, kind: 'album' }                                         the album record is the one to restore (resume.js)
//   { v, kind: 'queue', ids, index, t, name, rightNow, albumId?, at }   a record-player queue that is not one album as it is: Songs' Play all, Right now,
//                                                                 a search pick, or an album the listener changed with Play next / Add to queue
//   { v, kind: 'tape',  tapeId, index, t, at }                   a mixtape: which song (flat index over side A then B) and where in it
//   { v, kind: 'radio', station, at }                            a station (its own small, persisted subset)
// Everything goes back PAUSED: a queue on the platter at its song and second, a tape in the deck braked at its place, a station tuned in but
// off air. When what a record names is gone, nothing happens and the app starts as before.
export const SESSION_KEY = 'runout.resume.session.v1';
const KINDS = ['album', 'queue', 'tape', 'radio'];
const MAX_IDS = 2000;
const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
const str = (x, n = 200) => (typeof x === 'string' ? x.slice(0, n) : '');
const at10 = (t) => Math.round(num(t) * 10) / 10;

/** A station's persisted subset: identity, name and how to reach it (strings capped, no functions, nothing large). */
export function stationSnap(s) {
  if (!s || typeof s !== 'object' || typeof s.type !== 'string' || !s.type || s.id == null || s.id === '') return null;
  const o = { type: str(s.type, 40), id: str(String(s.id), 300), name: str(s.name, 200) };
  for (const k of ['streamUrl', 'country', 'tags', 'favicon', 'homepage', 'codec', 'pack', 'host']) if (typeof s[k] === 'string' && s[k]) o[k] = str(s[k], 500);
  if (Array.isArray(s.streamUrls)) o.streamUrls = s.streamUrls.filter((u) => typeof u === 'string').slice(0, 4).map((u) => str(u, 500));
  if (Number.isFinite(s.bitrate)) o.bitrate = s.bitrate;
  return o;
}

/** Any parsed JSON -> a clean record, or null. Never throws. */
export function sanitizeSession(raw) {
  try {
    if (!raw || typeof raw !== 'object' || !KINDS.includes(raw.kind)) return null;
    const at = num(raw.at);
    if (raw.kind === 'album') return { v: 1, kind: 'album', at };
    if (raw.kind === 'queue') {
      const ids = Array.isArray(raw.ids) ? raw.ids.slice(0, MAX_IDS).map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x).slice(0, 200) : '')) : [];
      const index = Math.trunc(num(raw.index));
      if (!ids.length || index >= ids.length || !ids[index]) return null;
      const out = { v: 1, kind: 'queue', ids, index, t: at10(raw.t), name: str(raw.name, 80) || 'Your queue', rightNow: !!raw.rightNow, at };
      if (str(raw.albumId)) out.albumId = str(raw.albumId);   // an album the listener changed in Up next keeps wearing its label
      return out;
    }
    if (raw.kind === 'tape') {
      const tapeId = str(raw.tapeId);
      if (!tapeId) return null;
      return { v: 1, kind: 'tape', tapeId, index: Math.trunc(num(raw.index)), t: at10(raw.t), at };
    }
    const station = stationSnap(raw.station);
    return station ? { v: 1, kind: 'radio', station, at } : null;
  } catch { return null; }
}
export function loadSession(storage) {
  try { return sanitizeSession(JSON.parse(storage.getItem(SESSION_KEY))); } catch { return null; }
}
export function saveSession(storage, rec) {
  try { if (!storage) return false; if (!rec) storage.removeItem(SESSION_KEY); else storage.setItem(SESSION_KEY, JSON.stringify(rec)); return true; } catch { return false; }
}

/**
 * A queue record against the library now: tracks = [{ id, durationSec, ... }] (library.tracks), usable(track) says whether it can play.
 * -> { tracks, index, t } (the queue's songs that still exist, in order, the saved song's place among them, the position) or null when the saved
 * song itself is gone or cannot play. A position inside the last 3 s of the song (or past it) restarts it at 0.
 */
export function resolveQueue(rec, tracks, usable = (t) => !!(t && t.file)) {
  const r = sanitizeSession(rec);
  if (!r || r.kind !== 'queue' || !Array.isArray(tracks)) return null;
  const by = new Map(tracks.filter(Boolean).map((t) => [String(t.id), t]));
  const want = by.get(r.ids[r.index]);
  if (!want || !usable(want)) return null;
  const seen = new Set(), list = [];
  for (const id of r.ids) { const t = by.get(id); if (t && !seen.has(id)) { seen.add(id); list.push(t); } }
  const index = list.indexOf(want);
  const dur = Number(want.durationSec);
  const t = Number.isFinite(dur) && dur > 0 && r.t > dur - 3 ? 0 : r.t;
  return { tracks: list, index, t };
}

/** A tape record against the saved tapes: -> { tape, index, t } or null (the tape is gone, or the song index is past its end). */
export function resolveTape(rec, tapes) {
  const r = sanitizeSession(rec);
  if (!r || r.kind !== 'tape' || !Array.isArray(tapes)) return null;
  const tape = tapes.find((m) => m && m.id === r.tapeId);
  if (!tape) return null;
  const n = Array.isArray(tape.tracks) ? tape.tracks.length : 0;
  if (!n) return null;
  return { tape, index: Math.min(r.index, n - 1), t: r.index < n ? r.t : 0 };
}

/** Which of the two records is the last thing that played: the session record unless it says 'album' or is older than the album record. */
export function pickRecord(session, album) {
  const s = sanitizeSession(session);
  if (!s || s.kind === 'album') return album ? { kind: 'album' } : null;
  if (album && num(album.at) > s.at) return { kind: 'album' };
  return s;
}

/** Throttled writer, like resume.js createSaver, keyed on what the record says (not when). snapshot() -> record | null (null: leave it alone). */
export function createSessionSaver({ snapshot, write, now = () => Date.now(), minGapMs = 4000 } = {}) {
  let lastAt = -Infinity, lastKey = '';
  const doWrite = (force) => {
    let s = null;
    try { s = sanitizeSession({ ...snapshot(), at: 0 }); } catch { s = null; }
    if (!s) return false;
    const key = JSON.stringify({ ...s, at: 0, t: Math.round(s.t || 0) });
    if (key === lastKey) return false;
    const t = now();
    if (!force && t - lastAt < minGapMs) return false;
    lastAt = t; lastKey = key;
    try { write({ ...s, at: t }); } catch { /* */ }
    return true;
  };
  return { tick: () => doWrite(false), flush: () => doWrite(true) };
}
