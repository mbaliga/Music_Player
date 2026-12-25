// scripts/apply-android-callin.mjs: the CallIn plugin, RECORD_AUDIO and the speech-recogniser <queries> entry, patched into the generated
// Android project. Idempotent; fails loudly on a changed anchor; the workflow runs it before cap sync.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchMainActivity, patchManifest, apply, AnchorError, PLUGIN, PERMISSIONS } from '../scripts/apply-android-callin.mjs';

const fx = (n) => readFile(new URL(`./fixtures/android-template/${n}`, import.meta.url), 'utf8');
const MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="@string/app_name">
        <activity android:name=".MainActivity" android:exported="true"></activity>
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

test('the manifest: RECORD_AUDIO and MODIFY_AUDIO_SETTINGS, the RecognitionService query, nothing else; patching twice changes nothing', () => {
  const out = patchManifest(MANIFEST);
  for (const p of PERMISSIONS) assert.match(out, new RegExp(`<uses-permission android:name="${p.replace(/\./g, '\\.')}" />`));
  assert.match(out, /<queries>\s*<intent>\s*<action android:name="android\.speech\.RecognitionService" \/>\s*<\/intent>\s*<\/queries>/);
  assert.doesNotMatch(out, /READ_PHONE_STATE|FOREGROUND_SERVICE_MICROPHONE|POST_NOTIFICATIONS/, 'no phone-state, no background mic, no notifications');
  assert.equal(patchManifest(out), out);
  assert.ok(out.indexOf('<queries>') < out.indexOf('</manifest>'));
});

test('an existing <queries> block gets the entry; a permission already there is not added twice', () => {
  const withQ = MANIFEST.replace('</manifest>', '    <queries>\n        <package android:name="x.y" />\n    </queries>\n</manifest>').replace('</manifest>', '    <uses-permission android:name="android.permission.RECORD_AUDIO" />\n</manifest>');
  const out = patchManifest(withQ);
  assert.equal(out.match(/<queries>/g).length, 1);
  assert.match(out, /<package android:name="x\.y" \/>/);
  assert.equal(out.match(/android\.permission\.RECORD_AUDIO/g).length, 1);
});

test('MainActivity: registers CallInPlugin before super.onCreate, next to the other plugins; idempotent', async () => {
  for (const name of ['MainActivity.stock.java', 'MainActivity.withplugins.java']) {
    const out = patchMainActivity(await fx(name));
    assert.ok(out.indexOf(`registerPlugin(${PLUGIN}.class)`) > 0 && out.indexOf(`registerPlugin(${PLUGIN}.class)`) < out.indexOf('super.onCreate'));
    assert.equal(patchMainActivity(out), out);
  }
});

test('fails loudly when an anchor moved', () => {
  assert.throws(() => patchMainActivity('public class MainActivity {}'), AnchorError);
  assert.throws(() => patchManifest('<foo/>'), AnchorError);
  assert.throws(() => patchManifest('<manifest>\n</manifest>'), /<application>/);
});

test('apply() copies the plugin (package retargeted), patches MainActivity and the manifest; twice is a no-op; a missing project fails', async () => {
  const d = await mkdtemp(join(tmpdir(), 'callin-'));
  try {
    const pkg = join(d, 'app/src/main/java/com/example/app');
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), await fx('MainActivity.stock.java'));
    await writeFile(join(d, 'app/src/main/AndroidManifest.xml'), MANIFEST);
    const r = await apply(d, { appId: 'com.example.app' });
    assert.deepEqual(r, { appId: 'com.example.app', mainChanged: true, manifestChanged: true });
    const java = await readFile(join(pkg, `${PLUGIN}.java`), 'utf8');
    assert.match(java, /^package com\.example\.app;/m);
    assert.match(java, /@CapacitorPlugin\(name = "CallIn"/);
    assert.match(java, /createOnDeviceSpeechRecognizer/);
    assert.match(await readFile(join(d, 'app/src/main/AndroidManifest.xml'), 'utf8'), /RECORD_AUDIO/);
    assert.deepEqual(await apply(d, { appId: 'com.example.app' }), { appId: 'com.example.app', mainChanged: false, manifestChanged: false });
    await assert.rejects(apply(join(d, 'nope'), { appId: 'com.example.app' }), AnchorError);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('the plugin only turns speech into text on the phone: no network, no file writes, on-device by default', async () => {
  const src = await readFile(new URL('../native/android-callin/CallInPlugin.java', import.meta.url), 'utf8');
  assert.match(src, /getBoolean\("onDeviceOnly", true\)/);
  assert.doesNotMatch(src, /java\.net|HttpURLConnection|FileOutputStream|openFileOutput|MediaRecorder/);
  assert.match(src, /MODE_IN_CALL/);
});

test('the CI workflow runs the call-in patch after cap add and before cap sync', async () => {
  const wf = await readFile(new URL('../.github/workflows/android.yml', import.meta.url), 'utf8');
  const i = wf.indexOf('node scripts/apply-android-callin.mjs android');
  assert.ok(i > wf.indexOf('cap add android') && i < wf.indexOf('cap sync android'));
});
