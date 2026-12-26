import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc, fromPlain, fromText, fromSylt, lineAt, progressAt, looksLikeLrc } from '../src/lyrics/lrc.js';
import { findLyrics, fetchLrclib, createLyricsCache, lyricsKey, pickLrclib } from '../src/lyrics/provider.js';
import { gainsFor, canCut, LEVELS, createVocalCut } from '../src/lyrics/vocal-cut.js';
import { readBytesTags } from '../src/tags.js';

const LRC = `[ar:Someone]
[ti:A Song]
[00:01.00]First line
[00:04.50][00:20.00]Chorus line
[00:08]
[00:10.250]Third line`;

test('parseLrc: stamps, repeated stamps, gaps, metadata skipped, sorted, ends', () => {
  const l = parseLrc(LRC, 30);
  assert.equal(l.synced, true);
  assert.deepEqual(l.lines.map((x) => [x.t, x.text]), [[1, 'First line'], [4.5, 'Chorus line'], [8, ''], [10.25, 'Third line'], [20, 'Chorus line']]);
  assert.equal(l.lines[0].end, 4.5);
  assert.equal(l.lines[4].end, 30);
  assert.equal(parseLrc('just words\nno stamps'), null);
  assert.ok(looksLikeLrc(LRC)); assert.ok(!looksLikeLrc('hello\nworld'));
});

test('parseLrc: offset moves every line (positive = earlier) and never below 0', () => {
  const l = parseLrc('[offset:+500]\n[00:01.00]a\n[00:00.20]b');
  assert.deepEqual(l.lines.map((x) => x.t), [0, 0.5]);
});

test('enhanced LRC word stamps', () => {
  const l = parseLrc('[00:02.00]<00:02.00>Hello <00:02.50>bright <00:03.10>world\n[00:05.00]next', 10);
  const w = l.lines[0].words;
  assert.deepEqual(w.map((x) => x.text), ['Hello ', 'bright ', 'world']);
  assert.equal(l.lines[0].text, 'Hello bright world');
  assert.equal(w[2].end, 5);
  // karaoke progress: half-way through "bright" fills the first word and half of the second
  const p = progressAt(l, 2.8);
  assert.equal(p.index, 0); assert.equal(p.word, 1);
  const total = 'Hello '.length + 'bright '.length + 'world'.length;   // the words keep their trailing spaces
  assert.ok(Math.abs(p.fill - (6 + 7 * 0.5) / total) < 1e-6, String(p.fill));
  assert.ok(progressAt(l, 4.99).fill > 0.99);
});

test('lineAt: before the first line, exact hits, between lines, after the last; unsynced is -1', () => {
  const l = parseLrc(LRC, 30);
  assert.equal(lineAt(l, 0.5), -1);
  assert.equal(lineAt(l, 1), 0);
  assert.equal(lineAt(l, 9.9), 2);
  assert.equal(lineAt(l, 25), 4);
  assert.equal(lineAt(fromPlain('a\nb'), 3), -1);
  assert.equal(lineAt(l, NaN), -1);
});

test('line-level karaoke without word stamps fills over 85 % of the line', () => {
  const l = parseLrc('[00:00.00]one\n[00:10.00]two', 20);
  assert.ok(Math.abs(progressAt(l, 4.25).fill - 0.5) < 1e-9);
  assert.equal(progressAt(l, 9).fill, 1);
});

test('plain lyrics and fromText', () => {
  const p = fromPlain('\n\nverse one\n\nverse two\n\n');
  assert.equal(p.synced, false);
  assert.deepEqual(p.lines.map((x) => x.text), ['verse one', '', 'verse two']);
  assert.equal(fromText(LRC).synced, true);
  assert.equal(fromText('  '), null);
});

test('SYLT: whole lines kept; syllables grouped into lines by pauses', () => {
  const whole = fromSylt([{ t: 2, text: 'line two' }, { t: 1, text: 'line one' }], 10);
  assert.deepEqual(whole.lines.map((x) => x.text), ['line one', 'line two']);
  const syl = [];
  for (let i = 0; i < 50; i++) syl.push({ t: (i < 25 ? 0 : 10) + i * 0.2, text: 'la' });
  const g = fromSylt(syl, 30);
  assert.equal(g.lines.length, 2);
  assert.equal(g.lines[0].words.length, 25);
});

// ── tags: lyrics are read only on request ─────────────────────────────────────────────────────────────────────────────────
function id3(frames) {
  const body = [];
  for (const [id, data] of frames) {
    const sz = data.length;
    body.push(...Buffer.from(id, 'latin1'), (sz >>> 24) & 255, (sz >>> 16) & 255, (sz >>> 8) & 255, sz & 255, 0, 0, ...data);
  }
  const n = body.length, ss = [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
  return new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, ...ss, ...body]);
}
const textFrame = (s) => [0, ...Buffer.from(s, 'latin1')];
const uslt = (s) => [3, ...Buffer.from('eng'), 0, ...Buffer.from(s, 'utf8')];
function sylt(entries) {
  const out = [0, ...Buffer.from('eng'), 2, 1, 0];
  for (const [text, ms] of entries) out.push(...Buffer.from(text, 'latin1'), 0, (ms >>> 24) & 255, (ms >>> 16) & 255, (ms >>> 8) & 255, ms & 255);
  return out;
}

