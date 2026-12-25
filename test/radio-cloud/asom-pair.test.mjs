// src/radio/cloud/asom-pair.js: Runout's side of pairing with ASOM, with the AsomPair plugin stubbed. The token used here is made up at run
// time; no real token or key appears anywhere in this file, and the tests check that none ever comes back in a result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asomStatus, pairWithAsom, asomModels, forgetAsomPairing, asomMessage, getAsomPlugin, ASOM_STATES, ASOM_DEFAULT_PORT } from '../../src/radio/cloud/asom-pair.js';
import { SECRET_STORES, loadStationSettings } from '../../src/radio/cloud/settings-model.js';
import { ProviderError, providerFromSettings, fetchHttp } from '../../src/radio/cloud/providers.js';
import { memStorage } from './helpers.mjs';

const STARTER = JSON.parse(readFileSync(new URL('./fixtures/asom-catalogue.json', import.meta.url), 'utf8'));
const fakeToken = (tag = '') => `stub${tag}-${Math.random().toString(36).slice(2, 10)}`;
const SLOT = SECRET_STORES.asom;

/** A stand-in for the native plugin; every method's answer can be set, every call is recorded. */
function stubPlugin(over = {}) {
  const calls = [];
  const rec = (name, fn) => async (...a) => { calls.push(name); return fn(...a); };
  const p = {
    calls,
    discover: rec('discover', over.discover || (() => ({ installed: true, pairing: true, consent: true, provider: true, port: ASOM_DEFAULT_PORT, version: '0.1.0', hasLocalEngine: true }))),
    status: rec('status', over.status || (() => ({ state: 'not_paired', installed: true, hasToken: false }))),
    pair: rec('pair', over.pair || (() => ({ state: 'not_paired', installed: true, hasToken: false }))),
    token: rec('token', over.token || (() => ({}))),
    forget: rec('forget', over.forget || (() => ({}))),
  };
  return p;
}
function phone(plugin) {
  return { Capacitor: { isNativePlatform: () => true, isPluginAvailable: (n) => n === 'AsomPair', registerPlugin: () => plugin } };
}
const noSecret = (obj, token) => assert.ok(!JSON.stringify(obj).includes(token), 'the token must never come back in a result');

/** http stub: handler(url, headers, n) -> { status, data } | throws */
function httpStub(handler) {
  const calls = [];
  const f = async (req) => { calls.push(req); return handler(req.url, req.headers || {}, calls.length); };
  f.calls = calls;
  return f;
}

test('every state has a plain message; unknown states read as an error', () => {
  for (const s of ASOM_STATES) assert.ok(asomMessage(s).length > 10, s);
  assert.equal(asomMessage('nonsense'), asomMessage('error'));
  assert.match(asomMessage('error', 'no_pairing_service'), /Update ASOM/);
});

test('in a browser (no Capacitor, or not native, or no plugin): unsupported, clearly, and nothing throws', async () => {
  const st = memStorage();
  for (const win of [{}, { Capacitor: { isNativePlatform: () => false } }, { Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => false } }]) {
    assert.equal(getAsomPlugin(win), null);
    assert.equal((await asomStatus({ win, storage: st })).state, 'unsupported');
    assert.equal((await pairWithAsom({ win, storage: st })).state, 'unsupported');
    const m = await asomModels({ win, storage: st, http: httpStub(() => { throw new Error('no network in this test'); }) });
    assert.equal(m.ok, false); assert.equal(m.state, 'unsupported'); assert.deepEqual(m.bouquet, []);
    assert.match((await asomStatus({ win })).message, /Android phone/);
  }
});

test('ASOM not installed: every call says so, and no pairing is attempted', async () => {
  const p = stubPlugin({ discover: () => ({ installed: false }) });
  const win = phone(p), storage = memStorage();
  assert.equal((await asomStatus({ win, storage })).state, 'not_installed');
  const r = await pairWithAsom({ win, storage });
  assert.equal(r.state, 'not_installed'); assert.match(r.message, /Install ASOM/);
  assert.equal((await asomModels({ win, storage, http: httpStub(() => assert.fail('no request without ASOM')) })).state, 'not_installed');
  assert.ok(!p.calls.includes('pair') && !p.calls.includes('status'));
});

test('an ASOM too old to pair (no pairing service, or no consent screen): an error that says to update ASOM', async () => {
  let p = stubPlugin({ discover: () => ({ installed: true, pairing: false }) });
  let r = await pairWithAsom({ win: phone(p), storage: memStorage() });
  assert.equal(r.state, 'error'); assert.equal(r.reason, 'no_pairing_service'); assert.match(r.message, /Update ASOM/);
  p = stubPlugin({ discover: () => ({ installed: true, pairing: true, consent: false }) });
  r = await pairWithAsom({ win: phone(p), storage: memStorage() });
  assert.equal(r.reason, 'no_consent'); assert.ok(!p.calls.includes('pair'));
});

