// ─────────────────────────────────────────────────────────────────────────────
// main.js — wiring: input → platter physics → audio engine → the turntable stage.
//
// Control path (spec §3):
//   touch (raf cadence) → platter physics → target rate
//                       → SAB control channel → worklet (per-sample slew) → DAC
//
// Who owns audio time `t`: the WORKLET integrates readPosition from rate
// (sample-accurate, jitter-immune). This thread only READS it back to position
// the arm. We never integrate audio time on the main thread (spec §4).
//
// The Albums page is the "Vinyl player" (src/turntable/, docs/TURNTABLE.md): stage.js draws and owns the gestures, this file owns the audio.
// ─────────────────────────────────────────────────────────────────────────────

import { buzz } from './haptics.js';
import { AudioEngine } from './audio-engine.js';
import { synthesizeTrack, loadFile, DECODE_LIMITS, decodedBytes } from './track.js';
import { createQueue, reduce as queueReduce } from './queue.js';
import { queueMatchesRow } from './rowqueue.js';
import { unsupportedReason, UNSUPPORTED_TEXT } from './formats.js';
import {
  createPlatter, stepPlatter, rateFromOmega, omegaNominal,
  computeEnvelope, makeTempoFeed, angleDelta, clamp, DEFAULT_PARAMS,
} from './model.js';
import { Walkthrough } from './walkthrough.js';
import { createSeekBar } from './ui/seekbar.js';
import {
  TONEARM_KNOBS, estimateDurations, buildArmLayout, locateS, seekTargetS, sFor,
  previousTarget, gapCentreS,
} from './tonearm.js';
import { NeedleFX } from './needle-fx.js';
import { CdView } from './cd-view.js';
import { CD_KNOBS, formatTime } from './cd.js';
import { MixtapeUI } from './mixtape-ui.js';
import { createShell } from './shell/nav.js';
import { initDeviceMode } from './devicemode/index.js';
import { allowsGesture } from './devicemode/guard.js';
import { trapFocus } from './ui/focus-trap.js';
import { onAodOutlineMode } from './devicemode/aodhooks.js';   // Device mode: lock key, frozen face, keep-awake, always-on display (docs/DEVICE_MODE.md)
let deviceMode = null;
import { mountBooth } from './shell/booth.js';
import { createEngineGate } from './engine-gate.js';
import { startBackground, createSleepDriver } from './background.js';
import { createArtwork } from './artwork.js';                // album art as base64 for the notification / lock screen
import { createRationale, showRationaleCard } from './notify-rationale.js';   // the one-line reason shown before the OS notification dialog        // background playback: timer-driven loop while hidden, native media service, media buttons (docs/DEVICE_LIBRARY.md)
import { installBackButton } from './backbutton.js';      // hardware Back: close the topmost layer, else minimise
import { LibraryManager } from './library.js';
import { orderForPlayAll, siblingDisc } from './albums.js';
import { isAccessError, shortTitle, friendlyReason, LOST_ACCESS } from './errtext.js';
import { describeLibrary, foundToast } from './device/summary.js';
import { albumTapeName as albumTapeNameOf } from './mixtape-quick.js';
import { deviceLibrary, installDeviceLibrary, describeStatus } from './device/index.js';   // the phone's own audio library (Android app only; docs/DEVICE_LIBRARY.md)
import { installServerLibrary } from './sources/index.js';   // a self-hosted Subsonic / Navidrome server (Settings > Sources)
import { createStage } from './turntable/stage.js';
import { DISC_SIZES } from './turntable/geometry.js';
import { createPeaksCache, profileFromChannels, backfillProfiles } from './turntable/peaks-cache.js';   // every album track's real waveform on the disc
import { FINISHED } from './turntable/state.js';
import { mountTurntableLibrary } from './turntable/library.js';
import { specForAlbum, paintCover } from './turntable/covers.js';
import { mountShelf } from './browse/shelf.js';
import { mountRecordBin } from './browse/record-bin.js';
import { initSecureStore, secureStoreStatus } from './net/secure-store.js';   // secrets: the Android Keystore-backed plugin, else localStorage   // Albums: the record bin (landscape) / card file (portrait) rung
import { mountStacks } from './browse/stacks.js';       // the Library home: Records, Mixtapes and Songs as stacks (Back returns here)
import { makeJacket } from './cassette/jacket.js';
import { cassetteCfg, resolveTracks as resolveTapeTracks } from './mixtape.js';      // the shared zoom ladder's grid and list (Shared-Libraries-asoc web/zoom-ladder)
import { albumsToCoverflow, builtinTestPressing, cleanTrackTitle, TEST_PRESSING_ID } from './turntable/library-layout.js';
import {
  parseTheme, clearThemeVars,
  storeTheme, loadStoredTheme, clearStoredTheme, builtinThemeTemplate, exportThemeText,
} from './theme.js';
import { initSettings } from './settings/wire.js';
import { createSearchLauncher } from './search/wire.js';
import { bindSearchActions } from './search/actions.js';
import { libraryPrefs, clearLibraryCache } from './library-prefs.js';
import { createWidgetBridge, getWidgetsPlugin } from './widgets.js';   // Android home screen widgets (docs/WIDGETS.md); a no-op on the web
import { load as loadResume, save as saveResume, resolve as resolveResume, isMeaningful, createSaver } from './resume.js';   // resume the last record, paused
import { mountResumeChip } from './resume-ui.js';
import { loadSession, saveSession, createSessionSaver, resolveQueue, resolveTape, pickRecord, stationSnap } from './resume-session.js';   // R6-07: tapes, queues, stations
import { makeOrder, validOrder, stepSlot } from './playorder.js';   // shuffle / repeat: the order slots are visited in
import { mountPlayMode } from './playmode-ui.js';
import { createSleep } from './sleep.js';                 // sleep timer: model (src/sleep.js), clock (background.js), volume (sleep-audio.js), controls (sleep-ui.js)
import { createSleepFader, installMediaRegistry } from './sleep-audio.js';
import { mountSleep, mountSleepChip } from './sleep-ui.js';
import { indexTracksByAlbum, playingRecord } from './shell/playing-album.js';   // a mixed queue's song wears its own album (R2-03)
import { mountRightNowMark } from './shell/rightnow-mark.js';                    // the persistent Right now mark and its card (R2-25)
import { mountEmptyRecords } from './browse/empty-records.js';                   // the empty Records library (R2-14)
import { toast as showToast } from './ui/toast.js';         // the one pop-up note: queued, polite, placed clear of the controls (R1-06)
import { mountUpNext } from './shell/upnext.js';                                  // Up next: the record player's queue, to see and edit (R5-04)
import { playNext as qPlayNext, addToQueue as qAddToQueue, removeUpcoming, moveUpcoming, upcoming } from './shell/upnext-model.js';
import { openSongMenu, songMenuOpen, closeSongMenu } from './shell/song-menu.js';   // Play next / Add to queue / Add to tape on any song

// The track is mastered for one fixed reference speed. The needle plays it
// correctly at this RPM (rate = 1). Moving the speed dial above/below it shifts
// pitch AND tempo together — the authentic 33→45 transform (spec §5).
const REFERENCE_RPM = 33 + 1 / 3;
const SPEEDS = { '33': REFERENCE_RPM, '45': 45, '78': 78 };
const TRIM = { min: 0.7, max: 1.3, step: 0.02 };   // the stage's −/+ buttons: ×.98 / ×1.02 of the chosen speed
const LS = { speed: 'runout.tt.speed', last: 'runout.tt.last', picked: 'runout.tt.picked' };
const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const state = {
  engine: new AudioEngine(),
  params: { ...DEFAULT_PARAMS },
  platter: createPlatter(),
  rpm: REFERENCE_RPM,        // current speed (preset x trim, or the fine-speed slider)
  speedBase: '33',           // '33' | '45' | '78' | null (fine slider)
  trim: 1,
  track: null,
  envelope: new Float32Array(0),
  T: 1,                      // track duration (seconds)
  frames: 0,

  // input
  touchingPlatter: false,
  braking: false,
  seeking: false,            // the tonearm is held (lifted, silent)
  prevFingerAngle: 0,
  fingerOmega: 0,

  // wear / atmosphere
  playCount: Number(localStorage.getItem('runout.playCount') || 0),
  reachedEnd: false,

  lastFrameTime: 0,

  // album context. queue = { kind:'vinyl'|'cd', index, items:[{file,title,dur}], albumId } or null for a single loose track.
  // layout = tonearm.js band layout on the unit chord (arm position s: 0 outer .. 1 inner) for the record.
  queue: null,
  layout: null,
  albumId: null,             // id of the album shown on the platter (library id, or TEST_PRESSING_ID)
  albumMeta: null,           // the coverflow album object ({id, title, artist, coverUrl...}) for albumId; null for a loose track
  view: 'vinyl',             // 'vinyl' platter | 'cd' player
  vinylOwned: true,          // false while a mixtape / radio track is what the engine holds: the loop then keeps it at nominal speed as before
  stationLeftover: false,    // true while the deck holds an engine-backed station's song (running, or parked after it stopped): not a user record
  cdPlaying: true,
  cdMute: false,             // brief CD "re-read" silence after a skip
  jumping: false,            // a track change is decoding (arm stays lifted)
  jumpS: 0,                  // where the arm shows while jumping
  jumpTarget: null,          // { index, time } of the jump in flight (last tap wins)
  pre: null,                 // the album's decoded-ahead next track, parked in the engine's next deck: { index, frames, envelope, name, tempoFeed, nch }
  aq: null,                  // queue.js model for the vinyl album queue (gapless preload + join)
  trail: [],
  ghost: null,
  _inGap: false,
};

const el = (id) => document.getElementById(id);
let stage = null;           // src/turntable/stage.js
let tlib = null;            // the zoom-out library component
let library = null;        // LibraryManager
let serverLib = null;      // the music server source + its Settings glue (src/sources/index.js)
const SERVER_OFFLINE_TEXT = 'Your music server cannot be reached right now. The songs on this phone still play.';
let shelf = [];            // library.albums() rows, index-aligned with `albums`
let albums = [];           // album objects for the library component (albumsToCoverflow)
const view = { kind: 'all', sort: 'artist' };

// ── settings: read before first paint (theme, accent, text size, motion), see src/settings/ and docs/SETTINGS.md ──────────────
const settings = initSettings({ onWriteError: () => toast('Could not save that setting: this phone\u2019s storage is full or blocked. It works until you close the app, then it resets.', 8000, { tone: 'warn' }) });
settings.onFirstLight(() => toast('Light changes the screens you browse. The players (turntable, CD, tape deck, radio set and Booth) stay dark.', 6500));   // the players are dark objects in every theme (src/shell/chrome.css)
const lsOk = () => { try { return window.localStorage; } catch { return null; } };
/** Settings, scrolled to one group and opened (the page mounts lazily, so the group is waited for). */
function openSettingsGroup(name) {
  try { shell.go('settings', { close: true }); } catch { return; }
  let tries = 0;
  const find = () => {
    const g = document.querySelector(`#settingsHost .st-group[data-group="${name}"]`);
    if (g) { g.open = true; try { g.scrollIntoView({ block: 'start' }); g.querySelector('summary')?.focus({ preventScroll: true }); } catch { /* */ } return; }
    if (++tries < 30) setTimeout(find, 100);
  };
  setTimeout(find, 60);
}
// the radio-side reads (saved stations, the flag, the canned index) and fx/persist.js are fetched on demand: the boot path stays free of
// radio and FX code (test/radio-core/boot-path, test/fx-ship). The bridge module is the single door for everything radio Search/Settings read.
let radioStoreMod = null, fxPersistMod = null;
const loadRadioStore = () => (radioStoreMod ? Promise.resolve(radioStoreMod) : import('./search/stations-bridge.js').then((m) => (radioStoreMod = m)));
const loadFxPersist = () => (fxPersistMod ? Promise.resolve(fxPersistMod) : import('./fx/persist.js').then((m) => (fxPersistMod = m)));

// ── boot ─────────────────────────────────────────────────────────────────────
async function boot() {
  deviceMode = initDeviceMode(); window.runoutDeviceMode = deviceMode;   // first: its capture-phase guards must come before the shell's and the stage's listeners
  await initSecureStore();   // the keys and the server password into memory from the Keystore-backed plugin (a browser: localStorage, nothing to wait for)
  await state.engine.init();
  state.fx = new NeedleFX(state.engine.ctx);
  installTurntable();
  await loadTrack(synthesizeTrack(state.engine.sampleRate, 24), null, false, false);
  state.albumId = TEST_PRESSING_ID; state.albumMeta = null;
  installControls();
  installAlbumNav();
  installLibrary();     // albums (the zoom-out library), mixtapes, the lazy radio / booth hooks and the shell itself
  installDetails();     // needs the page headers the shell creates
  installToolbar();     // the drawer footer: walkthrough, mode, theme
  installCustomTheme();
  installSettingsAndSearch();
  createSleepDriver(sleep);   // the sleep timer's own clock: ticks while the page is hidden too
  bg = startBackground({ step: loop, engine: state.engine, actions: miniActions, getMeta: mediaMeta, getPosition: mediaPosition, artwork: createArtwork(), notice: (t) => toast(t), rationale: createRationale({ storage: lsOk(), show: () => showRationaleCard({ host: el('shell') || document.body }) }) });   // starts the frame loop (rAF visible / timer hidden)
  const bb = installBackButton({ deviceMode, home: 'library', getSearch: () => search, getShell: () => shell, library: { isOpen: () => !!stage && stage.zoom > 0.5 && (!shell || shell.current === 'albums'), close: () => leaveLibrary() } });   // the zoomed-out library only counts while Albums is the visible section: from another section a Back must not be spent on a layer nobody can see
  bb.registry.register('sleeve', { order: 41, isOpen: () => !!(tlib && tlib.isSleeveOpen && tlib.isSleeveOpen()), close: () => tlib.closeSleeve() });   // Back turns a turned-over sleeve back to its cover before it leaves the carousel
  bb.registry.register('lyrics', { order: 88, isOpen: () => !!(lyricsPanel && lyricsPanel.isOpen), close: () => lyricsPanel.close() });   // Back closes the lyrics sheet first
  bb.registry.register('song-menu', { order: 93, isOpen: () => songMenuOpen(), close: () => closeSongMenu() });   // a song's menu (R5-04)
  bb.registry.register('upnext', { order: 92, isOpen: () => !!(upNext && upNext.isOpen), close: () => upNext.close() });   // the Up next sheet
  bb.registry.register('songs-select', { order: 35, isOpen: () => !!(songsUI && songsUI.selecting && shell && shell.current === 'songs'), close: () => songsUI.back() });   // Back leaves multi-select before it leaves the section
  bb.registry.register('songs-list', { order: 34, isOpen: () => !!(songsUI && songsUI.layout !== 'arc' && shell && shell.current === 'songs'), close: () => songsUI.zoomIn() });   // then the grid or the list zooms back in, a rung at a time, to the arc
  updateLatencyReadout();
  showBuildId();
  installWidgets();
}

// ── Home screen widgets (src/widgets.js, docs/WIDGETS.md) ───────────────────────────────────────────────────────────────────────
// The page says what is on, and does what a press on a widget asked for. Nothing here runs without the Android plugin.
let widgets = null, widgetTape = null;
const WIDGET_TAPE = 'runout.widgets.tape';     // the tape last in the deck: the mixtape widget keeps showing it
function widgetFacts() {
  const p = state.mixtapes && state.mixtapes.play, tape = p && !p.ended ? p : null, rec = hasRecordQueue() ? state.queue : null;
  const at = state.T > 0 ? state.engine.position / state.engine.sampleRate / state.T : 0;
  let now = null;
  if (radio && radio.station && radioPhase() !== 'error') now = { source: 'radio', title: radio.station.name, by: (radio.station.tags || []).slice(0, 2).join(', '), at: 0, on: true };
  else if (tape) { const f = tape.files[tape.idx] || {}; now = { source: 'mixtape', title: f.title || tape.mix.name, by: f.artist || '', album: tape.mix.name, at, on: !tape.paused }; }
  else if (rec) { const it = rec.items[rec.index] || {}, m = mediaMeta('album'); now = { source: 'album', title: it.title, by: m.artist, album: m.album, at, on: state.view === 'cd' ? !!state.cdPlaying : !!stage.player.playing }; }
  if (tape && tape.mix.id !== widgetTape) { widgetTape = tape.mix.id; lsSet(WIDGET_TAPE, widgetTape); }
  const model = radio ? radio.store : radioStoreMod ? radioStoreMod.loadModel(lsOk()) : null;
  const upcomingTape = tape ? { items: tape.files.map((f) => f || {}), index: tape.idx } : null;
  return {
    now, queue: now && now.source === 'radio' ? null : upcomingTape || rec, play: tape, wound: tape ? state.mixtapes._progressNow() : 0, lastTape: widgetTape || lsGet(WIDGET_TAPE),
    tapes: state.mixtapes ? state.mixtapes.list : [], recent: state.mixtapes ? state.mixtapes._recentIds() : [], stations: model,
  };
}
async function runWidgetPress(verb, arg) {
  const go = searchActionsImpl(), section = async (id) => { shell.go(id, { close: true }); await shell.ensure(id); };
  // opened from cold: the phone's songs arrive a moment after the page does
  const songs = () => waitUntil(() => (library.tracks || []).some((t) => t.file), 15000);
  if (verb === 'search') openSearch();
  else if (verb === 'tapes' || verb === 'newtape') await section('mixtapes');
  else if (verb === 'tape') { await section('mixtapes'); const p = state.mixtapes && state.mixtapes.play; if (p && !p.ended && p.mix.id === arg) { if (p.paused) await miniActions.toggle('mixtape'); } else if (await songs()) await go.openMixtape(arg); }
  else if (verb === 'radio') await section('radio');
  else if (verb === 'station') await go.playStation(arg);
  else if (verb === 'songs') await section('songs');
  else if (verb === 'player') { if (state.mixtapes && state.mixtapes.play && !state.mixtapes.play.ended) await section('mixtapes'); else await section(radio && radio.station ? 'radio' : 'albums'); }
  else if (verb === 'queue') { await section('albums'); openUpNext(); }
  else if (verb === 'rightnow') { if (await songs()) await playRightNow(); else await section('albums'); }
  else if (verb === 'resume') {
    const back = await waitUntil(() => (resumeChip && resumeChip.shown) || hasRecordQueue() || (state.mixtapes && state.mixtapes.play), 15000);
    if (!back) return;
    if (resumeChip && resumeChip.shown) resumeChip.el.click();
    else if (!foreignPlaying() && hasRecordQueue() && !(state.view === 'cd' ? state.cdPlaying : stage.player.playing)) await miniActions.toggle('album');
  }
}
function installWidgets() {
  if (!getWidgetsPlugin()) return;
  widgets = createWidgetBridge({ getFacts: widgetFacts, run: runWidgetPress });
  loadRadioStore().then(() => widgets.changed()).catch(() => {});      // the saved stations: radio code stays off the boot path
}

// The round search key (src/shell/nav.js) says where it was pressed: on the Radio tuner it opens on the Radio filter, everywhere else on All.
function openSearch(where) {
  if (!search) return;
  search.open(where === 'radio' ? { chip: 'stations' } : {});
}

// ── Settings section + global Search ─────────────────────────────────────────────────────────────────────────────────────
// The gear popover is gone: the Settings section (src/settings/page.js) has its functions. Search (src/search/) opens from the magnifier
// in the drawer and in every page header, Ctrl/Cmd+K and "/". What the app does for a setting / a search result is bound here.
let search = null;
const customThemeApi = { open: () => {}, subscribe: (fn) => settings.onCustomTheme(fn) };
function installSettingsAndSearch() {
  const S = settings.store;
  // haptics: the cassette player reads it live; the platter's gap buzz checks it in the loop
  const applyHaptics = () => { if (state.mixtapes) state.mixtapes.haptics = !!S.get('haptics'); };
  applyHaptics();
  // default speed: applied at once when changed here; at boot only when the turntable has no remembered speed of its own
  const RPM_ID = (v) => (v >= 77 ? '78' : v >= 44 ? '45' : '33');
  if (!lsGet(LS.speed) && RPM_ID(S.get('playback.defaultRpm')) !== state.speedBase) setSpeed(RPM_ID(S.get('playback.defaultRpm')));
  // the turntable dials (Settings > Playback; was "Audiophile mode" and a key in the menu, R9-11): Turntable feel and Latency gate in Tracks and options
  const applyMode = () => { document.documentElement.dataset.mode = S.get('playback.audiophile') ? 'audiophile' : 'casual'; };
  applyMode();
  S.subscribe((all, path) => {
    if (path === 'haptics' || path === '*') applyHaptics();
    if (path === 'playback.audiophile' || path === '*') applyMode();
    if (path === 'playback.defaultRpm') setSpeed(RPM_ID(all.playback.defaultRpm));
    if ((path === 'turntable.discSize' || path === '*') && stage) stage.setDiscSize(all.turntable.discSize);
    if (path === 'playback.shuffle' || path === 'playback.repeat' || path === '*') onPlayModeChange();
  });

  // Search
  search = createSearchLauncher({
    storage: lsOk(),
    remember: () => S.get('privacy.rememberSearches'),
    getSources: () => ({
      library,
      mixtapes: state.mixtapes ? state.mixtapes.list : [],
      radioModel: radio ? radio.store : (radioStoreMod ? radioStoreMod.loadModel(lsOk()) : null),
      aiOn: true,   // You and You City are always on the dial (main.js imports no radio code: the boot path stays radio-free)
    }),
    getCannedIndex: async () => (await loadRadioStore()).loadCannedIndex(document.baseURI),
    prepare: () => loadRadioStore().catch(() => {}),
    onOpen: () => { shell && shell.close(); },
  });
  el('btnSearch').addEventListener('click', () => search.open());
  // any screen may ask for search on a filter (the radio tuner asks for stations): document.dispatchEvent(new CustomEvent('runout:search', { detail: { chip: 'stations', query } }))
  document.addEventListener('runout:search', (e) => { const d = (e && e.detail) || {}; search.open({ chip: d.chip, query: typeof d.query === 'string' ? d.query : undefined }); });
  library.onChange?.(() => search.invalidate());
  bindSearchActions(searchActionsImpl());
}

