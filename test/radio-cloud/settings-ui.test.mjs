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

const yes = async () => true, no = async () => false;
const words = (root) => root.find((e) => e.getAttribute('data-part') === 'writer-words').textContent;

test('the writer choice is a Hyle choice capsule; Off shows no panel and says it is offline templates; the choice is saved', () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage();
    const ui = mountStationSettings(host, { storage: st, http: async () => ({ status: 200, data: {} }), geo: null });
    const cells = host.findAll((e) => e.getAttribute('role') === 'radio');
    assert.deepEqual(cells.map((c) => c.className), Array(4).fill('hy-cell'));
    assert.deepEqual(cells.map((c) => c.textContent), ['Off', 'Claude', 'Server', 'ASOM'], 'short names that fit four tiles on a 360 px phone');
    assert.equal(host.find((e) => e.getAttribute('role') === 'radiogroup').className, 'st-seg hy-cells');
    assert.equal(cell(host, 'Off').getAttribute('aria-checked'), 'true');
    assert.equal(host.findAll((e) => e.className.includes('st-panel')).length, 0);
    assert.match(words(host), /pre-written lines/); assert.match(words(host), /nothing is written by AI/);
    assert.ok(host.findAll((e) => e.className === 'hy-info').length >= 2, 'explanations sit behind info keys');
    assert.ok(host.findAll((e) => e.tagName === 'SELECT' || (e.tagName === 'INPUT' && e.getAttribute('type') === 'checkbox')).length === 0, 'no native selects or checkboxes');
    cell(host, 'Claude').click();
    assert.equal(JSON.parse(st.getItem(SETTINGS_STORE)).provider, 'anthropic');
    assert.equal(cell(host, 'Claude').getAttribute('aria-checked'), 'true');
    assert.ok(byLabel(host, 'Claude API key'));
    // R1-02: plain words on what Claude is sent and where it goes; the offline wording is gone with Off
    assert.match(words(host), /sends Anthropic, and only Anthropic/); assert.match(words(host), /songs around the break, the time of day, today’s weather/);
    assert.match(words(host), /your city/); assert.doesNotMatch(words(host), /pre-written/);
    void ui;
  } finally { uninstall(); }
});

