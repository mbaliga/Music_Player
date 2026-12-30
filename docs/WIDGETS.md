# Home screen widgets

Six widgets, drawn by Android with Runout closed. All resize both ways, from one row (110 x 40 dp) up, follow light and dark, large text and a screen reader, and ask for no permission.

| Widget | Shows | Press |
|---|---|---|
| Mixtape | The cassette in the deck, or the last tape played. White keys on the black rail: next, play, previous | A key acts at once while Runout plays; otherwise Play puts the tape in |
| Now playing | The record, tape or station that is on | Same keys; the picture opens the player |
| Up next | The songs waiting | Opens the queue |
| Tapes | The latest tapes | A tape plays |
| Stations | Favourites, then recent ones | A station tunes in |
| Quick start | Right now, search, tapes, radio | Opens there |

## How it works

- `src/widgets.js` writes a short summary (what is on, the queue, tapes, saved stations) when one of them changes. It stays in the app's private, never backed up storage.
- `native/android-widgets/RunoutWidgets.java` draws from that summary. **Playing or not** always comes from the playback service, never from the summary, so a widget can't go on saying "Playing" after the app is gone.
- No timer. A widget is redrawn when the page says something changed; how far a song has got counts in 8 steps.
- A press opens Runout with a word from a fixed list (`OPENS` in `src/widgets.js`). Anything else is ignored.
- `native/android-widgets/widget-kit/` is a copy of `widget-kit` in Shared-Libraries-asoc. Change it there, then copy it here.
- `scripts/apply-android-widgets.mjs` puts all of it into the generated Android project.

## Lock screen

The widgets are for the home screen only. They show song, tape and station names, as the playback notification already does.

## Checked, and not

Pictures at every size come from Shared-Libraries-asoc's `widget-bench`, on an emulator with made-up songs. Still to see on a real phone: the keys while music plays, and Play from a cold start.
