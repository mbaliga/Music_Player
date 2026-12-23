// reply.js — the offline words for a call: the "we have a caller" bit, the host's answer, and the question the station rings with.
// Deterministic (seeded) and fact-backed, so the grounding verifier passes them by construction; used by the template writer
// (src/radio/offline/writer.js, purposes 'call' and 'call_question') and as the fallback when a model's answer to a caller fails.
//
//   callIntroScript({ slotId, call, seed })                 -> Script  (one line, no facts)
//   callReplyScript({ slot, facts, seed, hosts })           -> Script  (names the request when there is one: trk.request / call.asked)
//   callQuestionScript({ slot, seed })                      -> Script  (the ring: a line, then one short question)
//   questionOf(script)                                      -> the question text for the incoming-call card
import { mulberry32, hashSeed, normText } from '../core/util.js';
import { CLAIM_GROUPS, piiScan } from '../core/grounding.js';
import { scanInjection } from '../core/untrusted.js';
import { stripMarkup } from '../core/markup.js';

export const INTRO_LINES = Object.freeze({
  in: ['We have a caller on the line. Go ahead, you are on the air.', 'The phone is ringing, and it is you. You are on the air.', 'Someone is calling in. Let us hear it.', 'We have got a caller. Here they are.'],
  out: ['We rang you a moment ago, and you picked up. Here is what you said.', 'You answered our call. Let us hear it.'],
  text: ['A message just came in from you.', 'You sent us a note, and we have it right here.'],
});

export const QUESTIONS = Object.freeze([
  'What are you up to right now?',
  'How is your day going so far?',
  'What song has been stuck in your head today?',
  'What would you like to hear next?',
  'What is the best thing that happened to you today?',
  'Who would you play the next song for?',
]);
const RING_LINES = ['Let us give you a ring.', 'Time for a quick call. We are ringing you now.', 'We are calling you. Pick up if you can.'];

const style = (emotion = 'warm') => ({ emotion, energy: 0.5, pace: 1 });
const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];
const rngFor = (key, seed) => mulberry32(hashSeed(`call|${key}|${seed}`));

// A caller's words or a song name are only spoken when the verifier can check them and they carry nothing private or risky.
const comparable = (s) => s.split(/\s+/).filter(Boolean).every((w) => !/\p{L}/u.test(w) || normText(w) !== '');
export const speakSafe = (s) => typeof s === 'string' && s.trim().length > 0 && !piiScan(s).length && !scanInjection(s).length
  && !Object.values(CLAIM_GROUPS).some((g) => g.re.test(s)) && !/[[\]{}<>\\|]/.test(s) && comparable(s);

/** The first few words of what the caller said, if they are safe to quote on air; else null. */
export function excerpt(text, maxWords = 10) {
  const w = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!w.length) return null;
  let s = w.slice(0, maxWords).join(' ').replace(/[.,;:!?…]+$/, '');
  if (w.length > maxWords) s += '…';
  return speakSafe(s) ? s : null;
}

export function callIntroScript({ slotId, call, seed = 1 }) {
  const rng = rngFor(`${slotId}|intro`, seed);
  const lines = call && call.clip ? (call.direction === 'out' ? INTRO_LINES.out : INTRO_LINES.in) : INTRO_LINES.text;
  return { schemaVersion: 1, slotId, utterances: [{ id: `${slotId}.intro`, text: pick(lines, rng), speaker: 'a', style: style('playful'), factRefs: [], droppable: false, pauseAfterMs: 300 }] };
}

const factMap = (facts) => { const f = {}; for (const x of facts || []) if (x && x.id) f[x.id] = x; return f; };

/** The host answers the caller, offline. Names the request (or says it is not in the library). */
export function callReplyScript({ slot, facts = [], seed = 1 }) {
  const slotId = slot.slotId;
  const rng = rngFor(`${slotId}|reply`, seed);
  const f = factMap(facts);
  const said = f['call.said'] && f['call.said'].value ? f['call.said'].value.text : '';
  const answered = !!f['call.question'];
  const ex = excerpt(said);
  const req = f['trk.request'] && f['trk.request'].value;
  const title = req && speakSafe(req.title) ? req.title : null;
  const artist = req && speakSafe(req.artist) ? req.artist : null;
  const asked = f['call.asked'] && f['call.asked'].value ? excerpt(f['call.asked'].value.text, 8) : null;
  const utt = [];
  const add = (who, text, refs, emotion) => utt.push({ id: `${slotId}.${utt.length + 1}`, text, speaker: who, style: style(emotion), factRefs: refs, droppable: utt.length > 0, pauseAfterMs: 250 });

  const thanks = answered ? pick(['Thanks for picking up.', 'Thank you for answering.', 'Good to catch you.'], rng) : pick(['Thanks for calling in.', 'Thank you for the call.', 'Lovely to hear from you.'], rng);
  if (req) {
    const song = title ? (artist ? `${title} by ${artist}` : title) : null;
    const line = song
      ? pick([`${thanks} You asked for ${song}, and it is coming up next.`, `${thanks} ${song}, coming right up, just for you.`, `${thanks} Your request is in: ${song}, next.`], rng)
      : `${thanks} Your request is lined up, and it plays next.`;
    add('a', line, ['trk.request'], 'warm');
  } else if (asked) {
    add('a', `${thanks} You asked for ${asked}, but it is not on your shelf, so we will play one of yours instead.`, ['call.asked'], 'warm');
  } else if (ex && said) {
    add('a', answered ? `${thanks} You said: ${ex}. We love that.` : `${thanks} You said: ${ex}. We hear you.`, ['call.said'], 'warm');
    add('b', pick(['Keep the calls coming. Back to your music.', 'Now, back to the music.', 'Right, more of your songs.'], rng), [], 'warm');
  } else {
    add('a', `${thanks} ${answered ? 'Good to know what you are up to.' : 'It means a lot.'}`, [], 'warm');
    add('b', pick(['Now, back to your music.', 'Right, more of your songs.'], rng), [], 'warm');
  }
  return { schemaVersion: 1, slotId, utterances: utt, ...(req && req.trackId ? { claimedTrackIds: [String(req.trackId)] } : {}) };
}

/** The ring: a short line, then one short question. */
export function callQuestionScript({ slot, seed = 1 }) {
  const slotId = slot.slotId;
  const rng = rngFor(`${slotId}|ring`, seed);
  return {
    schemaVersion: 1, slotId,
    utterances: [
      { id: `${slotId}.1`, text: pick(RING_LINES, rng), speaker: 'a', style: style('playful'), factRefs: [], droppable: false, pauseAfterMs: 300 },
      { id: `${slotId}.2`, text: pick(QUESTIONS, rng), speaker: 'b', style: style('warm'), factRefs: [], droppable: false, pauseAfterMs: 200 },
    ],
  };
}

/** The question the card shows: the last line that asks something, else the last line. */
export function questionOf(script) {
  const us = (script && script.utterances) || [];
  const texts = us.map((u) => stripMarkup(u.text || '').trim()).filter(Boolean);
  const q = [...texts].reverse().find((t) => /\?\s*$/.test(t)) || texts[texts.length - 1] || QUESTIONS[0];
  // a model may have put the ring line and the question in one utterance: the card shows the question sentence alone
  const parts = q.split(/(?<=[.!])\s+/);
  const last = parts.reverse().find((p) => /\?\s*$/.test(p));
  return (last || q).slice(0, 140);
}
