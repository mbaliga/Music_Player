// settings-model.js — what the You and You City stations are written with, and where the listener is. Pure: storage is injected and every
// access is try/caught. Small on purpose: stations.js and radio-player.js import it (both lazy) to decide whether a station can start,
// without loading the writer, the SDK or the providers.
//
// WHERE THINGS LIVE. Everything stays on this phone. Secrets go through src/net/secure-store.js: on the Android app, the SecureStore plugin
// (encrypted with a key held by the Android Keystore); in a browser, localStorage. Each has its own key and never sits inside the settings
// blob, so the blob can be shown, copied or logged without carrying a secret. Nothing in this file logs, and nothing here ever puts a
// secret into a message or an error.
//   runout.radio.stations.v1     { provider, anthropic: { model }, openai: { baseUrl, model }, asom: { model, port }, callMe }   (no secrets;
//                                anthropic.model: which Claude writes, one of ANTHROPIC_MODELS, Opus 5.5 when unset; callMe: "The station
//                                may call me", off by default)
//   runout.radio.claudeKey.v1    the listener's Anthropic API key                               (secret; kept from the first build)
//   runout.radio.openaiKey.v1    the key for the OpenAI-compatible server, if it needs one       (secret)
//   runout.radio.asomToken.v1    ASOM's pairing token, if one was given here                     (secret)
//   runout.radio.offline.location.v1   the city (src/radio/offline/station-session.js owns it; city level, rounded to 0.1 degree)
//
//   loadStationSettings(storage) -> { provider, anthropic: { hasKey, model }, openai: { baseUrl, model, hasKey }, asom: { model, port, hasToken }, location, callMe }
//   readSecret(storage, name) / saveSecret(storage, name, value) / saveStationSetting(storage, path, value)
//   providerReady(settings) -> { ok, why }   youCityReady(settings) -> { ok, why }   normalizeBaseUrl(url) -> string | null

import { secretsFor } from '../../net/secure-store.js';

export const SETTINGS_STORE = 'runout.radio.stations.v1';
export const SECRET_STORES = Object.freeze({
  anthropic: 'runout.radio.claudeKey.v1',
  openai: 'runout.radio.openaiKey.v1',
  asom: 'runout.radio.asomToken.v1',
});
export const LOCATION_STORE = 'runout.radio.offline.location.v1';
export const PROVIDER_IDS = Object.freeze(['off', 'anthropic', 'openai', 'asom']);
export const ASOM_DEFAULT_PORT = 11435;
export const ASOM_BASE = `http://127.0.0.1:${ASOM_DEFAULT_PORT}/v1`;
/** A port ASOM reported (asom-pair.js) -> a usable one; anything else -> the default. */
export const asomPort = (p) => (Number.isInteger(p) && p > 0 && p < 65536 ? p : ASOM_DEFAULT_PORT);
/** ASOM's OpenAI-compatible base on this phone, at the port it reported. */
export const asomBase = (port) => `http://127.0.0.1:${asomPort(port)}/v1`;

/**
 * The Claude models the listener can choose to write the talk, by their exact API ids (R5-18). Opus 5.5 is the default: the best talk; Sonnet
 * 5.5 is quicker and costs about half as much per break; Haiku 5.5 is the quickest and cheapest. Every one runs on the listener's own key.
 */
export const ANTHROPIC_MODELS = Object.freeze([
  { id: 'claude-opus-5-5', label: 'Opus 5.5', note: 'The best talk. The default.' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', note: 'Quicker, and about half the cost of Opus per break.' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', note: 'The quickest and cheapest; plainer talk.' },
].map((m) => Object.freeze(m)));
export const ANTHROPIC_DEFAULT_MODEL = ANTHROPIC_MODELS[0].id;
/** A stored or offered model id -> one of ANTHROPIC_MODELS' ids (anything else, an old id included, reads as the default). */
export const anthropicModelId = (id) => (ANTHROPIC_MODELS.some((m) => m.id === id) ? id : ANTHROPIC_DEFAULT_MODEL);

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

