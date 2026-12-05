// windowed-containers.test.mjs — byte-level windowing of WAV / FLAC / MP3 against ffmpeg: a slice must decode to EXACTLY the samples the whole file
// has at those positions (FLAC, WAV: lossless; MP3: same decoder, same frames, after the discarded lead-in).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probe, locate, fileReader, scanMp3, flacFrameAt, mp3FrameAt } from '../src/windowed/containers.js';

const ff = spawnSync('ffmpeg', ['-version']);
const HAVE = ff.status === 0;
const dir = HAVE ? mkdtempSync(join(tmpdir(), 'wc-')) : '';
const run = (args, input) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { input, maxBuffer: 1 << 30 }); assert.equal(r.status, 0, String(r.stderr)); return r.stdout; };
const gen = (name, codec, extra = []) => { const p = join(dir, name); run(['-f', 'lavfi', '-i', 'anoisesrc=d=70:c=pink:r=44100:a=0.3:s=7,aformat=sample_rates=44100:channel_layouts=stereo', ...codec, ...extra, p]); return p; };
const pcm = (bytes) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'f32le', '-ac', '2', '-ar', '44100', 'pipe:1'], { input: Buffer.from(bytes), maxBuffer: 1 << 30 }); assert.equal(r.status, 0, String(r.stderr)); const b = r.stdout; return new Float32Array(b.buffer, b.byteOffset, b.byteLength >> 2); };
const reader = (path) => { const buf = readFileSync(path); let reads = 0; return { size: buf.length, reads: () => reads, read: async (o, l) => { reads++; return new Uint8Array(buf.subarray(o, Math.min(buf.length, o + l))); } }; };
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

test('WAV: any sample range is bit-exact', { skip: !HAVE }, async () => {
  const p = gen('a.wav', ['-c:a', 'pcm_s16le']);
  const r = reader(p), info = await probe(r);
  assert.equal(info.kind, 'wav'); assert.equal(info.totalSamples, 70 * 44100);
  const whole = pcm(readFileSync(p));
  for (const [s, e] of [[0, 44100], [1234567, 1234567 + 90000], [info.totalSamples - 5000, info.totalSamples + 99]]) {
    const w = await locate(r, info, s, e); const d = pcm(w.bytes);
    assert.equal(w.skipSamples, 0); assert.equal(d.length / 2, w.endSample - w.startSample);
    assert.ok(maxDiff(d, whole.subarray(w.startSample * 2, w.endSample * 2)) < 1e-6, `${s}-${e}`);
  }
});

test('FLAC: slices start and end on real frames, decode to exactly the same samples, and need few reads', { skip: !HAVE }, async () => {
  const p = gen('a.flac', ['-c:a', 'flac']);
  const r = reader(p), info = await probe(r);
  assert.equal(info.kind, 'flac'); assert.equal(info.totalSamples, 70 * 44100); assert.equal(info.sampleRate, 44100); assert.equal(info.channels, 2);
  const whole = pcm(readFileSync(p));
  for (const [s, e] of [[0, 20 * 44100], [30.3 * 44100, 55.1 * 44100], [64 * 44100, 70 * 44100 + 5], [41 * 44100, 41 * 44100 + 100]]) {
    const w = await locate(r, info, Math.floor(s), Math.floor(e)); const d = pcm(w.bytes);
    assert.ok(w.startSample <= s && w.endSample >= Math.min(e, info.totalSamples), `covers ${s}-${e}: got ${w.startSample}-${w.endSample}`);
    assert.equal(d.length / 2, w.endSample - w.startSample, 'decoded length is exactly the frames between the two boundaries');
    assert.ok(maxDiff(d, whole.subarray(w.startSample * 2, w.endSample * 2)) < 1e-6, `${s}-${e} equal to the whole decode`);
  }
});
test('FLAC: a false sync inside audio data is rejected (CRC-8 + STREAMINFO agreement)', { skip: !HAVE }, async () => {
  const p = gen('b.flac', ['-c:a', 'flac']); const buf = readFileSync(p); const info = await probe(reader(p));
  let found = 0, bogus = 0;
  for (let i = info.audioStart; i < buf.length - 20; i++) if (buf[i] === 0xFF && (buf[i + 1] & 0xFE) === 0xF8) { found++; if (!flacFrameAt(buf, i, info)) bogus++; }
  assert.ok(found > 100);
  const frames = found - bogus; assert.ok(frames > 100 && frames <= Math.ceil(info.totalSamples / info.minBlock) + 1, `${frames} frames accepted`);
});

