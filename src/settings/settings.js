// settings.js — the one place the app's preferences are described, validated, migrated and stored. Pure: storage is injected, every
// access is try/caught, nothing here touches the DOM.
//
// STORAGE. One versioned blob, localStorage['runout.settings.v1'] = { v: 1, ...settings }. Three preferences already had their own keys
// that other modules read directly (the radio flag, the cassette haptics key, the layout key, the old theme key). Those stay in
// step by WRITE-THROUGH ("mirror"): setting one here writes the blob AND the old key. On load the old keys are read back
// ("read-through") so a change made by the old code path (e.g. the radio panel's own AI toggle) is not lost. See LEGACY below.
// (The old turntable layout key runout.layout.v2 is not migrated: the compact/utilitarian/cinematic modes no longer exist.)
//
//   createSettingsStore({ storage }) -> { get(path?), set(path, value), reset(path?), refresh(), subscribe(fn), snapshot() }
//   defaults(), validate(raw), migrate(blob, legacyReader), PATHS, ACCENT_PRESETS (re-exported from theme.js)
import { ACCENT_PRESETS, resolveAccent } from '../theme.js';

export const SETTINGS_KEY = 'runout.settings.v1';
export const SETTINGS_VERSION = 1;
export { ACCENT_PRESETS };

const THEMES = ['dark', 'oled', 'light'];
const MOTION = ['system', 'reduce'];
const RPMS = [33.333, 45, 78];

/** Field table: path -> { type, values?, default, validate(v) -> value|undefined }. Order is the order the Settings page uses. */
export const FIELDS = Object.freeze({
  'appearance.theme':      { type: 'enum', values: THEMES, default: 'dark' },   // fresh installs: the soft dark palette (OLED black and Light stay one tap away; saved choices are kept)
  'appearance.auto':       { type: 'bool', default: false },     // Auto: follow the phone's light / dark setting (Light, or the dark tone below)
  'appearance.darkTone':   { type: 'enum', values: ['dark', 'oled'], default: 'dark' },   // the dark ground Dark and Auto use: soft, or OLED black
  'appearance.accent':     { type: 'accent', default: 'violet' },
  'appearance.reduceMotion': { type: 'enum', values: MOTION, default: 'system' },
  'haptics':               { type: 'bool', default: true },
  'turntable.discSize':    { type: 'enum', values: ['12', '10', '7', '4'], default: '12' },   // the record on the Albums stage (src/turntable/geometry.js DISC_SIZES)
  'playback.defaultRpm':   { type: 'rpm', values: RPMS, default: 33.333 },
  'playback.audiophile':   { type: 'bool', default: false },
  'playback.coverTap':     { type: 'enum', values: ['play', 'open'], default: 'play' },   // tap on an album cover in the library: play it, or just open it
  'playback.shuffle':      { type: 'bool', default: false },
  'playback.repeat':       { type: 'enum', values: ['off', 'all', 'one'], default: 'off' },
  'playback.tapeClicks':   { type: 'bool', default: false },   // a soft click on the cassette deck's keys (mirrored to runout.cassette.clicks, which MixtapeUI reads)
  'lyrics.online':         { type: 'bool', default: true },    // look lyrics up on LRCLIB when a song carries none (title, artist, album and length are sent)
  'context.activity':      { type: 'bool', default: false },   // Right now: live walking pace from the step sensor (asks for Physical activity)
  'context.health':        { type: 'bool', default: false },   // Right now: heart rate + steps from Health Connect (asks Health Connect)
  'context.learn':         { type: 'bool', default: true },    // Right now: measure songs' tempo / energy while the phone charges
  'ebbflow.volume':        { type: 'enum', values: ['off', 'quieter', 'louder'], default: 'off' },   // the volume follows Ebbflow's concentration reading (docs/EBBFLOW.md): off until chosen
  'ebbflow.lowest':        { type: 'enum', values: ['80', '60', '40', '20'], default: '60' },         // never quieter than this share of the listener's own volume
  'privacy.rememberSearches': { type: 'bool', default: true },
});
export const PATHS = Object.freeze(Object.keys(FIELDS));

/** Check one value against its field. Returns the (normalised) value, or undefined when it is not acceptable. Never throws. */
export function checkField(path, v) {
  const f = FIELDS[path];
  if (!f) return undefined;
  try {
    if (f.type === 'enum') return f.values.includes(v) ? v : undefined;
    if (f.type === 'bool') return typeof v === 'boolean' ? v : undefined;
    if (f.type === 'rpm') { const n = Number(v); const hit = typeof v === 'number' || typeof v === 'string' ? f.values.find((x) => Math.abs(x - n) < 0.4) : undefined; return hit; }
    if (f.type === 'accent') { const a = resolveAccent(v); return a ? a.id : undefined; }
  } catch { /* fall through */ }
  return undefined;
}

const getPath = (o, p) => p.split('.').reduce((a, k) => (a && typeof a === 'object' ? a[k] : undefined), o);
function setPath(o, p, v) { const ks = p.split('.'); let a = o; for (let i = 0; i < ks.length - 1; i++) a = a[ks[i]] = a[ks[i]] && typeof a[ks[i]] === 'object' ? a[ks[i]] : {}; a[ks[ks.length - 1]] = v; }

export function defaults() { const o = { v: SETTINGS_VERSION }; for (const p of PATHS) setPath(o, p, FIELDS[p].default); return o; }

