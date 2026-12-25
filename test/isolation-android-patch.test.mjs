import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchMainActivity, patchAppGradle, patchVariablesGradle, WEBKIT_MIN_SDK, apply, AnchorError, WEBKIT, MARK, PLUGIN } from '../scripts/apply-android-isolation.mjs';
import { patchMainActivity as displayPatch } from '../scripts/apply-android-display.mjs';

const fx = (n) => readFile(new URL(`./fixtures/android-template/${n}`, import.meta.url), 'utf8');
const javaSrc = () => readFile(new URL(`../native/android-isolation/${PLUGIN}.java`, import.meta.url), 'utf8');

test('MainActivity: registers before super.onCreate (so load() runs before the first page load), idempotent, coexists with other plugins', async () => {
  const out = patchMainActivity(await fx('MainActivity.stock.java'));
  assert.ok(out.indexOf(`registerPlugin(${PLUGIN}.class)`) < out.indexOf('super.onCreate'));
  assert.equal(patchMainActivity(out), out);
  const both = displayPatch(patchMainActivity(await fx('MainActivity.withplugins.java')));
  for (const p of ['DeviceLibraryPlugin', 'DeviceDisplayPlugin', PLUGIN]) assert.ok(both.indexOf(`registerPlugin(${p}.class)`) < both.indexOf('super.onCreate'), p);
});

test('app/build.gradle: one marked androidx.webkit 1.18.0 line inside the top-level dependencies; idempotent; removable', async () => {
  const g = await fx('app/build.gradle');
  const up = patchAppGradle(g);
  assert.equal(up.split('\n').filter((l) => l.includes(MARK)).length, 1);
  assert.match(up, new RegExp(`^dependencies \\{\\n    implementation "${WEBKIT.replace(/\./g, '\\.')}" ${MARK}\\n`, 'm'));
  assert.equal(patchAppGradle(up), up);
  const down = patchAppGradle(up, { upgrade: false });
  assert.equal(down, g, '--without-webkit-upgrade restores the file exactly');
  assert.equal(patchAppGradle(g, { upgrade: false }), g);
  assert.ok(up.includes("implementation project(':capacitor-android')"), 'Capacitor dependency kept');
});

test('app/build.gradle anchors fail loudly', () => {
  assert.throws(() => patchAppGradle('android { }\n'), AnchorError);
  assert.throws(() => patchAppGradle('dependencies {\n    implementation "x:y:1"\n}\n'), /capacitor-android/);
});

