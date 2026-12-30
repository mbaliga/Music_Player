import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchManifest, patchMainActivity, apply, AnchorError, PERMISSION, LIBRARY } from '../scripts/apply-android-rhythm-now.mjs';
import { patchManifest as playbackManifest } from '../scripts/apply-android-playback.mjs';
import { patchManifest as feedManifest } from '../scripts/apply-android-rhythm-feed.mjs';

const fx = (n) => readFile(new URL(`./fixtures/android-template/${n}`, import.meta.url), 'utf8');

test('manifest: lists Runout in Ebbflow and lets it see Ebbflow, once, beside the other patches', async () => {
  const out = patchManifest(await fx('app/src/main/AndroidManifest.xml'));
  assert.ok(out.includes(`<uses-permission android:name="${PERMISSION}" />`));
  assert.match(out, /<queries>\s*<package android:name="xyz\.mdhv\.ebbflow" \/>\s*<\/queries>/);
  assert.equal(patchManifest(out), out);
  const all = feedManifest(playbackManifest(out));
  assert.equal(patchManifest(all), all);
  assert.throws(() => patchManifest('<x/>'), AnchorError);
});

test('MainActivity registration and apply() on a fake project; the library keeps its own package', async () => {
  assert.ok(patchMainActivity(await fx('MainActivity.withplugins.java')).includes('registerPlugin(RhythmNowPlugin.class)'));
  const d = await mkdtemp(join(tmpdir(), 'now-'));
  try {
    const java = join(d, 'app/src/main/java'), pkg = join(java, 'com/example/x'); await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), (await fx('MainActivity.stock.java')).replace('com.runout.app', 'com.example.x'));
    await writeFile(join(d, 'app/src/main/AndroidManifest.xml'), await fx('app/src/main/AndroidManifest.xml'));
    const r = await apply(d, { appId: 'com.example.x' });
    assert.ok(r.mainChanged && r.manifestChanged);
    assert.match(await readFile(join(pkg, 'RhythmNowPlugin.java'), 'utf8'), /^package com\.example\.x;/m);
    for (const f of LIBRARY) assert.equal(await readFile(join(java, 'com/asystemofcells/rhythmnow', f), 'utf8'), await readFile(new URL(`../native/android-rhythm-now/${f}`, import.meta.url), 'utf8'), f);
    const again = await apply(d, { appId: 'com.example.x' });
    assert.ok(!again.mainChanged && !again.manifestChanged);
  } finally { await rm(d, { recursive: true, force: true }); }
});
