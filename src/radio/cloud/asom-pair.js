// asom-pair.js — Runout's side of pairing with ASOM (A System of Models), the owner's on-device model service: an OpenAI-compatible API on
// http://127.0.0.1:<port> (11435 by default) with its own key vault and a catalogue of models it can download and run on the phone.
//
// The native half is the AsomPair Capacitor plugin (native/android-asom/AsomPairPlugin.java, patched in by scripts/apply-android-asom.mjs).
// Pairing shows ASOM's OWN consent screen; ASOM checks who Runout is (package and signing certificate) and, on the owner's yes, gives
// Runout a token once. The token is kept in the same secret slot the ASOM writer already reads (settings-model.js, 'asom'), so the
// existing provider (providers.js asomProvider) works unchanged after pairing.
//
//   asomStatus({ win, storage })  -> { state, message, installed, hasToken, port, version?, hasLocalEngine?, reason? }
//   pairWithAsom({ win, storage }) -> { state, message, installed, hasToken, reason? }        opens ASOM's consent screen
//   asomModels({ win, storage, http }) -> { ok, state, message, models: [{ id, ownedBy, local }], bouquet, port, kind? }
//   forgetAsomPairing({ win, storage }) -> { state }                                          local only; revoking is done in ASOM
//   asomMessage(state) -> the plain sentence for a state
//
// state: 'unsupported'   not the Android app (a desktop browser, tests): pairing cannot happen here
//        'not_installed' ASOM is not on this phone
//        'not_paired'    ASOM is there, Runout is not paired (or the owner said no, or removed Runout in ASOM)
//        'pending'       the owner left ASOM's screen without deciding
//        'paired'        paired, and Runout holds the token
//        'revoked'       the owner revoked Runout in ASOM; ASOM refuses a new request until the owner removes Runout there
//        'error'         ASOM is installed but its pairing service failed, is missing (too old), or did not answer
//
// Never throws. No result, message or error here ever carries the token: it goes from the plugin straight into storage.

import { readSecret, saveSecret, saveStationSetting, ASOM_DEFAULT_PORT } from './settings-model.js';
import { pickHttp, bouquetFrom, scrub, ProviderError } from './providers.js';

export const ASOM_PLUGIN = 'AsomPair';
export const ASOM_HOST = '127.0.0.1';
export { ASOM_DEFAULT_PORT };
export const ASOM_STATES = Object.freeze(['unsupported', 'not_installed', 'not_paired', 'pending', 'paired', 'revoked', 'error']);

const MESSAGES = Object.freeze({
  unsupported: 'Pairing with ASOM works in the Runout app, on an Android phone that has ASOM.',
  not_installed: 'ASOM is not on this phone. Install ASOM, then pair here.',
  not_paired: 'Runout is not paired with ASOM yet.',
  pending: 'ASOM is still waiting for your answer. Pair again to see its screen.',
  paired: 'Paired with ASOM.',
  revoked: 'ASOM has blocked Runout. To pair again, remove Runout in ASOM first.',
  error: 'ASOM\'s pairing service did not answer. Open ASOM, then try again.',
});
const REASONS = Object.freeze({
  no_pairing_service: 'This ASOM is too old to pair with Runout. Update ASOM.',
  no_consent: 'This ASOM cannot show its pairing screen. Update ASOM.',
  busy: 'ASOM\'s pairing screen is already open.',
  no_activity: 'Open Runout and try again.',
  not_running: 'ASOM is not running. Open ASOM, then try again.',
  storage: 'Runout could not keep the pairing on this phone.',
});

export function asomMessage(state, reason) {
  return (reason && REASONS[reason]) || MESSAGES[state] || MESSAGES.error;
}

const regCache = new WeakMap();
/** The AsomPair plugin, or null outside the Android app. */
export function getAsomPlugin(win = typeof window !== 'undefined' ? window : null) {
  try {
    const cap = win && win.Capacitor;
    if (!cap) return null;
    if (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform()) return null;
    if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable(ASOM_PLUGIN)) return null;
    if (typeof cap.registerPlugin === 'function') {
      if (!regCache.has(cap)) regCache.set(cap, cap.registerPlugin(ASOM_PLUGIN));
      return regCache.get(cap);
    }
    return (cap.Plugins && cap.Plugins[ASOM_PLUGIN]) || null;
  } catch { return null; }
}

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

