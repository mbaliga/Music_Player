// identity.test.mjs — the six canned stations have original, genre-neutral names, short taglines, distinct leads and spread-out voices.
// Names are fictional by design (docs/RADIO_STATIONS.md). This is not a trademark clearance: no web search was made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATION_IDS } from '../support/canned-sim.mjs';
import { validatePackDoc } from '../../src/radio/canned/pack.js';
import { assignHostVoices } from '../../src/radio/canned/voices.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const docs = STATION_IDS.map((id) => JSON.parse(readFileSync(resolve(root, 'content/stations', `${id}.json`), 'utf8')));
const OLD = /kilo-?hertz|meridian|pirate 1400|static city|sunbelt|tape hiss/i;

test('names: unique, original, no dial number or call sign, no genre word, packs still valid', () => {
  const names = docs.map((d) => d.station.name);
  assert.equal(new Set(names).size, 6);
  for (const d of docs) {
    assert.deepEqual(validatePackDoc(d).errors, [], d.station.id);
    assert.doesNotMatch(d.station.name, /\d/, 'no frequency in the name');
    assert.doesNotMatch(d.station.name, /\b[KW][A-Z]{2,3}\b/, 'no call sign');
    assert.doesNotMatch(d.station.name, /\b(rock|soul|jazz|pop|hits|country|fm|am)\b/i, 'no genre or band word: the songs are the listener\'s');
    assert.ok(d.station.tagline.length <= 48, 'tagline is short');
    assert.doesNotMatch(JSON.stringify(d).replace(d.station.id, ""), OLD, `${d.station.id}: no leftover old station name in the script`);
  }
});

const dist = (a, b) => Math.hypot(a.rate - b.rate, a.pitch - b.pitch);
test('voices: hints in range, hosts within a station are apart, the leads of different stations are apart', () => {
  const leads = [];
  for (const d of docs) {
    const hs = d.station.hosts;
    for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) assert.ok(dist(hs[i].voice, hs[j].voice) >= 0.08, `${d.station.id}: ${hs[i].id} vs ${hs[j].id}`);
    for (const h of hs) { assert.ok(h.voice.rate >= 0.8 && h.voice.rate <= 1.3 && h.voice.pitch >= 0.8 && h.voice.pitch <= 1.3); if (h.role === 'host' || h.role === 'co-host') leads.push([d.station.id, h]); }
  }
  for (let i = 0; i < leads.length; i++) for (let j = i + 1; j < leads.length; j++) if (leads[i][0] !== leads[j][0]) assert.ok(dist(leads[i][1].voice, leads[j][1].voice) >= 0.06, `${leads[i][1].id} vs ${leads[j][1].id}`);
});

test('a phone with ONE voice (or none): every host still gets a distinct rate/pitch pair', () => {
  for (const d of docs) for (const voices of [[], [{ id: 'v1', name: 'English', lang: 'en-US', local: true }]]) {
    const a = assignHostVoices(d.station.hosts, voices);
    const seen = d.station.hosts.map((h) => a.byHost[h.id]);
    assert.equal(a.distinct, d.station.hosts.length, `${d.station.id}: every host audibly different (${voices.length} voices)`);
    for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) assert.ok(dist(seen[i], seen[j]) > 0.03, `${d.station.id} ${i}/${j} collapse`);
  }
});