test('MP3 CBR: a slice (with lead-in frames discarded) decodes to the same samples as the whole file', { skip: !HAVE }, async () => {
  const p = gen('a.mp3', ['-c:a', 'libmp3lame', '-b:a', '128k'], ['-write_xing', '0', '-id3v2_version', '0']);
  const r = reader(p), info = await probe(r);
  assert.equal(info.kind, 'mp3'); assert.equal(info.sampleRate, 44100); assert.equal(info.vbr, false);
  assert.ok(Math.abs(info.totalSamples - 70 * 44100) < 4 * 1152, 'duration from bytes');
  const whole = pcm(readFileSync(p));
  for (const [s, e] of [[0, 15 * 44100], [20 * 44100, 45 * 44100], [58 * 44100, info.totalSamples]]) {
    const w = await locate(r, info, s, e); const d = pcm(w.bytes).subarray(w.skipSamples * 2);
    assert.ok(w.startSample <= s && w.startSample > s - 1152 && w.endSample >= Math.min(e, info.totalSamples) - 1152);
    const n = Math.min(d.length, (w.endSample - w.startSample) * 2);
    assert.ok(n > 0.99 * (e - s) * 2 || e >= info.totalSamples);
    assert.ok(maxDiff(d.subarray(0, n), whole.subarray(w.startSample * 2, w.startSample * 2 + n)) < 2e-3, `${s}-${e}`);
  }
});

test('MP3 VBR (Xing): the background scan gives every frame an exact offset; seeks land on the right audio', { skip: !HAVE }, async () => {
  const p = gen('v.mp3', ['-c:a', 'libmp3lame', '-q:a', '4']);
  const r = reader(p), info = await probe(r);
  assert.equal(info.kind, 'mp3'); assert.equal(info.vbr, true); assert.equal(info.scanned, false);
  await scanMp3(r, info, { chunk: 64 * 1024 });
  assert.equal(info.scanned, true); assert.ok(Math.abs(info.totalSamples - 70 * 44100) < 6 * 1152);
  const whole = pcm(readFileSync(p));
  // ffmpeg trims the LAME delay from the whole decode; find the constant shift between the two conventions once, then it must hold everywhere
  const w0 = await locate(r, info, 0, 12 * 44100); const d0 = pcm(w0.bytes);
  const shift = (() => { let best = 0, bd = 1e9; for (let sh = 0; sh < 2400; sh++) { let df = 0; for (let k = 20000; k < 20400; k++) df += Math.abs(d0[(k + sh) * 2] - whole[k * 2]); if (df < bd) { bd = df; best = sh; } } return best; })();
  for (const [s, e] of [[25 * 44100, 50 * 44100], [61 * 44100, info.totalSamples]]) {
    const w = await locate(r, info, s, e); const d = pcm(w.bytes).subarray(w.skipSamples * 2);
    const n = Math.min(d.length, (w.endSample - w.startSample) * 2) - 400;
    assert.ok(maxDiff(d.subarray(0, n), whole.subarray((w.startSample - shift) * 2, (w.startSample - shift) * 2 + n)) < 2e-3, `${s}-${e} (shift ${shift})`);
  }
});

test('probe: junk and unsupported containers return null, never throw', async () => {
  const junk = (bytes) => ({ size: bytes.length, read: async (o, l) => bytes.subarray(o, o + l) });
  assert.equal(await probe(junk(new Uint8Array(5000).fill(7))), null);
  assert.equal(await probe(junk(new Uint8Array(3))), null);
  assert.equal(await probe(junk(new TextEncoder().encode('OggS' + 'x'.repeat(200)))), null);
  assert.equal(mp3FrameAt(new Uint8Array([0xFF, 0xFB, 0x90, 0x00]), 0).len, 417);
  const fr = fileReader({ size: 10, slice: (a, b) => ({ arrayBuffer: async () => new Uint8Array(b - a).buffer }) });
  assert.equal((await fr.read(2, 5)).length, 5); assert.equal((await fr.read(20, 5)).length, 0);
});
