# STATE — Runout

Short status. The full handoff (section map, architecture, verified vs not, on-device checklist, open decisions) is `HANDOFF.md`; the overview is `README.md`.

## Where we are (beta candidate, 25 Dec 2026, branch `claude/beta-build`, review round 4)

**Beta candidate, not yet run on a phone.** Runout is a daily music player built round three objects: the **Turntable** (records and CDs),
**Mixtapes** (a stack of cassette jackets) and the **Radio** tuner, behind a pull-aside menu whose home is the **Library** (three stacks: Records,
Mixtapes, Songs). Four independent review rounds (25 Dec) were each fixed by parallel teams; the reviews are in the review pack, not in the repo.

What is built (desktop Chromium and node; Android plugins built by CI):
- **Turntable**: the disc's grooves drawn from the music itself (every track), scratch / reverse / brake, the linear tonearm, dot display, seek bar;
  the **Records** library over it (carousel with the tracklist printed on the sleeve's back, card file in portrait, record bin in landscape, grid,
  list; one pinch ladder); a CD player view. A mixed queue (Right now, Songs, search) puts each song on its own album's label.
- **Songs**: the arc dial and the list; **Right now** picks songs from time of day, walking / running pace, Health Connect heart rate and steps,
  battery and the audio output, says why on the player, and takes a Calmer / More energy nudge.
- **Mixtapes**: the jacket stack, editor, suggestions, one-tap tapes, two deck skins, AUTO / FLIP.
- **Radio**: tuner and tiles, public stations, six offline shows, the **You** and **You City** stations (Claude key, OpenAI-compatible server, GGUF
  through llama.cpp / Ollama, or ASOM; weather from Open-Meteo at a rounded position), **calling in**; keys kept in the phone's secure storage
  (Android Keystore).
- **Lyrics and karaoke** (tags, `.lrc`, LRCLIB; vocal cut), **Navidrome / Subsonic** (Settings > Sources; plain http only to the home network),
  search, the lock key and always-on display, the rhythm feed for Ebbflow, **Booth** (its touch plate keeps every word beside the face, never
  over a ring or the knob, R3-16; the big pad scratches the platter and Blend works on any vinyl record, R4-03; the plate and the effect pads
  are on screen when it opens, portrait and landscape down to 780 x 360, R4-04 / R4-07; opening it never starts playback, R4-05).

Not built: downloading and running a model inside Runout (R3-07); an expressive radio voice (R3-06); Right now learning with Runout closed
(an Android WorkManager job, R3-18); traffic on You City, because no source covers the listener's city without an account, a key or payment
(R3-17; README "Not built" has the detail; the writer never mentions traffic and the grounding check rejects it).

Waiting on the owner (README has the detail): the names of the release-key secrets (until then every build has a throwaway key, so an update
means an uninstall that wipes tapes, settings and keys: R2-01, R3-02); the expressive voice and its licence; models inside Runout or through
ASOM; background learning; whether Booth stays and its name; and **a real phone test**: gesture feel, scrub latency on the shipped audio path,
WebView audio, the native plugins, TalkBack and battery are unproven (`HANDOFF.md` §6 is the on-device list).

Tests: `npm test` runs the whole suite, over 1,700 tests (one skipped), none failing. The count grows with each fix round, so this file gives no
exact number: take it from the CI run. CI (`.github/workflows/android.yml`) runs the same suite before it builds the APK.

## History (older rounds, kept for the record)

### v0 (Nov 2026)

v0 was gated on a hands-on feel test on the RedMagic 11 Pro (owner-verified on-device latency / scrub feel; not yet done). It had five sections
(Albums, Mixtapes, Radio with a flagged offline "You Radio", Booth, Settings), a global Search overlay, the lock key and the Android phone library.

### Scan completeness, All Songs, one-tap tapes (this round)