// What the Settings page needs of the app (src/settings/page.js documents the shape).
function settingsDeps(devLib) {
  const stored = () => { try { return loadStoredTheme(); } catch { return null; } };
  const model = () => (radio ? radio.store : (radioStoreMod ? radioStoreMod.loadModel(lsOk()) : { favs: [], recents: [] }));
  const commit = (m) => { if (radio) { radio._commit(m); radio._renderSaved(); } else if (radioStoreMod) radioStoreMod.saveModel(lsOk(), m); };
  return {
    store: settings.store,
    customTheme: {
      status: () => { const s = stored(); return s ? `Custom: ${s.name}` : 'Built-in (default)'; },
      open: () => customThemeApi.open(),
      exportText: () => exportThemeText(stored() || builtinThemeTemplate()),
      reset: () => { clearStoredTheme(); clearThemeVars(); settings.customThemeChanged(); },
      subscribe: (fn) => settings.onCustomTheme(fn),
    },
    discSizes: DISC_SIZES,   // Settings > Appearance > Disc size (the old compact / utilitarian / cinematic layouts are gone; this is the one layout choice)
    library: {
      prefs: libraryPrefs,
      deviceAvailable: () => !!(devLib && devLib.isAvailable()),
      mountScanCard: (c) => { if (devLib && devLib.isAvailable() && devLib.mountScanCard) devLib.mountScanCard(c); },
      scanNow: async () => { if (devLib && devLib.isAvailable() && libraryPrefs.get().sources.device) await devLib.allowAndScan(); else await scanLibrary(); },
      clearCache: async () => { await clearLibraryCache(); flash('CACHE CLEARED'); },
      numbers: () => libraryNumbers(),
      subscribe: (fn) => { const offs = [library.onChange(() => fn())]; try { offs.push(deviceLibrary.status.subscribe(() => fn())); } catch { /* web build */ } return () => offs.forEach((o) => { try { o(); } catch { /* */ } }); },
    },
    sources: serverLib ? serverLib.settings : null,
    sleep,
    rightNow: {
      native: () => { try { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch { return false; } },
      request: async (kind) => { await rightNowMods(); return rightNow.signals.request(kind); },
      openHealthSettings: async () => { await rightNowMods(); return rightNow.signals.openHealthSettings(); },
      play: () => playRightNow(),
    },
    playback: { openDeckDetails: () => { shell.go('albums'); const s = el('deckSheet'); if (s && s.hidden) el('btnDeck').click(); } },
    radio: {
      favouriteCount: () => model().favs.length, recentCount: () => model().recents.length,
      clearFavourites: () => commit({ ...model(), favs: [] }), clearRecents: () => commit(radioStoreMod ? radioStoreMod.clearRecents(model()) : model()),
      resetVoices: () => loadRadioStore().then((m) => m.resetHostVoices(lsOk())).catch(() => {}),
    },
    booth: { ringOn: () => { try { return fxPersistMod ? !!fxPersistMod.loadFx(lsOk()).ring : null; } catch { return null; } } },
    deviceMode: deviceMode ? { open: () => import('./devicemode/sheet.js').then((m) => m.openSheet({ settings: deviceMode.settings })).catch(() => {}) } : null,
    privacy: { clearSearches: () => search && search.clearRecents(), secretsInKeystore: () => secureStoreStatus().native },
    about: { build: (el('buildId') && el('buildId').textContent) || 'build: dev', audioPath: () => import('./audio-engine-path.js').then((m) => m.audioPathText()), walkthrough: () => { shell.close(); walkthrough && walkthrough.show(0); } },
  };
}

// Play `list` in exactly this order (the first track that has a file and decodes starts it; the rest queue behind it). `section`: go there first
// ('albums' shows the record spinning; the Songs list passes none and stays where the user is, the mini bar says what plays).
async function playOrdered(list, { section = null, name = 'Your queue' } = {}) {
  const first = list.findIndex((t) => t.file && !t.unavailable);
  if (first < 0) { if (list.some((t) => t.unavailable)) { flash('SERVER OFFLINE'); toast(SERVER_OFFLINE_TEXT, undefined, { tone: 'warn' }); } else flash('RE-LINK FILES'); return false; }
  markPicked();
  const my = newIntent();
  if (section) { shell.go(section, { close: true }); await shell.ensure(section); }
  await state.engine.resume();
  if (my !== intent) return false;
  stage.dispatch({ type: 'zoomTo', z: 0 }); stage.dispatch({ type: 'stop', s: 0 });
  const q = queueFor({ kind: 'vinyl', id: null, tracks: list }, first);
  q.name = name;   // a mixed queue: each song wears its own album's label; a song in no album wears a Runout label with this name (R2-03)
  let at = first, track = null;
  for (; at < list.length; at++) {   // the first track that decodes starts it (the others are skipped, marked, and said so)
    if (!list[at].file) continue;
    if (unsupportedReason(list[at]) || list[at].unavailable) { q.items[at].bad = true; continue; }
    try { track = await loadFile(list[at].file, state.engine.ctx, { allowWindowed: true, copy: false, durationSec: list[at].durationSec }); break; }
    catch (err) { if (my !== intent) return false; console.error('play failed', err); q.items[at].bad = true; failToast(list[at].title, err, list[at]); }
  }
  if (!track) return false;
  if (my !== intent) return false;
  q.index = at;
  try { await loadTrack(track, q, false, false, { id: null, meta: null }); } catch (err) { failToast(list[at].title, err, list[at]); return false; }
  stage.setDisplay({ lit: true });
  playTarget({ index: at, time: 0 }, { needle: false });
  syncDisplay(); syncAlbumUI();
  return true;
}

// ── Up next (R5-04): Play next / Add to queue on any song, and one sheet that shows and edits what the record player plays next ───────────
// The record player's queue is state.queue: an album, a CD, Songs, Right now or a search pick (a tape or a station has its own). Every edit
// keeps the playing song playing; the record's bands, the CD's programme, the decoded-ahead next song and the shuffle order follow it.
let upNext = null;
const hasRecordQueue = () => { const q = state.queue; return !!(q && Array.isArray(q.items) && q.items.length && !state.stationLeftover && state.albumId !== TEST_PRESSING_ID && !(state.albumMeta && state.albumMeta.builtin)); };
const songLine = (t) => [t && t.artist, t && t.album].filter(Boolean).join(' · ');
function editQueue(next, { mixed = false } = {}) {
  const q = state.queue;
  if (!q || !next) return false;
  q.items = next.items; q.index = next.index;
  if (next.order) { q.order = next.order; q.shuf = true; } else { q.order = null; q.shuf = false; }
  if (mixed && q.albumId != null) {   // more than the album now: each song wears its own album's label (src/shell/playing-album.js)
    q.name = q.name || (state.albumMeta && state.albumMeta.title) || 'Your queue';
    q.albumId = null; state.albumMeta = null;
  }
  preTok++; state.pre = null; try { state.engine.dropNext(); } catch { /* nothing parked */ }   // what was decoded ahead followed the old queue
  state.aq = q.kind === 'vinyl' && q.items.length > 1 ? createQueue({ playable: q.items.map((x) => !!x.file && !x.bad), durations: q.items.map((x) => x.dur), opts: { maxResidentBytes: DECODE_LIMITS.preloadBytes * 2, bytesPerSec: state.engine.sampleRate * 8 } }) : null;
  if (state.aq) state.aq = queueReduce(state.aq, { type: 'start', index: q.index }).state;
  syncQueueMode();
  if (state.view === 'vinyl') refreshRecord();
  startBackfill();
  syncAlbumUI(); refreshNowPlaying();
  return true;
}
/** Songs from the library play next ('next') or after everything ('end'). With no record queue to add to, they play now. */
async function queueSongs(tracks, where) {
  const ok = (tracks || []).filter((t) => t && t.file && !t.unavailable && !unsupportedReason(t));
  if (!ok.length) { toast((tracks || []).some((t) => t && t.unavailable) ? SERVER_OFFLINE_TEXT : 'That song cannot be played here.', undefined, { tone: 'warn' }); return false; }
  // the notes are short on purpose: a long one finds no clear band on a screen full of rows and would sit on a control (src/ui/toast.js)
  if (!hasRecordQueue()) {
    const played = await playOrdered(ok, { name: 'Your queue' });
    if (played) toast('Playing now');
    return played;
  }
  const items = queueFor({ kind: 'vinyl', id: null, tracks: ok }, 0).items.map((it) => ({ ...it, pinned: true }));   // pinned: Right now's re-pick keeps them
  editQueue(where === 'next' ? qPlayNext(state.queue, items) : qAddToQueue(state.queue, items), { mixed: true });
  toast(where === 'next' ? 'Plays next' : 'Added to Up next');
  return true;
}
function songMenuFor(t) {
  if (!t) return;
  openSongMenu({
    title: t.title || 'Untitled', sub: songLine(t),
    actions: [
      { id: 'next', label: 'Play next', run: () => queueSongs([t], 'next') },
      { id: 'queue', label: 'Add to queue', run: () => queueSongs([t], 'end') },
      ...(state.mixtapes ? [{ id: 'tape', label: 'Add to a tape', run: () => state.mixtapes.chooseTape([t], { title: `\u201c${shortTitle(t.title || '').slice(0, 24)}\u201d` }) }] : []),
    ],
  });
}
function upNextPlay(pos) {
  const q = state.queue; if (!q) return;
  const slot = upcoming(q)[pos]; if (slot == null) return;
  markPicked();
  state.engine.resume().then(() => {
    if (state.view === 'vinyl') { state.fx?.lift(); playTarget({ index: slot, time: 0 }, { needle: true }); }
    else { state.cdPlaying = true; goTo({ index: slot, time: 0 }, false); }
  });
}
function openUpNext() {
  if (!upNext) {
    upNext = mountUpNext({
      getQueue: () => (hasRecordQueue() ? state.queue : null),
      describe: (it) => {
        if (!it) return { title: 'Untitled', sub: '' };
        const hit = it.id != null ? trackAlbumOf(it.id) : null;
        const sub = [it.artist, hit && hit.album ? hit.album.title : ''].filter(Boolean);
        if (it.bad) sub.push(it.unavailable ? 'server offline' : 'cannot play');
        return { title: it.title || 'Untitled', sub: sub.filter((v, i) => sub.indexOf(v) === i).join(' · ') };
      },
      onRemove: (pos) => { if (hasRecordQueue()) editQueue(removeUpcoming(state.queue, pos)); },
      onMove: (from, to) => { if (hasRecordQueue()) editQueue(moveUpcoming(state.queue, from, to)); },
      onPlay: (pos) => upNextPlay(pos),
      shuffled: () => playMode().shuffle,
      onSearch: () => { if (search) search.open(); },
      then: () => {   // R9-05: the next disc of a CD set plays after this one
        const k = siblingDiscOf(1), it = k >= 0 ? shelf[k] : null;
        return it ? { label: `Then ${albums[k].title || 'the next disc'}`, items: queueFor(it, 0).items } : null;
      },
    });
  }
  upNext.open();
}

// ── Right now (src/context/): songs picked for what the phone and the body say ──────────────────────────────────────────────
// Battery, headphones / speaker, time of day, live walking pace (step sensor), and heart rate + steps from Health Connect choose the
// songs; the reason is shown. While a Right now queue plays it re-checks at every new song: songs that have not started are re-picked
// when the situation changed (walking -> running, heart rate up, battery low) and more are added before it runs out. Everything is
// lazy: the context modules load on the first tap. Tempo / energy of a song are measured from the 60 s excerpt the app keeps anyway.
const rightNow = { q: null, target: null, played: [], mods: null, signals: null, store: null, busy: false, learn: null, nudge: 0, mark: null };
async function rightNowMods() {
  if (rightNow.mods) return rightNow.mods;
  const [R, F, S] = await Promise.all([import('./context/rules.js'), import('./context/features.js'), import('./context/signals.js')]);
  rightNow.mods = { R, F, S };
  rightNow.store = F.createFeatureStore();
  rightNow.signals = S.createSignals();
  return rightNow.mods;
}
// a decoded song's tempo / energy, from the excerpt loadTrack keeps (tempoFeed), measured when the main thread is idle
function noteFeatures(id, feed) {
  if (id == null || !feed || !feed.channels) return;
  const run = async () => {
    const { F } = await rightNowMods();
    if (rightNow.store.has(id)) return;
    const f = F.featuresFromPcm(feed.channels, feed.frames, feed.sampleRate);
    if (f) rightNow.store.set(id, f);
  };
  const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : (fn) => setTimeout(fn, 400);
  ric(() => { run().catch(() => {}); });
}
async function rightNowSnapshot() {
  const { R } = await rightNowMods();
  const S = settings.store;
  if (S.get('context.activity')) rightNow.signals.start(); else rightNow.signals.stop();
  const snap = await rightNow.signals.snapshot();
  if (!S.get('context.activity')) snap.cadence = null;
  if (!S.get('context.health')) { snap.heartRate = null; snap.stepsToday = null; }
  return { snap, target: R.nudgeTarget(R.targetFor(snap), rightNow.nudge) };   // the listener's Calmer / More energy (R2-25)
}
async function playRightNow() {
  if (rightNow.busy) return false;
  rightNow.busy = true;
  try {
    const { R, F } = await rightNowMods();
    const tracks = (library && library.tracks) || [];
    if (!tracks.some((t) => t.file)) { toast('Scan your music first, then Right now can pick from it.'); return false; }
    rightNow.nudge = 0;   // a fresh Right now starts from the moment as it is
    const { target } = await rightNowSnapshot();
    const picks = R.pickQueue(tracks, F.featuresOf(rightNow.store), target, { n: 8, exclude: new Set(rightNow.played.slice(-40)) });
    if (!picks.length) { toast('No playable songs found for Right now.'); return false; }
    const ok = await playOrdered(picks, { section: 'albums', name: 'Right now' });
    if (ok) {
      rightNow.q = state.queue; rightNow.target = target; syncRightNowMark();   // the mark on the player names the moment for as long as the queue plays (R2-25)
      const note = R.startNote(target, R.learnedCount(tracks, rightNow.store));
      if (note !== R.startNote(target)) toast('Right now is still learning your songs, so these picks lean on genre.');   // the one thing the mark does not say
    }
    return ok;
  } finally { rightNow.busy = false; }
}
// at every new song of a Right now queue: remember it, re-pick what has not started if the situation changed, top it up near the end
async function rightNowOnTrack() {
  const q = state.queue;
  if (!q || q !== rightNow.q || !rightNow.mods) return;
  const it = q.items[q.index]; if (it && it.id != null) rightNow.played.push(it.id);
  if (rightNow.played.length > 200) rightNow.played.splice(0, rightNow.played.length - 200);
  await rightNowRepick(false);
}
// re-pick the songs of the Right now queue that have not started: when the situation changed, when it runs short, or at once (force:
// the listener nudged it). The mark on the player and the mini bar say what it is picking for now.
async function rightNowRepick(force) {
  const q = state.queue;
  if (!q || q !== rightNow.q || !rightNow.mods) return false;
  const { R, F } = rightNow.mods;
  const { target } = await rightNowSnapshot();
  if (state.queue !== q) return false;
  const keep = q.index + 2;   // the playing song and the one that may already be decoded ahead stay
  const changed = force || R.targetChanged(rightNow.target, target);
  const short = q.items.length - q.index <= 3;
  if (!changed && !short) return false;
  const exclude = new Set([...rightNow.played.slice(-40), ...q.items.slice(0, keep).map((x) => x.id)]);
  const picks = R.pickQueue((library && library.tracks) || [], F.featuresOf(rightNow.store), target, { n: changed ? 8 : 6, exclude });
  rightNow.target = target;
  syncRightNowMark();
  if (!picks.length) return false;
  const fresh = queueFor({ kind: 'vinyl', id: null, tracks: picks }, 0).items;
  q.items = changed ? q.items.slice(0, keep).concat(q.items.slice(keep).filter((x) => x.pinned), fresh) : q.items.concat(fresh);   // songs the listener queued (R5-04) stay
  const pre = state.pre;
  state.aq = createQueue({ playable: q.items.map((x) => !!x.file && !x.bad), durations: q.items.map((x) => x.dur), opts: { maxResidentBytes: DECODE_LIMITS.preloadBytes * 2, bytesPerSec: state.engine.sampleRate * 8 } });
  state.aq = queueReduce(state.aq, { type: 'start', index: q.index }).state;
  if (pre && pre.index === q.index + 1) state.aq = queueReduce(state.aq, { type: 'preloaded', index: pre.index, bytes: pre.frames * (pre.nch || 2) * 4 }).state;   // the decoded-ahead song stays parked
  syncQueueMode();
  refreshRecord(); syncAlbumUI();
  if (changed && !force) toast(`Right now: ${target.label}`);
  return true;
}
// the mark on the player while a Right now queue is on the platter (R2-25): what it picked for, a tap for why and a nudge
function syncRightNowMark() {
  const on = isRightNowQueue() && !!rightNow.target;
  if (!on) { if (rightNow.mark) rightNow.mark.hide(); return; }
  if (!rightNow.mark) {
    rightNow.mark = mountRightNowMark(el('pageAlbums'), {
      before: el('pageAlbums').querySelector('.sl-chip'),
      learned: () => (rightNow.mods ? rightNow.mods.R.learnedCount((library && library.tracks) || [], rightNow.store) : null),
      onNudge: async (dir) => {
        const R = rightNow.mods && rightNow.mods.R; if (!R) return;
        const n = R.clampNudge(rightNow.nudge + dir);
        if (n === rightNow.nudge) return;
        rightNow.nudge = n;
        const ok = await rightNowRepick(true);
        toast(ok ? `Right now: ${n === 0 ? 'back to the moment as it is' : (n < 0 ? 'calmer songs next' : 'more energy next')}` : 'Right now has no other songs to pick from yet.');
      },
    });
  }
  rightNow.mark.show(rightNow.target);
}
// "Learn my music while charging": measure songs nobody has played yet, one at a time, only while charging with the app on screen
let learnTimer = 0;
function scheduleLearn() {
  clearTimeout(learnTimer);
  learnTimer = setTimeout(async () => {
    try {
      if (!settings.store.get('context.learn') || document.hidden || rightNow.learn || !library || !state.engine) return;
      const { F } = await rightNowMods();
      const snap = await rightNow.signals.snapshot();
      if (!snap.battery || !snap.battery.charging) return;
      const charging = { on: true };
      rightNow.learn = F.analyseLibrary({
        tracks: library.tracks, store: rightNow.store,
        decode: async (t) => { const d = await loadFile(t.file, state.engine.ctx, { copy: false, durationSec: t.durationSec || 0 }); return { channels: d.channels, frames: d.frames, sampleRate: state.engine.sampleRate }; },
        shouldRun: () => charging.on && !document.hidden && !state.jumping && settings.store.get('context.learn') !== false,
      });
      const poll = setInterval(async () => { try { const s = await rightNow.signals.snapshot(); if (!s.battery || !s.battery.charging) charging.on = false; } catch { charging.on = false; } }, 30000);
      await rightNow.learn.done.catch(() => {});
      clearInterval(poll);
      rightNow.store.flush && rightNow.store.flush();
    } catch { /* */ } finally { rightNow.learn = null; }
  }, 20000);
}

// What a search result does. Each returns true when handled. Seams for the coverflow (T1/T2) and the mixtape maker (D) are marked.
function searchActionsImpl() {
  const gotoSection = async (id) => { shell.go(id, { close: true }); await shell.ensure(id); };
  const trackObj = (id) => (library.tracks || []).find((t) => t.id === id) || null;
  const locate = (id) => {   // { index into `albums`, trackIndex } of the library track, making the album visible if a filter hides it
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < shelf.length; i++) { const k = shelf[i].tracks.findIndex((t) => t.id === id); if (k >= 0) return { index: i, trackIndex: k }; }
      if (view.kind === 'all') break;
      view.kind = 'all'; tlib.setFilter && tlib.setFilter('all'); rebuildAlbums();
    }
    return null;
  };
  const albumIndex = (albumId) => { let i = shelf.findIndex((a) => a.id === albumId); if (i < 0 && view.kind !== 'all') { view.kind = 'all'; tlib.setFilter && tlib.setFilter('all'); rebuildAlbums(); i = shelf.findIndex((a) => a.id === albumId); } return i; };
  // play the library track `id` the way a tap in the library does (album queue, CD view for CDs)
  async function playLibraryTrack(id) {
    const at = locate(id);
    if (!at) return false;
    const a = albums[at.index];
    markPicked();
    await gotoSection('albums');
    await state.engine.resume();
    stage.dispatch({ type: 'zoomTo', z: 0 });
    if (a.kind === 'cd') { delete el('pageAlbums').dataset.lib; if (await loadAlbum(at.index, at.trackIndex)) { state.cdPlaying = true; return true; } return false; }
    stage.dispatch({ type: 'stop', s: 0 });
    if (!(await loadAlbum(at.index, at.trackIndex))) return false;
    stage.setDisplay({ lit: true });
    playTarget({ index: at.trackIndex, time: 0 }, { needle: false });
    return true;
  }
  return {
    playTrack: (id) => playLibraryTrack(id),
    songMenu: (id) => { const t = trackObj(id); if (!t) return false; songMenuFor(t); return true; },   // a song result's More key (R5-04)
    // SEAM (T1/T2): focus the album on the coverflow and zoom out to it. Uses tlib.focus + the stage's zoomTo (docs/TURNTABLE_LIBRARY.md).
    async openAlbum(albumId) {
      const i = albumIndex(albumId);
      if (i < 0) return false;
      await gotoSection('albums');
      tlib.focus(i, { animate: false });
      stage.dispatch({ type: 'zoomTo', z: 1 });
      adoptFocusSoon(i);   // tlib.focus() does not emit 'focus': the album goes onto the platter the way a swipe would
      return true;
    },
    // artist "Play all": the artist's songs as one queue
    async playTracks(ids) {
      // an artist's songs play album by album, in disc / track order inside each album
      return playOrdered(orderForPlayAll(ids.map(trackObj).filter(Boolean)), { section: 'albums', name: 'Search' });
    },
    // artist drill-down lives in the search overlay; Albums has no artist filter yet (SEAM: sort 'artist' + focus the first album)
    async openArtist(name) {
      const lk = (library.albums('artist') || []).findIndex((a) => String(a.artist).toLowerCase() === String(name).toLowerCase());
      if (lk < 0) return false;
      await gotoSection('albums'); tlib.focus(lk, { animate: false }); stage.dispatch({ type: 'zoomTo', z: 1 }); adoptFocusSoon(lk);
      return true;
    },
    async openMixtape(id) {
      const m = state.mixtapes && state.mixtapes.byId(id);
      if (!m) return false;
      await gotoSection('mixtapes');
      await state.mixtapes.startPlayback(m);
      return true;
    },
    async playStation(s) {
      await gotoSection('radio').catch(() => {});
      if (!radio) return false;
      let station = s;
      if (typeof s === 'string') { const [type, ...rest] = s.split('|'); const id = rest.join('|'); station = [...radio.store.favs, ...radio.store.recents].map((e) => ({ ...e.snap, type: e.type, id: e.id })).find((x) => x.type === type && x.id === id); }
      if (!station || !station.type) return false;
      radio.play(station);
      return true;
    },
    // addToMixtape(trackIds): opens the mixtape editor on a NEW unsaved draft holding these library tracks (Workstream D: MixtapeUI.startFrom).
    async addToMixtape(ids) {
      if (!state.mixtapes || !Array.isArray(ids) || !ids.length) return false;
      await gotoSection('mixtapes');
      return !!state.mixtapes.startFrom({ trackIds: ids });
    },
  };
}