const okPort = (p) => (Number.isInteger(p) && p > 0 && p < 65536 ? p : ASOM_DEFAULT_PORT);
const knownState = (s) => (ASOM_STATES.includes(s) ? s : 'error');
const reasonFor = (code) => ({ BUSY: 'busy', NO_CONSENT: 'no_consent', NO_ACTIVITY: 'no_activity' })[String(code || '')] || '';

function result(state, extra = {}) {
  const out = { state, message: asomMessage(state, extra.reason), installed: false, hasToken: false, port: ASOM_DEFAULT_PORT, ...extra };
  if (!out.reason) delete out.reason;
  return out;
}

/** What discover() said that is safe to show (never a secret: the discovery row holds none). */
function described(d) {
  const o = { installed: true, port: okPort(d && d.port) };
  if (d && typeof d.version === 'string') o.version = d.version.slice(0, 40);
  if (d && typeof d.appVersion === 'string') o.appVersion = d.appVersion.slice(0, 40);
  if (d && typeof d.hasLocalEngine === 'boolean') o.hasLocalEngine = d.hasLocalEngine;
  return o;
}

/** discover() -> null when ASOM can be paired with, else the result to give back. */
async function discoverOrStop(plugin, storage) {
  let d;
  try { d = await plugin.discover(); } catch { return { stop: result('error') }; }
  if (!d || !d.installed) return { stop: result('not_installed') };
  // The port ASOM serves on goes into the (secret-free) station settings, so providers.js asomProvider talks to that port.
  if (storage) saveStationSetting(storage, 'asom.port', okPort(d.port));
  if (!d.pairing) return { stop: result('error', { ...described(d), reason: 'no_pairing_service' }) };
  return { d };
}

/** Keep the JS copy of the token in step with what the plugin holds. A token ASOM no longer honours is dropped. */
async function sync(plugin, storage, state, nativeHasToken) {
  if (!storage) return;
  if (state === 'paired') {
    if (nativeHasToken && !readSecret(storage, 'asom')) {
      try { const r = await plugin.token(); if (r && typeof r.token === 'string' && r.token.trim()) saveSecret(storage, 'asom', r.token); } catch { /* stays empty */ }
    }
  } else if (state === 'revoked' || state === 'not_paired' || state === 'pending') {
    saveSecret(storage, 'asom', '');
  }
}

/** Where things stand with ASOM. Asks nothing of the owner. */
export async function asomStatus({ win, storage = defaultStorage() } = {}) {
  const plugin = getAsomPlugin(win);
  if (!plugin) return result('unsupported');
  const { d, stop } = await discoverOrStop(plugin, storage);
  if (stop) return stop;
  let s;
  try { s = await plugin.status(); } catch { return result('error', described(d)); }
  const state = knownState(s && s.state);
  await sync(plugin, storage, state, !!(s && s.hasToken));
  const reason = s && s.reason === 'no_pairing_service' ? 'no_pairing_service' : undefined;
  return result(state, { ...described(d), hasToken: state === 'paired' && !!(storage && readSecret(storage, 'asom')), ...(reason ? { reason } : {}) });
}

/** Pair Runout with ASOM: opens ASOM's own consent screen and waits for the owner. Already paired: answers at once, asks nothing. */
export async function pairWithAsom({ win, storage = defaultStorage() } = {}) {
  const plugin = getAsomPlugin(win);
  if (!plugin) return result('unsupported');
  const { d, stop } = await discoverOrStop(plugin, storage);
  if (stop) return stop;
  if (d.consent === false) return result('error', { ...described(d), reason: 'no_consent' });
  let r;
  try { r = await plugin.pair(); }
  catch (e) {
    const reason = reasonFor(e && e.code);
    return result(reason === 'busy' ? 'pending' : 'error', { ...described(d), ...(reason ? { reason } : {}) });
  }
  const state = knownState(r && r.state);
  if (state === 'paired') {
    const token = r && typeof r.token === 'string' ? r.token.trim() : '';
    if (token) {
      if (!storage || !saveSecret(storage, 'asom', token)) return result('error', { ...described(d), reason: 'storage' });
    } else await sync(plugin, storage, state, true);
  } else await sync(plugin, storage, state, false);
  const hasToken = state === 'paired' && !!(storage && readSecret(storage, 'asom'));
  const reason = r && r.reason === 'no_pairing_service' ? 'no_pairing_service' : undefined;
  return result(state, { ...described(d), hasToken, ...(reason ? { reason } : {}) });
}