Owner report: "it doesn't scan my phone and show everything in the library; I want to make mixtapes with a tap". Root causes and fixes:
- **Defaults hid songs.** `src/library-prefs.js` defaulted to a 30 s minimum and an exclude-folders list (Recordings, WhatsApp, Notifications ...), and `src/device/records.js` / `DeviceLibraryPlugin.java` filtered `IS_MUSIC`, so non-flagged audio never reached the index. Now: min duration 0, no excluded folders, IS_MUSIC=0 audio is listed (kind `other`). Ringtones / alarms / notifications are hidden by default behind Settings > Library > "Include ringtones and notification sounds". Old (v1) saved prefs are migrated once (`PREFS_VERSION = 2`), and the persisted index is rebuilt (`DEVICE_INDEX_VERSION = 2`).
- **Silent partial scans.** One bad row sank a whole `records()` batch of 400. Native: per-row try/catch plus a basic-projection fallback and a `failed` count; JS (`src/device/source.js` `fetchRows`): halving retries, an incomplete scan is never marked complete, partial results persist.
- **No feedback.** "Found N songs" toast (`src/device/summary.js`), a library caption (`N songs · M albums · last scan ...`), and Settings > Library numbers ("N songs, M albums, last scan, skipped K (reason)"). Skipped rows (not audio, empty file) are counted with a reason, never dropped silently.
- **Permission** is requested automatically once on first launch (`autoAskOnce`).
- **All Songs** (`src/songs/`): a flat virtualised list, sort Title / Artist / Album / Newest / Length, search, A-Z rail, count, tap plays that song and queues the rest in list order (queue capped at 300), multi-select, per-row "+".
- **One-tap tapes** (`src/mixtape-quick.js`, `src/mixtape-ui.js`): "Make a tape" on an album (library and stage), "Make tape from N songs" in All Songs, "Add to tape" (recent tapes), "Quick mix" on the Mixtapes shelf. Caps are read from `src/mixtape-model.js`, never hard-coded. Snackbar: Tape made, Play, Edit, Undo.
- Tests: `test/device-scan-complete.test.mjs`, `test/mixtape-quick.test.mjs`, `test/songs-model.test.mjs` plus updated device / prefs / shell tests; `scripts/verify-songs.py` (Chromium, edge rows and 20,000 rows, 360x780 / 412x915 / 915x412).
- Environment note (fixed in the final integration round, below): the folder-picking verifiers used to time out in this sandbox; `scripts/pwfix.py` is the fix and every verifier now runs.

### Verified (desktop Chromium, node)

`npm test` at the time: all pass (1,225 tests, 1 skipped). `python3 scripts/verify-all.py`: every browser verifier plus the end-to-end tour (see `HANDOFF.md` §1 for what each proves).
CI builds the debug APK on every push, compiling both custom Java plugins (device library, device display). Tour measurements (headless CPU renderer, not a phone)
are in the table below (run B of `verify-all.py`; the screenshots of the tour are in `docs/screenshots/tour/`, 1x, 412x915 portrait + landscape + the native and 5k phases).

