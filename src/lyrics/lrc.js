// lrc.js — lyrics as data: parse LRC (plain and "enhanced" word-timed), plain text, and ID3 SYLT lines into one shape, and answer
// "which line / which word is being sung at time t". Pure, no DOM.
//
// Shape: { synced: boolean, lines: [{ t, end, text, words: [{ t, end, text }] | null }] }
//   synced lines are sorted by t; `end` is the next line's t (the last line ends at the track's end or t + 6 s);
//   plain (unsynced) lyrics have t = null on every line.
// Supported LRC: [mm:ss], [mm:ss.x], [mm:ss.xx], [mm:ss.xxx], [h:mm:ss.xx] is not standard and not accepted; several stamps on one line
// ("[00:12.00][01:30.00]chorus"); [offset:+/-ms]; metadata tags ([ar:], [ti:], [length:] ...) are ignored; enhanced word stamps
// "<00:12.30>word <00:12.80>word". A line with a stamp and no text is an instrumental gap (kept, empty text).

const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;

const toSec = (m, s, f) => Number(m) * 60 + Number(s) + (f ? Number(f) / Math.pow(10, f.length) : 0);

export function looksLikeLrc(text) {
  if (typeof text !== 'string') return false;
  let n = 0;
  for (const line of text.split('\n')) if (/^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(line) && ++n >= 2) return true;
  return false;
}

/** Parse LRC text. Returns null when no line carries a time stamp. */
export function parseLrc(text, durationSec = 0) {
  if (typeof text !== 'string' || !text) return null;
  let offset = 0;
  const out = [];
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const off = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line);
    if (off) { offset = Number(off[1]) / 1000; continue; }
    STAMP.lastIndex = 0;
    const stamps = [];
    let m, last = 0;
    while ((m = STAMP.exec(line)) && m.index === last) { stamps.push(toSec(m[1], m[2], m[3])); last = STAMP.lastIndex; }
    if (!stamps.length) continue;                      // metadata ([ar:...]) or an unstamped line
    const body = line.slice(last);
    const words = parseWords(body);
    const plain = (words ? words.map((w) => w.text).join('') : body).replace(/\s+/g, ' ').trim();
    for (const t of stamps) out.push({ t, text: plain, words: words ? words.map((w) => ({ ...w })) : null });
  }
  if (!out.length) return null;
  // LRC offset: positive = lyrics come earlier (the standard's sense)
  for (const l of out) { l.t = Math.max(0, l.t - offset); if (l.words) for (const w of l.words) w.t = Math.max(0, w.t - offset); }
  return finish(out, durationSec);
}

function parseWords(body) {
  WORD.lastIndex = 0;
  if (!WORD.test(body)) return null;
  WORD.lastIndex = 0;
  const words = [];
  let m, prev = null;
  while ((m = WORD.exec(body))) {
    if (prev) prev.text = body.slice(prev.from, m.index);
    prev = { t: toSec(m[1], m[2], m[3]), from: WORD.lastIndex, text: '' };
    words.push(prev);
  }
  if (prev) prev.text = body.slice(prev.from);
  const leading = body.slice(0, body.search(WORD));
  if (leading.trim() && words.length) words[0].text = leading + words[0].text;
  return words.filter((w) => w.text.length).map((w) => ({ t: w.t, text: w.text, end: 0 }));
}

function finish(lines, durationSec) {
  lines.sort((a, b) => a.t - b.t);
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    lines[i].end = next ? next.t : (durationSec > lines[i].t ? durationSec : lines[i].t + 6);
    const w = lines[i].words;
    if (w) for (let k = 0; k < w.length; k++) w[k].end = k + 1 < w.length ? w[k + 1].t : lines[i].end;
  }
  return { synced: true, lines };
}

/** ID3 SYLT entries [{ t, text }] -> the same shape. SYLT often splits a line into syllables; a new line starts where the text begins with
 *  a newline in the tag (already stripped by tags.js) or when the gap since the last syllable is over 1.2 s. */
