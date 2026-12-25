// context.js — the You / You City ContextProvider: the offline context's facts (time, library, listening, sunrise and sunset) plus the
// weather where the listener is (Open-Meteo, weather.js) and, for You City, the city itself as a place fact. Weather is fetched at most
// every 20 minutes; a failed fetch marks the weather service 'down' for that snapshot, so the writer is told not to talk about it and
// the grounding verifier rejects any weather talk that slips through.
//
// Calls (src/radio/call): when the listener calls in, the show adds the call's facts to that one break (call.said, call.question,
// call.asked, trk.request: src/radio/call/facts.js; the transcript only, never the audio). `callFactIds` names the context facts the host
// may also use when answering a caller: the weather where they are, and for You City the city itself.

import { fetchWeather, weatherFacts } from './weather.js';

export const WEATHER_TTL_MS = 20 * 60 * 1000;

/**
 * base: the offline context (createOfflineContext). getLocation() -> { lat, lon, label } | null (the city the listener typed).
 * focus: 'you' | 'city'. stationName: shown and said ('You' / 'You City').
 */
export function createCloudContext({ base, getLocation, focus = 'you', stationName, fetchWeatherImpl = fetchWeather, now = () => Date.now(), online = () => true }) {
  let cache = null;   // { key, at, w }
  async function weatherFor(loc) {
    const key = `${loc.lat},${loc.lon}`;
    if (cache && cache.key === key && now() - cache.at < WEATHER_TTL_MS) return cache.w;
    if (!online()) return cache && cache.key === key ? cache.w : null;
    try { const w = await fetchWeatherImpl(loc); cache = { key, at: now(), w }; return w; } catch { return cache && cache.key === key ? cache.w : null; }
  }
  return {
    name: `cloud-context-${focus}`,
    playableCount: base.playableCount,
    callFactIds: focus === 'city' ? CALL_CONTEXT_IDS.city : CALL_CONTEXT_IDS.you,
    async getSnapshot(args = {}) {
      const snap = await base.getSnapshot(args);
      let loc = null; try { loc = getLocation(); } catch { loc = null; }
      const asOf = snap.takenAt;
      const facts = [...snap.facts];
      const status = { ...snap.serviceStatus };
      if (loc) {
        const w = await weatherFor(loc);
        if (w) { facts.push(...weatherFacts(w, { asOf, place: loc.label })); status.weather = 'ok'; }
        if (loc.label) {
          facts.push({ id: 'place.city', kind: 'place', value: { label: loc.label }, say: `you are in ${loc.label.split(',')[0]}`, asOf, ttlSec: 24 * 3600, source: 'listener', mentionable: true });
          status.place = 'ok';
        }
      }
      const memory = snap.memory ? { ...snap.memory, persona: { ...(snap.memory.persona || {}), ...(stationName ? { stationName } : {}) } } : snap.memory;
      return { ...snap, facts, serviceStatus: status, memory, place: loc && loc.label ? { label: loc.label.slice(0, 80) } : snap.place };
    },
  };
}

/** Context facts a host may use in the answer to a caller (besides the call's own facts). */
export const CALL_CONTEXT_IDS = Object.freeze({ you: ['weather.now', 'time.weekday'], city: ['place.city', 'weather.now', 'time.weekday'] });

/** The Director's extra break purposes for the cloud stations and the facts behind each (director.js reads these). */
export const CLOUD_PURPOSES = Object.freeze({
  weather: ['weather.now', 'forecast.today', 'forecast.rain', 'forecast.dry'],
  city: ['place.city', 'weather.now', 'sun.rise', 'sun.set', 'time.weekday'],
});
