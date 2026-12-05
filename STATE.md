# STATE — Runout

Short status. The full handoff (section map, architecture, verified vs not, on-device checklist, open decisions) is `HANDOFF.md`; the overview is `README.md`.

## Where we are

**v0 pre-release, gated on a hands-on feel test on the RedMagic 11 Pro** (owner-verified on-device latency / scrub feel is the one gate; not yet done).
The app is five sections behind a pull-aside drawer: **Albums** (vinyl stage + coverflow library + CD view), **Mixtapes** (cassette stack, editor, sides, AUTO / FLIP),
**Radio** (stations, six pre-written offline shows, a flagged offline "You Radio"), **Booth** (performance effects; working name) and **Settings**; plus a global
**Search** overlay, a **lock key** with a frozen face and a dim always-on display, and, in the Android app, the **phone's own music library** (MediaStore).
All of it has been integrated and exercised together by `scripts/verify-tour.py` in desktop Chromium; **nothing has been run on a phone by us**.

## Scan completeness, All Songs, one-tap tapes (this round)

Owner report: "it doesn't scan my phone and show everything in the library; I want to make mixtapes with a tap". Root causes and fixes:
- **Defaults hid songs.** `src/library-prefs.js` defaulted to a 30 s minimum and an exclude-folders list (Recordings, WhatsApp, Notifications ...), and `src/device/records.js` / `DeviceLibraryPlugin.java` filtered `IS_MUSIC`, so non-flagged audio never reached the index. Now: min duration 0, no excluded folders, IS_MUSIC=0 audio is listed (kind `other`). Ringtones / alarms / notifications are hidden by default behind Settings > Library > "Include ringtones and notification sounds". Old (v1) saved prefs are migrated once (`PREFS_VERSION = 2`), and the persisted index is rebuilt (`DEVICE_INDEX_VERSION = 2`).
- **Silent partial scans.** One bad row sank a whole `records()` batch of 400. Native: per-row try/catch plus a basic-projection fallback and a `failed` count; JS (`src/device/source.js` `fetchRows`): halving retries, an incomplete scan is never marked complete, partial results persist.
- **No feedback.** "Found N songs" toast (`src/device/summary.js`), a library caption (`N songs · M albums · last scan ...`), and Settings > Library numbers ("N songs, M albums, last scan, skipped K (reason)"). Skipped rows (not audio, empty file) are counted with a reason, never dropped silently.
- **Permission** is requested automatically once on first launch (`autoAskOnce`).
- **All Songs** (`src/songs/`): a flat virtualised list, sort Title / Artist / Album / Newest / Length, search, A-Z rail, count, tap plays that song and queues the rest in list order (queue capped at 300), multi-select, per-row "+".
- **One-tap tapes** (`src/mixtape-quick.js`, `src/mixtape-ui.js`): "Make a tape" on an album (library and stage), "Make tape from N songs" in All Songs, "Add to tape" (recent tapes), "Quick mix" on the Mixtapes shelf. Caps are read from `src/mixtape-model.js`, never hard-coded. Snackbar: Tape made, Play, Edit, Undo.
- Tests: `test/device-scan-complete.test.mjs`, `test/mixtape-quick.test.mjs`, `test/songs-model.test.mjs` plus updated device / prefs / shell tests; `scripts/verify-songs.py` (Chromium, edge rows and 20,000 rows, 360x780 / 412x915 / 915x412).
- Environment note: verifiers that pick a folder through a file chooser (shell, mixtapes, search-settings, parts of devicemode) time out in this sandbox on the base commit too; they could not be re-confirmed here.

## Verified (desktop Chromium, node)

`npm test`: all pass (1,170, 1 skipped). `python3 scripts/verify-all.py`: every browser verifier plus the end-to-end tour (see `HANDOFF.md` §1 for what each proves).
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

## UX round 2 (heuristics evaluation)

Cover tap plays by default (Settings > Playback > "When I tap an album cover": Play it / Open it) and the library has a Play album button; the stage has Previous / Next keys and a visible seek bar (CD view too); the mini bar has Previous; touch targets are >= 48 px
where the layout allows (stage keys scale-aware, mini bar, header, search chips, Booth fader); text under 12 px raised across Albums, Booth, Mixtapes and the library; the AOD clock fits at 360 px and keeps a title line;
deleting a mixtape (shelf menu or editor) has a snackbar Undo (`src/ui/snackbar.js`); empty Mixtapes and the editor's Add tab offer Scan music; the tour is 5 short cards with a fixed Next and a scan button; the first Light
pick toasts that players stay dark; 'Pick an album' shows only while nothing is selected; the tape deck's eject key stops the tape (Back keeps it loaded); Booth has a first-visit coachmark, an 'Effects' drawer subtitle and clears the
mini bar; untitled tapes are named after their first artist; the landscape Albums header drops its title. Still unproven on a phone (device checks: gesture-bar overlap of the seek bar, one-handed reach of the seek bar, large text).

## UX round (final integration)

