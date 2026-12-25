// wire.js — connects the settings store to the document at boot (main.js calls initSettings() once, before first paint).
// Everything app-specific (what "haptics" or "default speed" do) is subscribed by main.js; this file owns appearance only.
import { createSettingsStore } from './settings.js';
import { planAppearance, applyPlan, installMotionOverride } from './apply.js';

const lightQuery = (win) => { try { return win.matchMedia ? win.matchMedia('(prefers-color-scheme: light)') : null; } catch { return null; } };
import { loadStoredTheme, setThemeVars, clearThemeVars } from '../theme.js';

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

  function apply() {
    const c = custom();
    applyPlan(planAppearance(store.get(), { customTheme: c, systemLight: systemLight() }), { root: doc.documentElement, customTheme: c, setThemeVars, clearThemeVars });
    const b = doc.getElementById('btnTheme');
    if (b) {
      const t = shown(); const ic = b.querySelector('.ic') || b;
      ic.textContent = t === 'light' ? '☀' : t === 'oled' ? '●' : '☾';
      const name = t === 'light' ? 'Light' : t === 'oled' ? 'OLED' : 'Dark';
      const note = 'Light changes the screens you browse; the players stay dark.';   // the players (turntable, tape deck, CD) are dark objects in every theme; the records library follows the theme (R5-13)
      b.setAttribute('aria-label', `Theme: ${name}. Tap to change. ${note}`); b.title = `Theme: ${name}. Tap to change (Light, Dark, OLED). ${note}`;
    }
  }
  installMotionOverride(win);
  apply();
  // Auto: the phone's own light / dark setting changes while the app is open
  try { if (mq) { const on = () => { if (store.get('appearance.auto')) apply(); }; if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on); } } catch { /* no listener */ }
  store.subscribe((_, path) => {
    if (path === 'appearance.theme' && store.get('appearance.theme') === 'light') {   // Light was just picked: once, say what it does and does not change
      let seen = true; try { seen = !!storage && storage.getItem(LIGHT_SEEN) === '1'; if (!seen && storage) storage.setItem(LIGHT_SEEN, '1'); } catch { /* private window: no note */ }
      if (!seen) for (const f of [...lightListeners]) { try { f(); } catch { /* */ } }
    }
    if (path === '*' || String(path).startsWith('appearance.')) apply();
  });
  return {
    store, apply,
    /** A custom theme was applied / reset (main.js): re-apply and tell the Settings page. */
    customThemeChanged() { apply(); for (const f of [...listeners]) { try { f(); } catch { /* */ } } },
    onCustomTheme(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Light was picked for the first time on this device (the note 'Light changes the screens you browse; the players stay dark'). */
    onFirstLight(fn) { lightListeners.add(fn); return () => lightListeners.delete(fn); },
    /** Is Light on screen now (Auto resolved)? The Settings sun/moon switch reads this. */
    isLight() { return shown() === 'light'; },
    /** The sun/moon switch: Light or the dark tone; a hand on it ends Auto. */
    setLight(on) { store.set('appearance.auto', false); store.set('appearance.theme', on ? 'light' : store.get('appearance.darkTone')); },
    /** Auto on: the phone decides. Auto off: what shows now stays. */
    setAuto(on) { const now = shown(); store.set('appearance.auto', !!on); if (!on) store.set('appearance.theme', now); },
    /** The drawer's moon / sun button: Light <-> the dark tone. */
    toggleLightDark() { store.set('appearance.auto', false); store.set('appearance.theme', shown() !== 'light' ? 'light' : store.get('appearance.darkTone')); },
    /** The drawer's Theme pill: Light -> Dark -> OLED -> Light (ends Auto; the Settings controls follow the store live). */
    cycleTheme() { const order = ['light', 'dark', 'oled']; store.set('appearance.auto', false); store.set('appearance.theme', order[(order.indexOf(shown()) + 1) % order.length]); },
  };
}