export function fromSylt(entries, durationSec = 0) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const sorted = entries.filter((e) => Number.isFinite(e.t)).sort((a, b) => a.t - b.t);
  const looksSyllabic = sorted.filter((e) => e.text && !/\s/.test(e.text.trim())).length > sorted.length * 0.6 && sorted.length > 40;
  if (!looksSyllabic) return finish(sorted.map((e) => ({ t: e.t, text: (e.text || '').trim(), words: null })), durationSec);
  const lines = [];
  let cur = null;
  for (const e of sorted) {
    if (!cur || e.t - cur.lastT > 1.2) { cur = { t: e.t, text: '', words: [], lastT: e.t }; lines.push(cur); }
    cur.words.push({ t: e.t, text: e.text, end: 0 });
    cur.lastT = e.t;
  }
  for (const l of lines) { l.text = l.words.map((w) => w.text).join('').replace(/\s+/g, ' ').trim(); delete l.lastT; }
  return finish(lines, durationSec);
}

/** Plain lyrics: one line per text line, no times. */
export function fromPlain(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((s) => s.trim());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  return { synced: false, lines: lines.map((text) => ({ t: null, end: null, text, words: null })) };
}

/** Whatever text came in: LRC if it has stamps, else plain. */
export function fromText(text, durationSec = 0) {
  return looksLikeLrc(text) ? parseLrc(text, durationSec) : fromPlain(text);
}

/** Index of the line sung at time t (-1 before the first line, or for unsynced lyrics). Binary search. */
export function lineAt(lyr, t) {
  if (!lyr || !lyr.synced || !lyr.lines.length || !(t >= lyr.lines[0].t)) return -1;
  let lo = 0, hi = lyr.lines.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lyr.lines[mid].t <= t) lo = mid; else hi = mid - 1; }
  return lo;
}

/**
 * Karaoke progress inside a line: 0..1 of the line's text that has been sung at t. With word stamps it is exact per word (a word fills
 * linearly over its own time); without them the line fills linearly over at most its first 85 % (singers rarely hold to the next line).
 * Returns { index, fill, word } where `word` is the index of the word being sung (or -1).
 */
export function progressAt(lyr, t) {
  const index = lineAt(lyr, t);
  if (index < 0) return { index, fill: 0, word: -1 };
  const l = lyr.lines[index];
  if (l.words && l.words.length) {
    const total = l.words.reduce((n, w) => n + w.text.length, 0) || 1;
    let done = 0;
    for (let k = 0; k < l.words.length; k++) {
      const w = l.words[k];
      if (t < w.t) return { index, fill: done / total, word: k - 1 };
      if (t < w.end) return { index, fill: (done + w.text.length * Math.min(1, (t - w.t) / Math.max(0.05, w.end - w.t))) / total, word: k };
      done += w.text.length;
    }
    return { index, fill: 1, word: l.words.length - 1 };
  }
  const span = Math.max(0.3, (l.end - l.t) * 0.85);
  return { index, fill: Math.min(1, (t - l.t) / span), word: -1 };
}

/** The pieces a karaoke line is drawn in: its timed words (or syllables) as given, else its words with their trailing space. Pieces
 *  without a space between them (syllables) are drawn as adjacent spans, so a word never breaks across lines. */
export function karaokeSegments(line) {
  if (!line) return [];
  if (line.words && line.words.length) return line.words.map((w) => w.text).filter((x) => x.length);
  const t = String(line.text || '');
  return t ? t.match(/\S+\s*/g) || [] : [];
}
/** How far each piece is sung (0..1) when the whole line is `fill` sung, counted in characters like progressAt. */
export function segmentFills(segs, fill) {
  const total = segs.reduce((n, s) => n + s.length, 0);
  if (!total) return segs.map(() => 0);
  const target = Math.max(0, Math.min(1, Number(fill) || 0)) * total;
  let at = 0;
  return segs.map((s) => { const f = Math.max(0, Math.min(1, (target - at) / s.length)); at += s.length; return f; });
}
