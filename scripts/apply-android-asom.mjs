#!/usr/bin/env node
// apply-android-asom.mjs — what pairing with ASOM (the owner's on-device model service) needs from the GENERATED Android project
// (android/ is not committed; CI runs `cap add android`, the other apply-android-* scripts, then this).
//
//   node scripts/apply-android-asom.mjs [androidDir]        (default ./android)
//
//   1. copies native/android-asom/AsomPairPlugin.java into app/src/main/java/<appId path>/ (package line retargeted to appId)
//   2. registers it in MainActivity, before super.onCreate (the same anchors as apply-android-display.mjs, whose patcher this reuses)
//   3. the manifest: <queries> entries so Android 11+ lets Runout see ASOM at all — its package, its pairing service (action
//      xyz.mdhv.asom.PAIR), its consent screen (xyz.mdhv.asom.PAIR_CONSENT) and its discovery provider. Without them Android hides an
//      installed ASOM and Runout cannot tell it from "not installed". INTERNET (already in Capacitor's template) is checked, not added
//      twice: the loopback call to 127.0.0.1 needs it. No new permission, no network-config change (apply-android-network.mjs already
//      allows plain http to 127.0.0.1 only).
//
// Idempotent. FAILS LOUDLY (exit 1, `::error::` line naming the anchor) if the generated project no longer matches, so a Capacitor upgrade
// breaks CI visibly instead of shipping an APK without the plugin.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity as registerIn, retargetPackage, AnchorError as DisplayAnchorError } from './apply-android-display.mjs';

export const PLUGIN = 'AsomPairPlugin';
export const ASOM_PACKAGE = 'xyz.mdhv.asom';
export const INTERNET = 'android.permission.INTERNET';
// Each entry, and the text that shows it is already there.
export const QUERY_ENTRIES = Object.freeze([
  { has: `<package android:name="${ASOM_PACKAGE}"`, xml: `        <package android:name="${ASOM_PACKAGE}" />` },
  { has: 'android:name="xyz.mdhv.asom.PAIR"', xml: '        <intent>\n            <action android:name="xyz.mdhv.asom.PAIR" />\n        </intent>' },
  { has: 'android:name="xyz.mdhv.asom.PAIR_CONSENT"', xml: '        <intent>\n            <action android:name="xyz.mdhv.asom.PAIR_CONSENT" />\n        </intent>' },
  { has: 'android:authorities="xyz.mdhv.asom.discovery"', xml: '        <provider android:authorities="xyz.mdhv.asom.discovery" />' },
]);
export class AnchorError extends Error {}

export function patchMainActivity(java) {
  try { return registerIn(java, PLUGIN); }
  catch (e) { if (e instanceof DisplayAnchorError) throw new AnchorError(e.message); throw e; }
}

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  if (!/<application\b/.test(xml)) throw new AnchorError('AndroidManifest.xml: <application> not found');
  let out = xml;
  if (!out.includes(`android:name="${INTERNET}"`)) out = out.replace('</manifest>', `    <uses-permission android:name="${INTERNET}" />\n</manifest>`);
  const missing = QUERY_ENTRIES.filter((q) => !out.includes(q.has)).map((q) => q.xml);
  if (missing.length) {
    const block = missing.join('\n');
    if (/<queries>[\s\S]*?<\/queries>/.test(out)) out = out.replace(/<queries>/, `<queries>\n${block}`);
    else out = out.replace('</manifest>', `    <queries>\n${block}\n    </queries>\n</manifest>`);
  }
  for (const q of QUERY_ENTRIES) if (!out.includes(q.has)) throw new AnchorError(`AndroidManifest.xml: patch did not add ${q.has}`);
  return out;
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-asom');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const pkgDir = join(androidDir, 'app/src/main/java', ...appId.split('.'));
  const mainPath = join(pkgDir, 'MainActivity.java');
  const manifestPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
  let main, manifest, src;
  try { main = await readFile(mainPath, 'utf8'); } catch { throw new AnchorError(`not found: ${mainPath} (appId ${appId}; did \`cap add android\` run?)`); }
  try { manifest = await readFile(manifestPath, 'utf8'); } catch { throw new AnchorError(`not found: ${manifestPath} (did \`cap add android\` run?)`); }
  try { src = await readFile(join(nativeDir, `${PLUGIN}.java`), 'utf8'); } catch { throw new AnchorError(`native/android-asom/${PLUGIN}.java is missing`); }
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
    console.log(`android ASOM pairing: ${PLUGIN} -> ${r.appId}; MainActivity ${r.mainChanged ? 'patched' : 'already patched'}, manifest ${r.manifestChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-asom failed: ${e.message}`);
    process.exit(1);
  }
}
