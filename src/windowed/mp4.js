// mp4.js — windows of a long M4A / MP4 audio file (AAC and the other codecs Chromium decodes in MP4) and of a raw ADTS .aac stream.
//
// Why: decodeAudioData needs a whole decodable file, and a 40-minute AAC album side is ~900 MB of Float32 PCM. An MP4's sample table (stbl) says where
// every coded frame lives in the file and when it plays, so a window is a NEW small MP4 that holds only those frames: the original sample description
// (stsd, the decoder's config) is copied as it is, and the timing / size / offset tables are written for the window's frames alone. An ADTS stream is
// simpler: every frame carries its own header, so a window is just the frames, back to back.
//
// Both are END-ALIGNED (`alignEnd: true`): the decoder may drop or prime some samples at the START of a stream (AAC priming, a resampler's warm-up),
// but it plays every frame we give it through to the end, so the decoded output's LAST sample is exactly `endSample`. src/windowed/source.js reads the
// output's start from its length. Lead-in frames (`LEAD`) before the asked start leave room for the decoder to settle (AAC overlaps each frame with
// the one before it).
//
// PURE like containers.js: a `reader` = { size, read(offset, length) -> Promise<Uint8Array> }; no DOM, no AudioContext.
//
// Positions are in the file's own time units (`info.sampleRate`: the media timescale, which is the sample rate in every encoder we know of), counted
// from the first PRESENTED sample: an edit list's priming (iTunes / ffmpeg write 2112 samples) is taken off, so the windowed timeline matches what a
// whole-file decode plays.

const u32 = (b, i) => (b[i] * 16777216) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const tag = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
const concat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };

export const MP4_LEAD = 4;              // lead-in frames (AAC: 1 is the minimum, an encoder's priming is about 2; 4 is ~90 ms at 44.1 kHz)
const MAX_MOOV = 64 * 1024 * 1024;      // a sample table bigger than this is not a music file we can window

// ── boxes ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The children of a box body b[from, to): [{ type, start, body, end }]. */
function children(b, from, to) {
  const out = [];
  for (let i = from; i + 8 <= to;) {
    let size = u32(b, i), hdr = 8;
    const type = tag(b, i + 4);
    if (size === 1) { if (i + 16 > to) break; size = u32(b, i + 8) * 4294967296 + u32(b, i + 12); hdr = 16; }
    else if (size === 0) size = to - i;
    if (size < hdr || i + size > to) break;
    out.push({ type, start: i, body: i + hdr, end: i + size });
    i += size;
  }
  return out;
}
const child = (b, box, type) => children(b, box.body, box.end).find((c) => c.type === type) || null;
const path = (b, box, ...types) => { let x = box; for (const t of types) { x = x && child(b, x, t); } return x; };

/** Find the top-level 'moov' box without reading the media data: [{ type, offset, size }] walk over box headers. */
async function findTop(reader, type) {
  let at = 0, guard = 0;
  while (at + 8 <= reader.size && guard++ < 4096) {
    const h = await reader.read(at, 16);
    if (h.length < 8) return null;
    let size = u32(h, 0); const t = tag(h, 4); let hdr = 8;
    if (size === 1) { if (h.length < 16) return null; size = u32(h, 8) * 4294967296 + u32(h, 12); hdr = 16; }
    else if (size === 0) size = reader.size - at;
    if (size < hdr) return null;
    if (t === type) return { offset: at, size };
    at += size;
  }
  return null;
}