import { isHomeNetworkHost } from '../../net/home-network.js';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
/** This phone itself: the one place the Android build lets plain http go (its network security config; other hosts need https). */
export const isPhoneHost = (host) => LOOPBACK.has(String(host || '').toLowerCase());

/**
 * A server's base URL as typed -> { ok: true, url } (the base the API paths hang off, '…/v1' added to a bare host) or { ok: false, error,
 * plainHttp? } in words. A bare address means https, except for this phone itself (127.0.0.1 / localhost), which is plain http. Plain http
 * to any other machine is refused: the Android app only reaches other machines over https, so an http address there could never connect.
 * Credentials in the URL are refused too: a key goes in the key field, where it is kept out of the settings blob.
 */
export function checkBaseUrl(raw) {
  const s = str(raw, 300);
  if (!s) return { ok: false, error: 'Add the server address.' };
  let u;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) u = new URL(s);
    else { const host = s.split(/[/:]/)[0]; u = new URL(`${isHomeNetworkHost(host.replace(/^\[|\]$/g, '')) || host.startsWith('[') ? 'http' : 'https'}://${s}`); }
  } catch { return { ok: false, error: 'That is not a web address. Use one like https://llm.example.com or https://api.example.com/v1.' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'The address must start with https://.' };
  if (u.username || u.password) return { ok: false, error: 'Put the key in the Key field, not in the address.' };
  if (u.search || u.hash) return { ok: false, error: 'Leave out anything after ? or # in the address.' };
  if (u.protocol === 'http:' && !isHomeNetworkHost(u.hostname)) {
    return { ok: false, plainHttp: true, error: 'A server on the internet needs https, like https://llm.example.com. Plain http works only for a server on your home Wi-Fi, like http://192.168.1.20:8080.' };
  }
  const path = u.pathname.replace(/\/+$/, '');
  return { ok: true, url: `${u.protocol}//${u.host}${path || '/v1'}` };
}

/** checkBaseUrl's address, or null when it is refused. */
export function normalizeBaseUrl(raw) { const r = checkBaseUrl(raw); return r.ok ? r.url : null; }

/**
 * The models a phone can run, from ASOM's starter catalogue (catalogue.starter.v1, chat models for phones; December 2026). Shown in
 * Settings > Radio whether or not ASOM is there, so the choice is visible before anything is installed. ASOM downloads and runs them;
 * Runout never downloads a model file. sizeBytes is the download; ramBytes the free memory ASOM asks for.
 */
export const PHONE_MODELS = Object.freeze([
  { id: 'qwen3-1.7b', name: 'Qwen3 1.7B', sizeBytes: 1834426016, ramBytes: 2384461824, licence: 'Apache-2.0', pick: true, goodFor: 'The best talk a phone can run: links that follow the songs and the weather. Needs a recent phone.' },
  { id: 'smollm2-1.7b-instruct-q4km', name: 'SmolLM2 1.7B', sizeBytes: 1055609536, ramBytes: 1773142016, licence: 'Apache-2.0', goodFor: 'Good, plain talk from a smaller download.' },
  { id: 'qwen3-0.6b', name: 'Qwen3 0.6B', sizeBytes: 639446688, ramBytes: 1189085184, licence: 'Apache-2.0', goodFor: 'Short, simple links; quick on older phones.' },
  { id: 'qwen2.5-0.5b-instruct-q4km', name: 'Qwen2.5 0.5B', sizeBytes: 491400032, ramBytes: 831520768, licence: 'Apache-2.0', goodFor: 'The smallest that still reads well: one or two lines a break.' },
  { id: 'smollm2-360m-instruct-q8', name: 'SmolLM2 360M', sizeBytes: 386404992, ramBytes: 785383424, licence: 'Apache-2.0', goodFor: 'Very small and fast; the talk repeats itself.' },
  { id: 'smollm2-135m-instruct-q4km', name: 'SmolLM2 135M', sizeBytes: 105454432, ramBytes: 467664896, licence: 'Apache-2.0', goodFor: 'Tiny: a quick check that the setup works, not for listening.' },
].map((m) => Object.freeze(m)));

