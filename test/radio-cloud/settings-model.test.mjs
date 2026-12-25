// The You / You City settings model (src/radio/cloud/settings-model.js): which writer, its server and model, where secrets live.
import test from 'node:test';
import assert from 'node:assert/strict';
import { memStorage } from './helpers.mjs';
import {
  checkBaseUrl, PHONE_MODELS, isPhoneHost,
  loadStationSettings, saveStationSetting, saveSecret, readSecret, normalizeBaseUrl, providerReady, youCityReady, writerLabel,
  SETTINGS_STORE, SECRET_STORES, LOCATION_STORE,
} from '../../src/radio/cloud/settings-model.js';

test('defaults: no writer, nothing saved, no city; never throws on a broken or missing storage', () => {
  const s = loadStationSettings(memStorage());
  assert.equal(s.provider, 'off');
  assert.deepEqual(s.openai, { baseUrl: '', model: '', hasKey: false });
  assert.deepEqual(s.asom, { model: '', port: 11435, hasToken: false });
  assert.equal(s.location, null);
  assert.equal(loadStationSettings(null).provider, 'off');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(loadStationSettings(broken).provider, 'off');
  assert.equal(saveStationSetting(broken, 'provider', 'anthropic'), false);
  assert.equal(saveSecret(broken, 'anthropic', 'sk-ant-x'), false);
  assert.equal(loadStationSettings(memStorage({ [SETTINGS_STORE]: '{not json' })).provider, 'off');
});

test('a Claude key saved by the first build (no choice saved) means Claude writes, as it did then', () => {
  const st = memStorage({ [SECRET_STORES.anthropic]: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' });
  assert.equal(loadStationSettings(st).provider, 'anthropic');
  saveStationSetting(st, 'provider', 'off');
  assert.equal(loadStationSettings(st).provider, 'off', 'an explicit choice wins over the saved key');
});

test('secrets live under their own keys, never in the settings blob', () => {
  const st = memStorage();
  saveStationSetting(st, 'provider', 'openai');
  saveStationSetting(st, 'openai.baseUrl', 'https://192.168.1.20:8080');
  saveStationSetting(st, 'openai.model', 'qwen3-4b');
  saveSecret(st, 'openai', '  secret-openai-key-123  ');
  saveSecret(st, 'asom', 'tok-asom-999');
  assert.equal(readSecret(st, 'openai'), 'secret-openai-key-123');
  const blob = st.getItem(SETTINGS_STORE);
  assert.doesNotMatch(blob, /secret|tok-asom/);
  assert.deepEqual(JSON.parse(blob), { provider: 'openai', openai: { baseUrl: 'https://192.168.1.20:8080/v1', model: 'qwen3-4b' }, asom: {} });
  const s = loadStationSettings(st);
  assert.equal(s.openai.hasKey, true);
  assert.equal(s.asom.hasToken, true);
  assert.equal(JSON.stringify(s).includes('secret-openai-key-123'), false, 'the loaded settings carry key presence, not keys');
  saveSecret(st, 'openai', '');
  assert.equal(st.getItem(SECRET_STORES.openai), null, 'an empty value removes the key');
  assert.equal(saveSecret(st, 'nope', 'x'), false);
});

test('saveStationSetting refuses unknown paths, unknown writers and bad addresses', () => {
  const st = memStorage();
  assert.equal(saveStationSetting(st, 'provider', 'gpt'), false);
  assert.equal(saveStationSetting(st, 'openai.key', 'x'), false, 'keys never go through the blob');
  assert.equal(saveStationSetting(st, 'openai.baseUrl', 'ftp://x'), false);
  assert.equal(saveStationSetting(st, 'openai.baseUrl', 'https://user:pw@example.com/v1'), false, 'no credentials inside a URL');
  assert.equal(saveStationSetting(st, 'openai.baseUrl', ''), true, 'clearing is fine');
});

test('normalizeBaseUrl: adds /v1 to a bare host, keeps a given path, drops a trailing slash; a bare address is https except on this phone or the home network', () => {
  assert.equal(normalizeBaseUrl('192.168.1.20:8080'), 'http://192.168.1.20:8080/v1');
  assert.equal(normalizeBaseUrl('llm.example.com'), 'https://llm.example.com/v1');
  assert.equal(normalizeBaseUrl('localhost:8080'), 'http://localhost:8080/v1');
  assert.equal(normalizeBaseUrl('http://localhost:11434/'), 'http://localhost:11434/v1');
  assert.equal(normalizeBaseUrl('https://openrouter.ai/api/v1/'), 'https://openrouter.ai/api/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  for (const bad of ['', '   ', 'javascript:alert(1)', 'https://x.example/v1?key=abc', 'https://a:b@x.example', 'file:///etc']) assert.equal(normalizeBaseUrl(bad), null, bad);
});

test('readiness: each writer says what it is missing; You City needs a writer and a city', () => {
  const st = memStorage();
  assert.equal(providerReady(loadStationSettings(st)).ok, false);
  assert.match(youCityReady(loadStationSettings(st)).why, /needs a writer/);
  saveStationSetting(st, 'provider', 'anthropic');
  assert.match(providerReady(loadStationSettings(st)).why, /Claude API key/);
  saveSecret(st, 'anthropic', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
  assert.equal(providerReady(loadStationSettings(st)).ok, true);
  assert.match(youCityReady(loadStationSettings(st)).why, /needs your city/);
  st.setItem(LOCATION_STORE, JSON.stringify({ lat: 17.385, lon: 78.4867, label: 'Hyderabad, Telangana, India' }));
  const s = loadStationSettings(st);
  assert.deepEqual(s.location, { lat: 17.4, lon: 78.5, label: 'Hyderabad, Telangana, India' }, 'city level only');
  assert.equal(youCityReady(s).ok, true);
  assert.equal(writerLabel(s), 'Claude Opus 5.5', 'the default Claude, named');
  saveStationSetting(st, 'provider', 'openai');
  assert.match(providerReady(loadStationSettings(st)).why, /server address/);
  saveStationSetting(st, 'openai.baseUrl', 'https://10.0.0.2:8080');
  assert.match(providerReady(loadStationSettings(st)).why, /model name/);
  saveStationSetting(st, 'openai.model', 'qwen3-4b');
  assert.equal(writerLabel(loadStationSettings(st)), 'qwen3-4b');
  saveStationSetting(st, 'provider', 'asom');
  assert.match(providerReady(loadStationSettings(st)).why, /ASOM model/);
  saveStationSetting(st, 'asom.model', 'qwen3-1.7b');
  assert.equal(writerLabel(loadStationSettings(st)), 'qwen3-1.7b via ASOM');
});

test('checkBaseUrl (R1-04, owner decision 25 Dec): plain http to this phone and the home network; a public address needs https, said in one line', () => {
  for (const ok of ['https://192.168.1.20:8080', 'https://llm.example.com', 'http://127.0.0.1:8080', 'http://localhost:11434', 'http://[::1]:8080',
    'http://192.168.1.20:8080', 'http://10.0.0.2:11434', 'http://172.20.1.4:8080', 'http://my-pc.local:1234', 'http://nas:8080', 'http://[fd12::5]:8080']) assert.equal(checkBaseUrl(ok).ok, true, ok);
  for (const pub of ['http://llm.example.com', 'http://8.8.8.8:8080', 'http://172.32.0.1:8080', 'http://203.0.113.9']) {
    const r = checkBaseUrl(pub);
    assert.equal(r.ok, false, pub); assert.equal(r.plainHttp, true, pub);
    assert.match(r.error, /needs https/); assert.match(r.error, /https:\/\/llm\.example\.com/);
    assert.equal(normalizeBaseUrl(pub), null, 'refused everywhere, so it is never saved and never tried');
  }
  assert.equal(saveStationSetting(memStorage(), 'openai.baseUrl', 'http://llm.example.com'), false);
  assert.notEqual(saveStationSetting(memStorage(), 'openai.baseUrl', 'http://192.168.1.20:8080'), false);
  // an address saved by an older build that could never connect loads as "no address", so the panel asks for a working one
  const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'openai', openai: { baseUrl: 'http://llm.example.com/v1', model: 'm' } }) });
  assert.equal(loadStationSettings(st).openai.baseUrl, '');
  assert.equal(isPhoneHost('LOCALHOST'), true); assert.equal(isPhoneHost('192.168.1.2'), false);
});

