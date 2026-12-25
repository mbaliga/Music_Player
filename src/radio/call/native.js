// native.js — the optional bridge to the CallIn Capacitor plugin (native/android-callin/CallInPlugin.java): Android's own speech
// recogniser, on the phone (the words of a call), and whether the phone is in a call (the station never rings then).
// Absent on the web / desktop / tests: everything here degrades to "not available".
const regCache = new WeakMap();
export function getCallInPlugin(win = typeof window !== 'undefined' ? window : null) {
  try {
    const cap = win && win.Capacitor;
    if (!cap) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable('CallIn')) return null;
    if (typeof cap.registerPlugin === 'function') {
      if (!regCache.has(cap)) regCache.set(cap, cap.registerPlugin('CallIn'));
      return regCache.get(cap);
    }
    return (cap.Plugins && cap.Plugins.CallIn) || null;
  } catch { return null; }
}

/** Is the phone in a call (or ringing)? Never throws; false when it cannot tell. */
export async function phoneInCall(plugin) {
  try { if (plugin && typeof plugin.status === 'function') { const r = await plugin.status(); return !!(r && r.inCall); } } catch { /* */ }
  return false;
}
