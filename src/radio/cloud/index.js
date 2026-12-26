// index.js — the You and You City stations: the offline You Radio show (src/radio/offline) with a model writing the talk and the weather
// and city in the facts. Lazy-loaded only when one of these stations starts or the Stations settings are opened.
//
//   cloudEnvFor(station, { focus, storage, online, hosts, http?, loadSdk?, onError?, onUsage? }) -> env.cloud for createOfflineSession
//   Who writes is the listener's choice in Settings > Radio (settings-model.js); with none, or when it fails, the offline writer does.

import { createCloudWriter } from './writer.js';
import { createCloudContext, CLOUD_PURPOSES } from './context.js';
import { geocodeCity } from './weather.js';
import { providerFromSettings, pickHttp } from './providers.js';
import { loadStationSettings, readSecret } from './settings-model.js';

export { geocodeCity, CLOUD_PURPOSES };

// You: about the listener (library, listening, weather where they are now and then). You City: the city leads.
const ROTATIONS = {
  you: ['you', 'trivia', 'weather', 'banter', 'time', 'you', 'chat', 'sun', 'trivia', 'holiday', 'weather', 'banter'],
  city: ['city', 'weather', 'trivia', 'city', 'sun', 'banter', 'weather', 'time', 'city', 'you', 'holiday', 'chat'],
};

export function cloudEnvFor(station, { focus = 'you', storage, online = () => true, hosts = { a: 'Casey', b: 'Jo' }, http = pickHttp(), loadSdk = () => import('../../vendor/anthropic-sdk.mjs'), onError, onUsage } = {}) {
  const stationName = focus === 'city' ? 'You City' : 'You';
  const settings = loadStationSettings(storage);
  const provider = providerFromSettings(settings, { readSecret: (n) => readSecret(storage, n), http, loadSdk });
  return {
    stationName,
    provider: provider ? provider.id : null,
    director: { extraPurposes: CLOUD_PURPOSES, purposes: ROTATIONS[focus] || ROTATIONS.you },
    wrapContext: (base, { loadLocation }) => createCloudContext({ base, getLocation: loadLocation, focus, stationName, online }),
    wrapWriter: (fallback) => createCloudWriter({ provider, fallback, focus, hosts, online, onError, onUsage }),
  };
}