// `q` is the album context when the track was picked from an album/CD; every other caller (file picker, drop, mixtape) passes none
// and gets a plain single-track record.
// Radio decodes are cancellable: every Stop / source switch / user-started track bumps the gate, and a radio load or prepare
// that began earlier refuses to install its song (see sr./engine-gate.js).
// `foreign` = a mixtape tape player loaded it: the engine is then not the vinyl player's (see state.vinylOwned).
const engineGate = createEngineGate();
let foreignPlaybackHook = null; // set once the Radio tab exists: ends an engine-backed station when the user starts their own track
// `album` = { id, meta } committed together with the track (undefined: leave the platter's album as it is; a loose file passes { id: null, meta: null }).
// Nothing of the app state is touched until the engine really holds the new audio: a failure leaves the old record, its album and its queue exactly as they were.
async function loadTrack(track, q = null, fromRadio = false, foreign = false, album = undefined) {
  if (!fromRadio) engineGate.bump();
  // A track too long to hold decoded (src/windowed): the engine plays it from windows of the file. Its envelope fills in as windows are decoded.
  const wsrc = track.windowed || null;
  let envelope, nch, feed;
  if (wsrc) {
    const first = await state.engine.loadWindowed(wsrc);     // may throw: nothing is committed yet
    envelope = wsrc.envelope; nch = first.channels.length;
    feed = makeTempoFeed(first.channels, first.channels[0].length, state.engine.sampleRate);   // the first 30 s: enough for the Booth's tempo, and the window is not kept
    track.frames = wsrc.frames;
  } else {
    const [L, R] = track.channels;
    const mono = (i) => (R ? (L[i] + R[i]) * 0.5 : L[i]);
    envelope = computeEnvelope(mono, track.frames, 1024);   // windowed RMS (mixtape level meter, You Radio); the spiral's min/max peaks are a separate pass in refreshRecord()
    nch = track.channels.length;
    feed = makeTempoFeed(track.channels, track.frames, state.engine.sampleRate);   // the Booth's tempo needs a 60 s excerpt, not the whole PCM
    await state.engine.load(track.channels, track.frames);   // may throw: nothing is committed yet
  }
  // committed: the engine holds this audio now
  if (!fromRadio) { try { foreignPlaybackHook && foreignPlaybackHook(); } catch { /* */ } }
  if (!foreign) { try { state.mixtapes && state.mixtapes.releaseEngine(); } catch { /* */ } }   // an album track / a station replaces a tape that was still playing
  if (!foreign) state.braking = false;                                                        // a released paused tape must not leave the platter braked
  state.vinylOwned = !(fromRadio || foreign);
  // A tape / an engine-backed station has its own motor: its song starts at its speed, not at whatever the platter's physics had decayed to. The tape
  // claims the engine (syncOwner stops the record) the moment it is opened, but its song is only committed after the decode, and in that gap the
  // stopped record's platter spins down; without this the song came in pitched low and slid up, for longer the slower the phone (frames cap dt),
  // which is what the journey's "the tape plays its first real song" measured. A tape that is paused (braked) keeps its brake.
  if (!state.vinylOwned && !state.braking && !state.touchingPlatter) state.platter = { ...state.platter, omega: omegaNominal(state.rpm) };
  state.stationLeftover = !!fromRadio;   // the deck holds an engine-backed station's song, not a record the user chose (see platterIsDemo / host.halt)
  state.track = track;
  track.nch = nch; track.tempoFeed = feed;
  state.frames = track.frames;
  state.T = track.frames / state.engine.sampleRate;
  state.queue = q;
  if (album !== undefined) { state.albumId = album ? album.id : null; state.albumMeta = album ? album.meta : null; }
  if (q) q.items[q.index].dur = state.T;
  setView(q?.kind === 'cd' ? 'cd' : 'vinyl');
  state.envelope = envelope;
  state.engine.setPlaying(!state.radioOn); // load() re-arms the bus; keep it muted under a live station
  state.engine.setRate(0);
  state.reachedEnd = false;
  preTok++; state.pre = null; state.aq = q && q.kind === 'vinyl' && q.items.length > 1 ? createQueue({ playable: q.items.map((it) => !!it.file && !it.bad), durations: q.items.map((it) => it.dur), opts: { maxResidentBytes: DECODE_LIMITS.preloadBytes * 2, bytesPerSec: state.engine.sampleRate * 8 } }) : null;   // current + next deck within the memory budget, else the boundary is a cold load
  if (state.aq) state.aq = queueReduce(state.aq, { type: 'start', index: q.index }).state;
  syncQueueMode();   // shuffle order / repeat onto the new queue
  refreshRecord();
  startBackfill();
  if (q && q.items[q.index]) noteFeatures(q.items[q.index].id, feed);
  if (q && q === rightNow.q) rightNowOnTrack().catch(() => {});
  if (wsrc) {              // the spiral is drawn from the envelope, which grows as windows are decoded: redraw it now and then (not on every window)
    let t = 0;
    wsrc.onEnvelope = () => { if (t) return; t = setTimeout(() => { t = 0; if (state.track === track && stage) { try { stage.setRecordFromEnvelope(state.layout, state.queue?.index ?? 0, state.envelope, profileFor); } catch { /* */ } } }, 1500); };
  }
  track.channels = null;     // the engine packed its own copy and the peaks / envelope / tempo feed are made: do not keep the decoded PCM alive (a 100 MB FLAC is ~500 MB)
  syncAlbumUI();
}

// Record layout: one band per album track (single track = the classic record), on the unit chord.
function rebuildLayout() {
  const known = state.queue ? state.queue.items.map((it) => it.dur) : [state.T];
  state.layout = buildArmLayout(estimateDurations(known));
}
// Spiral peaks + the dot display's name / pips for what the engine holds now.
const peaks = createPeaksCache();
const itemId = (i) => { const q = state.queue; return q && q.items[i] ? q.items[i].id : null; };
const profileFor = (i) => peaks.get(itemId(i));
function refreshRecord() {
  rebuildLayout();
  if (!stage) return;
  const ch = state.track && state.track.channels;
  const cur = state.queue?.index ?? 0;
  if (ch && itemId(cur) != null && !peaks.has(itemId(cur))) peaks.set(itemId(cur), profileFromChannels(ch, state.frames));
  // decoded PCM, else this track's cached profile (a gapless join: the engine owns the PCM now), else its RMS envelope (windowed)
  stage.setRecord({ layout: state.layout, current: cur, channels: ch || null, frames: state.frames, profileFor, envelope: state.envelope });
  syncDisplay();
}
// Idle back-fill of the other album tracks' peak profiles (peaks-cache.js): decode one at a time, keep only the 16 KB summary, redraw.
let backfill = null, aodOn = false;
onAodOutlineMode((on) => { aodOn = !!on; });
function startBackfill() {
  if (backfill) { backfill.cancel(); backfill = null; }
  const q = state.queue;
  if (!q || q.kind !== 'vinyl' || q.items.length < 2 || !state.engine) return;
  backfill = backfillProfiles({
    items: q.items,
    cache: peaks,
    decode: (it) => loadFile(it.file, state.engine.ctx, { copy: false, durationSec: it.dur || 0 }),
    shouldPause: () => state.queue !== q || state.radioOn || aodOn || document.hidden,
    maxSec: 420,   // one transient decode of <= 7 min (~150 MB of float PCM) at a time; longer tracks show their envelope while they play
    onProfile: () => { if (state.queue === q && stage) stage.setRecord({ layout: state.layout, current: q.index, channels: state.track && state.track.channels, frames: state.frames, profileFor, envelope: state.envelope }); },
  });
}
function trackTitle() {
  const q = state.queue;
  return (q && q.items[q.index].title) || (state.track && state.track.name) || '';
}
function syncDisplay(extra = null) {
  if (!stage) return;
  const q = state.queue;
  const rec = nowRecord();   // a mixed queue (Right now, Songs, search): the song's own number on its own album, never its place in the queue (R2-03)
  stage.setDisplay({ msg: false, name: trackTitle(), trackCount: rec.trackCount, trackIndex: rec.trackIndex, ...(extra || null) });
}
let flashT = 0;
function flash(text) {   // a short message on the dot display ("RADIO ON", "RE-LINK FILES")
  stage.setDisplay({ msg: true, name: text, lit: true, trackCount: 1 });
  clearTimeout(flashT); flashT = setTimeout(() => syncDisplay(), 2400);
}

// A message the user must see (a track that cannot be read must never silently leave the built-in test pressing on the platter). `flash`
// above only writes to the dot display, which is hidden while the coverflow is up and gone after 2.4 s. src/ui/toast.js owns the look, the
// queue (one note at a time) and the place (a zone clear of the screen's controls). `ms` is optional; o = { tone, assertive }.
function toast(text, ms, o = {}) { try { return showToast(text, { ms, ...o }); } catch { return null; } }
// A track that will not play: plain words only (no file names / byte offsets); a lost storage permission also raises the Allow card.
function failToast(title, err, it) {
  if (isAccessError(err)) toast(LOST_ACCESS, undefined, { tone: 'error' });
  else toast(`Cannot play "${shortTitle(title) || 'this track'}": ${friendlyReason({ message: failText(err, it) })}`, undefined, { tone: 'error' });
  try { if (isAccessError(err) && deviceLibrary.isAvailable()) deviceLibrary.status.set({ phase: 'denied', permission: 'denied' }); } catch { /* card is best effort */ }
}

// The next track of a playing album cannot be decoded: it is skipped (playback goes on to the next playable one, or the record ends), and the user is told which one.
function skipToast(title, err, it) {
  if (isAccessError(err)) { toast(LOST_ACCESS, undefined, { tone: 'error' }); return; }
  toast(`Skipped "${shortTitle(title) || 'a track'}": ${friendlyReason({ message: failText(err, it) })}`, undefined, { tone: 'warn' });
}

// The platter still holds the built-in synthesized test pressing although the library has real albums. The demo is only for an empty
// library (or when the user picks it); with real albums on the shelf it must be replaced by the focused album before anything plays.
// One playback-intent token: every user-initiated play action (a library pick, Play all, a track jump, a loose file, a tape song, a station) bumps it, and every
// async path re-checks it after each await BEFORE it commits a decoded track. A stale decode then simply drops its result instead of overwriting a newer choice.
let intent = 0;
let preTok = 0;                          // bumped whenever the engine's deck changes: a decode-ahead that began earlier must not park its track
const newIntent = () => { state.jumping = false; return ++intent; };
const unfiltered = () => (library ? library.albums('artist') : []);   // the whole library (the shelf is only the filtered view of it)
const libHasAlbums = () => unfiltered().length > 0;
let libLoaded = false;                   // the persisted library finished restoring (before that an empty shelf does not mean an empty library)
let libReady = Promise.resolve();
const whenLibraryReady = () => Promise.race([libReady, new Promise((r) => setTimeout(r, 1500))]);
// a station / a tape owns the engine right now (not merely left a loose track in it)
const foreignPlaying = () => !!(engineOwner() || state.radioOn);
const platterIsDemo = () => (state.albumId === TEST_PRESSING_ID || !!state.stationLeftover) && libHasAlbums();   // a stopped station's last song parked on the platter is not a user record either
let adoptTimer = 0;
function scheduleAdopt() {   // after the library settles (a device scan rebuilds the shelf every 400 ms): put the focused album on the platter, silently
  clearTimeout(adoptTimer);
  adoptTimer = setTimeout(async () => {
    if (!platterIsDemo() || !stage || stage.player.playing || stage.player.starting || state.jumping) return;
    if (engineOwner() || state.radioOn || !state.vinylOwned) return;     // a station / tape owns the engine: do not stomp it
    const i = tlib.getFocus();
    const a = albums[i];
    if (!a || a.builtin) return;
    const my = intent;                                                    // not a user action: any later intent wins over this silent load
    if (await resumeFirst(my)) return;                                    // the record from the last run goes back first, paused at its position
    if (await loadAlbum(i, 0, my) && a.kind === 'cd') {
      state.cdPlaying = false;
      if (stage.zoom > 0.5) el('pageAlbums').dataset.lib = '1';   // adopted while the library is open: the library must stay visible (.tt-wrap is hidden for a CD without data-lib)
    }   // a CD adopts too, paused (the demo must not stay on the platter behind it)
  }, 700);
}
// Play with the demo on the platter and real albums on the shelf: load the focused album's first track (loud on failure) and report whether it is there.
async function adoptFocusedAlbum(my = intent) {
  if (await resumeFirst(my)) return true;
  let i = tlib.getFocus();
  if (!albums[i] || albums[i].builtin) i = albums.findIndex((a) => !a.builtin);
  if (i < 0) { flash('PICK AN ALBUM'); return false; }   // a filter hides every album: never fall back to the demo
  return loadAlbum(i, 0, my);
}

// ── resume the last record (src/resume.js) ─────────────────────────────────────────────────────────────────────────────────────
// What was on the platter (album id, stable track id, position, view) is written while it plays, on pause and when the app is hidden. On the next launch it goes
// back on the platter PAUSED (never started) with a small Resume chip; if the album, the track or its file is gone nothing happens and the normal first-run
// adoption of the focused album carries on. While the stored record is still waiting, nothing silent (the focused album's track 1) may overwrite it.
const resumeStore = lsOk();
let resumePending = loadResume(resumeStore);   // the previous run's record until it is applied, or the user plays something else
let resumeIntent0 = intent;                     // `intent` at launch: while it is unchanged nothing silent may overwrite the waiting record
let resumeStart = null;                         // { index, time } of a record just restored (a Play pressed before the adopt finished starts here)
let resumeChip = null;
const takeResumeStart = () => { const r = resumeStart; resumeStart = null; return r; };
function resumeSnapshot() {
  const q = state.queue;
  if (!q || !state.albumId || state.albumId === TEST_PRESSING_ID || !state.vinylOwned || state.radioOn || engineOwner() || state.jumping) return null;
  if (resumePending && intent === resumeIntent0) return null;     // a silent adopt must not overwrite the record that is waiting to be restored
  const it = q.items[q.index];
  if (!it || !it.id) return null;
  const playing = state.view === 'cd' ? state.cdPlaying : stage.player.playing;
  const t = state.engine.position / state.engine.sampleRate;
  if (!playing && t < 1 && q.index === 0) return null;            // an untouched first track is the normal state, not something to resume
  return { albumId: state.albumId, trackId: it.id, index: q.index, t, view: state.view };
}
const resumeSaver = createSaver({ snapshot: resumeSnapshot, write: (r) => saveResume(resumeStore, r) });
// R6-07: the last thing that played, whatever it was (src/resume-session.js): a queue that is not one album as it is (Play all, Right now, a
// search pick, an album changed in Up next), a tape, a station. 'album' points back at the album record above.
let sessionPending = loadSession(resumeStore);
let tapeResuming = false;   // a tape going back into the deck paused: its start must not release the brake (setPaused below)
let radioResume = null;     // a station to tune in (off air) when the Radio set is first built
let resumeTap = null;       // what the Resume chip does (the album's Play unless a restore says otherwise)
function sameAsAlbum(q) {
  const item = shelf.find((a) => a.id === q.albumId);
  if (!item) return true;
  return item.tracks.length === q.items.length && item.tracks.every((t, i) => t.id === q.items[i].id);
}
function sessionSnapshot() {
  if (state.jumping || !stage) return null;
  if ((sessionPending || resumePending) && intent === resumeIntent0) return null;   // the last run's record is still waiting to be restored
  const own = engineOwner(), pos = state.engine.position / state.engine.sampleRate;
  if (own === 'radio') { const st = stationSnap(radio && radio.station); return st ? { kind: 'radio', station: st } : null; }
  if (own === 'mixtape') {
    const p = state.mixtapes && state.mixtapes.play;
    return p && p.mix && p.mix.id && p.idx >= 0 && !p.loading ? { kind: 'tape', tapeId: p.mix.id, index: p.idx, t: pos } : null;
  }
  const q = state.queue;
  if (!q || !state.vinylOwned || state.radioOn || state.stationLeftover || state.albumId === TEST_PRESSING_ID || (state.albumMeta && state.albumMeta.builtin)) return null;
  if (q.kind === 'cd' || (q.albumId != null && sameAsAlbum(q))) return { kind: 'album' };
  const it = q.items[q.index];
  if (!it || !it.id) return null;
  return { kind: 'queue', ids: q.items.map((x) => x.id), index: q.index, t: pos, name: q.name || '', rightNow: isRightNowQueue(), albumId: q.albumId != null ? String(q.albumId) : '' };
}
const sessionSaver = createSessionSaver({ snapshot: sessionSnapshot, write: (r) => saveSession(resumeStore, r) });
let resumeWasPlaying = false, sessionWasPlaying = false;
function resumeTick() {   // from the frame loop (also while hidden): throttled write, and a forced one the moment playback stops
  const playing = state.view === 'cd' ? !!state.cdPlaying : !!(stage && stage.player.playing);
  if (resumeWasPlaying && !playing) resumeSaver.flush(); else if (playing) resumeSaver.tick();
  resumeWasPlaying = playing;
  const tp = state.mixtapes && state.mixtapes.play;
  const any = playing || !!(tp && !tp.ended && !tp.paused && !tp.loading) || !!(radio && radio.station);
  if (sessionWasPlaying && !any) sessionSaver.flush(); else if (any) sessionSaver.tick();
  sessionWasPlaying = any;
  if (resumeChip && resumeChip.shown && (any || intent !== resumeChipIntent)) resumeChip.hide();
}
let resumeChipIntent = 0;
function showResumeChip(title, t, onTap) {
  if (!resumeChip) resumeChip = mountResumeChip(el('pageAlbums'), { onTap: () => { resumeChip.hide(); (resumeTap || (() => miniActions.toggle('album')))(); } });
  resumeTap = onTap || null;
  resumeChipIntent = intent;
  resumeChip.show({ title, time: t >= 2 ? formatTime(t) : '' });
}
const waitUntil = (fn, ms) => new Promise((res) => { const t0 = performance.now(); const go = () => { let ok = false; try { ok = fn(); } catch { ok = false; } if (ok) res(true); else if (performance.now() - t0 > ms) res(false); else setTimeout(go, 50); }; go(); });
const usableTrack = (t) => !!t && !!t.file && !t.unavailable && !unsupportedReason(t);
// R6-07: the last run's queue / tape / station goes back, paused. true = it did (nothing else is adopted); false = carry on as before.
async function restoreSession(rec, my) {
  if (rec.kind === 'queue') {
    const tg = resolveQueue(rec, (library && library.tracks) || [], usableTrack);
    if (!tg) return false;
    sessionPending = null; resumePending = null;
    const ai = rec.albumId ? albums.findIndex((a) => a.id === rec.albumId && !a.builtin && a.kind !== 'cd') : -1;   // an album changed in Up next: its label stays
    const q = queueFor({ kind: 'vinyl', id: ai >= 0 ? albums[ai].id : null, tracks: tg.tracks }, tg.index);
    if (ai < 0) q.name = rec.name || 'Your queue';
    const cur = tg.tracks[tg.index];
    stage.dispatch({ type: 'stop', s: 0 });
    const change = stage.changeRecord();
    try {
      await state.engine.resume();
      if (my !== intent) return false;
      const track = await loadFile(cur.file, state.engine.ctx, { allowWindowed: true, copy: false, durationSec: cur.durationSec });
      if (my !== intent) return false;
      await loadTrack(track, q, false, false, ai >= 0 ? { id: albums[ai].id, meta: albums[ai] } : { id: null, meta: null });
    } catch (err) { console.warn('resume: the queue did not come back', err); return false; }
    finally { stage.recordReady(change); }
    if (my !== intent) return false;
    if (tg.t > 0) state.engine.seek(tg.t * state.engine.sampleRate);
    stage.dispatch({ type: 'play', s: sFor(state.layout, tg.index, tg.t) }); stage.dispatch({ type: 'stop' });   // the arm rests at the saved spot, silent
    if (rec.rightNow) { rightNow.q = state.queue; syncRightNowMark(); }
    resumeStart = { index: tg.index, time: tg.t };
    syncDisplay({ lit: true }); syncAlbumUI();   // R9-07: a resumed record shows its track number, as any record put on and paused does
    showResumeChip(cur.title, tg.t, null);
    return true;
  }
  if (rec.kind === 'tape') {
    const tg = state.mixtapes ? resolveTape(rec, state.mixtapes.list || []) : null;
    if (!tg) return false;
    const files = resolveTapeTracks(tg.tape, (library && library.tracks) || []);
    if (!usableTrack(files[tg.index])) return false;                    // the song's file is not here (re-link first): the normal first run
    sessionPending = null; resumePending = null;
    tapeResuming = true;
    state.braking = true; state.platter = { ...state.platter, omega: 0 };   // in the deck braked: its song never sounds while it is put back
    let p = null;
    try {
      await state.mixtapes.startPlayback(tg.tape, tg.index);
      await waitUntil(() => { const x = state.mixtapes.play; return !x || x.mix.id !== tg.tape.id || x.ended || (x.idx >= 0 && !x.loading); }, 12000);
      p = state.mixtapes.play;
      if (!p || p.mix.id !== tg.tape.id || p.ended || p.loading) return false;
      if (p.idx === tg.index && tg.t > 0) state.engine.seek(tg.t * state.engine.sampleRate);
      if (!p.paused) await state.mixtapes.togglePlayback();             // the tape's own Pause: the deck, the mini bar and Play all agree
    } finally { tapeResuming = false; }
    if (!p.paused) { state.braking = false; return true; }
    state.braking = true;
    miniHold = 'mixtape'; refreshNowPlaying();
    showResumeChip(p.mix.name || 'your tape', tg.t, () => miniActions.toggle('mixtape'));
    return true;
  }
  if (rec.kind === 'radio') {   // tuned in, off air: the Resume chip (and the set, when it is built) start it again
    sessionPending = null; resumePending = null;
    radioResume = rec.station;
    if (radio && radio.tuner) radio.tuner.tuneTo(`${rec.station.type}|${rec.station.id}`, { animate: false });
    showResumeChip(rec.station.name || 'the radio', 0, async () => {
      const st = radioResume || rec.station; radioResume = null;
      shell.go('radio', { close: true }); await shell.ensure('radio');
      if (radio) { if (radio.tuner) radio.tuner.tuneTo(`${st.type}|${st.id}`, { animate: false }); radio.play(st); }
    });
    return false;                                                        // the platter still adopts the centred album, silently
  }
  return false;
}
async function resumeFirst(my = intent) {
  if ((!resumePending && !sessionPending) || my !== intent || !platterIsDemo() || foreignPlaying() || state.jumping || !stage) return false;
  if (sessionPending) {
    const pick = pickRecord(sessionPending, resumePending);
    if (pick && pick.kind !== 'album') {
      const done = await restoreSession(pick, my);
      if (done) return true;
      sessionPending = null;
      if (!resumePending || my !== intent || !platterIsDemo() || foreignPlaying()) return false;
    } else sessionPending = null;
  }
  if (!resumePending) return false;
  const tg = resolveResume(resumePending, shelf, (t) => !!t.file && !t.unavailable && !unsupportedReason(t));
  if (!tg) return false;                                              // gone (or its file is): quietly the normal first-run state
  const rec = resumePending; resumePending = null;
  const a = albums[tg.shelfIndex];
  stage.dispatch({ type: 'stop', s: 0 });
  if (!(await loadAlbum(tg.shelfIndex, tg.trackIndex, my)) || my !== intent) return false;   // (a failure is loud inside loadAlbum, as for any pick)
  const sr = state.engine.sampleRate;
  if (tg.t > 0) state.engine.seek(tg.t * sr);
  if (state.view === 'cd') { state.cdPlaying = false; if (stage.zoom > 0.5) el('pageAlbums').dataset.lib = '1'; }
  else { stage.dispatch({ type: 'play', s: sFor(state.layout, tg.trackIndex, tg.t) }); stage.dispatch({ type: 'stop' }); }   // 'play' then 'stop': the arm rests (frozen) at the saved spot, silent
  tlib.focus(tg.shelfIndex, { animate: false });
  resumeStart = { index: tg.trackIndex, time: tg.t };
  syncDisplay({ lit: true });   // R9-07: the dot display says which track waits, as for any record put on and paused
  void rec; void a;
  if (isMeaningful(tg)) {
    const it = state.queue.items[state.queue.index];
    showResumeChip(it && it.title, tg.t, null);
  }
  return true;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { resumeSaver.flush(); sessionSaver.flush(); } else scheduleLearn(); });
window.addEventListener('pagehide', () => { resumeSaver.flush(); sessionSaver.flush(); });

// arm position s (0..1 along the album chord) for the audio time t
function currentS(t) {
  if (state.jumping) return state.jumpS;
  const q = state.queue;
  return q && state.layout ? sFor(state.layout, q.index, Math.min(t, state.T)) : clamp(state.T > 0 ? t / state.T : 0, 0, 1);
}