Seven parallel UX fixes were merged and proven together: `verify-tour.py` has a real-library journey that asserts the audio actually playing is the chosen real track (dominant frequency of the engine output, never the Demo record). Found and fixed while integrating: the stage measured its card while the shell scaled it (the now-playing line sat on the keys after visiting another section); a tape kept "owning" the engine after the user started an album track (Booth said a mixtape was playing); `verify-you-radio.py` crashed on an empty list (now fixed and a real gate); the Device mode sheet is full width on landscape phones; Booth landscape rows / switches / pads are 44 px tall. On-device checklist item 12 in `HANDOFF.md` §6 lists what only a phone can settle.

## Final integration pass (four fix rounds: shell/turntable/native, playback + memory, Booth/mixtape/radio, first-time user)

`verify-all.py` was run twice on the merged main (all 13 scripts). The only failure that repeated was `verify-canned-radio.py` (a stale test: since the single-Stop change the dial card's own Stop is hidden while a show plays, so the script now ends a sign-off with the panel's "Stop now"). `verify-real-playback.py` failed once and passed once: the unreadable-file toast is "Runout lost access to your music. Tap Allow." for a permission-type failure and "Cannot play ..." otherwise; the check now accepts either (this is D's errtext.js and B's failText agreeing, not a bug). One small seam fix: the "unsupported format" toast now shortens a long title like every other play failure. Still open and documented: in landscape the last row of Booth pads can sit partly under the mini bar until the page is scrolled a little (reachable by scrolling; judge on the phone). `package-lock.json` is committed and CI installs with `npm ci`; after changing `package.json` run `npm install` and commit the updated lockfile.

## Accessibility / layout pass (independent review)

Text on an accent fill now uses `--on-accent` (`#111` on the default violet, 5.8:1; `onAccent()` picks `#fff`/`#111` per accent, custom themes set `--on-accent` / `--on-secondary` from their own primary / secondary), and `--ink2` is .64 (OLED / dark), .66 (soft dark) and .68 (light) so secondary text is >= 4.5:1 on every surface in all three themes (audited numerically across 6 accents x 3 themes x 5 sections). Booth labels are >= 9-10 px and its rack / switches wrap instead of clipping; the turntable key labels shrink to fit their key; sheets, the mixtape editor and the custom-theme overlay are modal (focus trap, Escape, `#shell` inert behind the editor). Locked, frozen controls carry `aria-disabled`. AOD: live-key labels use `--dm-label` (>= 3:1 on black), the empty-state card, the arm engraving and "TONEARM REST" are hidden, key hit-area boxes are not stroked.

Known and deliberate: Android `textZoom` is NOT honoured by the WebView (**DECIDED by the owner, 2026-12: the app does not follow system text scaling, it would break layouts; `user-scalable=no` stays; there is no in-app Text size setting either; nothing may render below 12 px at any setting**); the viewport meta keeps `user-scalable=no` because pinch is an app gesture (library zoom). Turntable speed keys are ~36-43 px wide on screen (their hit areas are >= 44 px); widening the drawn shapes means moving the key columns and was left alone. Not verified on a device.

## Final integration pass (hardening, playback review, accessibility)

Merged on main: playback review fixes (row-vs-queue guard, adopt-focus intent, tape / CD / radio ownership, empty-library radio and mixtape copy), hardening (service lifecycle, CSP meta, CI split into `build-apk` + `publish` jobs with a lockfile and pinned actions), and the accessibility / contrast / layout pass. Proven together on the merged tree, serially on a quiet machine: `npm ci`, `npm test` (1,170, 1 skipped), `npm run build:web`, `verify-all.py` twice (14 scripts each), then every verifier run on its own again (turntable twice) and `verify-playback-review.py`; plus a Playwright drive WITHOUT `bypass_csp` over Search, theme import, the mixtape editor, radio, Booth and lock / AOD at 360x780 and 915x412: zero CSP violations (the only console error is the known dev-server `stations/` 404).
Found and fixed: `verify-radio-layout.py` failed on both `verify-all` runs. Not a flake: it was a real, deterministic consequence of the playback fix "offline shows need songs" (an empty library now shows a "scan your music first" card instead of starting a show), and it reproduced on 7ffd0a1 and not on 50f9652. The verifier now scans the fixture library before tapping a card and ends a show with the panel's Stop / Stop now. No app change.
`verify-turntable.py` did not flake (4 of 4 clean runs: twice inside `verify-all`, twice alone). Screenshots in `docs/screenshots/tour/` were regenerated from this run.
Seen but not changed: with the Radio mini bar up at 915x412 (landscape) the Albums stage's second caption line ("Radio playing - tap Stop to end it") is half hidden behind the bar; the tape editor makes `#shell` inert while open, the other modal surfaces rely on `trapFocus` alone.

## Playback round, integration (resume, shuffle / repeat, sleep timer, seek, stage keys, UX round)

