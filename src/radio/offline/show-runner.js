// ─────────────────────────────────────────────────────────────────────────────
// show-runner.js — the live show for the offline You station.
//
// This is the P2 "show runner" the core README describes, in its offline form: the same pipeline
//   Context -> Director -> repairRundown -> ShowClock -> song-select -> Writer -> verifyScript -> Voice
// with adapters injected, but driven by the REAL clock and by what the audio engine reports, because system
// speech is live (see voice.js): there is no pre-rendered timeline to schedule, only moments to trigger from.
//
//   songs     decoded one at a time and handed to the engine with the gapless prepareNext/joinNext path; queue.js
//             (the same pure policy the mixtapes use) decides when to preload (40 s before the end), whether memory
//             allows it (never more than two decoded tracks), and when to join. A bad file is skipped silently.
//   talk      every break is written when its song starts, VERIFIED, and verified AGAIN at air time (stale facts,
//             regenerate once, else a canned fact-free link). Placement:
//               talk-over-intro / sign-on  at the start of the song (cue-planned by core planTalkOverIntro when the
//                                          intro cue is confident, else straight away, ducked)
//               every other break          over the previous song's outro, timed to end ~2 s before the join
//             Speech failing for any reason skips that break silently; 3 in a row switches the hosts off (music only).
//   ducking   the music bus is ducked from the moment speak() is called until the voice ends/fails/is cancelled
//             (ducking.js), so the music is back on every exit path.
//   never dead air: music is always playing; a song that will not decode is replaced by the next pick; after 5 in a
//             row the show stops with a plain message instead of idling silently.
//   calls     a listener's call (src/radio/call) waits for the next break: a "we have a caller" line, the caller's own clip, the host's
//             answer (the writer gets the transcript only, never the audio), then the song: a request that matched the library is
//             queued as the next song. The clip is deleted once it has aired, or when the call is cancelled or the show stops. With
//             `shouldRing`, a break may instead ring the listener with one short question (the UI shows the incoming-call card).
// All time and I/O is injected (now, timers, player, voice, context...), so test/radio-offline drives it on a fake clock.
// ─────────────────────────────────────────────────────────────────────────────

import { ShowClock } from '../core/show-clock.js';
import { repairRundown, musicOnlySlots, OVERLAY_KINDS } from '../core/director-client.js';
import { planSongs } from '../core/song-select.js';
import { verifyScript, nextStepAfterVerify, writerFacts, dropStaleUtterances } from '../core/grounding.js';
import { validateScript } from '../core/schemas.js';
import { cannedScript } from '../core/canned.js';
import { planTalkOverIntro } from '../core/scheduler.js';
import { extractCuesFromEnvelope, toLibraryCues } from '../core/cues.js';
import { stripMarkup, templateResolver } from '../core/markup.js';
import { recordShow } from '../core/memory.js';
import { createQueue, reduce as queueReduce } from '../../queue.js';
import { reduceShow, initialShow, EMPTY_MESSAGE } from './show-state.js';
import { makeTrackFact, localParts, daypartFor, energyFromGenre, DEFAULT_PERSONA } from './context.js';
import { recordPlay, recordSession } from './play-history.js';
import { createCallQueue } from '../call/schedule.js';
import { callFacts, CALL_FACT_IDS } from '../call/facts.js';
import { callIntroScript, callReplyScript, callQuestionScript, questionOf } from '../call/reply.js';

const SNAPSHOT_MAX_AGE_MS = 20 * 60 * 1000;
const OUTRO_MARGIN_SEC = 2;
const MIN_TRIGGER_SEC = 12;
const INTRO_MAX_WAIT_MS = 9000;
const OUTRO_MAX_WAIT_MS = 20000;
const CALL_MAX_WAIT_MS = 45000;
const CALL_TALK_SEC = 18;          // the "we have a caller" line + the host's answer, about
/** Seconds a call takes on air: the two spoken parts and the clip. */
export const callAirSec = (call) => CALL_TALK_SEC + Math.min(20, (call && call.clip && Number.isFinite(call.clip.durationSec)) ? call.clip.durationSec : 0);
/**
 * Where in the playing song a waiting call goes on air (song seconds), or null to wait for the next song. Pure.
 * It airs over the end of this song, like a break, ending OUTRO_MARGIN_SEC before the next one; an answered ring airs at once.
 */
export function callTriggerAt({ durSec, posSec, airSec, now = false }) {
  if (now) return Math.max(0, posSec);
  const at = Math.max(MIN_TRIGGER_SEC, durSec - airSec - OUTRO_MARGIN_SEC);
  if (at >= posSec) return at;
  return durSec - posSec >= airSec ? posSec + 0.5 : null;
}
const nameOf = (t) => ({ title: t && t.title, artist: t && t.artist, album: t && t.album });

