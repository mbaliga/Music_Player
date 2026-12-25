# Long tracks: playing from windows of the file

Status: implemented and measured on desktop Chromium with a fake native bridge (2026-12). **Not yet run on a phone.**

## What changed

Until now the engine decoded a WHOLE file to Float32 and refused anything over 250 MB decoded (about 11 minutes of stereo at
48 kHz) with "too long to load". That blocked long DJ mixes. WAV, FLAC and MP3 files over that size now play from **windows**:

* the file stays encoded; a window is a byte range that starts on a frame boundary, decoded on its own with `decodeAudioData`;
* the audio worklet holds ONE active window plus at most one queued neighbour, so resident PCM is about 2 x 35 MB (90 s of
  48 kHz stereo each) instead of the whole track; a decode in flight adds a transient of about one window;
* the worklet keeps one **logical** timeline (`winOffset` + `total`): position, seeks, edges and the platter all talk in track frames. It swaps
  to the queued window at an exact frame, inside the audio thread, so a window boundary is sample-exact and does not depend on the main thread
  (a hidden page keeps playing);
* windows overlap by 12 s (3 x 4 s): the swap happens 8 s before the active window ends, leaving margin for interpolation and for scratching on
  both sides of it;
* first sound: the first window is 30 s, decoded before anything is shown as loaded;
* a far seek (outside the resident windows) mutes, decodes a 30 s window around the target and drops it in at that position; the newest seek
  wins, older decodes are discarded when they finish (rapid taps cost at most one window decode in flight);
* the platter / scratch only reaches the resident window (it clamps at the window edge like the runout); with the 12 s overlaps that is about 8 s
  either way of the needle. Booth effects (beat repeat, stutter, blend scratch) read inside the window too.
* guard: above **3 hours** the load is refused with "too long to load (over 3 hours)".

## What works, precisely

| Format | Windowed | How the byte range is found |
|---|---|---|
| WAV (PCM 8-32 bit, float) | yes | arithmetic; a 44 byte header is prepended |
| FLAC (with STREAMINFO total samples) | yes | frames located by sync + CRC-8 + STREAMINFO checks; byte position estimated from the seek table / average bitrate, then corrected from the frame's own sample number; "fLaC" + STREAMINFO prepended |
| MP3 layer III, CBR | yes | frame arithmetic, then resync; 8 lead-in frames are decoded and dropped (bit reservoir) |
| MP3 layer III, VBR (Xing / VBRI) | yes | a background scan of the whole file builds an exact frame index; a seek far beyond the scanned part waits for it |
| M4A / MP4 (AAC) | yes (R6-03) | the sample table (stsz / stco / stsc / stts) gives every frame's bytes and time; a window is a NEW small MP4: the file's own `stsd` plus tables for the window's frames; 4 lead-in frames; the edit list's priming is taken off |
| AAC in ADTS (.aac) | yes (R6-03) | one scan of the frame headers at open (12 bytes a frame, ~500 KB an hour); a window is the frames back to back |
| Ogg Vorbis / Opus / FLAC | yes (R6-03) | pages located by bisection on the granule position (CRC-checked); a window is the header pages plus whole audio pages that start on a fresh packet and end on a closed one; 0.25 s lead |
| WebM, ALAC, fragmented MP4, chained Ogg, anything else | **no** | refused above 250 MB decoded with "this kind of file cannot play past about 10 minutes" |

MP4, ADTS and Ogg windows are **end-aligned**: a decoder primes or drops some samples at a stream's start (AAC priming, Opus pre-skip, Vorbis's
first packet), but plays every frame through to the end, so the output's last sample is the window's known end and its start is read from the
decoded length. Two ends need care and are handled: an MP4's last frame is written whole (Chromium honours a shortened last `stts` entry, ffmpeg
does not); Ogg's last page may trim (Chromium trims Opus but not Vorbis), so the last window is placed by a short ANCHOR decode from the same first
page to an inner page whose end is exact. Checked sample-exact against ffmpeg (test/windowed-containers.test.mjs) and against Chromium's own
whole-file decodeAudioData at 44.1 and 48 kHz. A file whose length the tags do not give is probed before anything is decoded (track.js).

Everything else is unchanged: a track that decodes under 250 MB is decoded whole exactly as before. A listener's tap on a song that cannot play
at all says so and starts nothing else (main.js jumpTo, R6-03). Callers that do not opt in
(`loadFile(..., { allowWindowed: true })`: the platter, album play, play-all, the tape player) still get the old refusal: the
gapless pre-decode of the NEXT track (it would need a second window set) and You Radio's own loads. The pre-decode already skips tracks
that big, so the boundary into the next track is a cold load.

## Known limits (be honest)

* The spiral on the stage is drawn from a 1024-bin RMS envelope. For a windowed track it starts flat and **fills in as windows are decoded**
  (redrawn at most every 1.5 s); the tape level meter likewise. A track you only skim stays partly flat.
* The Booth's tempo detection gets the first 30 s window only.
* Positions are frame-exact inside one decode path. A 44.1 kHz file on a 48 kHz context is resampled per window by `decodeAudioData`; edges of
  a window are resampler warm-up and sit in the overlap, never in the played part.
* MP3: the result is aligned to "frame k starts at k x 1152", without the encoder's delay trimming that a whole-file decode applies (a constant
  ~25 ms offset; harmless unless you compare two decoders).
* **Phone-only risks, not measured:** decode time per window on a slow phone (the first window is the one that matters: 30 s of FLAC / MP3 should
  decode in well under a second on current hardware, but this is a guess); WebView memory pressure (resident PCM is bounded but the encoded
  window bytes, the decoded AudioBuffer and the packed copy exist together for a moment: about 3 x one window); how fast the native `read` bridge
  moves a 90 s FLAC window (~5-8 MB of base64); VBR MP3 background scan time on a 90-minute file (it reads the whole file once, at low priority).

## Where the code is

`src/windowed/containers.js` (byte work, pure, tested against ffmpeg), `src/windowed/plan.js` (which window next, pure), `src/windowed/source.js`
(decode + envelope), `src/worklet.js` (logical timeline, queued window, hold), `src/audio-engine.js` (`loadWindowed`, window decode queue, far seek),
`src/track.js` (`loadFile` opt-in), `src/main.js` (`loadTrack` windowed branch).
Tests: `test/windowed-containers.test.mjs` (ffmpeg: slices decode to the same samples as the whole file), `test/windowed-plan.test.mjs`,
`test/worklet-windowed.test.mjs`. Browser: `scripts/make-long-fixtures.py` (17 s segments, segment k = 300 + 8k Hz; 90 min FLAC, 60 min MP3, 40 min VBR MP3,
25 min WAV) and `scripts/verify-long-tracks.py` (first sound, boundary crossings with a sample-level continuity test on the raw output, seeks, rapid taps,
hand-over to the next track, the no-SharedArrayBuffer path).
