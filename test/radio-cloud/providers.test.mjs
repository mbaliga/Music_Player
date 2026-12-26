// The provider layer (src/radio/cloud/providers.js): request shaping, selection, error kinds, key hygiene. Fetch and the SDK are stubs;
// nothing here touches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memStorage, fetchStub, chatOk, SCRIPT_JSON } from './helpers.mjs';
import {
  anthropicParams, anthropicProvider, chatBody, chatHeaders, openAICompatibleProvider, asomProvider, bouquetFrom, providerFromSettings,
  fetchHttp, capacitorHttp, pickHttp, extractJson, scrub, kindForStatus, ProviderError, ANTHROPIC_MODEL, ASOM_ADMIN,
} from '../../src/radio/cloud/providers.js';
import { loadStationSettings, saveStationSetting, saveSecret, readSecret, ASOM_BASE } from '../../src/radio/cloud/settings-model.js';
import { SCRIPT_SCHEMA, SCHEMA_HINT } from '../../src/radio/cloud/script.js';

const KEY = 'sk-ant-api03-THISISAFAKEKEYFORTESTS0123456789';

/** A stand-in for the vendored SDK: records each create() and answers with `reply` (an object, or a function of the params). */
function fakeSdk(reply) {
  const made = [];
  class Anthropic {
    constructor(opts) { this.opts = opts; made.push(this); this.created = []; const self = this; this.beta = { messages: { async create(p) { self.created.push(p); return typeof reply === 'function' ? reply(p) : reply; } } }; }
  }
  let loads = 0;
  return { loadSdk: async () => { loads++; return { Anthropic }; }, made, loads: () => loads };
}
const apiError = (status, message) => Object.assign(new Error(message), { status });

// ── anthropic ──
test('anthropic request: Opus 5.5, low effort, JSON schema, refusal fallbacks, cached system prompt, no thinking override', () => {
  const p = anthropicParams({ system: 'SYS', prompt: 'BREAK', schema: SCRIPT_SCHEMA });
  assert.equal(p.model, 'claude-opus-5-5');
  assert.equal(ANTHROPIC_MODEL, 'claude-opus-5-5');
  assert.equal(p.max_tokens, 4096);
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(p.fallbacks, 'default');
  assert.deepEqual(p.system, [{ type: 'text', text: 'SYS', cache_control: { type: 'ephemeral' } }]);
  assert.deepEqual(p.output_config, { effort: 'low', format: { type: 'json_schema', schema: SCRIPT_SCHEMA } });
  assert.deepEqual(p.messages, [{ role: 'user', content: 'BREAK' }]);
  assert.ok(!('thinking' in p), 'Opus 5.5 keeps its own (adaptive) thinking; disabling it is a 400');
  assert.ok(!('temperature' in p) && !('top_p' in p), 'sampling parameters are refused on this model');
  assert.deepEqual(anthropicParams({ system: 'S', prompt: 'P' }).output_config, { effort: 'low' }, 'no schema, no format');
});

test('anthropic: text comes back; the client is made once with the key, browser access, one retry', async () => {
  const sdk = fakeSdk({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: SCRIPT_JSON }], usage: { input_tokens: 5 } });
  const p = anthropicProvider({ getKey: () => KEY, loadSdk: sdk.loadSdk });
  const r = await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA });
  assert.equal(r.text, SCRIPT_JSON);
  await p.complete({ system: 'S', prompt: 'P' });
  assert.equal(sdk.made.length, 1);
  assert.equal(sdk.made[0].opts.apiKey, KEY);
  assert.equal(sdk.made[0].opts.dangerouslyAllowBrowser, true);
  assert.equal(sdk.made[0].opts.maxRetries, 1);
});

