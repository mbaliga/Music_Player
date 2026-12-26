// ─────────────────────────────────────────────────────────────────────────────
// flag.js — the `radio.ai` switch, kept only as a developer kill switch.
//
// You Radio and You City are part of the Radio tab: they are always on the tuner, whether or not a writer (Claude, a server, ASOM)
// is set up. Without a writer, You Radio plays the offline templated show and You City offers "Set up a writer". Nothing here hides
// them from the listener any more (review R1-02).
//
// A developer can still turn both station types off for a test, from the console:
//   localStorage.setItem('runout.flag.radio.ai', '0')   (reload to apply; remove the key to turn them back on)
// Any other value, no value at all, and storage that is blocked or throws all mean ON. Turning the types off registers nothing; with
// them on, nothing under src/radio/core or src/radio/offline loads until a You station actually starts.
// The search bridge and the Radio tab import this file, so it has no imports.
// ─────────────────────────────────────────────────────────────────────────────

export const RADIO_AI_FLAG = 'radio.ai';
export const RADIO_AI_STORAGE_KEY = 'runout.flag.radio.ai';
export const RADIO_AI_OFF = '0';

/** false only when a developer explicitly wrote '0'. Default, every other value and every failure: true. */
export function isRadioAiEnabled(storage) {
  try { return !(storage && storage.getItem(RADIO_AI_STORAGE_KEY) === RADIO_AI_OFF); } catch { return true; }
}

/** Dev helper: on removes the key (the default), off writes the kill switch. true when written. */
export function setRadioAiEnabled(storage, on) {
  try {
    if (on) storage.removeItem(RADIO_AI_STORAGE_KEY); else storage.setItem(RADIO_AI_STORAGE_KEY, RADIO_AI_OFF);
    return true;
  } catch { return false; }
}
