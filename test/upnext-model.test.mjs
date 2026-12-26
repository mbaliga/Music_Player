// R5-04: Up next — the record player's queue as the listener sees and edits it (src/shell/upnext-model.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upcoming, playNext, addToQueue, removeUpcoming, moveUpcoming, upNextSummary } from '../src/shell/upnext-model.js';
import { stepSlot } from '../src/playorder.js';

const it = (id, dur = 60) => ({ id, title: id, dur });
const ids = (q) => upcoming(q).map((j) => q.items[j].id);
const album = () => ({ items: ['a', 'b', 'c', 'd'].map((x) => it(x)), index: 1, order: null });
// what plays, in order, from the playing slot on (no repeat): the walk the player itself takes (src/playorder.js)
const walk = (q) => { const out = [q.items[q.index].id]; let j = q.index; for (;;) { j = stepSlot({ n: q.items.length, order: q.order, from: j, dir: 1 }); if (j < 0) break; out.push(q.items[j].id); } return out; };

test('upcoming: the slots after the playing one, in slot order without shuffle and in the shuffle order with it', () => {
  assert.deepEqual(ids(album()), ['c', 'd']);
  const sh = { ...album(), order: [3, 1, 0, 2] };
  assert.deepEqual(ids(sh), ['a', 'c']);
  assert.deepEqual(upcoming(null), []);
  assert.deepEqual(upcoming({ items: [], index: 0 }), []);
  assert.deepEqual(upcoming({ items: [it('x')], index: 0 }), []);
  assert.deepEqual(ids({ ...album(), order: [0, 1] }), ['c', 'd'], 'a stale order falls back to slot order');
});

test('playNext: the songs play straight after the playing one, ahead of anything queued before; the playing song keeps playing', () => {
  const q0 = album();
  const q1 = playNext(q0, [it('x')]);
  assert.equal(q1.items[q1.index].id, 'b');
  assert.deepEqual(ids(q1), ['x', 'c', 'd']);
  const q2 = playNext(q1, [it('y'), it('z')]);
  assert.deepEqual(ids(q2), ['y', 'z', 'x', 'c', 'd']);
  assert.deepEqual(walk(q2), ['b', 'y', 'z', 'x', 'c', 'd'], 'the player walks the same order Up next shows');
  assert.deepEqual(ids(q0), ['c', 'd'], 'the input queue is not changed');
});

test('addToQueue: the songs play after everything else', () => {
  const q = addToQueue(playNext(album(), [it('x')]), [it('e')]);
  assert.deepEqual(ids(q), ['x', 'c', 'd', 'e']);
  assert.deepEqual(walk(q), ['b', 'x', 'c', 'd', 'e']);
});

test('with shuffle: new songs go into the visiting order (next, or at its end), the slots of the others never move, the playing one stays', () => {
  const q0 = { ...album(), order: [3, 1, 0, 2] };   // d, b (playing), a, c
  const q1 = playNext(q0, [it('x')]);
  assert.equal(q1.items[q1.index].id, 'b');
  assert.deepEqual(ids(q1), ['x', 'a', 'c']);
  assert.deepEqual(q1.items.slice(0, 2).map((x) => x.id), ['a', 'b'], 'slots before the insert stay');
  assert.deepEqual(walk(q1), ['b', 'x', 'a', 'c']);
  const q2 = addToQueue(q1, [it('e')]);
  assert.deepEqual(ids(q2), ['x', 'a', 'c', 'e']);
  assert.equal(new Set(q2.order).size, q2.items.length);
  assert.deepEqual(walk(q2), ['b', 'x', 'a', 'c', 'e']);
});

test('removeUpcoming: the song leaves, the playing one never does and keeps its place', () => {
  const q = removeUpcoming(album(), 0);
  assert.deepEqual(q.items.map((x) => x.id), ['a', 'b', 'd']);
  assert.equal(q.items[q.index].id, 'b');
  assert.deepEqual(ids(removeUpcoming(album(), 9)), ['c', 'd'], 'a position past the end changes nothing');
  const sh = removeUpcoming({ ...album(), order: [3, 1, 0, 2] }, 0);   // removes a (slot 0, before the playing slot)
  assert.equal(sh.items[sh.index].id, 'b');
  assert.deepEqual(ids(sh), ['c']);
  assert.deepEqual(walk(sh), ['b', 'c']);
});

test('moveUpcoming: without shuffle the slots after the playing one are reordered; with shuffle only the order is', () => {
  const q = moveUpcoming(addToQueue(album(), [it('e')]), 2, 0);
  assert.deepEqual(ids(q), ['e', 'c', 'd']);
  assert.deepEqual(q.items.map((x) => x.id), ['a', 'b', 'e', 'c', 'd']);
  assert.deepEqual(walk(q), ['b', 'e', 'c', 'd']);
  assert.deepEqual(ids(moveUpcoming(album(), 0, 1)), ['d', 'c']);
  assert.deepEqual(ids(moveUpcoming(album(), 0, 5)), ['c', 'd'], 'out of range: unchanged');
  const sh = { items: ['a', 'b', 'c', 'd', 'e'].map((x) => it(x)), index: 0, order: [0, 4, 2, 1, 3] };
  const m = moveUpcoming(sh, 3, 0);
  assert.deepEqual(ids(m), ['d', 'e', 'c', 'b']);
  assert.deepEqual(m.items.map((x) => x.id), ['a', 'b', 'c', 'd', 'e'], 'the record (slots) stays put under shuffle');
  assert.deepEqual(walk(m), ['a', 'd', 'e', 'c', 'b']);
});

test('an empty queue: Play next and Add to queue start one', () => {
  assert.deepEqual(playNext(null, [it('x')]).items.map((x) => x.id), ['x']);
  assert.equal(addToQueue({ items: [], index: 0 }, [it('y')]).index, 0);
});

test('upNextSummary: count and time, or that nothing follows', () => {
  assert.equal(upNextSummary(album()), '2 songs · 2 min');
  assert.equal(upNextSummary({ items: [it('a'), it('b', null)], index: 0 }), '1 song');
  assert.equal(upNextSummary({ items: [it('a')], index: 0 }), 'Nothing after this song');
  const long = { items: [it('a'), ...Array.from({ length: 70 }, (_, i) => it('s' + i, 60))], index: 0 };
  assert.equal(upNextSummary(long), '70 songs · 1 h 10 min');
});