test('PHONE_MODELS (R1-20): names, download sizes, memory, licence and what each is good for, all phone-sized', () => {
  assert.ok(PHONE_MODELS.length >= 4);
  assert.equal(PHONE_MODELS.filter((m) => m.pick).length, 1, 'one pick');
  for (const m of PHONE_MODELS) {
    assert.ok(m.id && m.name && m.licence && m.goodFor.length > 10, m.id);
    assert.ok(m.sizeBytes > 1e7 && m.sizeBytes < 2.5e9, `${m.id} fits a phone`);
    assert.ok(m.ramBytes > m.sizeBytes, `${m.id} memory`);
    assert.ok(Object.isFrozen(m));
  }
});

test('R5-18: the Claude model is a non-secret setting, Opus 5.5 by default, kept beside the other settings', () => {
  const st = memStorage();
  assert.equal(loadStationSettings(st).anthropic.model, 'claude-opus-5-5');
  saveStationSetting(st, 'openai.model', 'qwen3-4b');
  assert.equal(saveStationSetting(st, 'anthropic.model', 'claude-sonnet-5-5'), true);
  saveStationSetting(st, 'provider', 'anthropic');
  const s = loadStationSettings(st);
  assert.equal(s.anthropic.model, 'claude-sonnet-5-5');
  assert.equal(s.openai.model, 'qwen3-4b', 'other settings survive');
  saveStationSetting(st, 'callMe', true);
  assert.equal(loadStationSettings(st).anthropic.model, 'claude-sonnet-5-5', 'and it survives other saves');
  saveSecret(st, 'anthropic', 'sk-ant-api03-ABCDEFGHIJKL');
  assert.equal(writerLabel(loadStationSettings(st)), 'Claude Sonnet 5.5');
  st.setItem(SETTINGS_STORE, JSON.stringify({ provider: 'anthropic', anthropic: { model: 'claude-opus-4-1' } }));
  assert.equal(loadStationSettings(st).anthropic.model, 'claude-opus-5-5', 'an old or unknown id reads as the default');
  assert.ok(!st.getItem(SETTINGS_STORE).includes('sk-ant'), 'no key in the settings blob');
});
