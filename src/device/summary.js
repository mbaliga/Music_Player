// summary.js — the numbers the owner is shown after a scan (pure; no DOM). "Found 1,234 songs", the library header count and the
// Settings > Library block all read from here, so they can never disagree.
//
//   describeLibrary({ shown, albums, hidden, summary, lastScanAt, now })
//     shown     songs in the library right now (after the prefs filter)       albums  albums on the shelf
//     hidden    { total, systemSounds, short, folders }  (library.hidden)
//     summary   device source summary(): { songs, skippedCount, skipReasons, failedCount, volumes, rows }
//   -> { headline, found, lines: [string], hiddenText, skippedText, volumesText, agoText }
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const plural = (n, one, many) => `${fmt(n)} ${Number(n) === 1 ? one : many}`;

export const volumeLabel = (name) => (!name || name === 'external_primary' ? 'Phone storage' : name === 'internal' ? 'Internal' : /usb/i.test(name) ? 'USB drive' : 'SD card');

export function agoOf(ms, now = Date.now()) {
  if (!ms) return '';
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString('en-US');
}

export function hiddenText(hidden) {
  if (!hidden || !hidden.total) return '';
  const parts = [];
  if (hidden.systemSounds) parts.push(`${plural(hidden.systemSounds, 'ringtone or notification sound', 'ringtones and notification sounds')}`);
  if (hidden.short) parts.push(`${plural(hidden.short, 'short clip', 'short clips')}`);
  if (hidden.folders) parts.push(`${plural(hidden.folders, 'song', 'songs')} in left-out folders`);
  return `Hidden by your Settings: ${parts.join(', ')}`;
}

export function skippedText(summary) {
  if (!summary || !summary.skippedCount) return '';
  const r = Object.entries(summary.skipReasons || {}).map(([why, n]) => `${fmt(n)} ${why}`).join(', ');
  return `Skipped ${fmt(summary.skippedCount)}${r ? ` (${r})` : ''}`;
}

export function volumesText(summary) {
  const v = summary && summary.volumes ? Object.entries(summary.volumes) : [];
  if (v.length < 2 && !(v.length === 1 && v[0][0] !== 'external_primary')) return '';
  return v.map(([name, n]) => `${volumeLabel(name)} ${fmt(n)}`).join(' · ');
}

export function describeLibrary({ shown = 0, albums = 0, hidden = null, summary = null, lastScanAt = 0, now = Date.now() } = {}) {
  const ago = agoOf(lastScanAt || (summary && summary.lastScanAt), now);
  const headline = `${plural(shown, 'song', 'songs')} · ${plural(albums, 'album', 'albums')}`;
  const hid = hiddenText(hidden), skip = skippedText(summary), vols = volumesText(summary);
  const failed = summary && summary.failedCount ? `Could not read ${plural(summary.failedCount, 'file', 'files')}; Runout tries again on the next scan` : '';
  const lines = [headline, ago ? `Last scan ${ago}` : '', vols, hid, skip, failed].filter(Boolean);
  return { headline, found: `Found ${plural(shown, 'song', 'songs')}`, lines, hiddenText: hid, skippedText: skip, volumesText: vols, agoText: ago, failedText: failed };
}

/** The toast after a scan: "Found 1,234 songs" plus whatever is not in the list and why (kept short for one line of toast). */
export function foundToast(d) {
  const tail = [d.hiddenText ? `${d.hiddenText.replace('Hidden by your Settings: ', '')} hidden` : '', d.skippedText ? d.skippedText.toLowerCase() : ''].filter(Boolean);
  return tail.length ? `${d.found} · ${tail.join(' · ')}` : d.found;
}
