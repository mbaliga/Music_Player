// scripts/apply-android-asom.mjs: the AsomPair plugin and the <queries> entries Android 11+ needs to see ASOM, patched into the generated
// Android project. Idempotent; fails loudly on a changed anchor; the workflow runs it after the call-in step and before signing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchMainActivity, patchManifest, apply, AnchorError, PLUGIN, QUERY_ENTRIES } from '../scripts/apply-android-asom.mjs';
import { patchManifest as callinManifest } from '../scripts/apply-android-callin.mjs';

const fx = (n) => readFile(new URL(`./fixtures/android-template/${n}`, import.meta.url), 'utf8');
const TEMPLATE_MANIFEST = () => fx('app/src/main/AndroidManifest.xml');
const PLUGIN_SRC = () => readFile(new URL('../native/android-asom/AsomPairPlugin.java', import.meta.url), 'utf8');

test('the manifest: ASOM\'s package, pairing action, consent action and discovery provider in <queries>; no new permission; twice is a no-op', async () => {
  const before = await TEMPLATE_MANIFEST();
  const out = patchManifest(before);
  assert.match(out, /<queries>[\s\S]*<package android:name="xyz\.mdhv\.asom" \/>[\s\S]*<\/queries>/);
  assert.match(out, /<intent>\s*<action android:name="xyz\.mdhv\.asom\.PAIR" \/>\s*<\/intent>/);
  assert.match(out, /<intent>\s*<action android:name="xyz\.mdhv\.asom\.PAIR_CONSENT" \/>\s*<\/intent>/);
  assert.match(out, /<provider android:authorities="xyz\.mdhv\.asom\.discovery" \/>/);
  assert.equal((out.match(/<uses-permission /g) || []).length, (before.match(/<uses-permission /g) || []).length, 'no permission added (INTERNET is already there)');
  assert.ok(out.indexOf('<queries>') > out.indexOf('</application>') && out.indexOf('</queries>') < out.indexOf('</manifest>'));
  assert.equal(patchManifest(out), out);
});

test('after the call-in patch: one <queries> block holding both the speech recogniser and ASOM', async () => {
  const out = patchManifest(callinManifest(await TEMPLATE_MANIFEST()));
  assert.equal(out.match(/<queries>/g).length, 1);
  assert.match(out, /android\.speech\.RecognitionService/);
  for (const q of QUERY_ENTRIES) assert.equal(out.split(q.has).length - 1, 1, q.has);
});

test('INTERNET is added only when missing (the loopback call to ASOM needs it)', () => {
  const bare = '<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:label="x"></application>\n</manifest>\n';
  const out = patchManifest(bare);
  assert.equal(out.match(/android\.permission\.INTERNET/g).length, 1);
  assert.equal(patchManifest(out), out);
});

test('MainActivity: registers AsomPairPlugin before super.onCreate, next to the other plugins; idempotent', async () => {
  for (const name of ['MainActivity.stock.java', 'MainActivity.withplugins.java']) {
    const out = patchMainActivity(await fx(name));
    const at = out.indexOf(`registerPlugin(${PLUGIN}.class)`);
    assert.ok(at > 0 && at < out.indexOf('super.onCreate'));
    assert.equal(patchMainActivity(out), out);
  }
});

test('fails loudly when an anchor moved', () => {
  assert.throws(() => patchMainActivity('public class MainActivity {}'), AnchorError);
  assert.throws(() => patchManifest('<foo/>'), AnchorError);
  assert.throws(() => patchManifest('<manifest>\n</manifest>'), /<application>/);
});

test('apply() copies the plugin (package retargeted), patches MainActivity and the manifest; twice is a no-op; a missing project fails', async () => {
  const d = await mkdtemp(join(tmpdir(), 'asom-'));
  try {
    const pkg = join(d, 'app/src/main/java/com/example/app');
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), await fx('MainActivity.stock.java'));
    await writeFile(join(d, 'app/src/main/AndroidManifest.xml'), await TEMPLATE_MANIFEST());
    assert.deepEqual(await apply(d, { appId: 'com.example.app' }), { appId: 'com.example.app', mainChanged: true, manifestChanged: true });
    const java = await readFile(join(pkg, `${PLUGIN}.java`), 'utf8');
    assert.match(java, /^package com\.example\.app;/m);
    assert.match(java, /@CapacitorPlugin\(name = "AsomPair"\)/);
    assert.match(await readFile(join(d, 'app/src/main/AndroidManifest.xml'), 'utf8'), /xyz\.mdhv\.asom\.discovery/);
    assert.deepEqual(await apply(d, { appId: 'com.example.app' }), { appId: 'com.example.app', mainChanged: false, manifestChanged: false });
    await assert.rejects(apply(join(d, 'nope'), { appId: 'com.example.app' }), AnchorError);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('the plugin speaks ASOM\'s AIDL in its declared order, pins every bind to ASOM\'s package, and never logs', async () => {
  const src = await PLUGIN_SRC();
  // IAsomPairing: requestPairing, getToken, getStatus (FIRST_CALL_TRANSACTION + 0, 1, 2); IAsomPairingCallback.onDecision (+ 0)
  assert.match(src, /TX_REQUEST_PAIRING = IBinder\.FIRST_CALL_TRANSACTION;/);
  assert.match(src, /TX_GET_TOKEN = IBinder\.FIRST_CALL_TRANSACTION \+ 1;/);
  assert.match(src, /TX_GET_STATUS = IBinder\.FIRST_CALL_TRANSACTION \+ 2;/);
  assert.match(src, /TX_ON_DECISION = IBinder\.FIRST_CALL_TRANSACTION;/);
  assert.match(src, /"xyz\.mdhv\.asom\.ipc\.IAsomPairing"/);
  assert.match(src, /"xyz\.mdhv\.asom\.ipc\.IAsomPairingCallback"/);
  assert.match(src, /NOT_PAIRED = 0, PENDING = 1, PAIRED = 2, REVOKED = 3/);
  assert.match(src, /new Intent\(ACTION_PAIR\)\.setPackage\(ASOM_PACKAGE\)/);
  assert.match(src, /new Intent\(ACTION_CONSENT\)\.setPackage\(ASOM_PACKAGE\)/);
  assert.match(src, /ASOM_PACKAGE\.equals\(pi\.packageName\)/, 'the discovery provider must belong to ASOM');
  assert.doesNotMatch(src, /android\.util\.Log|Log\.[dviwe]\(|printStackTrace|System\.out/, 'nothing logs (the token must never reach logcat)');
  assert.doesNotMatch(src, /java\.net|HttpURLConnection/, 'the plugin does no HTTP itself');
  // an already-paired Runout is not asked again: a new request would retire ASOM's token
  assert.match(src, /status == PAIRED && storedToken\(\) != null\) \{ finishWith/);
});

test('the CI workflow runs the ASOM patch after the call-in step and before signing and cap sync', async () => {
  const wf = await readFile(new URL('../.github/workflows/android.yml', import.meta.url), 'utf8');
  const i = wf.indexOf('node scripts/apply-android-asom.mjs android');
  assert.ok(i > wf.indexOf('node scripts/apply-android-callin.mjs android'));
  assert.ok(i < wf.indexOf('node scripts/apply-android-signing.mjs android'));
  assert.ok(i < wf.indexOf('cap sync android'));
});
