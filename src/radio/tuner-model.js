// ─────────────────────────────────────────────────────────────────────────────
// tuner-model.js — the Radio tab's analogue tuner, the PURE part (no DOM): the band's scale, where each station sits on it, snapping
// and stepping, the short names printed on the glass and the colour of a station's tile. Browser glue is src/radio/tuner.js.
//
// ONE BAND, TWO SCALES. The strip is a single long scale, FM 87.5–108 MHz first, a short break, then AM 530–1700 kHz, like the
// long dial glass of an old car radio. One needle, one drag, no band switch: the offline shows carry FM numbers (88.3, 91.5 …) and
// AM numbers (1060, 1400), and both kinds are reached by the same finger. Each station is drawn on its own scale at its own number,
// so the readout always says "91.5 FM" or "1060 AM" truthfully.
//
// Positions are "band px": pixels along the strip at scale 1 (FM 120 px per MHz, AM 1.6 px per kHz).
//
// WHO IS ON THE BAND. The offline shows at the numbers their packs print; You Radio at 107.9 and You City at 107.5 (always: without a
// writer they offer "Set up a writer" rather than vanishing); then the user's favourite and recent internet stations, and the directory's
// top stations when online, at spare frequencies: each station's id hashes to a
// preferred slot on an even 0.4 MHz grid (then a 40 kHz AM grid), and a taken slot probes to the next free one. Stations are placed in
// hash order, so the same set of stations always lands in the same places, whatever order favourites and recents come in.
// ─────────────────────────────────────────────────────────────────────────────

export const FM = Object.freeze({ band: 'FM', unit: 'MHz', from: 87.5, to: 108, step: 0.1, ppu: 120, x0: 0 });
export const BAND_GAP_PX = 200;
export const AM = Object.freeze({ band: 'AM', unit: 'kHz', from: 530, to: 1700, step: 10, ppu: 1.6, x0: (108 - 87.5) * 120 + BAND_GAP_PX });
export const SEGMENTS = Object.freeze([FM, AM]);
export const BAND_PX = AM.x0 + (AM.to - AM.from) * AM.ppu;
export const SNAP_PX = 56;            // a drag that ends this close to a station settles on it
export const MAX_BAND_EXTRAS = 48;     // internet stations on the glass (favourites first); the rest stay in the station lists
export const YOU_FREQ = 107.9;          // You Radio
export const YOU_CITY_FREQ = 107.5;     // You City Radio
export const RESERVED = Object.freeze([{ band: 'FM', freq: YOU_FREQ }, { band: 'FM', freq: YOU_CITY_FREQ }]);   // You Radio, You City
export const PRESET_COUNT = 6;
export const KNOB_PX_PER_TURN = 720;    // one full turn of the tuning knob moves the band 720 band px (6 MHz of FM)

const round = (v, step) => Math.round(v / step) * step;
const fix = (v) => Math.round(v * 1000) / 1000;
const segOf = (band) => (band === 'AM' ? AM : FM);

/** A frequency on its own scale -> band px. Out-of-range numbers are clamped to the scale's ends. */
export function freqToPos(band, freq) {
  const s = segOf(band);
  const f = Math.min(s.to, Math.max(s.from, Number(freq)));
  return s.x0 + (f - s.from) * s.ppu;
}

/** band px -> { band, freq } rounded to the scale's step (0.1 MHz / 10 kHz). The break between the scales belongs half to each. */
export function posToFreq(x) {
  const p = clampPos(x);
  const fmEnd = FM.x0 + (FM.to - FM.from) * FM.ppu;
  const s = p <= fmEnd + BAND_GAP_PX / 2 ? FM : AM;
  const raw = s.from + (p - s.x0) / s.ppu;
  return { band: s.band, freq: fix(Math.min(s.to, Math.max(s.from, round(raw, s.step)))) };
}

export const clampPos = (x) => Math.min(BAND_PX, Math.max(0, Number.isFinite(Number(x)) ? Number(x) : 0));

/** "91.5" / "1060" (no unit: the readout prints the band beside it). */
export function formatFreq(band, freq) {
  return band === 'AM' ? String(Math.round(freq)) : (Math.round(freq * 10) / 10).toFixed(1);
}

