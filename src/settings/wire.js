// wire.js — connects the settings store to the document at boot (main.js calls initSettings() once, before first paint).
// Everything app-specific (what "haptics" or "default speed" do) is subscribed by main.js; this file owns appearance only.
import { createSettingsStore } from './settings.js';
import { planAppearance, applyPlan, installMotionOverride } from './apply.js';

const lightQuery = (win) => { try { return win.matchMedia ? win.matchMedia('(prefers-color-scheme: light)') : null; } catch { return null; } };
import { loadStoredTheme, setThemeVars, clearThemeVars } from '../theme.js';
import { themeSwitch } from './controls.js';

/** What Light changes, in one true sentence (R6-13): the Settings help, the first-Light note and the drawer's switch all say this. */
export const LIGHT_NOTE = 'Light changes the screens you browse. The players (turntable, CD, tape deck, radio set and Booth) stay dark.';

// The first time Light is picked, its note is shown beside the switch that was pressed (R6-22): the Settings page claims it while it is on
// screen (src/settings/page.js), and the drawer's own switch while the drawer is open. Only when neither shows it does it go to the app's
// listeners (main.js: a toast). A claimer returns true when it showed the note.
const lightClaimers = new Set();
/** Register a place that can show the first-Light note itself; returns the unregister function. */
export function claimFirstLight(fn) { lightClaimers.add(fn); return () => lightClaimers.delete(fn); }

const safeStorage = () => { try { return window.localStorage; } catch { return null; } };

export function initSettings({ win = window, doc = document, storage = safeStorage(), onWriteError = null } = {}) {
  const store = createSettingsStore({ storage, onWriteError });
  const custom = () => { try { return loadStoredTheme(); } catch { return null; } };
  const listeners = new Set();
  const lightListeners = new Set();
  const LIGHT_SEEN = 'runout.lightNote';
  const mq = lightQuery(win);
  const systemLight = () => !!(mq && mq.matches);
  /** What is on screen now: 'light' | 'dark' | 'oled' (Auto resolved). */
  const shown = () => planAppearance(store.get(), { systemLight: systemLight() }).theme;

  // R6-15: the drawer's theme control is the same Hyle sun/moon capsule with Auto fused beside it that Settings shows (one theme model; the
  // dark ground, Soft or OLED black, is chosen in Settings), mounted into #drawerTheme. Its note (the first time Light is picked) sits under it.
  let drawerTheme = null, drawerNote = null;
  const isAuto = () => !!store.get('appearance.auto');
  const setLight = (on) => { store.set('appearance.auto', false); store.set('appearance.theme', on ? 'light' : store.get('appearance.darkTone')); };
  const setAuto = (on) => { const now = shown(); store.set('appearance.auto', !!on); if (!on) store.set('appearance.theme', now); };
  try {
    const host = doc.getElementById && doc.getElementById('drawerTheme');
    if (host && doc.createElement) {
      drawerTheme = themeSwitch({ isLight: () => shown() === 'light', isAuto, setLight, setAuto, part: 'drawer-theme' });
      drawerNote = doc.createElement('p'); drawerNote.className = 'drawer-note'; drawerNote.setAttribute('role', 'status'); drawerNote.hidden = true; drawerNote.textContent = LIGHT_NOTE;
      host.replaceChildren(drawerTheme.el, drawerNote);
    }
  } catch { drawerTheme = null; }
  function apply() {
    const c = custom();
    applyPlan(planAppearance(store.get(), { customTheme: c, systemLight: systemLight() }), { root: doc.documentElement, customTheme: c, setThemeVars, clearThemeVars });
    if (drawerTheme) { try { drawerTheme.paint(); } catch { /* */ } if (drawerNote && shown() !== 'light') drawerNote.hidden = true; }
  }
  installMotionOverride(win);
  apply();
  // Auto: the phone's own light / dark setting changes while the app is open
  try { if (mq) { const on = () => { if (store.get('appearance.auto')) apply(); }; if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on); } } catch { /* no listener */ }
  store.subscribe((_, path) => {
    if (path === 'appearance.theme' && store.get('appearance.theme') === 'light') {   // Light was just picked: once, say what it does and does not change
      let seen = true; try { seen = !!storage && storage.getItem(LIGHT_SEEN) === '1'; if (!seen && storage) storage.setItem(LIGHT_SEEN, '1'); } catch { /* private window: no note */ }
      if (!seen) {
        let shownHere = false;
        for (const f of [...lightClaimers]) { try { if (f()) { shownHere = true; break; } } catch { /* */ } }
        if (!shownHere && drawerNote) { const sh = doc.getElementById && doc.getElementById('shell'); if (sh && sh.dataset && sh.dataset.open === 'true') { drawerNote.hidden = false; shownHere = true; } }
        if (!shownHere) for (const f of [...lightListeners]) { try { f(); } catch { /* */ } }
      }
    }
    if (path === '*' || String(path).startsWith('appearance.')) apply();
  });
  return {
    store, apply,
    /** A custom theme was applied / reset (main.js): re-apply and tell the Settings page. */
    customThemeChanged() { apply(); for (const f of [...listeners]) { try { f(); } catch { /* */ } } },
    onCustomTheme(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Light was picked for the first time on this device, and neither Settings nor the drawer showed LIGHT_NOTE beside the switch. */
    onFirstLight(fn) { lightListeners.add(fn); return () => lightListeners.delete(fn); },
    /** Is Light on screen now (Auto resolved)? The Settings sun/moon switch reads this. */
    isLight() { return shown() === 'light'; },
    /** The sun/moon switch: Light or the dark tone; a hand on it ends Auto. */
    setLight,
    /** Auto on: the phone decides. Auto off: what shows now stays. */
    setAuto,
    /** Light <-> the dark tone (the sun/moon capsule's press). */
    toggleLightDark() { setLight(shown() !== 'light'); },
    /** Kept for old callers: the same press as the sun/moon capsule (Light <-> the dark tone). There is no Light -> Dark -> OLED cycle any
     *  more (R6-15: one theme model; the dark ground is its own choice in Settings). */
    cycleTheme() { setLight(shown() !== 'light'); },
    /** The drawer's sun/moon capsule, when the page has a #drawerTheme. */
    drawerTheme: () => drawerTheme,
  };
}