test('ID3 USLT / SYLT are read with { lyrics: true } and never kept otherwise', async () => {
  const u8 = id3([['TIT2', textFrame('Song')], ['USLT', uslt('Line one\r\nLine two ✓')], ['SYLT', sylt([['First', 1000], ['Second', 2500]])]]);
  const plain = await readBytesTags(u8);
  assert.equal(plain.title, 'Song');
  assert.equal(plain.lyrics, undefined); assert.equal(plain.syncedLyrics, undefined);
  const withL = await readBytesTags(u8, { lyrics: true });
  assert.equal(withL.lyrics, 'Line one\nLine two ✓');
  assert.deepEqual(withL.syncedLyrics, [{ t: 1, text: 'First' }, { t: 2.5, text: 'Second' }]);
});

// ── provider ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function memStorage() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
const track = { title: 'Song', artist: 'Band', album: 'Record', durationSec: 200, file: { name: 'song.mp3' } };

test('provider order: tags, then .lrc file, then cache, then online', async () => {
  const calls = [];
  const base = { cache: createLyricsCache(memStorage()), allowOnline: () => true, online: () => true,
    fetchOnline: async () => { calls.push('net'); return { text: '[00:01.00]net' }; } };
  let r = await findLyrics(track, { ...base, readTagLyrics: async () => ({ lrc: '[00:01.00]from tag\n[00:02.00]x' }) });
  assert.equal(r.source, 'tag'); assert.equal(r.lyr.lines[0].text, 'from tag');
  r = await findLyrics(track, { ...base, readTagLyrics: async () => ({}), sidecar: () => ({}), readText: async () => '[00:01.00]from file\n[00:03.00]y' });
  assert.equal(r.source, 'file');
  r = await findLyrics(track, { ...base, readTagLyrics: async () => ({}) });
  assert.equal(r.source, 'online'); assert.deepEqual(calls, ['net']);
  r = await findLyrics(track, { ...base, readTagLyrics: async () => ({}) });
  assert.equal(r.source, 'cache'); assert.deepEqual(calls, ['net']);   // not asked twice
});

test('provider: setting off / offline never fetch; a miss is remembered; an error is not', async () => {
  let n = 0;
  const fetchOnline = async () => { n++; return null; };
  const cache = createLyricsCache(memStorage());
  assert.equal((await findLyrics(track, { cache, allowOnline: () => false, fetchOnline })).offlineSetting, true);
  assert.equal((await findLyrics(track, { cache, allowOnline: () => true, online: () => false, fetchOnline })).offline, true);
  assert.equal(n, 0);
  await findLyrics(track, { cache, allowOnline: () => true, online: () => true, fetchOnline });
  await findLyrics(track, { cache, allowOnline: () => true, online: () => true, fetchOnline });
  assert.equal(n, 1);
  const c2 = createLyricsCache(memStorage()); let m = 0;
  const boom = async () => { m++; throw new Error('down'); };
  const r = await findLyrics(track, { cache: c2, allowOnline: () => true, online: () => true, fetchOnline: boom });
  assert.ok(r.error);
  await findLyrics(track, { cache: c2, allowOnline: () => true, online: () => true, fetchOnline: boom });
  assert.equal(m, 2);
});

test('cache: misses expire after a week, size is bounded', () => {
  const c = createLyricsCache(memStorage(), 2);
  c.put('a', { miss: true }, 0);
  assert.ok(c.get('a', 1000));
  assert.equal(c.get('a', 8 * 24 * 3600 * 1000), null);
  c.put('x', { text: '1' }, 1); c.put('y', { text: '2' }, 2); c.put('z', { text: '3' }, 3);
  assert.equal(c.get('x', 4), null); assert.ok(c.get('z', 4));
});

test('lyricsKey ignores case, accents and spacing', () => {
  assert.equal(lyricsKey({ artist: 'Björk ', title: 'Jóga', durationSec: 305.4 }), lyricsKey({ artist: 'bjork', title: 'joga', durationSec: 305 }));
});

