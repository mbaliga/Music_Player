// ogg.js — windows of a long Ogg file: Vorbis (.ogg), Opus (.opus) and FLAC in Ogg (.oga).
//
// An Ogg stream is a run of pages; each page says (granule position) how many samples are complete once its last finished packet is decoded. A
// window is the stream's header pages (the decoder's setup, copied as they are) followed by a run of whole audio pages from the middle of the file:
// it starts on a page that opens with a fresh packet and ends on a page that closes its last packet, so the decoder only ever sees whole packets.
//
// END-ALIGNED like mp4.js (`alignEnd: true`): the first packet of a window decodes to little or nothing (Vorbis needs the packet before it, Opus
// throws away its pre-skip and wants ~80 ms to settle), but the output always ends exactly at the last page's granule position. source.js reads the
// output's start from its length. The window starts at least LEAD_SEC before the asked start so the settling never reaches the played part.
//
// PURE: a `reader` = { size, read(offset, length) -> Promise<Uint8Array> }. Positions are in the stream's own rate (48 kHz for Opus), counted from
// the first presented sample (Opus pre-skip taken off).

const le32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 16777216;
const le16 = (b, i) => b[i] | (b[i + 1] << 8);
const be16 = (b, i) => (b[i] << 8) | b[i + 1];
const concat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const isCapture = (b, i) => b[i] === 0x4F && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53;   // "OggS"

export const OGG_LEAD_SEC = 0.25;
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04C11DB7) >>> 0 : (r << 1) >>> 0; t[i] = r >>> 0; } return t; })();
function pageCrc(b, i, len) {
  let c = 0;
  for (let k = 0; k < len; k++) { const x = (k >= 22 && k < 26) ? 0 : b[i + k]; c = ((c << 8) ^ CRC[((c >>> 24) ^ x) & 0xFF]) >>> 0; }
  return c >>> 0;
}

/** A complete, checksummed page at b[i]? -> { len, granule (-1 = none), serial, cont, bos, eos, lastOpen, packets } or null. 'short' = it runs past b. */
export function oggPageAt(b, i) {
  if (i + 27 > b.length) return isCapture(b, i) || i + 4 > b.length ? 'short' : null;
  if (!isCapture(b, i) || b[i + 4] !== 0) return null;
  const nseg = b[i + 26]; if (i + 27 + nseg > b.length) return 'short';
  let body = 0, packets = 0;
  for (let k = 0; k < nseg; k++) { const l = b[i + 27 + k]; body += l; if (l < 255) packets++; }
  const len = 27 + nseg + body; if (i + len > b.length) return 'short';
  if (pageCrc(b, i, len) !== le32(b, i + 22)) return null;
  const lo = le32(b, i + 6), hi = le32(b, i + 10);
  const granule = (lo === 0xFFFFFFFF && hi === 0xFFFFFFFF) ? -1 : hi * 4294967296 + lo;
  const flags = b[i + 5];
  return { len, granule, serial: le32(b, i + 14), cont: !!(flags & 1), bos: !!(flags & 2), eos: !!(flags & 4), lastOpen: nseg > 0 && b[i + 27 + nseg - 1] === 255, packets, nseg };
}

/** A reader with a small block cache: page walks make many small reads close together. */
function blocks(reader, size = 256 * 1024) {
  const cache = new Map();
  const get = async (k) => {
    if (!cache.has(k)) { if (cache.size > 24) cache.delete(cache.keys().next().value); cache.set(k, reader.read(k * size, Math.min(size, reader.size - k * size))); }
    return cache.get(k);
  };
  return {
    size: reader.size,
    async read(off, len) {
      len = Math.max(0, Math.min(len, reader.size - off)); if (len <= 0) return new Uint8Array(0);
      const k0 = Math.floor(off / size), k1 = Math.floor((off + len - 1) / size);
      if (k0 === k1) { const b = await get(k0); return b.subarray(off - k0 * size, off - k0 * size + len); }
      if (len > size * 4) return reader.read(off, len);
      const parts = []; for (let k = k0; k <= k1; k++) parts.push(await get(k));
      const all = concat(...parts); return all.subarray(off - k0 * size, off - k0 * size + len);
    },
  };
}

