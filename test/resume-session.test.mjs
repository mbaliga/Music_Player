// resume-session.test.mjs — R6-07: the last thing that played comes back after a relaunch, whatever it was (a queue, a tape, a station).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSession, loadSession, saveSession, resolveQueue, resolveTape, pickRecord, createSessionSaver, stationSnap, SESSION_KEY } from '../src/resume-session.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const lib = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, title: id.toUpperCase(), durationSec: 100 + i, file: { name: `${id}.mp3` } }));

test('sanitize: every kind round-trips; junk and half records are refused', () => {
  assert.deepEqual(sanitizeSession({ kind: 'album', at: 5 }), { v: 1, kind: 'album', at: 5 });
  const q = sanitizeSession({ kind: 'queue', ids: ['a', 'b', 3], index: 1, t: 12.345, name: 'Songs', rightNow: 1, at: 9 });
  assert.deepEqual(q, { v: 1, kind: 'queue', ids: ['a', 'b', '3'], index: 1, t: 12.3, name: 'Songs', rightNow: true, at: 9 });
  assert.equal(sanitizeSession({ kind: 'queue', ids: ['a'], index: 4 }), null, 'an index past the list');
  assert.equal(sanitizeSession({ kind: 'queue', ids: [], index: 0 }), null);
  assert.deepEqual(sanitizeSession({ kind: 'tape', tapeId: 'm1', index: 3, t: -4 }), { v: 1, kind: 'tape', tapeId: 'm1', index: 3, t: 0, at: 0 });
  assert.equal(sanitizeSession({ kind: 'tape' }), null);
  const r = sanitizeSession({ kind: 'radio', station: { type: 'canned', id: 'night', name: 'Night Desk', play: () => 1, streamUrls: ['https://a', 4, 'https://b'] } });
  assert.deepEqual(r.station, { type: 'canned', id: 'night', name: 'Night Desk', streamUrls: ['https://a', 'https://b'] });
  assert.equal(sanitizeSession({ kind: 'radio', station: { type: 'canned' } }), null);
  for (const junk of [null, 7, 'x', [], { kind: 'video' }]) assert.equal(sanitizeSession(junk), null);
  assert.equal(stationSnap(null), null);
});

test('storage: save, load, clear; a broken value reads as nothing', () => {
  const s = mem();
  assert.equal(loadSession(s), null);
  saveSession(s, { v: 1, kind: 'tape', tapeId: 'm', index: 0, t: 1, at: 2 });
  assert.equal(loadSession(s).tapeId, 'm');
  s.setItem(SESSION_KEY, '{not json');
  assert.equal(loadSession(s), null);
  saveSession(s, null); assert.equal(s.getItem(SESSION_KEY), null);
  assert.equal(saveSession(null, {}), false);
});

test('a queue comes back at its song and second, with the songs that are still here, in order', () => {
  const rec = { kind: 'queue', ids: ['c', 'gone', 'a', 'e'], index: 2, t: 42, name: 'Songs' };
  const r = resolveQueue(rec, lib);
  assert.deepEqual(r.tracks.map((t) => t.id), ['c', 'a', 'e']);
  assert.equal(r.index, 1); assert.equal(r.t, 42);
  assert.equal(resolveQueue({ ...rec, index: 1 }, lib), null, 'the saved song is gone: nothing comes back');
  assert.equal(resolveQueue(rec, lib, (t) => t.id !== 'a'), null, 'the saved song cannot play: nothing comes back');
  assert.equal(resolveQueue({ ...rec, t: 99.5 }, lib).t, 0, 'inside the last 3 s: the song starts again');
  assert.deepEqual(resolveQueue({ kind: 'queue', ids: ['a', 'a', 'b'], index: 2 }, lib).tracks.map((t) => t.id), ['a', 'b'], 'a song listed twice comes back once');
  assert.equal(resolveQueue({ kind: 'tape', tapeId: 'x' }, lib), null);
});

test('a tape comes back on its song; a song past the tape\'s end falls back to its last song at 0', () => {
  const tapes = [{ id: 'm1', tracks: [{}, {}, {}] }, { id: 'm2', tracks: [] }];
  assert.deepEqual(resolveTape({ kind: 'tape', tapeId: 'm1', index: 2, t: 30 }, tapes), { tape: tapes[0], index: 2, t: 30 });
  assert.deepEqual(resolveTape({ kind: 'tape', tapeId: 'm1', index: 7, t: 30 }, tapes), { tape: tapes[0], index: 2, t: 0 });
  assert.equal(resolveTape({ kind: 'tape', tapeId: 'm2', index: 0 }, tapes), null, 'an empty tape');
  assert.equal(resolveTape({ kind: 'tape', tapeId: 'gone', index: 0 }, tapes), null);
});

test('pickRecord: the newer of the two records wins; an album marker defers to the album record', () => {
  const album = { albumId: 'x', at: 100 };
  assert.deepEqual(pickRecord({ kind: 'album', at: 200 }, album), { kind: 'album' });
  assert.equal(pickRecord({ kind: 'album', at: 200 }, null), null);
  assert.equal(pickRecord({ kind: 'tape', tapeId: 'm', index: 0, at: 200 }, album).kind, 'tape');
  assert.deepEqual(pickRecord({ kind: 'tape', tapeId: 'm', index: 0, at: 50 }, album), { kind: 'album' });
  assert.equal(pickRecord({ kind: 'radio', station: { type: 'ai', id: 'you' }, at: 1 }, null).kind, 'radio');
});

test('the saver writes on change, at most every few seconds, and at once on flush', () => {
  let now = 0, snap = { kind: 'queue', ids: ['a', 'b'], index: 0, t: 1 };
  const out = [];
  const sv = createSessionSaver({ snapshot: () => snap, write: (r) => out.push(r), now: () => now, minGapMs: 4000 });
  assert.equal(sv.tick(), true); assert.equal(out[0].at, 0);
  now = 1000; snap = { ...snap, t: 3 }; assert.equal(sv.tick(), false, 'too soon');
  now = 5000; assert.equal(sv.tick(), true); assert.equal(out[1].t, 3);
  assert.equal(sv.flush(), false, 'nothing changed');
  snap = { kind: 'tape', tapeId: 'm', index: 1, t: 0 }; now = 5100; assert.equal(sv.flush(), true); assert.equal(out[2].kind, 'tape');
  snap = null; assert.equal(sv.flush(), false, 'null leaves the stored record alone');
});
