// secure-store.test.mjs — src/net/secure-store.js with the SecureStore bridge stubbed, the settings-model / server-config secrets going
// through it, the CI patch script and the Java source.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initSecureStore, secretsFor, secureStoreStatus, resetSecureStore, findPlugin, SECRET_KEYS } from '../src/net/secure-store.js';
import { readSecret, saveSecret, loadStationSettings, SECRET_STORES } from '../src/radio/cloud/settings-model.js';
import { createServerConfig, SERVER_KEY, SERVER_PW_KEY } from '../src/sources/server-config.js';
import { apply, patchMainActivity } from '../scripts/apply-android-securestore.mjs';

function memStorage(init = {}) { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; }
function fakePlugin({ available = true, fail = false } = {}) {
  const vault = new Map(), log = [];
  return { vault, log,
    available: async () => ({ available }),
    get: async ({ key }) => { if (fail) throw new Error('boom'); log.push(['get', key]); return { value: vault.has(key) ? vault.get(key) : null }; },
    set: async ({ key, value }) => { log.push(['set', key]); vault.set(key, value); },
    remove: async ({ key }) => { log.push(['remove', key]); vault.delete(key); } };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => resetSecureStore());

test('a browser (no plugin): secrets stay in localStorage, as before', async () => {
  const ls = memStorage();
  assert.deepEqual(await initSecureStore({ plugin: null, storage: ls }), { native: false, migrated: 0 });
  assert.equal(secretsFor(ls), ls);
  saveSecret(ls, 'anthropic', 'sk-ant-1'); assert.equal(ls.getItem(SECRET_STORES.anthropic), 'sk-ant-1'); assert.equal(readSecret(ls, 'anthropic'), 'sk-ant-1');
  assert.equal(findPlugin({}), null); assert.equal(findPlugin({ Capacitor: { isNativePlatform: () => false } }), null);
});

test('the phone: older plain-text secrets move into the Keystore-backed plugin and are removed from localStorage', async () => {
  const ls = memStorage({ [SECRET_STORES.anthropic]: 'sk-ant-old', [SECRET_STORES.openai]: 'oa-old', 'runout.server.v1': '{"v":1,"url":"https://m.example.test","user":"me","password":"pw0"}' });
  const p = fakePlugin(); p.vault.set(SECRET_STORES.asom, 'tok-native');
  const r = await initSecureStore({ plugin: p, storage: ls });
  assert.equal(r.native, true); assert.equal(r.migrated, 2); assert.equal(secureStoreStatus().native, true);
  assert.equal(p.vault.get(SECRET_STORES.anthropic), 'sk-ant-old'); assert.equal(ls.getItem(SECRET_STORES.anthropic), null, 'no plain-text copy is left');
  assert.equal(ls.getItem(SECRET_STORES.openai), null);
  assert.equal(readSecret(ls, 'anthropic'), 'sk-ant-old'); assert.equal(readSecret(ls, 'asom'), 'tok-native');
  assert.equal(loadStationSettings(ls).anthropic.hasKey, true);
  // the server password, kept inside the blob by an older build, moves out of it into the plugin
  const c = createServerConfig({ storage: ls });
  assert.equal(c.get().password, 'pw0');
  await tick();
  assert.equal(p.vault.get(SERVER_PW_KEY), 'pw0'); assert.equal(JSON.parse(ls.getItem(SERVER_KEY)).password, undefined);
  assert.ok(![...ls._m.values()].some((v) => /pw0|sk-ant-old|oa-old|tok-native/.test(v)), 'localStorage holds no secret at all');
  // writes and removals go to the plugin, never to localStorage
  saveSecret(ls, 'openai', 'oa-new'); c.set({ password: 'pw1' }); await tick();
  assert.equal(p.vault.get(SECRET_STORES.openai), 'oa-new'); assert.equal(p.vault.get(SERVER_PW_KEY), 'pw1');
  assert.ok(![...ls._m.values()].some((v) => /oa-new|pw1/.test(v)));
  saveSecret(ls, 'openai', ''); c.clear(); await tick();
  assert.equal(p.vault.has(SECRET_STORES.openai), false); assert.equal(p.vault.has(SERVER_PW_KEY), false); assert.equal(readSecret(ls, 'openai'), '');
});

test('a plugin that is unavailable or fails leaves everything in localStorage (nothing removed)', async () => {
  const ls = memStorage({ [SECRET_STORES.anthropic]: 'sk-ant-old' });
  assert.equal((await initSecureStore({ plugin: fakePlugin({ available: false }), storage: ls })).native, false);
  assert.equal(readSecret(ls, 'anthropic'), 'sk-ant-old');
  assert.equal((await initSecureStore({ plugin: fakePlugin({ fail: true }), storage: ls })).native, false);
  assert.equal(secureStoreStatus().failed, true); assert.equal(ls.getItem(SECRET_STORES.anthropic), 'sk-ant-old');
  const hang = { available: () => new Promise(() => {}) };
  assert.equal((await initSecureStore({ plugin: hang, storage: ls, timeoutMs: 20 })).native, false, 'a hung bridge never blocks boot');
});

test('every secret store key is one the plugin is asked for', () => {
  for (const k of Object.values(SECRET_STORES)) assert.ok(SECRET_KEYS.includes(k), k);
  assert.ok(SECRET_KEYS.includes(SERVER_PW_KEY));
});

test('CI patch script registers SecureStorePlugin and copies it, idempotent; the Java uses the Keystore, AES-GCM, no permission', async () => {
  const stock = await readFile(new URL('./fixtures/android-template/MainActivity.stock.java', import.meta.url), 'utf8');
  const out = patchMainActivity(stock);
  assert.ok(out.indexOf('registerPlugin(SecureStorePlugin.class)') < out.indexOf('super.onCreate')); assert.equal(patchMainActivity(out), out);
  const d = await mkdtemp(join(tmpdir(), 'ss-'));
  try {
    const pkg = join(d, 'app/src/main/java/com/example/x'); await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), stock.replace('com.runout.app', 'com.example.x'));
    assert.equal((await apply(d, { appId: 'com.example.x' })).mainChanged, true);
    assert.match(await readFile(join(pkg, 'SecureStorePlugin.java'), 'utf8'), /^package com\.example\.x;/m);
    assert.equal((await apply(d, { appId: 'com.example.x' })).mainChanged, false);
  } finally { await rm(d, { recursive: true, force: true }); }
  const j = await readFile(new URL('../native/android-securestore/SecureStorePlugin.java', import.meta.url), 'utf8');
  assert.match(j, /@CapacitorPlugin\(name = "SecureStore"\)/);
  for (const m of ['available', 'get', 'set', 'remove']) assert.match(j, new RegExp(`public void ${m}\\(PluginCall`));
  assert.match(j, /AndroidKeyStore/); assert.match(j, /AES\/GCM\/NoPadding/); assert.doesNotMatch(j, /android\.permission|Log\./);
  const wf = await readFile(new URL('../.github/workflows/android.yml', import.meta.url), 'utf8');
  assert.ok(wf.indexOf('apply-android-securestore.mjs') > 0 && wf.indexOf('apply-android-securestore.mjs') < wf.indexOf('apply-android-signing.mjs'), 'patched in before the signing step');
});
