import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, writeFile, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchManifest, patchStrings, apply, AnchorError, LIBRARY, STRINGS, PERMISSION } from '../scripts/apply-android-rhythm-feed.mjs';
import { patchManifest as patchPlaybackManifest } from '../scripts/apply-android-playback.mjs';

const fxUrl = (n) => new URL(`./fixtures/android-template/${n}`, import.meta.url);
const fx = (n) => readFile(fxUrl(n), 'utf8');
const src = (dir, n) => readFile(new URL(`../native/${dir}/${n}`, import.meta.url), 'utf8');
const STOCK_STRINGS = `<?xml version='1.0' encoding='utf-8'?>
<resources>
    <string name="app_name">Runout</string>
    <string name="title_activity_main">Runout</string>
    <string name="package_name">com.runout.app</string>
    <string name="custom_url_scheme">com.runout.app</string>
</resources>
`;

// SHA-256 of each file of mbaliga/Shared-Libraries-asoc rhythm-feed 0.1.0, as published. The vendored copy is that file under a 3-line header.
const UPSTREAM_0_1_0 = {
  'RhythmFeedContract.java': 'd4f30f0718ec6dc6fdfaf75f2364fb636a5ddebcc1b0f17046b0986ac4a25bdf',
  'RhythmFeedStore.java': '636d5d7d0e6f11be3966ac0080354b83f3b670a27bd9313dcf703f12ed45984c',
  'RhythmFeedProvider.java': 'c5478d7380c396729a4c8f4794ea7c8364b85e198968d3c2709e81e405dc47a3',
};

test('vendored library: unchanged from rhythm-feed 0.1.0 under a header that says so', async () => {
  for (const f of LIBRARY) {
    const text = await src('android-rhythm-feed', f);
    const lines = text.split('\n');
    assert.match(lines[0], /Vendored from mbaliga\/Shared-Libraries-asoc, rhythm-feed 0\.1\.0/, f);
    assert.match(lines[1], /stay|unchanged/, f);
    assert.equal(createHash('sha256').update(lines.slice(3).join('\n')).digest('hex'), UPSTREAM_0_1_0[f], `${f} differs from upstream 0.1.0`);
    assert.match(text, /^package com\.asystemofcells\.rhythmfeed;/m);
  }
});

