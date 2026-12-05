// A fake of the native DeviceLibrary plugin (native/android/DeviceLibraryPlugin.java), same method names and
// result shapes. Pure ES module with no Node imports: the node tests AND the Playwright harness page use it.
//
//   const fake = createFakeNative({ rows: [...], bytesFor: (row) => Uint8Array, permission: 'prompt' });
//   fake.rows            the MediaStore table (mutate it, then call fake.touch() to bump the generation)
//   fake.calls           per-method call counts; fake.log = every call in order
//   fake.maxInflightReads / fake.fail(...) hooks for concurrency and error tests

export function makeRow(i, over = {}) {
  const id = 1000 + i;
  return {
    id, name: `Track ${i}.mp3`, title: `Track ${i}`, artist: 'Artist', album: 'Album', albumId: 7, albumArtist: '', genre: '',
    track: i + 1, cdTrack: '', disc: '', year: 2001, durationMs: 180000, size: 4000 + i, mime: 'audio/mpeg', modified: 1700000000 + i,
    data: '', relativePath: 'Music/Artist/Album/', volume: 'external_primary',
    isMusic: true, isRingtone: false, isAlarm: false, isNotification: false, isPodcast: false, ...over,
  };
}

/**
 * A realistic phone's MediaStore, edge cases included (what a real library looks like, unlike makeRow's tidy albums).
 * Every row here is AUDIO that the owner expects to find in the list, EXCEPT the ones flagged `expect: 'system'` (ringtones, alarms,
 * notification sounds: hidden by default behind a Settings switch) and `expect: 'skip'` (not audio at all / empty files, which are counted as skipped).
 * `expect: 'listed'` is the default. Returns { rows, listed, system, skip } counts too.
 */
