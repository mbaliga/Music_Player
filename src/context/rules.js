// rules.js — "Right now": what the phone and the body say, turned into what to play next. Pure and deterministic given its inputs (the
// random source is injected), so every rule is tested and the reason shown to the listener is exactly the rule that fired.
//
// snapshot (src/context/signals.js) = {
//   now: epoch ms, battery: { level 0..1, charging } | null, output: 'headphones' | 'bluetooth' | 'speaker' | null,
//   cadence: steps a minute | null (live, from the phone's step sensor or motion), heartRate: { bpm, ageSec } | null (Health Connect),
//   stepsToday: number | null (Health Connect), motion: 'still' | 'moving' | null
// }
// target = { energy 0..1, bpm: { center, tol } | null, maxSec | null, reasons: [string], label: string }
// features (src/context/features.js) per track id = { bpm, conf, energy, guessed? }

export const HR_REST = 62, HR_MAX = 190;
export const HR_FRESH_SEC = 15 * 60;            // Health Connect samples arrive from a watch every few minutes; older than 15 min is not "now"

export function daypart(ms) {
  const h = new Date(ms).getHours();
  if (h >= 5 && h < 10) return 'morning';
  if (h >= 10 && h < 17) return 'day';
  if (h >= 17 && h < 22) return 'evening';
  return 'night';
}
const DAYPART_ENERGY = { morning: 0.55, day: 0.6, evening: 0.45, night: 0.25 };
const DAYPART_WORD = { morning: 'Morning', day: 'Daytime', evening: 'Evening', night: 'Late night' };

/** cadence (steps a minute) -> 'still' | 'walking' | 'running' */
export function activityOf(cadence) {
  if (!(cadence > 40)) return 'still';
  return cadence >= 140 ? 'running' : 'walking';
}

export function targetFor(s = {}) {
  const now = Number.isFinite(s.now) ? s.now : Date.now();
  const part = daypart(now);
  const reasons = [];
  let energy = DAYPART_ENERGY[part];
  let bpm = null, maxSec = null;
  reasons.push(DAYPART_WORD[part]);

  const act = activityOf(s.cadence);
  if (act === 'walking') { energy = Math.max(energy, 0.62); bpm = { center: Math.round(s.cadence), tol: 8 }; reasons.push(`walking, ${Math.round(s.cadence)} steps a minute`); }
  else if (act === 'running') { energy = Math.max(energy, 0.88); bpm = { center: Math.round(s.cadence), tol: 10 }; reasons.push(`running, ${Math.round(s.cadence)} steps a minute`); }

  const hr = s.heartRate;
  if (hr && hr.bpm > 30 && hr.bpm < 230 && hr.ageSec >= 0 && hr.ageSec <= HR_FRESH_SEC) {
    const zone = Math.max(0, Math.min(1, (hr.bpm - HR_REST) / (HR_MAX - HR_REST)));
    if (zone > 0.45) { energy = Math.max(energy, 0.5 + zone * 0.5); reasons.push(`heart rate ${Math.round(hr.bpm)}`); }
    else if (act === 'still' && zone < 0.15) { energy = Math.min(energy, 0.4); reasons.push(`resting heart rate ${Math.round(hr.bpm)}`); }
  }

  if (s.battery && !s.battery.charging && s.battery.level <= 0.2) { maxSec = 300; reasons.push(`battery at ${Math.round(s.battery.level * 100)} %, shorter songs`); }
  if (s.battery && s.battery.charging && act === 'still' && part === 'night') { energy = Math.min(energy, 0.2); reasons.push('charging overnight'); }
  if (s.output === 'speaker' && part === 'night' && act === 'still') { energy = Math.max(0, energy - 0.1); reasons.push('on the speaker'); }
  if (s.output === 'headphones' || s.output === 'bluetooth') reasons.push(s.output === 'bluetooth' ? 'Bluetooth' : 'headphones');
  if (Number.isFinite(s.stepsToday) && s.stepsToday >= 10000 && act === 'still' && part !== 'morning') { energy = Math.min(energy, 0.45); reasons.push(`${Math.round(s.stepsToday).toLocaleString('en')} steps today`); }

  energy = Math.round(Math.max(0, Math.min(1, energy)) * 100) / 100;
  const label = reasons.length > 1 ? `${reasons[0]} · ${reasons.slice(1).join(' · ')}` : reasons[0];
  return { energy, bpm, maxSec, reasons, label, activity: act };
}

/** distance from a track's tempo to the target, allowing half and double time (a 60 bpm song walks fine at 120 steps) */
export function bpmDistance(trackBpm, target) {
  if (!target || !(trackBpm > 0)) return null;
  let best = Infinity;
  for (const k of [0.5, 1, 2]) best = Math.min(best, Math.abs(trackBpm * k - target.center));
  return best;
}