test('anthropic: refusal, a cut-off answer and an empty answer are errors the writer falls back on', async () => {
  for (const [reply, kind] of [
    [{ stop_reason: 'refusal', stop_details: { type: 'refusal', category: null }, content: [] }, 'refusal'],
    [{ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"utt' }] }, 'too_long'],
    [{ stop_reason: 'end_turn', content: [] }, 'bad_response'],
  ]) {
    const p = anthropicProvider({ getKey: () => KEY, loadSdk: fakeSdk(reply).loadSdk });
    await assert.rejects(p.complete({ system: 'S', prompt: 'P' }), (e) => e instanceof ProviderError && e.kind === kind, kind);
  }
});

test('anthropic: no key -> no_key without loading the SDK; API errors map to kinds and never carry the key', async () => {
  const sdk = fakeSdk({});
  await assert.rejects(anthropicProvider({ getKey: () => '  ', loadSdk: sdk.loadSdk }).complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'no_key');
  assert.equal(sdk.loads(), 0);
  for (const [status, kind] of [[401, 'bad_key'], [403, 'bad_key'], [402, 'billing'], [429, 'rate_limited'], [500, 'error'], [undefined, 'unreachable']]) {
    const p = anthropicProvider({ getKey: () => KEY, loadSdk: fakeSdk(() => { throw apiError(status, `failed for key ${KEY}`); }).loadSdk });
    await assert.rejects(p.complete({ system: 'S', prompt: 'P' }), (e) => {
      assert.equal(e.kind, kind, String(status));
      assert.ok(!e.message.includes(KEY), 'the key is never in a message');
      return true;
    });
  }
});

test('anthropic Test: one tiny request; ok on any answer, the error in words otherwise', async () => {
  const sdk = fakeSdk({ stop_reason: 'max_tokens', content: [] });
  const r = await anthropicProvider({ getKey: () => KEY, loadSdk: sdk.loadSdk }).test();
  assert.equal(r.ok, true);
  const sent = sdk.made.flatMap((c) => c.created);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].max_tokens, 256);
  assert.ok(!sent[0].output_config.format);
  const bad = await anthropicProvider({ getKey: () => KEY, loadSdk: fakeSdk(() => { throw apiError(401, 'invalid x-api-key'); }).loadSdk }).test();
  assert.deepEqual([bad.ok, bad.kind], [false, 'bad_key']);
  assert.match(bad.message, /did not accept this key/);
});

// ── openai-compatible ──
test('openai body: system + user, structured output by schema, the JSON hint in the system prompt; no schema when told not to', () => {
  const b = chatBody({ model: 'qwen3-4b', system: 'SYS', prompt: 'BREAK', schema: SCRIPT_SCHEMA, schemaHint: SCHEMA_HINT, maxTokens: 500 });
  assert.equal(b.model, 'qwen3-4b');
  assert.equal(b.stream, false);
  assert.equal(b.max_tokens, 500);
  assert.deepEqual(b.messages[1], { role: 'user', content: 'BREAK' });
  assert.equal(b.messages[0].role, 'system');
  assert.ok(b.messages[0].content.startsWith('SYS\n') && b.messages[0].content.includes('Answer with JSON only'));
  assert.deepEqual(b.response_format, { type: 'json_schema', json_schema: { name: 'show_script', strict: true, schema: SCRIPT_SCHEMA } });
  assert.ok(!('response_format' in chatBody({ model: 'm', system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA, useSchema: false })));
});

test('openai headers: Bearer only when there is a key (a local llama.cpp / Ollama server needs none)', () => {
  assert.deepEqual(chatHeaders(''), { 'Content-Type': 'application/json', Accept: 'application/json' });
  assert.equal(chatHeaders('abc').Authorization, 'Bearer abc');
});

