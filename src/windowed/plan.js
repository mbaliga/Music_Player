// plan.js — which window of a long track to decode next (PURE: numbers in, a request out).
//
// A long track is held as one ACTIVE window in the audio worklet plus at most one QUEUED neighbour (next or previous), each ~WINDOW_SEC long,
// overlapping their neighbour by 3 x OVERLAP_SEC so the worklet can swap at an exact frame with margin on both sides for interpolation and
// scratching. Resident PCM is therefore bounded: 2 windows (about 2 x 35 MB at 48 kHz stereo) plus one decode in flight.
//
//   active  [s, e)   frames of the window the worklet plays now         queued  { s, e, dir }   a decoded neighbour waiting in the worklet
//   pos     the logical read position, dir  +1 / -1 / 0  the way the record is moving (sign of the rate)
//   all values in frames; sr = the context sample rate
//
// plan(...) -> null | { s, e, role: 'next' | 'prev', swapFwd, swapBack }
// seekPlan(...) -> { kind: 'inside' } | { kind: 'queued' } | { kind: 'decode', s, e }

export const WINDOW_SEC = 90;        // a regular window
export const FIRST_SEC = 30;         // the window decoded first (and after a far seek): short, so the first sound is quick
export const OVERLAP_SEC = 4;
export const MAX_TRACK_SEC = 3 * 3600;   // beyond this a clear "too long" message (docs/WINDOWED.md)

const sec = (sr, x) => Math.round(x * sr);

export function plan({ total, sr, active, queued, pos, dir }) {
  const O = sec(sr, OVERLAP_SEC), W = sec(sr, WINDOW_SEC);
  const len = active.e - active.s;
  const wantNext = active.e < total && pos >= active.s + 0.3 * len && dir >= 0;
  const wantPrev = active.s > 0 && pos <= active.s + 0.35 * len && dir < 0;
  const wantPrevIdle = active.s > 0 && pos <= active.s + 2.5 * O && dir === 0;
  if (wantPrev || (!wantNext && wantPrevIdle)) {
    if (queued && queued.s < active.s) return null;
    const e = active.s + 3 * O, s = Math.max(0, e - W);
    return { s, e, role: 'prev', swapFwd: Infinity, swapBack: active.s + 2 * O };
  }
  if (wantNext) {
    if (queued && queued.e > active.e) return null;
    const s = active.e - 3 * O, e = Math.min(total, s + W);
    return { s, e, role: 'next', swapFwd: active.e - 2 * O, swapBack: -Infinity };
  }
  return null;
}

/** Where does a seek to `target` land relative to the resident windows? */
export function seekPlan({ total, sr, active, queued, target }) {
  const O = sec(sr, OVERLAP_SEC);
  const inside = (w) => !!w && target >= (w.s === 0 ? 0 : w.s + O / 2) && target <= (w.e >= total ? total : w.e - O / 2);
  if (inside(active)) return { kind: 'inside' };
  if (inside(queued)) return { kind: 'queued' };
  const s = Math.max(0, Math.min(total, target) - 2 * O), e = Math.min(total, s + sec(sr, FIRST_SEC));
  return { kind: 'decode', s, e: Math.max(e, Math.min(total, target + O)) };
}
