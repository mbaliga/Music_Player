// weather.js — weather and city lookups for the You and You City stations, from Open-Meteo (open-meteo.com): free, no account, no key.
// Only a city-level position (rounded to 0.1 degree, ~11 km) or the typed city name is sent. Pure apart from the injected fetch.

export const FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';

// WMO weather codes -> plain words (the grounding verifier knows these words as weather talk, so they need a weather fact)
const WMO = [
  [[0], 'clear skies'], [[1], 'mostly clear skies'], [[2], 'partly cloudy skies'], [[3], 'overcast skies'],
  [[45, 48], 'fog'], [[51, 53, 55, 56, 57], 'drizzle'], [[61, 63, 66, 80, 81], 'rain'], [[65, 67, 82], 'heavy rain'],
  [[71, 73, 75, 77, 85, 86], 'snow'], [[95, 96, 99], 'thunderstorms'],
];
export const wmoWords = (code) => { for (const [codes, w] of WMO) if (codes.includes(code)) return w; return null; };
const round1 = (x) => Math.round(x * 10) / 10;

/** Typed city -> { lat, lon, label } (the first match), or null. */
export async function geocodeCity(name, { fetchImpl = globalThis.fetch, signal } = {}) {
  const q = String(name || '').trim().slice(0, 80);
  if (!q || !fetchImpl) return null;
  const r = await fetchImpl(`${GEOCODE}?${new URLSearchParams({ name: q, count: '1', language: 'en', format: 'json' })}`, { signal });
  if (!r.ok) throw new Error(`city lookup answered ${r.status}`);
  const j = await r.json();
  const hit = j && Array.isArray(j.results) && j.results[0];
  if (!hit || !Number.isFinite(hit.latitude) || !Number.isFinite(hit.longitude)) return null;
  const label = [hit.name, hit.admin1 && hit.admin1 !== hit.name ? hit.admin1 : null, hit.country].filter(Boolean).join(', ').slice(0, 60);
  return { lat: round1(hit.latitude), lon: round1(hit.longitude), label };
}

/** Now + the rest of today -> { temp, feels, words, wind, high, low, rainChance, rainFromHour } (metric). */
export async function fetchWeather({ lat, lon }, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (!fetchImpl || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const q = new URLSearchParams({
    latitude: String(round1(lat)), longitude: String(round1(lon)), timezone: 'auto', forecast_days: '1',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
    hourly: 'precipitation_probability', daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
  });
  const r = await fetchImpl(`${FORECAST}?${q}`, { signal });
  if (!r.ok) throw new Error(`weather answered ${r.status}`);
  return parseWeather(await r.json());
}

export function parseWeather(j) {
  const c = j && j.current;
  if (!c || !Number.isFinite(c.temperature_2m)) return null;
  const out = { temp: Math.round(c.temperature_2m), feels: Number.isFinite(c.apparent_temperature) ? Math.round(c.apparent_temperature) : null,
    words: wmoWords(c.weather_code), wind: Number.isFinite(c.wind_speed_10m) ? Math.round(c.wind_speed_10m) : null, high: null, low: null, rainChance: null, rainFromHour: null };
  const d = j.daily;
  if (d) {
    if (Array.isArray(d.temperature_2m_max) && Number.isFinite(d.temperature_2m_max[0])) out.high = Math.round(d.temperature_2m_max[0]);
    if (Array.isArray(d.temperature_2m_min) && Number.isFinite(d.temperature_2m_min[0])) out.low = Math.round(d.temperature_2m_min[0]);
    if (Array.isArray(d.precipitation_probability_max) && Number.isFinite(d.precipitation_probability_max[0])) out.rainChance = d.precipitation_probability_max[0];
  }
  const h = j.hourly, nowH = typeof c.time === 'string' ? Number(c.time.slice(11, 13)) : null;
  if (h && Array.isArray(h.precipitation_probability) && Array.isArray(h.time) && nowH != null) {
    for (let i = 0; i < h.time.length; i++) { const hr = Number(String(h.time[i]).slice(11, 13)); if (hr > nowH && h.precipitation_probability[i] >= 50) { out.rainFromHour = hr; break; } }
  }
  return out;
}

const hourWords = (h) => (h === 0 ? 'midnight' : h === 12 ? 'noon' : h < 12 ? `${h} in the morning` : h < 17 ? `${h - 12} in the afternoon` : `${h - 12} in the evening`);

/** weather -> context facts (kinds 'weather' / 'forecast', the says the verifier and the writer read) */
export function weatherFacts(w, { asOf, place = '' } = {}) {
  if (!w) return [];
  const where = place ? ` in ${place.split(',')[0]}` : '';
  const facts = [];
  const f = (id, kind, value, say, ttlSec) => ({ id, kind, value, say: say.slice(0, 160), asOf, ttlSec, source: 'open-meteo', mentionable: true });
  const now = `it is ${w.temp} degrees${w.words ? ` with ${w.words}` : ''}${where} right now${w.feels != null && Math.abs(w.feels - w.temp) >= 3 ? `, feeling like ${w.feels}` : ''}`;
  facts.push(f('weather.now', 'weather', w, now, 1800));
  const parts = [];
  if (w.high != null) parts.push(`a high of ${w.high}`);
  if (w.low != null) parts.push(`a low of ${w.low}`);
  if (parts.length) facts.push(f('forecast.today', 'forecast', { high: w.high, low: w.low }, `today brings ${parts.join(' and ')} degrees`, 3 * 3600));
  if (w.rainFromHour != null) facts.push(f('forecast.rain', 'forecast', { hour: w.rainFromHour }, `rain is likely from about ${hourWords(w.rainFromHour)}`, 3 * 3600));
  else if (w.rainChance != null && w.rainChance <= 10) facts.push(f('forecast.dry', 'forecast', { chance: w.rainChance }, 'no rain is expected today', 3 * 3600));
  return facts;
}