/** The first page of `serial` at or after byte `off` -> page with .offset, or null at the end of the file. */
async function pageFrom(rd, info, off) {
  for (let at = Math.max(off, info.audioStart); at < rd.size;) {
    const b = await rd.read(at, Math.min(65536 + 27 + 255, rd.size - at));
    let i = 0;
    for (; i + 4 <= b.length; i++) {
      if (!isCapture(b, i)) continue;
      let p = oggPageAt(b, i);
      if (p === 'short') { const full = await rd.read(at + i, 65307); p = oggPageAt(full, 0); if (p === 'short') p = null; }
      if (p && p.serial === info.serial) return { ...p, offset: at + i };
      if (p) { i += p.len - 1; }
    }
    if (b.length < 4) return null;
    at += Math.max(1, i - 3);
  }
  return null;
}

export async function probeOgg(reader, head) {
  if (!isCapture(head, 0)) return null;
  const p0 = oggPageAt(head, 0);
  if (!p0 || p0 === 'short' || !p0.bos || p0.nseg < 1) return null;
  const pk = 27 + p0.nseg;            // the first packet starts the first page's body (an ID header always fits one page)
  const id = head.subarray(pk, pk + Math.min(64, p0.len - pk));
  const txt = (a, n) => String.fromCharCode(...id.subarray(a, a + n));
  let codec, sampleRate, channels, headerPackets, granuleOffset = 0;
  if (txt(0, 8) === 'OpusHead') { codec = 'opus'; sampleRate = 48000; channels = id[9]; granuleOffset = le16(id, 10); headerPackets = 2; }
  else if (id[0] === 1 && txt(1, 6) === 'vorbis') { codec = 'vorbis'; channels = id[11]; sampleRate = le32(id, 12); headerPackets = 3; }
  else if (id[0] === 0x7F && txt(1, 4) === 'FLAC' && txt(9, 4) === 'fLaC') {
    codec = 'flac'; const si = 13 + 4; sampleRate = (id[si + 10] << 12) | (id[si + 11] << 4) | (id[si + 12] >> 4); channels = ((id[si + 12] >> 1) & 7) + 1;
    headerPackets = 1 + be16(id, 7); if (headerPackets === 1) return null;   // "unknown number of header packets": not worth guessing
  } else return null;
  if (!sampleRate || !channels) return null;
  const info = { kind: 'ogg', codec, sampleRate, channels, serial: p0.serial, granuleOffset, audioStart: 0, landmarks: [] };
  // the header pages: every page up to the one that completes the last header packet
  const rd = blocks(reader);
  let at = 0, done = 0;
  for (let guard = 0; guard < 4096 && done < headerPackets; guard++) {
    const p = await pageFrom(rd, info, at);
    if (!p) return null;
    done += p.packets; at = p.offset + p.len;
    if (done >= headerPackets && p.lastOpen) return null;          // an audio packet sharing the last header page: not a layout we window
  }
  info.audioStart = at;
  // the length: the last page of this stream (a chained file, whose last page belongs to another stream, is not windowed)
  let last = null;
  for (let back = 65536; back <= 1 << 22 && !last; back *= 4) {
    const from = Math.max(info.audioStart, reader.size - back);
    const b = await reader.read(from, reader.size - from);
    for (let i = b.length - 27; i >= 0; i--) {
      if (!isCapture(b, i)) continue;
      const p = oggPageAt(b, i);
      if (p && p !== 'short' && p.granule >= 0) { if (p.serial !== info.serial) return null; last = p; break; }
    }
    if (from === info.audioStart) break;
  }
  if (!last) return null;
  info.totalSamples = Math.max(0, last.granule - granuleOffset);
  if (!info.totalSamples) return null;
  info.headerBytes = await reader.read(0, info.audioStart);
  return info;
}

/** Pages from the one at `off` on, while `keep(page)` says so (each with .offset). */
async function walk(rd, info, off, keep) {
  let p = await pageFrom(rd, info, off);
  while (p && keep(p)) { const next = await pageFrom(rd, info, p.offset + p.len); p = next; }
  return p;
}

