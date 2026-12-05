# All Songs

A drawer section (after Albums) listing every song on the device as one flat list. Code: `src/songs/songs-model.js` (pure: fold, sort keys, search, A-Z letters, cached by array identity), `src/songs/songs-view.js` (DOM, virtualised through the row height `ROW_H = 56`), `src/songs/songs.css`; wired in `src/main.js` (`playOrdered`, the Back layer `songs-select`).

- Sort: Title, Artist, Album, Newest, Length (tap the active chip to reverse). The choice is remembered per viewer (`runout.songs.view`).
- Search folds case and accents; the count line says "N songs" (or "n of N" while searching).
- Tap a row: plays that song and queues the rest in list order. The vinyl draws one band per queued track, so the queue is capped at 300 around the tapped song.
- Select (or long press): checkboxes and a bottom bar "Make tape from N songs" / "Add to tape ▸". The row "+" adds to the last-used tape, or makes a new one.
- Lock / AOD: the section is a frozen surface while locked (no taps pass): `src/devicemode/default-faces.js` registers an empty `songs` face (before that the generic "every button is live" fallback applied, a real defect found by `verify-integration.py`). Only the lock key and the mini bar stay live.
- Resume: an All Songs session has no album record (`state.albumId` is null), so it is not saved for Resume. Known limit; the on-device list says so. Back closes select mode first, then leaves the section.
- Tests: `test/songs-model.test.mjs`, `scripts/verify-songs.py` (20,035 rows, 3 viewports). Scroll performance at 20,000 rows on a real phone is unconfirmed.

# One-tap mixtapes

`src/mixtape-quick.js` (pure) and `src/mixtape-ui.js`: `makeAlbumTape`, `quickMake`, `addToTape`, `quickMix`. A tape is filled side A then side B within `MAX_SONGS_PER_SIDE` and the minutes cap (read from the model); leftovers become further tapes or are reported. Names are `<Album> / <Artist>`. The snackbar offers Play, Edit and Undo.
