// Settings > Radio > You and You City (src/radio/cloud/settings-ui.js) on a stand-in DOM: the writer choice as Hyle cells, keys saved to
// their own storage and cleared from the field, the Test buttons, ASOM's state and bouquet, and the city. No network: fetch is a stub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, byText, byLabel, flush } from './fake-dom.mjs';
import { memStorage, fetchStub, chatOk } from './helpers.mjs';
import { fetchHttp, ASOM_ADMIN } from '../../src/radio/cloud/providers.js';
import { SECRET_STORES, SETTINGS_STORE, LOCATION_STORE, ASOM_BASE, loadStationSettings } from '../../src/radio/cloud/settings-model.js';

const { mountStationSettings } = await import('../../src/radio/cloud/settings-ui.js');
const STARTER = JSON.parse(readFileSync(new URL('./fixtures/asom-catalogue.json', import.meta.url), 'utf8'));
const cell = (root, label) => root.find((e) => e.getAttribute('role') === 'radio' && e.textContent.startsWith(label));
const note = (root) => root.findAll((e) => e.className.includes('st-result') && !e.hidden).map((e) => e.textContent);

test('the writer choice is a row of Hyle cells; Off shows no panel; the choice is saved', () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage();
    const ui = mountStationSettings(host, { storage: st, http: async () => ({ status: 200, data: {} }), geo: null });
    const cells = host.findAll((e) => e.getAttribute('role') === 'radio');
    assert.deepEqual(cells.map((c) => c.className), Array(4).fill('hy-cell'));
    assert.equal(host.find((e) => e.getAttribute('role') === 'radiogroup').className, 'st-seg hy-cells');
    assert.equal(cell(host, 'Off').getAttribute('aria-checked'), 'true');
    assert.equal(host.findAll((e) => e.className.includes('st-panel')).length, 0);
    assert.ok(host.findAll((e) => e.className === 'hy-info').length >= 2, 'explanations sit behind info keys');
    assert.ok(host.findAll((e) => e.tagName === 'SELECT' || (e.tagName === 'INPUT' && e.getAttribute('type') === 'checkbox')).length === 0, 'no native selects or checkboxes');
    cell(host, 'Claude').click();
    assert.equal(JSON.parse(st.getItem(SETTINGS_STORE)).provider, 'anthropic');
    assert.equal(cell(host, 'Claude').getAttribute('aria-checked'), 'true');
    assert.ok(byLabel(host, 'Claude API key'));
    void ui;
  } finally { uninstall(); }
});

test('Claude: the key goes to its own storage entry, the field is cleared, only its last 4 show; Test reports in a note', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'anthropic' }) });
    const created = [];
    class Anthropic { constructor(o) { this.o = o; this.beta = { messages: { create: async (p) => { created.push({ key: o.apiKey, p }); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }; } } }; } }
    mountStationSettings(host, { storage: st, loadSdk: async () => ({ Anthropic }), geo: null });
    const field = byLabel(host, 'Claude API key');
    assert.equal(field.getAttribute('type'), 'password');
    assert.equal(field.className, 'st-hex st-field', 'styled like the capsule hex field');
    field.value = 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz';
    byText(host, 'button', 'Save').click();
    assert.equal(st.getItem(SECRET_STORES.anthropic), 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz');
    assert.equal(field.value, '', 'the field never keeps the key');
    assert.ok(host.textContent.includes('ending …wxyz'));
    assert.ok(!host.textContent.includes('FAKEFAKE'), 'the key itself is never on the page');
    byText(host, 'button', 'Test').click();
    await flush(); await flush();
    assert.equal(created.length, 1);
    assert.equal(created[0].p.max_tokens, 256);
    assert.deepEqual(note(host).slice(-1), ['✓ Claude answered. Your key works.']);
    byText(host, 'button', 'Remove key').click();
    assert.equal(st.getItem(SECRET_STORES.anthropic), null);
  } finally { uninstall(); }
});

test('Server (OpenAI-compatible): address normalised, models listed as cells, Test sends one tiny request to that server', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'openai' }) });
    const f = fetchStub((url) => (url.endsWith('/models') ? { status: 200, body: { data: [{ id: 'qwen3-4b' }, { id: 'llama-3.2-3b' }] } } : chatOk('ok')));
    mountStationSettings(host, { storage: st, http: fetchHttp(f), geo: null });
    const base = byLabel(host, 'Server address');
    base.value = 'ftp://nope'; base.dispatch('change');
    assert.equal(base.getAttribute('aria-invalid'), 'true');
    assert.match(note(host).join(' '), /not a web address/);
    base.value = '192.168.1.20:8080'; base.dispatch('change');
    assert.equal(loadStationSettings(st).openai.baseUrl, 'http://192.168.1.20:8080/v1');
    byText(host, 'button', 'List models').click();
    await flush(); await flush();
    assert.equal(f.calls[0].url, 'http://192.168.1.20:8080/v1/models');
    cell(host, 'llama-3.2-3b').click();
    assert.equal(loadStationSettings(st).openai.model, 'llama-3.2-3b');
    assert.equal(byLabel(host, 'Model name').value, 'llama-3.2-3b');
    const key = byLabel(host, 'Server key');
    key.value = 'local-secret-1234'; key.dispatch('keydown', { key: 'Enter' });
    assert.equal(st.getItem(SECRET_STORES.openai), 'local-secret-1234');
    byText(host, 'button', 'Test').click();
    await flush(); await flush();
    const chat = f.calls.find((c) => c.url.endsWith('/chat/completions'));
    assert.equal(chat.init.headers.Authorization, 'Bearer local-secret-1234');
    assert.equal(chat.body.model, 'llama-3.2-3b');
    assert.equal(chat.body.max_tokens, 16);
    assert.match(note(host).slice(-1)[0], /^✓ llama-3\.2-3b answered/);
  } finally { uninstall(); }
});