test('openai: POSTs {base}/chat/completions with the key and reads the first choice', async () => {
  const f = fetchStub(() => chatOk(SCRIPT_JSON));
  const p = openAICompatibleProvider({ baseUrl: 'http://192.168.1.20:8080/v1/', getKey: () => 'k-123456', model: 'qwen3-4b', http: fetchHttp(f) });
  const r = await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA, schemaHint: SCHEMA_HINT });
  assert.equal(r.text, SCRIPT_JSON);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'http://192.168.1.20:8080/v1/chat/completions');
  assert.equal(f.calls[0].init.method, 'POST');
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer k-123456');
  assert.equal(f.calls[0].body.model, 'qwen3-4b');
  assert.ok(f.calls[0].body.response_format);
});

test('openai: a server that rejects response_format is asked again without it, and not asked with it again', async () => {
  const f = fetchStub((url, init, n) => (JSON.parse(init.body).response_format ? { status: 400, body: { error: { message: 'response_format not supported' } } } : chatOk('```json\n' + SCRIPT_JSON + '\n```')));
  const p = openAICompatibleProvider({ baseUrl: 'http://h:1/v1', model: 'm', http: fetchHttp(f) });
  const r = await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA });
  assert.deepEqual(extractJson(r.text), JSON.parse(SCRIPT_JSON));
  await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA });
  assert.deepEqual(f.calls.map((c) => !!c.body.response_format), [true, false, false]);
});

test('openai: errors map to kinds (key, model, rate, refusal, cut-off, unreachable, timeout) and never carry the key', async () => {
  const cases = [
    [() => ({ status: 401, body: { error: { message: 'bad key sk-secretsecret123' } } }), 'bad_key'],
    [() => ({ status: 404, body: { error: { message: 'model not found' } } }), 'model_unknown'],
    [() => ({ status: 429, body: 'slow down' }), 'rate_limited'],
    [() => ({ status: 500, body: { error: { message: 'boom with sk-secretsecret123' } } }), 'error'],
    [() => chatOk('', { finish_reason: 'content_filter' }), 'refusal'],
    [() => ({ status: 200, body: { choices: [{ message: { role: 'assistant', content: null, refusal: 'no' }, finish_reason: 'stop' }] } }), 'refusal'],
    [() => chatOk('{"utterances":[', { finish_reason: 'length' }), 'too_long'],
    [() => ({ status: 200, body: { nope: true } }), 'bad_response'],
    [() => { throw new TypeError('Failed to fetch'); }, 'unreachable'],
  ];
  for (const [h, kind] of cases) {
    const p = openAICompatibleProvider({ baseUrl: 'http://h:1/v1', getKey: () => 'sk-secretsecret123', model: 'm', http: fetchHttp(fetchStub(h)) });
    await assert.rejects(p.complete({ system: 'S', prompt: 'P' }), (e) => { assert.equal(e.kind, kind); assert.ok(!e.message.includes('sk-secretsecret123'), e.message); return true; });
  }
  // a server that never answers: the request is aborted at the timeout
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  const slow = openAICompatibleProvider({ baseUrl: 'http://h:1/v1', model: 'm', http: fetchHttp(hang), timeoutMs: 20 });
  await assert.rejects(slow.complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'timeout');
});

test('openai: listModels reads /models; Test sends one tiny request and counts a cut-off answer as working', async () => {
  const f = fetchStub((url) => (url.endsWith('/models') ? { status: 200, body: { object: 'list', data: [{ id: 'qwen3-4b', owned_by: 'llamacpp' }, { id: 7 }] } } : chatOk('ok', { finish_reason: 'length' })));
  const p = openAICompatibleProvider({ baseUrl: 'http://h:1/v1', model: 'qwen3-4b', http: fetchHttp(f) });
  assert.deepEqual(await p.listModels(), [{ id: 'qwen3-4b', ownedBy: 'llamacpp' }]);
  assert.equal(f.calls[0].init.method, 'GET');
  assert.ok(!f.calls[0].init.headers.Authorization);
  const t = await p.test();
  assert.equal(t.ok, true);
  assert.equal(f.calls[1].body.max_tokens, 16);
  assert.ok(!f.calls[1].body.response_format);
});

