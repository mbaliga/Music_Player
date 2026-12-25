// provenance.js — where a station's sound and words come from, for Hyle's provenance mark (pure).
// Hyle: radium (provenance.native, a round lamp) for what is made on this phone; alien (provenance.cloud, a diamond) for what comes from
// off it. An internet stream is cloud; an offline show is native; You Radio / You City are native when nobody writes them (the offline
// hosts) or an on-phone writer does (ASOM, a server on the phone's loopback), and cloud when Claude or another server writes them.
import { providerReady, writerOnPhone } from './cloud/settings-model.js';

const YOU = new Set(['ai-you', 'ai-you-city']);

/** station: { type }; cfg: loadStationSettings(...) -> 'native' | 'cloud' */
export function stationProvenance(station, cfg) {
  const type = station && station.type;
  if (type === 'canned') return 'native';
  if (YOU.has(type)) return cfg && providerReady(cfg).ok && !writerOnPhone(cfg) ? 'cloud' : 'native';
  return 'cloud';
}
