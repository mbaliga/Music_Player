import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchManifest, patchMainActivity, apply, AnchorError, PERMISSIONS } from '../scripts/apply-android-signals.mjs';
import { patchManifest as playbackManifest } from '../scripts/apply-android-playback.mjs';

const fx = (n) => readFile(new URL(`./fixtures/android-template/${n}`, import.meta.url), 'utf8');

test('manifest: read-only permissions, the Android 14 usage alias and the rationale filter; idempotent; coexists with playback', async () => {
  const xml = await fx('app/src/main/AndroidManifest.xml');
  const out = patchManifest(xml);
  for (const p of PERMISSIONS) assert.ok(out.includes(`<uses-permission android:name="${p}" />`), p);
  assert.ok(!/WRITE_/.test(out.match(/health\.[A-Z_]+/g).join(' ')), 'nothing writes to Health Connect');
  assert.match(out, /<activity-alias[\s\S]*android:targetActivity="\.MainActivity"[\s\S]*VIEW_PERMISSION_USAGE[\s\S]*HEALTH_PERMISSIONS[\s\S]*<\/activity-alias>\s*<\/application>/);
  assert.match(out, /ACTION_SHOW_PERMISSIONS_RATIONALE/);
  assert.equal(patchManifest(out), out);
  const both = playbackManifest(out);
  assert.equal(patchManifest(both), both);
  assert.throws(() => patchManifest('<manifest></manifest>'), AnchorError);
  assert.throws(() => patchManifest('<manifest><application></application></manifest>'), /MainActivity/);
});

test('MainActivity registration and apply() on a fake project', async () => {
  const main = patchMainActivity(await fx('MainActivity.withplugins.java'));
  assert.ok(main.indexOf('registerPlugin(DeviceSignalsPlugin.class)') < main.indexOf('super.onCreate'));
  const d = await mkdtemp(join(tmpdir(), 'sig-'));
  try {
    const pkg = join(d, 'app/src/main/java/com/example/x'); await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), (await fx('MainActivity.stock.java')).replace('com.runout.app', 'com.example.x'));
    await mkdir(join(d, 'app/src/main'), { recursive: true });
    await writeFile(join(d, 'app/src/main/AndroidManifest.xml'), await fx('app/src/main/AndroidManifest.xml'));
    const r = await apply(d, { appId: 'com.example.x' });
    assert.ok(r.mainChanged && r.manifestChanged);
    assert.match(await readFile(join(pkg, 'DeviceSignalsPlugin.java'), 'utf8'), /^package com\.example\.x;/m);
    const again = await apply(d, { appId: 'com.example.x' });
    assert.ok(!again.mainChanged && !again.manifestChanged);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('the Java source: plugin name, permission aliases, only READ health permissions, Android 14 guard', async () => {
  const src = await readFile(new URL('../native/android-signals/DeviceSignalsPlugin.java', import.meta.url), 'utf8');
  assert.match(src, /@CapacitorPlugin\(\s*name = "DeviceSignals"/);
  assert.match(src, /alias = "activity"/); assert.match(src, /alias = "health"/);
  assert.ok(!/health\.WRITE_/.test(src));
  assert.match(src, /SDK_INT < 34\) return "unavailable"/);
  for (const m of ['getSnapshot', 'startCadence', 'stopCadence', 'requestActivity', 'requestHealth', 'openHealthSettings']) assert.match(src, new RegExp(`public void ${m}\\(`), m);
});
