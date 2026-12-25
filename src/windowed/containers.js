// containers.js — find where a time range of a long audio file lives in its BYTES, so a window of it can be decoded on its own.
//
// Why: decodeAudioData needs a whole decodable file, and a 60-minute track is ~1 GB of Float32 PCM. For WAV, FLAC and MP3 a byte range that starts
// on a frame boundary is a valid stream by itself (WAV: add a header; FLAC: prepend "fLaC" + STREAMINFO; MP3: frames are self-contained apart from a
// small bit reservoir, so a few lead-in frames are decoded and thrown away). This file does the byte work; src/windowed/source.js decodes the slices.
//
// PURE: every function takes a `reader` = { size, read(offset, length) -> Promise<Uint8Array> } and plain data. No DOM, no AudioContext.
//
//   probe(reader)                         -> info | null      { kind: 'wav'|'flac'|'mp3'|'mp4'|'adts'|'ogg', sampleRate, channels, totalSamples, ... }  null = not windowable
//   locate(reader, info, s, e)            -> { bytes: Uint8Array, startSample, endSample, skipSamples }
//        a decodable byte stream covering at least [s, e) (source samples). After decoding, drop `skipSamples` lead-in samples: the rest starts at
//        `startSample` and ends at `endSample` (>= e unless the file ends first). Never throws for a range inside the file; throws WindowError otherwise.
//        `alignEnd: true` (MP4, ADTS, Ogg): the decoder's output ENDS exactly at `endSample` and may start anywhere at or before `startSample`
//        (priming, pre-skip, a first packet that only primes the decoder); the caller reads the output's start from its length. `decodedEnd`, when
//        given, is where the output really ends (MP4: the last frame is decoded whole past the file's end); the played part still stops at endSample.
//
// Sample positions here are in the FILE's own sample rate (info.sampleRate); the caller converts to the AudioContext rate.

import { probeMp4, locateMp4, probeAdts, locateAdts } from './mp4.js';
import { probeOgg, locateOgg } from './ogg.js';

export class WindowError extends Error { constructor(m) { super(m); this.name = 'WindowError'; } }

const u32 = (b, i) => (b[i] * 16777216) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const le32 = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] * 16777216);
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const tag = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const concat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };

// ── WAV ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function probeWav(head, size) {
  if (head.length < 44 || tag(head, 0) !== 'RIFF' || tag(head, 8) !== 'WAVE') return null;
  let i = 12, fmt = null, data = null;
  while (i + 8 <= head.length) {
    const id = tag(head, i); let len = le32(head, i + 4);
    if (id === 'fmt ' && i + 8 + 16 <= head.length) fmt = { tagId: le16(head, i + 8), channels: le16(head, i + 10), sampleRate: le32(head, i + 12), blockAlign: le16(head, i + 20), bits: le16(head, i + 22) };
    if (id === 'data') { data = { offset: i + 8, bytes: len }; break; }
    i += 8 + len + (len & 1);
  }
  if (!fmt || !data || !fmt.channels || !fmt.blockAlign || !fmt.sampleRate) return null;
  if (![1, 3, 0xFFFE].includes(fmt.tagId)) return null;
  const avail = Math.max(0, size - data.offset);
  if (!data.bytes || data.bytes > avail) data.bytes = avail;      // streamed / truncated writers: trust the file size
  const totalSamples = Math.floor(data.bytes / fmt.blockAlign);
  return { kind: 'wav', sampleRate: fmt.sampleRate, channels: fmt.channels, bits: fmt.bits, blockAlign: fmt.blockAlign, float: fmt.tagId === 3, dataOffset: data.offset, totalSamples };
}
function wavHeader(info, dataBytes) {
  const h = new Uint8Array(44), dv = new DataView(h.buffer);
  const put = (i, s) => { for (let k = 0; k < 4; k++) h[i + k] = s.charCodeAt(k); };
  put(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); put(8, 'WAVE'); put(12, 'fmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, info.float ? 3 : 1, true); dv.setUint16(22, info.channels, true); dv.setUint32(24, info.sampleRate, true);
  dv.setUint32(28, info.sampleRate * info.blockAlign, true); dv.setUint16(32, info.blockAlign, true); dv.setUint16(34, info.bits, true);
  put(36, 'data'); dv.setUint32(40, dataBytes, true);
  return h;
}
async function locateWav(reader, info, s, e) {
  const a = Math.max(0, Math.min(info.totalSamples, Math.floor(s))), b = Math.max(a, Math.min(info.totalSamples, Math.ceil(e)));
  const body = await reader.read(info.dataOffset + a * info.blockAlign, (b - a) * info.blockAlign);
  return { bytes: concat(wavHeader(info, body.length), body), startSample: a, endSample: a + Math.floor(body.length / info.blockAlign), skipSamples: 0 };
}

// ── FLAC ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CRC8 = (() => { const t = new Uint8Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 0x80) ? ((c << 1) ^ 0x07) & 0xFF : (c << 1) & 0xFF; t[i] = c; } return t; })();
const FLAC_SR = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];