// ── the frame loop ─────────────────────────────────────────────────────────
// Physics + the engine's rate run every frame as before (mixtapes, radio and the Booth ride the same loop); DRAWING is demand-driven
// inside stage.update (it redraws only while something moves or changed).
let bg = null;             // src/background.js: { sync, poke, driver }
function loop(now, hidden = false) {   // hidden: the page is not visible, so no drawing (rate, position, end of track and the queue ticks still run)
  // Floor dt as well as cap it: on a 120 Hz panel (or when two rAF timestamps
  // land sub-millisecond apart) an un-floored dt makes angleDelta/dt explode —
  // and at dt≈0 it's Infinity/NaN, which would become the kinematic ω and
  // poison the audio rate. 1 ms floor keeps the scrub velocity finite.
  const dt = state.lastFrameTime ? clamp((now - state.lastFrameTime) / 1000, 0.001, 0.05) : 0.016;
  state.lastFrameTime = now;
  const pl = stage.player;

  // 1. Resolve finger angular velocity (scrub) from the current pointer angle (stage coordinates: a rotation of the screen, so
  //    the rotation SENSE is the same in portrait and landscape).
  if (state.touchingPlatter && dt > 0) {
    const ang = stage.scratchAngle();
    if (ang != null) {
      // Clamp to a sane hand-scrub range so a single jumpy frame can't fling the
      // platter (or feed a NaN into the rate). ±40 rad/s ≈ 380 rpm — well past any
      // real backspin, so legitimate scrubs are untouched.
      state.fingerOmega = clamp(angleDelta(state.prevFingerAngle, ang) / dt, -40, 40);
      state.prevFingerAngle = ang;
    }
  }

  // 2. Step the platter physics (pure model). The motor runs while the vinyl record is playing (Stop = motor off), or always for
  //    a mixtape / radio track as before. The motor target follows the speed.
  syncOwner();
  const vinylIdle = state.vinylOwned && state.view === 'vinyl' && !pl.playing;   // stopped, arm lowering, or arm held: frozen + silent
  const omegaTarget = vinylIdle ? 0 : omegaNominal(state.rpm);
  state.platter = stepPlatter(
    state.platter,
    { touching: state.touchingPlatter, fingerOmega: state.fingerOmega, braking: state.braking, omegaTarget },
    dt,
    state.params,
  );

  // 3. Platter ω → playback rate (normalized to the FIXED reference RPM).
  // CD view: steady 1x (or 0 when paused / re-reading) -- no platter, no pitch bend.
  const rate = state.view === 'cd'
    ? (state.cdPlaying && !state.jumping && !state.cdMute ? 1 : 0)
    : (vinylIdle || state.seeking || state.jumping ? 0 : rateFromOmega(state.platter.omega, REFERENCE_RPM));
  state.engine.setRate(rate);

  // 4. Read audio time back from the worklet to position the arm. The album queue may join the decoded-ahead next track first.
  albumQueueTick(state.engine.position / state.engine.sampleRate, rate);
  const t = state.engine.position / state.engine.sampleRate;

  // wear: bump play count once when the needle first reaches the runout
  if (!state.reachedEnd && t >= state.T - 0.05 && !state.seeking && !state.jumping) {
    state.reachedEnd = true;
    state.playCount += 1;
    localStorage.setItem('runout.playCount', String(state.playCount));
    // A CD runs on to the next track by itself; so does a record side with more tracks on it (the needle crosses the gap).
    if (state.view === 'cd' && state.queue && nextGood(state.queue, state.queue.index, 1, true) >= 0) {
      goTo({ index: nextGood(state.queue, state.queue.index, 1, true), time: 0 }, false, { natural: true });
    } else if (state.view === 'cd' && siblingDiscOf(1) >= 0) changeDisc(1);   // R9-05: the last song of CD 1 of a set: CD 2 goes in and plays on
    else if (state.view === 'cd') state.cdPlaying = false;   // the disc ran out: paused at the end, so the mini bar / media session stop claiming it plays and Play can restart it
    else if (state.view === 'vinyl' && state.vinylOwned && pl.playing) onVinylTrackEnd();
  }
  if (t < state.T - 0.2) state.reachedEnd = false;

  // 5. Draw (vinyl) / CD view
  if (state.view === 'cd' && !hidden) {
    state.cd.draw({ t, T: state.T, playing: state.cdPlaying, dt, loading: state.jumping });
  }
  const e = state.envelope;
  stage.update(dt, {
    posS: currentS(t),
    dust: clamp(state.playCount / 20, 0, 1),
    level: e && e.length ? e[Math.max(0, Math.min(e.length - 1, Math.floor((t / Math.max(1e-3, state.T)) * e.length)))] : 0,
  });

  state.mixtapes?.tick(t, state.T, rate, dt);
  resumeTick();
  if (!hidden) updateHud(rate, t);
}

// The next / previous track of the album that can actually play (has its file, did not fail to decode), or -1.
// Follows the shuffle order and Repeat (src/playorder.js); `natural` = the track ran out by itself (Repeat one replays it, a pressed Next still advances).
function nextGood(q, from, dir, natural = false) {
  return stepSlot({ n: q.items.length, order: q.order, from, dir, repeat: playMode().repeat, natural, playable: (j) => { const it = q.items[j]; return !!(it && it.file && !it.bad); } });
}
// R9-05: a CD set plays on through its discs. The disc after (dir 1) or before (dir -1) the CD that plays, as an index in `albums`
// (parallel to `shelf`), or -1: not a CD of a set, its last / first disc, or Repeat is on (Repeat keeps to the disc, as it always has).
function siblingDiscOf(dir) {
  const q = state.queue;
  if (!q || q.kind !== 'cd' || state.view !== 'cd' || q.albumId == null || playMode().repeat !== 'off') return -1;
  const i = indexOfAlbum(q.albumId);
  return i < 0 ? -1 : siblingDisc(albums, i, dir);
}
/** The next (dir 1, from its first song) or previous (dir -1, from its last song) disc of the set goes into the CD player and plays. */
async function changeDisc(dir) {
  const k = siblingDiscOf(dir);
  if (k < 0) return false;
  const n = shelf[k] ? shelf[k].tracks.length : 0;
  const my = ++intent; state.jumping = false;
  if (await loadAlbum(k, dir > 0 ? 0 : Math.max(0, n - 1), my) && my === intent) {
    state.cdPlaying = true;
    try { tlib.focus(k, { animate: false }); } catch { /* the carousel follows the disc in the player */ }
    refreshNowPlaying();
    return true;
  }
  if (my === intent && dir > 0 && state.reachedEnd) state.cdPlaying = false;   // the next disc would not load: the set stops at the end of this one
  return false;
}
// The record ran out: the next playable track of the side (the needle crosses the gap and goes on), or the end of the album (frozen at the runout).
function onVinylTrackEnd() {
  const q = state.queue;
  const nx = q ? nextGood(q, q.index, 1, true) : -1;
  if (nx >= 0) playTarget({ index: nx, time: 0 }, { needle: false, natural: true });
  else stage.dispatch({ type: 'finished' });
}

// ── sleep timer (src/sleep.js): what is playing, how long the track has left, the fade, and the owner-aware stop ─────────────────────────────────
installMediaRegistry();   // streamed radio's detached <audio> elements must be findable for the fade
let sleepFader = null;
function sleepIsPlaying() {
  if (radio && radio.station) return true;
  const p = state.mixtapes && state.mixtapes.play;
  if (p && !p.ended) return !p.paused;
  if (!state.vinylOwned || state.radioOn) return false;
  return state.view === 'cd' ? !!state.cdPlaying : !!(stage.player.playing || stage.player.starting) || state.jumping;
}
function sleepTrackRemaining() {   // seconds to the end of the track that is playing (album or tape: both ride the one engine); radio has none
  if (radio && radio.station) return null;
  if (!sleepIsPlaying() || !(state.T > 0)) return null;
  return Math.max(0, state.T - state.engine.position / state.engine.sampleRate);
}
async function sleepStop() {   // the same owner-aware stop as the Stop key: a station ends, a tape pauses, an album pauses (all stay resumable from the mini bar)
  try {
    const own = engineOwner();
    if (own === 'radio') { radio.stop(); }
    else if (own === 'mixtape') { if (!state.mixtapes.play.paused) await miniActions.toggle('mixtape'); }
    else if (radio && radio.station) radio.stop();
    else if (sleepIsPlaying()) await miniActions.toggle('album');
  } catch (err) { console.warn('sleep stop failed', err); }
  refreshNowPlaying(); syncOwner();
  setTimeout(() => { try { sleepFader && sleepFader.set(1); } catch { /* */ } }, 400);   // volume back for the next time (the stop above is already silent)
  toast('Sleep timer: stopped playback');
}
const sleep = createSleep({
  getTrackRemaining: sleepTrackRemaining,
  isPlaying: sleepIsPlaying,
  applyGain: (g) => { if (g >= 1 && !sleepFader) return; sleepFader = sleepFader || createSleepFader(state.engine); sleepFader.set(g); },
  onExpire: () => { sleepStop(); },
});
window.__sleep = sleep;   // test hook (scripts/verify-basics.py)

// ── shuffle / repeat for albums and the Play-all queue (src/playorder.js; Settings > Playback and the stage sheet) ──────────────────────────────
// The track SLOTS stay put (titles, files, ids, the record's bands); only the order they are visited in changes, so a track id always maps to its own audio.
const playMode = () => ({ shuffle: !!settings.store.get('playback.shuffle'), repeat: settings.store.get('playback.repeat') || 'off' });
function prevInOrder(q) {   // "Previous" in shuffle: far into the track restarts it, else the track before it in the shuffle order
  const t = state.engine.position / state.engine.sampleRate;
  if (t > TONEARM_KNOBS.prevRestartSec) return { index: q.index, time: 0 };
  const j = nextGood(q, q.index, -1);
  return { index: j >= 0 ? j : q.index, time: 0 };
}
function syncQueueMode() {
  const q = state.queue; if (!q) return;
  const { shuffle, repeat } = playMode(), n = q.items.length;
  if (!shuffle) { q.order = null; q.shuf = false; }
  else if (!q.shuf || !validOrder(q.order, n)) { q.order = makeOrder(n, q.index, true); q.shuf = true; }   // the track on the platter leads, the rest are shuffled
  if (state.aq) state.aq = { ...state.aq, order: q.order, repeat };
}
// a toggle while playing: what was decoded ahead followed the OLD order, so drop it; the next tick decodes the right successor
function onPlayModeChange() {
  syncQueueMode();
  const aq = state.aq;
  if (aq && (aq.phase === 'preloading' || aq.phase === 'ready' || aq.phase === 'skipped')) {
    preTok++; state.pre = null; try { state.engine.dropNext(); } catch { /* */ }
    state.aq = { ...aq, order: state.queue.order, repeat: playMode().repeat, next: -1, nextBytes: 0, phase: 'idle', cold: false };
  }
  syncAlbumUI(); refreshNowPlaying();
}

// ── album gapless (queue.js model, AudioEngine.prepareNext / joinNext) ──────────────────────────────────────────────────────
// While a vinyl album track plays, the next playable one is decoded ahead into the engine's parked second deck; at the end the engine joins it (equal-power,
// ~50 ms) at the current platter rate, so scratch / brake / speed keep acting on whatever deck is active. Over the memory budget (or a failed decode ahead) the
// boundary is the old cold load. The spiral of a joined track is drawn from the RMS envelope (the engine owns the PCM; see refreshRecord).
function albumQueueTick(t, rate) {
  const q = state.queue;
  if (!state.aq || !q || q.kind !== 'vinyl' || !state.vinylOwned || state.jumping || state.view !== 'vinyl' || !stage.player.playing || state.radioOn) return;
  const r = queueReduce(state.aq, { type: 'tick', t, T: state.T, rate });
  state.aq = r.state;
  for (const a of r.actions) {
    if (a.type === 'preload') preloadAlbumNext(a.index);
    else if (a.type === 'join') joinAlbumNext(a.index, a.fadeSec);
  }
}
async function preloadAlbumNext(index) {
  const q = state.queue, it = q && q.items[index], aq = state.aq;
  if (!it || !it.file) return;
  const tok = ++preTok;
  const stale = () => tok !== preTok || state.queue !== q || state.aq == null;
  try {
    const track = await loadFile(it.file, state.engine.ctx, { copy: false, durationSec: it.dur });
    if (stale()) return;
    const [L, R] = track.channels;
    const envelope = computeEnvelope((i) => (R ? (L[i] + R[i]) * 0.5 : L[i]), track.frames, 1024);
    const tempoFeed = makeTempoFeed(track.channels, track.frames, state.engine.sampleRate);
    const nch = track.channels.length, bytes = track.frames * nch * 4;
    if (it.id != null && !peaks.has(it.id)) peaks.set(it.id, profileFromChannels(track.channels, track.frames));   // the joined track's band keeps its real peaks
    await state.engine.prepareNext(track.channels, track.frames);
    track.channels = null;
    if (stale()) { state.engine.dropNext(); return; }
    state.pre = { index, frames: track.frames, envelope, name: track.name, tempoFeed, nch };
    state.aq = queueReduce(state.aq, { type: 'preloaded', index, bytes }).state;
  } catch (err) {
    if (stale()) return;
    if (err && err.tooLong) state.aq = { ...state.aq, phase: 'skipped', next: index };       // too big to hold two: the boundary is a cold load (which says so)
    else { it.bad = true; state.aq = queueReduce(state.aq, { type: 'preloadFailed', index }).state; skipToast(it.title, err, it); }   // undecodable: skipped from now on, and said so (tapping it directly says so too)
  }
}
function joinAlbumNext(index, fadeSec) {
  const q = state.queue, pre = state.pre;
  if (!q || !pre || pre.index !== index || !state.engine.hasNext || state.engine.nextFrames !== pre.frames || !state.engine.joinNext({ fadeSec })) {
    state.pre = null; state.engine.dropNext();
    if (state.aq) state.aq = { ...state.aq, phase: 'skipped', next: index, cold: false };   // the loop's natural-end handling cold-loads it
    return;
  }
  preTok++; state.pre = null;
  q.index = index;
  state.track = { frames: pre.frames, name: pre.name, channels: null, nch: pre.nch, tempoFeed: pre.tempoFeed };
  state.frames = pre.frames;
  state.T = pre.frames / state.engine.sampleRate;
  state.envelope = pre.envelope;
  q.items[index].dur = state.T;
  state.reachedEnd = false;
  state.aq = queueReduce(state.aq, { type: 'joined' }).state;
  state.aq = queueReduce(state.aq, { type: 'start', index }).state;
  refreshRecord();
  stage.dispatch({ type: 'play', s: sFor(state.layout, index, 0) });
  syncAlbumUI();
  noteFeatures(q.items[index] && q.items[index].id, pre.tempoFeed);
  if (q === rightNow.q) rightNowOnTrack().catch(() => {});
  lsSet(LS.last, { id: q.albumId, index });
}

// ── the turntable stage: gestures in, hooks out ──────────────────────────────────────────────────────────────────────────
function installTurntable() {
  const host = el('ttStage');
  stage = createStage(host, {
    zoomPast: () => { if (!foreignShelfBlocked()) ensureAlbumShelf().open(); },   // pinched out past the carousel: the grid
    toggle: onToggle,
    speed: (id) => setSpeed(id),
    nudge: (dir) => { state.trim = clamp(+(state.trim * (dir < 0 ? 1 - TRIM.step : 1 + TRIM.step)).toFixed(4), TRIM.min, TRIM.max); applyRpm(); },
    // platter: dragging the disc scratches with the platter physics (finger angular velocity -> ω -> rate), the palm brake is a hold on the label
    scratchBegin: (angle) => { state.engine.resume(); state.touchingPlatter = true; state.prevFingerAngle = angle; state.fingerOmega = 0; },
    scratchEnd: () => { state.touchingPlatter = false; state.fingerOmega = 0; },   // release: the motor reclaims, ω winds back up to speed
    brake: (on) => { state.braking = on; },
    // the tonearm dimple: a silent seek along the carriage
    canGrab: () => state.view === 'vinyl' && !state.jumping && state.vinylOwned,
    armGrab: (s) => { state.engine.resume(); state.seeking = true; state.engine.setPlaying(false); state.fx?.lift(); state.trail = []; updateGhost(s); },
    armMove: (s) => updateGhost(s),
    armRelease: onArmRelease,
    armNudge: (dir) => nudgePlayhead(dir),
    // the visible transport (UX review): Previous / Next keys and a seek bar on the stage, beside the tonearm gesture
    prev: async () => { await state.engine.resume(); stepTrack(-1); },
    next: async () => { await state.engine.resume(); stepTrack(1); },
    seekFrac: (f) => seekBar(f),
    effect: onStageEffect,
    beginAudio: onBeginAudio,
    analyser: () => getAnalyser(),
    libraryOpen: (open) => onLibraryOpen(open),
    pinchEnd: (settle, z0) => { if (!settle && z0 > 0.5) centreOnLeave(); },   // the fingers spread back from the carousel to the player (R5-01)
    liveChange: () => syncEmpty(),
    emptyAction: () => { userScan = true; scanLibrary(); },
  });
  onAodOutlineMode((on) => stage.setOutline(on));   // always-on display: hairline circles only, static (docs/DEVICE_MODE.md)
  stage.setLibrary(tlib = mountTurntableLibrary(stage.libHost, { ...libraryDeps(), scanLabel: deviceLibrary.isAvailable() ? { long: 'Scan phone', short: 'Scan', hint: 'Scan your phone to play your own music' } : undefined }));
  syncStageInert(stage.zoom > 0.5);   // the library starts out of the Tab order and the screen-reader tree (R2-05)
  { const sc = stage.libHost.querySelector('.tl-scroll'); if (sc) emptyRecords = mountEmptyRecords(sc, sc.querySelector('.tl-meta'), {   // the empty Records library (R2-14)
    onScan: () => scanLibrary(),
    onDemo: async () => { const d = albums.find((a) => a.builtin); if (!d || !takeRecordOut) return; await takeRecordOut(d.id); if (stage && !(stage.player.playing || stage.player.starting)) await onToggle(); },
  }); }
  wireLibrary();
  ensureAlbumShelf();   // mounted now, not at the first pinch: its view switch stands over the carousel too (one rung bar on every rung, R2-09)
  stage.setSpeedUI(state.speedBase);
  try { stage.setDiscSize(settings.store.get('turntable.discSize')); } catch { /* default 12-inch */ }
  // rt test hooks (the prototype's window.__rt, plus the app handle for scripts/verify-turntable.py)
  window.__rt = Object.assign(stage.rt, {
    app: () => ({ shell: () => shell, settingsStore: settings.store, state, stage, tlib, albums, shelf, limits: DECODE_LIMITS, aiHost: () => makeAiHost(library), actions: () => searchActionsImpl(), library, intent: () => intent, radio: () => radio, songs: () => songsUI,
      record: () => { const r = nowRecord(); return { label: r.label ? { id: r.label.id, title: r.label.title, builtin: !!r.label.builtin } : null, trackIndex: r.trackIndex, trackCount: r.trackCount, mixed: r.mixed, rightNow: isRightNowQueue(), painted: stage.hasLabelArt }; } }),   // R2-03: what the record wears and what its display numbers
    goTo: (t, n) => goTo(t, n),
  });
}

function onStageEffect(e) {
  if (e === 'silence') { if (state.vinylOwned && state.view === 'vinyl') state.engine.setPlaying(false); }
}
// the arm is down: open the bus (spin-up is the platter physics: ω climbs while the rate was held at 0)
function onBeginAudio() {
  if (!(state.vinylOwned && state.view === 'vinyl')) return;
  state.engine.setPlaying(!state.radioOn);
  state.fx?.drop();
}

let _ana = null;
function getAnalyser() {
  if (_ana) return _ana;
  try {
    const a = state.engine.ctx.createAnalyser();
    a.fftSize = 64; a.smoothingTimeConstant = 0.7;
    state.engine.musicBus.connect(a);    // a tap on the output (the real mix), nothing is connected after it
    _ana = a;
  } catch { _ana = null; }
  return _ana;
}

// ── Play / Stop ───────────────────────────────────────────────────────────────────────────────────────────────────────────
async function onToggle() {
  const own = engineOwner();
  if (own) {   // a tape / station owns the engine: the key acts on IT (never a stale platter state)
    if (own === 'radio') { try { radio.stop(); } catch { /* */ } } else await miniActions.toggle('mixtape');   // same hold as the mini bar: it stays so the paused tape can resume
    refreshNowPlaying(); syncOwner();
    return;
  }
  await state.engine.resume();
  if (state.albumId !== TEST_PRESSING_ID) markPicked();
  const pl = stage.player;
  if (pl.playing || pl.starting) {
    stage.dispatch({ type: 'toggle', s: currentS(state.engine.position / state.engine.sampleRate) });   // Stop: freeze + the arm slides back and folds away
    return;
  }
  const owner = engineOwner();
  if (owner) { flash(owner === 'radio' ? 'RADIO ON' : 'TAPE ON'); return; }   // the engine is a station's / a tape's right now
  const my = newIntent();
  if (!libLoaded) { await whenLibraryReady(); if (my !== intent) return; }    // the persisted library may still be restoring: an empty shelf is not an empty library
  if (platterIsDemo()) {   // real albums in the library but the demo on the platter: never play the demo, load the focused album (loud on failure)
    const a0 = albums[tlib.getFocus()];
    stage.setDisplay({ lit: true });
    if (!(await adoptFocusedAlbum(my)) || my !== intent) return;
    if ((a0 && a0.kind === 'cd') || state.view === 'cd') { state.cdPlaying = true; return; }
    playTarget(takeResumeStart() || { index: 0, time: 0 }, { needle: false });
    return;
  }
  stage.setDisplay({ lit: true });
  if (!state.vinylOwned) {   // a loose track left by a mixtape / radio: take it over, resume where it is
    state.vinylOwned = true;
    stage.dispatch({ type: 'play', s: currentS(state.engine.position / state.engine.sampleRate) });
    return;
  }
  if (pl.frozenS > FINISHED) { playTarget({ index: 0, time: 0 }, { needle: false }); return; }   // a finished record restarts from 0
  stage.dispatch({ type: 'toggle' });                     // resumes where it stopped (frozenS)
}

// Put the needle down at `target` ({index, time}), lower the arm and play. Used by the library, next / previous, a finished record.
async function playTarget(target, { needle = false, natural = false } = {}) {
  if (!state.jumping) state.jumpWasPlaying = state.view === 'cd' ? !!state.cdPlaying : !!(stage.player.playing || stage.player.starting);   // R6-03: a jump that fails puts this back
  await state.engine.resume();
  state.vinylOwned = true;
  state.engine.setPlaying(false);
  stage.setDisplay({ lit: true });
  const s = sFor(state.layout, target.index, target.time);
  stage.dispatch({ type: 'play', s });
  state.jumpS = s;
  await goTo(target, needle, { natural });
}

// ── speed ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
function setSpeed(id) { state.speedBase = id; state.trim = 1; applyRpm(); }
function applyRpm() { setRpm(SPEEDS[state.speedBase] * state.trim, true); }
function setRpm(rpm, fromPreset = false) {
  state.rpm = rpm;
  if (!fromPreset) { state.speedBase = null; state.trim = 1; }
  const slider = el('rpmSlider');
  if (slider) slider.value = String(rpm);
  const out = el('rpmReadout');
  if (out) out.textContent = rpm.toFixed(1).replace(/\.0$/, '');
  stage && stage.setSpeedUI(state.speedBase);
  lsSet(LS.speed, { base: state.speedBase, trim: state.trim, rpm });
}

// ── tonearm: ghost marker, set-down, track jumping ───────────────────────────────────────────────────────────────────────
// Pure mapping lives in tonearm.js (s -> track/gap, arm flick); this is only the glue. Tunables: TONEARM_KNOBS / ARM_KNOBS there.
function updateGhost(s) {
  const L = state.layout;
  const loc = locateS(L, s), tgt = seekTargetS(L, s);
  const multi = L.bands.length > 1, gap = loc.zone === 'gap';
  const label = gap ? `▸ track ${tgt.index + 1}` : (multi ? `${tgt.index + 1} · ` : '') + formatTime(tgt.time);
  if (gap && !state._inGap && settings.store.get('haptics')) { buzz(8); }
  state._inGap = gap;
  state.ghost = { s: gap ? gapCentreS(loc.gap) : s, label, gap };
  stage.setGhost(state.ghost);
}