test('manifest: a dangerous permission of our own and the read-only provider it guards; idempotent; coexists with the playback patch', async () => {
  const stock = await fx('app/src/main/AndroidManifest.xml');
  const out = patchManifest(stock);
  assert.equal(PERMISSION, '${applicationId}.permission.READ_RHYTHM_FEED');
  assert.match(out, /<permission\s+android:name="\$\{applicationId\}\.permission\.READ_RHYTHM_FEED"\s+android:protectionLevel="dangerous"\s+android:label="@string\/rhythm_feed_permission_label"\s+android:description="@string\/rhythm_feed_permission_description" \/>/);
  assert.ok(out.indexOf('<permission') < out.indexOf('<application'), 'the permission is declared at manifest level');
  assert.match(out, /<provider\s+android:name="com\.asystemofcells\.rhythmfeed\.RhythmFeedProvider"\s+android:authorities="\$\{applicationId\}\.rhythmfeed"\s+android:exported="true"\s+android:readPermission="\$\{applicationId\}\.permission\.READ_RHYTHM_FEED">\s*<meta-data android:name="com\.asystemofcells\.rhythm_feed" android:value="1" \/>\s*<\/provider>/);
  assert.ok(out.indexOf('RhythmFeedProvider') < out.indexOf('</application>'));
  assert.doesNotMatch(out, /writePermission|grantUriPermissions="true">\s*<meta-data android:name="com\.asystemofcells/);
  assert.equal(patchManifest(out), out);
  for (const both of [patchPlaybackManifest(out, 'com.runout.app'), patchManifest(patchPlaybackManifest(stock, 'com.runout.app'))]) {  // either order
    assert.equal((both.match(/RhythmFeedProvider/g) || []).length, 1);
    assert.equal((both.match(/MediaPlaybackService/g) || []).length, 1);
    assert.equal((both.match(/<permission\b/g) || []).length, 1);
  }
  assert.throws(() => patchManifest('<manifest></manifest>'), AnchorError);
});

test('strings: the permission dialog says what is shared, in plain words; idempotent', () => {
  const out = patchStrings(STOCK_STRINGS);
  for (const [n] of STRINGS) assert.equal((out.match(new RegExp(`name="${n}"`, 'g')) || []).length, 1, n);
  assert.match(out, /read your listening in Runout/);
  assert.match(out, /Only totals: no songs, artists or stations\./);
  assert.equal(patchStrings(out), out);
  assert.throws(() => patchStrings('<nope/>'), AnchorError);
});

test('apply(): library in its own package, hooks retargeted next to the service, manifest and strings patched, idempotent', async () => {
  const d = await mkdtemp(join(tmpdir(), 'rf-'));
  try {
    await cp(fxUrl('app'), join(d, 'app'), { recursive: true });
    await writeFile(join(d, 'app/src/main/res/values/strings.xml'), STOCK_STRINGS);
    const r = await apply(d, { appId: 'com.example.x' });
    assert.equal(r.manifestChanged, true); assert.equal(r.stringsChanged, true);
    for (const f of LIBRARY) assert.equal(await readFile(join(d, 'app/src/main/java/com/asystemofcells/rhythmfeed', f), 'utf8'), await src('android-rhythm-feed', f), f);
    assert.match(await readFile(join(d, 'app/src/main/java/com/example/x/RhythmFeedHooks.java'), 'utf8'), /^package com\.example\.x;/m);
    const again = await apply(d, { appId: 'com.example.x' });
    assert.equal(again.manifestChanged, false); assert.equal(again.stringsChanged, false);
    const bare = await mkdtemp(join(tmpdir(), 'rf-'));
    try {
      await mkdir(join(bare, 'app/src/main'), { recursive: true });
      await writeFile(join(bare, 'app/src/main/AndroidManifest.xml'), await fx('app/src/main/AndroidManifest.xml'));
      await assert.rejects(apply(bare, { appId: 'com.example.x' }), /strings/);
    } finally { await rm(bare, { recursive: true, force: true }); }
  } finally { await rm(d, { recursive: true, force: true }); }
});

test('hooks: the two signals, totals only, one background thread, same session within 10 minutes; the service reports every play state', async () => {
  const hooks = await src('android-rhythm-feed', 'RhythmFeedHooks.java');
  assert.match(hooks, /defineSignal\(MINUTES, "Listening", "min", "context", RhythmFeedContract\.ROLLUP_SUM\)/);
  assert.match(hooks, /defineSignal\(SESSIONS, "Listening sessions", "count", "context", RhythmFeedContract\.ROLLUP_SUM\)/);
  assert.match(hooks, /MINUTES = "runout\.listening\.minutes"/); assert.match(hooks, /SESSIONS = "runout\.sessions"/);
  assert.match(hooks, /addMinutesAcrossHours\(MINUTES,/); assert.match(hooks, /addToHour\(SESSIONS, now, 1\.0, "count"\)/);
  assert.match(hooks, /SAME_SESSION_GAP_MS = 10L \* 60L \* 1000L/);
  assert.match(hooks, /newSingleThreadScheduledExecutor/);
  const code = hooks.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /title|artist|album|station|MediaMetadata|getString|java\.net|http/i, 'nothing about what was played, no network');
  const svc = await src('android-playback', 'MediaPlaybackService.java');
  assert.match(svc, /static void start\(Context ctx\) \{\s*playing = true;\s*RhythmFeedHooks\.playing\(ctx, true\);/);
  assert.match(svc, /static void stop\(Context ctx\) \{\s*playing = false;\s*RhythmFeedHooks\.playing\(ctx, false\);/);
  assert.match(svc, /static void setPlaying\(boolean p\) \{\s*playing = p;\s*RhythmFeedHooks\.playing\(null, p\);/);
  assert.match(svc, /public void onDestroy\(\) \{\s*instance = null;\s*RhythmFeedHooks\.playing\(this, false\);/);
});

test('the CI workflow installs the rhythm feed before cap sync', async () => {
  const wf = await readFile(new URL('../.github/workflows/android.yml', import.meta.url), 'utf8');
  const i = wf.indexOf('node scripts/apply-android-rhythm-feed.mjs android');
  assert.ok(i > wf.indexOf('cap add android') && i < wf.indexOf('cap sync android'));
});