Four parallel rounds landed (playback basics, adversarial correctness, stage UX) and were proven together serially on a quiet machine (`npm test`, `build:web`, `verify-all.py` twice, every verifier alone).
**The 6 red tour checks were a stale test, not an app regression.** The tour's Booth step taps Play on a platter that a canned station had left a song on; since the hand-off fix a stopped station's leftover is *not* a record the user chose (`platterIsDemo` / `stationLeftover`, by design and covered by `verify-station-handoff.py` scenario 2), so Play loads the focused album, which in the tour is the Cold Front CD set. The Albums stage then showed the CD player (no `#tt-playBtn` / speed keys), and the lock step tapped keys that were hidden. The lock step now puts a vinyl album on the platter first (and asserts it). Locked Play / Stop and the speed keys were never broken: the tour passes 0 failures at 360 and 412 again.
**Real defect found by the seam checks and fixed:** a cover tap on a paused CD (for example the one just restored by Resume) restarted the track at 0:00; it now plays on from where it is (`tapCover` in `src/main.js`; vinyl already did). Also fixed: at 320 px the Albums "Library" pill read "Lib..." (icon only below 340 px now); the Booth LEVEL label and the switch row (RESTART, LATCH) ran past the right edge at 1.5x text (reproduced by scaling every font in the Booth, now they wrap in their cells).
New or extended verifiers: `verify-csp.py` phase 2 (the new playback UI under the real CSP, no bypass), `verify-seams.py` (cross-feature checks, real tones, measured), and `verify-all.py` now also runs basics, station-handoff, hardening-review, playback-review and seams.
Seen, not changed: at 320 px the stage key row is ~35 px pitch (7 keys), and at 915x412 the stage keys are 53x40; the Booth blend fader's drawn element is 41 px wide at portrait widths (its hit area is wider);. Nothing here has run on a phone: `HANDOFF.md` section 6 item 15 is the on-device list for this round.

## Not verified

Anything on a device: gesture feel, the §3 latency gate, WebView audio / speech / SVG behaviour, native plugin runtime, keep-awake / refresh / brightness, TalkBack,
battery. Real speech has never been heard (fake `speechSynthesis` in tests). The prioritised on-device list is `HANDOFF.md` §6; the owner decisions are §7.

## Next

1. Owner: the v0 feel gate on the RedMagic with the per-commit APK (`runout-<sha7>.apk` on the `v0-latest` release), then the P1 items in `HANDOFF.md` §6 (phone library permission + scan, device mode).
2. If the web audio path fails the gate: swap `src/audio-engine.js` for a native Oboe wrapper (the only swappable layer).
3. After the gate: AI radio P1 device spikes (`docs/RADIO_SPIKE_P1.md`), then P2.
4. Multi-platform packaging is a plan only (`PORTING_PLAN.md`) and waits on the gate.

## Integration pass (Workstream I) — what changed at the seams

* Lock x new UI: every gesture entry point of the stage, coverflow, cassette, shelf and editor asks `allowsGesture`; surfaces are `data-lock-surface`; a live key inside a surface no longer swallows its own ancestors' pointerdown (this had broken the cassette's transport / AUTO / FLIP while locked); the hint card is capped at 4 s, tap-dismissible, never in AOD.
* AOD x new UI: subscribers for the Albums stage (hairline circles, static), the cassette player (reels frozen) and Booth; rAF stays at 1 Hz on every section and audio is untouched across enter / exit.
* Device library x UI: "Scan phone" on native; `year` / `added` / `genre` / exact durations flow from both sources (and the persisted index) into suggestions and search; MP3 length from the first frame when there is no TLEN; one read-model confirmed with a parity test.
* Removed: `GridView` + its CSS and other dead card / grid CSS, the temporary lock-sheet gear (Device mode is reached from Settings).
* New: `scripts/verify-all.py`, `scripts/verify-tour.py`, `docs/screenshots/tour/`; the walkthrough text was rewritten to the real UI.

## Owner decisions round (2026-12)

1. **Text size**: decided, see above. The half-working Settings > Text size control was removed (it only zoomed Settings, search, the menu and Radio, and its Small was below 12 px).
2. **Cover tap**: Settings > Playback > "When I tap an album cover": **Play it** (default) / **Open it** (loads the album on the platter, paused). Replaces the old `COVER_TAP_PLAYS` constant. Not added to the library overflow.
3. **Default theme**: soft **Dark** for fresh installs (saved Light / OLED choices are kept; a pre-settings install that chose the old dark stays OLED). `src/boot-theme.js` sets the theme before first paint; `index.html`, `theme-color` and the Capacitor `backgroundColor` are `#14141a`.
4. **Haptics**: ON by default, light (`src/haptics.js`: every pulse <= 12 ms, patterns cut to 3 pulses), silent under reduced motion (system or the app setting), free where `navigator.vibrate` does not exist. The Settings switch and the tape deck's Vibration chip turn it off.
5. **Mixtape lengths**: new default **Long play** (no time limit, 99 songs a side) plus C30 / C60 / C90 / **C120** (40 songs a side, was 20). See docs/MIXTAPES.md.
6. **Stations**: six original, genre-neutral names (docs/RADIO_STATIONS.md); ids and file names are unchanged so saved favourites keep working.
7. **250 MB limit lifted** for WAV / FLAC / MP3: long tracks play from windows of the file with bounded memory (docs/WINDOWED.md). Ogg / M4A above ~10 minutes are still refused. Not yet run on a phone.