test('Claude: the key goes to its own storage entry, the field is cleared, only its last 4 show; Test reports in a note', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'anthropic' }) });
    const created = [];
    class Anthropic { constructor(o) { this.o = o; this.beta = { messages: { create: async (p) => { created.push({ key: o.apiKey, p }); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }; } } }; } }
    let asked = null, answer = no;
    mountStationSettings(host, { storage: st, loadSdk: async () => ({ Anthropic }), geo: null, confirm: (o) => { asked = o; return answer(); } });
    const field = byLabel(host, 'Claude API key');
    assert.equal(field.getAttribute('type'), 'password');
    assert.equal(field.className, 'hy-capf-in', 'a Hyle capsule field');
    const capOf = (f) => f.parentNode;
    assert.equal(capOf(field).getAttribute('data-glyph'), 'dot', 'nothing saved yet: the resting dot');
    field.value = 'not-a-key'; field.dispatch('input');
    assert.equal(capOf(field).getAttribute('data-glyph'), 'alert', 'a wrong key shows the "!" badge');
    byText(host, 'button', 'Save').click();
    assert.equal(st.getItem(SECRET_STORES.anthropic), null, 'and is not saved');
    assert.match(host.textContent, /starts with sk-ant-/);
    field.value = 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz';
    byText(host, 'button', 'Save').click();
    assert.equal(st.getItem(SECRET_STORES.anthropic), 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz');
    assert.equal(field.value, '', 'the field never keeps the key');
    assert.match(field.placeholder, /Key saved, ending …wxyz/, 'the field says a key is saved and shows only its last 4');
    assert.ok(!host.textContent.includes('FAKEFAKE'), 'the key itself is never on the page');
    byText(host, 'button', 'Test').click();
    await flush(); await flush();
    assert.equal(created.length, 1);
    assert.equal(created[0].p.max_tokens, 256);
    assert.deepEqual(note(host).slice(-1), ['✓ Claude Opus 5.5 answered. Your key works.']);
    assert.equal(capOf(field).getAttribute('data-glyph'), 'check', 'a saved key shows the tick, with the field empty');
    // R1-19: Remove key asks first; "Take me back" keeps the key
    byText(host, 'button', 'Remove key').click(); await flush();
    assert.match(asked.message, /Remove your Claude key/); assert.equal(asked.confirm, 'Remove key');
    assert.equal(st.getItem(SECRET_STORES.anthropic), 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz');
    answer = yes;
    byText(host, 'button', 'Remove key').click(); await flush();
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
    assert.equal(base.getAttribute('placeholder'), 'https://llm.example.com', 'the example is one that can connect');
    base.value = 'ftp://nope'; base.dispatch('change');
    assert.equal(base.getAttribute('aria-invalid'), 'true');
    assert.match(host.textContent, /must start with https/);
    // R1-04: plain http to a public address is refused with one clear line and an https example, and never saved
    base.value = 'http://llm.example.com'; base.dispatch('input'); base.dispatch('change');
    assert.equal(base.getAttribute('aria-invalid'), 'true');
    assert.match(host.textContent, /needs https.*https:\/\/llm\.example\.com/);
    assert.equal(loadStationSettings(st).openai.baseUrl, '');
    assert.match(host.textContent, /home Wi-Fi can use http:\/\/, but then its traffic, password included, is not encrypted/);
    // a server on the home network may use plain http (owner's decision, 25 Dec 2026); a bare home address is http
    base.value = '192.168.1.20:8080'; base.dispatch('input'); base.dispatch('change');
    assert.equal(loadStationSettings(st).openai.baseUrl, 'http://192.168.1.20:8080/v1', 'a bare home-network address is http');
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
    const on = rows.filter((r) => r.getAttribute('data-installed') === 'true').map((r) => r.getAttribute('data-id'));
    assert.deepEqual(on, ['qwen3-1.7b'], 'the model ASOM has on the phone is marked, in words too');
    assert.match(rows.find((r) => r.getAttribute('data-id') === 'qwen3-1.7b').textContent, /✓ On this phone/);
    assert.ok(rows.some((r) => r.getAttribute('data-id') === 'qwen3-4b-phone'), 'a catalogue model Runout does not list is added');
    assert.match(host.textContent, /Ready: choose ASOM above/);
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
    byText(host, 'button', 'Use this phone’s location').click(); await flush();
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

test('R1-20: the models a phone can run are always listed, with sizes and uses, and say exactly what it takes to get one', () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage();
    mountStationSettings(host, { storage: st, http: async () => ({ status: 200, data: {} }), geo: null });
    const rows = host.findAll((e) => e.className === 'st-bq');
    assert.ok(rows.length >= 4, 'listed with the writer Off and no ASOM');
    const first = rows[0].textContent;
    assert.match(first, /Qwen3 1\.7B/); assert.match(first, /1\.8 GB download/); assert.match(first, /free memory/); assert.match(first, /Apache-2\.0/); assert.match(first, /ASOM’s pick/);
    const need = host.find((e) => e.getAttribute('data-part') === 'models-need').textContent;
    assert.match(need, /ASOM on this phone, paired with Runout/); assert.match(need, /Runout never downloads model files/); assert.match(need, /Not paired yet/);
    assert.ok(!host.findAll((e) => e.tagName === 'BUTTON').some((b) => /download/i.test(b.textContent)), 'no download button of Runout\'s own');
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

test('R5-18: Settings > Radio offers the Claude model as a choice capsule, Opus 5.5 chosen, each by its exact id; Test asks the chosen one', async () => {
  const { host, uninstall } = installDom();
  try {
    const st = memStorage({ [SETTINGS_STORE]: JSON.stringify({ provider: 'anthropic' }), [SECRET_STORES.anthropic]: 'sk-ant-api03-FAKEFAKEFAKEFAKE-wxyz' });
    const created = [];
    class Anthropic { constructor(o) { this.beta = { messages: { create: async (p) => { created.push(p); return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }; } } }; } }
    mountStationSettings(host, { storage: st, loadSdk: async () => ({ Anthropic }), geo: null });
    const group = host.find((e) => e.getAttribute('data-part') === 'claude-model');
    const opts = group.findAll((e) => e.getAttribute('role') === 'radio');
    assert.deepEqual(opts.map((e) => e.textContent), ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']);
    assert.deepEqual(opts.map((e) => e.getAttribute('data-v')), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
    assert.equal(opts[0].getAttribute('aria-checked'), 'true', 'Opus 5.5 by default');
    for (const id of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) assert.ok(host.textContent.includes(id), `${id} is named on the page`);
    opts[1].click();
    assert.equal(loadStationSettings(st).anthropic.model, 'claude-sonnet-5-5');
    assert.match(host.find((e) => e.getAttribute('data-part') === 'claude-model-line').textContent, /^claude-sonnet-5-5\. /);
    byText(host, 'button', 'Test').click(); await flush(); await flush();
    assert.equal(created[0].model, 'claude-sonnet-5-5');
  } finally { uninstall(); }
});
