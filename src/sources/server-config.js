// ─────────────────────────────────────────────────────────────────────────────
// server-config.js — the music server account (Settings > Sources): address, user name, password, "transcode on weak networks".
//
// STORAGE. localStorage['runout.server.v1'] = { v: 1, url, user, transcode }; the password is kept apart, under 'runout.server.password.v1', through
// src/net/secure-store.js: on the Android app that is the SecureStore plugin (encrypted with a key the Android Keystore holds), in a browser
// localStorage. An older build kept the password inside the blob: it is moved out on first load. It is never logged, never shown back in the form, never put in a URL
// (requests carry md5(password + salt) tokens, see subsonic.js) and never sent anywhere but, as such a token, to the server the owner typed.
// NEVER throws: blocked storage or junk falls back to "no server".
// ─────────────────────────────────────────────────────────────────────────────
import { checkServerUrl } from './subsonic.js';
import { secretsFor } from '../net/secure-store.js';

export const SERVER_KEY = 'runout.server.v1';
export const SERVER_PW_KEY = 'runout.server.password.v1';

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
  const box = () => secretsFor(storage);
  const load = () => {
    let raw = null;
    try { raw = JSON.parse(storage ? storage.getItem(SERVER_KEY) || 'null' : 'null'); } catch { raw = null; }
    let pw = '';
    try { pw = (storage && box().getItem(SERVER_PW_KEY)) || ''; } catch { pw = ''; }
    if (raw && typeof raw === 'object' && typeof raw.password === 'string') {   // an older build's blob: the password moves out of it
      if (!pw && raw.password) { pw = raw.password; try { box().setItem(SERVER_PW_KEY, pw); } catch { /* kept for this session */ } }
      const { password: _drop, ...rest } = raw;
      try { storage.setItem(SERVER_KEY, JSON.stringify(rest)); } catch { /* blocked */ }
      raw = rest;
    }
    return normalizeConfig({ ...(raw || {}), password: pw });
  };
  const persist = () => {
    const { password, ...rest } = cur;
    try { storage && storage.setItem(SERVER_KEY, JSON.stringify({ v: 1, ...rest })); } catch { /* storage blocked: kept for this session */ }
    try { if (storage) { if (password) box().setItem(SERVER_PW_KEY, password); else box().removeItem(SERVER_PW_KEY); } } catch { /* kept for this session */ }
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
      persist();
      for (const fn of [...listeners]) { try { fn({ ...cur }); } catch { /* ignore */ } }
      return { ...cur };
    },
    clear() {
      cur = normalizeConfig(null);
      try { storage && storage.removeItem(SERVER_KEY); } catch { /* ignore */ }
      try { storage && box().removeItem(SERVER_PW_KEY); } catch { /* ignore */ }
      for (const fn of [...listeners]) { try { fn({ ...cur }); } catch { /* ignore */ } }
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