function readBlob(storage) {
  try { const j = JSON.parse(storage.getItem(SETTINGS_STORE)); return j && typeof j === 'object' ? j : null; } catch { return null; }
}

export function readSecret(storage, name) {
  const k = SECRET_STORES[name];
  if (!k) return '';
  try { return str(secretsFor(storage).getItem(k), 400); } catch { return ''; }
}

export function saveSecret(storage, name, value) {
  const k = SECRET_STORES[name];
  if (!k) return false;
  const v = str(value, 400);
  const box = secretsFor(storage);
  try { if (!v) box.removeItem(k); else box.setItem(k, v); return true; } catch { return false; }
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
  const c = b.anthropic && typeof b.anthropic === 'object' ? b.anthropic : {};
  return {
    provider,
    anthropic: { hasKey: hasClaude, model: anthropicModelId(c.model) },
    openai: { baseUrl: normalizeBaseUrl(o.baseUrl) || '', model: str(o.model, 120), hasKey: !!readSecret(storage, 'openai') },
    asom: { model: str(a.model, 120), port: asomPort(a.port), hasToken: !!readSecret(storage, 'asom') },
    location: readLocation(storage),
    callMe: b.callMe === true,
  };
}

/** Change one non-secret setting: 'provider' | 'anthropic.model' | 'openai.baseUrl' | 'openai.model' | 'asom.model' | 'asom.port' | 'callMe'. Returns false when the value is refused. */
export function saveStationSetting(storage, path, value) {
  const b = readBlob(storage) || {};
  const next = { provider: b.provider, ...(b.anthropic && typeof b.anthropic === 'object' ? { anthropic: { ...b.anthropic } } : {}), openai: { ...(b.openai || {}) }, asom: { ...(b.asom || {}) }, ...(b.callMe === true ? { callMe: true } : {}) };
  if (path === 'provider') { if (!PROVIDER_IDS.includes(value)) return false; next.provider = value; }
  else if (path === 'anthropic.model') { if (!ANTHROPIC_MODELS.some((m) => m.id === value)) return false; next.anthropic = { ...(next.anthropic || {}), model: value }; }
  else if (path === 'openai.baseUrl') { const v = str(value, 300); if (v && !normalizeBaseUrl(v)) return false; next.openai.baseUrl = v ? normalizeBaseUrl(v) : ''; }
  else if (path === 'openai.model') next.openai.model = str(value, 120);
  else if (path === 'asom.model') next.asom.model = str(value, 120);
  else if (path === 'asom.port') { if (asomPort(value) !== value) return false; if (value === ASOM_DEFAULT_PORT) delete next.asom.port; else next.asom.port = value; }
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

/** Does the chosen writer run on this phone? ASOM (127.0.0.1) does, and so does an OpenAI-compatible server on this phone's own loopback
 *  (llama.cpp and the like); Claude, any other OpenAI-compatible server (on the internet or elsewhere on the home network) and no writer do not. */
export function writerOnPhone(s) {
  if (!s || !providerReady(s).ok) return false;
  if (s.provider === 'asom') return true;
  if (s.provider !== 'openai') return false;
  try { return isPhoneHost(new URL(s.openai.baseUrl).hostname); } catch { return false; }
}

/** One line for a station row: who writes the talk. */
export function writerLabel(s) {
  if (!providerReady(s).ok) return '';
  return s.provider === 'anthropic' ? `Claude ${(ANTHROPIC_MODELS.find((m) => m.id === s.anthropic.model) || ANTHROPIC_MODELS[0]).label}` : s.provider === 'asom' ? `${s.asom.model} via ASOM` : s.openai.model;
}
