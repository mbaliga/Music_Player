// request.js — a caller's words -> a song in the listener's own library, or nothing. Pure; uses the app's search (src/search/index.js)
// so a request is found the way the search box would find it (accents folded, word prefixes, one-typo tolerance).
//
//   extractRequest(transcript) -> { tokens, titleTokens, artistTokens } | null      what was asked for, if anything was
//   matchRequest(transcript, tracks, { avoidIds }) -> { trackId, title, artist, kind: 'song'|'artist', said } | null
//
// Only an explicit ask counts ("play …", "can you play …", "I'd like to hear …", "put on …", "request …"): a caller saying what they are
// up to is never turned into a song by accident. "… by <artist>" narrows a title to that artist; "something by <artist>" or "some
// <artist>" picks one of that artist's songs, preferring one not played lately (avoidIds). Speech-to-text has no punctuation, so the
// request ends at words like "please", "thanks", "because", "for", "next" or "now".
import { buildIndex, query } from '../../search/index.js';
import { fold, tokenize, within1 } from '../../search/fold.js';

const TRIGGERS = [
  'can you play', 'could you play', 'would you play', 'will you play', 'can we get', 'could we get', 'can i get', 'could i get', 'can i hear',
  'could i hear', 'i want to hear', 'i wanna hear', 'i d like to hear', 'id like to hear', 'i would like to hear', 'i would love to hear',
  'i d love to hear', 'let s hear', 'lets hear', 'please play', 'play me', 'play us', 'put on', 'spin', 'request', 'requesting', 'play',
].map((t) => t.split(' ')).sort((a, b) => b.length - a.length);

const STOP = new Set(['please', 'thanks', 'thank', 'because', 'cause', 'cos', 'coz', 'for', 'next', 'now', 'tonight', 'today', 'again', 'okay', 'ok', 'cheers', 'right', 'if', 'when', 'while', 'so']);
const LEAD = new Set(['some', 'something', 'anything', 'a', 'an', 'the', 'song', 'songs', 'track', 'tracks', 'tune', 'tunes', 'one', 'that', 'this', 'me', 'us', 'my', 'more', 'little', 'bit', 'of', 'from', 'called', 'by']);
const GENERIC = new Set(['something', 'anything', 'some', 'song', 'songs', 'track', 'tracks', 'tune', 'tunes', 'music', 'stuff', 'a', 'an', 'the', 'more', 'little', 'bit', 'of', 'from', 'me', 'us', 'my', 'that', 'this', 'called', 'by']);
const MAX_TAIL = 10;

const words = (text, max = 600) => tokenize(fold(typeof text === 'string' ? text : '', max), 160).map((t) => t.t);
// leading filler goes ("that song", "something"), but never the whole title: "play One by U2" keeps "one"
const stripLead = (toks) => { let i = 0; while (i < toks.length && LEAD.has(toks[i])) i++; const rest = toks.slice(i); return rest.length ? rest : toks.filter((w) => !GENERIC.has(w)); };
const near = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && within1(a, b));
const allIn = (need, have) => need.length > 0 && need.every((w) => have.some((h) => near(w, h)));

/** What did the caller ask for? -> { tokens, titleTokens, artistTokens } | null */
export function extractRequest(transcript) {
  const toks = words(transcript);
  let start = -1;
  outer: for (let i = 0; i < toks.length; i++) {
    for (const t of TRIGGERS) {
      if (t.every((w, k) => toks[i + k] === w)) {
        // "play" alone also starts "play with", "play outside": the next word must not be one of those
        if (t.length === 1 && t[0] === 'play' && ['with', 'outside', 'around', 'games', 'game', 'football', 'cricket', 'it'].includes(toks[i + 1])) continue;
        start = i + t.length; break outer;
      }
    }
  }
  if (start < 0) return null;
  const tail = [];
  for (let i = start; i < toks.length && tail.length < MAX_TAIL; i++) { if (STOP.has(toks[i]) && tail.length) break; if (!STOP.has(toks[i])) tail.push(toks[i]); }
  const k = tail.indexOf('by');
  let titleTokens, artistTokens;
  if (k >= 0) { titleTokens = stripLead(tail.slice(0, k)); artistTokens = tail.slice(k + 1).filter((w) => w !== 'by'); }
  else { titleTokens = stripLead(tail); artistTokens = []; }
  // "something by X", "some X": the title part is only filler, so it is an artist request
  if (titleTokens.every((w) => GENERIC.has(w))) titleTokens = [];
  if (!titleTokens.length && !artistTokens.length && tail.length) {
    const rest = stripLead(tail).filter((w) => !GENERIC.has(w));
    if (rest.length) return { tokens: rest, titleTokens: rest, artistTokens: [], loose: true };
  }
  if (!titleTokens.length && !artistTokens.length) return null;
  return { tokens: [...titleTokens, ...artistTokens], titleTokens, artistTokens };
}

