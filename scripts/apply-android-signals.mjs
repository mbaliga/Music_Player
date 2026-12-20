#!/usr/bin/env node
// apply-android-signals.mjs — patch the GENERATED Capacitor Android project with the DeviceSignals plugin ("Right now": battery, audio
// output, live step cadence, Health Connect heart rate and steps). android/ is not committed; CI runs `cap add android`, this, `cap sync`.
//
//   node scripts/apply-android-signals.mjs [androidDir]        (default ./android)
//
//   1. copies native/android-signals/DeviceSignalsPlugin.java into app/src/main/java/<appId path>/ (package line retargeted to appId)
//   2. registers it in MainActivity (shared helper with apply-android-display.mjs)
//   3. manifest: ACTIVITY_RECOGNITION (live steps) and the two READ-ONLY Health Connect permissions (heart rate, steps); nothing that
//      writes to Health Connect. Android 14+ only shows the Health Connect permission dialog to an app that declares the
//      VIEW_PERMISSION_USAGE activity alias with the HEALTH_PERMISSIONS category (and older Health Connect app versions look for the
//      androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE intent filter): both point at MainActivity.
//
// Idempotent; FAILS LOUDLY (exit 1, `::error::` naming the anchor) if the generated project no longer matches.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity as registerIn, retargetPackage, AnchorError } from './apply-android-display.mjs';

export const PLUGIN = 'DeviceSignalsPlugin';
export { AnchorError };
export const PERMISSIONS = Object.freeze([
  'android.permission.ACTIVITY_RECOGNITION',
  'android.permission.health.READ_HEART_RATE',
  'android.permission.health.READ_STEPS',
]);
const ALIAS = 'RunoutHealthPermissionUsage';

export const patchMainActivity = (java) => registerIn(java, PLUGIN);

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  if (!xml.includes('</application>')) throw new AnchorError('AndroidManifest.xml: </application> not found');
  let out = xml;
  const missing = PERMISSIONS.filter((p) => !out.includes(`android:name="${p}"`));
  if (missing.length) out = out.replace('</manifest>', `${missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')}\n</manifest>`);
  if (!out.includes(ALIAS)) {
    const act = /<activity\b[^>]*android:name="\.MainActivity"[^>]*>/.exec(out);
    if (!act) throw new AnchorError('AndroidManifest.xml: <activity android:name=".MainActivity"> not found');
    // older Health Connect: the rationale intent on MainActivity itself
    out = out.replace(act[0], `${act[0]}\n            <intent-filter>\n                <action android:name="androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE" />\n            </intent-filter>`);
    const alias = `        <activity-alias\n            android:name="${ALIAS}"\n            android:exported="true"\n            android:targetActivity=".MainActivity"\n            android:permission="android.permission.START_VIEW_PERMISSION_USAGE">\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW_PERMISSION_USAGE" />\n                <category android:name="android.intent.category.HEALTH_PERMISSIONS" />\n            </intent-filter>\n        </activity-alias>\n`;
    out = out.replace('</application>', `${alias}    </application>`);
  }
  return out;
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-signals');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const pkgDir = join(androidDir, 'app/src/main/java', ...appId.split('.'));
  const mainPath = join(pkgDir, 'MainActivity.java');
  const manPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
  let main, man, src;
  try { main = await readFile(mainPath, 'utf8'); } catch { throw new AnchorError(`not found: ${mainPath} (appId ${appId}; did \`cap add android\` run?)`); }
  try { man = await readFile(manPath, 'utf8'); } catch { throw new AnchorError(`not found: ${manPath}`); }
  try { src = await readFile(join(nativeDir, `${PLUGIN}.java`), 'utf8'); } catch { throw new AnchorError(`native/android-signals/${PLUGIN}.java is missing`); }
  const newMain = patchMainActivity(main), newMan = patchManifest(man), newSrc = retargetPackage(src, appId);   // all computed before any write
  await mkdir(pkgDir, { recursive: true });
  await writeFile(join(pkgDir, `${PLUGIN}.java`), newSrc);
  await writeFile(mainPath, newMain);
  await writeFile(manPath, newMan);
  return { appId, mainChanged: newMain !== main, manifestChanged: newMan !== man };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android signals: ${PLUGIN} -> ${r.appId}; MainActivity ${r.mainChanged ? 'patched' : 'already patched'}; manifest ${r.manifestChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-signals failed: ${e.message}`);
    process.exit(1);
  }
}
