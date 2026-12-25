// ─────────────────────────────────────────────────────────────────────────────
// track.js — track sources.
//
// v0 ships with ONE hardcoded track (spec §10), but bundling a copyrighted
// audio file is not appropriate, so the default track is synthesized at runtime.
// It is deliberately built with sharp transients (good to scratch) and a clear
// dynamic arc — quiet intro → full section → breakdown — so the envelope
// banding on the groove visibly shows the music's shape (spec §6).
//
// Loading a real local file (drag-drop / picker → decodeAudioData) is also here;
// that is technically a v1 feature but it's a few lines and makes the prototype
// immediately useful for feeling the scrub on real material.
// ─────────────────────────────────────────────────────────────────────────────

/** Returns { channels: [L, R], frames } at the given sample rate. */
export function synthesizeTrack(sampleRate, seconds = 24) {
  const frames = Math.floor(sampleRate * seconds);
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);

  const bpm = 120;
  const beat = 60 / bpm;            // 0.5 s
  const bar = beat * 4;             // 2 s

  // Section gain envelope over the whole track — drives the dynamic arc.
  const sectionGain = (t) => {
    const barIdx = Math.floor(t / bar);
    if (barIdx < 2) return 0.45;     // quiet intro (bass + hat)
    if (barIdx < 6) return 1.0;      // full
    if (barIdx < 8) return 0.35;     // breakdown
    if (barIdx < 10) return 1.0;     // full again
    return 0.7;                      // outro
  };

  // Pentatonic bass + lead motif (semitone offsets from A2 / A3).
  const bassSeq = [0, 0, 7, 5, 3, 3, -2, 0];
  const leadSeq = [12, 15, 19, 15, 12, 10, 7, 12];
  const noteHz = (semisFromA, baseA) => baseA * Math.pow(2, semisFromA / 12);

  for (let i = 0; i < frames; i++) {
    const t = i / sampleRate;
    const g = sectionGain(t);
    const tBeat = t % beat;
    const beatIdx = Math.floor(t / beat);
    const barIdx = Math.floor(t / bar);

    let s = 0;

    // ── Kick: sharp pitched-down thump on every beat (the prime scratch hit) ──
    if (barIdx >= 2) {
      const kEnv = Math.exp(-tBeat * 45);
      const kHz = 120 * Math.exp(-tBeat * 30) + 45;
      s += 0.9 * g * kEnv * Math.sin(TAU * kHz * tBeat);
    }

    // ── Hi-hat: filtered noise burst on the offbeat ──
    const tHalf = (t + beat / 2) % beat;
    if (tHalf < beat) {
      const hEnv = Math.exp(-((t % (beat / 2))) * 90);
      s += 0.18 * g * hEnv * (Math.random() * 2 - 1);
    }

    // ── Bass: short saw note per beat ──
    {
      const n = noteHz(bassSeq[beatIdx % bassSeq.length], 110); // A2 = 110
      const bEnv = Math.exp(-tBeat * 4) * (1 - Math.exp(-tBeat * 200));
      const phase = (t * n) % 1;
      const saw = 2 * phase - 1;
      s += 0.35 * g * bEnv * saw;
    }

    // ── Lead: gentler sine motif, one note per beat, only in full sections ──
    if (g > 0.6) {
      const n = noteHz(leadSeq[beatIdx % leadSeq.length], 220); // A3 = 220
      const lEnv = Math.exp(-tBeat * 2.5) * (1 - Math.exp(-tBeat * 80));
      const vib = 1 + 0.004 * Math.sin(TAU * 5 * t);
      s += 0.22 * g * lEnv * Math.sin(TAU * n * vib * t);
    }

    // Gentle stereo width via a tiny phase offset on the lead-ish content.
    const wob = 0.04 * Math.sin(TAU * 0.3 * t);
    L[i] = clampSample(s * (1 + wob));
    R[i] = clampSample(s * (1 - wob));
  }

  // Soft-clip / normalize pass to keep peaks sane.
  normalizeInPlace(L, R, 0.9);
  return { channels: [L, R], frames, name: 'Demo record' };
}