/** A pack's dial number -> { band, freq }, or null when it is not a broadcast number. 87.5–108 is FM, 520–1710 is AM (kHz). */
export function parseDial(dial) {
  const n = parseFloat(String(dial ?? '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  if (n >= FM.from && n <= FM.to) return { band: 'FM', freq: fix(round(n, FM.step)) };
  if (n >= 520 && n <= 1710) return { band: 'AM', freq: Math.min(AM.to, Math.max(AM.from, Math.round(n))) };
  return null;
}

/** FNV-1a, 32-bit: a stable number for a station key. */
export function hash32(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

const GENERIC = /^(radio|fm|am|the)$/i;
/** The name printed on the glass, the presets and the tiles: the whole name when it fits `max` characters (R8-23: so it reads the same as the
 *  name everywhere else), else without a trailing "Radio" / "FM", else whole words up to `max` ("Blue Moon Radio Network" -> "Blue Moon"). */
export function shortName(name, max = 14) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  if (words.join(' ').length <= max) return words.join(' ');
  let w = words.slice();
  while (w.length > 1 && GENERIC.test(w[w.length - 1])) w.pop();   // "… Radio", "… FM"
  const whole = w.join(' ');
  if (whole.length <= max) return whole;
  let out = '';
  for (const x of w) { const next = out ? out + ' ' + x : x; if (next.length > max) break; out = next; }
  return out || whole.slice(0, max - 1) + '…';
}

/** Hyle palette tokens a station tile is tinted from (no hand-typed colours: every tile is a token mixed into the set's materials). */
export const TILE_TOKENS = Object.freeze([
  '--hy-color-palette-accent-violet', '--hy-color-palette-provenance-native', '--hy-color-palette-provenance-cloud',
  '--hy-color-palette-material-stone', '--hy-color-palette-material-light', '--hy-color-palette-signal-warning',
]);

/** The tile colours for a station (the shelf's generated art): a Hyle token picked by its key, mixed dark enough for light ink. */
export function tileColours(key) {
  const h = hash32(key);
  const a = TILE_TOKENS[h % TILE_TOKENS.length], b = TILE_TOKENS[(h >>> 8) % TILE_TOKENS.length];
  return { token: a, top: `color-mix(in srgb, var(${a}) 30%, var(--hy-control-surface-raised))`, bottom: `color-mix(in srgb, var(${b}) 12%, var(--hy-control-groove))` };
}

/** The canned station object the rest of the app plays and stores (the same shape as catalog.js cannedStation). */
export const offlineStation = (e) => ({ type: 'canned', id: e.id, name: e.name, dial: e.dial, tagline: e.tagline, tags: ['canned', 'pre-written'] });

const keyOf = (s) => (s && typeof s.type === 'string' && s.type && typeof s.id === 'string' && s.id ? `${s.type}|${s.id}` : null);

// spare-frequency grids: even coarse slots first (0.4 MHz, then 40 kHz on AM), then the fine ones (0.2 MHz / 20 kHz) when those fill up
function grid(seg, start, step) { const out = []; for (let f = start; f <= seg.to + 1e-9; f += step) out.push({ band: seg.band, freq: fix(f) }); return out; }
const COARSE = [...grid(FM, 87.7, 0.4), ...grid(AM, 540, 40)];
const FINE = [...grid(FM, 87.7, 0.2), ...grid(AM, 540, 20)];
const COARSE_GAP_PX = 40;
const FINE_GAP_PX = 22;

/**
 * Everything on the band, sorted by position.
 *   offline   stations-index entries ({ id, name, dial, tagline }) — the offline shows, at their own numbers
 *   extras    station objects (favourite / recent internet stations), placed at spare frequencies; `kind` per item via kindOf
 *   you       a You Radio station object (or null), placed at 107.9
 * -> [{ key, kind, band, freq, x, name, short, tagline, station }]
 */
export function placeStations({ offline = [], extras = [], you = null, youCity = null, kindOf = () => 'favourite', max = MAX_BAND_EXTRAS } = {}) {
  const out = [];
  const taken = new Set();
  const add = (st, kind, band, freq, tagline) => {
    const key = keyOf(st); if (!key || taken.has(key)) return false;
    taken.add(key);
    out.push({ key, kind, band, freq, x: freqToPos(band, freq), name: st.name, short: shortName(st.name), tagline: tagline || '', station: st });
    return true;
  };
  const late = [];
  for (const e of offline) {
    if (!e || typeof e.id !== 'string' || !e.name) continue;
    const d = parseDial(e.dial);
    const st = offlineStation(e);
    if (d) add(st, 'offline', d.band, d.freq, e.tagline); else late.push({ st, kind: 'offline', tagline: e.tagline });
  }
  if (you && keyOf(you)) add(you, 'you', 'FM', YOU_FREQ, 'Your own songs, with hosts in between');
  if (youCity && keyOf(youCity)) add(youCity, 'you-city', 'FM', YOU_CITY_FREQ, 'Your city, its weather and your songs');
  const pending = [...late];
  for (const s of extras) { const k = keyOf(s); if (k && !taken.has(k) && !pending.some((p) => keyOf(p.st) === k)) pending.push({ st: s, kind: kindOf(s), tagline: '' }); }
  const capped = pending.slice(0, Math.max(0, max + late.length));
  // hash order: the same SET of stations always lands in the same places
  capped.sort((a, b) => (hash32(keyOf(a.st)) - hash32(keyOf(b.st))) || (keyOf(a.st) < keyOf(b.st) ? -1 : 1));
  const blocked = [...out.map((o) => o.x), ...RESERVED.map((r) => freqToPos(r.band, r.freq))];
  const free = (x, gap) => blocked.every((b) => Math.abs(b - x) >= gap);
  const fmCoarse = COARSE.filter((c) => c.band === 'FM').length;
  for (const p of capped) {
    const h = hash32(keyOf(p.st));
    let slot = null;
    for (const [list, gap, span] of [[COARSE, COARSE_GAP_PX, fmCoarse], [FINE, FINE_GAP_PX, FINE.length]]) {
      const start = h % span;
      for (let i = 0; i < list.length && !slot; i++) { const c = list[(start + i) % list.length]; if (free(freqToPos(c.band, c.freq), gap)) slot = c; }
      if (slot) break;
    }
    if (!slot) continue;   // the glass is full: the station stays in the lists
    if (add(p.st, p.kind, slot.band, slot.freq, p.tagline || describe(p.st))) blocked.push(freqToPos(slot.band, slot.freq));
  }
  return out.sort((a, b) => a.x - b.x || (a.key < b.key ? -1 : 1));
}

function describe(s) {
  const tags = Array.isArray(s.tags) ? s.tags.filter((t) => typeof t === 'string' && t && t !== 'canned' && t !== 'ai').slice(0, 2) : [];
  return [s.country, ...tags].filter((x) => typeof x === 'string' && x.trim()).join(' · ');
}

/**
 * The six preset keys: You Radio and You City first, then favourites, then the offline shows, then whatever else is on the band, each
 * in band order. -> [station | null] of length `count` (null = an empty key).
 */
export function presetStations(stations, count = PRESET_COUNT) {
  const rank = { you: 0, 'you-city': 1, favourite: 2, offline: 3, recent: 4, internet: 5 };
  const picked = [...stations].sort((a, b) => ((rank[a.kind] ?? 9) - (rank[b.kind] ?? 9)) || (a.x - b.x)).slice(0, count);
  return Array.from({ length: count }, (_, i) => picked[i] || null);
}

/** The knob's angle (degrees, 0..360) for a band position: it turns with the band, KNOB_PX_PER_TURN px per turn. */
export function knobAngle(x) {
  const a = (clampPos(x) / KNOB_PX_PER_TURN) * 360;
  return ((a % 360) + 360) % 360;
}

/** The signed change between two pointer angles in degrees, the short way round: (-180, 180]. */
export function angleDelta(from, to) {
  let d = (to - from) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** Band px for a knob turn of `deg` degrees (clockwise = up the band). */
export const knobToPx = (deg) => (deg / 360) * KNOB_PX_PER_TURN;

/** The station a drag that stops at `x` settles on: the nearest within `radius`, else -1. */
export function snapIndex(stations, x, radius = SNAP_PX) {
  let best = -1; let bd = Infinity;
  stations.forEach((s, i) => { const d = Math.abs(s.x - x); if (d < bd) { bd = d; best = i; } });
  return best >= 0 && bd <= radius ? best : -1;
}

/** The nearest station to `x` at any distance (-1 when the band is empty). */
export const nearestIndex = (stations, x) => snapIndex(stations, x, Infinity);

/** The next station strictly to the right (dir > 0) or left (dir < 0) of `x`; -1 at the end of the band. */
export function stepIndex(stations, x, dir) {
  const eps = 0.5;
  if (dir > 0) { for (let i = 0; i < stations.length; i++) if (stations[i].x > x + eps) return i; return -1; }
  for (let i = stations.length - 1; i >= 0; i--) if (stations[i].x < x - eps) return i;
  return -1;
}

/** Which row of the glass each station's name goes on: 0 or 1, alternating where names would collide; -1 = mark only (no room). */
export function labelRows(stations, minPx = 84) {
  const last = [-Infinity, -Infinity];
  return stations.map((s) => {
    for (const r of [0, 1]) if (s.x - last[r] >= minPx) { last[r] = s.x; return r; }
    return -1;
  });
}

/** "91.5 FM, <name>" / "96.3 FM, no station": the slider's aria-valuetext. */
export function valueText(x, station) {
  const f = posToFreq(x);
  const here = station ? { band: station.band, freq: station.freq } : f;
  return `${formatFreq(here.band, here.freq)} ${here.band}, ${station ? station.name : 'no station'}`;
}

/** The ticks of one scale between `from` and `to`: { x, size: 'major' | 'mid' | 'minor', label? }. Every major tick is numbered (FM each
 *  whole MHz, 120 px apart; AM each 100 kHz, 160 px apart), so the glass always shows two or three numbers at regular steps and reads as
 *  a band, not a slider with one number on it (R2-23). */
export function ticks(seg) {
  const out = [];
  if (seg.band === 'FM') {
    for (let k = Math.round(seg.from * 10); k <= Math.round(seg.to * 10); k++) {
      const f = k / 10; const x = seg.x0 + (f - seg.from) * seg.ppu;
      if (k % 10 === 0) out.push({ x, size: 'major', label: String(k / 10) });
      else out.push({ x, size: k % 5 === 0 ? 'mid' : 'minor' });
    }
  } else {
    for (let f = seg.from; f <= seg.to; f += seg.step) {
      const x = seg.x0 + (f - seg.from) * seg.ppu;
      if (f % 100 === 0) out.push({ x, size: 'major', label: String(f) });
      else out.push({ x, size: f % 50 === 0 ? 'mid' : 'minor' });
    }
  }
  return out;
}