test('apply() writes plugin, MainActivity and build.gradle into a fake project; second run changes nothing; fallback drops only the line', async () => {
  const d = await mkdtemp(join(tmpdir(), 'iso-'));
  try {
    await assert.rejects(apply(d, { appId: 'com.example.x' }), /not found/);
    const pkg = join(d, 'app/src/main/java/com/example/x'); await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), (await fx('MainActivity.stock.java')).replace('com.runout.app', 'com.example.x'));
    await cp(new URL('./fixtures/android-template/app/build.gradle', import.meta.url), join(d, 'app/build.gradle'));
    await writeFile(join(d, 'variables.gradle'), 'ext {\n    minSdkVersion = 22\n    compileSdkVersion = 34\n}\n');
    const r = await apply(d, { appId: 'com.example.x' });
    assert.equal(r.mainChanged, true); assert.equal(r.gradleChanged, true); assert.equal(r.webkit, WEBKIT);
    assert.match(await readFile(join(pkg, `${PLUGIN}.java`), 'utf8'), /^package com\.example\.x;/m);
    assert.match(await readFile(join(d, 'variables.gradle'), 'utf8'), /minSdkVersion = 24\b/, 'androidx.webkit 1.18 needs minSdk 24');
    const again = await apply(d, { appId: 'com.example.x' });
    assert.equal(again.mainChanged, false); assert.equal(again.gradleChanged, false);
    const back = await apply(d, { appId: 'com.example.x', upgrade: false });
    assert.equal(back.gradleChanged, true); assert.equal(back.mainChanged, false);
    assert.doesNotMatch(await readFile(join(d, 'app/build.gradle'), 'utf8'), /androidx\.webkit/);
    assert.match(await readFile(join(pkg, 'MainActivity.java'), 'utf8'), new RegExp(`registerPlugin\\(${PLUGIN}\\.class\\)`), 'the plugin stays registered');
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('the Java source: plugin name, headers only on the app origin, credentialless (never require-corp), reflection for the 1.18 API', async () => {
  const j = await javaSrc();
  assert.match(j, /@CapacitorPlugin\(name = "RunoutIsolation"\)/);
  for (const m of ['status', 'report']) assert.match(j, new RegExp(`@PluginMethod\\s+public void ${m}\\(PluginCall`));
  assert.match(j, /"Document-Isolation-Policy", DIP/);
  assert.match(j, /DIP = "isolate-and-credentialless"/);
  assert.match(j, /"Cross-Origin-Embedder-Policy", "credentialless"/);
  assert.doesNotMatch(j, /(put|DIP =)[^;]*require-corp/);
  assert.match(j, /!scheme\.equals\(lower\(u\.getScheme\(\)\)\) \|\| !host\.equals\(lower\(u\.getHost\(\)\)\)\) return res;/, 'other origins pass through untouched');
  assert.match(j, /h\.putAll\(had\)/, 'keeps the headers Capacitor already set, on a copy');
  assert.match(j, /bridge\.setWebViewClient\(new IsolatingClient/);
  assert.match(j, /public void load\(\)/);
  // compile-safe against Capacitor 6's androidx.webkit 1.9.0: no direct reference to the 1.18 API
  assert.doesNotMatch(j, /WebViewFeature\.CROSS_ORIGIN_ISOLATED_ALLOWLIST|\bProfile\s+\w+\s*=|import androidx\.webkit\.Profile/);
  assert.match(j, /getField\(field\)/);
  assert.match(j, /"setCrossOriginIsolatedAllowlist"/);
  assert.doesNotMatch(j, /android\.permission/);
  assert.match(j, /Log\.i\(TAG, line\)/, 'report() writes to logcat');
});

test('CI installs the isolation plugin and falls back to Capacitor\'s androidx.webkit if Gradle refuses 1.18.0', async () => {
  const y = await readFile(new URL('../.github/workflows/android.yml', import.meta.url), 'utf8');
  const install = y.indexOf('node scripts/apply-android-isolation.mjs android');
  assert.ok(install > 0, 'install step');
  assert.ok(install < y.indexOf('npx --no-install cap sync android'), 'before cap sync');
  assert.ok(install > y.indexOf('npx --no-install cap add android'), 'after cap add');
  const build = y.slice(y.indexOf('- name: Build debug APK'), y.indexOf('- name: Build release AAB'));
  assert.match(build, /apply-android-isolation\.mjs \. --without-webkit-upgrade/);
  assert.match(build, /\.\/gradlew assembleDebug --stacktrace/);
  assert.match(build, /GITHUB_STEP_SUMMARY/);
});

test('variables.gradle: the upgrade raises minSdk to 24 (androidx.webkit 1.18 declares 24; the CI build failed the manifest merge at 22), never lowers it, and the fallback leaves it', () => {
  assert.equal(WEBKIT_MIN_SDK, 24);
  assert.match(patchVariablesGradle('ext {\n    minSdkVersion = 22\n}'), /minSdkVersion = 24/);
  assert.match(patchVariablesGradle('ext {\n    minSdkVersion = 26\n}'), /minSdkVersion = 26/);
  assert.match(patchVariablesGradle('ext {\n    minSdkVersion = 22\n}', { upgrade: false }), /minSdkVersion = 22/);
  assert.throws(() => patchVariablesGradle('ext {}'), AnchorError);
});

test('the Java source compiles without androidx.webkit on the app classpath (the fallback build): no direct androidx.webkit class reference', async () => {
  const src = (await javaSrc()).split('\n').filter((l) => !/^\s*(\/\/|\*|import )/.test(l)).join('\n');
  assert.doesNotMatch(src, /androidx\.webkit\.[A-Z]\w*\.\w+\s*\(/, 'call androidx.webkit only by reflection');
  assert.doesNotMatch(await javaSrc(), /^import androidx\.webkit/m);
});