/** higher is better; null features are scored on energy alone with a penalty (we do not know) */
export function scoreTrack(track, f, target) {
  let s = 0;
  if (f && Number.isFinite(f.energy)) s -= Math.abs(f.energy - target.energy) * (f.guessed ? 1.2 : 2);
  else s -= 0.9;
  if (target.bpm) {
    const d = f && f.conf >= 0.15 ? bpmDistance(f.bpm, target.bpm) : null;
    if (d == null) s -= 0.6;
    else s -= Math.max(0, d - target.bpm.tol) / 20 - (d <= target.bpm.tol ? 0.3 : 0);
  }
  const dur = Number(track.durationSec) || 0;
  if (target.maxSec && dur > target.maxSec) s -= 0.8 + (dur - target.maxSec) / 600;
  return s;
}

/**
 * Pick n songs for the target: the best scores (with a little jitter, so "Right now" is never the same list twice), the same artist
 * is kept two songs apart where possible, and `exclude` ids (just played) are skipped. rand: () => 0..1.
 */
export function pickQueue(tracks, featuresOf, target, { n = 8, exclude = new Set(), rand = Math.random } = {}) {
  const pool = (tracks || []).filter((t) => t && t.file && t.id != null && !exclude.has(t.id));
  if (!pool.length) return [];
  const scored = pool.map((t) => ({ t, s: scoreTrack(t, featuresOf(t), target) + rand() * 0.3 }));   // the jitter keeps it from being the same list twice
  scored.sort((a, b) => b.s - a.s);
  const top = scored.slice(0, Math.max(n * 3, 12));
  const out = [], recent = [];
  const rest = top.slice();
  while (out.length < n && rest.length) {
    let k = rest.findIndex((x) => !recent.includes(String(x.t.artist || '').toLowerCase()));
    if (k < 0) k = 0;
    const [x] = rest.splice(k, 1);
    out.push(x.t);
    recent.push(String(x.t.artist || '').toLowerCase()); if (recent.length > 2) recent.shift();
  }
  return out;
}

/** has the situation changed enough to re-pick the songs that have not started? */
export function targetChanged(a, b) {
  if (!a || !b) return true;
  if (a.activity !== b.activity) return true;
  if (Math.abs(a.energy - b.energy) >= 0.2) return true;
  if (a.bpm && b.bpm && Math.abs(a.bpm.center - b.bpm.center) > 12) return true;
  return !!a.maxSec !== !!b.maxSec;
}

// ── saying how Right now learns (R1-39) ──────────────────────────────────────────────────────────────────────────────────────────────────
/** The plain account the Right now card gives of where tempo and energy come from, so early picks that lean on genre are not a surprise. */
export const LEARNING_NOTE = 'Right now learns each song\u2019s tempo and energy from the songs you have already played, and, if you allow it, '
  + 'while the phone charges with Runout open. Until it has measured a song it guesses from the song\u2019s genre, so the first picks lean on genre.';
/** How many of the library's playable songs have measured (not guessed) tempo and energy. store: { has(id) }. */
export function learnedCount(tracks, store) {
  let n = 0, of = 0;
  for (const t of tracks || []) { if (!t || !t.file) continue; of++; if (store && store.has(t.id)) n++; }
  return { learned: n, of };
}
/** The note shown when a Right now queue starts: the moment's label, and while fewer than a fifth of the songs are measured, that the
 *  picks lean on genre for now. */
export function startNote(target, { learned = 0, of = 0 } = {}) {
  const base = `Right now: ${(target && target.label) || 'for this moment'}`;
  return of > 0 && learned < of * 0.2 ? `${base}. Still learning your songs, so these picks lean on genre.` : base;
}

// ── the listener's nudge (R2-25): "Calmer" / "More energy" on the Right now card shift the moment's target ─────────────────────────────
export const NUDGE_STEP = 0.15, NUDGE_MAX = 2;
/** -NUDGE_MAX .. NUDGE_MAX, whole steps */
export const clampNudge = (n) => Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, Math.round(Number(n) || 0)));
/** The target with the listener's nudge applied: energy moves a step per nudge (a walking or running pace keeps its tempo), and the
 *  reasons say so, so the card and the note name it. nudge 0 returns the target as it is. */
export function nudgeTarget(target, nudge) {
  const n = clampNudge(nudge);
  if (!target || !n) return target;
  const energy = Math.round(Math.max(0, Math.min(1, target.energy + n * NUDGE_STEP)) * 100) / 100;
  const word = n < 0 ? (n === -1 ? 'a little calmer' : 'calmer') : (n === 1 ? 'a little more energy' : 'more energy');
  const reasons = [...(target.reasons || []), `you asked for ${word}`];
  const label = reasons.length > 1 ? `${reasons[0]} · ${reasons.slice(1).join(' · ')}` : reasons[0];
  return { ...target, energy, reasons, label, nudge: n };
}
