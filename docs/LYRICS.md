# Lyrics and Karaoke

A lyrics key (a page with a note) sits in every section header, before the lock key. It opens the Lyrics sheet for whatever song the engine plays: an album, a CD or a mixtape. Back, Escape or ✕ close it.

**Where lyrics come from** (`src/lyrics/provider.js`), first hit wins:
1. The song's own tags: ID3 `SYLT` (timed) and `USLT`, Vorbis `SYNCEDLYRICS` / `LYRICS` / `UNSYNCEDLYRICS` (FLAC, Ogg, Opus), MP4 `©lyr`. Read on demand with `readFileLyrics` (`src/tags.js`); never stored in the library index.
2. A `.lrc` file next to the song (folder scans only; `LibraryManager.lrcFor`). The Android phone library cannot see `.lrc` files: Android only lets an app with the audio permission list audio files.
3. LRCLIB (`https://lrclib.net`), a free, open lyrics database with no account or key, when Settings > Playback > "Find lyrics online" is on (default on) and the phone is online. Only title, artist, album and length are sent. `/api/get` first, then `/api/search` with the closest length within 4 s. Answers (and "not found", for a week) are cached in `localStorage['runout.lyrics.v1']`, 300 songs at most.

**The sheet** (`src/lyrics/panel.js`, `lyrics.css`): timed lyrics follow the engine position every frame, so a scratch, a reverse spin or the tonearm moves them with the music. Tapping a line on an album or CD moves the playhead there. Untimed lyrics show as text with a one-line note.

**Karaoke**: the Karaoke button shows the current line large, filling as it is sung (word by word with enhanced LRC `<mm:ss.xx>` stamps, otherwise across 85 % of the line), with the next line under it. **Vocals: On / Low / Off** (`src/lyrics/vocal-cut.js`) uses centre-channel cancellation (left minus right, with the bass below 160 Hz added back). It sits between the new `AudioEngine.deckBus` and `musicBus`, so ducking, the Booth's FX bus and the display's analyser are untouched. Mono songs cannot be cut and the sheet says so. Leaving the sheet always restores the vocals.

**Formats** (`src/lyrics/lrc.js`): `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]`, `[mm:ss.xxx]`, several stamps per line, `[offset:±ms]`, empty stamped lines as instrumental gaps, enhanced word stamps, SYLT syllables grouped into lines at pauses over 1.2 s.

**Tests**: `test/lyrics.test.mjs`. **Not verified**: the sheet and Karaoke view in a browser or on a phone (the Playwright verifiers could not run where this was built), the sound of the vocal cut on real songs, LRCLIB from the Android WebView.