| measure | value |
|---|---|
| first interactive (Play tapped and acting, local server) | 0.72 s (app ready 0.55 s, first paint 79 ms; 98 requests, 1.17 MB at boot) |
| app boot with a 5,000-track library | 0.66 s (400 albums in the coverflow) |
| Albums stage cost per frame while playing | 2.4 ms average, 4.1 ms worst (about 31 frames/s on this machine's CPU renderer) |
| JS heap after the whole tour (after GC) | 6.8 MB used at the end of the tour (3.9 MB after a reload and playing); JS heap only, decoded audio buffers are off-heap and not counted |
| search over 5,000 songs | about 96 ms to first results, 87 ms for a later query (including the debounce); the mixtape picker answers in 15 ms |
| `www/` shipped | 2,830 KB in 190 files (JS 1,493 KB); largest `assets/mat.jpg` 216 KB, then the station packs at 120-146 KB each |

### UX round 2 (heuristics evaluation)

Cover tap plays by default (Settings > Playback > "When I tap an album cover": Play it / Open it) and the library has a Play album button; the stage has Previous / Next keys and a visible seek bar (CD view too); the mini bar has Previous; touch targets are >= 48 px
where the layout allows (stage keys scale-aware, mini bar, header, search chips, Booth fader); text under 12 px raised across Albums, Booth, Mixtapes and the library; the AOD clock fits at 360 px and keeps a title line;
deleting a mixtape (shelf menu or editor) has a snackbar Undo (`src/ui/snackbar.js`); empty Mixtapes and the editor's Add tab offer Scan music; the tour is 5 short cards with a fixed Next and a scan button; the first Light
pick toasts that players stay dark; 'Pick an album' shows only while nothing is selected; the tape deck's eject key stops the tape (Back keeps it loaded); Booth has a first-visit coachmark, an 'Effects' drawer subtitle and clears the
mini bar; untitled tapes are named after their first artist; the landscape Albums header drops its title. Still unproven on a phone (device checks: gesture-bar overlap of the seek bar, one-handed reach of the seek bar, large text).

### UX round (final integration)

Seven parallel UX fixes were merged and proven together: `verify-tour.py` has a real-library journey that asserts the audio actually playing is the chosen real track (dominant frequency of the engine output, never the Demo record). Found and fixed while integrating: the stage measured its card while the shell scaled it (the now-playing line sat on the keys after visiting another section); a tape kept "owning" the engine after the user started an album track (Booth said a mixtape was playing); `verify-you-radio.py` crashed on an empty list (now fixed and a real gate); the Device mode sheet is full width on landscape phones; Booth landscape rows / switches / pads are 44 px tall. On-device checklist item 12 in `HANDOFF.md` §6 lists what only a phone can settle.

### Final integration pass (four fix rounds: shell/turntable/native, playback + memory, Booth/mixtape/radio, first-time user)

`verify-all.py` was run twice on the merged main (all 13 scripts). The only failure that repeated was `verify-canned-radio.py` (a stale test: since the single-Stop change the dial card's own Stop is hidden while a show plays, so the script now ends a sign-off with the panel's "Stop now"). `verify-real-playback.py` failed once and passed once: the unreadable-file toast is "Runout lost access to your music. Tap Allow." for a permission-type failure and "Cannot play ..." otherwise; the check now accepts either (this is D's errtext.js and B's failText agreeing, not a bug). One small seam fix: the "unsupported format" toast now shortens a long title like every other play failure. Still open and documented: in landscape the last row of Booth pads can sit partly under the mini bar until the page is scrolled a little (reachable by scrolling; judge on the phone). `package-lock.json` is committed and CI installs with `npm ci`; after changing `package.json` run `npm install` and commit the updated lockfile.

### Accessibility / layout pass (independent review)

Text on an accent fill now uses `--on-accent` (`#111` on the default violet, 5.8:1; `onAccent()` picks `#fff`/`#111` per accent, custom themes set `--on-accent` / `--on-secondary` from their own primary / secondary), and `--ink2` is .64 (OLED / dark), .66 (soft dark) and .68 (light) so secondary text is >= 4.5:1 on every surface in all three themes (audited numerically across 6 accents x 3 themes x 5 sections). Booth labels are >= 9-10 px and its rack / switches wrap instead of clipping; the turntable key labels shrink to fit their key; sheets, the mixtape editor and the custom-theme overlay are modal (focus trap, Escape, `#shell` inert behind the editor). Locked, frozen controls carry `aria-disabled`. AOD: live-key labels use `--dm-label` (>= 3:1 on black), the empty-state card, the arm engraving and "TONEARM REST" are hidden, key hit-area boxes are not stroked.

Known and deliberate: Android `textZoom` is NOT honoured by the WebView (**DECIDED by the owner, 2026-12: the app does not follow system text scaling, it would break layouts; `user-scalable=no` stays; there is no in-app Text size setting either; nothing may render below 12 px at any setting**); the viewport meta keeps `user-scalable=no` because pinch is an app gesture (library zoom). Turntable speed keys are ~36-43 px wide on screen (their hit areas are >= 44 px); widening the drawn shapes means moving the key columns and was left alone. Not verified on a device.

### Final integration pass (hardening, playback review, accessibility)

Merged on main: playback review fixes (row-vs-queue guard, adopt-focus intent, tape / CD / radio ownership, empty-library radio and mixtape copy), hardening (service lifecycle, CSP meta, CI split into `build-apk` + `publish` jobs with a lockfile and pinned actions), and the accessibility / contrast / layout pass. Proven together on the merged tree, serially on a quiet machine: `npm ci`, `npm test` (1,170, 1 skipped), `npm run build:web`, `verify-all.py` twice (14 scripts each), then every verifier run on its own again (turntable twice) and `verify-playback-review.py`; plus a Playwright drive WITHOUT `bypass_csp` over Search, theme import, the mixtape editor, radio, Booth and lock / AOD at 360x780 and 915x412: zero CSP violations (the only console error is the known dev-server `stations/` 404).
Found and fixed: `verify-radio-layout.py` failed on both `verify-all` runs. Not a flake: it was a real, deterministic consequence of the playback fix "offline shows need songs" (an empty library now shows a "scan your music first" card instead of starting a show), and it reproduced on 7ffd0a1 and not on 50f9652. The verifier now scans the fixture library before tapping a card and ends a show with the panel's Stop / Stop now. No app change.
`verify-turntable.py` did not flake (4 of 4 clean runs: twice inside `verify-all`, twice alone). Screenshots in `docs/screenshots/tour/` were regenerated from this run.
Seen but not changed: with the Radio mini bar up at 915x412 (landscape) the Albums stage's second caption line ("Radio playing - tap Stop to end it") is half hidden behind the bar; the tape editor makes `#shell` inert while open, the other modal surfaces rely on `trapFocus` alone.

### Playback round, integration (resume, shuffle / repeat, sleep timer, seek, stage keys, UX round)

Four parallel rounds landed (playback basics, adversarial correctness, stage UX) and were proven together serially on a quiet machine (`npm test`, `build:web`, `verify-all.py` twice, every verifier alone).
**The 6 red tour checks were a stale test, not an app regression.** The tour's Booth step taps Play on a platter that a canned station had left a song on; since the hand-off fix a stopped station's leftover is *not* a record the user chose (`platterIsDemo` / `stationLeftover`, by design and covered by `verify-station-handoff.py` scenario 2), so Play loads the focused album, which in the tour is the Cold Front CD set. The Albums stage then showed the CD player (no `#tt-playBtn` / speed keys), and the lock step tapped keys that were hidden. The lock step now puts a vinyl album on the platter first (and asserts it). Locked Play / Stop and the speed keys were never broken: the tour passes 0 failures at 360 and 412 again.
**Real defect found by the seam checks and fixed:** a cover tap on a paused CD (for example the one just restored by Resume) restarted the track at 0:00; it now plays on from where it is (`tapCover` in `src/main.js`; vinyl already did). Also fixed: at 320 px the Albums "Library" pill read "Lib..." (icon only below 340 px now); the Booth LEVEL label and the switch row (RESTART, LATCH) ran past the right edge at 1.5x text (reproduced by scaling every font in the Booth, now they wrap in their cells).
New or extended verifiers: `verify-csp.py` phase 2 (the new playback UI under the real CSP, no bypass), `verify-seams.py` (cross-feature checks, real tones, measured), and `verify-all.py` now also runs basics, station-handoff, hardening-review, playback-review and seams.
Seen, not changed: at 320 px the stage key row is ~35 px pitch (7 keys), and at 915x412 the stage keys are 53x40; the Booth blend fader's drawn element is 41 px wide at portrait widths (its hit area is wider);. Nothing here has run on a phone: `HANDOFF.md` section 6 item 15 is the on-device list for this round.

### Final integration round (2026-12): the three late features proven together

Fresh clone, `npm ci`, serial runs on a quiet machine, nothing in parallel. **Nothing here has run on a phone.**
- **Harness bug found (not an app bug):** `FileChooser.set_files` timed out only at a 360 px-wide viewport. Chromium refuses to show a file chooser while the top-level window is under 400x300 ("File chooser dialog was suppressed because the top-level window size is smaller than the minimum required size (400x300)" in the console); Playwright still reports the chooser, so `set_files` waits forever. 412 px and wider were fine, which is why only the 360x780 verifiers (shell, mixtapes, search-settings, tour, devicemode, seams) hung, on the base commit too. `scripts/pwfix.py` (imported by every verifier that picks a folder) widens a narrow viewport to 412 px while the chooser opens and answers it, then restores the size.
- **Stale expectations fixed (test-only, minimal):** the drawer now lists Songs (shell arrow keys, search-settings menu), the C-tape cap is 40 songs a side (mixtapes 5k phase, tour mixtape build), a 17-song-long fixture no longer hits a cap on a C30, and an MP3 over the decoded-size limit now plays windowed instead of being refused (real-playback `[limit]`).
- **Real defects found by the cross-seam checks and fixed (each has a regression test or a measured check in `verify-integration.py`):**
  1. *All Songs had no lock face.* Device mode fell back to the generic "every button is live" face, so with the phone locked a pocket tap could start a song, select songs or make a tape. `src/devicemode/default-faces.js` now registers an empty `songs` face (only the lock key and the mini bar stay live); `test/devicemode-faces.test.mjs`.
  2. *One-tap tapes were refused for length.* They used the smallest C-cassette that fits (C30 .. C90, else C90), so an album with a 90-minute FLAC got "1 song did not fit" and a C30 with the other song only, against the decision that Long play is the default and nothing is refused. One-tap tapes are now Long play (`src/mixtape-quick.js`); a draft that no C-tape holds becomes C120 or Long play instead of dropping songs (`src/mixtape-suggest.js`); `test/mixtape-quick.test.mjs`, `test/mixtape-suggest.test.mjs`.
  3. *Back was spent on an invisible layer.* With the Albums stage left zoomed out on the library (the state right after a scan), the first Back from another section closed that library, which nobody could see, and only the second Back did anything (select mode / the section). The library layer now only counts while Albums is the visible section (`src/main.js`).
  4. Cosmetic: the "Tape made" snackbar read "...Long ...." for a clipped name; the All Songs selection bar is one row in landscape (the list keeps its height).
- **Proof, serially on a quiet machine, fresh clone, `npm ci`:** `npm test` 1,225 tests (1 skipped), `build:web` ok, `verify-all.py` (now 23 scripts, `integration` added). Run 1 (before the fixes above) had 4 red scripts, all stale expectations (mixtapes, search-settings, tour, real-playback), fixed and re-run green. Run A on the fixed tree: **23 of 23**. Run B on the same tree: 21 of 23. **Flakes, named:** (1) `tour` once ended with one console line `Failed to load resource: net::ERR_FAILED` at 412x915 (an aborted `stations/` fetch during a reload; it is a request failure of the known stations noise, not a 404, so the tour's 404 filter did not catch it); the tour passed in run A, alone, and on the earlier runs. (2) `station-handoff` `[long-song]`: failed 3 of 5 runs on the 80 / 150 ms rows. Not an app regression: while the tape decodes its 7-minute first song (0.7 - 1.2 s on this CPU renderer) the station's show keeps sounding until the tape's audio lands, and the verifier allowed exactly 1 s; the check now requires that from some moment on ONLY the tape is heard and that this moment is within 4 s (`scripts/verify-station-handoff.py`), 3 of 3 clean runs alone. (3) `long-tracks` failed once in run C: `long40v.mp3: length 5406.0 s (file is ~2414 s)`. A VBR MP3 without a Xing header starts with a length ESTIMATED from its first frame (5406 s) and `scanMp3` corrects it in the background (by design, `src/windowed/source.js`); the verifier read it at first sound. It now waits for the correction (2 of 2 clean runs alone; the same wait is in `verify-integration.py`). `turntable` (x2 alone) and `turntable-library` clean. NOTE for the on-device list: the seek bar's total of such a file can be wrong for a moment after the start. Run C, a full `verify-all.py` on commit b9af6af: 22 of 23 (the `long-tracks` flake in (3); the other 22 green, `integration`, `tour`, `station-handoff` included). No single full run is 23 of 23 on the very last commit (the last commits only changed verifiers and docs); the three scripts that flaked each passed 2 to 3 times alone afterwards.
- **New verifiers:** `scripts/verify-integration.py` (A queue seams with a 40-minute windowed track, B one-tap tapes played and measured, C scan defaults and counts, D haptics / lock / AOD / Back, E screenshots and the text / target audit), `verify-csp.py` phase 3 (All Songs, the tape snackbar, the cover-tap setting and windowed playback under the real CSP, no bypass), `verify-shell.py` / `search-settings` updated.
- **Known and left alone:** an All Songs session has no album record, so it is not saved for Resume (the chip offers the last album session, if any); Settings > Library prints "Phone storage 36 · SD card 2" next to "35 songs" because the storage counts include the hidden ringtones (the numbers are consistent, the labels could say so); every control is >= 44 px but the coverflow chips, Mixtapes header chips, Settings segmented buttons and Radio chips are 44 px, not 48 (the app-wide convention; the All Songs controls are 48+).

### Not verified

Anything on a device: gesture feel, the §3 latency gate, WebView audio / speech / SVG behaviour, native plugin runtime, keep-awake / refresh / brightness, TalkBack,
battery. Real speech has never been heard (fake `speechSynthesis` in tests). The prioritised on-device list is `HANDOFF.md` §6; the owner decisions are §7.

### Next

1. Owner: the v0 feel gate on the RedMagic with the per-commit APK (`runout-<sha7>.apk` on the `v0-latest` release), then the P1 items in `HANDOFF.md` §6 (phone library permission + scan, device mode).
2. If the web audio path fails the gate: swap `src/audio-engine.js` for a native Oboe wrapper (the only swappable layer).
3. After the gate: AI radio P1 device spikes (`docs/RADIO_SPIKE_P1.md`), then P2.
4. Multi-platform packaging is a plan only (`PORTING_PLAN.md`) and waits on the gate.

### Integration pass (Workstream I) — what changed at the seams

* Lock x new UI: every gesture entry point of the stage, coverflow, cassette, shelf and editor asks `allowsGesture`; surfaces are `data-lock-surface`; a live key inside a surface no longer swallows its own ancestors' pointerdown (this had broken the cassette's transport / AUTO / FLIP while locked); the hint card is capped at 4 s, tap-dismissible, never in AOD.
* AOD x new UI: subscribers for the Albums stage (hairline circles, static), the cassette player (reels frozen) and Booth; rAF stays at 1 Hz on every section and audio is untouched across enter / exit.
* Device library x UI: "Scan phone" on native; `year` / `added` / `genre` / exact durations flow from both sources (and the persisted index) into suggestions and search; MP3 length from the first frame when there is no TLEN; one read-model confirmed with a parity test.
* Removed: `GridView` + its CSS and other dead card / grid CSS, the temporary lock-sheet gear (Device mode is reached from Settings).
* New: `scripts/verify-all.py`, `scripts/verify-tour.py`, `docs/screenshots/tour/`; the walkthrough text was rewritten to the real UI.

### Owner decisions round (2026-12)

1. **Text size**: decided, see above. The half-working Settings > Text size control was removed (it only zoomed Settings, search, the menu and Radio, and its Small was below 12 px).
2. **Cover tap**: Settings > Playback > "When I tap an album cover": **Play it** (default) / **Open it** (loads the album on the platter, paused). Replaces the old `COVER_TAP_PLAYS` constant. Not added to the library overflow.
3. **Default theme**: soft **Dark** for fresh installs (saved Light / OLED choices are kept; a pre-settings install that chose the old dark stays OLED). `src/boot-theme.js` sets the theme before first paint; `index.html`, `theme-color` and the Capacitor `backgroundColor` are `#14141a`.
4. **Haptics**: ON by default, light (`src/haptics.js`: every pulse <= 12 ms, patterns cut to 3 pulses), silent under reduced motion (system or the app setting), free where `navigator.vibrate` does not exist. The Settings switch and the tape deck's Vibration chip turn it off.
5. **Mixtape lengths**: new default **Long play** (no time limit, 99 songs a side) plus C30 / C60 / C90 / **C120** (40 songs a side, was 20). See docs/MIXTAPES.md.
6. **Stations**: six original, genre-neutral names (docs/RADIO_STATIONS.md); ids and file names are unchanged so saved favourites keep working.
7. **250 MB limit lifted** for WAV / FLAC / MP3: long tracks play from windows of the file with bounded memory (docs/WINDOWED.md). Ogg / M4A above ~10 minutes are still refused. Not yet run on a phone.