// ── MP4 probe ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export async function probeMp4(reader, head) {
  if (head.length < 12 || tag(head, 4) !== 'ftyp') return null;
  const mv = await findTop(reader, 'moov');
  if (!mv || mv.size > MAX_MOOV) return null;
  const b = await reader.read(mv.offset, mv.size);
  if (b.length < mv.size) return null;
  const moov = { type: 'moov', start: 0, body: 8, end: b.length };
  if (u32(b, 0) === 1) moov.body = 16;
  if (child(b, moov, 'mvex')) return null;                     // fragmented MP4: the samples live in fragments, not in one table
  const trak = children(b, moov.body, moov.end).filter((c) => c.type === 'trak').find((t) => {
    const h = path(b, t, 'mdia', 'hdlr'); return h && tag(b, h.body + 8) === 'soun';
  });
  if (!trak) return null;
  const mdhd = path(b, trak, 'mdia', 'mdhd'), stbl = path(b, trak, 'mdia', 'minf', 'stbl');
  if (!mdhd || !stbl) return null;
  const v = b[mdhd.body];
  const timescale = v === 1 ? u32(b, mdhd.body + 20) : u32(b, mdhd.body + 12);
  const stsd = child(b, stbl, 'stsd'), stts = child(b, stbl, 'stts'), stsc = child(b, stbl, 'stsc');
  const stsz = child(b, stbl, 'stsz'), stco = child(b, stbl, 'stco'), co64 = child(b, stbl, 'co64');
  if (!timescale || !stsd || !stts || !stsc || !stsz || !(stco || co64)) return null;
  const entry = stsd.body + 8;                                  // the first sample entry: size(4) format(4) ...
  if (entry + 36 > stsd.end) return null;
  const format = tag(b, entry + 4);
  if (format === 'alac' || format === 'enca') return null;       // ALAC does not decode in Chromium; encrypted audio never will
  const channels = u16(b, entry + 24) || 2;

  // sample sizes
  const n = u32(b, stsz.body + 8), fixed = u32(b, stsz.body + 4);
  if (!n || n > 20e6) return null;
  const sizes = new Uint32Array(n);
  if (fixed) sizes.fill(fixed); else { if (stsz.body + 12 + n * 4 > stsz.end) return null; for (let i = 0; i < n; i++) sizes[i] = u32(b, stsz.body + 12 + i * 4); }
  // chunk offsets
  const coBox = stco || co64, nc = u32(b, coBox.body + 4), chunk = new Float64Array(nc);
  for (let i = 0; i < nc; i++) chunk[i] = co64 ? u32(b, coBox.body + 8 + i * 8) * 4294967296 + u32(b, coBox.body + 12 + i * 8) : u32(b, coBox.body + 8 + i * 4);
  // sample -> chunk (stsc runs) -> byte offset
  const runs = []; const ns = u32(b, stsc.body + 4);
  for (let i = 0; i < ns; i++) runs.push([u32(b, stsc.body + 8 + i * 12), u32(b, stsc.body + 12 + i * 12)]);
  if (!runs.length) return null;
  const offsets = new Float64Array(n);
  let s = 0;
  for (let r = 0; r < runs.length && s < n; r++) {
    const [first, per] = runs[r], last = r + 1 < runs.length ? runs[r + 1][0] - 1 : nc;
    for (let c = first; c <= last && s < n; c++) {
      let off = chunk[c - 1];
      for (let k = 0; k < per && s < n; k++) { offsets[s] = off; off += sizes[s]; s++; }
    }
  }
  if (s < n) return null;
  // sample -> time (stts runs)
  const starts = new Float64Array(n + 1);
  const ne = u32(b, stts.body + 4); let t = 0, k = 0;
  for (let i = 0; i < ne && k < n; i++) {
    const cnt = u32(b, stts.body + 8 + i * 8), d = u32(b, stts.body + 12 + i * 8);
    for (let j = 0; j < cnt && k < n; j++) { starts[k++] = t; t += d; }
  }
  for (; k < n; k++) starts[k] = t;
  starts[n] = t;
  // edit list: the first media time that is presented (the encoder's priming before it is not played by a whole-file decode either)
  let priming = 0;
  const elst = path(b, trak, 'edts', 'elst');
  if (elst) {
    const ev = b[elst.body], cnt = u32(b, elst.body + 4);
    for (let i = 0, p = elst.body + 8; i < cnt; i++) {
      const mt = ev === 1 ? u32(b, p + 8) * 4294967296 + u32(b, p + 12) : u32(b, p + 4);
      const empty = ev === 1 ? u32(b, p + 8) === 0xFFFFFFFF : mt === 0xFFFFFFFF;
      p += ev === 1 ? 20 : 12;
      if (!empty) { priming = Math.min(mt, t / 2); break; }
    }
  }
  return {
    kind: 'mp4', format, sampleRate: timescale, channels, totalSamples: Math.max(0, t - priming), priming,
    stsd: b.slice(stsd.start, stsd.end), sizes, offsets, starts, n,
  };
}

/** last sample index whose start <= time (0 if none) */
function sampleAt(starts, n, time) {
  let lo = 0, hi = n - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= time) lo = m; else hi = m - 1; }
  return lo;
}