test('ASOM: "not running" in plain words; when running, its models as cells and its catalogue as the bouquet, downloaded by ASOM', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'asom' }), [SECRET_STORES.asom]: 'asom-tok' });
    let up = false;
    const f = fetchStub((url) => {
      if (!up) throw new TypeError('connection refused');
      if (url === `${ASOM_BASE}/models`) return { status: 200, body: { data: [{ id: 'qwen3-1.7b', owned_by: 'asom-local' }, { id: 'llama-3.3-70b', owned_by: 'groq' }] } };
      if (url === `${ASOM_ADMIN}/catalogue`) return { status: 200, body: { catalogue: STARTER } };
      return chatOk('ok');
    });
    mountStationSettings(host, { storage: st, http: fetchHttp(f), geo: null });
    await flush(); await flush();
    assert.match(host.textContent, /ASOM is not running on this phone/);
    up = true;
    byText(host, 'button', 'Look again').click();
    await flush(); await flush(); await flush();
    assert.match(host.textContent, /ASOM is running\. 2 models ready\./);
    cell(host, 'qwen3-1.7b').click();
    assert.equal(loadStationSettings(st).asom.model, 'qwen3-1.7b');
    const rows = host.findAll((e) => e.className === 'st-bq');
    assert.deepEqual(rows.map((r) => r.getAttribute('data-installed')), ['false', 'false', 'true', 'false']);
    assert.match(host.textContent, /ASOM does the download/);
    assert.ok(!host.findAll((e) => e.tagName === 'BUTTON').some((b) => /download/i.test(b.textContent)), 'Runout offers no download button of its own');
    assert.ok(!host.findAll((e) => e.tagName === 'A').length, 'and no download link');
    for (const c of f.calls) assert.ok(c.url.startsWith('http://127.0.0.1:11435/'));
    byText(host, 'button', 'Test').click();
    await flush(); await flush();
    assert.match(note(host).slice(-1)[0], /^✓ qwen3-1\.7b answered/);
  } finally { uninstall(); }
});

test('the city: typed and looked up, or from the phone when asked (rounded to city level); granted-already is used without a prompt', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage();
    const asked = [];
    const geo = {
      geolocation: { getCurrentPosition: (ok) => { asked.push(1); ok({ coords: { latitude: 17.38512, longitude: 78.48667 } }); } },
      permissions: { query: async () => ({ state: 'prompt' }) },
    };
    mountStationSettings(host, { storage: st, geo, geocode: async (q) => (q === 'Pune' ? { lat: 18.5, lon: 73.9, label: 'Pune, Maharashtra, India' } : null) });
    await flush();
    assert.equal(asked.length, 0, 'never asks for the location unprompted');
    const city = byLabel(host, 'Your city');
    city.value = 'Atlantis'; byText(host, 'button', 'Find').click(); await flush();
    assert.match(note(host).join(' '), /No place called "Atlantis"/);
    city.value = 'Pune'; byText(host, 'button', 'Find').click(); await flush();
    assert.deepEqual(JSON.parse(st.getItem(LOCATION_STORE)), { lat: 18.5, lon: 73.9, label: 'Pune, Maharashtra, India' });
    assert.match(host.textContent, /City: Pune, Maharashtra, India/);
    byText(host, 'button', 'Use this phone\'s location').click(); await flush();
    assert.deepEqual(JSON.parse(st.getItem(LOCATION_STORE)), { lat: 17.4, lon: 78.5, label: '' });
    assert.equal(asked.length, 1);

    // a phone that already allowed location, and no city yet: the default comes from the phone, quietly
    const two = installDom();
    const st2 = memStorage();
    mountStationSettings(two.host, { storage: st2, geo: { ...geo, permissions: { query: async () => ({ state: 'granted' }) } } });
    await flush(); await flush();
    assert.deepEqual(JSON.parse(st2.getItem(LOCATION_STORE)), { lat: 17.4, lon: 78.5, label: '' });
  } finally { uninstall(); }
});

test('static: the Stations settings never log, and keys never reach the settings blob or the page', () => {
  for (const f of ['settings-ui.js', 'providers.js', 'settings-model.js', 'writer.js', 'index.js']) {
    const src = readFileSync(new URL(`../../src/radio/cloud/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /console\.(log|info|warn|error|debug)/, f);
  }
  const page = readFileSync(new URL('../../src/settings/page.js', import.meta.url), 'utf8');
  assert.match(page, /import\('\.\.\/radio\/cloud\/settings-ui\.js'\)/, 'the Stations settings load lazily, from the Radio group');
  assert.doesNotMatch(page, /^import .*radio\/cloud/m, 'and never statically with Settings');
});
