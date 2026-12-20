// ─────────────────────────────────────────────────────────────────────────────
// server-config.js — the music server account (Settings > Sources): address, user name, password, "transcode on weak networks".
//
// STORAGE. localStorage['runout.server.v1'] = { v: 1, url, user, password, transcode }. There is no station-key store on this branch to share,
// so this follows the app's other settings: the WebView's localStorage, which on Android lives in the app's private storage on this phone and
// is not backed up to any server by Runout. The password stays here: it is never logged, never shown back in the form, never put in a URL
// (requests carry md5(password + salt) tokens, see subsonic.js) and never sent anywhere but, as such a token, to the server the owner typed.
// NEVER throws: blocked storage or junk falls back to "no server".
// ─────────────────────────────────────────────────────────────────────────────
import { checkServerUrl } from './subsonic.js';

export const SERVER_KEY = 'runout.server.v1';

const lsDefault = () => { try { return globalThis.localStorage || null; } catch { return null; } };

/** Repair anything into { url, user, password, transcode }. url is kept only when checkServerUrl accepts it. */
export function normalizeConfig(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const chk = typeof r.url === 'string' && r.url.trim() ? checkServerUrl(r.url) : { ok: false };
  return {
    url: chk.ok ? chk.url : '',
    user: typeof r.user === 'string' ? r.user.trim().slice(0, 200) : '',
    password: typeof r.password === 'string' ? r.password.slice(0, 1000) : '',
    transcode: r.transcode === true,
  };
}

export const isConfigured = (c) => !!(c && c.url && c.user && c.password);

export function createServerConfig({ storage = lsDefault() } = {}) {
  let cur = null;
  const listeners = new Set();
  const load = () => {
    let raw = null;
    try { raw = JSON.parse(storage ? storage.getItem(SERVER_KEY) || 'null' : 'null'); } catch { raw = null; }
    return normalizeConfig(raw);
  };
  const get = () => (cur || (cur = load()));
  return {
    get: () => ({ ...get() }),
    configured: () => isConfigured(get()),
    /** Merge a patch, validate, store. A blank password in the patch keeps the saved one. Returns the new config. */
    set(patch = {}) {
      const p = { ...patch };
      if (typeof p.password === 'string' && !p.password) delete p.password;
      cur = normalizeConfig({ ...get(), ...p });
      try { storage && storage.setItem(SERVER_KEY, JSON.stringify({ v: 1, ...cur })); } catch { /* storage blocked: kept for this session */ }
      for (const fn of [...listeners]) { try { fn({ ...cur }); } catch { /* ignore */ } }
      return { ...cur };
    },
    clear() {
      cur = normalizeConfig(null);
      try { storage && storage.removeItem(SERVER_KEY); } catch { /* ignore */ }
      for (const fn of [...listeners]) { try { fn({ ...cur }); } catch { /* ignore */ } }
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
