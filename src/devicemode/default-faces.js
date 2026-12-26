// default-faces.js — the shipped lock faces for the shell sections (docs/DEVICE_MODE.md "What is frozen per section"). Selectors target the
// DOM as of this commit; controls added later should carry `data-lock-ok` instead of editing this list. Section authors may also call
// registerLockFace() themselves from their own mount code: a later registration replaces the default.
import { registerLockFace } from './faces.js';

export const DEFAULT_FACES = Object.freeze({
  albums: {
    // Live: Play/Stop, 33/45/78 + -/+ speed, the stage's Previous / Next keys, prev/next (Tracks and options / CD view keys) and the lock key.
    // Frozen (`data-lock-surface`, and every stage / library entry point asks allowsGesture): the disc scratch and the palm-brake hold on the label,
    // the tonearm dimple drag / seek / flick and the seek bar, pinch and Ctrl+wheel zoom, the coverflow swipe, cover and track-row taps, the library chips, the header
    // chips (search, Tracks and options), the dot-display toggle, the drawer / hamburger, Space (brake) and Esc (zoom in).
    buttons: ['#tt-playBtn', '#tt-b78', '#tt-b33', '#tt-b45', '#tt-bm', '#tt-bp', '#tt-prev', '#tt-next', '#btnPrevTrk', '#btnNextTrk', '#cdPrev', '#cdPlay', '#cdNext', '#rpmSlider'],
    aodText: ['#cdTitle'],
    notes: 'Play, Stop and speed keys work.',
  },
  library: {
    // The Library home (the stacks) only navigates: nothing on it plays, so while locked it is frozen (the mini bar and lock key stay live globally).
    buttons: [],
    aodText: [],
    notes: 'The library is locked.',
  },
  songs: {
    // All Songs is a list to browse and pick from, not a playing surface: while locked nothing on it is live (rows, the + buttons, search, sort, select mode and its
    // Make tape bar are all frozen, so a pocket tap cannot start a song or make a tape). Without this entry the generic fallback would leave every button live.
    // The mini bar (Stop / Pause / Next) and the lock key stay live through the global allowlist.
    buttons: [],
    aodText: [],
    notes: 'The song list is locked.',
  },
  mixtapes: {
    // Cassette player: transport keys (SVG role=button), wind keys (hold), the AUTO and FLIP keys (data-key="auto" / "flip"), eject stay live. Frozen: the
    // shelf / stack, the editor and importer, the Look key, Back and Songs, and the tap-the-tape song-list reveal (a reveal, not a key: decided frozen).
    buttons: ['.tp [role=button]', '.tp [data-key]'],
    aodText: ['.tp-title', '.tp .cass-title'],
    notes: 'Open a tape before locking to use its keys.',
  },
  radio: {
    // The radio set's Stop and Skip (they carry data-radio-key, src/radio/tuner.js and the show panels) and the floating pill's Stop. The dial,
    // the presets and the station tiles are not usable while locked.
    buttons: ['.radio-pill-stop', '.radio-stop', '.radio-skip', '[data-radio-key]'],
    aodText: ['.tuner-name', '.radio-pill-name'],
    notes: 'Stop and Skip work. The dial is locked.',
  },
  booth: {
    // The rack buttons, switches, knobs and the fader stay live (they carry data-lock-ok too); the touch plate and the performance pads (gesture surfaces) are frozen unless the setting allows it.
    buttons: ['#boothHost .fx-row', '#boothHost .fx-tog', '#boothHost .fx-btn', '#boothHost .fx-knob', '#boothHost .fx-fader'],
    aodText: ['#boothHost .fx-title'],
    notes: 'Rack, switches and knobs work. Plate and pads are locked.',
  },
  settings: {
    // Settings is not a playing surface: nothing on it stays live while locked (a control that should be live carries `data-lock-ok`).
    buttons: ['#settingsHost [data-lock-ok]'],
    aodText: [],
    notes: 'Settings are locked.',
  },
});

export function registerDefaultFaces() { for (const [id, f] of Object.entries(DEFAULT_FACES)) registerLockFace(id, f); }
