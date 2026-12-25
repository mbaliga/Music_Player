// secure-store.js — where Runout keeps its secrets: the Claude, OpenAI-compatible and ASOM keys (src/radio/cloud/settings-model.js) and the
// music server's password (src/sources/server-config.js).
//
// On the phone they live in the SecureStore plugin (native/android-securestore/SecureStorePlugin.java): each value is encrypted with an AES key
// that the Android Keystore holds and never lets out of it, and only the ciphertext is written to the app's private preferences. In a browser,
// or on a phone where the Keystore cannot be used, they stay in localStorage, as before (Settings > Privacy says which).
//
// The callers read secrets synchronously (a station deciding whether it can start), so the native values are read ONCE at boot into memory
// (initSecureStore) and every write goes to memory and then to the plugin. A value found in localStorage from an older build is moved into
// the plugin and then removed from localStorage (migration), so after the first start on a new build no secret is left in plain text.
//
//   await initSecureStore({ plugin, storage, keys, timeoutMs })  -> { native, migrated }
//   secretsFor(storage) -> { getItem, setItem, removeItem }   the plugin-backed view once native, else `storage` itself
//   secureStoreStatus() -> { native, failed }                  for the Settings line
//   SECRET_KEYS                                                 every secret's storage key

export const SECRET_KEYS = Object.freeze([
  'runout.radio.claudeKey.v1',
  'runout.radio.openaiKey.v1',
  'runout.radio.asomToken.v1',
  'runout.server.password.v1',
]);

const cache = new Map();
let plugin = null, native = false, failed = false;

/** The Capacitor plugin, if this is the Android app and the plugin is installed (null in a browser). */
export function findPlugin(g = globalThis) {
  try {
    const cap = g.Capacitor;
    if (!cap || !(cap.isNativePlatform ? cap.isNativePlatform() : cap.getPlatform && cap.getPlatform() !== 'web')) return null;
    return (cap.Plugins && cap.Plugins.SecureStore) || (typeof cap.registerPlugin === 'function' ? cap.registerPlugin('SecureStore') : null) || null;
  } catch { return null; }
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/**
 * Read every secret from the plugin into memory, moving any older plain-text copy in `storage` into it first.
 * Never throws: with no plugin (a browser) or a plugin that fails, secrets stay in `storage` and { native: false } is returned.
 */
export async function initSecureStore({ plugin: p = findPlugin(), storage = lsDefault(), keys = SECRET_KEYS, timeoutMs = 2500 } = {}) {
  cache.clear(); plugin = null; native = false; failed = false;
  if (!p) return { native: false, migrated: 0 };
  let migrated = 0;
  try {
    const av = await withTimeout(Promise.resolve(p.available ? p.available() : { available: true }), timeoutMs);
    if (!av || av.available !== true) { failed = true; return { native: false, migrated: 0 }; }
    for (const k of keys) {
      const r = await withTimeout(p.get({ key: k }), timeoutMs);
      let v = r && typeof r.value === 'string' ? r.value : null;
      let old = null;
      try { old = storage ? storage.getItem(k) : null; } catch { old = null; }
      if (v == null && old) {                           // an older build's plain-text copy: into the Keystore-backed store, then gone from localStorage
        await withTimeout(p.set({ key: k, value: old }), timeoutMs);
        v = old; migrated++;
      }
      if (old != null) { try { storage.removeItem(k); } catch { /* blocked: nothing to remove */ } }
      if (v != null) cache.set(k, v);
    }
    plugin = p; native = true;
    return { native: true, migrated };
  } catch {
    cache.clear(); failed = true;                       // the plugin misbehaved: keep using localStorage, nothing was removed from it unless it was copied
    return { native: false, migrated };
  }
}

/** The view a secret is read and written through: the Keystore-backed memory once initSecureStore found the plugin, else `storage`. */
export function secretsFor(storage) {
  if (!native) return storage;
  return {
    getItem: (k) => (cache.has(k) ? cache.get(k) : null),
    setItem: (k, v) => { const s = String(v); cache.set(k, s); try { Promise.resolve(plugin.set({ key: k, value: s })).catch(() => {}); } catch { /* kept for this session */ } },
    removeItem: (k) => { cache.delete(k); try { Promise.resolve(plugin.remove({ key: k })).catch(() => {}); } catch { /* ignore */ } },
  };
}

export const secureStoreStatus = () => ({ native, failed });

/** Test aid: back to "no plugin". */
export function resetSecureStore() { cache.clear(); plugin = null; native = false; failed = false; }

function lsDefault() { try { return globalThis.localStorage || null; } catch { return null; } }
