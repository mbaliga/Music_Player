// concentration.js — the volume follows Ebbflow's live concentration reading (docs/EBBFLOW.md). Off until the listener picks a direction.
//
// The rules, in one place:
//   * never above the volume the listener set: this only ever turns the music DOWN from it (a gain of 1 is their own volume);
//   * never below the lowest volume they picked;
//   * slowly: RATE_PER_SEC of the volume a second, so a change is a drift and not an event;
//   * no reading (can't tell, switched off, Ebbflow stopped or gone) means back to their own volume, just as slowly.
// The reading is a guess at effort, so nothing here names, scores, stores or sends it. The phone app only; there is no Ebbflow in a browser.
export const RATE_PER_SEC = 0.025;   // 60% to 100% takes 16 seconds
export const TICK_MS = 1000;
const NONE = Object.freeze({ state: 'unknown', level: null, why: 'missing', sample: false });
const STATES = ['concentrating', 'between', 'resting'];

export function getNowPlugin(win = typeof window !== 'undefined' ? window : null) {
  try {
    const cap = win && win.Capacitor;
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return null;
    return (cap.Plugins && cap.Plugins.RhythmNow) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('RhythmNow') : null);
  } catch { return null; }
}

/** Whatever arrived, as a reading that can be trusted to be one: a known word with a number, or 'unknown'. */
export function cleanReading(r) {
  if (!r || typeof r !== 'object') return NONE;
  const sample = r.sample === true;
  if (STATES.includes(r.state) && Number.isFinite(r.level) && r.level >= 0 && r.level <= 100) return { state: r.state, level: r.level, why: null, sample };
  return { state: 'unknown', level: null, why: typeof r.why === 'string' ? r.why : 'signal', sample };
}

/** The gain a reading asks for: lowest..1, or 1 when there is nothing to go by. mode 'quieter' | 'louder' as concentration deepens. */
export function gainFor(reading, mode, lowestPercent) {
  if (!reading || reading.level == null || (mode !== 'quieter' && mode !== 'louder')) return 1;
  const low = Math.max(0, Math.min(1, Number(lowestPercent) / 100));
  if (!Number.isFinite(low)) return 1;
  const deep = reading.level / 100;
  return low + (1 - low) * (mode === 'louder' ? deep : 1 - deep);
}

/** One step toward `target`, at most RATE_PER_SEC a second. A long gap (a sleeping timer) counts as two seconds, never as a jump. */
export function ease(current, target, seconds) {
  const step = RATE_PER_SEC * Math.max(0, Math.min(2, seconds));
  return Math.abs(target - current) <= step ? target : current + Math.sign(target - current) * step;
}

const WORDS = { concentrating: 'Concentrating', between: 'In between', resting: 'Resting' };
const WHY = {
  missing: 'Ebbflow isn’t on this phone.', not_allowed: 'Switch Runout on in Ebbflow.', off: 'Ebbflow isn’t recording.', untaught: 'Ebbflow hasn’t learned your concentration yet.',
  settling: 'Ebbflow is settling.', signal: 'Can’t tell right now.', stopped: 'Ebbflow stopped.',
};
/** One short line for Settings: what Ebbflow says, and the volume it has the music at. */
export function followText(reading, gain) {
  const says = reading.level == null ? (WHY[reading.why] || WHY.signal) : `${WORDS[reading.state]}.`;
  const vol = reading.level != null || gain < 1 ? ` Music at ${Math.round(gain * 100)}% of your volume.` : '';
  return `${reading.sample ? 'Sample data. ' : ''}${says}${vol}`;
}

/**
 * createFollow({ plugin, mode(), lowest(), apply(gain) }) -> { sync(), openEbbflow(), subscribe(fn), reading, gain, text }
 * Call sync() at the start and whenever one of the two settings changes. apply() gets every new gain; switching off gives 1 at once.
 */
export function createFollow({ plugin = getNowPlugin(), mode = () => 'off', lowest = () => 60, apply = () => {}, now = () => Date.now(), every = (fn, ms) => setInterval(fn, ms), stop = (id) => clearInterval(id) } = {}) {
  let reading = NONE, gain = 1, timer = null, last = 0, listening = false, handle = null;
  const subs = new Set();
  const tell = () => { for (const f of [...subs]) { try { f(); } catch { /* */ } } };
  const put = (g) => { if (g === gain) return; gain = g; try { apply(g); } catch { /* */ } };
  const target = () => (listening ? gainFor(reading, mode(), lowest()) : 1);
  const tick = () => {
    const t = now(), dt = (t - last) / 1000; last = t;
    put(ease(gain, target(), dt));
    if (gain === target()) { stop(timer); timer = null; }
    tell();
  };
  const move = () => { if (timer == null && gain !== target()) { last = now(); timer = every(tick, TICK_MS); } tell(); };
  const api = {
    get reading() { return reading; }, get gain() { return gain; }, get available() { return !!plugin; },
    get text() { return listening ? followText(reading, gain) : ''; },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    sync() {
      const want = !!plugin && mode() !== 'off';
      if (want && !listening) {
        listening = true;
        try {
          if (!handle) handle = Promise.resolve(plugin.addListener('now', (r) => { if (listening) { reading = cleanReading(r); move(); } })).catch(() => {});
          Promise.resolve(plugin.start()).catch(() => {});
        } catch { /* an old build without the plugin */ }
      } else if (!want && listening) {
        listening = false; reading = NONE;
        if (timer != null) { stop(timer); timer = null; }
        try { Promise.resolve(plugin.stop()).catch(() => {}); } catch { /* */ }
        put(1);
      }
      move();
    },
    async openEbbflow() { try { return !!(plugin && (await plugin.openAllow()).opened); } catch { return false; } },
  };
  return api;
}
