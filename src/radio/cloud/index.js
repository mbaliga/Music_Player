// index.js — the You and You City stations: the offline You Radio show (src/radio/offline) with Claude writing the talk and the weather
// and city in the facts. Lazy-loaded only when one of these stations starts or its settings are opened.
//
//   cloudEnvFor(station, { focus, getKey, online, hosts }) -> env.cloud for createOfflineSession
//   key helpers (the listener's own Claude API key, kept on this phone only) and city helpers (Open-Meteo geocoding)

import { createClaudeWriter } from './claude-writer.js';
import { createCloudContext, CLOUD_PURPOSES } from './context.js';
import { geocodeCity } from './weather.js';

export { geocodeCity, CLOUD_PURPOSES };
export const KEY_STORE = 'runout.radio.claudeKey.v1';

/** Is this a plausible Anthropic API key? (format only; the API is the judge) */
export const looksLikeKey = (k) => typeof k === 'string' && /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k.trim());
export function loadKey(storage) { try { return (storage && storage.getItem(KEY_STORE)) || ''; } catch { return ''; } }
export function saveKey(storage, k) { try { if (!k) storage.removeItem(KEY_STORE); else storage.setItem(KEY_STORE, k.trim()); return true; } catch { return false; } }
/** last 4 characters, for "Key ending in …abcd" */
export const keyHint = (k) => (k && k.length > 8 ? `…${k.slice(-4)}` : '');

// You: about the listener (library, listening, weather where they are now and then). You City: the city leads.
const ROTATIONS = {
  you: ['you', 'trivia', 'weather', 'banter', 'time', 'you', 'chat', 'sun', 'trivia', 'holiday', 'weather', 'banter'],
  city: ['city', 'weather', 'trivia', 'city', 'sun', 'banter', 'weather', 'time', 'city', 'you', 'holiday', 'chat'],
};

export function cloudEnvFor(station, { focus = 'you', getKey, online = () => true, hosts = { a: 'Casey', b: 'Jo' }, loadSdk = () => import('../../vendor/anthropic-sdk.mjs'), onError, onUsage } = {}) {
  const stationName = focus === 'city' ? 'You City' : 'You';
  return {
    stationName,
    director: { extraPurposes: CLOUD_PURPOSES, purposes: ROTATIONS[focus] || ROTATIONS.you },
    wrapContext: (base, { loadLocation }) => createCloudContext({ base, getLocation: loadLocation, focus, stationName, online }),
    wrapWriter: (fallback) => createClaudeWriter({ getKey, loadSdk, fallback, focus, hosts, online, onError, onUsage }),
  };
}