// ── ASOM ──
const STARTER = JSON.parse(readFileSync(new URL('./fixtures/asom-catalogue.json', import.meta.url), 'utf8'));

test('ASOM: the bouquet is the phone-sized chat models of its catalogue, in its order, with what is already installed', () => {
  const b = bouquetFrom({ catalogue: STARTER }, ['qwen3-1.7b']);
  assert.deepEqual(b.map((m) => m.id), ['smollm2-135m-instruct-q4km', 'qwen2.5-0.5b-instruct-q4km', 'qwen3-1.7b', 'qwen3-4b-phone']);
  const q = b.find((m) => m.id === 'qwen3-1.7b');
  assert.deepEqual([q.installed, q.starter, q.sizeBytes, q.licence], [true, true, 1834426016, 'Apache-2.0']);
  assert.ok(!b.some((m) => m.id === 'stories260k'), 'CI-only models are not offered');
  assert.ok(!b.some((m) => m.id === 'qwen3-embedding-0.6b'), 'embedding models are not offered');
  assert.ok(!b.some((m) => m.id === 'qwen3-14b'), 'desktop-only models are not offered');
  for (const m of b) assert.ok(!('url' in m) && !('files' in m), 'no download URL ever reaches Runout\'s UI');
  assert.deepEqual(bouquetFrom(null), []);
});

test('ASOM: talks to 127.0.0.1:11435 with its pairing token; status lists models and the bouquet; nothing is downloaded', async () => {
  const f = fetchStub((url) => {
    if (url === `${ASOM_BASE}/models`) return { status: 200, body: { data: [{ id: 'auto', owned_by: 'asom' }, { id: 'qwen3-1.7b', owned_by: 'asom-local' }] } };
    if (url === `${ASOM_ADMIN}/catalogue`) return { status: 200, body: { catalogue: STARTER, providers: {} } };
    if (url === `${ASOM_BASE}/chat/completions`) return chatOk(SCRIPT_JSON);
    return { status: 404, body: {} };
  });
  const p = asomProvider({ getToken: () => 'asom-token-1', model: 'qwen3-1.7b', http: fetchHttp(f) });
  const st = await p.status();
  assert.equal(st.running, true);
  assert.deepEqual(st.models.map((m) => [m.id, m.local]), [['auto', false], ['qwen3-1.7b', true]]);
  assert.equal(st.bouquet.find((m) => m.id === 'qwen3-1.7b').installed, true);
  await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA });
  assert.equal(ASOM_BASE, 'http://127.0.0.1:11435/v1');
  for (const c of f.calls) {
    assert.ok(c.url.startsWith('http://127.0.0.1:11435/'), c.url);
    assert.equal(c.init.headers.Authorization, 'Bearer asom-token-1');
    assert.doesNotMatch(c.url, /download|pull|huggingface|\.gguf/i);
  }
  assert.deepEqual(f.calls.map((c) => c.init.method), ['GET', 'GET', 'POST']);
});

test('ASOM: not running is an answer, not a crash; not paired and no engine are named', async () => {
  const down = asomProvider({ getToken: () => 't', model: 'm', http: fetchHttp(fetchStub(() => { throw new TypeError('ECONNREFUSED'); })) });
  const st = await down.status();
  assert.equal(st.running, false);
  assert.match(st.error, /ASOM is not running/);
  await assert.rejects(down.complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'unreachable');
  const unpaired = asomProvider({ getToken: () => 't', model: 'm', http: fetchHttp(fetchStub(() => ({ status: 401, body: { error: { message: 'unknown token', type: 'authentication_error', code: 'NOT_PAIRED' } } }))) });
  await assert.rejects(unpaired.complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'not_paired');
  assert.equal((await unpaired.status()).running, true);
  const noToken = asomProvider({ getToken: () => '', model: 'm', http: fetchHttp(fetchStub(() => chatOk('x'))) });
  await assert.rejects(noToken.complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'no_key');
  assert.equal(kindForStatus(501, 'LOCAL_ENGINE_ABSENT'), 'no_engine');
  assert.equal(kindForStatus(404, 'MODEL_UNKNOWN'), 'model_unknown');
  assert.equal(kindForStatus(401, 'TOKEN_REVOKED'), 'not_paired');
});

