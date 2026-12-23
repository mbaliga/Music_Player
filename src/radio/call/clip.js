// clip.js — the caller's recorded clip, made ready for air. Pure DSP on Float32Arrays (no Web Audio here; tests feed synthetic tones).
//
//   processClip({ channels, sampleRate }, opts) -> { samples (mono Float32Array), sampleRate, durationSec, gain, startSec, silent }
//
//   1. mixed to mono (a phone mic is mono anyway)
//   2. trimmed: the silence before the first word and after the last is cut (20 ms windows against a threshold relative to the loudest
//      window), with a short pad either side, and the clip is capped at maxSec (20 s)
//   3. level-matched: the voiced part is brought to about -20 dBFS RMS, so a whisper and a shout sit at the same level under the ducked
//      music, with the gain limited so no peak goes above -1 dBFS and never more than x8 (a near-silent clip is not blown up into hiss)
//   4. 10 ms fades at both ends (no click)
// A clip with nothing in it (no window above the floor) comes back `silent: true`: the show then skips the clip and the host answers the words.

export const CLIP = Object.freeze({ maxSec: 20, targetRms: 0.1, peakCeil: 0.89, maxGain: 8, minGain: 0.25, windowSec: 0.02, padSec: 0.15, fadeSec: 0.01, floor: 0.004, relGate: 0.1 });

export function processClip({ channels, sampleRate } = {}, opts = {}) {
  const o = { ...CLIP, ...opts };
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const chs = (Array.isArray(channels) ? channels : []).filter((c) => c && typeof c.length === 'number' && c.length > 0);
  const n = chs.length ? Math.min(...chs.map((c) => c.length)) : 0;
  const empty = { samples: new Float32Array(0), sampleRate: sr, durationSec: 0, gain: 1, startSec: 0, silent: true };
  if (!n) return empty;
  const mono = new Float32Array(n);
  for (const c of chs) for (let i = 0; i < n; i++) mono[i] += (Number.isFinite(c[i]) ? c[i] : 0) / chs.length;

  const W = Math.max(1, Math.round(o.windowSec * sr));
  const wins = Math.ceil(n / W);
  const rms = new Float32Array(wins);
  let loud = 0;
  for (let w = 0; w < wins; w++) {
    let s = 0; const a = w * W, b = Math.min(n, a + W);
    for (let i = a; i < b; i++) s += mono[i] * mono[i];
    rms[w] = Math.sqrt(s / Math.max(1, b - a));
    if (rms[w] > loud) loud = rms[w];
  }
  if (loud < o.floor) return empty;
  const gate = Math.max(o.floor, loud * o.relGate);
  let first = 0, last = wins - 1;
  while (first < wins && rms[first] < gate) first++;
  while (last > first && rms[last] < gate) last--;
  const pad = Math.round(o.padSec * sr);
  const start = Math.max(0, first * W - pad);
  const end = Math.min(n, Math.min((last + 1) * W + pad, start + Math.round(o.maxSec * sr)));
  const out = mono.slice(start, end);

  // level: the voiced windows only
  let s = 0, k = 0, peak = 0;
  for (let w = Math.floor(start / W); w * W < end; w++) {
    if (rms[w] >= gate) { s += rms[w] * rms[w]; k++; }
  }
  for (let i = 0; i < out.length; i++) { const v = Math.abs(out[i]); if (v > peak) peak = v; }
  const voiced = k ? Math.sqrt(s / k) : loud;
  let gain = o.targetRms / voiced;
  gain = Math.max(o.minGain, Math.min(o.maxGain, gain));
  if (peak * gain > o.peakCeil) gain = o.peakCeil / peak;
  const F = Math.min(Math.round(o.fadeSec * sr), Math.floor(out.length / 2));
  for (let i = 0; i < out.length; i++) {
    let g = gain;
    if (i < F) g *= i / F; else if (i >= out.length - F) g *= (out.length - 1 - i) / F;
    out[i] *= g;
  }
  return { samples: out, sampleRate: sr, durationSec: out.length / sr, gain, startSec: start / sr, silent: false };
}