async function probeFlac(reader, head) {
  if (tag(head, 0) !== 'fLaC') return null;
  let i = 4, info = null, seek = null;
  for (;;) {
    if (i + 4 > head.length) { head = await reader.read(0, Math.min(reader.size, head.length * 4 + 65536)); if (i + 4 > head.length) return null; }
    const hdr = head[i], last = !!(hdr & 0x80), type = hdr & 0x7F, len = (head[i + 1] << 16) | (head[i + 2] << 8) | head[i + 3];
    if (i + 4 + len > head.length) { head = await reader.read(0, Math.min(reader.size, i + 4 + len + 65536)); if (i + 4 + len > head.length) return null; }
    const d = i + 4;
    if (type === 0 && len >= 34) {
      const sr = (head[d + 10] << 12) | (head[d + 11] << 4) | (head[d + 12] >> 4), ch = ((head[d + 12] >> 1) & 7) + 1, bps = (((head[d + 12] & 1) << 4) | (head[d + 13] >> 4)) + 1;
      const total = (head[d + 13] & 15) * 4294967296 + u32(head, d + 14);
      info = { kind: 'flac', sampleRate: sr, channels: ch, bits: bps, totalSamples: total, minBlock: (head[d] << 8) | head[d + 1], maxBlock: (head[d + 2] << 8) | head[d + 3], streamInfo: head.slice(d, d + 34) };
    } else if (type === 3 && len >= 18) {
      seek = [];
      for (let p = d; p + 18 <= d + len; p += 18) {
        const hi = u32(head, p), lo = u32(head, p + 4); if (hi === 0xFFFFFFFF && lo === 0xFFFFFFFF) continue;   // placeholder point
        seek.push({ sample: hi * 4294967296 + lo, offset: u32(head, p + 8) * 4294967296 + u32(head, p + 12) });
      }
    }
    i = d + len;
    if (last) break;
  }
  if (!info || !info.sampleRate || !info.totalSamples) return null;   // unknown length: not windowable
  info.audioStart = i;
  info.seekPoints = seek;           // offsets are relative to audioStart
  info.landmarks = [{ offset: info.audioStart, sample: 0 }, { offset: reader.size, sample: info.totalSamples }];
  if (seek) for (const p of seek) addLandmark(info.landmarks, info.audioStart + p.offset, p.sample);
  return info;
}
function addLandmark(list, offset, sample) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].offset < offset) lo = m + 1; else hi = m; }
  if (list[lo] && list[lo].offset === offset) return;
  list.splice(lo, 0, { offset, sample });
}
/** A frame header at b[i]? -> { sample, hdrLen } or null. Checks the reserved bits, STREAMINFO agreement and CRC-8. */
export function flacFrameAt(b, i, info) {
  if (i + 16 > b.length) return null;
  if (b[i] !== 0xFF || (b[i + 1] & 0xFE) !== 0xF8) return null;
  const variable = b[i + 1] & 1, bsCode = b[i + 2] >> 4, srCode = b[i + 2] & 15, chan = b[i + 3] >> 4, ssz = (b[i + 3] >> 1) & 7;
  if (b[i + 3] & 1) return null;
  if (bsCode === 0 || srCode === 15 || chan > 10 || ssz === 3 || ssz === 7) return null;
  if (chan < 8 ? chan + 1 !== info.channels : info.channels !== 2) return null;
  const szBits = [0, 8, 12, 0, 16, 20, 24, 32][ssz]; if (szBits && szBits !== info.bits) return null;
  if (srCode >= 1 && srCode <= 11 && FLAC_SR[srCode] !== info.sampleRate) return null;
  let p = i + 4; const c0 = b[p];
  let n = c0 < 0x80 ? 0 : c0 < 0xC0 ? -1 : c0 < 0xE0 ? 1 : c0 < 0xF0 ? 2 : c0 < 0xF8 ? 3 : c0 < 0xFC ? 4 : c0 < 0xFE ? 5 : 6;
  if (n < 0) return null;
  let val = n === 0 ? c0 : n === 6 ? 0 : c0 & (0x3F >> n);
  for (let k = 0; k < n; k++) { const c = b[p + 1 + k]; if ((c & 0xC0) !== 0x80) return null; val = val * 64 + (c & 0x3F); }
  p += n + 1;
  let blk = 0;
  if (bsCode === 6) { blk = b[p] + 1; p += 1; } else if (bsCode === 7) { blk = ((b[p] << 8) | b[p + 1]) + 1; p += 2; } else blk = bsCode === 1 ? 192 : bsCode >= 8 ? 256 << (bsCode - 8) : 576 << (bsCode - 2);
  if (srCode === 12) p += 1; else if (srCode === 13 || srCode === 14) p += 2;
  if (p >= b.length) return null;
  let crc = 0; for (let k = i; k < p; k++) crc = CRC8[crc ^ b[k]];
  if (crc !== b[p]) return null;
  const sample = variable ? val : val * (info.minBlock === info.maxBlock ? info.minBlock : blk);
  if (sample > info.totalSamples + 65536) return null;
  return { sample, hdrLen: p + 1 - i, blk };
}
const SCAN_CHUNK = 192 * 1024;
/** First valid frame at or after byte `from` -> { offset, sample } or null (end of file). */
async function flacFrameFrom(reader, info, from) {
  for (let at = Math.max(info.audioStart, from); at < reader.size; at += SCAN_CHUNK - 64) {
    const b = await reader.read(at, Math.min(SCAN_CHUNK, reader.size - at));
    for (let i = 0; i + 16 <= b.length || (at + i + 16 > reader.size && i < b.length); i++) {
      if (b[i] !== 0xFF) continue;
      const f = flacFrameAt(b, i, info);
      if (f) { addLandmark(info.landmarks, at + i, f.sample); return { offset: at + i, sample: f.sample }; }
    }
    if (b.length < 64) break;
  }
  return null;
}
function flacEstimate(info, sample) {
  const L = info.landmarks; let lo = 0, hi = L.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m].sample <= sample) lo = m; else hi = m; }
  const a = L[lo], b = L[hi]; if (b.sample === a.sample) return a.offset;
  return Math.floor(a.offset + (sample - a.sample) * (b.offset - a.offset) / (b.sample - a.sample));
}
/** The last frame that starts at or before `sample` (a frame boundary we can start a slice on), with a few attempts to correct the estimate. */
async function flacStartFrame(reader, info, sample) {
  if (sample <= 0) return flacFrameFrom(reader, info, info.audioStart);
  let est = flacEstimate(info, sample);
  const bps = (reader.size - info.audioStart) / info.totalSamples;     // average bytes per sample, only used to size the step back
  let f = null;
  for (let tries = 0; tries < 12; tries++) {
    f = await flacFrameFrom(reader, info, est);
    if (f && f.sample <= sample) return f;
    est = Math.max(info.audioStart, est - Math.max(SCAN_CHUNK, f ? (f.sample - sample) * bps * 1.5 + 4096 : SCAN_CHUNK));
    if (est <= info.audioStart) return flacFrameFrom(reader, info, info.audioStart);
  }
  return f;
}
async function locateFlac(reader, info, s, e) {
  const total = info.totalSamples;
  s = Math.max(0, Math.min(total, Math.floor(s))); e = Math.max(s, Math.min(total, Math.ceil(e)));
  const a = await flacStartFrame(reader, info, s);
  if (!a) throw new WindowError('no FLAC frame found near the requested time');
  let endOff = reader.size, endSample = total;
  if (e < total) {
    let est = Math.max(a.offset + 1, flacEstimate(info, e)), f = null;
    for (let tries = 0; tries < 24; tries++) {
      f = await flacFrameFrom(reader, info, est);
      if (!f) break;
      if (f.sample >= e) break;
      est = f.offset + Math.max(1024, Math.min((e - f.sample) * ((reader.size - info.audioStart) / total) * 0.9, 8 * 1024 * 1024));
    }
    if (f && f.sample >= e) { endOff = f.offset; endSample = f.sample; }
  }
  const si = new Uint8Array(info.streamInfo); // tell the decoder it is the last metadata block and that the length is unknown
  const metaHdr = new Uint8Array([0x80, 0, 0, 34]);
  for (let k = 14; k < 18; k++) si[k] = 0; si[13] &= 0xF0;          // total samples = 0 (unknown)
  for (let k = 18; k < 34; k++) si[k] = 0;                          // md5 unknown
  const body = await reader.read(a.offset, endOff - a.offset);
  return { bytes: concat(new Uint8Array([0x66, 0x4C, 0x61, 0x43]), metaHdr, si, body), startSample: a.sample, endSample, skipSamples: 0 };
}

