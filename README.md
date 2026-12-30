<p align="center"><img src="assets/icon.png" alt="Runout" width="128" height="128"></p>

# Runout — v0

> **Constellation** · `state: seeded` · public · [registry: `Personal-Tracker/CONSTELLATION.md`](https://github.com/mbaliga/Personal-Tracker/blob/main/CONSTELLATION.md)
> "Runout" — tactile vinyl audio instrument for web/mobile (SharedArrayBuffer + AudioWorklet, sub-30ms scrub).

A music player for your own music that you operate with your hands: a **turntable** whose disc is the playhead (drag it to scratch, drag the arm
to seek, hold the label to brake), a **stack of cassette jackets** for mixtapes, a **radio tuner** (internet stations, pre-written offline shows and
the AI "You" stations) and a **booth** of performance effects. It plays the music on the phone and, if you add one, your own Navidrome / Subsonic
server. The network is used only for what you turn on: internet radio, lyrics lookup (LRCLIB), your music server, and the You stations' writer
when you give it a key or a server.

This is the **beta candidate** (branch `claude/beta-build`). Everything below is verified in desktop Chromium and node only unless it says
otherwise; **nothing has been run on a phone by us yet**, so touch feel, audio latency, battery and the native plugins are unproven.
See [`STATE.md`](STATE.md) for the short status and the known gaps, and [`HANDOFF.md`](HANDOFF.md) for the older full handoff (architecture, the
on-device checklist, owner decisions).

## The app in one screen map

A rounded page pulled aside from the left edge (the menu key, top left, or a drag from the edge) over the menu. One name per place:
**Library** is the home, **Records** is the records library and everything it opens, **Turntable** is the player records and CDs play on.

| Menu | What it is | Docs |
|---|---|---|
| **Library** | The home: three stacks, Records, Mixtapes and Songs. Back always returns here. | [`docs/SHELL.md`](docs/SHELL.md) |
| **Turntable** | The player: a disc whose grooves thicken and thin with the music, a linear tonearm, a dot display (track number or EQ), Play/Stop, 33/45/78 and − / +, Previous / Next, a seek bar. The **Records** key (or a pinch) opens the records library over it: a carousel whose sleeves turn over to their printed tracklist, then one pinch out a card file (portrait) or a record bin (landscape), a grid and a list. A CD album plays in a CD player view. | [`docs/TURNTABLE.md`](docs/TURNTABLE.md), [`docs/TURNTABLE_LIBRARY.md`](docs/TURNTABLE_LIBRARY.md) |
| **Songs** | Every song: an arc dial along the bottom edge (left in landscape) with All / Genre / Artist / Year spokes, then a list. **Right now** plays songs picked for the moment (time, pace, heart rate, battery, headphones). | [`docs/SONGS.md`](docs/SONGS.md), [`docs/RIGHT_NOW.md`](docs/RIGHT_NOW.md) |
| **Mixtapes** | A stack of cassette jackets (the chosen tape popped out), spines, grid and list. A phone-first editor (Long play or C30 to C120, sides A and B, 37 looks, pens and inks; a Long play tape's spine says the length it has grown to, C90 and up, never LP, which marks vinyl), suggested tapes, one-tap tapes from an album, two deck skins with AUTO and FLIP. | [`docs/MIXTAPES.md`](docs/MIXTAPES.md) |
| **Radio** | A tuner dial with its tiles: public Radio Browser stations, six pre-written offline shows, and the **You** and **You City** stations, which write a show for you between your songs (with your own Claude key, an OpenAI-compatible server or a GGUF model through llama.cpp / Ollama, or ASOM on the phone) and let you **call in**. | [`docs/RADIO_ARCHITECTURE.md`](docs/RADIO_ARCHITECTURE.md) |
| **Booth** (working name) | Beat repeat, stutter, band pass and reverb/delay on effect pads and a touch pad; the big pad scratches the record on the platter, and blend scratch keeps the song playing under it. Opening it never starts the music: a stopped record shows a Play key. | [`docs/FX.md`](docs/FX.md) |
| **Settings** | Theme (Dark / OLED black / Light / custom), accent, library, playback, **Sources** (a Navidrome / Subsonic server), Right now, radio (keys kept in the phone's secure storage), booth, device mode, privacy. | [`docs/SETTINGS.md`](docs/SETTINGS.md) |

On every screen: the round **search** key, bottom right (or Ctrl/Cmd+K, `/`: songs, albums, artists, mixtapes, stations; offline) —
[`docs/SEARCH.md`](docs/SEARCH.md); the **mini bar** with what plays, pause and next, wherever its player is not on screen; **lyrics and karaoke**
from the lyrics key in each header — [`docs/LYRICS.md`](docs/LYRICS.md); the **lock key** (frozen face, keep-awake, dim always-on display) —
[`docs/DEVICE_MODE.md`](docs/DEVICE_MODE.md). The Android app scans the phone's own audio (MediaStore); the web build keeps the folder picker —
[`docs/DEVICE_LIBRARY.md`](docs/DEVICE_LIBRARY.md).

## Built, not built, waiting on the owner (beta, 25 Dec 2026, review round 4)

- **Built:** everything in the table above, in the browser; the Android plugins (phone library, device display, step sensor and Health Connect,
  call-in recording, secure storage, the playback service) are built by the CI workflow (`.github/workflows/android.yml`); none has run on a phone.
- **Not built:**
  - downloading and running a model inside Runout: the model list exists; a GGUF model runs through llama.cpp / Ollama on your network, or
    through ASOM (R2-02, R3-07);
  - an expressive radio voice: the jockey speaks with the phone's own text-to-speech (R2-13, R3-06);
  - Right now learning in the background with the screen off (an Android WorkManager job while charging): today it learns only while Runout is
    open and the phone charges, and songs it has not measured yet are judged by their genre (R3-18);
  - **traffic on You City** (the spec names it among the city services, R3-17): no traffic source covers the listener's city without an
    account, a key or payment. TomTom, HERE, Google and Azure Maps all need a registered key; the open government feeds (Finland's Digitraffic,
    the Netherlands' NDW, the German autobahn data and the like) each cover one country or region, mostly need a registration, and none covers
    India. So nothing is invented: the writer is told never to mention traffic, and the grounding check rejects traffic talk that has no traffic
    fact behind it. A key-based service would need the owner's own account.
- **Waiting on the owner:**
  - **signing:** test builds are signed with a throwaway key because the build finds no release-key secrets under any name it reads, so every
    update needs an uninstall, which wipes tapes, settings and keys (R2-01, R3-02). Needed: the names (never the values) of the secrets saved in
    `Music_Player`, and whether they are repository or environment secrets;
  - **the expressive voice:** whether to ship an on-phone voice (for example Kokoro, about 80 MB; one of its parts is GPL, to be checked against
    Runout's PolyForm Noncommercial licence) (R3-06);
  - **models inside Runout or through ASOM:** downloadable models run inside Runout, or stay in ASOM with a how-to in the model list (R3-07);
  - **background learning:** whether Right now may learn while the phone charges with Runout closed (R3-18);
  - **Booth:** whether it stays, and its name (it is a working name);
  - **a real phone test:** nothing has been run on a phone yet: touch feel and scrub latency on the shipped audio path, lock-screen controls,
    background playback, the phone scan, Health Connect, TalkBack and battery are unproven (R3-01; the on-device list is `HANDOFF.md` §6).

## Run it

```bash
python3 serve.py            # http://localhost:8000  (sets COOP/COEP so SharedArrayBuffer works)
npm test                    # node:test, no dependencies; over 1,700 tests, the exact count is in each CI run's log (CI runs the same suite)
npm run build:web           # stages index.html + src + assets + content/stations into www/ (what the APK ships)
```

The app boots with a synthesized **Demo record** (no copyrighted audio is bundled). Scan your music with **Scan my music** in the empty Records library (the Records key on the Turntable, or a pinch): a browser asks for a folder, the Android app scans the phone (after a permission card). Drop a file onto the page, or use Tracks and options > Add music file, for a single file.
Opening `index.html` over `file://` works but degrades to a `postMessage` audio path; measure the latency gate on the SharedArrayBuffer path.

### Verify (desktop Chromium with real touch events and real audio)

```bash
CHROME=/path/to/chrome python3 scripts/verify-all.py [outdir]     # starts serve.py on a free port, runs every verify script, prints a table
CHROME=... python3 scripts/verify-all.py /tmp/out tour            # only scripts whose name contains "tour"
```

Needs Playwright for Python, ffmpeg (with libmp3lame, libopus) and numpy. The scripts and what each proves are listed in `HANDOFF.md` "How to run".
`scripts/verify-tour.py` is the end-to-end acceptance tour (first run to reload persistence at two phone sizes and landscape, a mocked native device
library, a 5,000-track library, measured numbers). None of this replaces testing on a phone.

## Get a sideloadable APK

A Capacitor wrapper and `.github/workflows/android.yml` build a debug APK on every push to `main` (the workflow runs `npm test` first, builds `www/`, compiles
**both** custom Java plugins — the device library and the device display — and publishes):

- **Rolling release asset:** <https://github.com/mbaliga/Music_Player/releases/download/v0-latest/app-debug.apk>
- **Per-commit asset on the same release:** `runout-<sha7>.apk`
- **Actions artifact:** the run's `runout-debug-apk` (a zip).

The APK runs the web build in the system **WebView**, the wrapped-web audio path the spec flags as the latency weak point. To get the
low-latency SharedArrayBuffer path there, the `RunoutIsolation` plugin (native/android-isolation) asks androidx.webkit 1.18 to make the app's own
origin cross-origin isolated (WebView 153 or later) and adds `Document-Isolation-Policy: isolate-and-credentialless` to its pages. Where that is
not possible the engine falls back to `postMessage` by itself. Settings > Privacy & about names the path in use, and logcat (tag `Runout`) logs it.
This has not yet run on a phone. It measures *wrapped-web* feel, **not** native Oboe. For the truest web read, use `adb reverse tcp:8000 tcp:8000`
and `serve.py` over `localhost`.

## Sharing with Ebbflow (rhythm feed)

The Android app can share **how much you listen, and when**, with an app you choose, such as Ebbflow, so it can show listening alongside the rest
of your rhythm. It follows `rhythm-feed/1` (`docs/RHYTHM_FEED.md` in mbaliga/Shared-Libraries-asoc, added in its PR #30).

- **What is shared:** two totals per clock hour: `runout.listening.minutes` (minutes of actual playback) and `runout.sessions` (listening sessions
  started; a resume within 10 minutes of a pause is the same session). Never a song, artist, album, file or station.
- **On the phone only.** Runout keeps the totals in its own storage and serves them through a read-only content provider. No server, no account,
  no network, and Runout reads nothing back through it.
- **Nothing is read until you allow it.** The provider is guarded by Runout's own permission, `com.runout.app.permission.READ_RHYTHM_FEED`. Android
  asks you before another app may hold it, and you can take it back in Settings > Apps at any time. An hour's total is served only once the hour is over.

Sources: `native/android-rhythm-feed/` (the library vendored from Shared-Libraries-asoc rhythm-feed 0.1.0, plus `RhythmFeedHooks.java`, which
`MediaPlaybackService` calls when playback starts, pauses or stops) and `scripts/apply-android-rhythm-feed.mjs` (copies them and adds the permission,
the provider and the dialog strings to the generated project). The web build has none of this.

### Volume that follows Ebbflow

Settings > Ebbflow can turn the music quieter, or louder, as Ebbflow's live reading says you concentrate. Off until you choose; never above your own
volume; slow; and your volume comes back whenever there is no reading. See [`docs/EBBFLOW.md`](docs/EBBFLOW.md).

## How the core is built (spec §8: layered so the audio engine is swappable)

```
src/model.js          Portable model layer, PURE: spiral geometry, 1-DOF platter physics, RMS envelope. Survives a native port intact.
src/worklet.js        AudioWorklet that OWNS the read loop (one float readPosition, Catmull-Rom interpolation, any rate incl. negative).
src/control-layout.js Lock-free Float64 SharedArrayBuffer layout shared with the worklet (constants duplicated in worklet.js).
src/audio-engine.js   The SWAPPABLE engine behind a stable interface (load / setRate / seek / setPlaying / position).
src/turntable/        The Turntable stage (SVG + canvas) and the records carousel; pure geometry / camera / arm / spiral / state modules.
src/main.js           Wires input -> platter physics -> engine -> stage; owns the audio; the sections hang off the shell (src/shell/).
```

Vinyl is constant-angular-velocity, so **platter angular velocity, normalised to the nominal RPM, is the playback rate**; audio time is owned by the worklet
and the needle position is a *display* of it. Scrubbing is hand-driving the platter's angular velocity; coupled pitch and tempo only (no time-stretch).
The four feel knobs (J inertia, k motor, c friction, brake damp; `model.js: DEFAULT_PARAMS`, live in Turntable settings > Advanced > audiophile mode) are most of v0's tuning job.

## Do not touch

- The **pure model layer** (`src/model.js`) is isolated for a later native swap — keep it free of browser dependencies.
- **COOP/COEP headers** in `serve.py` are what enable SharedArrayBuffer — do not drop them.
- Boot path: the radio, Booth, search UI and settings page are lazy imports; the static-import tests (e.g. `test/fx-ship.test.mjs`) and `test/build-web.test.mjs` guard what the first paint may load and that every shipped file is reachable.

## Licence

Source-available, free for noncommercial use under the [PolyForm Noncommercial License 1.0.0](LICENSE). If you make money with it, you need a commercial
licence: see [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md).