function onArmRelease(s, flickDir) {
  const q = state.queue;
  let target = null;
  if (flickDir && q) {
    target = flickDir === 'next'
      ? (nextGood(q, q.index, 1) >= 0 ? { index: nextGood(q, q.index, 1), time: 0 } : null)
      : (playMode().shuffle ? prevInOrder(q) : previousTarget(q.index, state.engine.position / state.engine.sampleRate, q.items.length));
  }
  if (!target) target = seekTargetS(state.layout, s);
  if (!state.jumping) state.jumpWasPlaying = !!(stage.player.wasPlaying || stage.player.playing || stage.player.starting);   // what a failed drop goes back to
  state.ghost = null; stage.setGhost(null); state._inGap = false;
  state.seeking = false;
  const ts = sFor(state.layout, target.index, target.time);
  stage.dispatch({ type: 'play', s: ts });   // the arm settles on the target (a gap drop lands on the next track's 0:00)
  state.jumpS = ts;
  stage.setDrop(ts);
  goTo(target, true);
}
// the stage's seek bar: a position inside the track that is on the platter (the tonearm dimple seeks along the whole record; this is the plain 0:00..T bar).
// Like dropping the needle there: the arm goes to that point and the record plays on from it.
function seekBar(f) {
  if (state.jumping || !(state.T > 0) || engineOwner() || !state.vinylOwned || state.view !== 'vinyl') return;
  const q = state.queue, idx = q ? q.index : 0;
  const t = clamp(f * state.T, 0, Math.max(0, state.T - 0.5));
  state.engine.resume().then(() => {
    const s = q && state.layout ? sFor(state.layout, idx, t) : clamp(t / state.T, 0, 1);
    stage.dispatch({ type: 'play', s });
    state.jumpS = s; stage.setDrop(s);
    goTo({ index: idx, time: t }, false);
  });
}
// keyboard: nudge the playhead along the track with the dimple focused (left = toward the inner groove)
function nudgePlayhead(dir) {
  const q = state.queue, t = state.engine.position / state.engine.sampleRate;
  const idx = q ? q.index : 0;
  const target = { index: idx, time: clamp(t + dir * 5, 0, Math.max(0, state.T - 0.5)) };
  stage.dispatch({ type: 'play', s: sFor(state.layout, target.index, target.time) });
  goTo(target, false);
}

// Commit a (index, time) target. Same track: a hard seek. Other track: decode it, then seek. `needle` = play the vinyl set-down
// sound/animation (CD skips are silent). `natural` = the record ran out by itself (a failure then ends the record instead of resuming the old track).
function goTo(target, needle, opts = {}) {
  const q = state.queue;
  const sr = state.engine.sampleRate;
  if (!q || target.index === q.index) {
    if (state.jumping) { newIntent(); syncDisplay({ loading: false }); }   // a seek on the track that is still loaded cancels the jump that was decoding
    state.engine.seek(target.time * sr);
    state.reachedEnd = false;
    if (state.view === 'cd') cdSkipMute(); else finishDrop(needle);
    return Promise.resolve();
  }
  return jumpTo(target, needle, opts);
}

// Last tap wins: a jump supersedes the one still decoding (that one drops its result after its await). A track that cannot be decoded is marked and
// said so. A natural end (the record ran on) moves on to the next playable one in the direction of travel, and finishes the record when none is left.
// A jump the listener asked for (a row, Next, Prev, the arm) tries only that track (R6-03): if it cannot play, nothing else starts; the record stays on
// the track that is loaded, playing if it was playing and paused if it was paused. Next / Prev already step over tracks known not to play (nextGood).
async function jumpTo(target, needle, { natural = false } = {}) {
  const q = state.queue;
  if (!q) return;
  const my = ++intent;
  const from = q.index, dir = target.index >= from ? 1 : -1;
  const pending = state.jumping;
  if (!pending && state.view === 'cd') state.jumpWasPlaying = !!state.cdPlaying;   // the CD's own keys come here without playTarget
  state.jumping = true; state.jumpTarget = target;
  if (state.view === 'vinyl') { state.jumpS = sFor(state.layout, target.index, target.time); syncDisplay({ loading: true }); }
  state.engine.setPlaying(false);
  let landed = -1, tooLong = false;
  try {
    await state.engine.resume();
    if (my !== intent) return;
    for (let idx = target.index; idx >= 0 && idx < q.items.length; idx = playMode().shuffle ? nextGood(q, idx, dir) : idx + dir) {   // after a failed track: the next one in the shuffle order, else the neighbour
      const it = q.items[idx];
      if (!it || !it.file) continue;
      if (it.bad) {   // known undecodable: skipped without a decode attempt (a jump the listener asked for says so and stops here)
        if (idx === target.index && it.unavailable) toast(SERVER_OFFLINE_TEXT, undefined, { tone: 'warn' });
        else if (idx === target.index && (it.unsupported || !natural)) toast(`Cannot play "${shortTitle(it.title) || 'that track'}": ${it.badWhy || UNSUPPORTED_TEXT}`, undefined, { tone: 'error' });
        if (!natural) break;
        continue;
      }
      try {
        const track = await loadFile(it.file, state.engine.ctx, { allowWindowed: true, copy: false, durationSec: it.dur });
        if (my !== intent) return;
        q.index = idx;
        await loadTrack(track, q);
        landed = idx;
        break;
      } catch (err) {
        if (my !== intent) return;
        q.index = from;
        it.bad = true; tooLong = tooLong || !!(err && err.tooLong);
        if (!isAccessError(err)) it.badWhy = friendlyReason({ message: failText(err, it) });
        console.error('track jump failed', err);
        failToast(it.title, err, it);
        if (state.aq) state.aq = { ...state.aq, failed: [...state.aq.failed, idx] };
        if (!natural) break;
      }
    }
  } finally {
    if (my === intent) { state.jumping = false; state.jumpTarget = null; syncDisplay({ loading: false }); }
  }
  if (my !== intent) return;
  if (landed >= 0) {
    if (landed === target.index && target.time > 0) state.engine.seek(target.time * state.engine.sampleRate);
    if (landed !== target.index && state.view === 'vinyl') stage.dispatch({ type: 'play', s: sFor(state.layout, landed, 0) });   // the arm settles on the track that did load
    if (state.view === 'cd') cdSkipMute(); else finishDrop(needle);
    return;
  }
  void pending;
  // nothing playable in that direction
  if (natural) { stage.dispatch({ type: 'finished' }); return; }
  const here = currentS(state.engine.position / state.engine.sampleRate);
  stage.dispatch({ type: 'play', s: here });   // the arm goes back to the track that is still loaded ...
  if (!state.jumpWasPlaying) {                  // ... and a record that was paused stays paused (R6-03: a failed tap never starts a song)
    stage.dispatch({ type: 'stop', s: here }); state.engine.setPlaying(false);
    if (state.view === 'cd') { state.cdPlaying = false; syncCdLayer(); }
    syncDisplay(); return;
  }
  if (state.view === 'cd') cdSkipMute(); else finishDrop(false);
}
const errMsg = (e) => String((e && e.message) || e || 'unknown error').slice(0, 120);
const failText = (err, it) => (err && err.tooLong ? (err.message || 'too long to load') : unsupportedReason(it) || (/\.(m4a|m4b|mp4)$/i.test((it && ((it.file && it.file.name) || it.path || it.name)) || '') && err && err.name === 'EncodingError') ? UNSUPPORTED_TEXT : errMsg(err));

// Needle lands: thump + ripple, then the music bus reopens a beat later (if the record is meant to be playing).
function finishDrop(needle) {
  if (needle) state.fx?.drop();
  setTimeout(() => {
    if (state.view === 'vinyl' && !(stage.player.playing || stage.player.starting)) return;   // stopped meanwhile: stay silent
    state.engine.setPlaying(!state.radioOn);
  }, needle ? TONEARM_KNOBS.dropDelayMs : 0);
}

// CD "re-read": a few ms of silence on any skip, then straight back at 1x.
function cdSkipMute() {
  state.cdMute = true;
  state.engine.setPlaying(!state.radioOn);
  setTimeout(() => { state.cdMute = false; }, CD_KNOBS.skipMuteMs);
}

// Album context for a pick from the library: the shelf item (vinyl LP or one CD disc) that holds the picked track.
function queueFor(item, index) {
  return {
    kind: item.kind,
    index,
    albumId: item.id,
    items: item.tracks.map((t) => { const un = !!unsupportedReason(t); return { id: t.id, file: t.file, title: cleanTrackTitle(t.title), artist: t.artist || '', dur: Number.isFinite(t.durationSec) && t.durationSec > 0 ? t.durationSec : null, ...(un ? { bad: true, unsupported: true } : t.unavailable ? { bad: true, unavailable: true } : null) }; }),   // unavailable: on a music server that cannot be reached
  };
}

function setView(v) {
  if (state.view === v && state._viewSet) return;
  state._viewSet = true;
  state.view = v;
  const page = el('pageAlbums');
  page.dataset.view = v;
  if (v === 'vinyl') delete page.dataset.lib;
  state.cd?.show(v === 'cd');
  if (v === 'cd') { state.cdPlaying = true; stage && stage.dispatch({ type: 'stop' }); }
}

function syncAlbumUI() {
  if (upNext) upNext.refresh();   // a new song, a join, an edit: Up next follows
  syncPickHint();   // an album got selected (adopted on the platter): 'Pick an album' would read as an instruction, not state
  const q = state.queue;
  const n = q ? q.items.length : 0;
  el('trkNav').classList.toggle('hidden', !(n > 1 && state.view === 'vinyl'));
  if (q) el('trkIdx').textContent = `${q.index + 1} / ${n}`;
  if (q && state.view === 'cd') {
    state.cd.setTracks(q.items.map((it) => it.title), estimateDurations(q.items.map((it) => it.dur)), q.index);
    state.cd.setInfo(albumLine());
  }
  tlib && tlib.setNowPlaying && tlib.setNowPlaying({ albumId: state.albumId, trackIndex: q ? q.index : 0 });
  syncLabel(); syncNow(); syncSheetAlbum(); syncRightNowMark();
}

// ── what is playing, in words: the stage's now-playing line, the record label, the CD header and the settings sheet ───────────────────────
// The record for what plays now (src/shell/playing-album.js): an album queue is its album; a mixed queue (Right now, Songs, a search pick)
// wears the playing song's own album and shows its number on that album. The track -> album index is rebuilt when the library changes.
let trackAlbums = null;
const trackAlbumOf = (id) => { if (!trackAlbums) trackAlbums = indexTracksByAlbum(albumsToCoverflow(unfiltered())); return trackAlbums.get(id) || null; };
function nowRecord() {
  const q = state.queue;
  return playingRecord({ queue: q, albumMeta: q && q.albumId == null ? null : state.albumMeta, lookup: trackAlbumOf, queueName: q && q.name });
}
const isRightNowQueue = () => !!state.queue && state.queue === rightNow.q;
const stripExt = (n) => String(n || '').replace(/\.[a-z0-9]{2,5}$/i, '');
function albumLine() {   // "Artist · Album" for the album on the platter / in the CD player (a mixed queue: the playing song's own album)
  const q = state.queue, it = q ? q.items[q.index] : null, m = state.albumMeta || (q && q.albumId == null ? nowRecord().album : null);
  const parts = [(it && it.artist) || (m && m.artist) || '', m ? m.title : ''].filter(Boolean);
  return parts.filter((v, i) => parts.indexOf(v) === i).join(' · ');
}
// A tape / station owns the engine: the stage says so by name, the platter stands still and Play/Stop acts on the owner.
let ownerKey = '';
function ownerInfo() {
  const own = engineOwner();
  if (!own) return null;
  if (own === 'radio') return { own, title: radio.station.name || 'Radio', sub: 'Radio playing · tap Stop to end it', playing: true };
  const p = state.mixtapes.play;
  return { own, title: (p.mix && p.mix.name) || 'Mixtape', sub: p.paused ? 'Tape paused · tap Play to resume it' : 'Tape playing · tap Stop to pause it', playing: !p.paused };
}
function syncOwner() {
  if (!stage) return;
  const o = ownerInfo();
  const key = o ? `${o.own}|${o.title}|${o.playing}` : '';
  if (key === ownerKey) return;
  ownerKey = key;
  stage.setPlayOverride(o ? o.playing : null);
  if (o && (stage.player.playing || stage.player.starting)) stage.dispatch({ type: 'stop' });   // the old record must not keep spinning under a tape
  syncNow();
}
function nowInfo() {
  const oi = ownerInfo();
  if (oi) return { mode: 'owner', title: oi.title, sub: oi.sub, time: false };
  if (platterIsDemo()) return { mode: 'pick', title: 'Pick an album', sub: 'Tap Records to choose your music', time: false };
  if (!state.vinylOwned) return null;                                   // a tape / station owns the engine: the Albums page says nothing
  if (state.albumId === TEST_PRESSING_ID) return { mode: 'demo', title: 'Demo record', sub: 'Built-in demo sound', time: true };
  const q = state.queue, it = q ? q.items[q.index] : null;
  const title = (it && it.title) || stripExt(state.track && state.track.name);
  if (!title) return null;
  const line = albumLine() || (state.albumMeta ? '' : (q && q.albumId == null ? '' : 'Single file'));
  return { mode: 'track', title, sub: isRightNowQueue() ? ['Right now', line].filter(Boolean).join(' · ') : line, time: true };   // the Right now queue names itself on the now line too (R2-25)
}
// the stage's Previous / Next keys: dim when there is nothing to step to (a station, the demo record, the last track)
function syncTransport() {
  if (!stage) return;
  const own = engineOwner();
  let prev = false, next = false;
  if (own === 'mixtape') prev = next = true;
  else if (!own && state.queue && state.view === 'vinyl') { const q = state.queue; prev = true; next = nextGood(q, q.index, 1) >= 0; }
  stage.setTransport({ prev, next });
}
let nowTimeOn = false;
function syncNow() {
  if (!stage) return;
  const n = nowInfo();
  stage.setNow(n ? { mode: n.mode, title: n.title, sub: n.sub } : { show: false });
  // R3-12: while the line asks for an album (after a reload whose last record cannot be put back, before the first pick) the platter shows the
  // bare mat and a dark display, never the built-in record or a stopped station's song as if it were the user's record
  if (stage.setBare) stage.setBare(!!n && n.mode === 'pick');
  nowTimeOn = !!(n && n.time);
  if (!nowTimeOn) stage.setNowTime('');
  stage.setSeek({ enabled: nowTimeOn && !!state.vinylOwned && state.view === 'vinyl' });
  syncTransport();
}
let labelKey = null;
function syncLabel() {   // the record's label is the playing song's album's own art (or a generated label); the built-in swirl stays for the demo and loose files
  if (!stage) return;
  const m = nowRecord().label;   // a mixed queue: the playing song's own album, changing at each song (R2-03)
  const key = m ? m.id + '|' + (m.coverUrl || '') : '';
  if (key === labelKey) return;
  labelKey = key; stage.setLabelArt(m);
}
// the settings sheet's album card: title, artist and the track list (tap a row = play it)
let sheetKey = '';
function syncSheetAlbum() {
  const ti = el('ttAlbumTitle'), ts = el('ttAlbumSub'), tl = el('ttAlbumTracks');
  if (!ti) return;
  const q = state.queue, m = state.albumMeta;
  const n = nowInfo();
  ti.textContent = m && !m.builtin ? m.title : (n && n.mode === 'pick' ? 'Nothing picked yet' : (n ? n.title : 'Nothing loaded'));
  ts.textContent = m && !m.builtin ? [m.artist, q ? `${q.items.length} track${q.items.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') : (n && n.mode === 'pick' ? 'Tap Records to choose your music' : '');
  const key = q ? state.albumId + '|' + q.items.map((it) => it.title).join('\u0001') : '';
  if (key !== sheetKey) {
    sheetKey = key; tl.textContent = '';
    if (q && q.items.length > 1) q.items.forEach((it, i) => {
      const li = document.createElement('li'); li.tabIndex = 0; li.setAttribute('role', 'button');
      const nn = document.createElement('span'); nn.className = 'n'; nn.textContent = String(i + 1).padStart(2, '0');
      const t = document.createElement('span'); t.className = 't'; t.textContent = it.title || `Track ${i + 1}`;
      const d = document.createElement('span'); d.className = 'd'; d.textContent = it.dur > 0 ? formatTime(it.dur) : '';
      li.append(nn, t, d); li.dataset.i = String(i); tl.appendChild(li);
    });
  }
  const mk = el('ttMakeTape');
  if (mk) mk.hidden = !(q && q.items.length && !(m && m.builtin) && queueLibraryTracks().length);
  [...tl.children].forEach((li, i) => { const on = !!q && i === q.index; li.classList.toggle('cur', on); if (on) li.setAttribute('aria-current', 'true'); else li.removeAttribute('aria-current'); });
}
/** the library tracks the platter's queue is made of (a built-in demo or a stale id gives []) */
function queueLibraryTracks() {
  const q = state.queue; if (!q || !library) return [];
  const by = new Map(library.tracks.map((t) => [t.id, t]));
  return q.items.map((it) => by.get(it.id)).filter(Boolean);
}
function pickSheetTrack(i) {
  const q = state.queue;
  if (!q || (i === q.index && !state.jumping && state.view === 'vinyl' && stage.player.playing)) return;
  markPicked();
  state.engine.resume().then(() => { if (state.view === 'vinyl') { state.fx?.lift(); playTarget({ index: i, time: 0 }, { needle: true }); } else goTo({ index: i, time: 0 }, false); });
}

function stepTrack(dir) {
  const own = engineOwner();
  if (own === 'mixtape' && state.mixtapes) { if (dir > 0) state.mixtapes.nextSong(); else state.mixtapes.prevSong(); return; }   // a tape owns the engine: Next / Prev act on the tape, not on a queue that is not playing
  if (own === 'radio') { flash('RADIO ON'); return; }
  const q = state.queue;
  if (!q) return;
  const base = state.jumping && state.jumpTarget ? state.jumpTarget.index : q.index;   // taps in a row step from where the last one is going
  const t = state.engine.position / state.engine.sampleRate;
  let target;
  if (dir > 0) {
    const j = nextGood(q, base, 1);
    if (j < 0 && !state.jumping && siblingDiscOf(1) >= 0) { changeDisc(1); return; }   // R9-05: Next on the last song of CD 1: CD 2
    target = j >= 0 ? { index: j, time: 0 } : null;
  } else if (base === q.index && !state.jumping && t > TONEARM_KNOBS.prevRestartSec) target = { index: base, time: 0 };
  else {
    const j = nextGood(q, base, -1);
    if (j < 0 && !state.jumping && siblingDiscOf(-1) >= 0) { changeDisc(-1); return; }   // Previous on the first song of CD 2: the last song of CD 1
    target = j >= 0 ? { index: j, time: 0 } : { index: q.index, time: 0 };
  }
  if (!target) return;
  if (state.view === 'vinyl') { state.fx?.lift(); playTarget(target, { needle: true }); }
  else goTo(target, false);
}

function installAlbumNav() {
  // the CD view's seek bar: the same component as the vinyl stage's (the ring on the disc still seeks too)
  const cdSeek = createSeekBar({ label: 'Seek in this track', onSeek: (f) => { if (allowsGesture('tonearm-drag') && !state.jumping) goTo({ index: state.queue?.index ?? 0, time: f * state.T }, false); } });
  cdSeek.el.classList.add('cd-seek'); cdSeek.el.setAttribute('data-lock-surface', '');
  el('cdNum').parentNode.after(cdSeek.el);
  el('btnPrevTrk').addEventListener('click', async () => { await state.engine.resume(); stepTrack(-1); });
  el('btnNextTrk').addEventListener('click', async () => { await state.engine.resume(); stepTrack(1); });
  state.cd = new CdView({
    root: el('cdView'), canvas: el('cdCanvas'), list: el('cdList'),
    prev: el('cdPrev'), next: el('cdNext'), play: el('cdPlay'),
    num: el('cdNum'), time: el('cdTime'), title: el('cdTitle'), sub: el('cdSub'), seek: cdSeek,
  }, {
    onTrack: (i) => { if (state.queue) goTo({ index: i, time: 0 }, false); },
    onSeekFrac: (f) => { if (!state.jumping) goTo({ index: state.queue?.index ?? 0, time: f * state.T }, false); },
    onPrev: () => stepTrack(-1),
    onNext: () => stepTrack(1),
    onToggle: async () => { await state.engine.resume(); cdToggle(); },
  });
  // from the CD view the library is one tap away (the stage is hidden behind the CD player; zoom is a vinyl-side gesture)
  el('cdLibBtn').addEventListener('click', () => { el('pageAlbums').dataset.lib = '1'; stage.dispatch({ type: 'setZ', z: 1 }); onLibraryOpen(true); });
  // the CD player takes the turntable's pinch too (one zoom model everywhere): fingers closing on it open the records library over it, and
  // spreading them on the carousel comes back (R5-01). Touch events, so the track list can still scroll with one finger.
  { const cv = el('cdView'); let d0 = 0;
    const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const ok = () => state.view === 'cd' && stage && stage.zoom <= 0.5 && allowsGesture('pinch-zoom');
    cv.addEventListener('touchstart', (e) => { d0 = e.touches.length === 2 ? Math.max(30, gap(e.touches)) : 0; }, { passive: true });
    cv.addEventListener('touchmove', (e) => { if (d0 && e.touches.length === 2 && gap(e.touches) / d0 < 0.75 && ok()) { d0 = 0; openLibrary(); } }, { passive: true });
    cv.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; }, { passive: true });
    cv.addEventListener('wheel', (e) => { if (e.ctrlKey && e.deltaY > 0 && ok()) { e.preventDefault(); openLibrary(); } }, { passive: false }); }
  setView(state.view);
}

// ── controls / HUD ───────────────────────────────────────────────────────────────────────────────────────────────────────
function installControls() {
  // Fine speed (the continuous dial, spec §5): the 33 / 45 / 78 buttons and −/+ live on the stage; this slider is in Turntable settings.
  const rpmSlider = el('rpmSlider');
  rpmSlider.addEventListener('input', () => setRpm(Number(rpmSlider.value)));

  // Live feel knobs — dialing these by hand is most of v0's job (spec §4).
  bindKnob('knobJ', 'J');
  bindKnob('knobK', 'k');
  bindKnob('knobC', 'c');
  bindKnob('knobBrake', 'brakeDamp');

  // Load a local file (drag-drop or picker).
  const loadLoose = async (f) => {
    const my = newIntent();
    await state.engine.resume();
    let track;
    try { track = await loadFile(f, state.engine.ctx, { allowWindowed: true, copy: false }); }
    catch (err) { if (my === intent) failToast(stripExt(f.name), err, { name: f.name }); return; }
    if (my !== intent) return;
    try { await loadTrack(track, null, false, false, { id: null, meta: null }); } catch (err) { failToast(stripExt(f.name), err, { name: f.name }); return; }
    stage.setDisplay({ lit: true });
    stage.dispatch({ type: 'play', s: 0 });
  };
  const file = el('fileInput');
  file.addEventListener('change', async () => { if (file.files[0]) await loadLoose(file.files[0]); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f) await loadLoose(f);
  });

  // Palm brake: the spacebar (hold) mirrors a hold on the platter label. A focused control keeps Space for itself.
  const inControl = () => { const a = document.activeElement; return !!(a && a.closest && a.closest('[role="button"], button, input, select, textarea, [role="slider"]')); };
  window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !inControl() && allowsGesture('platter-brake')) { e.preventDefault(); state.braking = true; } });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space' && state.braking && !inControl()) { e.preventDefault(); state.braking = false; } });
  // Esc zooms back in from the library
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && allowsGesture('pinch-zoom') && stage.zoom > 0.5 && !document.querySelector('.wt-overlay:not(.hidden)')) leaveLibrary(); });

  const saved = lsGet(LS.speed);
  if (saved && SPEEDS[saved.base]) { state.speedBase = saved.base; state.trim = clamp(Number(saved.trim) || 1, TRIM.min, TRIM.max); applyRpm(); }
  else if (saved && Number.isFinite(saved.rpm)) setRpm(clamp(saved.rpm, 8, 100));
  else applyRpm();
}

function bindKnob(id, key) {
  const k = el(id);
  k.value = String(state.params[key]);
  const out = el(id + 'Val');
  const sync = () => {
    state.params[key] = Number(k.value);
    if (out) out.textContent = Number(k.value).toFixed(2);
  };
  k.addEventListener('input', sync);
  sync();
}

function updateLatencyReadout() {
  const lat = state.engine.latencyEstimate;
  const ms = (s) => (s * 1000).toFixed(1);
  const total = lat.total * 1000;
  const verdict = total < 30 ? 'on the sound ✓' : total < 50 ? 'acceptable' : 'breaks the illusion ✗';
  el('latency').innerHTML =
    `output-latency est: <b>${ms(lat.total)} ms</b> ` +
    `(base ${ms(lat.base)} + output ${ms(lat.output)}) — ${verdict}<br>` +
    `<span class="dim">memory: ${state.engine.usingSAB ? 'SharedArrayBuffer (lock-free control)' : 'postMessage fallback — not cross-origin isolated, measure the SAB path for the §3 gate'}</span>`;
}

let hudCounter = 0;
function updateHud(rate, t) {
  if ((hudCounter++ & 0x7) !== 0) return; // ~8 Hz
  el('rate').textContent = rate.toFixed(2) + '×';
  el('pos').textContent = `${t.toFixed(1)} / ${state.T.toFixed(1)} s`;
  el('wear').textContent = `${state.playCount} plays`;
  if (nowTimeOn && stage) { stage.setNowTime(`${formatTime(t)} / ${formatTime(state.T)}`); stage.setSeek({ t, T: state.T }); }
}

// ── Tracks and options (was Deck details): the old side panel, now a sheet opened from the small control on the Albums page ──────────────────────
function installDetails() {
  const page = el('pageAlbums'), sheet = el('deckSheet');
  { const ph = el('ttPlayModeHost'); if (ph) mountPlayMode(ph, settings.store); }   // shuffle / repeat in the sheet
  { const sh = el('ttSleepHost'); if (sh) mountSleep(sh, sleep); mountSleepChip(el('pageAlbums'), sleep, { onTap: () => { const b = el('btnDeck'); if (b && el('deckSheet').hidden) b.click(); } }); }   // sleep timer: sheet + countdown chip
  const actions = page.querySelector('.page-actions');
  const ICON = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">${d}</svg>`;
  // the Records button: always visible on the Turntable header (the pinch stays as the gesture); labelled, >= 44 px. It opens the records
  // library, so it is called Records (the stacks home is the Library: one name per place, R2-11). It keeps its one name; while the records
  // are up it is filled (a light key on the dark header: a change of lightness, not of hue) and pressed, and a second tap closes them.
  const lb = document.createElement('button');
  lb.type = 'button'; lb.className = 'tt-lib-btn'; lb.id = 'btnLibrary'; lb.style.order = '-1'; lb.dataset.open = 'false'; lb.setAttribute('aria-pressed', 'false');
  lb.innerHTML = ICON('<rect x="3.5" y="4" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="13.5" y="4" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="3.5" y="14" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="13.5" y="14" width="7" height="7" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.7"/>');
  const lbl = document.createElement('span'); lbl.className = 'tt-lib-lbl'; lbl.textContent = 'Records'; lb.appendChild(lbl);
  actions.prepend(lb);
  lb.addEventListener('click', () => { if (!allowsGesture('library-chip')) return; toggleLibrary(); });
  libBtnSync = (open) => { lb.dataset.open = String(open); lb.setAttribute('aria-pressed', String(!!open)); };
  // Tracks and options (was Deck details): the sheet behind the sliders icon
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'tt-details-btn'; btn.id = 'btnDeck'; btn.setAttribute('aria-label', 'Tracks and options'); btn.title = 'Tracks and options'; btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = ICON('<path d="M4 8h9M17 8h3M4 16h3M11 16h9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="15" cy="8" r="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="16" r="2" fill="none" stroke="currentColor" stroke-width="1.7"/>');
  { const dk = actions.querySelector('.dm-key'); if (dk) actions.insertBefore(btn, dk); else actions.append(btn); }   // DOM order = visual order: Library, Search, Turntable settings, then the lock key
  // Up next (R5-04): what the record player plays after this song, to see, reorder and trim; beside Records (the mini bar has the same key)
  const un = document.createElement('button');
  un.type = 'button'; un.className = 'tt-upnext-btn'; un.id = 'btnUpNext'; un.setAttribute('aria-label', 'Up next'); un.title = 'Up next';
  un.innerHTML = ICON('<path d="M4 7h10M4 12h10M4 17h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15.5 14v6.5l5.5-3.25z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>');
  un.addEventListener('click', () => { if (allowsGesture('button')) openUpNext(); });
  lb.after(un);
  let releaseSheet = null;
  const set = (open) => {
    sheet.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open) { syncSheetAlbum(); if (!releaseSheet) releaseSheet = trapFocus(sheet, { initial: sheet.querySelector('.tt-sheet-close'), onEscape: () => set(false) }); }
    else if (releaseSheet) { const r = releaseSheet; releaseSheet = null; r(); }
    else btn.focus({ preventScroll: true });
  };
  btn.addEventListener('click', () => set(sheet.hidden));
  sheet.querySelector('.tt-sheet-close').addEventListener('click', () => set(false));
  const rows = el('ttAlbumTracks');
  rows.addEventListener('click', (e) => { const li = e.target.closest && e.target.closest('li'); if (li) pickSheetTrack(Number(li.dataset.i)); });
  rows.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== ' ') return; const li = e.target.closest && e.target.closest('li'); if (li) { e.preventDefault(); pickSheetTrack(Number(li.dataset.i)); } });
  const fb = sheet.querySelector('.tt-filebtn');   // the real <input type=file> is hidden from AT and Tab: this label is the keyboard / screen-reader control
  if (fb) fb.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el('fileInput').click(); } });
  syncSheetAlbum();
}