// ── MP3 (layer III) ───────────────────────────────────────────────────────────────────────────────────────────────────────
const MP3_BR = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const MP3_SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
export const MP3_LEAD_FRAMES = 8;   // the bit reservoir reaches back up to 511 bytes: with small frames that is several frames
/** An MP3 layer III frame header at b[i]? -> { len, spf, sampleRate, channels, bitrate, version } or null */
export function mp3FrameAt(b, i) {
  if (i + 4 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3, br = b[i + 2] >> 4, sr = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || br === 0 || br === 15 || sr === 3) return null;
  const mpeg1 = ver === 3, bitrate = MP3_BR[mpeg1 ? 1 : 2][br], sampleRate = MP3_SR[ver][sr];
  const spf = mpeg1 ? 1152 : 576;
  const len = Math.floor((mpeg1 ? 144000 : 72000) * bitrate / sampleRate) + pad;
  return { len, spf, sampleRate, channels: ((b[i + 3] >> 6) & 3) === 3 ? 1 : 2, bitrate, version: ver, sig: (b[i + 1] & 0x1E) << 8 | (b[i + 2] & 0x0C) };
}
/** Walk consecutive frames from b[i]: [offset, ...] while each header is valid and agrees with `sig`. */
function mp3Walk(b, i, sig, max = 1e9) {
  const out = [];
  while (out.length < max) {
    const f = mp3FrameAt(b, i);
    if (!f || f.sig !== sig || i + f.len > b.length) break;
    out.push([i, f.len]); i += f.len;
  }
  return out;
}
async function probeMp3(reader, head) {
  let i = 0;
  if (tag(head, 0).slice(0, 3) === 'ID3') { i = 10 + (((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F)); if (head[5] & 0x10) i += 10; }
  let first = null;
  for (let at = i; at < Math.min(reader.size, i + 256 * 1024); at += 32 * 1024) {
    const b = at - i < head.length - i && at < head.length ? head : await reader.read(at, Math.min(64 * 1024, reader.size - at));
    const base = b === head ? 0 : at;
    for (let k = at - base; k + 8 < b.length; k++) {
      const f = mp3FrameAt(b, k);
      if (!f) continue;
      const w = mp3Walk(b, k, f.sig, 4);
      if (w.length >= (k + 4 * f.len <= b.length ? 3 : 2)) { first = { off: base + k, f, bytes: b, k }; break; }
    }
    if (first) break;
  }
  if (!first) return null;
  const { f } = first;
  // Xing / Info / VBRI header in the first frame: a VBR file or an encoder's tag frame (the frame is not audio)
  const sideInfo = f.version === 3 ? (f.channels === 1 ? 17 : 32) : (f.channels === 1 ? 9 : 17);
  const at = first.k + 4 + sideInfo, tb = first.bytes;
  let tagFrame = false, vbr = false, frames = 0;
  const t4 = at + 8 <= tb.length ? tag(tb, at) : '';
  if (t4 === 'Xing' || t4 === 'Info') { tagFrame = true; vbr = t4 === 'Xing'; if (tb[at + 7] & 1) frames = u32(tb, at + 8); }
  else if (first.k + 36 + 18 <= tb.length && tag(tb, first.k + 36) === 'VBRI') { tagFrame = true; vbr = true; frames = u32(tb, first.k + 36 + 14); }
  let audioStart = first.off + (tagFrame ? f.len : 0);
  let end = reader.size;
  try { const t = await reader.read(Math.max(0, reader.size - 128), Math.min(128, reader.size)); if (t.length === 128 && tag(t, 0).slice(0, 3) === 'TAG') end -= 128; } catch { /* no tail */ }
  const avg = (f.version === 3 ? 144000 : 72000) * f.bitrate / f.sampleRate;      // average bytes per frame
  // a CBR file with an Info tag (or none): bytes decide the length; a VBR file's tag says how many frames
  const totalFrames = frames > 0 ? frames : Math.floor((end - audioStart) / avg);
  return { kind: 'mp3', sampleRate: f.sampleRate, channels: f.channels, spf: f.spf, sig: f.sig, avg, vbr, audioStart, audioEnd: end, totalFrames, totalSamples: totalFrames * f.spf, landmarks: [{ frame: 0, offset: audioStart }], scanned: !vbr };
}
/** Byte offset of frame number `n` (exact when a landmark is within reach; a CBR estimate resynced to the nearest valid frame otherwise). */
async function mp3FrameOffset(reader, info, n) {
  n = Math.max(0, Math.min(info.totalFrames, n));
  const L = info.landmarks; let lo = 0, hi = L.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L[m].frame <= n) lo = m; else hi = m - 1; }
  let { frame, offset } = L[lo];
  if (n - frame > 4000 && info.scanned && !info.vbr) {          // CBR: jump by arithmetic, then resync
    const est = Math.floor(info.audioStart + n * info.avg);
    for (let back = 0; back < 6; back++) {
      const b = await reader.read(Math.max(info.audioStart, est - back * 4096), 8192 + 4096);
      const base = Math.max(info.audioStart, est - back * 4096);
      for (let k = 0; k + 8 < b.length; k++) {
        const f0 = mp3FrameAt(b, k); if (!f0 || f0.sig !== info.sig) continue;
        const w = mp3Walk(b, k, info.sig, 4); if (w.length < 3) continue;
        const idx = Math.round((base + k - info.audioStart) / info.avg);
        info.landmarks.push({ frame: idx, offset: base + k }); info.landmarks.sort((x, y) => x.frame - y.frame);
        frame = idx; offset = base + k; back = 99; break;
      }
    }
  }
  // walk forward frame by frame from the landmark (cheap: a window is ~2k frames), recording landmarks as we pass
  while (frame < n) {
    const want = Math.min(n - frame, 6000);
    const b = await reader.read(offset, Math.min(info.audioEnd - offset, Math.ceil(want * info.avg * 1.08) + 4096));
    const w = mp3Walk(b, 0, info.sig, want);
    if (!w.length) throw new WindowError('lost the MP3 frame sync while seeking');
    for (let k = 0; k < w.length; k += 64) if (frame + k > info.landmarks[info.landmarks.length - 1].frame) info.landmarks.push({ frame: frame + k, offset: offset + w[k][0] });
    const last = w[w.length - 1];
    frame += w.length; offset += last[0] + last[1];
    if (w.length < want && offset >= info.audioEnd) break;
  }
  return { frame, offset };
}
async function locateMp3(reader, info, s, e) {
  const spf = info.spf, total = info.totalFrames;
  const f0 = Math.max(0, Math.min(total, Math.floor(s / spf))), f1 = Math.max(f0, Math.min(total, Math.ceil(e / spf)));
  const lead = Math.min(MP3_LEAD_FRAMES, f0);
  const a = await mp3FrameOffset(reader, info, f0 - lead);
  const b = f1 >= total ? { frame: total, offset: info.audioEnd } : await mp3FrameOffset(reader, info, f1);
  const bytes = await reader.read(a.offset, b.offset - a.offset);
  return { bytes, startSample: f0 * spf, endSample: b.frame * spf, skipSamples: (f0 - a.frame) * spf };
}
/** VBR files: walk the whole file once (in the background) so every frame number has an exact byte offset. onProgress(frames). */
export async function scanMp3(reader, info, { onProgress = null, chunk = 1 << 20, shouldStop = () => false } = {}) {
  if (info.scanned) return info;
  let offset = info.audioStart, frame = 0; const lm = [{ frame: 0, offset: info.audioStart }];
  while (offset < info.audioEnd && !shouldStop()) {
    const b = await reader.read(offset, Math.min(chunk, info.audioEnd - offset));
    let i = 0, hit = false;
    for (;;) {
      const f = mp3FrameAt(b, i);
      if (!f || f.sig !== info.sig || i + f.len > b.length) break;
      if (frame % 64 === 0) lm.push({ frame, offset: offset + i });
      frame++; i += f.len; hit = true;
    }
    if (!hit) { // resync: skip a byte at a time to the next valid run
      let k = 1; for (; k < b.length - 8; k++) { const f = mp3FrameAt(b, k); if (f && f.sig === info.sig && mp3Walk(b, k, info.sig, 3).length >= 2) break; }
      if (k >= b.length - 8) break;
      i = k;
    }
    offset += i;
    if (onProgress) onProgress(frame);
  }
  if (shouldStop()) return info;
  info.totalFrames = frame; info.totalSamples = frame * info.spf; info.audioEnd = Math.min(info.audioEnd, offset);
  info.landmarks = lm; info.scanned = true; info.vbr = false;
  return info;
}