export function edgeRows({ start = 0 } = {}) {
  let n = start;
  const rows = [];
  const add = (over, expect = 'listed') => { const r = makeRow(n++, { album: 'Edge', relativePath: 'Music/Edge/', ...over }); r.expect = expect; rows.push(r); return r; };
  // no tags at all (MediaStore writes <unknown> / '' / null)
  add({ title: '', artist: '<unknown>', album: '<unknown>', name: 'untagged one.mp3', relativePath: 'Music/' });
  add({ title: '<unknown>', artist: '', album: '', name: 'untagged two.mp3', relativePath: 'Download/' });
  add({ title: null, artist: null, album: null, name: 'null tags.mp3', relativePath: 'Documents/' });
  // album artist differs from track artist (compilation); album artist only
  add({ title: 'Feat Track', artist: 'Guest', albumArtist: 'Host', album: 'Compilation' });
  add({ title: 'No Artist', artist: '', albumArtist: 'Only AA', album: 'AA Only' });
  // duration 0 / unknown / tiny clips
  add({ title: 'Zero Dur', durationMs: 0 });
  add({ title: 'Five Second Clip', durationMs: 5000 });
  add({ title: 'One Second', durationMs: 1000 });
  // IS_MUSIC = 0 but a real song / a voice memo / a podcast / an audiobook / a recording
  add({ title: 'Not Flagged Music', isMusic: false });
  add({ title: 'Voice memo 1', isMusic: false, relativePath: 'Recordings/Voice Recorder/', name: 'Voice 001.m4a', mime: 'audio/mp4', artist: '<unknown>', album: '<unknown>' });
  add({ title: 'Call with Mum', isMusic: false, relativePath: 'Recordings/Call/', name: 'call.amr', mime: 'audio/amr', artist: '<unknown>', album: '<unknown>' });
  add({ title: 'Episode 12', isMusic: false, isPodcast: true, relativePath: 'Podcasts/Show/', album: 'The Show' });
  add({ title: 'Chapter 1', isMusic: false, relativePath: 'Audiobooks/Book/', name: 'ch1.m4b', mime: 'audio/mp4', album: 'The Book' });
  add({ title: 'WhatsApp Audio 1', isMusic: false, relativePath: 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Audio/', name: 'AUD-1.opus', mime: 'audio/ogg', artist: '<unknown>', album: '<unknown>' });
  add({ title: 'Telegram Voice', isMusic: false, relativePath: 'Telegram/Telegram Audio/', name: 'voice.ogg', mime: 'audio/ogg', artist: '<unknown>', album: '<unknown>' });
  // formats the WebView cannot decode: still LISTED (greyed, with the reason on a tap)
  add({ title: 'Old WMA', name: 'old.wma', mime: 'audio/x-ms-wma' });
  add({ title: 'Midi Tune', name: 'tune.mid', mime: 'audio/midi' });
  add({ title: 'Wav File', name: 'x.wav', mime: 'audio/x-wav' });
  add({ title: 'Mislabelled M4A', name: 'm.m4a', mime: 'video/mp4' });
  add({ title: 'Octet Stream MP3', name: 'o.mp3', mime: 'application/octet-stream' });
  for (const [ext, mime] of [['aac', 'audio/aac'], ['opus', 'audio/ogg'], ['ogg', 'audio/ogg'], ['flac', 'audio/flac'], ['mp3', 'audio/mpeg']]) add({ title: `Format ${ext}`, name: `f.${ext}`, mime });
  // SD card / second volume
  add({ title: 'On The SD Card', volume: '1A2B-3C4D', relativePath: 'Music/SD/', album: 'SD Album' });
  add({ title: 'SD Card Two', volume: '1A2B-3C4D', relativePath: 'Music/SD/', album: 'SD Album' });
  // unicode, RTL, emoji, very long
  add({ title: '日本語のタイトル', artist: '歌手', album: 'アルバム', name: '日本語.mp3' });
  add({ title: 'أغنية', artist: 'فنان', album: 'ألبوم', name: 'arabic.mp3' });
  add({ title: 'Emoji 🎵 Song 🔥', artist: 'DJ 🎧', album: 'Party 🎉', name: 'e.mp3' });
  add({ title: 'L'.repeat(400), artist: 'A'.repeat(300), album: 'B'.repeat(300), name: 'long.mp3' });
  // duplicates: same title / artist / album in two files stay two songs
  add({ title: 'Same Song', artist: 'Dup', album: 'Dup Album', name: 'a.mp3', size: 5000 });
  add({ title: 'Same Song', artist: 'Dup', album: 'Dup Album', name: 'b.mp3', size: 5000 });
  // a file in the root of the volume, and a deep one
  add({ title: 'Root File', relativePath: '', name: 'root.mp3' });
  add({ title: 'Deep', relativePath: 'a/b/c/d/e/f/g/', name: 'deep.mp3' });
  // system sounds: hidden by default, listed with the Settings switch
  add({ title: 'Ringtone', isRingtone: true, isMusic: false, relativePath: 'Ringtones/', name: 'ring.mp3' }, 'system');
  add({ title: 'Alarm Tone', isAlarm: true, isMusic: false, relativePath: 'Alarms/', name: 'alarm.ogg', mime: 'audio/ogg' }, 'system');
  add({ title: 'Ding', isNotification: true, isMusic: false, relativePath: 'Notifications/', name: 'ding.ogg', mime: 'audio/ogg' }, 'system');
  // not songs: counted as skipped with a reason
  add({ title: 'cover', name: 'cover.jpg', mime: 'image/jpeg' }, 'skip');
  add({ title: 'empty', name: 'empty.mp3', size: 0 }, 'skip');
  const count = (k) => rows.filter((r) => r.expect === k).length;
  return { rows, listed: count('listed'), system: count('system'), skip: count('skip') };
}

/** `n` tidy rows spread over albums of 10, unique titles: the 20,000-song phone. */
export function bulkRows(n, start = 0) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i / 10);
    rows.push(makeRow(start + i, { title: `Song ${String(i).padStart(5, '0')}`, artist: `Artist ${a % 400}`, album: `Album ${a}`, name: `${String(i % 10 + 1).padStart(2, '0')} s${i}.mp3`, relativePath: `Music/Artist ${a % 400}/Album ${a}/`, track: (i % 10) + 1, size: 3000 + (i % 977), modified: 1700000000 + i }));
  }
  return rows;
}

