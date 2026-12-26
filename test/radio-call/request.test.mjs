// The song-request matcher (src/radio/call/request.js): a caller's words -> a song in the library, through the app's own search.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchRequest, extractRequest } from '../../src/radio/call/request.js';

const f = {};
const LIB = [
  { id: 'clocks', title: 'Clocks', artist: 'Coldplay', album: 'A Rush of Blood', file: f },
  { id: 'sci', title: 'The Scientist', artist: 'Coldplay', album: 'A Rush of Blood', file: f },
  { id: 'one', title: 'One', artist: 'U2', file: f },
  { id: 'creep', title: 'Creep', artist: 'Radiohead', file: f },
  { id: 'nude', title: 'Nude', artist: 'Radiohead', file: f },
  { id: 'jog', title: 'Jóga', artist: 'Björk', file: f },
  { id: 'mrs', title: 'Mrs. Robinson', artist: 'Simon & Garfunkel', file: f },
  { id: 'gone', title: 'Lost Track', artist: 'Nobody', relink: true, file: null },
];
const m = (t, o) => matchRequest(t, LIB, o);
const id = (t, o) => (m(t, o) || {}).trackId || null;

test('a title, with or without "by artist", in the ways people ask', () => {
  assert.equal(id('Hi! Can you play Clocks by Coldplay please'), 'clocks');
  assert.equal(id('I would love to hear the scientist'), 'sci');
  assert.equal(id("I'd like to hear The Scientist, thanks"), 'sci');
  assert.equal(id('put on mrs robinson'), 'mrs');
  assert.equal(id('play One by U2'), 'one', 'a one-word title is not filler');
  assert.equal(id('could you play joga'), 'jog', 'accents are folded like the search box');
  assert.equal(id('request the sientist'), 'sci', 'one typo is forgiven, like the search box');
  assert.equal(m('can you play clocks by coldplay').kind, 'song');
});

test('an artist: "something by", "some", or the bare name; one not played lately is preferred', () => {
  const r = m('play something by Radiohead');
  assert.equal(r.kind, 'artist');
  assert.ok(['creep', 'nude'].includes(r.trackId));
  assert.equal(id('play some radiohead', { avoidIds: ['creep'] }), 'nude');
  assert.equal(id('play some radiohead', { avoidIds: ['creep', 'nude'] }), 'creep', 'all played lately: still one of theirs');
  assert.equal(id('can we get some bjork'), 'jog');
  assert.equal(id("I'd like to hear simon and garfunkel"), 'mrs');
});

test('no ask, no song: what the caller is doing never becomes a request by accident', () => {
  assert.equal(m('I am doing the dishes and loving the show'), null);
  assert.equal(m('my kids want to play outside'), null);
  assert.equal(m('play with me'), null);
  assert.equal(m(''), null);
  assert.equal(m(null), null);
  assert.equal(extractRequest('just saying hi'), null);
});

test('a song that is not here: no stand-in for a named song by a named artist; unplayable entries are never picked', () => {
  assert.equal(m('play clocks by radiohead'), null);
  assert.equal(m('play wonderwall'), null);
  assert.equal(m('play lost track'), null, 'needs re-linking: not playable');
  assert.deepEqual(extractRequest('please play wonderwall now').tokens, ['wonderwall']);
  assert.equal(matchRequest('play clocks', []), null);
});

test('the request ends where speech-to-text runs on (no punctuation) and hostile input stays bounded', () => {
  assert.deepEqual(extractRequest('can you play clocks please and also say hi to my mum').tokens, ['clocks']);
  assert.deepEqual(extractRequest('play clocks because it reminds me of school').tokens, ['clocks']);
  const long = `play ${'la '.repeat(5000)}`;
  assert.ok(extractRequest(long).tokens.length <= 10);
  assert.equal(id(`play ${'x'.repeat(10000)}`), null);
});
