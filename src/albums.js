// ─────────────────────────────────────────────────────────────────────────────
// albums.js — pure album model: Vinyl vs CD classification + track grouping.
//
// No DOM, no browser globals (portable like model.js; tested in
// test/albums.test.mjs). library.js feeds it plain track records and only
// does UI/file work around the result.
//
// THE RULE (decided here; see HANDOFF.md "Albums"):
//   An album is a CD if its album tag, or any folder in the track's path,
//   carries a disc label, otherwise it is a Vinyl. A disc label is the word
//   CD / Disc / Disk (any case), an optional single separator (space, ".",
//   "-", "_"), then a 1-2 digit number, standing alone as a word:
//       "CD1"  "cd 2"  "CD-3"  "Disc 2"  "Disk_1"  "Album [CD1]"  "Album (Disc 2)"
//   Optional trailing "of N" / "/N" is allowed ("Disc 1 of 2").
//   NOT a label: "CD" with no number, "Discovery", "ACD1" (no word boundary),
//   "CD123" (3 digits), a bare disc-number ID3 tag (a disc tag orders discs
//   but does not on its own make a CD: plenty of vinyl box sets have "1/2").
//   A multi-disc CD is ONE album with several discs; each disc is presented
//   as its own CD (see shelfItems).
//
// TAGS (tags.js feeds track records optional `trackNo` / `discNo` numbers):
//   - Track order inside a disc: tracks WITH a track number first, by number
//     (ties and missing numbers fall back to natural file-path order).
//   - A disc-number tag NEVER decides Vinyl vs CD (rule above is unchanged, on
//     purpose: a lone "1/2" tag is common on vinyl rips and box sets). It only
//     (a) orders a vinyl album's tracks disc-major (disc, then track) and
//     (b) places a track that has no label number of its own on the right
//     disc of an album that IS a CD by label (label number wins over the tag).
// ─────────────────────────────────────────────────────────────────────────────

export const KIND_VINYL = 'vinyl';
export const KIND_CD = 'cd';

// Group 1 = disc number. Boundaries are explicit (not \b) so "_" counts as a
// separator: leading edge = start or non-alphanumeric; trailing = not a digit/letter.
const DISC_LABEL = /(?:^|[^a-z0-9])(?:cd|disc|disk)[\s._-]?0*(\d{1,2})(?:\s*(?:of|\/)\s*\d{1,2})?(?![a-z0-9])/i;

/** Disc number from a label found in `text`, or null. "CD 02" -> 2. */
export function discNumberFromLabel(text) {
  if (typeof text !== 'string') return null;
  const m = DISC_LABEL.exec(text);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 1 ? n : null;
}

