// Plain-words text for failures shown to the listener (toasts). Never filenames, byte offsets or native stack text.
export const LOST_ACCESS = 'Runout lost access to your music. Tap Allow.';

/** True for a failed native read / storage permission failure (DeviceReadError, "native read failed at 0 (+640044) of x.wav: permission"). */
export function isAccessError(e) {
  if (!e) return false;
  const m = String((e && e.message) || e);
  return e.name === 'DeviceReadError' || /native read failed|permission|SecurityException|EACCES|not allowed to read/i.test(m);
}

/** A title short enough for a toast: shortened by whole words, never inside a word (a first word longer than n is cut as a last resort). */
export function shortTitle(t, n = 28) {
  const s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  let out = '';
  for (const w of s.split(' ')) { const next = out ? out + ' ' + w : w; if (next.length > n - 1) break; out = next; }
  out = out.replace(/[\s,.;:·•\/|–—-]+$/, '');
  return (out || s.slice(0, n - 1).trimEnd()) + '…';
}

/** What a decoder failure means to a listener (R7-11): the engine's own words ("Unable to decode audio data", "EncodingError: ...",
 *  "The buffer passed to decodeAudioData contains an unknown content type") never reach the screen. */
export const UNREADABLE = "the file looks damaged or is in a format Runout can't read";
const DECODER = /unable to decode|decodeaudiodata|encodingerror|decod(e|ing) (failed|error)|failed to decode|unknown content type|could not (be )?decod|demux|corrupt|invalid (audio )?(data|header|frame)|no audio (track|stream)|notsupportederror|media_err/i;

/** The reason half of "Cannot play X: <reason>": no file names, no byte offsets, no decoder jargon, capped. */
export function friendlyReason(e) {
  if (isAccessError(e)) return LOST_ACCESS;
  if (DECODER.test(String((e && (e.name + ' ' + e.message)) || e || ''))) return UNREADABLE;
  let m = String((e && e.message) || e || 'unknown error');
  m = m.replace(/\bat \d+ \(\+\d+\)/g, '').replace(/\b[\w .()\[\]-]+\.(wav|mp3|flac|ogg|opus|m4a|aac|aif+|wma)\b/gi, 'the file').replace(/\(\+?\d{4,}\)/g, '').replace(/\s+/g, ' ').trim();
  return m.length > 70 ? m.slice(0, 69).trimEnd() + '…' : m;
}

/** The whole toast line for a track that will not play. */
export function playFailText(title, e) {
  if (isAccessError(e)) return LOST_ACCESS;
  return `Cannot play "${shortTitle(title) || 'this track'}": ${friendlyReason(e)}`;
}
