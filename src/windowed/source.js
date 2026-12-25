// source.js — a long audio file as a WINDOWED SOURCE: decode(startFrame, endFrame) -> the PCM of just that part (at the AudioContext rate).
//
//   const src = await openWindowedSource(file, ctx)     null when the file cannot be windowed (WebM, ALAC, a fragmented MP4 ...: the caller says so)
//   src.frames                  logical length at the context rate
//   src.decode(a, b)            -> { start, end, channels: [Float32Array...] }  covering at least [a, b) unless the file ends first
//   src.envelope                Float32Array(1024), filled in as windows are decoded (0.35 until measured); src.onEnvelope() fires after each fill
//   src.close()                 stop background work
//
// Memory is whatever one window needs; nothing else is kept. The AudioBuffer decodeAudioData returns is copied into plain Float32Arrays of the
// window's exact span and then dropped.
import { probe, locate, fileReader, scanMp3, WindowError } from './containers.js';
import { MAX_TRACK_SEC } from './plan.js';

export class WindowedTooLongError extends Error { constructor(m) { super(m || 'too long to load'); this.name = 'TooLongError'; this.tooLong = true; } }
export const ENV_BINS = 1024;

export async function openWindowedSource(file, ctx) {
  const reader = fileReader(file);
  const info = await probe(reader);
  if (!info) return null;
  const ratio = ctx.sampleRate / info.sampleRate;
  const frames0 = Math.round(info.totalSamples * ratio);
  if (frames0 / ctx.sampleRate > MAX_TRACK_SEC) throw new WindowedTooLongError(`too long to load (over ${MAX_TRACK_SEC / 3600} hours)`);
  let closed = false, scanning = null;
  const envelope = new Float32Array(ENV_BINS).fill(0.35), known = new Uint8Array(ENV_BINS);
  let peak = 1e-9; const raw = new Float32Array(ENV_BINS);
  const src = {
    kind: info.kind, frames: frames0, sampleRate: ctx.sampleRate, srcRate: info.sampleRate, channels: info.channels, envelope, onEnvelope: null, info,
    async decode(a, b) {
      if (closed) throw new WindowError('closed');
      const frames = src.frames;
      a = Math.max(0, Math.min(frames, Math.floor(a))); b = Math.max(a + 1, Math.min(frames, Math.ceil(b)));
      if (info.kind === 'mp3' && !info.scanned && scanning) {    // VBR: a far seek waits for the one-time background scan; near the known part we just walk the frames
        const lm = info.landmarks[info.landmarks.length - 1];
        if (Math.floor(a / ratio) > (lm.frame + 20 * 64) * info.spf) await scanning;
      }
      const w = await locate(reader, info, Math.floor(a / ratio), Math.ceil(b / ratio));
      const u = w.bytes; const ab = u.byteOffset === 0 && u.byteLength === u.buffer.byteLength ? u.buffer : u.slice().buffer;
      const buf = await ctx.decodeAudioData(ab);
      let skip, start, len;
      if (w.alignEnd) {     // MP4 / ADTS / Ogg: the output ends at endSample; whatever the decoder primed or dropped at its start sits before startSample
        const end = Math.round(w.endSample * ratio);
        let outStart = Math.round((w.decodedEnd != null ? w.decodedEnd : w.endSample) * ratio) - buf.length;
        if (w.anchor) {     // Ogg's last window: placed by a short decode from the same first page (containers.js: the end trim is the decoder's choice)
          try { const ab = await ctx.decodeAudioData(w.anchor.bytes.slice().buffer); outStart = Math.round(w.anchor.end * ratio) - ab.length; } catch { /* keep the end-aligned guess */ }
        }
        start = Math.max(outStart, Math.round(w.startSample * ratio)); skip = start - outStart; len = Math.max(1, end - start);
      } else { skip = Math.round(w.skipSamples * ratio); start = Math.round(w.startSample * ratio); len = Math.max(1, Math.min(buf.length - skip, Math.round((w.endSample - w.startSample) * ratio))); }
      const channels = [];
      for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c).slice(skip, skip + len));
      fillEnvelope(start, channels, len);
      return { start, end: start + len, channels };
    },
    close() { closed = true; },
  };
  function fillEnvelope(start, channels, len) {
    const binLen = src.frames / ENV_BINS; const L = channels[0], R = channels[1] || null;
    const b0 = Math.ceil(start / binLen), b1 = Math.floor((start + len) / binLen);
    for (let b = b0; b < b1 && b < ENV_BINS; b++) {
      const from = Math.floor(b * binLen) - start, to = Math.min(len, Math.floor((b + 1) * binLen) - start);
      if (from < 0 || to <= from) continue;
      const step = Math.max(1, Math.floor((to - from) / 512)); let sum = 0, n = 0;
      for (let i = from; i < to; i += step) { const s = R ? (L[i] + R[i]) * 0.5 : L[i]; sum += s * s; n++; }
      raw[b] = Math.sqrt(sum / Math.max(1, n)); known[b] = 1; if (raw[b] > peak) peak = raw[b];
    }
    for (let b = 0; b < ENV_BINS; b++) if (known[b]) envelope[b] = Math.pow(raw[b] / peak, 0.6);
    try { src.onEnvelope && src.onEnvelope(); } catch { /* a listener never breaks decoding */ }
  }
  if (info.kind === 'mp3' && !info.scanned) {
    scanning = scanMp3(reader, info, { shouldStop: () => closed }).then(() => { scanning = null; src.frames = Math.round(info.totalSamples * ratio); }, () => { scanning = null; });
  }
  return src;
}