// ── writing a window as a small MP4 ────────────────────────────────────────────────────────────────────────────────────────
function box(type, ...parts) {
  const body = concat(...parts), o = new Uint8Array(8 + body.length), dv = new DataView(o.buffer);
  dv.setUint32(0, o.length); for (let k = 0; k < 4; k++) o[4 + k] = type.charCodeAt(k); o.set(body, 8);
  return o;
}
const be = (...vals) => { const o = new Uint8Array(vals.length * 4), dv = new DataView(o.buffer); vals.forEach((v, i) => dv.setUint32(i * 4, v >>> 0)); return o; };
const MATRIX = be(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);
function windowMp4(info, i0, i1, payload) {
  const count = i1 - i0, ts = info.sampleRate;
  const ttsRuns = [], nominal = Math.round(info.n > 1 ? info.starts[1] - info.starts[0] : info.starts[1]);
  for (let i = i0; i < i1; i++) {
    // the file's last frame may be listed short (the encoder's padding): written whole here, so every decoder plays it whole and the output's end is known
    const d = i === info.n - 1 ? Math.max(nominal, Math.round(info.starts[i + 1] - info.starts[i])) : Math.round(info.starts[i + 1] - info.starts[i]);
    const last = ttsRuns[ttsRuns.length - 1];
    if (last && last[1] === d) last[0]++; else ttsRuns.push([1, d]);
  }
  const dur = Math.min(0xFFFFFFFF, ttsRuns.reduce((a, [c, d]) => a + c * d, 0));
  const ftyp = box('ftyp', new TextEncoder().encode('M4A '), be(0), new TextEncoder().encode('M4A mp42isom'));
  const build = (chunkOffset) => box('moov',
    box('mvhd', be(0, 0, 0, ts, dur, 0x00010000), new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), MATRIX, be(0, 0, 0, 0, 0, 0, 2)),
    box('trak',
      box('tkhd', be(7, 0, 0, 1, 0, dur, 0, 0, 0), new Uint8Array([1, 0, 0, 0]), MATRIX, be(0, 0)),
      box('mdia',
        box('mdhd', be(0, 0, 0, ts, dur), new Uint8Array([0x55, 0xC4, 0, 0])),
        box('hdlr', be(0, 0), new TextEncoder().encode('soun'), be(0, 0, 0), new Uint8Array([0])),
        box('minf',
          box('smhd', be(0, 0)),
          box('dinf', box('dref', be(0, 1), box('url ', be(1)))),
          box('stbl',
            info.stsd,
            box('stts', be(0, ttsRuns.length), ...ttsRuns.map(([c, d]) => be(c, d))),
            box('stsc', be(0, 1, 1, count, 1)),
            box('stsz', be(0, 0, count), be(...info.sizes.subarray(i0, i1))),
            box('stco', be(0, 1, chunkOffset)))))));
  const moovLen = build(0).length;
  const mdatHdr = be(8 + payload.length); const mdat = concat(mdatHdr, new TextEncoder().encode('mdat'));
  return concat(ftyp, build(ftyp.length + moovLen + 8), mdat, payload);
}

/** Read the bytes of samples [i0, i1) back to back (one read for the span when the samples lie together, as they do in an audio-only file). */
async function samplesBytes(reader, info, i0, i1) {
  const total = info.sizes.subarray(i0, i1).reduce((a, x) => a + x, 0);
  const from = info.offsets[i0], to = info.offsets[i1 - 1] + info.sizes[i1 - 1];
  if (to - from === total) return reader.read(from, total);
  const out = new Uint8Array(total); let at = 0;
  if (to - from <= total * 1.5 + 65536) {                     // a little interleaving: one read, then pick the samples out
    const span = await reader.read(from, to - from);
    for (let i = i0; i < i1; i++) { const o = info.offsets[i] - from; out.set(span.subarray(o, o + info.sizes[i]), at); at += info.sizes[i]; }
    return out;
  }
  for (let i = i0; i < i1;) {                                   // scattered: one read per run of neighbouring samples
    let j = i + 1; while (j < i1 && info.offsets[j] === info.offsets[j - 1] + info.sizes[j - 1]) j++;
    const len = info.offsets[j - 1] + info.sizes[j - 1] - info.offsets[i];
    out.set(await reader.read(info.offsets[i], len), at); at += len; i = j;
  }
  return out;
}

export async function locateMp4(reader, info, s, e) {
  const total = info.totalSamples, pr = info.priming;
  s = Math.max(0, Math.min(total, Math.floor(s))); e = Math.max(s, Math.min(total, Math.ceil(e)));
  const want = sampleAt(info.starts, info.n, s + pr);
  const i0 = Math.max(0, want - MP4_LEAD);
  let i1 = sampleAt(info.starts, info.n, e + pr); if (info.starts[i1] < e + pr) i1++;
  i1 = Math.max(want + 1, Math.min(info.n, i1 + (i1 < info.n ? 1 : 0)));
  const payload = await samplesBytes(reader, info, i0, i1);
  const startSample = want === 0 ? 0 : Math.max(0, Math.round(info.starts[want] - pr));
  // the last frame is written whole (windowMp4): the output ends a full frame after its start, past the file's listed end
  const nominal = info.n > 1 ? info.starts[1] - info.starts[0] : info.starts[1];
  const decodedEnd = i1 === info.n ? Math.max(info.starts[i1], info.starts[i1 - 1] + nominal) : info.starts[i1];
  return { bytes: windowMp4(info, i0, i1, payload), startSample, endSample: Math.round(info.starts[i1] - pr), decodedEnd: Math.round(decodedEnd - pr), skipSamples: 0, alignEnd: true };
}