const playable = (t) => !!(t && t.id && t.file && !t.relink);

/** The caller's words -> a playable song in `tracks`, or null. */
export function matchRequest(transcript, tracks, { avoidIds = [] } = {}) {
  const ask = extractRequest(transcript);
  if (!ask) return null;
  const list = (Array.isArray(tracks) ? tracks : []).filter(playable);
  if (!list.length) return null;
  const said = ask.tokens.join(' ');
  const byId = new Map(list.map((t) => [String(t.id), t]));
  const avoid = new Set(avoidIds.map(String));
  const artistNames = new Map();
  for (const t of list) { const a = typeof t.artist === 'string' ? t.artist.trim() : ''; if (a && !/^unknown/i.test(a)) { const k = fold(a); if (!artistNames.has(k)) artistNames.set(k, { name: a, tracks: 0 }); artistNames.get(k).tracks++; } }
  const ix = buildIndex({ tracks: list.map((t) => ({ id: String(t.id), title: t.title, artist: t.artist, album: t.album })), artists: [...artistNames.values()] });

  const fromSong = (hit) => { const t = byId.get(hit.id); return t ? { trackId: String(t.id), title: t.title || '', artist: t.artist || '', kind: 'song', said } : null; };

  // a title (with or without an artist)
  if (ask.titleTokens.length) {
    const q = query(ix, [...ask.titleTokens, ...ask.artistTokens].join(' '), { types: ['songs'], limit: 12 });
    let best = null;
    for (const hit of q.songs || []) {
      const titleWords = words(hit.title, 240).filter((w) => !['the', 'a', 'an'].includes(w));
      if (!titleWords.length) continue;
      const covered = titleWords.filter((w) => ask.titleTokens.some((x) => near(w, x))).length / titleWords.length;
      if (covered < 0.6) continue;
      if (ask.artistTokens.length && !allIn(ask.artistTokens, words(hit.artist || '', 240))) continue;
      const score = covered * 10 + (avoid.has(hit.id) ? 0 : 1) + (hit.score || 0) / 1000;
      if (!best || score > best.score) best = { hit, score };
    }
    if (best) return fromSong(best.hit);
    if (ask.artistTokens.length) return null;   // a named song by a named artist that is not here: no stand-in
  }

  // an artist ("something by X", "some X", or a bare name after "play")
  const who = ask.artistTokens.length ? ask.artistTokens : ask.titleTokens;
  // "Simon and Garfunkel" is spoken for "Simon & Garfunkel": the joining word is left out of the search
  const qa = query(ix, who.filter((w) => w !== 'and' && w !== 'n').join(' '), { types: ['artists'], limit: 5 });
  for (const hit of qa.artists || []) {
    const nameWords = words(hit.title, 240).filter((w) => !['the', 'a', 'an', 'and'].includes(w));
    if (!nameWords.length || !allIn(nameWords, who)) continue;
    const key = fold(hit.title);
    const theirs = list.filter((t) => fold(typeof t.artist === 'string' ? t.artist.trim() : '') === key);
    const pick = theirs.find((t) => !avoid.has(String(t.id))) || theirs[0];
    if (pick) return { trackId: String(pick.id), title: pick.title || '', artist: pick.artist || '', kind: 'artist', said };
  }
  return null;
}