// ── decoded-size guard ──────────────────────────────────────────────────────────────────────────────────────────────────
// The engine decodes a WHOLE file to Float32 (a 100 MB FLAC is ~500 MB of PCM, plus the engine's packed copy while loading), which on a phone is an
// out-of-memory kill, not an error. The guard estimates the decoded size from the duration BEFORE decoding and refuses with a plain message.
// maxBytes is where a track stops being decoded whole: callers that opt in (allowWindowed) then play it from windows of the file (WAV, FLAC, MP3,
// M4A / AAC, Ogg Vorbis / Opus / FLAC: src/windowed, docs/WINDOWED.md; bounded memory, no length limit below 3 hours). A file that cannot be
// windowed (WebM, a fragmented MP4 ...) above it, and callers that do not opt in, are refused with a reason that names the format.
export const DECODE_LIMITS = { maxBytes: 250e6, preloadBytes: 120e6 };   // whole-decode limit / "do not decode-ahead above this" (tunable; docs/TURNTABLE.md memory)
export const LONG_FORMAT_TEXT = 'this kind of file cannot play past about 10 minutes';   // a long file in a format that cannot be windowed (fits a 70-character note)
export class TooLongError extends Error { constructor(m) { super(m || 'too long to load'); this.name = 'TooLongError'; this.tooLong = true; } }
/** estimated decoded Float32 bytes of a file of `durationSec` at `sampleRate`, `channels` wide (mono stays mono in memory) */
export const decodedBytes = (durationSec, sampleRate, channels = 2) => Math.max(0, durationSec) * sampleRate * channels * 4;

/** Decode a user-picked File into channel Float32Arrays at the ctx rate.
 *  copy:false returns views into the decoded AudioBuffer (no second copy; only for callers that hand the PCM straight to the engine).
 *  durationSec (when the caller knows it) lets the size guard refuse BEFORE the decode. A mono file stays ONE channel (the worklet plays it on both ears). */
export async function loadFile(file, audioContext, { copy = true, durationSec = 0, maxBytes = DECODE_LIMITS.maxBytes, allowWindowed = false } = {}) {
  let dur = Number(durationSec) > 0 ? Number(durationSec) : 0;
  if (!dur) { try { dur = (await (await import('./tags.js')).readFileTags(file)).durationSec || 0; } catch { dur = 0; } }
  const tooBig = dur && decodedBytes(dur, audioContext.sampleRate, 2) > maxBytes && decodedBytes(dur, audioContext.sampleRate, 1) > maxBytes / 2;
  // A long file (or one whose length the tags did not give: a raw .aac, a low-bitrate Opus file is long in few bytes): ask the windowed source,
  // which reads the real length from the container, BEFORE decoding anything (a whole decode that is then refused has already spent the memory).
  if (allowWindowed && (tooBig || (!dur && file.size > 512 * 1024))) {
    const { openWindowedSource } = await import('./windowed/source.js');
    const src = await openWindowedSource(file, audioContext);      // throws a tooLong error above the 3 hour guard; null = a format that cannot be windowed
    if (src && (tooBig || decodedBytes(src.frames / audioContext.sampleRate, audioContext.sampleRate, src.channels) > maxBytes))
      return { windowed: src, channels: null, frames: src.frames, name: file.name.replace(/\.[^.]+$/, '') };
    if (src) src.close();
  }
  if (tooBig) throw new TooLongError(allowWindowed ? LONG_FORMAT_TEXT : undefined);
  let arr = await file.arrayBuffer();
  const buf = await audioContext.decodeAudioData(arr);
  arr = null;   // the encoded bytes are free as soon as the decode returned (decodeAudioData detaches them); do not keep a reference
  if (!dur && decodedBytes(buf.duration, buf.sampleRate, buf.numberOfChannels) > maxBytes) throw new TooLongError();
  const channels = [];
  for (let c = 0; c < buf.numberOfChannels; c++) {
    channels.push(copy ? buf.getChannelData(c).slice() : buf.getChannelData(c));
  }
  return {
    channels,
    frames: buf.length,
    name: file.name.replace(/\.[^.]+$/, ''),
  };
}

const TAU = Math.PI * 2;

function clampSample(x) {
  return x > 1 ? 1 : x < -1 ? -1 : x;
}

function normalizeInPlace(L, R, target) {
  let peak = 1e-9;
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = target / peak;
  if (g >= 1) return;
  for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
}