/** Remove the disc label (and the bracket/dash debris around it) from a title. */
export function stripDiscLabel(text) {
  if (typeof text !== 'string') return '';
  // Swallow one optional opening/closing bracket around the label too.
  const re = /\s*[[(]?\s*(?<![a-z0-9])(?:cd|disc|disk)[\s._-]?0*\d{1,2}(?:\s*(?:of|\/)\s*\d{1,2})?(?![a-z0-9])\s*[\])]?/gi;
  let s = text.replace(re, ' ');
  s = s.replace(/\s+[-–—:,]\s*$/, '').replace(/^\s*[-–—:,]\s+/, '');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Classify an album from the places a disc label can hide.
 *   input = { album?: string, folders?: string[] }   (folders: path segments, root→leaf)
 * Returns { kind, disc }: disc is the 1-based disc number for a CD, else null.
 * The album tag wins over folders; deeper folders win over shallower ones.
 */
export function classifyAlbum({ album = '', folders = [] } = {}) {
  const sources = [album, ...[...folders].reverse()];
  for (const s of sources) {
    const disc = discNumberFromLabel(s);
    if (disc != null) return { kind: KIND_CD, disc };
  }
  return { kind: KIND_VINYL, disc: null };
}

/** "/Music/Artist/Album CD1/01 x.mp3" -> ['Music','Artist','Album CD1'] */
export function foldersOf(path) {
  if (typeof path !== 'string' || !path) return [];
  const parts = path.split(/[\\/]+/).filter(Boolean);
  parts.pop(); // the file name
  return parts;
}

const validNo = (n) => Number.isInteger(n) && n >= 1;

/** Within one disc: numbered tracks by number, then the rest; path order breaks ties. */
function compareTracks(x, y) {
  const hx = validNo(x.trackNo), hy = validNo(y.trackNo);
  if (hx && hy && x.trackNo !== y.trackNo) return x.trackNo - y.trackNo;
  if (hx !== hy) return hx ? -1 : 1;
  return naturalCmp(x.path || x.title || '', y.path || y.title || '');
}

/** Vinyl albums: disc tag major (untagged = disc 1), then compareTracks. */
function compareVinyl(x, y) {
  const dx = validNo(x.discNo) ? x.discNo : 1, dy = validNo(y.discNo) ? y.discNo : 1;
  return dx - dy || compareTracks(x, y);
}

function naturalCmp(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Group tracks into albums.
 *   track = { title, artist, albumArtist?, album?, path?, ... }  (extra fields pass through)
 * The album name is the album tag; with no tag it falls back to the track's
 * parent folder (stripped of disc label), then to the title. Disc-labelled
 * variants of one album (tags "X CD1" / "X CD2", or folders) merge into ONE
 * album keyed by (artist, label-stripped name).
 *
 * Returns albums: { key, title, artist, kind, discs: [{ number, tracks }], tracks }
 *   - vinyl: one pseudo-disc (number 1); kind 'vinyl'
 *   - cd: discs sorted by number; a CD track with no number in an album that
 *     has numbered discs joins the lowest-numbered disc (1 if none).
 * Output order is stable: by artist, then title.
 */
const GENERIC_FOLDER_RE = /^(download|downloads|recordings?|voice recorder|voice recordings?|documents?|sounds?|audio|music|ringtones?|notifications?|alarms?|podcasts?|bluetooth|whatsapp.*|telegram.*|dcim|movies|0)$/i;
const UNKNOWN_ARTIST_RE = /^\s*(unknown artist|<unknown>|unknown|)\s*$/i;

export const UNSORTED_PAGE = 250;   // loose files per "Unsorted (...)" record

export function groupTracks(tracks) {
  const byKey = new Map();
  for (const t of tracks) {
    const folders = foldersOf(t.path);
    const rawAlbum = (t.album && String(t.album).trim()) || folders[folders.length - 1] || t.title || '';
    const { kind, disc } = classifyAlbum({ album: rawAlbum, folders });
    const title = stripDiscLabel(rawAlbum) || rawAlbum;
    const artist = (t.albumArtist && String(t.albumArtist).trim()) || t.artist || 'Unknown Artist';
    // Untagged files (no album tag, no artist: a voice memo or a download in Download/) are not an album called "Download" by "Unknown Artist":
    // they gather in "Unsorted (<folder>)", which sorts last and stays out of the artist list.
    const unsorted = (!folders.length || GENERIC_FOLDER_RE.test(folders[folders.length - 1])) && !(t.album && String(t.album).trim()) && UNKNOWN_ARTIST_RE.test(artist) && !(t.albumArtist && String(t.albumArtist).trim());
    const shownTitle = unsorted ? `Unsorted (${(folders[folders.length - 1] || 'no folder').slice(0, 40)})` : title;
    const key = `${norm(artist)}\0${norm(shownTitle)}`;
    let a = byKey.get(key);
    if (!a) { a = { key, title: shownTitle, artist, unsorted, isCd: false, byDisc: new Map() }; byKey.set(key, a); }
    // Any labelled member makes the whole album a CD (tags often label only some tracks).
    if (kind === KIND_CD) a.isCd = true;
    const d = kind === KIND_CD ? disc : null;
    if (!a.byDisc.has(d)) a.byDisc.set(d, []);
    a.byDisc.get(d).push(t);
  }

  const out = [];
  for (const a of byKey.values()) {
    const sortTracks = (arr) => arr.sort(compareTracks);
    let discs;
    if (a.isCd) {
      const nums = [...a.byDisc.keys()].filter((n) => n != null).sort((x, y) => x - y);
      const home = nums.length ? nums[0] : 1;
      const merged = new Map();
      for (const [n, arr] of a.byDisc) {
        for (const t of arr) {
          const k = n != null ? n : (validNo(t.discNo) ? t.discNo : home);
          if (!merged.has(k)) merged.set(k, []);
          merged.get(k).push(t);
        }
      }
      discs = [...merged.entries()].sort((x, y) => x[0] - y[0])
        .map(([number, arr]) => ({ number, tracks: sortTracks(arr) }));
    } else {
      discs = [{ number: 1, tracks: [...a.byDisc.values()].flat().sort(compareVinyl) }];
    }
    const all = discs.flatMap((d) => d.tracks);
    // A phone with thousands of loose files in Music/ or Download/ would put ALL of them in one "Unsorted (...)" record: split it in pages so every
    // page is a record the shelf can show and the track list can hold (every song is also in the Songs list).
    if (a.unsorted && all.length > UNSORTED_PAGE) {
      const pages = Math.ceil(all.length / UNSORTED_PAGE);
      for (let p = 0; p < pages; p++) {
        const part = all.slice(p * UNSORTED_PAGE, (p + 1) * UNSORTED_PAGE);
        out.push({ key: `${a.key}\0p${p + 1}`, title: `${a.title} ${p + 1}/${pages}`, artist: a.artist, unsorted: true, kind: KIND_VINYL, discs: [{ number: 1, tracks: part }], tracks: part });
      }
      continue;
    }
    out.push({
      key: a.key, title: a.title, artist: a.artist, unsorted: !!a.unsorted,
      kind: a.isCd ? KIND_CD : KIND_VINYL,
      discs, tracks: all,
    });
  }
  out.sort((x, y) => (x.unsorted ? 1 : 0) - (y.unsorted ? 1 : 0) || naturalCmp(x.artist, y.artist) || naturalCmp(x.title, y.title));
  return out;
}

/**
 * What the shelf shows: a vinyl is one item; a CD album is one item PER DISC
 * (multi-disc = several CDs). `label` is e.g. "Title" for vinyl / single-disc
 * CD, "Title · CD 2" for a disc of a multi-disc set.
 */
export function shelfItems(albums) {
  const items = [];
  for (const a of albums) {
    if (a.kind === KIND_VINYL) {
      items.push({ id: a.key, kind: KIND_VINYL, label: a.title, album: a, disc: null, tracks: a.tracks });
      continue;
    }
    const multi = a.discs.length > 1;
    for (const d of a.discs) {
      items.push({
        id: `${a.key}\0cd${d.number}`, kind: KIND_CD,
        label: multi ? `${a.title} · CD ${d.number}` : a.title,
        album: a, disc: d.number, tracks: d.tracks,
      });
    }
  }
  return items;
}

// ── "Play all" order ─────────────────────────────────────────────────────────
const cmpNum = (a, b) => (a || 0) - (b || 0);
/** An artist's songs (search order) as one queue: album by album (A to Z), disc then track number inside each album, untagged numbers last, then title; stable. */
export function orderForPlayAll(list) {
  return (Array.isArray(list) ? list : []).map((t, i) => [t, i]).sort((x, y) => {
    const a = x[0], b = y[0];
    return String(a.album || '').localeCompare(String(b.album || '')) || cmpNum(a.discNo || 1, b.discNo || 1) || cmpNum(a.trackNo || 1e6, b.trackNo || 1e6) || String(a.title || '').localeCompare(String(b.title || '')) || x[1] - y[1];
  }).map((x) => x[0]);
}

// ── multi-disc CD sets (R9-05) ───────────────────────────────────────────────
// Each disc of a CD set is its own shelf item, id "<album key>\0cd<n>" (shelfItems). Play album on one disc plays on through the
// set: at the end of a disc (or Next on its last track) the next disc of the same album goes into the player.
/** The album key and disc number a CD disc's shelf id carries, or null (a vinyl, a one-disc id, anything else). */
export function discOfId(id) {
  const m = /^([\s\S]*)\0cd(\d+)(?:#\d+)?$/.exec(String(id ?? ''));
  return m ? { key: m[1], disc: parseInt(m[2], 10) } : null;
}
/**
 * The index in `items` (shelf / carousel items, each with an `id`) of the disc of the same CD set that comes after (dir 1) or before
 * (dir -1) items[index], by disc number whatever the sort order, or -1 (not a CD set, or the last / first disc).
 */
export function siblingDisc(items, index, dir = 1) {
  const list = Array.isArray(items) ? items : [];
  const me = list[index] && discOfId(list[index].id);
  if (!me) return -1;
  let best = -1, bestDisc = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i] && discOfId(list[i].id);
    if (!o || o.key !== me.key || o.disc === me.disc || (dir > 0 ? o.disc < me.disc : o.disc > me.disc)) continue;
    if (best < 0 || (dir > 0 ? o.disc < bestDisc : o.disc > bestDisc)) { best = i; bestDisc = o.disc; }
  }
  return best;
}