export function createShowRunner(deps) {
  const {
    now, timers, context, director, writer, voice, player, duck = null, getTrack, emit = () => {}, seed = 1,
    getHistory = () => null, setHistory = () => {}, getMemory = () => null, setMemory = () => {}, utcOffsetMin = null, tickMs = 250,
    persona = DEFAULT_PERSONA, maxAired = 300, speechReady = null, calls = createCallQueue(), shouldRing = null,
  } = deps;

  let st = initialShow();
  let gen = 0;
  let startMs = 0, show = null, snap = null, snapAt = 0, lastKind = null, ext = 0, moCount = 0;
  let songState = { playedIds: [], excludeIds: [], lastArtist: null, recentArtists: [] };
  let cur = null;         // { entry, cand, lib, startedMs, dur, cues, handle }
  let nextWork = null;    // { entry, cand, lib, handle|null }
  let q = null;           // mini gapless queue for cur -> next
  let triggers = [];
  let timer = null, windowBusy = false, preloadBusy = false, advanceBusy = false, background = false;
  let laneBusy = false;
  let forced = null;      // a caller's request: the next song selected is this track id
  let callArmed = null;   // the trigger a waiting call is armed on (this song)
  let ringing = false;    // a ring break is writing / speaking its question
  // speechEpoch: bumped by every cancel; a break in flight checks it after each await (a skip during the pause between lines
  // must not let the remaining lines speak over the next song). released/ownerTok: see abandon().
  let speechEpoch = 0, released = false, ownerTok = null;
  const lane = [];
  const work = new Map(); // slotId -> { cand, lib }
  const aired = [];
  const aired_ = aired;
  const log = [];
  const diag = { dropped: [], canned: 0, regenerations: 0, decodeFailures: 0, skips: 0, joins: 0, colds: 0 };
  const offset = (ms) => (Number.isFinite(utcOffsetMin) ? utcOffsetMin : -new Date(ms).getTimezoneOffset());
  const nowParts = () => { const p = localParts(now(), offset(now())); return { hour: p.hour, minute: p.minute, daypart: daypartFor(p.hour), weekday: p.weekday, month: p.month, day: p.day }; };
  const showSec = () => (now() - startMs) / 1000;
  const note = (type, o = {}) => { log.push({ type, atMs: now(), ...o }); if (log.length > 300) log.shift(); };
  const alive = (g) => g === gen && (st.phase === 'starting' || st.phase === 'playing');

  // ── reducer plumbing ───────────────────────────────────────────────────────
  function dispatch(ev) {
    const r = reduceShow(st, ev);
    const prev = st;
    st = r.state;
    if (st.phase !== prev.phase || st.error !== prev.error || st.speech !== prev.speech) emit({ type: 'state', phase: st.phase, error: st.error, speech: st.speech });
    for (const a of r.actions) {
      if (a.type === 'begin') begin().catch((e) => fail(e));
      else if (a.type === 'cancel-speech') cancelSpeech();
      else if (a.type === 'restore-music') { if (duck) duck.restoreNow(); }
      else if (a.type === 'drop-next') { nextWork = null; if (!released) { try { player.dropNext(); } catch { /* */ } } }
      else if (a.type === 'halt') halt();
      else if (a.type === 'advance') advance(a).catch((e) => fail(e));
      else if (a.type === 'notice') emit({ type: 'notice', text: a.text });
    }
  }
  function fail(e) { if (st.phase === 'starting' || st.phase === 'playing') dispatch({ type: 'fail', message: e && e.message ? e.message : 'The station stopped unexpectedly.' }); }

  function halt() {
    gen++; speechEpoch++;
    try { player.cancelPending && player.cancelPending(); } catch { /* a decode still in flight must not install its song */ }
    if (timer) { timers.clearInterval(timer); timer = null; }
    lane.length = 0; triggers = []; callArmed = null; forced = null;
    try { calls.clear(); } catch { /* */ }   // the show stopped: a waiting clip is deleted, not kept for later
    try { voice.cancel(); } catch { /* */ }
    if (duck) duck.restoreNow();
    if (!released) Promise.resolve().then(() => player.halt()).catch(() => {});
    finishShowMemory();
  }
  function cancelSpeech() { speechEpoch++; lane.length = 0; try { voice.cancel(); } catch { /* */ } if (duck) duck.releaseAll(); emit({ type: 'caption-clear' }); }

  function finishShowMemory() {
    try {
      const mem = getMemory();
      if (mem && writer.usedIds) setMemory(recordShow(mem, { date: new Date(startMs || now()).toISOString().slice(0, 16), themes: ['offline'], lines: writer.usedIds().slice(-40), trackIds: songState.playedIds.slice(-200) }));
    } catch { /* memory is a convenience */ }
  }

  // ── snapshot / rundown / selection ────────────────────────────────────────
  async function refreshSnapshot(force = false) {
    if (!force && snap && now() - snapAt < SNAPSHOT_MAX_AGE_MS) return snap;
    snap = await context.getSnapshot({ nowMs: now(), excludeTrackIds: songState.playedIds, seed });
    snapAt = now();
    return snap;
  }
  const candidates = () => ((snap && snap.libraryDigest && snap.libraryDigest.candidates) || []);

  async function newRound() {
    // a new round after every song was played once; keep the last one out so it is not repeated back to back
    // (unless it is the only song there is)
    let many = true;
    try { many = !context.playableCount || context.playableCount() > 1; } catch { /* assume many */ }
    const keep = many ? songState.playedIds.slice(-1) : [];
    songState = { ...songState, playedIds: keep };
    await refreshSnapshot(true);
    note('new_round');
  }

  async function extendRundown(g) {
    const h = show.horizon();
    if (!h.needMore) return;
    await refreshSnapshot();
    if (!candidates().length) await newRound();
    if (!alive(g)) return;
    let slots;
    try {
      const raw = await director.plan({ snapshot: snap, wantSlots: h.want, nowMs: now() });
      const r = repairRundown(raw, { snapshot: snap, atMs: now(), idPrefix: `x${++ext}:`, previousKind: lastKind });
      if (!r.ok) throw new Error(r.errors.join('; '));
      slots = r.rundown.slots;
    } catch (e) {
      slots = musicOnlySlots(h.want, moCount); moCount += h.want;
      note('director_fallback', { why: e && e.message });
    }
    if (!alive(g)) return;
    show.append(slots);
    const lastReal = [...slots].reverse().find((s) => !OVERLAY_KINDS.includes(s.kind));
    if (lastReal) lastKind = lastReal.kind;
  }

  /** select a track for a pending song slot (idempotent) */
  async function selectFor(entry) {
    const id = entry.slot.slotId;
    if (work.has(id) && work.get(id).cand) return work.get(id);
    if (forced) {   // a caller's request comes next
      const tid = forced; forced = null;
      const lib = getTrack(tid);
      if (lib) {
        const cand = candidates().find((c) => c.trackId === tid) || { trackId: tid, durationSec: lib.durationSec || null, cues: null };
        songState = { ...songState, playedIds: songState.playedIds.includes(tid) ? songState.playedIds : [...songState.playedIds, tid] };
        const w = { cand, lib, requested: true };
        work.set(id, w);
        return w;
      }
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const { picks, state } = planSongs([entry.slot], candidates(), { state: songState, seed });
      const pick = picks.get(id);
      const cand = pick && candidates().find((c) => c.trackId === pick);
      const lib = cand && getTrack(cand.trackId);
      if (cand && lib) { songState = { ...songState, ...state }; const w = { cand, lib }; work.set(id, w); return w; }
      if (cand && !lib) { songState = { ...songState, playedIds: [...songState.playedIds, cand.trackId] }; continue; }
      await newRound();
    }
    return null;
  }

  /** ensure the next song slot (and what follows) is selected; returns it */
  async function ensureNextSong(g) {
    for (let i = 0; i < 6; i++) {
      await extendRundown(g);
      if (!alive(g)) return null;
      const e = show.pending().find((x) => x.slot.kind === 'song');
      if (e) { const w = await selectFor(e); if (w) return { entry: e, ...w }; show.drop(e.slot.slotId); continue; }
      // no pending song: force the horizon open
      show.append(musicOnlySlots(2, moCount)); moCount += 2;
    }
    return null;
  }

  // ── scripts: write, verify, (re)generate, canned ───────────────────────────
  function breakFacts(entry, prevLib, nextLib) {
    const asOf = new Date(now()).toISOString();
    const extra = [];
    if (prevLib) extra.push(makeTrackFact('prev', prevLib, asOf));
    if (nextLib) extra.push(makeTrackFact('next', nextLib, asOf, { energy: energyFromGenre(nextLib.genre) }));
    const s = { ...snap, takenAt: asOf, facts: [...snap.facts.map((f) => ({ ...f })), ...extra] };
    const ids = [...new Set([...(entry.slot.talk && entry.slot.talk.factIds || []), ...extra.map((f) => f.id)])];
    return { s, ids };
  }
  const trackMetaOf = (s) => Object.fromEntries(s.facts.filter((f) => f.id.startsWith('trk.') && f.value && f.value.trackId).map((f) => [f.value.trackId, { title: f.value.title, artist: f.value.artist, album: f.value.album }]));

  /** -> { script, snapshot, source } or null. Verified now against `atMs`. */
  async function makeScript(entry, prevLib, nextLib, atMs) {
    if (!snap || now() - snapAt > SNAPSHOT_MAX_AGE_MS) await refreshSnapshot(true);
    const { s, ids } = breakFacts(entry, prevLib, nextLib);
    const facts = writerFacts(s, ids, atMs);
    const slot = entry.slot;
    const brief = { daypart: s.time.daypart, nextEnergy: nextLib ? (energyFromGenre(nextLib.genre) ?? undefined) : undefined };
    let attempt = 0;
    for (;;) {
      let script = null;
      try { script = await writer.write({ slot, facts, persona: (s.memory && s.memory.persona) || persona, seed, brief }); } catch { script = null; }
      if (script && validateScript(script).ok) {
        const v = verifyScript(script, s, { atMs, trackMeta: trackMetaOf(s) });
        const step = nextStepAfterVerify(v, attempt);
        if (step.action === 'accept') return { script: v.script, snapshot: s, source: 'writer' };
        if (step.action === 'regenerate') { attempt++; diag.regenerations++; continue; }
      } else if (attempt < 1) { attempt++; diag.regenerations++; continue; }
      diag.canned++;
      return { script: verifyScript(cannedScript(slot.slotId, seed), s, { atMs }).script, snapshot: s, source: 'canned' };
    }
  }

  // ── speech lane: one voice at a time, FIFO, stale jobs dropped ────────────
  function enqueueSpeech(job) {
    if (st.speech === 'off' || background) { dropBreak(job.entry, job.entry && job.entry.slot.kind === 'station_id' ? 'speech_off' : 'speech_off'); return; }
    lane.push({ ...job, gen, queuedAt: now() });
    pumpLane();
  }
  async function pumpLane() {
    if (laneBusy) return;
    laneBusy = true;
    try {
      while (lane.length) {
        const j = lane.shift();
        if (j.gen !== gen) continue;
        if (now() - j.queuedAt > j.maxWaitMs) { dropBreak(j.entry, 'late'); continue; }
        try { await j.run(); } catch { /* a bad break never stops the lane */ }
      }
    } finally { laneBusy = false; }
  }
  function dropBreak(entry, why) {
    if (!entry) return;
    diag.dropped.push({ slotId: entry.slot.slotId, why }); if (diag.dropped.length > 200) diag.dropped.shift();
    show.drop(entry.slot.slotId);
  }

  /** Air one break NOW: verify at air time, render, duck, speak, captions. */
  async function airBreak(entry, prevLib, nextLib, g, { firstSound = false } = {}) {
    const ep = speechEpoch;
    const live = () => alive(g) && ep === speechEpoch;
    if (speechReady) { try { await speechReady(); } catch { /* */ } }
    if (!live() || st.speech === 'off') return dropBreak(entry, 'speech_off');
    const atMs = now();
    let made;
    try { made = await makeScript(entry, prevLib, nextLib, atMs); } catch { made = null; }
    if (!made || !alive(g)) return dropBreak(entry, 'no_script');
    // expiry at air time: facts may have gone stale while the break waited
    const fresh = dropStaleUtterances(made.script, now());
    if (!fresh.script.utterances.length) return dropBreak(entry, 'stale');
    // the final gate: the exact script that will be spoken passes the verifier at THIS moment
    const v = verifyScript(fresh.script, made.snapshot, { atMs: now(), trackMeta: trackMetaOf(made.snapshot) });
    const script = v.ok ? v.script : verifyScript(cannedScript(entry.slot.slotId, seed), made.snapshot, { atMs: now() }).script;
    const parts = nowParts();
    const resolve = templateResolver(parts);
    let rendered;
    try { rendered = await voice.render({ script, nowParts: parts }); } catch { rendered = null; }
    if (!rendered || !rendered.utterances.length || !alive(g)) return dropBreak(entry, 'render_failed');
    aired.push({ slotId: entry.slot.slotId, kind: entry.slot.kind, script, snapshot: made.snapshot, airAtMs: now(), source: v.ok ? made.source : 'canned', trackMeta: trackMetaOf(made.snapshot) });
    if (aired.length > maxAired) aired.shift();
    show.begin(entry.slot.slotId, showSec());
    const hold = duck ? duck.hold(`s:${entry.slot.slotId}`) : null;
    emit({ type: 'speech', state: 'speaking', slotId: entry.slot.slotId });
    let ok = true;
    try {
      for (let i = 0; i < rendered.utterances.length && ok; i++) {
        if (!live()) break;
        const p = rendered.utterances[i];
        const su = script.utterances.find((u) => u.id === p.id) || script.utterances[i];
        const text = stripMarkup(su.text, { templates: resolve });
        const res = await voice.speak(p, {
          onStart: () => { emit({ type: 'caption', speaker: p.speaker, name: nameFor(p.speaker), text, slotId: entry.slot.slotId }); if (firstSound) dispatch({ type: 'first-sound' }); },
        });
        if (!live()) break; // cancelled while that line was being spoken
        if (res.ok) dispatch({ type: 'speech-ok' });
        else if (res.reason !== 'cancelled') { dispatch({ type: 'speech-failed', reason: res.reason }); ok = false; note('speech_failed', { reason: res.reason }); }
        else ok = false;
        if (ok && i < rendered.utterances.length - 1) { await sleep(Math.min(900, p.pauseSec * 1000)); if (!live()) break; }
      }
    } finally {
      if (duck && hold) duck.release(hold);
      emit({ type: 'speech', state: 'idle', slotId: entry.slot.slotId });
      timers.setTimeout(() => { if (!laneBusy || !lane.length) emit({ type: 'caption-fade' }); }, 3500);
      if (show.get(entry.slot.slotId) && show.get(entry.slot.slotId).status === 'airing') show.complete(entry.slot.slotId, showSec());
    }
  }
  const nameFor = (who) => (who === 'b' ? 'Jo' : 'Casey');
  const sleep = (ms) => new Promise((r) => timers.setTimeout(r, ms));

  // ── songs ──────────────────────────────────────────────────────────────────
  const durOf = (w, info) => (info && info.durationSec) || w.cand.durationSec || 200;

  function cuesFrom(info, cand) {
    try {
      if (info && info.envelope && info.envelope.length) return toLibraryCues(extractCuesFromEnvelope(info.envelope, { durationSec: info.durationSec }), null);
    } catch { /* fall through */ }
    return cand.cues || null;
  }

  async function startSong(entry, w, info, how) {
    const g = gen;
    if (cur) { show.complete(cur.entry.slot.slotId, showSec()); }
    const dur = durOf(w, info);
    cur = { entry, cand: w.cand, lib: w.lib, startedMs: now(), dur, cues: cuesFrom(info, w.cand), handle: info };
    show.begin(entry.slot.slotId, showSec());
    try { let h = getHistory(); if (h) { h = recordPlay(h, w.lib.id, now()); setHistory(h); } } catch { /* history is a convenience */ }
    emit({ type: 'now', track: nameOf(w.lib), slotId: entry.slot.slotId, how });
    dispatch({ type: 'song-started', slotId: entry.slot.slotId, trackId: w.cand.trackId });
    if (!alive(g)) return;
    q = null; nextWork = null; triggers = [];
    try { ownerTok = player.owner ? player.owner() : null; } catch { ownerTok = null; }
    // attachments that sit BEFORE this song (sign-on, talk-over-intro) are spoken over its start
    const idx = show.entries.indexOf(entry);
    const intro = show.entries.filter((e, i) => i < idx && e.status === 'pending');
    for (const e of intro) {
      if (e.slot.kind === 'sign_on' || e.slot.kind === 'talk_over_intro') armIntro(e, w, g);
      else if (e.slot.kind !== 'song') dropBreak(e, 'skipped_over');
      else show.drop(e.slot.slotId);
    }
    // look ahead: next song + the breaks between
    const nx = await ensureNextSong(g);
    if (!alive(g) || !cur || cur.entry !== entry) return;
    if (nx) { nextWork = { ...nx, handle: null }; }
    q = buildQueue();
    armOutros(entry, nx, g);
    callArmed = null;
    armCall();
  }

  function buildQueue() {
    if (!cur) return null;
    const durations = [cur.dur, nextWork ? (nextWork.cand.durationSec || null) : null];
    let qq = createQueue({ playable: [true, !!nextWork], durations });
    qq = queueReduce(qq, { type: 'start', index: 0, bytes: Math.ceil(cur.dur * 44100 * 2 * 4) }).state;
    return qq;
  }

  function armIntro(e, w, g) {
    const entry = e;
    const run = async () => airBreak(entry, null, w.lib, g, { firstSound: false });
    // cue-planned offset when the intro cue is confident; otherwise at once (talk-up, ducked)
    let atT = 0.4;
    const cues = cur && cur.cues;
    if (cues && cues.confidence !== 'low' && Number.isFinite(cues.introEndSec) && cues.introEndSec >= 3.5) {
      const est = Math.min(cues.introEndSec - 0.4, 8);
      const plan = planTalkOverIntro({ songStartSec: 0, cues, utterances: [{ id: 'x', durationSec: est, droppable: false }] });
      if (plan.mode === 'over_intro' && Number.isFinite(plan.voiceStartSec)) atT = Math.max(0.4, Math.min(plan.voiceStartSec, 6));
    }
    triggers.push({ atT, kind: 'intro', fired: false, fire: () => enqueueSpeech({ entry, maxWaitMs: INTRO_MAX_WAIT_MS, run }) });
  }

  function armOutros(songEntry, nx, g) {
    const idx = show.entries.indexOf(songEntry);
    const after = [];
    for (let i = idx + 1; i < show.entries.length; i++) {
      const e = show.entries[i];
      if (e.status !== 'pending') continue;
      if (e.slot.kind === 'song') break;
      if (OVERLAY_KINDS.includes(e.slot.kind) || e.slot.kind === 'sign_on') continue;
      after.push(e);
    }
    for (const e of after) {
      const entry = e;
      // the next song may change under a break (a caller's request): name the one that will really play
      const nextLib = () => (nextWork && nextWork.lib) || (nx && nx.lib) || null;
      const run = async () => { if (await maybeRing(entry, g)) return; return airBreak(entry, cur && cur.lib, nextLib(), g); };
      const est = Math.min(30, (entry.slot.talk && entry.slot.talk.budgetSec) || 20) * 0.8;
      const atT = Math.max(MIN_TRIGGER_SEC, cur.dur - est - OUTRO_MARGIN_SEC);
      triggers.push({ atT, kind: 'outro', entry, fired: false, fire: () => enqueueSpeech({ entry, maxWaitMs: OUTRO_MAX_WAIT_MS, run }) });
    }
  }

  // ── calls ──────────────────────────────────────────────────────────────────
  const posNow = () => { try { const p = player.position(); return p ? p.t : 0; } catch { return 0; } };

  /** Arm the waiting call on this song (or leave it for the next song when this one has too little left). */
  function armCall() {
    const c = calls.peek();
    if (!c || !cur || callArmed) return;
    const g = gen;
    const atT = callTriggerAt({ durSec: cur.dur, posSec: posNow(), airSec: callAirSec(c), now: !!c.airNow });
    if (atT === null) return;   // startSong arms it on the next song
    const tr = {
      atT, kind: 'call', fired: false,
      fire: () => {
        callArmed = null;
        if (background || !alive(g)) return;   // it waits: the next song arms it again
        // the call takes this song's break: breaks still to come over this outro step aside
        for (const t of triggers) if (t !== tr && !t.fired && t.kind === 'outro' && t.atT >= atT - 1) { t.fired = true; dropBreak(t.entry, 'caller'); }
        lane.push({ entry: null, maxWaitMs: CALL_MAX_WAIT_MS, run: () => airCall(g), gen: g, queuedAt: now() });
        pumpLane();
      },
    };
    callArmed = tr;
    triggers.push(tr);
    // the request becomes the song right after the call: forced now that the call is set to air over THIS song's end
    if (c.request && c.request.trackId && !c.requestForced) { c.requestForced = true; forceNext(c.request.trackId).catch(() => {}); }
  }

  /** speak one verified script with captions; -> whether every line was spoken */
  async function speakScript(script, slotId, live) {
    const parts = nowParts();
    const resolve = templateResolver(parts);
    let rendered;
    try { rendered = await voice.render({ script, nowParts: parts }); } catch { rendered = null; }
    if (!rendered || !rendered.utterances.length || !live()) return false;
    emit({ type: 'speech', state: 'speaking', slotId });
    let ok = true;
    try {
      for (let i = 0; i < rendered.utterances.length && ok; i++) {
        if (!live()) { ok = false; break; }
        const p = rendered.utterances[i];
        const su = script.utterances.find((u) => u.id === p.id) || script.utterances[i];
        const text = stripMarkup(su.text, { templates: resolve });
        const res = await voice.speak(p, { onStart: () => emit({ type: 'caption', speaker: p.speaker, name: nameFor(p.speaker), text, slotId }) });
        if (!live()) { ok = false; break; }
        if (res.ok) dispatch({ type: 'speech-ok' });
        else { if (res.reason !== 'cancelled') { dispatch({ type: 'speech-failed', reason: res.reason }); note('speech_failed', { reason: res.reason }); } ok = false; }
        if (ok && i < rendered.utterances.length - 1) { await sleep(Math.min(900, p.pauseSec * 1000)); }
      }
    } finally { emit({ type: 'speech', state: 'idle', slotId }); }
    return ok;
  }

  /** A script for a call break from the writer, verified; else the offline template; else a canned line. */
  async function writeVerified(slot, extraFacts, fallback) {
    if (!snap || now() - snapAt > SNAPSHOT_MAX_AGE_MS) await refreshSnapshot(true);
    const asOf = new Date(now()).toISOString();
    const s = { ...snap, takenAt: asOf, facts: [...snap.facts.map((f) => ({ ...f })), ...extraFacts] };
    const facts = writerFacts(s, slot.talk.factIds, now());
    const tm = trackMetaOf(s);
    for (let attempt = 0; attempt < 2; attempt++) {
      let script = null;
      try { script = await writer.write({ slot, facts, persona: (s.memory && s.memory.persona) || persona, seed, brief: { daypart: s.time.daypart } }); } catch { script = null; }
      if (script && validateScript(script).ok) {
        const v = verifyScript(script, s, { atMs: now(), trackMeta: tm });
        if (v.ok) return { script: v.script, snapshot: s, source: 'writer' };
        diag.regenerations++;
      }
    }
    const own = fallback({ slot, facts, seed });
    const v = verifyScript(own, s, { atMs: now(), trackMeta: tm });
    if (v.ok) return { script: v.script, snapshot: s, source: 'template' };
    diag.canned++;
    return { script: verifyScript(cannedScript(slot.slotId, seed), s, { atMs: now() }).script, snapshot: s, source: 'canned' };
  }

  /** On air: "we have a caller", the caller's own clip, the host's answer. The request (if any) is already the next song. */
  async function airCall(g) {
    const call = calls.begin();
    if (!call) return;
    const ep = speechEpoch;
    const live = () => alive(g) && ep === speechEpoch;
    const slotId = `call-${String(call.id).replace(/[^\w-]/g, '').slice(0, 24)}`;
    emit({ type: 'call', phase: 'airing', callId: call.id });
    const hold = duck ? duck.hold(`c:${slotId}`) : null;
    const steps = [];
    let aired = false;
    try {
      if (speechReady) { try { await speechReady(); } catch { /* */ } }
      const talk = () => live() && st.speech !== 'off';
      if (talk()) {
        const intro = verifyScript(callIntroScript({ slotId, call, seed }), snap || { facts: [] }, { atMs: now() }).script;
        steps.push('intro');
        await speakScript(intro, slotId, live);
      }
      if (live() && call.clip && typeof call.clip.play === 'function') {
        steps.push('clip');
        emit({ type: 'caption', speaker: 'caller', name: 'You', text: call.transcript ? `“${String(call.transcript).slice(0, 200)}”` : '(your call)', slotId });
        const ms = Math.max(1000, Math.round((Math.min(20, call.clip.durationSec || 20) + 3) * 1000));
        await Promise.race([Promise.resolve().then(() => call.clip.play()).catch(() => false), sleep(ms)]);
        try { call.clip.stop && call.clip.stop(); } catch { /* */ }
      }
      if (talk()) {
        const track = call.request ? getTrack(call.request.trackId) : null;
        const extra = callFacts(call, new Date(now()).toISOString(), { track });
        // the call's own facts, plus what the station's context lets a host use in an answer (the cloud stations: weather, city)
        const ctxIds = Array.isArray(context.callFactIds) ? context.callFactIds : [];
        const slot = { slotId, kind: 'talk_break', targetSec: 20, talk: { budgetSec: 14, purpose: 'call', factIds: [...CALL_FACT_IDS.filter((id) => extra.some((f) => f.id === id)), ...ctxIds], mood: 'warm', mode: 'between_songs' } };
        const made = await writeVerified(slot, extra, callReplyScript);
        if (live()) {
          steps.push('reply');
          aired = await speakScript(made.script, slotId, live);
          aired_.push({ slotId, kind: 'caller_open', script: made.script, snapshot: made.snapshot, airAtMs: now(), source: made.source, trackMeta: trackMetaOf(made.snapshot), callId: call.id, steps: [...steps] });
          if (aired_.length > maxAired) aired_.shift();
        }
      }
    } finally {
      if (duck && hold) duck.release(hold);
      calls.finish(call.id);   // the clip is deleted now that the show has used it
      note('call_aired', { callId: call.id, steps });
      emit({ type: 'call', phase: 'aired', callId: call.id, steps, spoken: aired });
      timers.setTimeout(() => { if (!laneBusy || !lane.length) emit({ type: 'caption-fade' }); }, 3500);
    }
  }

  /** A break may ring the listener instead: the station asks one short question and the UI shows the incoming-call card. */
  async function maybeRing(entry, g) {
    if (typeof shouldRing !== 'function' || ringing || calls.state !== 'idle' || background || st.speech === 'off') return false;
    let ok = false;
    try { ok = await shouldRing({ showMs: now() - startMs, nowMs: now(), speechOn: st.speech !== 'off', background }); } catch { ok = false; }
    if (!ok || !alive(g) || background) return false;
    ringing = true;
    const ep = speechEpoch;
    const live = () => alive(g) && ep === speechEpoch;
    try {
      const slot = { ...entry.slot, talk: { ...(entry.slot.talk || {}), purpose: 'call_question', factIds: [], budgetSec: 8, mood: 'playful' } };
      const made = await writeVerified(slot, [], callQuestionScript);
      if (!live()) return true;
      show.begin(entry.slot.slotId, showSec());
      const hold = duck ? duck.hold(`r:${entry.slot.slotId}`) : null;
      try { await speakScript(made.script, entry.slot.slotId, live); } finally { if (duck && hold) duck.release(hold); }
      if (show.get(entry.slot.slotId) && show.get(entry.slot.slotId).status === 'airing') show.complete(entry.slot.slotId, showSec());
      if (live() && !background) {
        const question = questionOf(made.script);
        note('ring', { slotId: entry.slot.slotId });
        emit({ type: 'ring', callId: `ring-${entry.slot.slotId}`, question });
      }
      return true;
    } finally { ringing = false; }
  }

  /** Make `trackId` the next song (a caller's request). The next song already chosen, even preloaded, steps aside. */
  async function forceNext(trackId) {
    const g = gen;
    if (!getTrack(trackId)) return false;
    if (nextWork && nextWork.lib && String(nextWork.lib.id) === String(trackId)) return true;
    forced = trackId;
    if (!cur || !nextWork) return true;   // the next selection takes it
    const entry = nextWork.entry;
    const hadHandle = !!nextWork.handle;
    nextWork = null;
    if (hadHandle && !released) { try { player.dropNext(); } catch { /* */ } }
    work.delete(entry.slot.slotId);
    const w = await selectFor(entry);
    if (!alive(g) || !cur) return false;
    nextWork = w ? { entry, ...w, handle: null } : null;
    q = buildQueue();
    return true;
  }

  async function coldLoad(entry, w, how) {
    const g = gen;
    diag.colds++;
    let info;
    try { info = await player.load(w.lib); }
    catch (e) {
      diag.decodeFailures++;
      songState = { ...songState, playedIds: songState.playedIds.includes(w.cand.trackId) ? songState.playedIds : [...songState.playedIds, w.cand.trackId] };
      show.drop(entry.slot.slotId);
      note('decode_failed', { trackId: w.cand.trackId });
      if (alive(g)) dispatch({ type: 'decode-failed', trackId: w.cand.trackId });
      return false;
    }
    if (!alive(g)) return false;
    await startSong(entry, w, info, how);
    return true;
  }

  /** cold-load the next pick; a bad file is skipped silently and the next one tried (the reducer stops after five in a row) */
  async function loadNextCold(g) {
    for (let i = 0; i < 8 && alive(g); i++) {
      const nx = await ensureNextSong(g);
      if (!alive(g)) return false;
      if (!nx) break; // the library emptied or was re-linked under the show
      if (await coldLoad(nx.entry, nx, 'cold')) return true;
    }
    if (alive(g)) dispatch({ type: 'fail', message: EMPTY_MESSAGE }); // else the deck would sit silent while the panel says "On air"
    return false;
  }

  async function advance(a) {
    if (advanceBusy) return;
    advanceBusy = true;
    const g = gen;
    try {
      if (a.why === 'skip') diag.skips++;
      // a prepared next deck: skip by joining it (short fade) so there is no gap
      if (a.why === 'skip' && nextWork && nextWork.handle && q && q.phase === 'ready') {
        if (await doJoin(0.12)) return;
      }
      await loadNextCold(g);
    } finally { advanceBusy = false; }
  }

  async function doJoin(fadeSec) {
    const g = gen;
    const nw = nextWork;
    if (!nw || !nw.handle) return false;
    let ok = false;
    try { ok = player.joinNext(fadeSec); } catch { ok = false; }
    if (!ok) return false;
    diag.joins++;
    try { player.adopt(nw.handle); } catch { /* */ }
    nextWork = null;
    await startSong(nw.entry, { cand: nw.cand, lib: nw.lib }, nw.handle, 'join');
    return alive(g);
  }

  async function preloadNext(g) {
    if (preloadBusy || !nextWork) return;
    preloadBusy = true;
    const nw = nextWork;
    try {
      const handle = await player.decodeNext(nw.lib);
      if (!alive(g) || nextWork !== nw) { if (!released && gen === g) { try { player.dropNext(); } catch { /* */ } } return; }
      handle.cues = cuesFrom(handle, nw.cand);
      await player.prepareNext(handle);
      if (!alive(g) || nextWork !== nw) { if (!released && gen === g) { try { player.dropNext(); } catch { /* */ } } return; }
      nw.handle = handle;
      if (q) q = queueReduce(q, { type: 'preloaded', index: 1, bytes: handle.bytes || 0 }).state;
    } catch (e) {
      diag.decodeFailures++;
      note('preload_failed', { trackId: nw.cand.trackId });
      if (!alive(g)) return;
      songState = { ...songState, playedIds: songState.playedIds.includes(nw.cand.trackId) ? songState.playedIds : [...songState.playedIds, nw.cand.trackId] };
      show.drop(nw.entry.slot.slotId);
      work.delete(nw.entry.slot.slotId);
      dispatch({ type: 'preload-failed', trackId: nw.cand.trackId });
      // choose another next track and rebuild the mini queue; the next tick preloads it
      const nx = await ensureNextSong(g);
      if (alive(g) && cur) { nextWork = nx ? { ...nx, handle: null } : null; q = buildQueue(); }
    } finally { preloadBusy = false; }
  }

  // ── tick ───────────────────────────────────────────────────────────────────
  let tickBusy = false;
  async function tick() {
    const g = gen;
    if (!alive(g) || !cur || tickBusy) return;
    tickBusy = true;
    try { await tickOnce(g); } finally { tickBusy = false; }
  }
  async function tickOnce(g) {
    // the deck changed under us (the user started a library / mixtape track): stand down without touching it
    try { if (player.owner && player.owner() !== ownerTok) { abandon(); return; } } catch { /* */ }
    let pos = null;
    try { pos = player.position(); } catch { pos = null; }
    if (!pos) return;
    for (const tr of triggers) if (!tr.fired && pos.t >= tr.atT) { tr.fired = true; try { tr.fire(); } catch { /* */ } }
    if (!q) return;
    const r = queueReduce(q, { type: 'tick', t: pos.t, T: pos.T, rate: 1 });
    q = r.state;
    for (const a of r.actions) {
      if (a.type === 'preload') preloadNext(g);
      else if (a.type === 'join') { if (!(await doJoin(a.fadeSec))) await fallbackNext(g); }
      else if (a.type === 'cold') await fallbackNext(g);
      else if (a.type === 'end') await fallbackNext(g);
    }
  }
  async function fallbackNext(g) {
    if (advanceBusy) return;
    advanceBusy = true;
    try { await loadNextCold(g); } finally { advanceBusy = false; }
  }

  /** The user started a record / tape on the shared engine: end the show WITHOUT touching the deck, next deck or music bus. */
  function abandon() {
    released = true;
    if (st.phase === 'starting' || st.phase === 'playing') dispatch({ type: 'stop' });
  }

  // ── begin ──────────────────────────────────────────────────────────────────
  async function begin() {
    const g = gen;
    startMs = now();
    show = new ShowClock({ startSec: 0 });
    try { const h = getHistory(); if (h) setHistory(recordSession(h)); } catch { /* */ }
    await refreshSnapshot(true);
    if (!candidates().length) { dispatch({ type: 'fail', message: 'No playable songs were found.' }); return; }
    await extendRundown(g);
    if (!alive(g)) return;
    // cold start: the station ID is spoken at once (masking the first decode); the first song loads in parallel
    const first = show.pending()[0];
    if (first && first.slot.kind === 'station_id') {
      if (st.speech === 'ok') {
        const run = async () => { await airBreak(first, null, null, g, { firstSound: true }); };
        lane.push({ entry: first, maxWaitMs: 60000, run, gen: g, queuedAt: now() });
        pumpLane();
      } else { show.begin(first.slot.slotId, 0); show.complete(first.slot.slotId, 0.1); }
    }
    timer = timers.setInterval(() => { tick().catch((e) => note('tick_error', { why: e && e.message })); }, tickMs);
    advanceBusy = true;
    let ok = false;
    try { ok = await loadNextCold(g); } finally { advanceBusy = false; }
    if (alive(g) && !ok && st.phase === 'starting') dispatch({ type: 'fail', message: 'No playable songs were found.' });
    else if (ok && alive(g) && st.phase === 'starting') dispatch({ type: 'first-sound' });
  }

  return {
    start() {
      gen++; released = false; ownerTok = null;
      const tracks = (() => { try { return context.playableCount ? context.playableCount() : 1; } catch { return 0; } })();
      dispatch({ type: 'start', tracks, speechAvailable: !!(voice && voice.available) });
    },
    stop() { dispatch({ type: 'stop' }); },
    abandon,
    skip() { dispatch({ type: 'skip' }); },
    voiceChanged() { dispatch({ type: 'voice-changed' }); },
    /** app went to the background: speech cannot be trusted there; cancel it and keep the music */
    setBackground(b) { background = !!b; if (background) cancelSpeech(); },
    tick,
    get state() { return st; },
    get phase() { return st.phase; },
    get current() { return cur ? { track: nameOf(cur.lib), slotId: cur.entry.slot.slotId, dur: cur.dur } : null; },
    /**
     * A listener's call. call = { id, transcript, clip|null, request|null ({ trackId }), asked?, direction: 'in'|'out', question? }.
     * airNow: an answered ring goes on air at once; otherwise the call waits for the next break. A request becomes the song right
     * after the break the call airs in.
     * -> { ok, replaced }
     */
    takeCall(call, { airNow = false } = {}) {
      if (!(st.phase === 'starting' || st.phase === 'playing')) { try { call && call.clip && call.clip.dispose && call.clip.dispose(); } catch { /* */ } return { ok: false, replaced: false }; }
      const c = { ...call, airNow: !!airNow };
      const r = calls.enqueue(c);
      if (!r.ok) return r;
      emit({ type: 'call', phase: 'queued', callId: c.id });
      if (callArmed) { callArmed.fired = true; callArmed = null; }   // re-arm for this call (a replaced one may have been armed)
      armCall();   // (and queues the request after it)
      return r;
    },
    /** The listener cancelled the call before it aired: its clip is deleted. */
    cancelCall(id) { const c = calls.peek(); const ok = calls.cancel(id); if (ok) { if (c && c.request && forced === c.request.trackId) forced = null; if (callArmed) { callArmed.fired = true; callArmed = null; } emit({ type: 'call', phase: 'cancelled', callId: id }); } return ok; },
    get callState() { return calls.state; },
    get pendingCall() { return calls.peek(); },
    aired, log, diag,
    get playedIds() { return songState.playedIds; },
    get clock() { return show; },
    get queue() { return q; },
    get hasNext() { return !!(nextWork && nextWork.handle); },
  };
}