test('fetchLrclib: exact hit, then search by closest duration, sends only song fields', async () => {
  const urls = [];
  const f = (answers) => async (url) => { urls.push(url); const a = answers.shift(); return { ok: a.status === 200, status: a.status, json: async () => a.body }; };
  let r = await fetchLrclib(track, { fetchImpl: f([{ status: 200, body: { syncedLyrics: '[00:01.00]x', plainLyrics: 'x' } }]) });
  assert.equal(r.text, '[00:01.00]x');
  const u = new URL(urls[0]);
  assert.equal(u.origin + u.pathname, 'https://lrclib.net/api/get');
  assert.deepEqual([...u.searchParams.keys()].sort(), ['album_name', 'artist_name', 'duration', 'track_name']);
  r = await fetchLrclib(track, { fetchImpl: f([{ status: 404 }, { status: 200, body: [{ duration: 230, plainLyrics: 'far' }, { duration: 202, plainLyrics: 'close' }] }]) });
  assert.equal(r.text, 'close');
  r = await fetchLrclib(track, { fetchImpl: f([{ status: 404 }, { status: 200, body: [{ duration: 260, plainLyrics: 'far' }] }]) });
  assert.equal(r, null);
  await assert.rejects(fetchLrclib(track, { fetchImpl: f([{ status: 500 }]) }));
  assert.equal(await fetchLrclib({ title: 'x' }, { fetchImpl: f([]) }), null);   // no artist: no request
  assert.deepEqual(pickLrclib({ instrumental: true }), { text: '', instrumental: true });
});

test('vocal cut gains: off is the plain mix, full cut has no dry path', () => {
  assert.deepEqual(gainsFor(0), { dry: 1, wet: 0, low: 0 });
  assert.equal(gainsFor(LEVELS.off).dry, 0);
  assert.ok(gainsFor(LEVELS.low).dry > 0 && gainsFor(LEVELS.low).dry < 1);
  assert.equal(canCut(1), false); assert.equal(canCut(2), true);
});

test('vocal cut re-routes deckBus -> musicBus only while engaged, and restores it exactly', () => {
  const edges = new Set();
  let id = 0;
  const node = (kind) => {
    const n = { kind, id: ++id, gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime(v) { this.value = v; } }, frequency: { value: 0 }, Q: { value: 0 } };
    n.connect = (to) => { edges.add(`${n.id}>${to.id}`); return to; };
    n.disconnect = (to) => { if (to) { const k = `${n.id}>${to.id}`; if (!edges.has(k)) throw new Error('not connected'); edges.delete(k); } else for (const e of [...edges]) if (e.startsWith(`${n.id}>`)) edges.delete(e); };
    return n;
  };
  const ctx = { currentTime: 0, createGain: () => node('gain'), createChannelSplitter: () => node('split'), createChannelMerger: () => node('merge'), createBiquadFilter: () => node('biquad') };
  const bus = node('deckBus'), out = node('musicBus');
  bus.connect(out);
  const vc = createVocalCut(ctx, bus, out);
  assert.equal(vc.active, false);
  vc.set(1);
  assert.ok(vc.active);
  assert.ok(!edges.has(`${bus.id}>${out.id}`), 'the direct link is replaced');
  vc.set(0);
  assert.equal(vc.active, false);
  assert.deepEqual([...edges], [`${bus.id}>${out.id}`]);
});

test('karaoke pieces: timed words as given, else words with their trailing space; each filled as far as the line is sung (R1-38)', async () => {
  const { karaokeSegments, segmentFills } = await import('../src/lyrics/lrc.js');
  assert.deepEqual(karaokeSegments({ text: 'Let the needle  find', words: null }), ['Let ', 'the ', 'needle  ', 'find']);
  assert.deepEqual(karaokeSegments({ text: 'beautiful', words: [{ t: 1, text: 'beau' }, { t: 1.2, text: 'ti' }, { t: 1.4, text: 'ful' }] }), ['beau', 'ti', 'ful'], 'syllables stay pieces of one word');
  assert.deepEqual(karaokeSegments({ text: '', words: null }), []);
  assert.deepEqual(karaokeSegments(null), []);
  const segs = ['ab ', 'cd ', 'ef'];   // 8 characters
  assert.deepEqual(segmentFills(segs, 0), [0, 0, 0]);
  assert.deepEqual(segmentFills(segs, 1), [1, 1, 1]);
  const half = segmentFills(segs, 0.5);   // 4 of 8: the first word sung, the second a third in
  assert.equal(half[0], 1); assert.ok(Math.abs(half[1] - 1 / 3) < 1e-9); assert.equal(half[2], 0);
  assert.deepEqual(segmentFills([], 0.5), []);
  // the fill agrees with progressAt on a word-timed line
  const l = parseLrc('[00:01.00]<00:01.00>one <00:02.00>two <00:03.00>three\n[00:05.00]next', 10);
  const p = progressAt(l, 2.5), f = segmentFills(karaokeSegments(l.lines[0]), p.fill);
  assert.equal(f[0], 1, '"one" sung'); assert.ok(f[1] > 0 && f[1] < 1, '"two" being sung'); assert.equal(f[2], 0, '"three" to come');
});