export function createFakeNative({ rows = [], bytesFor = null, permission = 'prompt', afterRequest = 'granted', sdk = 34, art = {} } = {}) {
  const f = {
    rows, sdk, permission, afterRequest,
    calls: {}, log: [], listeners: new Map(), observing: false,
    failReads: 0,            // next N read() calls reject
    failReadAt: null,        // reject any read whose offset >= this
    readDelay: 0, inflightReads: 0, maxInflightReads: 0, bytesServed: 0,
    settingsOpened: 0, requested: 0,
    art,
  };
  const count = (n, a) => { f.calls[n] = (f.calls[n] || 0) + 1; f.log.push([n, a]); };
  const granted = () => f.permission === 'granted';
  const denyIfNeeded = () => { if (!granted()) { const e = new Error('permission'); e.code = 'denied'; throw e; } };
  const bytes = (row) => (bytesFor ? bytesFor(row) : new Uint8Array(row.size).map((_, i) => (i * 31 + row.id) & 255));
  const b64 = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };

  f.touch = () => { for (const fn of f.listeners.get('libraryChanged') || []) fn({}); };
  f.permissionStatus = async () => { count('permissionStatus'); return { state: f.permission, sdk: f.sdk }; };
  f.requestAccess = async () => {
    count('requestAccess'); f.requested++;
    if (f.permission === 'prompt' || f.permission === 'prompt-with-rationale') f.permission = f.afterRequest;
    return { state: f.permission, sdk: f.sdk };
  };
  f.openSettings = async () => { count('openSettings'); f.settingsOpened++; };
  f.generation = async () => {
    count('generation'); denyIfNeeded();
    let newest = 0;
    for (const r of f.rows) newest = Math.max(newest, r.modified);
    return { generation: `c|${f.rows.length}|${newest}|${f.genBump || 0}`, count: f.rows.length };
  };
  f.bump = () => { f.genBump = (f.genBump || 0) + 1; };
  f.signatures = async () => {
    count('signatures'); denyIfNeeded();
    const sig = [];
    for (const r of [...f.rows].sort((a, b) => a.id - b.id)) sig.push(r.id, r.size, r.modified);
    return { sig, volumes: [...new Set(['external_primary', ...f.rows.map((r) => r.volume || 'external_primary')])] };
  };
  f.poisonIds = new Set();   // a query that contains one of these ids throws (a poisoned row sinks the whole native batch, as a bad MediaStore row can)
  f.records = async ({ ids }) => {
    count('records', ids.length); denyIfNeeded();
    if (ids.length > 800) throw new Error('too many ids');
    if (f.poisonIds.size && ids.some((id) => f.poisonIds.has(id))) throw new Error('records failed: bad row');
    const set = new Set(ids);
    // like the real plugin, null columns come back as ''; `expect` is test bookkeeping and never crosses the bridge
    return { items: f.rows.filter((r) => set.has(r.id)).map(({ expect, ...r }) => { for (const k of Object.keys(r)) if (r[k] === null) r[k] = ''; return r; }), failed: 0 };
  };
  f.read = async ({ id, offset, length }) => {
    count('read'); denyIfNeeded();
    f.inflightReads++; f.maxInflightReads = Math.max(f.maxInflightReads, f.inflightReads);
    try {
      if (f.readDelay) await new Promise((r) => setTimeout(r, f.readDelay));
      if (f.failReads > 0) { f.failReads--; throw new Error('EIO'); }
      if (f.failReadAt !== null && offset >= f.failReadAt) throw new Error('EIO at offset');
      const row = f.rows.find((r) => r.id === id);
      if (!row) { const e = new Error('not found'); e.code = 'ENOENT'; throw e; }
      const all = bytes(row);
      const end = Math.min(all.length, offset + Math.min(length, 4 * 1024 * 1024));
      const part = all.subarray(Math.min(offset, all.length), end);
      f.bytesServed += part.length;
      return { data: b64(part), bytes: part.length, size: all.length, eof: end >= all.length };
    } finally { f.inflightReads--; }
  };
  f.art = async ({ id }) => { count('art'); denyIfNeeded(); return f.art[id] ? { data: f.art[id], mime: 'image/jpeg' } : { data: '' }; };
  f.addListener = async (name, fn) => {
    const set = f.listeners.get(name) || new Set(); set.add(fn); f.listeners.set(name, set);
    return { remove: () => set.delete(fn) };
  };
  f.startObserving = async () => { count('startObserving'); f.observing = true; };
  f.stopObserving = async () => { count('stopObserving'); f.observing = false; };
  return f;
}

// ── generated audio for the browser harness: a WAV with a sine tone, optionally behind an ID3v2.3 tag ──
export function makeWav(seconds = 2, freq = 440, rate = 22050) {
  const n = Math.floor(seconds * rate);
  const buf = new Uint8Array(44 + n * 2);
  const dv = new DataView(buf.buffer);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 9000), true);
  return buf;
}

/** ID3v2.3 header + TIT2/TPE1/TALB frames (latin1), then `rest` bytes. */
export function withId3(frames, rest = new Uint8Array(0), pad = 0) {
  const enc = (s) => Uint8Array.from([0, ...[...s].map((c) => c.charCodeAt(0) & 255)]);
  const parts = [];
  for (const [id, text] of Object.entries(frames)) {
    const body = enc(text);
    const h = new Uint8Array(10);
    for (let i = 0; i < 4; i++) h[i] = id.charCodeAt(i);
    new DataView(h.buffer).setUint32(4, body.length);
    parts.push(h, body);
  }
  if (pad) parts.push(new Uint8Array(pad));
  const size = parts.reduce((a, p) => a + p.length, 0);
  const head = Uint8Array.from([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
  const out = new Uint8Array(10 + size + rest.length);
  out.set(head, 0);
  let o = 10;
  for (const p of parts) { out.set(p, o); o += p.length; }
  out.set(rest, o);
  return out;
}