/** Any parsed JSON -> a complete, valid settings object (unknown keys dropped, bad values -> defaults). */
export function validate(raw) {
  const out = defaults();
  if (!raw || typeof raw !== 'object') return out;
  for (const p of PATHS) { const v = checkField(p, getPath(raw, p)); if (v !== undefined) setPath(out, p, v); }
  // a blob from before the dark tone was its own setting: the tone is the dark theme it chose
  if (checkField('appearance.darkTone', getPath(raw, 'appearance.darkTone')) === undefined && out.appearance.theme !== 'light') out.appearance.darkTone = out.appearance.theme;
  return out;
}

// ── the four keys other modules still read ──────────────────────────────────────────────────────────────────────────────
// read(raw, current) -> value | undefined (undefined = nothing to import); write(value) -> string | null (null = remove the key)
const modeOf = (t) => (t === 'light' ? 'light' : 'dark');
export const LEGACY = Object.freeze([
  { path: 'appearance.theme', key: 'runout.theme',
    read: (raw, cur, ctx) => (raw === 'light' ? 'light' : raw === 'dark' ? (ctx && ctx.hadBlob && modeOf(cur) === 'dark' ? cur : 'oled') : undefined),   // an old 'dark' was the OLED black palette (kept for people who chose it before the soft Dark default)
    write: (v) => modeOf(v) },
  { path: 'haptics', key: 'runout.cassette.haptics', read: (raw) => (raw === '1' ? true : raw === '0' ? false : undefined), write: (v) => (v ? '1' : '0') },
  { path: 'playback.tapeClicks', key: 'runout.cassette.clicks', read: (raw) => (raw === '1' ? true : raw === '0' ? false : undefined), write: (v) => (v ? '1' : '0') },
]);

const safeGet = (st, k) => { try { return st ? st.getItem(k) : null; } catch { return null; } };
const safeSet = (st, k, v) => { try { if (!st) return false; if (v === null) st.removeItem(k); else st.setItem(k, v); return true; } catch { return false; } };

/** Parse the stored blob. null when absent / unreadable / a different version (then migration starts from defaults + old keys). */
export function parseBlob(text) {
  try {
    if (typeof text !== 'string' || !text || text.length > 20000) return null;
    const o = JSON.parse(text);
    return o && typeof o === 'object' && o.v === SETTINGS_VERSION ? o : null;
  } catch { return null; }
}

/** blob (or null) + a reader for the old keys -> { settings, changed } where changed lists paths imported from old keys. */
export function migrate(blob, readLegacy) {
  const settings = validate(blob);
  const changed = [];
  for (const l of LEGACY) {
    let raw = null; try { raw = readLegacy(l.key); } catch { raw = null; }
    const cur = getPath(settings, l.path);
    let v = l.read(raw, cur, { hadBlob: !!blob });
    if (v === undefined) continue;
    v = checkField(l.path, v);
    if (v === undefined || v === cur) continue;
    setPath(settings, l.path, v); changed.push(l.path);
  }
  return { settings, changed };
}

export function createSettingsStore({ storage = null, onWriteError = null } = {}) {
  const subs = new Set();
  const read = () => {
    const blob = parseBlob(safeGet(storage, SETTINGS_KEY));
    const { settings } = migrate(blob, (k) => safeGet(storage, k));
    return { settings, had: !!blob };
  };
  let { settings, had } = read();
  // a write that did not land (storage full / blocked): the change still applies for this session, but it must not look remembered
  const failed = () => { try { onWriteError && onWriteError(); } catch { /* */ } };
  const persist = (quiet = false) => { const ok = safeSet(storage, SETTINGS_KEY, JSON.stringify(settings)); if (!ok && storage && !quiet) failed(); return ok; };
  const mirror = (path) => { const l = LEGACY.find((x) => x.path === path); if (l) safeSet(storage, l.key, l.write(getPath(settings, path))); };
  const emit = (path) => { for (const f of [...subs]) { try { f(settings, path); } catch (e) { try { console.error('settings subscriber', e); } catch { /* */ } } } };
  // first run (or a blob from a newer/older version): write what we resolved so the next load is a plain read
  if (!had) { persist(true); for (const l of LEGACY) mirror(l.path); }

  const api = {
    /** The whole settings object (a copy), or one value by path. */
    get(path) { return path ? getPath(settings, path) : JSON.parse(JSON.stringify(settings)); },
    snapshot() { return JSON.parse(JSON.stringify(settings)); },
    /** Validate + store + mirror + notify. Returns true when the value was accepted. */
    set(path, value) {
      const v = checkField(path, value);
      if (v === undefined) return false;
      if (getPath(settings, path) === v) return true;
      setPath(settings, path, v);
      // the theme and the dark tone stay in step: choosing Dark or OLED black is also the tone Auto and the sun/moon switch come back to;
      // choosing a tone while a dark theme shows changes what shows
      if (path === 'appearance.theme' && v !== 'light') settings.appearance.darkTone = v;
      if (path === 'appearance.darkTone' && settings.appearance.theme !== 'light') settings.appearance.theme = v;
      persist(); mirror(path); emit(path);
      return true;
    },
    reset(path) {
      const paths = path ? [path] : PATHS;
      for (const p of paths) if (FIELDS[p]) { setPath(settings, p, FIELDS[p].default); mirror(p); }
      persist(); emit(path || '*');
    },
    /** Re-read the old keys (call when the Settings page opens): a change made by old code paths shows up. */
    refresh() {
      const r = read();
      const changed = PATHS.filter((p) => getPath(r.settings, p) !== getPath(settings, p));
      if (changed.length) { settings = r.settings; persist(); for (const p of changed) emit(p); }
      return changed;
    },
    subscribe(fn) { if (typeof fn !== 'function') return () => {}; subs.add(fn); return () => subs.delete(fn); },
  };
  return api;
}
