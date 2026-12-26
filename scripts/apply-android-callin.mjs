#!/usr/bin/env node
// apply-android-callin.mjs — what calling in to the You / You City stations needs from the GENERATED Android project (android/ is not
// committed; CI runs `cap add android`, the other apply-android-* scripts, then this).
//
//   node scripts/apply-android-callin.mjs [androidDir]        (default ./android)
//
//   1. copies native/android-callin/CallInPlugin.java into app/src/main/java/<appId path>/ (package line retargeted to appId)
//   2. registers it in MainActivity, before super.onCreate (the same anchors as apply-android-display.mjs, whose patcher this reuses)
//   3. the manifest: RECORD_AUDIO (the call's clip in the WebView, and the words; Android asks for it only when the listener first taps
//      "Start talking"), MODIFY_AUDIO_SETTINGS (Capacitor's WebView asks for both before it allows getUserMedia audio), and a <queries>
//      entry for android.speech.RecognitionService, without which Android 11+ hides the speech recogniser from the app.
//
// Idempotent. FAILS LOUDLY (exit 1, `::error::` line naming the anchor) if the generated project no longer matches, so a Capacitor upgrade
// breaks CI visibly instead of shipping an APK without the plugin.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity as registerIn, retargetPackage, AnchorError as DisplayAnchorError } from './apply-android-display.mjs';

export const PLUGIN = 'CallInPlugin';
export const PERMISSIONS = ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS'];
export const RECOGNITION_QUERY = '<action android:name="android.speech.RecognitionService" />';
export class AnchorError extends Error {}

export function patchMainActivity(java) {
  try { return registerIn(java, PLUGIN); }
  catch (e) { if (e instanceof DisplayAnchorError) throw new AnchorError(e.message); throw e; }
}

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  if (!/<application\b/.test(xml)) throw new AnchorError('AndroidManifest.xml: <application> not found');
  let out = xml;
  const missing = PERMISSIONS.filter((p) => !out.includes(`android:name="${p}"`));
  if (missing.length) out = out.replace('</manifest>', `${missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')}\n</manifest>`);
  if (!out.includes('android:name="android.speech.RecognitionService"')) {
    const entry = `        <intent>\n            ${RECOGNITION_QUERY}\n        </intent>`;
    if (/<queries>[\s\S]*?<\/queries>/.test(out)) out = out.replace(/<queries>/, `<queries>\n${entry}`);
    else out = out.replace('</manifest>', `    <queries>\n${entry}\n    </queries>\n</manifest>`);
  }
  for (const p of PERMISSIONS) if (!out.includes(`android:name="${p}"`)) throw new AnchorError(`AndroidManifest.xml: patch did not add ${p}`);
  return out;
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-callin');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const pkgDir = join(androidDir, 'app/src/main/java', ...appId.split('.'));
  const mainPath = join(pkgDir, 'MainActivity.java');
  const manifestPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
  let main, manifest, src;
  try { main = await readFile(mainPath, 'utf8'); } catch { throw new AnchorError(`not found: ${mainPath} (appId ${appId}; did \`cap add android\` run?)`); }
  try { manifest = await readFile(manifestPath, 'utf8'); } catch { throw new AnchorError(`not found: ${manifestPath} (did \`cap add android\` run?)`); }
  try { src = await readFile(join(nativeDir, `${PLUGIN}.java`), 'utf8'); } catch { throw new AnchorError(`native/android-callin/${PLUGIN}.java is missing`); }
  // every patch computed before anything is written
  const newMain = patchMainActivity(main);
  const newManifest = patchManifest(manifest);
  let newSrc;
  try { newSrc = retargetPackage(src, appId); } catch (e) { throw new AnchorError(e.message); }
  await mkdir(pkgDir, { recursive: true });
  await writeFile(join(pkgDir, `${PLUGIN}.java`), newSrc);
  await writeFile(mainPath, newMain);
  await writeFile(manifestPath, newManifest);
  return { appId, mainChanged: newMain !== main, manifestChanged: newManifest !== manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android call-in: ${PLUGIN} -> ${r.appId}; MainActivity ${r.mainChanged ? 'patched' : 'already patched'}, manifest ${r.manifestChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-callin failed: ${e.message}`);
    process.exit(1);
  }
}
