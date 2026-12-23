// facts.js — a call as facts the writers may use (the same fact shape as the rest of the show: id, kind, value, say, asOf, ttlSec).
//
//   callFacts(call, asOfIso, { track }) -> [facts]
//     call.said      what the caller said (their transcript, sanitised and capped); the hosts may answer it and quote it
//     call.question  the question the station asked, when the station rang the listener
//     call.asked     the words of a request that matched nothing in the library (so the host can say so)
//     trk.request    the requested song, when it matched one in the library (named like trk.next, so the host can say its title)
//   CALL_FACT_IDS lists them, for the slot's factIds.
// Only the transcript ever becomes a fact: the recorded audio never leaves the phone and is never given to any writer.
import { sanitizeText } from '../core/untrusted.js';
import { makeTrackFact } from '../offline/context.js';

export const CALL_FACT_IDS = Object.freeze(['call.said', 'call.question', 'call.asked', 'trk.request']);
const TTL_SEC = 3600;
// brackets and braces are markup in a script; a caller's words never carry any
const plain = (s, max) => sanitizeText(String(s || '').replace(/[[\]{}<>\\|]/g, ' '), { max });

export function callFacts(call, asOfIso, { track = null } = {}) {
  if (!call) return [];
  const out = [];
  const base = { asOf: asOfIso, ttlSec: TTL_SEC, source: 'listener', mentionable: true };
  const said = plain(call.transcript, 400);
  if (said) {
    const short = said.length > 110 ? `${said.slice(0, 110).trimEnd()}…` : said;
    out.push({ id: 'call.said', kind: 'custom', value: { text: said, direction: call.direction === 'out' ? 'answered' : 'called' }, say: `${call.direction === 'out' ? 'the listener answered' : 'the listener called in and said'}: "${short}"`, ...base });
  }
  const q = plain(call.question, 120);
  if (q) out.push({ id: 'call.question', kind: 'custom', value: { text: q }, say: `the station asked the listener: "${q}"`, ...base });
  if (track) out.push({ ...makeTrackFact('request', track, asOfIso), say: `${makeTrackFact('request', track, asOfIso).say} (the listener's request, playing next)`.slice(0, 160) });
  else {
    const asked = plain(call.asked, 80);
    if (asked) out.push({ id: 'call.asked', kind: 'custom', value: { text: asked }, say: `the listener asked for "${asked}", which is not in their library`, ...base });
  }
  return out;
}