/** The byte offset of a page at or before the one where granule `g` is reached (bisection on the file, landmarks reused). */
async function bisect(rd, info, g) {
  let lo = info.audioStart, hi = rd.size;
  for (const m of info.landmarks) { if (m.granule <= g && m.offset > lo) lo = m.offset; if (m.granule > g && m.offset < hi) hi = m.offset; }
  while (hi - lo > 256 * 1024) {
    const mid = Math.floor((lo + hi) / 2);
    let p = await pageFrom(rd, info, mid);
    while (p && p.granule < 0 && p.offset < hi) p = await pageFrom(rd, info, p.offset + p.len);
    if (!p || p.offset >= hi) { hi = mid; continue; }
    if (info.landmarks.length < 512) info.landmarks.push({ offset: p.offset, granule: p.granule });
    if (p.granule > g) hi = mid; else lo = p.offset;
  }
  return lo;
}

export async function locateOgg(reader, info, s, e) {
  const total = info.totalSamples, go = info.granuleOffset;
  s = Math.max(0, Math.min(total, Math.floor(s))); e = Math.max(s, Math.min(total, Math.ceil(e)));
  const rd = blocks(reader);
  const lead = Math.round(OGG_LEAD_SEC * info.sampleRate);
  // start: the last page that opens with a fresh packet and whose stream position (the granule before it) is at or before s - lead
  const target = s - lead + go;
  let start = null, startPos = 0;
  if (s - lead > 0) {
    const lo = await bisect(rd, info, target);
    let prev = lo === info.audioStart ? 0 : null;
    await walk(rd, info, lo, (p) => {
      if (!p.cont && prev !== null && prev <= target) { start = p; startPos = prev; }
      if (p.granule >= 0) { if (p.granule > target && start) return false; prev = p.granule; }
      return true;
    });
  }
  if (!start) { start = await pageFrom(rd, info, info.audioStart); startPos = 0; }
  if (!start) throw new Error('no Ogg page found');
  // end: the first page at or past e whose last packet ends on it (the next page does not continue it)
  let endPage = null;
  const eg = e + go;
  const from = eg - start.granule > info.sampleRate * 20 ? Math.max(start.offset, await bisect(rd, info, eg - info.sampleRate)) : start.offset;
  let held = null;
  await walk(rd, info, from, (p) => {
    if (held && !p.cont) { endPage = held; return false; }
    held = null;
    if (p.granule >= 0 && p.granule >= eg && !p.lastOpen) held = p;
    return true;
  });
  if (!endPage) {     // ran to the end of the file: the last page of the stream
    const lp = held || (await (async () => { let last = null; await walk(rd, info, from, (p) => { if (p.granule >= 0 && !p.lastOpen) last = p; return true; }); return last; })());
    endPage = lp;
  }
  if (!endPage || endPage.offset < start.offset) throw new Error('no Ogg page ends the window');
  const body = await reader.read(start.offset, endPage.offset + endPage.len - start.offset);
  const first = start.offset === info.audioStart;
  const out = {
    bytes: concat(info.headerBytes, body),
    startSample: first ? 0 : Math.max(0, Math.min(s, startPos - go + lead)),
    endSample: Math.min(total, endPage.granule - go),
    skipSamples: 0, alignEnd: true,
  };
  // The stream's LAST page may end short of its packets (the end trim in its granule), and decoders differ on applying it (Chromium trims Opus, not
  // Vorbis). So the final window is placed by an ANCHOR: a short decode from the same first page to an inner page, whose end is exact. Both decodes
  // start alike, so the long one starts where the short one does.
  const final = endPage.eos || endPage.granule - go >= total;
  if (final && !first) {
    let anchor = null;
    await walk(rd, info, start.offset, (p) => {
      if (p.offset > start.offset && p.granule >= 0 && !p.lastOpen && p.offset < endPage.offset && p.granule - startPos >= info.sampleRate) { anchor = p; return false; }
      return p.offset < endPage.offset;
    });
    if (anchor) out.anchor = { bytes: concat(info.headerBytes, body.subarray(0, anchor.offset + anchor.len - start.offset)), end: anchor.granule - go };
  }
  return out;
}