// ── the Records button, the first-run nudge and what a finished scan tells the user ───────────────────────────────────────────────────────
const coverTapPlays = () => { try { return settings.store.get('playback.coverTap') !== 'open'; } catch { return true; } };   // Settings > Playback > 'When I tap an album cover': 'play' (default) loads AND plays the album, 'open' only loads it paused
let libBtnSync = () => {};
let libShown = false;       // the library was opened for the user by a scan this session
let userScan = false;       // a scan the user asked for (Scan chip, empty-state button, Allow)
let scanFromRecords = null; // R4-20: a scan the user started inside the Records library: { wasEmpty }; it ends there, not on the Library home
let pickHintOn = false;     // the first-run 'Pick an album' nudge is armed; it shows only while nothing is selected (the demo is still on the platter)
function syncPickHint() { if (tlib && tlib.setPickHint) tlib.setPickHint(pickHintOn && platterIsDemo() ? 'Pick an album' : null); }
const markPicked = () => { pickHintOn = false; try { lsSet(LS.picked, 1); } catch { /* */ } tlib && tlib.setPickHint && tlib.setPickHint(null); };
function openLibrary() {
  if (state.view === 'cd') el('pageAlbums').dataset.lib = '1';
  stage.dispatch({ type: 'zoomTo', z: 1 });
}
function closeLibrary() {
  if (state.view === 'cd') delete el('pageAlbums').dataset.lib;
  stage.dispatch({ type: 'zoomTo', z: 0 });
}
// the user's own way back from the carousel (Back, the Records key, Esc): the centred album goes on (R5-01)
function leaveLibrary() { stage.dispatch({ type: 'zoomTo', z: 0 }); centreOnLeave(); }
function toggleLibrary() { if (stage.zoom > 0.5) leaveLibrary(); else openLibrary(); }
// While the records library covers the player, the player's keys (Play, the speeds, Previous / Next, the display, the tonearm) and the
// off-screen "Open Records" key are out of the screen-reader tree and the Tab order; while the player shows, the library is (R2-05).
// `inert` is an HTML attribute: the stage's SVG layers (the keys are SVG groups with tabindex) do not take it, so for those the layer is hidden
// from the accessibility tree and each of its keys leaves the Tab order (its own tabindex is kept in data-rt-tab and put back).
function setInert(n, on) {
  on = !!on;
  if (typeof HTMLElement !== 'undefined' && n instanceof HTMLElement) { n.inert = on; return; }
  if (on) n.setAttribute('aria-hidden', 'true'); else n.removeAttribute('aria-hidden');
  if (on) n.setAttribute('data-rt-inert', ''); else n.removeAttribute('data-rt-inert');
  for (const k of n.querySelectorAll('[tabindex]')) {
    if (on) { if (!k.hasAttribute('data-rt-tab')) k.setAttribute('data-rt-tab', k.getAttribute('tabindex')); k.setAttribute('tabindex', '-1'); }
    else if (k.hasAttribute('data-rt-tab')) { k.setAttribute('tabindex', k.getAttribute('data-rt-tab')); k.removeAttribute('data-rt-tab'); }
  }
}
// A rung past the carousel (card file, grid, list: src/browse/shelf.js marks the page .shelf-open) covers the carousel too: then the whole
// stage is out, the library included.
let stageLibOpen = false, shelfWatch = null;
function syncStageInert(open = stageLibOpen) {
  if (!stage || !stage.libHost) return;
  stageLibOpen = !!open;
  const host = stage.libHost.parentNode;
  if (!host) return;
  const page = el('pageAlbums');
  const shelfUp = !!page && page.classList.contains('shelf-open');
  for (const n of host.children) { if (n === stage.libHost) setInert(n, !open || shelfUp); else if (!n.classList.contains('tt-libbg')) setInert(n, !!open || shelfUp); }
  const cd = el('cdView'); if (cd) cd.inert = (!!open || shelfUp) && state.view === 'cd';
  if (!shelfWatch && page && typeof MutationObserver === 'function') {
    let was = shelfUp;
    shelfWatch = new MutationObserver(() => { const now = page.classList.contains('shelf-open'); if (now !== was) { was = now; syncStageInert(); } });
    shelfWatch.observe(page, { attributes: true, attributeFilter: ['class'] });
  }
}
function onLibraryOpen(open) {
  if (open) libSwiped = false;   // a fresh visit: nothing chosen yet (R5-01)
  libBtnSync(open);
  syncStageInert(open);
  if (shell) shell.setBrowsing('albums', !!open);   // the carousel and its grids are a browse screen: Back to the stacks takes the top-left spot
  if (open) syncScanChip();     // 'last scan 3 min ago' is as old as now
  if (!open) { pickHintOn = false; tlib && tlib.setPickHint && tlib.setPickHint(null); }
}
const plural = (n, one, many) => `${Number(n).toLocaleString('en-US')} ${n === 1 ? one : many}`;
function agoText(ms) {
  if (!ms) return '';
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString();
}
// After a scan: say what was found, and (the first time, until the user has picked something) land on the stacks, the app's home, so the
// music is the first thing they see: Records, Mixtapes and Songs (R1-08). The carousel waits behind the Records stack, on the first album.
function announceLibrary(explicit) {
  // R4-20: a scan started inside the Records library (its empty card, or the toolbar's Scan / Rescan) ends in Records: on the first scanned
  // album when the library was empty before, else on the album already in front; the Library home is for a scan started anywhere else
  const from = scanFromRecords; scanFromRecords = null;
  const n = library.tracks.length;
  if (!n) return;
  if (from && shell && shell.current === 'albums') {
    libShown = true;
    if (from.wasEmpty) tlib.focus(0, { animate: false });
    if (stage.zoom <= 0.5) openLibrary();
    if (from.wasEmpty && !lsGet(LS.picked)) { pickHintOn = true; syncPickHint(); }
    if (explicit) toast(foundToast(libraryNumbers()), 4500, { again: true });
    return;
  }
  const land = !libShown && !lsGet(LS.picked) && shell && (shell.current === 'albums' || shell.current === 'library') && !engineOwner()
    && !stage.player.playing && !document.querySelector('.wt-overlay:not(.hidden)');
  if (land) {
    libShown = true;
    tlib.focus(0, { animate: false });
    if (stage.zoom > 0.5) closeLibrary();
    pickHintOn = true; syncPickHint();
    shell.go('library');
  }
  // after the move: a note ends when its screen changes. `again`: a scan the person asked for always answers, even when the start-up scan
  // said the same "Found N songs" moments before (the repeat window held the Rescan's answer back, so a Rescan looked like it did nothing)
  if (explicit) toast(foundToast(libraryNumbers()), 4500, { again: true });
}
/** the numbers shown after a scan, in the library header and in Settings: what the phone has, what is listed, what is hidden / skipped and why */
function libraryNumbers() {
  let summary = null;
  try { summary = deviceLibrary.isAvailable() ? deviceLibrary.source.summary() : null; } catch { /* no device source */ }
  const albumsN = library ? library.albumCount : 0;
  return describeLibrary({ shown: library ? library.tracks.length : 0, albums: albumsN, hidden: library ? library.hidden : null, summary, lastScanAt: summary ? summary.lastScanAt : 0 });
}
// the Scan chip: "Scan phone" until the phone has been read, then "Rescan" with when it was last read
function syncScanChip() {
  if (!tlib || !library) return;
  const n = library.tracks.length;
  if (deviceLibrary.isAvailable()) {
    const st = deviceLibrary.status.get();
    const needsAccess = st.phase === 'needs-permission' || st.phase === 'denied' || st.phase === 'blocked';
    const busy = st.phase === 'scanning' || st.phase === 'tagging';
    const d = libraryNumbers();
    const info = n ? [d.headline, d.agoText ? `last scan ${d.agoText}` : '', d.hiddenText ? d.hiddenText.replace('Hidden by your Settings: ', '') + ' hidden (Settings)' : '', d.skippedText.toLowerCase()].filter(Boolean).join(' · ') : '';
    if (needsAccess || (!n && !busy)) tlib.setScanLabel({ long: 'Scan phone', short: 'Scan', aria: 'Scan phone for music' });
    else if (busy) tlib.setScanLabel({ long: 'Scanning…', short: 'Scanning', aria: 'Scanning your phone for music' });
    else tlib.setScanLabel({ long: 'Rescan phone', short: 'Rescan', aria: `Rescan phone for music${info ? '. ' + info : ''}` });
    tlib.setScanInfo(info);
  } else {
    const relink = library.linkSummary && library.linkSummary.needsRelink;
    if (n && relink) tlib.setScanLabel({ long: 'Re-link music', short: 'Re-link', aria: 'Re-link your music files' });
    else if (n) tlib.setScanLabel({ long: 'Rescan folder', short: 'Rescan', aria: 'Rescan your music folder' });
    tlib.setScanInfo(n ? plural(n, 'song', 'songs') : '');
  }
}
// first run / nothing scanned yet: the demo record, and a card that says how to get your own music (the native permission card speaks for itself)
let scanning = false;      // a scan the user started is running (scanLibrary)
let emptyRecords = null;   // src/browse/empty-records.js: the Records library's one empty state (R2-14)
function syncEmptyRecords() {
  if (!emptyRecords || !library) return;
  const native = deviceLibrary.isAvailable();
  const st = native ? deviceLibrary.status.get() : null;
  const busy = scanning || !!(st && (st.phase === 'scanning' || st.phase === 'tagging'));
  emptyRecords.update({ show: libLoaded && !libHasAlbums(), native, busy, hidden: (library.hidden && library.hidden.total) || 0 });
}
function syncEmpty() {
  if (!stage || !library) return;
  syncEmptyRecords();
  const native = deviceLibrary.isAvailable();
  let show = libLoaded && !libHasAlbums() && state.albumId === TEST_PRESSING_ID && !(stage.player.playing || stage.player.starting);   // only for a truly empty library (a filter hiding every album, or a restore still running, is not empty); out of the way while the demo plays
  if (show && native && describeStatus(deviceLibrary.status.get()).show) show = false;
  stage.setEmpty({
    show, title: 'Demo record',
    body: native ? (library.hidden.total ? `${libraryNumbers().hiddenText.replace('Hidden by your Settings: ', '')} are hidden. Change that in Settings > Library, or scan your phone again.` : 'Scan your phone to play your own music.') : 'Scan a music folder to play your own music.',
    button: native ? 'Scan phone' : 'Choose folder',   // short: the empty card's key sits beside the deck's own keys
  });
}
let scanBusy = false, scanWasEmpty = false;
function onDeviceStatus(st) {
  const busy = st.phase === 'scanning' || st.phase === 'tagging';
  if (busy && !scanBusy) { scanBusy = true; scanWasEmpty = !shelf.length; }
  else if (!busy && scanBusy) {
    scanBusy = false;
    if (st.phase === 'idle' && st.trackCount > 0) { rebuildAlbums(); announceLibrary(scanWasEmpty || userScan); }
    userScan = false;
  }
  syncScanChip(); syncEmpty();
}

const appEl = () => el('pageAlbums');
let shell = null;   // the navigation shell (src/shell/nav.js), created by installLibrary


// ── Albums: the zoom-out library (T2's component, mounted into the stage), Mixtapes, Radio, Booth + the shell ───────────
// The old library overlay is gone: its three tabs are now the sections Albums / Mixtapes / Radio (+ Booth), see src/shell/.
// Boot work is the shell, the Albums stage + library and the Mixtapes stack. Radio code (src/radio-player.js and everything it lazy-loads)
// is fetched on the first visit to Radio, and the FX component on the first visit to Booth.
let radio = null;   // RadioUI, once the Radio section has been opened
let songsUI = null; // the Songs list, once that section has been opened

function libraryDeps() {
  return { dpr: Math.min(2.5, window.devicePixelRatio || 1) };
}

// albums for the component: the scanned library (filtered / sorted), or the built-in test pressing when there is nothing yet
const SORTS = { artist: 'artist', album: 'album', genre: 'genre', colour: 'color', color: 'color' };
function rebuildAlbums() {
  shelf = library ? library.albums(SORTS[view.sort] || 'artist').filter((a) => view.kind === 'all' || a.kind === view.kind) : [];
  albums = albumsToCoverflow(shelf);
  trackAlbums = null;   // the track -> album index (nowRecord) follows the library
  if (!shelf.length && view.kind === 'all') {
    albums = [builtinTestPressing({ durationSec: 24, title: 'Demo record', artist: 'Runout' })];
  }
  tlib.setAlbums(albums);
  if (albumShelf) albumShelf.refresh();
  const at = albums.findIndex((a) => a.id === state.albumId);
  if (at >= 0) tlib.focus(at, { animate: false });
  syncAlbumUI();
  syncEmpty(); syncScanChip();
  if (platterIsDemo()) scheduleAdopt();
}
const indexOfAlbum = (id) => albums.findIndex((a) => a.id === id);

// ── the Albums shelf: pinch out past the carousel for a grid, a smaller grid, then a list; pinch back in for the carousel ──
let albumShelf = null;
let takeRecordOut = null;   // a cover tapped in the carousel, or a sleeve taken out of the bin: the record goes onto the player (wireLibrary sets it)
const foreignShelfBlocked = () => !!document.querySelector('.ed-ov, .dm-sheet');
function albumArt(a, size) {
  const px = size === 'row' ? 112 : 360;
  if (a.coverUrl) { const img = new Image(); img.alt = ''; img.decoding = 'async'; img.loading = 'lazy'; img.src = a.coverUrl; return img; }
  const c = document.createElement('canvas'); c.width = c.height = px;
  try { paintCover(c.getContext('2d'), px, specForAlbum(a)); } catch { /* no 2d context */ }
  return c;
}
// the card file's thumb index follows the records' order (R8-08): the artist's letter when sorted by artist, the title's by album; genre and
// colour are not alphabetical, so they get no tabs
const indexKey = (a) => (SORTS[view.sort] || 'artist') === 'artist' ? (a.artist || '') : SORTS[view.sort] === 'album' ? (a.title || '') : null;
function ensureAlbumShelf() {
  if (albumShelf) return albumShelf;
  albumShelf = mountShelf(el('pageAlbums'), {
    id: 'albums', title: 'Records', bespokeLabel: 'Carousel', beforeOpen: () => !foreignShelfBlocked(),   // one name per place (R2-11): the records library is Records on every rung
    items: () => albums.map((a) => ({ key: a.id, title: a.title, sub: [a.artist, a.kind === 'cd' ? 'CD' : null, a.unavailable ? 'Server offline' : a.remote ? 'Server' : null].filter(Boolean).join(' · '), album: a, mark: a.id === state.albumId ? 'current' : null, indexBy: indexKey(a) })),
    art: (it, size) => albumArt(it.album, size),
    onPick: (it, i, rung) => {
      albumShelf.close(); tlib.focus(i, { animate: false });
      if (rung === 'bin' && takeRecordOut) { takeRecordOut(it.key); return; }   // out of the bin and onto the player
      stage.dispatch({ type: 'zoomTo', z: 1 }); adoptFocusSoon(i);
    },
    onLeave: () => { stage.dispatch({ type: 'zoomTo', z: 1 }); },
    // the rung next to the carousel: a record bin in landscape, a card file in portrait (src/browse/record-bin.js)
    extraRungs: [{ key: 'bin', label: 'Record bin', mount: (body, ctx) => mountRecordBin(body, { ...ctx, startIndex: Math.max(0, tlib.getFocus()) }) }],
  });
  return albumShelf;
}

// load album `index` of the library list (decode ONE track: the engine decodes whole files, the queue keeps a single resident track).
// `my` is the playback intent this load belongs to: a user action takes a fresh one, a silent adopt passes the current one, so any later action wins.
// A DIFFERENT record going onto the platter (every path ends here: carousel settle, cover tap, grid / list pick, search, a track row) is a record
// change on the stage (state.js 'changeRecord'): the arm parks, the old record lifts off and slides away, the new one is lowered onto the mat when
// it is decoded, and a Play asked meanwhile waits for it. A load that fails or is superseded by a non-load action still ends the wait: the record
// that is actually loaded (the old one, untouched by a failed load) is put back. A newer change makes an older ready stale (the stage ignores it).
async function loadAlbum(index, trackIndex = 0, my = newIntent()) {
  const a = albums[index];
  if (!a) return false;
  const change = stage && a.kind !== 'cd' && a.id !== state.albumId ? stage.changeRecord() : 0;
  try { return await loadAlbumNow(a, index, trackIndex, my); }
  finally { if (change) stage.recordReady(change); }
}
async function loadAlbumNow(a, index, trackIndex, my) {
  if (a.builtin) {
    stage.setDisplay({ loading: true });
    try {
      await state.engine.resume();
      if (my !== intent) return false;
      await loadTrack(synthesizeTrack(state.engine.sampleRate, 24), null, false, false, { id: a.id, meta: a });
    } finally { if (my === intent) stage.setDisplay({ loading: false, lit: true }); }
    state.cdAlbum = false;
    syncDisplay(); syncAlbumUI();
    return true;
  }
  const item = shelf[index];
  const trackObj = item && item.tracks[trackIndex];
  if (!trackObj) return false;
  const why = unsupportedReason(trackObj);
  if (why) { flash('UNSUPPORTED FORMAT'); toast(`Cannot play "${trackObj.title || 'this track'}": ${why}`, undefined, { tone: 'error' }); return false; }   // wma, ALAC, ...: say so instead of a generic decode error
  if (trackObj.unavailable) { flash('SERVER OFFLINE'); toast(SERVER_OFFLINE_TEXT, undefined, { tone: 'warn' }); return false; }   // a music server song while the server cannot be reached: say so, no decode attempt
  if (!trackObj.file) { flash('RE-LINK FILES'); toast(`"${trackObj.title || 'This track'}" needs its file back: tap Scan to re-link your music.`, undefined, { tone: 'warn' }); return false; }   // persisted metadata only: needs the file back (a user gesture)
  stage.setDisplay({ loading: true });
  try {
    await state.engine.resume();
    if (my !== intent) return false;
    const track = await loadFile(trackObj.file, state.engine.ctx, { allowWindowed: true, copy: false, durationSec: trackObj.durationSec });   // no second copy of a 100 MB decode: the engine packs its own
    if (my !== intent) return false;      // a newer action superseded this decode
    await loadTrack(track, queueFor(item, trackIndex), false, false, { id: item.id, meta: a });   // a failure leaves the old record, album and queue untouched
  } catch (err) {
    if (my !== intent) return false;
    console.error('album load failed', err);
    flash(err && err.tooLong ? 'TOO LONG TO LOAD' : 'CANNOT READ FILE');
    failToast(trackObj.title, err, trackObj);
    return false;
  } finally {
    if (my === intent) stage.setDisplay({ loading: false });
  }
  lsSet(LS.last, { id: item.id, index: trackIndex });
  syncDisplay(); syncAlbumUI();
  return true;
}

