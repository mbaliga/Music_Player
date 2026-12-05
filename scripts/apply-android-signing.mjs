#!/usr/bin/env node
// apply-android-signing.mjs — patch the GENERATED Capacitor android/app/build.gradle for release builds (AAB + release APK).
// android/ is not committed; CI runs `cap add android`, the other apply-android-* scripts, this, then `cap sync` and Gradle.
//
//   node scripts/apply-android-signing.mjs [androidDir]        (default ./android)
//
//   1. versionCode / versionName come from env RUNOUT_VERSION_CODE (integer) / RUNOUT_VERSION_NAME, falling back to 1 / "1.0" for local builds
//   2. signingConfigs.release is read from env only (nothing is written to disk by this patch):
//        RUNOUT_KEYSTORE_FILE, RUNOUT_KEYSTORE_PASSWORD, RUNOUT_KEY_ALIAS, RUNOUT_KEY_PASSWORD
//   3. buildTypes.release uses signingConfigs.release when RUNOUT_KEYSTORE_FILE is set, otherwise the debug signing config, so the build never
//      fails just because signing secrets are absent (CI labels such a bundle "debugsigned").
// Idempotent. FAILS LOUDLY (exit 1, `::error::`) if the generated build.gradle no longer matches.
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export class AnchorError extends Error {}
const MARK = '// runout-signing';

export function patchBuildGradle(g) {
  if (g.includes(MARK)) return g;
  let out = g;
  const vc = /^(\s*)versionCode\s+\d+\s*$/m, vn = /^(\s*)versionName\s+"[^"]*"\s*$/m;
  if (!vc.test(out)) throw new AnchorError('app/build.gradle: versionCode anchor not found');
  if (!vn.test(out)) throw new AnchorError('app/build.gradle: versionName anchor not found');
  out = out.replace(vc, `$1versionCode Integer.parseInt(System.getenv('RUNOUT_VERSION_CODE') ?: '1') ${MARK}`);
  out = out.replace(vn, `$1versionName System.getenv('RUNOUT_VERSION_NAME') ?: '1.0'`);
  const bt = /^(\s*)buildTypes\s*\{/m;
  const btm = bt.exec(out);
  if (!btm) throw new AnchorError('app/build.gradle: buildTypes anchor not found');
  const rel = /^(\s*)release\s*\{/m;
  const tail = out.slice(btm.index);
  const rm = rel.exec(tail);
  if (!rm) throw new AnchorError('app/build.gradle: buildTypes.release anchor not found');
  const relEnd = btm.index + rm.index + rm[0].length;
  out = out.slice(0, relEnd) + `\n${rm[1]}    signingConfig System.getenv('RUNOUT_KEYSTORE_FILE') ? signingConfigs.release : signingConfigs.debug` + out.slice(relEnd);
  const ind = btm[1];
  out = out.slice(0, btm.index) + `${ind}signingConfigs {
${ind}    release {
${ind}        def ksFile = System.getenv('RUNOUT_KEYSTORE_FILE')
${ind}        if (ksFile) {
${ind}            storeFile file(ksFile)
${ind}            storePassword System.getenv('RUNOUT_KEYSTORE_PASSWORD')
${ind}            keyAlias System.getenv('RUNOUT_KEY_ALIAS')
${ind}            keyPassword System.getenv('RUNOUT_KEY_PASSWORD')
${ind}        }
${ind}    }
${ind}}
` + out.slice(btm.index);
  if (!out.includes('signingConfigs.release')) throw new AnchorError('app/build.gradle: signing patch did not apply');
  return out;
}

export async function apply(androidDir) {
  const p = join(androidDir, 'app/build.gradle');
  let g;
  try { g = await readFile(p, 'utf8'); } catch { throw new AnchorError(`not found: ${p} (did \`cap add android\` run?)`); }
  const n = patchBuildGradle(g);
  await writeFile(p, n);
  return { changed: n !== g };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android signing: build.gradle ${r.changed ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-signing failed: ${e.message}`);
    process.exit(1);
  }
}
