// schedule.js — when a listener's call goes on air, and when the station may ring the listener. Pure: time, storage and chance are injected.
//
// Calling in (the listener calls the station): one call waits at a time. It goes on air in the next break (show-runner.js takeCall), and its
// recorded clip is thrown away as soon as the show has used it, or when the call is cancelled or the show stops (createCallQueue).
//
// Getting a call (the station rings the listener; Settings > Radio > "The station may call me", off by default):
//   at most once an hour (RING_GAP_MS between rings, kept across shows), never in the first 10 minutes of a show, not for 20 minutes
//   after the listener called in, and only now and then (a chance per eligible break). Never while the app is in the background, never
//   while the phone is in a call, never while the hosts are silent, never while another call is waiting or on air. No notifications:
//   the ring is only a card in the open app.
//
//   ringVerdict(input) -> { ok, why }          createCallQueue() -> { enqueue, peek, begin, finish, cancel, clear, state }
//   loadCallLog(storage) / saveCallLog(storage, log)

export const CALL_RULES = Object.freeze({
  ringGapMs: 60 * 60 * 1000,       // at most one ring an hour
  firstMinutesMs: 10 * 60 * 1000,  // never in the first 10 minutes of a show
  afterCallInMs: 20 * 60 * 1000,   // the listener just called: the station does not call back for a while
  ringChance: 0.35,                // an eligible break rings this often
  ringTimeoutMs: 25 * 1000,        // an unanswered ring is a missed call
  maxClipSec: 20,                  // the longest clip that goes on air
  maxRecordMs: 20 * 1000,          // recording stops by itself after this
});

export const CALL_STORE = 'runout.radio.call.v1';

/** -> { lastRingAt, lastCallInAt } (ms, or 0). Never throws. */
export function loadCallLog(storage) {
  try {
    const j = JSON.parse(storage.getItem(CALL_STORE));
    const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    if (j && typeof j === 'object') return { lastRingAt: n(j.lastRingAt), lastCallInAt: n(j.lastCallInAt) };
  } catch { /* none */ }
  return { lastRingAt: 0, lastCallInAt: 0 };
}
export function saveCallLog(storage, log) {
  try { storage.setItem(CALL_STORE, JSON.stringify({ lastRingAt: log.lastRingAt || 0, lastCallInAt: log.lastCallInAt || 0 })); return true; } catch { return false; }
}

// A time stamp from the future (the clock was set back) counts as "long ago", so a wrong clock cannot block rings for ever.
const since = (nowMs, at) => (at > 0 && at <= nowMs + 60 * 1000 ? nowMs - at : Infinity);

/**
 * May the station ring now? Pure.
 *   enabled        the listener's "The station may call me" setting
 *   nowMs, showStartMs, log ({ lastRingAt, lastCallInAt })
 *   background     the app is not on screen          inPhoneCall   the phone is in a call
 *   speechOn       the hosts can talk                busy          a call is waiting, on air, or the call sheet is open
 *   roll           a number in [0, 1) (the chance)
 * -> { ok: true } | { ok: false, why }
 */
export function ringVerdict({ enabled, nowMs, showStartMs, log = {}, background = false, inPhoneCall = false, speechOn = true, busy = false, roll = 0, rules = CALL_RULES } = {}) {
  if (!enabled) return { ok: false, why: 'off' };
  if (background) return { ok: false, why: 'background' };
  if (inPhoneCall) return { ok: false, why: 'phone_call' };
  if (!speechOn) return { ok: false, why: 'speech_off' };
  if (busy) return { ok: false, why: 'busy' };
  if (!Number.isFinite(nowMs) || !Number.isFinite(showStartMs) || nowMs - showStartMs < rules.firstMinutesMs) return { ok: false, why: 'too_soon' };
  if (since(nowMs, log.lastRingAt || 0) < rules.ringGapMs) return { ok: false, why: 'rang_recently' };
  if (since(nowMs, log.lastCallInAt || 0) < rules.afterCallInMs) return { ok: false, why: 'called_recently' };
  if (!(roll < rules.ringChance)) return { ok: false, why: 'not_this_time' };
  return { ok: true };
}

/**
 * The one call that waits for the next break. A call is { id, transcript, clip|null, request|null, direction, question? } where
 * clip = { durationSec, play(), dispose() }. Its clip is disposed when it has aired (finish), is cancelled, is replaced, or the show stops (clear).
 */
export function createCallQueue() {
  let queued = null, airing = null;
  const drop = (c) => { try { if (c && c.clip && typeof c.clip.dispose === 'function') c.clip.dispose(); } catch { /* */ } if (c) c.clip = null; };
  return {
    /** Queue a call; a call already waiting is replaced (its clip thrown away). -> { ok, replaced } */
    enqueue(call) {
      if (!call || !call.id) return { ok: false, replaced: false };
      const replaced = !!queued;
      if (queued) drop(queued);
      queued = call;
      return { ok: true, replaced };
    },
    peek: () => queued,
    get airing() { return airing; },
    /** The next break takes the waiting call. -> call | null */
    begin() { if (!queued || airing) return null; airing = queued; queued = null; return airing; },
    /** The call has aired (or failed on air): its clip is deleted. */
    finish(id) { if (airing && (!id || airing.id === id)) { drop(airing); airing = null; return true; } return false; },
    /** The listener cancelled a waiting call. */
    cancel(id) { if (queued && (!id || queued.id === id)) { drop(queued); queued = null; return true; } return false; },
    /** The show stopped: nothing waits, nothing is kept. */
    clear() { drop(queued); drop(airing); queued = null; airing = null; },
    get state() { return airing ? 'airing' : queued ? 'queued' : 'idle'; },
  };
}