// An album the carousel settled on (a swipe, or tlib.focus() from search's "Open album") goes onto the platter, silently. A tape / station that is playing is
// left alone. R5-01: a CD case is adopted too (paused, in the CD player), so the record the carousel centres is always the one on the stage when you go back.
let focusAdoptTimer = 0;
let adoptingId = null;      // the album a silent adopt is decoding right now (a way back meanwhile does not start a second load of it)
function adoptFocus(index, my = intent) {
  const a = albums[index];
  if (my !== intent || !a || a.id === state.albumId || a.id === adoptingId || foreignPlaying()) return;   // a user action since the swipe settled wins over this silent adopt
  stage.dispatch({ type: 'stop', s: 0 });
  if (state.view === 'cd') state.cdPlaying = false;   // the record that was on stops, whichever player held it
  adoptingId = a.id;
  return loadAlbum(index, 0, my).then((ok) => {
    if (ok && a.kind === 'cd' && my === intent) { state.cdPlaying = false; syncCdLayer(); }   // in the CD player, paused: Play starts it
    return ok;
  }).finally(() => { if (adoptingId === a.id) adoptingId = null; });
}
let adoptPending = false;   // a swipe (or "Open in Records") is waiting out the debounce to put its album on
let libSwiped = false;      // the carousel was swiped since the library opened: its centre is the listener's choice
function adoptFocusSoon(index) { clearTimeout(focusAdoptTimer); const my = intent; adoptPending = true; focusAdoptTimer = setTimeout(() => { adoptPending = false; adoptFocus(index, my); }, 420); }
// The CD player shows exactly when a CD is the stage's record and the records library is not over it (data-lib keeps the library visible).
function syncCdLayer() {
  const page = el('pageAlbums');
  if (state.view === 'cd' && stage && stage.zoomTarget > 0.5) page.dataset.lib = '1';
  else if (state.view === 'cd') delete page.dataset.lib;
}
// R5-01: the user leaves the carousel by a way back (spreading the fingers, Ctrl+wheel, Esc, Back, the Records key): the album it centres goes on
// the stage now, not after the swipe's debounce, and a CD goes into the CD player. A tape or a station that is playing is left alone.
// Only a carousel the listener moved does this: opening Records over a Songs or Right now queue and spreading back leaves that queue alone.
function centreOnLeave() {
  const chose = libSwiped || adoptPending;
  clearTimeout(focusAdoptTimer); adoptPending = false; libSwiped = false;
  const i = tlib ? tlib.getFocus() : -1, a = albums[i];
  if (chose && a && !a.builtin && !foreignPlaying() && a.id !== state.albumId && a.id !== adoptingId) adoptFocus(i, newIntent());
  syncCdLayer();
}

function wireLibrary() {
  // tap a track in the library: zoom back in and play that track
  const playAlbumTrack = async (albumId, trackIndex) => {
    markPicked();
    const idx = indexOfAlbum(albumId);
    if (idx < 0) return;
    const a = albums[idx];
    stage.dispatch({ type: 'zoomTo', z: 0 });
    await state.engine.resume();
    if (a.kind === 'cd') {                       // CD cases open the CD view (src/cd.js) as before, not the platter
      delete el('pageAlbums').dataset.lib;
      const my = ++intent; state.jumping = false;
      if (await loadAlbum(idx, trackIndex, my) && my === intent) { state.cdPlaying = true; }
      return;
    }
    if (state.albumId === a.id && state.view === 'vinyl' && queueMatchesRow(state.queue, shelf[idx], trackIndex)) {   // already on the platter (and the queue still IS this row): just move the needle
      playTarget({ index: trackIndex, time: 0 }, { needle: true });
      return;
    }
    stage.dispatch({ type: 'stop', s: 0 });
    const my = ++intent; state.jumping = false;
    if (await loadAlbum(idx, trackIndex, my) && my === intent) {
      stage.setDisplay({ lit: true });
      if (a.builtin) stage.dispatch({ type: 'play', s: 0 });
      else playTarget({ index: trackIndex, time: 0 }, { needle: false });
    }
  };
  tlib.on('selectTrack', (albumId, trackIndex) => playAlbumTrack(albumId, trackIndex));
  // tap the centre cover: back to the player, and PLAY the album (UX review: a cover tap that only loaded read as broken, while row taps and search results play).
  // Settings > Playback > coverTap is the switch: 'open' restores "a cover tap only loads the album".
  tlib.on('tapCover', takeRecordOut = async (albumId) => {   // also a sleeve taken out of the record bin / card file (ensureAlbumShelf)
    const ai = indexOfAlbum(albumId);
    const a = albums[ai];
    if (coverTapPlays() && a && !a.builtin && !foreignPlaying()) {
      const same = state.albumId === a.id && state.queue;
      if (same && (state.view === 'cd' ? state.cdPlaying : (stage.player.playing || stage.player.starting))) { markPicked(); stage.dispatch({ type: 'zoomTo', z: 0 }); if (a.kind === 'cd') delete el('pageAlbums').dataset.lib; return; }   // already playing it: just back to the player
      if (same && state.view === 'vinyl' && a.kind !== 'cd' && !state.jumping) { markPicked(); stage.dispatch({ type: 'zoomTo', z: 0 }); await onToggle(); return; }   // paused mid-album: resume where it stopped
      if (same && state.view === 'cd' && a.kind === 'cd' && !state.jumping) { markPicked(); stage.dispatch({ type: 'zoomTo', z: 0 }); delete el('pageAlbums').dataset.lib; await state.engine.resume(); cdToggle(); return; }   // a paused (or just resumed) CD: play on from where it is, not from 0:00
      return playAlbumTrack(albumId, same ? state.queue.index : 0);
    }
    markPicked();
    stage.dispatch({ type: 'zoomTo', z: 0 });
    // The cover you tapped is the record you get, unless that would cut off a tape / station that is playing: leaving the library is then just a zoom back.
    if (a && !a.builtin && a.kind !== 'cd' && state.albumId !== a.id && !state.jumping && !foreignPlaying()) { stage.dispatch({ type: 'stop', s: 0 }); await loadAlbum(ai, 0); }
    if (a && a.kind === 'cd' && state.queue && state.queue.kind === 'cd') delete el('pageAlbums').dataset.lib;
    // the built-in demo record (an empty library): taking it out plays it, as a real cover does, never a silent zoom back to a still platter
    if (a && a.builtin && coverTapPlays() && !foreignPlaying() && state.albumId === TEST_PRESSING_ID && !(stage.player.playing || stage.player.starting)) await onToggle();
  });
  // swipe sideways: when the carousel settles on another album, load it (debounced: a fling past covers decodes nothing)
  tlib.on('focus', (index) => {
    pickHintOn = false; tlib.setPickHint(null);   // the user chose by swiping: the nudge has done its job
    libSwiped = true;
    adoptFocusSoon(index);                        // intent captured now: a row tap inside the debounce window bumps intent and must not be overridden
  });
  tlib.on('filter', (kind) => { view.kind = kind; rebuildAlbums(); });
  tlib.on('sort', (sort) => { view.sort = sort; rebuildAlbums(); });
  tlib.on('scan', () => scanLibrary());
  // one tap: the album in the library becomes a tape ("<Album> / <Artist>", side A then B), with Play / Edit / Undo in the snackbar
  // a track held on the sleeve's back or under the carousel: its menu (Play next, Add to queue, Add to a tape; R5-04)
  tlib.on('trackMenu', (albumId, i) => { const k = indexOfAlbum(albumId); const t = k >= 0 && shelf[k] ? shelf[k].tracks[i] : null; if (t && !albums[k].builtin) songMenuFor(t); });
  tlib.on('makeTape', (albumId) => { const it = shelf.find((a) => a.id === albumId); if (it && state.mixtapes) state.mixtapes.makeAlbumTape(it); });
  el('ttMakeTape').addEventListener('click', () => {
    const tracks = queueLibraryTracks(); if (!tracks.length || !state.mixtapes) return;
    const m = state.albumMeta;
    state.mixtapes.quickMake(tracks, m && !m.builtin ? { name: albumTapeNameOf(m.title, m.artist), tagline: m.artist || '' } : {});
  });
}

async function scanLibrary() {
  if (scanning) return;
  scanning = true;
  userScan = true;
  scanFromRecords = shell && shell.current === 'albums' && stage && stage.zoom > 0.5 ? { wasEmpty: !libHasAlbums() } : null;
  syncEmptyRecords();
  try {
    if (deviceLibrary.isAvailable()) {   // Android app: the toolbar's Scan means "scan the phone" (permission first, never a folder picker)
      const ph = deviceLibrary.status.get().phase;
      if (ph === 'blocked') await deviceLibrary.source.openSettings();
      else if (ph === 'needs-permission' || ph === 'denied') await deviceLibrary.allowAndScan();
      else await deviceLibrary.scan({ force: true });
      rebuildAlbums();
      return;      // the status subscription (onDeviceStatus) announces a finished scan
    }
    const pending = library.linkSummary?.needsRelink || 0;
    const onProgress = (done, total) => { flash(`SCANNING ${done}/${total}`); if (done % 25 === 0 || done === total) rebuildAlbums(); };
    if (pending) await library.relink(onProgress); else await library.scan(onProgress);
    rebuildAlbums();
    announceLibrary(true);
  } finally { scanning = false; userScan = false; syncDisplay(); syncEmptyRecords(); }
}

function installLibrary() {
  library = new LibraryManager();
  // The music server's songs from the last sync show at once (kept on this phone); one ping says whether they can play right now.
  serverLib = installServerLibrary(library);
  if (!deviceLibrary.isAvailable()) { let ts = 0; serverLib.source.onChange(() => { clearTimeout(ts); ts = setTimeout(() => { rebuildAlbums(); state.mixtapes?.refresh?.(); }, 400); }); }
  // Persisted library metadata (tags only, no audio) -> albums + mixtape refs resolve before any re-scan;
  // those tracks show "needs re-link" until then.
  setTimeout(scheduleLearn, 30000);   // learn my music while charging (Right now): first look 30 s + 20 s after start, then on every return to the app
  libReady = library.restore().then((n) => { libLoaded = true; if (n) { rebuildAlbums(); state.mixtapes?.refresh?.(); restoreLast(); announceLibrary(false); } else syncEmpty(); }).catch(() => { libLoaded = true; syncEmpty(); });
  rebuildAlbums();
  if (deviceLibrary.isAvailable()) {   // Android app only: device tracks stream into the same library; the card explains / asks / shows progress
    let t = 0;
    library.onChange(() => { clearTimeout(t); t = setTimeout(() => { rebuildAlbums(); state.mixtapes?.refresh?.(); }, 400); });
    installDeviceLibrary(library, { canAsk: () => !document.querySelector('.wt-overlay:not(.hidden), .search-ov:not(.hidden), .ed-ov, .mt-dialog') && !document.hidden }).then(() => { rebuildAlbums(); restoreLast(); }).catch(() => {});
    const host = document.createElement('div'); host.className = 'dv-host'; el('pageAlbums').appendChild(host);
    deviceLibrary.mountScanCard(host);
    deviceLibrary.status.subscribe(onDeviceStatus);
  }

  // Mixtapes: custom playlists (pure model in mixtape.js; this is wiring only).
  state.mixtapes = new MixtapeUI({
    toast: (t) => toast(t),
    getLibraryTracks: () => library.tracks,
    getQueueTracks: () => (state.queue && !state.radioOn ? state.queue.items.map((it) => ({ id: it.id })) : []),   // 'Quick mix' starts from what is queued
    goMixtapes: () => { try { shell.go('mixtapes', { close: true }); } catch { /* */ } },
    closeLibrary: () => { /* the player opens over the page; nothing to close */ },
    playFile: async (file) => {
      const my = newIntent();                // the tape's own song is a user action too: it supersedes an album decode still in flight, and the other way round
      await state.engine.resume();
      const track = await loadFile(file, state.engine.ctx, { allowWindowed: true, copy: false });
      if (my !== intent) throw new Error('superseded');
      await loadTrack(track, null, false, true, { id: null, meta: null });
      return track;
    },
    relink: () => library.relink(),
    scanMusic: async () => { await scanLibrary(); state.mixtapes?.refresh?.(); },   // the Mixtapes empty state and the editor's Add tab: the same scan as Albums (folder picker on the web, permission + scan on Android)
    // Cassette player hooks (src/mixtape-ui.js): real seek / pause / wind-mute / level meter.
    seekFrac: (frac) => {
      if (!(state.T > 0)) return;
      state.engine.seek(clamp(frac, 0, 0.99) * state.T * state.engine.sampleRate);
      state.reachedEnd = false;
    },
    setPaused: (on) => { if (!on && tapeResuming) return; state.braking = on; },   // R6-07: a tape put back paused keeps its brake while it loads
    muteBus: (on) => state.engine.setPlaying(!on && !state.radioOn),
    levelAt: (t, T) => {
      const e = state.envelope;
      return e && T > 0 ? e[Math.max(0, Math.min(e.length - 1, Math.floor((t / T) * e.length)))] : 0;
    },
    // Gapless hooks (queue.js model; AudioEngine.prepareNext/joinNext).
    decodeNext: async (file) => {
      const track = await loadFile(file, state.engine.ctx, { copy: false });
      const [L, R] = track.channels;
      track.nch = track.channels.length;
      track.envelope = computeEnvelope((i) => (R ? (L[i] + R[i]) * 0.5 : L[i]), track.frames, 1024); // off the join path
      return track;
    },
    prepareNext: (track) => state.engine.prepareNext(track.channels, track.frames),
    joinNext: (fadeSec) => state.engine.joinNext({ fadeSec }),
    dropNext: () => state.engine.dropNext(),
    adoptTrack: (track) => {
      // The engine already switched decks; mirror loadTrack()'s non-engine state.
      state.vinylOwned = false;
      state.track = { frames: track.frames, name: track.name, channels: null, nch: track.nch };
      state.frames = track.frames;
      state.T = track.frames / state.engine.sampleRate;
      state.envelope = track.envelope;
      state.reachedEnd = false;
      state.stationLeftover = false;
      refreshRecord();
    },
  });
  state.mixtapes.mount(el('mtList'), el('mtNew'), el('mtImport'));

  // ── the shell ──
  shell = createShell({
    onSearch: (where) => openSearch(where),
    isPageGestureLive: () => state.touchingPlatter || state.seeking || (stage && stage.isGestureLive()),
    onSection: (id) => { el('shell').dataset.section = id; },
    hooks: {
      library: {
        mount(host) {
          const home = mountStacks(host.querySelector('#stacksHost'), {
            records: () => albums,
            recordArt: (a) => albumArt(a, 'tile'),
            tapes: () => (state.mixtapes && state.mixtapes.list ? state.mixtapes.list : []).map((m) => ({ cfg: cassetteCfg(m), name: m.cfg && m.cfg.text && m.cfg.text.title })),
            tapeArt: (t) => makeJacket({ cfg: t.cfg, name: t.name }),
            songCount: () => (library && library.tracks ? library.tracks.length : 0),
            songs: () => (library && library.tracks ? library.tracks.slice(0, 3) : []),
            // the Songs stack's top card: what is playing now, or the last song played (R3-11). Now: a record, a CD or a tape that is sounding
            // (sleepIsPlaying: a CD plays without the platter turning); a station is not this song
            playing: () => { const s = lyricsSong(); return s && s.track && s.track.title ? { track: s.track, now: !(radio && radio.station) && sleepIsPlaying() } : null; },
            // Records opens the records carousel (the browse screen), not the bare player; the others open their section
            go: (id) => { if (id === 'albums') { shell.go('albums'); if (stage && stage.zoom < 0.5) openLibrary(); } else shell.go(id); },
            // the one action of an empty Library: find the music (the same scan as the turntable's empty card)
            scanLabel: deviceLibrary.isAvailable() ? 'Scan my music' : 'Choose music folder',
            scan: () => { userScan = true; scanLibrary(); },   // inside the tap: the folder picker needs that gesture
          });
          return { onShow: () => home.refresh() };
        },
      },
      albums: { onShow: () => { stage.resize(); stage.kick(); } },
      songs: {
        // Lazy: the arc + list code is fetched on the first visit (src/songs/songs-view.js, songs-arc.js; docs/SONGS.md).
        async mount(host) {
          const { mountSongs } = await import('./songs/songs-view.js');
          songsUI = mountSongs(host.querySelector('#songsHost'), {
            getTracks: () => library.tracks,
            subscribe: (fn) => library.onChange(fn),
            playFrom: async (tracks, info) => {
              const ok = await playOrdered(tracks, { name: 'Songs' });
              if (ok && info && info.truncated) toast(`Playing from here · the next ${tracks.length} songs are queued`);
              return ok;
            },
            mixtapes: () => state.mixtapes,
            songMenu: (t) => songMenuFor(t),   // a song's More key / long press: Play next, Add to queue, Add to a tape (R5-04)
            toast: (t) => toast(t),
            nowPlayingId: () => (state.queue && state.queue.items[state.queue.index] ? state.queue.items[state.queue.index].id : ''),
            scanNow: async () => { userScan = true; await scanLibrary(); },
            rightNow: () => playRightNow(),
            allows: allowsGesture,
            buzz: (ms) => { if (settings.store.get('haptics')) buzz(ms); },   // the arc passing a value: a light detent
          });
          return { onShow: () => songsUI.onShow(), onHide: () => songsUI.onHide() };
        },
      },
      mixtapes: { onShow: () => state.mixtapes.refresh() },
      radio: {
        // Lazy: the radio code is fetched here, on the first visit. The session lives on after the user leaves the section.
        async mount(host) {
          const { RadioUI } = await import('./radio-player.js');
          radio = new RadioUI({
            onPlay: () => { newIntent(); },   // the tap is the intent (not the show's first song load, which would also supersede a tape the user opened a moment after the tap)
            onActive: (on) => { state.radioOn = on; state.engine.setPlaying(!on); if (on) { newIntent(); parkTapeUnderStation(); } },   // a station and a tape never share the engine
            libraryEmpty: () => !!libLoaded && !libHasAlbums(),   // offline shows need songs: say so on the card instead of starting an empty session
            openAlbums: () => { try { shell.go('albums', { close: true }); openLibrary(); } catch { /* */ } },   // 'Open Records' (R2-11): the records library, where the one Scan key is
            openRadioSettings: () => openSettingsGroup('radio'),   // "Set up a writer" / "Add your city": Settings > Radio, opened
            aiHost: makeAiHost(library), // You Radio (src/radio/offline) plays your library through this engine
            buzz: (ms) => { if (settings.store.get('haptics')) buzz(ms); },   // the tuner settling on a station: a light tick
          });
          radio.mount(host.querySelector('#paneRadio'));
          if (radioResume && radio.tuner) { const st = radioResume; setTimeout(() => { if (radio.tuner && !radio.station) radio.tuner.tuneTo(`${st.type}|${st.id}`, { animate: false }); }, 0); }   // R6-07: the last station, tuned in and off air
          foreignPlaybackHook = () => { radio.foreignPlayback(); if (state.radioOn) radio.stop(); };   // a streamed station has its own <audio> and mutes the bus: the user's own track ends it (else the record plays silently under a live station)
          return { onShow: () => radio.activate(), onHide: () => radio.deactivate() };
        },
      },
      booth: {
        // Lazy: Workstream X's FX component (src/shell/booth.js has the one-line mount point). deps are what it can use of the app.
        // The Booth works on the record on the platter, but entering it never starts it (R4-05): a stopped record shows a Play key there.
        async mount(host) {
          const c = (await mountBooth(host.querySelector('#boothHost'), boothDeps())) || {};
          return { ...c, onShow() { boothShown(); c.onShow && c.onShow(); } };
        },
        onShow: () => boothShown(),
      },
      settings: {
        // Lazy: src/settings/page.js is fetched on the first visit. Deps are what the page needs of the app (docs/SETTINGS.md).
        async mount(host) {
          const { mountSettings } = await import('./settings/page.js');
          const dev = await import('./device/index.js').catch(() => null);
          await Promise.all([loadRadioStore(), loadFxPersist()]).catch(() => {});
          const lib = dev && dev.deviceLibrary;
          const page = mountSettings(host.querySelector('#settingsHost'), settingsDeps(lib));
          return { onShow: () => page.onShow(), onHide: () => page.onHide() };
        },
      },
    },
  });
  mountLyricsKeys();        // the lyrics key in every section header (before the lock key, which stays last)
  deviceMode.mountKeys();   // the lock key goes into every section header the shell just built
  el('shell').dataset.section = shell.current;
  setInterval(refreshNowPlaying, 500);
}

