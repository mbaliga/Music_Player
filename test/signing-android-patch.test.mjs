import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { patchBuildGradle, AnchorError } from '../scripts/apply-android-signing.mjs';

const stock = await readFile(new URL('./fixtures/android-template/app/build.gradle', import.meta.url), 'utf8');

test('patches versions, signingConfigs and release signing; idempotent', () => {
  const p = patchBuildGradle(stock);
  assert.match(p, /RUNOUT_VERSION_CODE/);
  assert.match(p, /RUNOUT_VERSION_NAME/);
  assert.match(p, /signingConfigs \{\s+release \{/);
  assert.match(p, /signingConfig System\.getenv\('RUNOUT_KEYSTORE_FILE'\) \? signingConfigs\.release : signingConfigs\.debug/);
  assert.ok(p.indexOf('signingConfigs {') < p.indexOf('buildTypes {'));
  assert.equal(patchBuildGradle(p), p);
});

test('never embeds a secret value', () => {
  assert.doesNotMatch(patchBuildGradle(stock), /storePassword\s+["']/);
});

test('fails loudly when an anchor moved', () => {
  assert.throws(() => patchBuildGradle('android { }'), AnchorError);
});
