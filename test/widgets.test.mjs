// src/widgets.js: what the home screen widgets are told, how often, and what a press may ask for (docs/WIDGETS.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWidgetSummary, createWidgetBridge, parseOpen, inkOf, OPENS, MAX_NEXT } from '../src/widgets.js';

const tape = (id, name, n = 3, extra = {}) => ({ id, name, tracks: Array.from({ length: n }, (_, i) => ({ title: `s${i}` })), ...extra });
const tick = () => new Promise((r) => setImmediate(r));

test('nothing yet: an honest, empty summary', () => {
  assert.deepEqual(buildWidgetSummary({}), { v: 1, tapes: [], tapesInAll: 0, next: [], nextInAll: 0, stations: [], stationsInAll: 0 });
  assert.deepEqual(buildWidgetSummary(), buildWidgetSummary({}));
});

test('the tape in the deck; with none in it, the last one played, with no song number', () => {
  const a = tape('a', 'Night bus', 4), b = tape('b', 'Rain', 2, { cfg: { slots: { ink: '#1f4fd8' } } });
  const on = buildWidgetSummary({ tapes: [a, b], play: { mix: a, idx: 1 }, wound: 0.26, recent: ['b'] });
  assert.deepEqual(on.tape, { id: 'a', name: 'Night bus', song: 2, songs: 4, wound: 0.25, ink: 0 });
  assert.deepEqual(on.tapes.map((t) => t.id), ['b', 'a'], 'last used first');
  assert.deepEqual(buildWidgetSummary({ tapes: [a, b], lastTape: 'b' }).tape, { id: 'b', name: 'Rain', song: 0, songs: 2, wound: 0, ink: 0x1f4fd8 });
  assert.equal(buildWidgetSummary({ tapes: [a], lastTape: 'gone' }).tape, undefined, 'a deleted tape is not shown');
});

test('up next is what follows this song; songs that cannot play are left out; long lists are cut and counted', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, artist: 'x', bad: i === 3 }));
  const s = buildWidgetSummary({ queue: { items, index: 1 } });
  assert.equal(s.next[0].title, 't2'); assert.equal(s.next[1].title, 't4');
  assert.equal(s.next.length, MAX_NEXT); assert.equal(s.nextInAll, 17);
});

test('stations: favourites first, no repeats, nameless ones left out', () => {
  const e = (k, name) => ({ k, snap: { name, tags: ['jazz', 'late', 'more'] } });
  const s = buildWidgetSummary({ stations: { favs: [e('rb|1', 'One')], recents: [e('rb|1', 'One'), e('rb|2', 'Two'), e('rb|3', '')] } });
  assert.deepEqual(s.stations, [{ key: 'rb|1', name: 'One', about: 'jazz, late', fav: true }, { key: 'rb|2', name: 'Two', about: 'jazz, late', fav: false }]);
});

test('the pen colour; a press may only ask for what is on the list', () => {
  assert.equal(inkOf({ slots: { ink: 'red' } }), 0); assert.equal(inkOf(null), 0);
  assert.deepEqual(parseOpen('station:rb|a:b'), ['station', 'rb|a:b']); assert.deepEqual(parseOpen('search'), ['search', '']);
  assert.equal(parseOpen('delete:all'), null); assert.equal(parseOpen(7), null); assert.ok(OPENS.includes('resume'));
});

test('the bridge: one publish for many changes, none when nothing differs, tapes and stations left alone while only the song moves', async () => {
  const sent = [], timers = [], ran = [];
  let at = 0, listen;
  const plugin = { publish: async (o) => { sent.push(o); return {}; }, addListener: (n, f) => { assert.equal(n, 'open'); listen = f; return Promise.resolve(); }, takeOpen: async () => ({ what: 'tapes' }) };
  const b = createWidgetBridge({ plugin, getFacts: () => ({ now: { source: 'album', title: 'Song', at, on: true }, tapes: [tape('a', 'A')] }), run: (v, a) => ran.push([v, a]), env: { setTimeout: (f) => timers.push(f), doc: null } });
  b.changed(); b.changed();
  assert.equal(timers.length, 1); await timers.pop()(); await tick();
  assert.equal(sent.length, 1); assert.equal(sent[0].playingOnly, false);
  at = 0.05; b.changed(); await timers.pop()();
  assert.equal(sent.length, 1, 'a second later is the same picture');
  at = 0.5; b.changed(); await timers.pop()();
  assert.equal(sent.length, 2); assert.equal(sent[1].playingOnly, true);
  listen({ what: 'station:rb|1' }); listen({ what: 'nonsense' }); await tick();
  assert.deepEqual(ran, [['tapes', ''], ['station', 'rb|1']]);
});

test('no plugin (the web): nothing is read or sent', () => {
  const b = createWidgetBridge({ plugin: null, getFacts: () => { throw new Error('read'); } });
  assert.doesNotThrow(() => b.changed());
});