test('installed but not paired: not_paired; a stale token in the JS slot is dropped', async () => {
  const storage = memStorage({ [SLOT]: fakeToken('old') });
  const r = await asomStatus({ win: phone(stubPlugin()), storage });
  assert.equal(r.state, 'not_paired'); assert.equal(r.installed, true); assert.equal(r.hasToken, false);
  assert.equal(storage.getItem(SLOT), null);
});

test('pairing: the owner approves in ASOM; the token goes straight into the ASOM slot and never into the result', async () => {
  const T = fakeToken();
  const p = stubPlugin({ pair: () => ({ state: 'paired', installed: true, hasToken: true, token: T }) });
  const storage = memStorage();
  const r = await pairWithAsom({ win: phone(p), storage });
  assert.equal(r.state, 'paired'); assert.equal(r.hasToken, true); assert.equal(r.message, 'Paired with ASOM.');
  assert.equal(storage.getItem(SLOT), T);
  noSecret(r, T);
});

test('pairing: the owner leaves ASOM without deciding (pending), says no (not_paired) or has blocked Runout (revoked)', async () => {
  for (const state of ['pending', 'not_paired', 'revoked']) {
    const storage = memStorage({ [SLOT]: fakeToken('old') });
    const r = await pairWithAsom({ win: phone(stubPlugin({ pair: () => ({ state, installed: true }) })), storage });
    assert.equal(r.state, state); assert.equal(r.hasToken, false);
    assert.equal(storage.getItem(SLOT), null, `${state}: a token ASOM no longer honours is dropped`);
  }
  const r = await pairWithAsom({ win: phone(stubPlugin({ pair: () => ({ state: 'revoked' }) })), storage: memStorage() });
  assert.match(r.message, /remove Runout in ASOM/);
});

test('pairing twice at once, or a plugin failure: an answer, not a throw', async () => {
  const busy = stubPlugin({ pair: () => { const e = new Error('Pairing with ASOM is already open.'); e.code = 'BUSY'; throw e; } });
  const r = await pairWithAsom({ win: phone(busy), storage: memStorage() });
  assert.equal(r.state, 'pending'); assert.equal(r.reason, 'busy');
  const broken = stubPlugin({ pair: () => { throw new Error('boom'); } });
  assert.equal((await pairWithAsom({ win: phone(broken), storage: memStorage() })).state, 'error');
  const brokenStatus = stubPlugin({ status: () => { throw new Error('boom'); } });
  assert.equal((await asomStatus({ win: phone(brokenStatus), storage: memStorage() })).state, 'error');
});

test('paired: the JS slot is filled from the plugin only when empty; a full slot is not asked for again', async () => {
  const T = fakeToken();
  const p = stubPlugin({ status: () => ({ state: 'paired', installed: true, hasToken: true }), token: () => ({ token: T }) });
  const storage = memStorage();
  const r = await asomStatus({ win: phone(p), storage });
  assert.equal(r.state, 'paired'); assert.equal(r.hasToken, true); assert.equal(storage.getItem(SLOT), T);
  noSecret(r, T);
  await asomStatus({ win: phone(p), storage });
  assert.equal(p.calls.filter((c) => c === 'token').length, 1);
});

test('the discovered port is used; a bad one falls back to 11435', async () => {
  const p = stubPlugin({ discover: () => ({ installed: true, pairing: true, consent: true, port: 70000 }) });
  assert.equal((await asomStatus({ win: phone(p), storage: memStorage() })).port, 11435);
});

test('the port ASOM reports reaches the provider: the station writer talks to that port', async () => {
  const storage = memStorage();
  const p = stubPlugin({ discover: () => ({ installed: true, pairing: true, consent: true, port: 11500 }), status: () => ({ state: 'not_paired' }) });
  await asomStatus({ win: phone(p), storage });
  const cfg = loadStationSettings(storage);
  assert.equal(cfg.asom.port, 11500);
  const urls = [];
  const http = fetchHttp(async (url) => { urls.push(url); return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ data: [] }), text: async () => '{"data":[]}' }; });
  const prov = providerFromSettings({ ...cfg, provider: 'asom', asom: { ...cfg.asom, model: 'm' } }, { readSecret: () => 't', http });
  await prov.status();
  assert.ok(urls.length && urls.every((u) => u.startsWith('http://127.0.0.1:11500/')), urls.join(' '));
});