// ── selection and transport ──
test('providerFromSettings picks the chosen writer, or none when it is off or not set up', () => {
  const st = memStorage();
  const sel = () => providerFromSettings(loadStationSettings(st), { readSecret: (n) => readSecret(st, n), http: async () => ({ status: 200, data: {} }), loadSdk: async () => ({}) });
  assert.equal(sel(), null);
  saveStationSetting(st, 'provider', 'anthropic');
  assert.equal(sel(), null, 'Claude without a key');
  saveSecret(st, 'anthropic', KEY);
  assert.equal(sel().id, 'anthropic');
  saveStationSetting(st, 'provider', 'openai');
  assert.equal(sel(), null, 'no server yet');
  saveStationSetting(st, 'openai.baseUrl', 'localhost:8080'); saveStationSetting(st, 'openai.model', 'qwen3-4b');
  assert.equal(sel().id, 'openai');
  assert.equal(sel().baseUrl, 'http://localhost:8080/v1');
  saveStationSetting(st, 'provider', 'asom'); saveStationSetting(st, 'asom.model', 'qwen3-1.7b');
  assert.equal(sel().id, 'asom');
  assert.equal(sel().baseUrl, 'http://127.0.0.1:11435/v1');
  saveStationSetting(st, 'provider', 'off');
  assert.equal(sel(), null);
  assert.equal(providerFromSettings(null), null);
});

test('transport: native HTTP inside the Android app (no CORS there), fetch elsewhere; the native adapter parses JSON text', async () => {
  const reqs = [];
  const plugin = { request: async (r) => { reqs.push(r); return { status: 200, data: '{"data":[{"id":"a"}]}', headers: {} }; } };
  const http = pickHttp({ Capacitor: { isNativePlatform: () => true, Plugins: { CapacitorHttp: plugin } }, fetch: () => { throw new Error('not this'); } });
  const r = await http({ url: 'http://127.0.0.1:11435/v1/models', method: 'GET', headers: { A: '1' }, timeoutMs: 5000 });
  assert.deepEqual(r, { status: 200, data: { data: [{ id: 'a' }] } });
  assert.deepEqual([reqs[0].url, reqs[0].method, reqs[0].readTimeout], ['http://127.0.0.1:11435/v1/models', 'GET', 5000]);
  const failing = capacitorHttp({ request: async () => { throw new Error('Socket time out'); } });
  await assert.rejects(failing({ url: 'x' }), (e) => e.kind === 'timeout');
  // a desktop browser (no native platform): fetch
  const f = fetchStub(() => ({ status: 200, body: { ok: 1 } }));
  const web = pickHttp({ Capacitor: { isNativePlatform: () => false, Plugins: { CapacitorHttp: plugin } }, fetch: f });
  assert.deepEqual((await web({ url: 'https://x.example/v1/models' })).data, { ok: 1 });
  assert.equal(f.calls.length, 1);
});

test('extractJson and scrub', () => {
  assert.deepEqual(extractJson('Sure! {"a":1} hope that helps'), { a: 1 });
  assert.deepEqual(extractJson('```json\n{"b":2}\n```'), { b: 2 });
  assert.equal(extractJson('no json'), null);
  assert.equal(scrub('key abcdef123 here', ['abcdef123']), 'key [key] here');
  assert.equal(scrub('Authorization: Bearer xyz.abc failed'), 'Authorization: [key] failed');
  assert.equal(scrub('got sk-ant-api03-abcdefghij back'), 'got [key] back');
});