// ── dispatch ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function probe(reader) {
  const head = await reader.read(0, Math.min(reader.size, 64 * 1024));
  if (head.length < 12) return null;
  try {
    if (tag(head, 0) === 'RIFF') return probeWav(head, reader.size);
    if (tag(head, 0) === 'fLaC') return await probeFlac(reader, head);
    if (tag(head, 4) === 'ftyp') return await probeMp4(reader, head);       // M4A / MP4 (src/windowed/mp4.js)
    if (tag(head, 0) === 'OggS') return await probeOgg(reader, head);       // Vorbis, Opus, FLAC in Ogg (src/windowed/ogg.js)
    return (await probeMp3(reader, head)) || (await probeAdts(reader, head));   // ID3 or raw frames: MP3, else ADTS AAC
  } catch { return null; }
}
export function locate(reader, info, s, e) {
  if (info.kind === 'wav') return locateWav(reader, info, s, e);
  if (info.kind === 'flac') return locateFlac(reader, info, s, e);
  if (info.kind === 'mp3') return locateMp3(reader, info, s, e);
  if (info.kind === 'mp4') return locateMp4(reader, info, s, e);
  if (info.kind === 'adts') return locateAdts(reader, info, s, e);
  if (info.kind === 'ogg') return locateOgg(reader, info, s, e);
  return Promise.reject(new WindowError('unsupported container'));
}
/** reader over a File / DeviceFile (anything with slice().arrayBuffer() and size) */
export const fileReader = (file) => ({ size: file.size, read: async (offset, length) => (length <= 0 || offset >= file.size ? new Uint8Array(0) : new Uint8Array(await file.slice(offset, Math.min(file.size, offset + length)).arrayBuffer())) });