// ── ADTS (.aac) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ADTS_SR = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** An ADTS frame header at b[i]? -> { len, samples, sampleRate, channels, sig } or null */
export function adtsFrameAt(b, i) {
  if (i + 7 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xF6) !== 0xF0) return null;   // sync, layer 0
  const sf = (b[i + 2] >> 2) & 15; if (sf >= ADTS_SR.length) return null;
  const len = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
  const hdr = (b[i + 1] & 1) ? 7 : 9; if (len < hdr) return null;
  const ch = ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6);
  return { len, samples: 1024 * ((b[i + 6] & 3) + 1), sampleRate: ADTS_SR[sf], channels: ch === 7 ? 8 : ch || 2, sig: ((b[i + 1] & 0x0E) << 16) | ((b[i + 2] & 0xFD) << 8) | (b[i + 3] & 0xC0) };
}
/** Whole-file scan (ADTS has no index): every frame's offset and start, so any window is exact. Memory: 12 bytes a frame (~500 KB an hour). */
export async function probeAdts(reader, head) {
  let i = 0;
  if (tag(head, 0).slice(0, 3) === 'ID3') i = 10 + (((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F));
  let first = null;
  for (let k = i; k + 7 < head.length && k < i + 8192; k++) {
    const f = adtsFrameAt(head, k); if (!f) continue;
    const g = adtsFrameAt(head, k + f.len);
    if (g && g.sig === f.sig) { first = { at: k, f }; break; }
  }
  if (!first) return null;
  const est = Math.ceil((reader.size - first.at) / Math.max(64, first.f.len * 0.5)) + 16;
  let offsets = new Float64Array(est), starts = new Float64Array(est + 1), n = 0, t = 0, at = first.at;
  const CH = 1 << 20;
  while (at < reader.size) {
    const b = await reader.read(at, Math.min(CH, reader.size - at)); let k = 0;
    for (;;) {
      const f = adtsFrameAt(b, k);
      if (!f || f.sig !== first.f.sig || k + f.len > b.length) break;
      if (n >= offsets.length) { const o2 = new Float64Array(n * 2), s2 = new Float64Array(n * 2 + 1); o2.set(offsets); s2.set(starts); offsets = o2; starts = s2; }
      offsets[n] = at + k; starts[n] = t; t += f.samples; n++; k += f.len;
    }
    if (k === 0) {                                              // lost sync (junk, a tag at the end): look for the next frame run, else stop
      let r = 1; for (; r + 7 < b.length; r++) { const f = adtsFrameAt(b, r); if (f && f.sig === first.f.sig && adtsFrameAt(b, r + f.len)) break; }
      if (r + 7 >= b.length) break;
      k = r;
    }
    at += k;
    if (b.length < CH && k >= b.length - 7) break;
  }
  if (!n) return null;
  starts[n] = t;
  return { kind: 'adts', sampleRate: first.f.sampleRate, channels: first.f.channels, totalSamples: t, offsets: offsets.slice(0, n), starts: starts.slice(0, n + 1), n, priming: 0 };
}
export async function locateAdts(reader, info, s, e) {
  const total = info.totalSamples;
  s = Math.max(0, Math.min(total, Math.floor(s))); e = Math.max(s, Math.min(total, Math.ceil(e)));
  const want = sampleAt(info.starts, info.n, s), i0 = Math.max(0, want - MP4_LEAD);
  let i1 = sampleAt(info.starts, info.n, e); if (info.starts[i1] < e) i1++;
  i1 = Math.max(want + 1, Math.min(info.n, i1 + (i1 < info.n ? 1 : 0)));
  const from = info.offsets[i0];
  let to;
  if (i1 < info.n) to = info.offsets[i1];
  else { const h = await reader.read(info.offsets[info.n - 1], 16); const f = adtsFrameAt(h, 0); to = info.offsets[info.n - 1] + (f ? f.len : 0); }
  const bytes = await reader.read(from, to - from);
  return { bytes, startSample: want === 0 ? 0 : info.starts[want], endSample: info.starts[i1], skipSamples: 0, alignEnd: true };
}
