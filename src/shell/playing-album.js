// playing-album.js — what the record shows for the song that is playing (R2-03). Pure.
//
// The record is the album: its label is the album's own art (or a generated label) and the dot display shows the album track that plays.
// A queue that is not one album (Right now, All Songs, a search pick) still plays songs that each belong to an album, so the record wears
// THAT song's album and the display shows THAT song's number on it, changing at every song. The built-in demo label is only ever for the
// demo record itself. A song that belongs to no album in the library (a loose file in a mixed queue) wears a neutral Runout label that
// names the queue, never the demo swirl.

/** albums: coverflow albums ({ id, title, artist, coverUrl?, tracks: [{ id }] }). -> Map(trackId -> { album, index }) */
export function indexTracksByAlbum(albums) {
  const m = new Map();
  for (const a of albums || []) {
    if (!a || a.builtin || !Array.isArray(a.tracks)) continue;
    a.tracks.forEach((t, i) => { if (t && t.id != null && !m.has(t.id)) m.set(t.id, { album: a, index: i }); });
  }
  return m;
}

/** The label for a mixed queue whose song is in no album: a generated label (never the demo), named for the queue. */
export function queueLabel(name) {
  const title = String(name || 'Your queue');
  return { id: 'runout-queue:' + title, title, artist: 'Runout' };
}

/**
 * queue: { albumId, index, items: [{ id }] } | null      albumMeta: the album on the platter (null for a mixed queue / a loose file)
 * lookup(trackId) -> { album, index } | null             queueName: what a mixed queue is called ('Right now', 'Songs', ...)
 * -> { label: album object | null (null = the demo swirl, only for the demo / nothing loaded), trackIndex, trackCount, album: album | null, mixed }
 */
export function playingRecord({ queue = null, albumMeta = null, lookup = () => null, queueName = '' } = {}) {
  if (albumMeta && albumMeta.builtin) return { label: null, trackIndex: queue ? queue.index : 0, trackCount: queue ? queue.items.length : 1, album: null, mixed: false };
  if (albumMeta) return { label: albumMeta, trackIndex: queue ? queue.index : 0, trackCount: queue ? queue.items.length : 1, album: albumMeta, mixed: false };
  if (!queue || !Array.isArray(queue.items) || !queue.items.length) return { label: null, trackIndex: 0, trackCount: 1, album: null, mixed: false };
  const it = queue.items[queue.index] || null;
  const hit = it && it.id != null ? lookup(it.id) : null;
  if (hit && hit.album) {
    const n = Array.isArray(hit.album.tracks) ? hit.album.tracks.length : 1;
    return { label: hit.album, trackIndex: hit.index, trackCount: Math.max(1, n), album: hit.album, mixed: true };
  }
  // in no album: a neutral label, and no track number that pretends to be an album's (one pip, the title on the display)
  return { label: queueLabel(queueName), trackIndex: 0, trackCount: 1, album: null, mixed: true };
}