// ── Lyrics and Karaoke (src/lyrics/) ──────────────────────────────────────────────────────────────────────────────────────────
// A key in every section header opens the Lyrics sheet for whatever song the engine plays (album, CD or mixtape). The sheet, the
// provider and the vocal cut load on the first tap (nothing on the boot path). Lyrics follow the engine position, so a scratch or a
// reverse spin moves them with the music.
// a microphone (lyrics and karaoke): the old lines-and-note glyph is the one every player uses for the queue, and Up next now has its own key
// R9-10: the lyrics key is a speech bubble with a note in it (sung words), never a microphone: a microphone reads as voice search,
// recording or calling in (the radio's Call in), and the Up next key beside it is lines with a play mark, so lines alone would read as it too.
const LYRICS_ICON = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M4.5 4h15A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5H10.5L6 20.5V17H4.5A1.5 1.5 0 0 1 3 15.5v-10A1.5 1.5 0 0 1 4.5 4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="10.4" cy="12.6" r="1.9" fill="currentColor"/><path d="M12.3 12.6V7.2l3.4 1.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let lyricsPanel = null, lyricsLoading = null, vocalCut = null;
function libraryTrackFor(id, file) {
  const all = (library && library.tracks) || [];
  if (id != null) { const t = all.find((x) => x.id === id); if (t) return t; }
  if (file) { const t = all.find((x) => x.file === file); if (t) return t; }
  return null;
}
// the song the engine plays right now, for the lyrics sheet: { key, track, timeSec, canSeek } | null
function lyricsSong() {
  if (!state.engine || !state.track) return null;
  const timeSec = state.engine.position / state.engine.sampleRate;
  const p = state.mixtapes && state.mixtapes.play;
  if (engineOwner() === 'mixtape' && p && p.idx >= 0) {
    const file = p.files[p.idx];
    const lt = libraryTrackFor(null, file);
    const ref = p.mix && p.mix.tracks && p.mix.tracks[p.idx];
    const track = lt || { id: null, file, title: (ref && ref.title) || '', artist: (ref && ref.artist) || '', durationSec: state.T };
    return { key: `m:${p.mix.id}:${p.idx}:${track.id || track.title}`, track, timeSec, canSeek: false };
  }
  if (engineOwner() || !state.vinylOwned) return null;   // a station owns the engine
  const q = state.queue, it = q && q.items[q.index];
  if (!it) return null;
  const lt = libraryTrackFor(it.id, it.file);
  const track = lt ? { ...lt, durationSec: lt.durationSec || state.T } : { id: it.id, file: it.file, title: it.title, artist: it.artist, album: (state.albumMeta && state.albumMeta.title) || '', durationSec: state.T };
  return { key: `a:${it.id || it.title}`, track, timeSec, canSeek: !state.jumping };
}
// what plays when it is not a song the sheet can look lyrics up for: the sheet names it rather than saying "Nothing playing" (R7-07)
function lyricsNowPlaying() {
  const oi = ownerInfo();
  if (oi && oi.own === 'radio') return { key: 'radio:' + oi.title, title: oi.title, sub: 'Radio', note: "A station's songs come without lyrics." };
  if (!state.track) return null;
  if (state.albumId === TEST_PRESSING_ID || (state.albumMeta && state.albumMeta.builtin)) return { key: 'demo', title: 'Demo record', sub: 'Built-in demo sound', note: 'No lyrics for the demo record. Play one of your songs to see its lyrics.' };
  return null;
}
async function openLyrics(o = {}) {
  if (!lyricsPanel) {
    lyricsLoading = lyricsLoading || Promise.all([import('./lyrics/panel.js'), import('./lyrics/provider.js'), import('./lyrics/vocal-cut.js'), import('./tags.js')]).then(([P, V, C, T]) => {
      const cache = V.createLyricsCache();
      const find = (track) => V.findLyrics(track, {
        cache,
        readTagLyrics: (file) => T.readFileLyrics(file),
        sidecar: (t) => (library && library.lrcFor ? library.lrcFor(t) : null),
        readText: (f) => f.text(),
        online: () => (typeof navigator === 'undefined' || navigator.onLine !== false),
        allowOnline: () => settings.store.get('lyrics.online') !== false,
        fetchOnline: (t) => V.fetchLrclib(t),
      });
      const vocals = {
        set: (a) => {
          if (!state.engine || !state.engine.ctx) return;
          if (!vocalCut && a > 0) vocalCut = C.createVocalCut(state.engine.ctx, state.engine.deckBus, state.engine.musicBus);
          if (vocalCut) vocalCut.set(a);
        },
        canCut: () => (state.track && state.track.nch === 1 ? "This song is mono, so its vocals can't be taken out." : ''),
      };
      lyricsPanel = P.createLyricsPanel({
        getSong: lyricsSong,
        nowPlaying: lyricsNowPlaying,
        seek: (t) => { const q = state.queue; if (q) goTo({ index: q.index, time: Math.max(0, Math.min(t, state.T - 0.5)) }, false); },
        find, vocals,
        // R6-08: the sheet's own Previous / Play-Pause / Next, acting on whatever the engine plays (a record, a CD or a tape), as the mini bar does
        transport: {
          source: () => (engineOwner() === 'mixtape' ? 'mixtape' : 'album'),
          available: () => !!state.track && engineOwner() !== 'radio' && !state.radioOn,   // a record, a CD or a tape is loaded (a station has its own Stop)
          playing() { if (engineOwner() === 'mixtape') { const p = state.mixtapes && state.mixtapes.play; return !!(p && !p.paused && !p.ended); } return state.view === 'cd' ? !!state.cdPlaying : !!(stage.player.playing || stage.player.starting); },
          toggle() { return miniActions.toggle(this.source()); },
          prev() { return miniActions.prev(this.source()); },
          next() { return miniActions.next(this.source()); },
        },
        reduced: () => document.body.dataset.reduceMotion === '1' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches),
      });
      return lyricsPanel;
    });
    await lyricsLoading;
  }
  lyricsPanel.open(o);
}
function mountLyricsKeys() {
  for (const actions of document.querySelectorAll('.page-head .page-actions')) {
    if (actions.querySelector('.ly-key')) continue;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ly-key'; b.setAttribute('aria-label', 'Lyrics'); b.title = 'Lyrics and karaoke';
    b.dataset.lockOk = '1';
    b.innerHTML = LYRICS_ICON;
    b.addEventListener('click', () => { openLyrics().catch((e) => { console.error('lyrics failed', e); toast('Could not open the lyrics just now.', undefined, { tone: 'warn' }); }); });
    actions.prepend(b);
  }
}

// A streamed station takes the engine from a tape that was playing: release the tape's UI AND park its engine track in the runout groove.
// Merely muting it left the song running silently, and the station's Stop (setPlaying(true)) then brought it back as ghost audio.
function parkTapeUnderStation() {
  const p = state.mixtapes && state.mixtapes.play;
  const hadTape = !!(p && !p.ended);
  try { state.mixtapes && state.mixtapes.releaseEngine(); } catch { /* */ }
  if (!hadTape) return;
  try { state.engine.dropNext(); state.engine.setRate(0); state.engine.seek(Math.max(0, state.frames - 2)); } catch { /* */ }
  state.stationLeftover = true;
}

function boothShown() {
  // Opening the Booth never starts playback (R4-05): a surprise sound in a quiet room. If the platter still holds the demo while the library has real
  // albums, the focused album goes on the platter STOPPED (the same silent adopt the shelf does); the Booth then says the record is stopped and offers Play.
  const pl = stage.player;
  if (pl.playing || pl.starting || !state.vinylOwned || engineOwner() || state.view !== 'vinyl') return;
  if (!libLoaded || platterIsDemo()) scheduleAdopt();
}

// the last album the player had, put back on the carousel after a restart (files need re-linking before it can play)
function restoreLast() {
  const last = lsGet(LS.last);
  if (!last || !last.id) return;
  const i = indexOfAlbum(last.id);
  if (i >= 0) tlib.focus(i, { animate: false });
}

// ── Drawer footer: walkthrough, mode, theme ────────────────────────────────────────
let walkthrough = null;
function installToolbar() {
  walkthrough = new Walkthrough({
    scanLabel: deviceLibrary.isAvailable() ? 'Scan my music' : 'Choose music folder',
    hasMusic: () => libHasAlbums(),
    onScan: () => { try { shell.go('albums', { close: true }); } catch { /* */ } userScan = true; scanLibrary(); },   // inside the tap that pressed the button: the folder picker needs that gesture
  });

  // Show walkthrough on first run.
  walkthrough.showIfFirstRun();
  el('btnWalkthrough').addEventListener('click', () => { shell?.close(); walkthrough.show(0); });

  // The theme capsule and the turntable dials setting: installSettingsAndSearch() below.
}


// ── Custom theme: JSON paste → mandatory verbatim preview → Apply ───────────
// Independent of the dark/light toggle above (installToolbar): a custom
// theme supplies ITS OWN light and dark color sets, and the toggle just
// decides which of those (or which of the built-in pair) is currently shown.

// Re-applies whichever theme is active — the stored custom one, or none (the
// built-in default) — for the given mode ('dark'|'light'). Called at boot and
// every time the dark/light toggle flips, so a custom theme's own light/dark
// pair tracks that toggle exactly like the built-in colors do.

function installCustomTheme() {
  const overlay = el('themeOverlay');
  const stepEdit = el('themeStepEdit');
  const stepPreview = el('themeStepPreview');
  const input = el('themeInput');
  const previewText = el('themePreviewText');
  const errorBox = el('themeError');
  const okBox = el('themeOk');
  const applyBtn = el('themeApplyBtn');

  // The last successfully parsed theme from the CURRENT preview screen, or
  // null. Apply only ever commits this — never re-parses on click — so
  // there's no window where a malformed paste could sneak through.
  let pendingParsed = null;
  let releaseTrap = () => {};   // the focus trap of the open overlay (Tab stays inside, Escape closes, focus returns to the opener)

  function refreshStatus() { settings.customThemeChanged(); }   // re-applies the palette and repaints the Settings page

  function showEdit() {
    stepPreview.classList.add('hidden');
    stepEdit.classList.remove('hidden');
  }

  function showPreview() {
    // The preview renders the EXACT textarea text back, byte-for-byte —
    // via .textContent (never innerHTML, never reformatted/pretty-printed),
    // so the user sees precisely what they typed before anything can apply.
    const raw = input.value;
    previewText.textContent = raw;

    const result = parseTheme(raw);
    pendingParsed = result.ok ? result.theme : null;

    if (result.ok) {
      errorBox.classList.add('hidden');
      okBox.classList.remove('hidden');
      okBox.textContent = `Looks good — "${result.theme.name}". Apply to use it.`;
      applyBtn.disabled = false;
    } else {
      okBox.classList.add('hidden');
      errorBox.classList.remove('hidden');
      errorBox.textContent = result.error;
      applyBtn.disabled = true; // malformed input can never be applied
    }

    stepEdit.classList.add('hidden');
    stepPreview.classList.remove('hidden');
  }

  function openOverlay() {
    // Re-opening pre-fills the currently active custom theme's JSON (if any)
    // rather than starting blank, so tweaking one is easy.
    const stored = loadStoredTheme();
    input.value = stored ? JSON.stringify(stored, null, 2) : '';
    pendingParsed = null;
    showEdit();
    overlay.classList.remove('hidden');
    releaseTrap();
    releaseTrap = trapFocus(overlay.querySelector('.theme-card'), { initial: input, onEscape: closeOverlay });
  }

  function closeOverlay() {
    overlay.classList.add('hidden');
    releaseTrap(); releaseTrap = () => {};
  }

  customThemeApi.open = openOverlay;   // the Settings page's "Import JSON..." button

  el('themePreviewBtn').addEventListener('click', showPreview);
  el('themeBack').addEventListener('click', showEdit);
  el('themeCancel1').addEventListener('click', closeOverlay);   // Cancel/back discards — nothing was ever applied.
  el('themeCancel2').addEventListener('click', closeOverlay);
  el('themeX1').addEventListener('click', closeOverlay);
  el('themeX2').addEventListener('click', showEdit);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeOverlay(); });

  el('themeResetDefault').addEventListener('click', () => {
    clearStoredTheme();
    clearThemeVars();
    refreshStatus();
    closeOverlay();
  });

  applyBtn.addEventListener('click', () => {
    if (!pendingParsed) return; // guard: never apply a malformed theme
    storeTheme(pendingParsed);
    refreshStatus();   // applies it for the current light/dark mode (src/settings/wire.js)
    closeOverlay();
  });

  refreshStatus();
}

// Stamp which build this is, so a stale/cached APK download is obvious at a
// glance. The SHA is injected into the <meta> at CI build time; in local dev
// the placeholder is left untouched and we just say "dev".
function showBuildId() {
  const meta = document.querySelector('meta[name="build-id"]');
  const raw = meta?.getAttribute('content') || '';
  const id = (!raw || raw.includes('BUILD_ID')) ? 'dev' : raw;
  const node = el('buildId');
  if (node) node.textContent = 'build: ' + id;
}



// What the Booth (FX) component may use of the app. `blocked()` is the reason the engine is owned by a radio or mixtape session
// (null when free); the component shows a plain message and stays disabled while it is set.
function boothDeps() {
  const pl = () => (stage ? stage.player : null);
  // The Booth's big pad scratches the record on the platter (R4-03): the finger's turn drives the platter physics exactly as a finger on the
  // Turntable does (touchingPlatter + fingerOmega). The frame loop only overwrites fingerOmega from the Turntable's own pointer
  // (stage.scratchAngle() is null otherwise), so the Booth feeds it once a frame while it holds the record.
  let scr = null;
  const scratch = {
    begin(angle) {
      if (state.view !== 'vinyl' || !state.track || engineOwner()) return false;
      state.engine.resume(); state.touchingPlatter = true; state.fingerOmega = 0; state.prevFingerAngle = angle;
      scr = { a: angle, t: performance.now() };
      return true;
    },
    move(angle) {   // once a frame while held (a resting finger reads 0 and the record stops under it)
      if (!scr || !state.touchingPlatter) return;
      const now = performance.now(), dt = clamp((now - scr.t) / 1000, 0.001, 0.05);
      state.fingerOmega = clamp(angleDelta(scr.a, angle) / dt, -40, 40);
      state.prevFingerAngle = angle; scr = { a: angle, t: now };
    },
    end() { if (!scr) return; scr = null; state.touchingPlatter = false; state.fingerOmega = 0; },   // the motor reclaims, as on the Turntable
  };
  return {
    engine: state.engine,
    storage: (() => { try { return window.localStorage; } catch { return null; } })(),
    // Blend scratch needs a vinyl record on the platter (a CD has none): read live, so a record put on after the Booth opened turns it on
    hasPlatter: () => state.view === 'vinyl' && !!state.track && !engineOwner(),
    // Play / Pause on the deck strip and the stopped plate: only ever the listener's own press (the Booth never starts anything by itself)
    play: async () => {
      if (state.view === 'cd') { await state.engine.resume(); cdToggle(); return; }
      await onToggle();
    },
    host: {
      getTrack: () => state.track,
      nominalRate: () => rateFromOmega(omegaNominal(state.rpm), REFERENCE_RPM),
      omegaNominal: () => omegaNominal(state.rpm),
      sampleRate: () => state.engine.sampleRate,
      blocked: () => engineOwner(),
      envelope: () => (state.track ? state.envelope || null : null),
      hasRecord: () => !!state.track,
      view: () => state.view,
      scratch,
      // the deck strip: what is on the platter / CD player right now (null when nothing is loaded)
      nowPlaying: () => {
        if (!state.track) return null;
        const q = state.queue, cd = state.view === 'cd';
        const it = q && q.items && q.items[q.index];
        const p = pl();
        return { title: (it && it.title) || state.track.name || 'Untitled', sub: q && q.items ? `track ${q.index + 1} of ${q.items.length}` : '', kind: cd ? 'cd' : 'vinyl', rpm: cd ? 0 : state.rpm,
          playing: cd ? !!state.cdPlaying : !!(p && (p.playing || p.starting)),
          busy: !!(state.jumping || (stage && stage.swap)) };   // between songs (a record being changed, a track loading): not 'stopped'
      },
    },
    blocked: () => engineOwner(),
    goto: (id) => { if (shell) { shell.go(id, { close: true }); shell.ensure(id); } },
    haptic: (ms) => buzz(ms, { enabled: !!settings.store.get('haptics') }),
  };
}

const radioPhase = () => { try { return radio && radio.session && radio.session.state ? radio.session.state.phase : null; } catch { return null; } };
// Which radio / mixtape session owns the engine right now, or null.
function engineOwner() {
  if (radio && radio.station && radioPhase() !== 'error') return 'radio';   // a station that failed owns nothing (Booth, albums and tapes work again)
  const p = state.mixtapes && state.mixtapes.play;
  if (p && !p.ended) return 'mixtape';
  return null;
}

// The now-playing mini bar: whatever plays from any source, on every section but its own. Radio gets Stop; albums and mixtapes get
// play / pause and next. A source paused FROM the bar stays on it (miniHold) so it can be resumed from there.
// CD Play / Pause. Play on a disc that already ran out starts it again from track 1 (like Play on a finished vinyl record).
function cdToggle() {
  if (state.cdPlaying) { state.cdPlaying = false; return; }
  if (state.reachedEnd) { state.reachedEnd = false; state.cdPlaying = true; goTo({ index: 0, time: 0 }, false); return; }
  state.cdPlaying = true;
}
let miniHold = null;
const miniActions = {
  stop: () => radio && radio.stop(),
  show(source) { if (source === 'album' && stage && stage.zoom > 0.5) closeLibrary(); },   // the bar over the records library: a tap goes back to the player (R2-04)
  queue(source) { if (source === 'album') openUpNext(); },   // the bar's Up next key (R5-04)
  async toggle(source) {
    try {
      if (source === 'album') {
        await state.engine.resume();
        const playing = state.view === 'cd' ? state.cdPlaying : (stage.player.playing || stage.player.starting);
        miniHold = playing ? 'album' : null;
        if (state.view === 'cd') cdToggle();
        else stage.dispatch(playing ? { type: 'toggle', s: currentS(state.engine.position / state.engine.sampleRate) } : { type: 'toggle' });   // Pause freezes at the playhead (s), like the Stop key
      } else if (source === 'mixtape' && state.mixtapes) {
        const p = state.mixtapes.play;
        miniHold = p && !p.paused ? 'mixtape' : null;
        await Promise.resolve(state.mixtapes.togglePlayback()).catch((err) => console.warn('mini bar tape toggle failed', err));
      }
    } catch (err) { console.warn('mini bar toggle failed', err); }
    refreshNowPlaying();
  },
  async prev(source) {   // media-button / notification Previous
    try {
      if (source === 'album') { await state.engine.resume(); stepTrack(-1); }
      else if (source === 'mixtape' && state.mixtapes && state.mixtapes.play) state.mixtapes.prevSong();
    } catch (err) { console.warn('previous failed', err); }
    refreshNowPlaying();
  },
  async seek(source, sec) {   // the notification / lock-screen seek bar: an album seeks within the track that is on the platter
    try {
      if (source !== 'album' || !state.queue || !(state.T > 0)) return;
      await state.engine.resume();
      goTo({ index: state.queue.index, time: clamp(sec, 0, Math.max(0, state.T - 0.5)) }, false);
    } catch (err) { console.warn('seek failed', err); }
    refreshNowPlaying();
  },
  async next(source) {
    try {
      if (source === 'album') { await state.engine.resume(); stepTrack(1); }
      else if (source === 'mixtape' && state.mixtapes && state.mixtapes.play) state.mixtapes.nextSong();
    } catch (err) { console.warn('mini bar next failed', err); }
    refreshNowPlaying();
  },
};
// artist / album for the notification and the lock screen (the mini bar's own text stays as is)
function mediaMeta(source) {
  if (source === 'album') { const q = state.queue, it = q && q.items[q.index], m = state.albumMeta || (q && q.albumId == null ? nowRecord().album : null); return { artist: (it && it.artist) || (m && m.artist) || '', album: (m && m.title) || '', artworkUrl: (m && !m.builtin && m.coverUrl) || '' }; }
  if (source === 'mixtape') { const p = state.mixtapes && state.mixtapes.play; return { artist: 'Mixtape', album: (p && p.mix && p.mix.name) || '' }; }
  return { artist: 'Radio', album: '' };
}
const modeSuffix = () => { const m = playMode(); return (m.shuffle ? ' · shuffle' : '') + (m.repeat === 'all' ? ' · repeat all' : m.repeat === 'one' ? ' · repeat one' : ''); };   // surfaced on the mini bar's sub line
// playhead for the notification / lock-screen seek bar (an album can seek; a tape shows its position only; radio has none)
function mediaPosition(source) {
  if (source === 'radio' || !state.track || !(state.T > 0)) return null;
  return { positionSec: state.engine.position / state.engine.sampleRate, durationSec: state.T, seekable: source === 'album' };
}
function refreshNowPlaying() {
  if (!shell) return;
  const src = {};
  if (radio && radio.station) {
    const ph = radio.session?.state?.phase;
    src.radio = { title: radio.station.name, sub: ph === 'playing' ? 'Radio · on air' : ph === 'error' ? 'Radio · could not play' : 'Radio · connecting', playing: ph !== 'error', provenance: radio.provenance ? radio.provenance() : 'cloud' };   // an error is not "on air": the bar's dot goes grey; the mark is radium for an on-phone show, alien off it
  }
  const p = state.mixtapes && state.mixtapes.play;
  if (p && !p.ended && !p.paused) src.mixtape = { title: p.mix.name || 'Mixtape', sub: `Mixtape · ${Math.max(1, p.idx + 1)} of ${p.files.length}`, playing: true, canNext: p.idx + 1 < p.files.length, canPrev: true };
  const q = state.queue;
  if (q && !state.radioOn && (state.view === 'cd' ? state.cdPlaying : (stage.player.playing && state.vinylOwned))) {
    src.album = { title: q.items[q.index].title || (state.track && state.track.name) || 'Album', sub: `${isRightNowQueue() ? 'Right now' : q.kind === 'cd' ? 'CD' : 'Vinyl'} · ${q.index + 1} of ${q.items.length}${modeSuffix()}`, playing: true, canNext: q.index + 1 < q.items.length || playMode().repeat !== 'off' || (playMode().shuffle && q.items.length > 1) || siblingDiscOf(1) >= 0, canPrev: true };
  }
  if (p && !p.ended && p.paused && !state.mixtapes.playerOpen && !miniHold) miniHold = 'mixtape';   // a paused tape whose player was closed stays on the mini bar, resumable
  if (miniHold && (src.radio || src[miniHold])) miniHold = null;          // something is playing again: no hold needed
  if (miniHold === 'mixtape' && p && !p.ended && !src.mixtape) src.mixtape = { title: p.mix.name || 'Mixtape', sub: `Mixtape · paused · ${Math.max(1, p.idx + 1)} of ${p.files.length}`, playing: false, canNext: false };
  else if (miniHold === 'album' && q && !src.album) src.album = { title: q.items[q.index].title || (state.track && state.track.name) || 'Album', sub: `${q.kind === 'cd' ? 'CD' : 'Vinyl'} · paused · ${q.index + 1} of ${q.items.length}`, playing: false, canNext: false };
  else if (miniHold && !src[miniHold]) miniHold = null;
  shell.setNowPlaying(src, miniActions);
  if (songsUI) songsUI.markPlaying(src.album && src.album.playing && state.queue && !state.radioOn ? (state.queue.items[state.queue.index] || {}).id || '' : '');
  bg && bg.sync(src);     // the notification / lock screen / mediaSession follow the same picture
  widgets && widgets.changed();
  if (deviceMode) { const n = src.radio || (src.mixtape && src.mixtape.playing ? src.mixtape : null) || (src.album && src.album.playing ? src.album : null); deviceMode.setNowPlaying({ title: n ? n.title : '', playing: !!n }); }
}

// ── You Radio host port (src/radio/offline/station-session.js) ────────────────
// The offline AI station plays the user's library through THIS engine (gapless prepareNext/joinNext, same as
// mixtapes) and ducks the music bus under live speech. All logic lives in src/radio/offline; this is glue only.
function makeAiHost(library) {
  const eng = () => state.engine;
  return {
    getTracks: () => library.tracks,
    busParam: () => eng().musicBus.gain,
    audioNow: () => eng().ctx.currentTime,
    audioContext: () => eng().ctx,               // a caller's clip (src/radio/call) is decoded and played on the app's own context
    owner: () => engineGate.token(),
    cancelPending: () => { engineGate.bump(); }, // halt(): a decode still in flight must not install its song afterwards
    async load(libTrack) {
      const tok = engineGate.token();
      await eng().resume();
      const track = await loadFile(libTrack.file, eng().ctx, { copy: false, durationSec: libTrack.durationSec });
      engineGate.check(tok);
      const bytes = track.frames * track.channels.length * 4;
      await loadTrack(track, null, true);         // releases a tape that was playing (a station and a tape never share the engine)
      return { durationSec: state.T, envelope: state.envelope, bytes };
    },
    async decodeNext(libTrack) {
      const tok = engineGate.token();
      const track = await loadFile(libTrack.file, eng().ctx, { copy: false, durationSec: libTrack.durationSec });
      engineGate.check(tok);
      const [L, R] = track.channels;
      const envelope = computeEnvelope((i) => (R ? (L[i] + R[i]) * 0.5 : L[i]), track.frames, 1024);
      return { track, tok, envelope, name: track.name, frames: track.frames, durationSec: track.frames / eng().sampleRate, bytes: track.frames * track.channels.length * 4 };
    },
    async prepareNext(h) { engineGate.check(h.tok); await eng().prepareNext(h.track.channels, h.track.frames); h.track.channels = null; }, // the engine copied the PCM
    joinNext: (fadeSec) => eng().joinNext({ fadeSec }),
    dropNext: () => eng().dropNext(),
    adopt(h) { // the engine already switched decks; mirror loadTrack()'s non-engine state
      state.track = { frames: h.frames, name: h.name, channels: null };
      state.frames = h.frames;
      state.T = h.frames / eng().sampleRate;
      state.envelope = h.envelope;
      state.reachedEnd = false;
      state.vinylOwned = false;
      state.stationLeftover = true;
      refreshRecord();
    },
    position: () => ({ t: eng().position / eng().sampleRate, T: state.T }),
    async halt() { // stop = the needle rests in the runout groove; the vinyl bus stays alive for the next record
      if (!state.stationLeftover) return;   // the deck now holds the user's record / tape (loadTrack already replaced the show's song): leave it alone
      eng().dropNext();
      eng().seek(Math.max(0, state.frames - 2));
    },
  };
}

boot().catch((err) => {
  document.getElementById('latency').textContent = 'boot error: ' + err.message;
  console.error(err);
});