test('models: GET /v1/models and /admin/catalogue on 127.0.0.1 with the token as a bearer; the bouquet comes from the catalogue', async () => {
  const T = fakeToken();
  const p = stubPlugin({ discover: () => ({ installed: true, pairing: true, consent: true, port: 11500, hasLocalEngine: true }), status: () => ({ state: 'paired', hasToken: true }) });
  const http = httpStub((url, headers) => {
    assert.equal(headers.Authorization, `Bearer ${T}`);
    if (url === 'http://127.0.0.1:11500/v1/models') return { status: 200, data: { object: 'list', data: [{ id: 'qwen3-1.7b', owned_by: 'asom-local' }, { id: 'gpt-4o-mini', owned_by: 'openai' }] } };
    if (url === 'http://127.0.0.1:11500/admin/catalogue') return { status: 200, data: { catalogue: STARTER, providers: {} } };
    throw new Error(`unexpected ${url}`);
  });
  const storage = memStorage({ [SLOT]: T });
  const r = await asomModels({ win: phone(p), storage, http });
  assert.equal(r.ok, true); assert.equal(r.state, 'paired'); assert.equal(r.port, 11500);
  assert.deepEqual(r.models, [{ id: 'qwen3-1.7b', ownedBy: 'asom-local', local: true }, { id: 'gpt-4o-mini', ownedBy: 'openai', local: false }]);
  assert.ok(r.bouquet.length > 0);
  assert.equal(r.bouquet.find((m) => m.id === 'qwen3-1.7b').installed, true);
  for (const m of r.bouquet) assert.ok('sizeBytes' in m && 'licence' in m);
  assert.deepEqual(http.calls.map((c) => c.method), ['GET', 'GET']);
  noSecret(r, T);
});

test('models: no token yet on the phone -> not paired, and no request goes out', async () => {
  const http = httpStub(() => assert.fail('no request without a token'));
  const r = await asomModels({ win: phone(stubPlugin()), storage: memStorage(), http });
  assert.equal(r.ok, false); assert.equal(r.state, 'not_paired'); assert.deepEqual(r.models, []);
});

test('models: ASOM refuses the token -> the plugin is asked once; a newer token is used, else not paired and the slot is cleared', async () => {
  const OLD = fakeToken('old'), NEW = fakeToken('new');
  let p = stubPlugin({ status: () => ({ state: 'paired', hasToken: true }), token: () => ({ token: NEW }) });
  let http = httpStub((url, headers) => {
    if (headers.Authorization !== `Bearer ${NEW}`) return { status: 401, data: { error: { code: 'NOT_PAIRED', message: 'unknown token; pair with asom first' } } };
    return url.endsWith('/v1/models') ? { status: 200, data: { data: [{ id: 'm', owned_by: 'asom-local' }] } } : { status: 404, data: null };
  });
  const storage = memStorage({ [SLOT]: OLD });
  let r = await asomModels({ win: phone(p), storage, http });
  assert.equal(r.ok, true); assert.equal(storage.getItem(SLOT), NEW); assert.deepEqual(r.bouquet, []);

  p = stubPlugin({ status: () => ({ state: 'revoked', hasToken: false }) });
  http = httpStub(() => ({ status: 401, data: { error: { code: 'TOKEN_REVOKED', message: 'this pairing was revoked' } } }));
  const st2 = memStorage({ [SLOT]: OLD });
  r = await asomModels({ win: phone(p), storage: st2, http });
  assert.equal(r.ok, false); assert.equal(r.state, 'revoked'); assert.equal(st2.getItem(SLOT), null);
  assert.equal(http.calls.length, 1, 'no retry without a newer token');
});

test('models: ASOM not running -> paired but not reachable, with a plain message; any other failure is scrubbed of the token', async () => {
  const T = fakeToken();
  const p = stubPlugin({ status: () => ({ state: 'paired', hasToken: true }) });
  let r = await asomModels({ win: phone(p), storage: memStorage({ [SLOT]: T }), http: httpStub(() => { throw new ProviderError('unreachable', 'Could not reach the server.'); }) });
  assert.equal(r.ok, false); assert.equal(r.state, 'paired'); assert.equal(r.reason, 'not_running'); assert.match(r.message, /not running/);
  r = await asomModels({ win: phone(p), storage: memStorage({ [SLOT]: T }), http: httpStub(() => ({ status: 500, data: { error: { message: `bad header Bearer ${T}` } } })) });
  assert.equal(r.ok, false); assert.equal(r.state, 'error'); assert.match(r.message, /ASOM answered 500/);
  noSecret(r, T);
});

test('forget drops both copies of the token', async () => {
  const p = stubPlugin();
  const storage = memStorage({ [SLOT]: fakeToken() });
  assert.deepEqual(await forgetAsomPairing({ win: phone(p), storage }), { state: 'not_paired' });
  assert.equal(storage.getItem(SLOT), null); assert.ok(p.calls.includes('forget'));
});
