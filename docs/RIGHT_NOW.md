# Right now: songs for this moment

**Where:** the "Right now" chip in Songs, or Settings > Right now > Play Right now. It plays a queue on the turntable (the record shows one band per song; each song wears its own album's label and the display shows its number on that album).

**What it reads** (`src/context/signals.js`; every reading optional, a missing one is ignored, never guessed):
- time of day; battery level and charging; audio output (headphones, Bluetooth, speaker): always, no permission.
- live walking pace (steps a minute) from the phone's step detector: Settings > Right now > "Use my walking pace" asks for Physical activity. Without the native plugin (a browser) the motion sensor is used while the app is on screen (`cadence.js`).
- heart rate (newest sample of the last 30 min) and today's steps from Health Connect: "Use heart rate and steps from Health Connect" asks Health Connect for READ access only. Android 14+ (framework API, no library). A watch syncs heart rate every few minutes, so it is not live; samples older than 15 minutes are ignored.

**Rules** (`src/context/rules.js`, pure, tested): time of day sets a base energy; walking (40-140 spm) or running (140+) sets a tempo target at the cadence (half and double time count) and raises energy; a fresh heart rate above ~45 % of the range raises energy, a resting one calms; battery at or under 20 % and not charging prefers songs under 5 minutes; charging at night winds down; the speaker at night is a little calmer; 10,000+ steps today and sitting calms the afternoon. The reasons are joined into the toast ("Right now: Daytime · walking, 118 steps a minute · headphones").

**Songs' tempo and energy** (`src/context/features.js`): measured from the 60 s excerpt the app keeps of every decoded song (playing, gapless decode-ahead), and by "Learn my music while charging" (default on: one song at a time while charging with the app on screen). Stored in `localStorage['runout.features.v1']`. A song never measured is guessed from its genre words and weighed less.

**On screen while it plays** (`src/shell/rightnow-mark.js`): a "Right now · Morning · walking" mark sits under the turntable's header for as long as the Right now queue is on the platter, and the mini bar's line reads "Right now · 3 of 8" on every other screen. A tap on the mark opens a card: each reason on its own line, how many songs have been measured so far, and two keys, **Calmer** and **More energy**. A nudge moves the target energy by 0.15 a step (two steps each way at most; a walking or running pace keeps its tempo), re-picks the songs that have not started at once, and adds "you asked for ..." to the reasons. A new Right now starts from no nudge.

**While it plays:** at every new song the readings are taken again. If the situation changed (activity, energy by 0.2, tempo by 12 bpm, battery rule) the songs that have not started are re-picked; near the end 6 more are added. The playing song and the one already decoded ahead stay.

**Native:** `native/android-signals/DeviceSignalsPlugin.java`, installed by `scripts/apply-android-signals.mjs` in CI: ACTIVITY_RECOGNITION, health.READ_HEART_RATE, health.READ_STEPS, and the VIEW_PERMISSION_USAGE alias Android 14 requires before it shows the Health Connect dialog (it opens the app; a Play release needs a privacy-policy screen there and Google's health-permissions declaration).

**Not built:** learning in the background. Songs are measured while they play, and by "Learn my music while charging" only while Runout is open on screen; an Android WorkManager job that measures them while charging with the screen off is still to be written (native code: `native/android-signals/` and its apply script).

**Not verified:** compiled only by CI; never run on a phone. Check on the RedMagic: the two permission dialogs, the step sensor's cadence while walking with the screen off, Health Connect readings from the watch, the re-pick when you start running.
