// The ON AIR lamp's provenance mark (R2-22): radium for what is made on this phone, alien for what comes from off it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stationProvenance } from '../src/radio/provenance.js';
import { writerOnPhone } from '../src/radio/cloud/settings-model.js';

const cfg = (provider, extra = {}) => ({
  provider, anthropic: { hasKey: true }, openai: { baseUrl: 'https://api.example.com/v1', model: 'm', hasKey: true, ...(extra.openai || {}) },
  asom: { model: 'qwen', port: 11435, hasToken: true }, location: null, callMe: false,
});

test('an internet stream is cloud; an offline show is native', () => {
  assert.equal(stationProvenance({ type: 'radio-browser', id: 'x' }, cfg('anthropic')), 'cloud');
  assert.equal(stationProvenance({ type: 'canned', id: 'lamplight' }, cfg('anthropic')), 'native');
  assert.equal(stationProvenance(null, null), 'cloud');
});

test('You Radio / You City follow their writer: Claude or a server off the phone is cloud; ASOM, a loopback server or no writer is native', () => {
  for (const type of ['ai-you', 'ai-you-city']) {
    assert.equal(stationProvenance({ type }, cfg('anthropic')), 'cloud');
    assert.equal(stationProvenance({ type }, cfg('openai')), 'cloud');
    assert.equal(stationProvenance({ type }, cfg('openai', { openai: { baseUrl: 'http://192.168.1.20:8080/v1' } })), 'cloud', 'another machine on the home network is off the phone');
    assert.equal(stationProvenance({ type }, cfg('openai', { openai: { baseUrl: 'http://127.0.0.1:8080/v1' } })), 'native');
    assert.equal(stationProvenance({ type }, cfg('asom')), 'native');
    assert.equal(stationProvenance({ type }, cfg('off')), 'native', 'the offline hosts');
  }
  assert.equal(writerOnPhone(cfg('openai', { openai: { baseUrl: 'http://localhost:8080/v1' } })), true);
  assert.equal(writerOnPhone(cfg('anthropic')), false);
  assert.equal(writerOnPhone(null), false);
});

test('the lamp CSS: radium round by default, the cloud diamond only when on air from off the phone, TALK / MUSIC round lamps (R2-22, R2-23)', async () => {
  const css = await readFile(new URL('../src/radio/radio.css', import.meta.url), 'utf8');
  assert.match(css, /\.set-lamp\[data-on="true"\] \.set-lamp-dot \{[^}]*provenance-native/);
  assert.match(css, /\.set-lamp\[data-on="true"\]\[data-source="cloud"\]:not\(\[data-phase="error"\]\) \.set-lamp-dot \{[^}]*rotate\(45deg\)[^}]*provenance-cloud/);
  assert.match(css, /\.set-meter-l i \{[^}]*border-radius: 50%/);
});
