// settings-model.js — what the You and You City stations are written with, and where the listener is. Pure: storage is injected and every
// access is try/caught. Small on purpose: stations.js and radio-player.js import it (both lazy) to decide whether a station can start,
// without loading the writer, the SDK or the providers.
//
// WHERE THINGS LIVE. Everything stays on this phone. Runout has no secure-storage plugin (no Keystore bridge among the Capacitor
// plugins), so secrets go in localStorage, each under its own key and never inside the settings blob, so the blob can be shown, copied
// or logged without carrying a secret. Nothing in this file logs, and nothing here ever puts a secret into a message or an error.
//   runout.radio.stations.v1     { provider, openai: { baseUrl, model }, asom: { model }, callMe }   (no secrets; callMe: "The station
//                                may call me", off by default)
//   runout.radio.claudeKey.v1    the listener's Anthropic API key                               (secret; kept from the first build)
//   runout.radio.openaiKey.v1    the key for the OpenAI-compatible server, if it needs one       (secret)
//   runout.radio.asomToken.v1    ASOM's pairing token, if one was given here                     (secret)
//   runout.radio.offline.location.v1   the city (src/radio/offline/station-session.js owns it; city level, rounded to 0.1 degree)
//
//   loadStationSettings(storage) -> { provider, anthropic: { hasKey }, openai: { baseUrl, model, hasKey }, asom: { model, hasToken }, location, callMe }
//   readSecret(storage, name) / saveSecret(storage, name, value) / saveStationSetting(storage, path, value)
//   providerReady(settings) -> { ok, why }   youCityReady(settings) -> { ok, why }   normalizeBaseUrl(url) -> string | null

export const SETTINGS_STORE = 'runout.radio.stations.v1';
export const SECRET_STORES = Object.freeze({
  anthropic: 'runout.radio.claudeKey.v1',
  openai: 'runout.radio.openaiKey.v1',
  asom: 'runout.radio.asomToken.v1',
});
export const LOCATION_STORE = 'runout.radio.offline.location.v1';
export const PROVIDER_IDS = Object.freeze(['off', 'anthropic', 'openai', 'asom']);
export const ASOM_BASE = 'http://127.0.0.1:11435/v1';

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A server's base URL as typed -> the base the API paths hang off ('…/v1' added to a bare host), or null when it is not an http(s) URL.
 *  Credentials in the URL are refused: a key goes in the key field, where it is kept out of the settings blob. */
export function normalizeBaseUrl(raw) {
  const s = str(raw, 300);
  if (!s) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.search || u.hash) return null;
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${u.host}${path || '/v1'}`;
}

function readBlob(storage) {
  try { const j = JSON.parse(storage.getItem(SETTINGS_STORE)); return j && typeof j === 'object' ? j : null; } catch { return null; }
}

export function readSecret(storage, name) {
  const k = SECRET_STORES[name];
  if (!k) return '';
  try { return str(storage.getItem(k), 400); } catch { return ''; }
}

export function saveSecret(storage, name, value) {
  const k = SECRET_STORES[name];
  if (!k) return false;
  const v = str(value, 400);
  try { if (!v) storage.removeItem(k); else storage.setItem(k, v); return true; } catch { return false; }
}

function readLocation(storage) {
  try {
    const j = JSON.parse(storage.getItem(LOCATION_STORE));
    if (j && Number.isFinite(j.lat) && Number.isFinite(j.lon) && Math.abs(j.lat) <= 90 && Math.abs(j.lon) <= 180) {
      return { lat: Math.round(j.lat * 10) / 10, lon: Math.round(j.lon * 10) / 10, label: typeof j.label === 'string' ? j.label.slice(0, 60) : '' };
    }
  } catch { /* none */ }
  return null;
}

export function loadStationSettings(storage) {
  const b = readBlob(storage) || {};
  const hasClaude = !!readSecret(storage, 'anthropic');
  // A build before this one kept only the Claude key: with no choice saved, a saved key means Claude writes, as it did then.
  const provider = PROVIDER_IDS.includes(b.provider) ? b.provider : hasClaude ? 'anthropic' : 'off';
  const o = b.openai && typeof b.openai === 'object' ? b.openai : {};
  const a = b.asom && typeof b.asom === 'object' ? b.asom : {};
  return {
    provider,
    anthropic: { hasKey: hasClaude },
    openai: { baseUrl: normalizeBaseUrl(o.baseUrl) || '', model: str(o.model, 120), hasKey: !!readSecret(storage, 'openai') },
    asom: { model: str(a.model, 120), hasToken: !!readSecret(storage, 'asom') },
    location: readLocation(storage),
    callMe: b.callMe === true,
  };
}

/** Change one non-secret setting: 'provider' | 'openai.baseUrl' | 'openai.model' | 'asom.model' | 'callMe'. Returns false when the value is refused. */
export function saveStationSetting(storage, path, value) {
  const b = readBlob(storage) || {};
  const next = { provider: b.provider, openai: { ...(b.openai || {}) }, asom: { ...(b.asom || {}) }, ...(b.callMe === true ? { callMe: true } : {}) };
  if (path === 'provider') { if (!PROVIDER_IDS.includes(value)) return false; next.provider = value; }
  else if (path === 'openai.baseUrl') { const v = str(value, 300); if (v && !normalizeBaseUrl(v)) return false; next.openai.baseUrl = v ? normalizeBaseUrl(v) : ''; }
  else if (path === 'openai.model') next.openai.model = str(value, 120);
  else if (path === 'asom.model') next.asom.model = str(value, 120);
  else if (path === 'callMe') { if (typeof value !== 'boolean') return false; if (value) next.callMe = true; else delete next.callMe; }
  else return false;
  if (!PROVIDER_IDS.includes(next.provider)) next.provider = loadStationSettings(storage).provider;
  try { storage.setItem(SETTINGS_STORE, JSON.stringify(next)); return true; } catch { return false; }
}

/** Can the chosen writer be asked at all? (format only: whether the key works is the Test button's question). */
export function providerReady(s) {
  if (!s) return { ok: false, why: 'off' };
  switch (s.provider) {
    case 'anthropic': return s.anthropic.hasKey ? { ok: true } : { ok: false, why: 'Add your Claude API key in Settings > Radio.' };
    case 'openai':
      if (!s.openai.baseUrl) return { ok: false, why: 'Add the server address in Settings > Radio.' };
      return s.openai.model ? { ok: true } : { ok: false, why: 'Add the model name in Settings > Radio.' };
    case 'asom': return s.asom.model ? { ok: true } : { ok: false, why: 'Pick an ASOM model in Settings > Radio.' };
    default: return { ok: false, why: 'off' };
  }
}

/** You City needs a writer and a city. */
export function youCityReady(s) {
  const p = providerReady(s);
  if (!p.ok) return { ok: false, why: p.why === 'off' ? 'You City needs a writer: choose one in Settings > Radio.' : `You City: ${p.why}` };
  if (!s.location) return { ok: false, why: 'You City needs your city. Add it in Settings > Radio.' };
  return { ok: true };
}

/** One line for a station row: who writes the talk. */
export function writerLabel(s) {
  if (!providerReady(s).ok) return '';
  return s.provider === 'anthropic' ? 'Claude' : s.provider === 'asom' ? `${s.asom.model} via ASOM` : s.openai.model;
}
