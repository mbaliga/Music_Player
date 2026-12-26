import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchManifest, apply, AnchorError, NETWORK_CONFIG } from '../scripts/apply-android-network.mjs';

const TEMPLATE = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:allowBackup="true"
        android:label="@string/app_name">
    </application>
    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

test('the manifest names the network config and asks for coarse location only', () => {
  const out = patchManifest(TEMPLATE);
  assert.match(out, /<application android:networkSecurityConfig="@xml\/network_security_config"/);
  assert.match(out, /ACCESS_COARSE_LOCATION/);
  assert.doesNotMatch(out, /ACCESS_FINE_LOCATION/);
});

test('patching twice changes nothing more', () => {
  const once = patchManifest(TEMPLATE);
  assert.equal(patchManifest(once), once);
});

test('plain http is allowed by the platform; the app itself keeps it to this phone and the home network (src/net/home-network.js)', () => {
  assert.match(NETWORK_CONFIG, /<base-config cleartextTrafficPermitted="true">/);
  assert.match(NETWORK_CONFIG, /<certificates src="system" \/>/, 'user-added CAs are not trusted');
  assert.match(NETWORK_CONFIG, /home-network\.js/);
});

test('it refuses a manifest that opens plain http everywhere, or names another config', () => {
  assert.throws(() => patchManifest(TEMPLATE.replace('<application', '<application android:usesCleartextTraffic="true"')), AnchorError);
  assert.throws(() => patchManifest(TEMPLATE.replace('<application', '<application android:networkSecurityConfig="@xml/other"')), AnchorError);
  assert.throws(() => patchManifest('<foo/>'), AnchorError);
});

test('apply writes the config file and the manifest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rt-net-'));
  await mkdir(join(dir, 'app/src/main'), { recursive: true });
  await writeFile(join(dir, 'app/src/main/AndroidManifest.xml'), TEMPLATE);
  const r = await apply(dir);
  assert.equal(r.manifestChanged, true);
  assert.equal(await readFile(join(dir, 'app/src/main/res/xml/network_security_config.xml'), 'utf8'), NETWORK_CONFIG);
  assert.equal((await apply(dir)).manifestChanged, false);
});