/** Drop Runout's copy of the token (both halves). Revoking the pairing itself is done in ASOM. */
export async function forgetAsomPairing({ win, storage = defaultStorage() } = {}) {
  if (storage) saveSecret(storage, 'asom', '');
  const plugin = getAsomPlugin(win);
  if (plugin) { try { await plugin.forget(); } catch { /* the JS copy is gone either way */ } }
  return { state: plugin ? 'not_paired' : 'unsupported' };
}

const errCode = (data) => {
  const e = data && typeof data === 'object' ? data.error : null;
  return e && typeof e === 'object' && typeof e.code === 'string' ? e.code.toUpperCase() : '';
};

async function getJson(http, url, token) {
  return http({ url, method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, timeoutMs: 10000 });
}

/** ASOM's models with the pairing token: what it serves now (models) and the catalogue it can download (bouquet, providers.js bouquetFrom). */
export async function asomModels({ win, storage = defaultStorage(), http } = {}) {
  const plugin = getAsomPlugin(win);
  const fail = (state, extra = {}) => ({ ok: false, models: [], bouquet: [], ...result(state, extra) });
  let port = ASOM_DEFAULT_PORT;
  let info = {};
  if (plugin) {
    const { d, stop } = await discoverOrStop(plugin, storage);
    if (stop) return { ok: false, models: [], bouquet: [], ...stop };
    info = described(d);
    port = info.port;
  }
  let token = storage ? readSecret(storage, 'asom') : '';
  if (!token) {
    if (!plugin) return fail('unsupported');
    const s = await asomStatus({ win, storage });
    token = storage ? readSecret(storage, 'asom') : '';
    if (!token) return fail(s.state === 'paired' ? 'not_paired' : s.state, { ...info, ...(s.reason ? { reason: s.reason } : {}) });
  }
  const send = http || pickHttp(win || globalThis);
  const base = `http://${ASOM_HOST}:${port}`;

  let r;
  for (let attempt = 0; ; attempt++) {
    try { r = await getJson(send, `${base}/v1/models`, token); }
    catch (e) {
      const kind = e instanceof ProviderError ? e.kind : 'unreachable';
      if (!plugin) return fail('unsupported', { kind });
      return fail('paired', { ...info, hasToken: true, kind, reason: 'not_running' });
    }
    const code = errCode(r && r.data);
    const refused = r && (r.status === 401 || r.status === 403 || code === 'NOT_PAIRED' || code === 'TOKEN_REVOKED');
    if (!refused) break;
    // ASOM does not know this token any more. On the phone, ask the plugin once: it may hold a newer one, or know the pairing ended.
    if (storage) saveSecret(storage, 'asom', '');
    if (!plugin || attempt > 0) return fail(code === 'TOKEN_REVOKED' ? 'revoked' : 'not_paired', { ...info, kind: 'not_paired' });
    const s = await asomStatus({ win, storage });
    const next = storage ? readSecret(storage, 'asom') : '';
    if (!next || next === token) return fail(s.state === 'paired' ? 'not_paired' : s.state, { ...info, kind: 'not_paired' });
    token = next;
  }
  if (!r || r.status < 200 || r.status >= 300) {
    const detail = r && r.data && typeof r.data === 'object' && r.data.error && typeof r.data.error.message === 'string' ? r.data.error.message : '';
    return { ...fail('error', { ...info, hasToken: true, kind: 'error' }), message: scrub(`ASOM answered ${r ? r.status : 0}${detail ? `: ${detail}` : ''}`, [token]) };
  }
  const list = r.data && Array.isArray(r.data.data) ? r.data.data : [];
  const models = list.filter((m) => m && typeof m.id === 'string')
    .map((m) => { const ownedBy = typeof m.owned_by === 'string' ? m.owned_by.slice(0, 40) : ''; return { id: m.id.slice(0, 120), ownedBy, local: ownedBy === 'asom-local' }; });
  let bouquet = [];
  try {
    const c = await getJson(send, `${base}/admin/catalogue`, token);
    if (c && c.status >= 200 && c.status < 300) bouquet = bouquetFrom(c.data, models.filter((m) => m.local).map((m) => m.id));
  } catch { /* the models still list */ }
  return { ok: true, models, bouquet, ...result('paired', { ...info, installed: !!plugin, hasToken: true, port }) };
}