// ── R5-18: the listener chooses which Claude writes; only the current models, by their exact ids; never without their own key ──
test('R5-18: the Claude models are exactly Opus 5.5 (default), Sonnet 5.5 and Haiku 5.5, by their exact ids', async () => {
  const { ANTHROPIC_MODELS } = await import('../../src/radio/cloud/providers.js');
  assert.deepEqual(ANTHROPIC_MODELS.map((m) => m.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  assert.equal(ANTHROPIC_MODEL, 'claude-opus-5-5');
  for (const m of ANTHROPIC_MODELS) assert.doesNotMatch(m.id, /\d{8}/, 'no dated snapshot ids');
});

test('R5-18: the chosen model goes into the request; nothing else about the request changes (fallbacks only where the model has them)', () => {
  const base = anthropicParams({ system: 'SYS', prompt: 'BREAK', schema: SCRIPT_SCHEMA });
  const sonnet = anthropicParams({ system: 'SYS', prompt: 'BREAK', schema: SCRIPT_SCHEMA, model: 'claude-sonnet-5-5' });
  assert.deepEqual({ ...sonnet, model: base.model }, base, 'Sonnet: the same request, its own model id');
  assert.equal(sonnet.model, 'claude-sonnet-5-5');
  const haiku = anthropicParams({ system: 'SYS', prompt: 'BREAK', schema: SCRIPT_SCHEMA, model: 'claude-haiku-5-5' });
  assert.equal(haiku.model, 'claude-haiku-5-5');
  assert.ok(!('fallbacks' in haiku) && !('betas' in haiku), 'Haiku 5.5 has no server-side fallback, so the field is left out');
  const { betas, fallbacks, ...rest } = base;
  assert.deepEqual({ ...haiku, model: base.model }, rest, 'otherwise Haiku gets the same request');
  assert.equal(anthropicParams({ system: 'S', prompt: 'P', model: 'claude-opus-4-1' }).model, 'claude-opus-5-5', 'an unknown or old id falls back to the default');
});

test('R5-18: the provider uses the model from Settings; with no key nothing is sent and the SDK is never loaded', async () => {
  const st = memStorage();
  saveStationSetting(st, 'provider', 'anthropic');
  assert.equal(saveStationSetting(st, 'anthropic.model', 'claude-haiku-5-5'), true);
  assert.equal(saveStationSetting(st, 'anthropic.model', 'gpt-x'), false, 'only the listed models are kept');
  assert.equal(providerFromSettings(loadStationSettings(st), { readSecret: (n) => readSecret(st, n) }), null, 'no key saved: no provider at all');
  const sdk = fakeSdk({ stop_reason: 'end_turn', content: [{ type: 'text', text: SCRIPT_JSON }] });
  const bare = anthropicProvider({ getKey: () => '', loadSdk: sdk.loadSdk, model: 'claude-haiku-5-5' });
  await assert.rejects(bare.complete({ system: 'S', prompt: 'P' }), (e) => e.kind === 'no_key');
  assert.equal((await bare.test()).kind, 'no_key');
  assert.equal(sdk.loads(), 0, 'without the listener’s own key the SDK is not even loaded');
  saveSecret(st, 'anthropic', KEY);
  const p = providerFromSettings(loadStationSettings(st), { readSecret: (n) => readSecret(st, n), loadSdk: sdk.loadSdk });
  await p.complete({ system: 'S', prompt: 'P', schema: SCRIPT_SCHEMA });
  assert.equal(sdk.made[0].opts.apiKey, KEY, 'the listener’s own key, and only it');
  assert.equal(sdk.made[0].created[0].model, 'claude-haiku-5-5');
  const t = await anthropicProvider({ getKey: () => KEY, loadSdk: sdk.loadSdk, model: 'claude-sonnet-5-5' }).test();
  assert.deepEqual([t.ok, t.message], [true, 'Claude Sonnet 5.5 answered. Your key works.']);
});
