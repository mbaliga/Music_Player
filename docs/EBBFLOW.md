# Volume that follows Ebbflow

**Where:** Settings > Ebbflow, in the Android app. **Volume as you concentrate**: Off (default), Quieter or Louder. **Lowest volume**: 80, 60, 40 or 20% of your own volume.

**What it reads:** `rhythm-now/1` (`docs/RHYTHM_NOW.md` in mbaliga/Shared-Libraries-asoc): one word (concentrating, in between, resting, can't tell) and one number, 0 like your own rest to
100 like your own concentrating. Never the headset's signal. On the phone only, no network. Runout keeps nothing.

**You allow it twice:** here, and in Ebbflow, which answers only while Runout is switched on there. Switch either off and the volume comes back.

**The rules** (`src/context/concentration.js`, pure, tested):
- never above the volume you set, never below the lowest one you picked;
- at most 2.5% of your volume a second, so it drifts; it can take 16 seconds to go from 100% to 60%;
- no reading (can't tell, Ebbflow stopped, switched off, removed) means your own volume again, just as slowly. Off in Runout gives it back at once;
- it multiplies with the sleep timer's fade (`createVolumeMix`, `src/sleep-audio.js`), so neither undoes the other.
- a made-up headset is always called "Sample data".

**How far to trust it:** the reading is a guess at effort, made from a headset over the ears and compared with examples you record in Ebbflow. It has not been checked on a real headset, and
music in the same ear cups may move it. That is why it only ever turns the music down from your own volume, slowly, and only when you ask.

**Native:** `native/android-rhythm-now/` (the library, copied unchanged, and `RhythmNowPlugin.java`), installed by `scripts/apply-android-rhythm-now.mjs` in CI. It adds Ebbflow's
`READ_RHYTHM_NOW` permission, which only puts Runout on Ebbflow's list, and a `<queries>` entry.

**Not covered:** the voices of the pre-written radio hosts, which Android's own speech engine speaks at its own volume.
