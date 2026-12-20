# All Songs

A drawer section (after Albums). Two rungs of one zoom ladder (`songsLadder()` in `src/songs/songs-view.js`, detected by the vendored zoom ladder's `attachPinchLadder`):

- **Arc** (the bespoke view, the default): `src/songs/songs-arc.js` (DOM) over `src/songs/songs-arc-model.js` (pure: bucketing, geometry, angle <-> value). A big machined dial whose centre is off-screen, hugging the BOTTOM edge in portrait and the LEFT edge in landscape. The inner ring has four fixed spokes, All / Genre / Artist / Year (a radiogroup: tap one, drag along the inner ring, or arrow keys). The outer ring carries that category's values (title letters, genres, artists A-Z, years oldest first, with No genre / Unknown artist / No year last) as ticks spun behind a fixed accent pointer: drag along it (a flick coasts, then snaps), tap a tick, wheel, or arrow keys on the `role="slider"` (aria-valuetext names the value and its song count). The songs of the value under the pointer are listed above the dial (first 120; "N more" zooms out); a tap plays from that song with the rest of the value queued, Play all plays the value. The category and the value per category are remembered (`runout.songs.arc`). Reduced motion: no coast, no eased spin, no scale fade.
- **List**: the flat list below. Fingers together (or ctrl+wheel down) over the arc, its List cell, or "N more" show it; fingers apart over it, its Arc chip, or Back return to the arc. The last view is remembered (`runout.songs.layout`). The shared shelf (`src/browse/shelf.js`) is not used: it draws every item as a button, while this list is virtualised and has search, sorting and select.
- Back: select mode first (`songs-select`), then list -> arc (`songs-list`), then the section. The verify scripts that test the list (`verify-songs.py`, `verify-integration.py`, `verify-csp.py`) open the list rung through `SONGS_LIST_INIT` / `SONGS_LIST_GO` in `scripts/basics_common.py`; the arc is checked by `verify-tour.py`'s `songs arc` step and `test/songs-arc*.test.mjs`.

The list shows every song on the device as one flat list. Code: `src/songs/songs-model.js` (pure: fold, sort keys, search, A-Z letters, cached by array identity), `src/songs/songs-view.js` (DOM, virtualised through the row height `ROW_H = 56`), `src/songs/songs.css`; wired in `src/main.js` (`playOrdered`, the Back layer `songs-select`).

- Sort: Title, Artist, Album, Newest, Length (tap the active chip to reverse). The choice is remembered per viewer (`runout.songs.view`).
- Search folds case and accents; the count line says "N songs" (or "n of N" while searching).
- Tap a row: plays that song and queues the rest in list order. The vinyl draws one band per queued track, so the queue is capped at 300 around the tapped song.
- Select (or long press): checkboxes and a bottom bar "Make tape from N songs" / "Add to tape ▸". The row "+" adds to the last-used tape, or makes a new one.
- Lock / AOD: the section is a frozen surface while locked (no taps pass): `src/devicemode/default-faces.js` registers an empty `songs` face (before that the generic "every button is live" fallback applied, a real defect found by `verify-integration.py`). Only the lock key and the mini bar stay live.
- Resume: an All Songs session has no album record (`state.albumId` is null), so it is not saved for Resume. Known limit; the on-device list says so. Back closes select mode first, then leaves the section.
- Tests: `test/songs-model.test.mjs`, `scripts/verify-songs.py` (20,035 rows, 3 viewports). Scroll performance at 20,000 rows on a real phone is unconfirmed.

# One-tap mixtapes

`src/mixtape-quick.js` (pure) and `src/mixtape-ui.js`: `makeAlbumTape`, `quickMake`, `addToTape`, `quickMix`. A tape is filled side A then side B within `MAX_SONGS_PER_SIDE` and the minutes cap (read from the model); leftovers become further tapes or are reported. Names are `<Album> / <Artist>`. The snackbar offers Play, Edit and Undo.
