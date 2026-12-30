#!/usr/bin/env node
// apply-android-rhythm-now.mjs — patch the GENERATED Capacitor Android project so Runout can follow Ebbflow's live concentration reading
// (rhythm-now/1, docs/EBBFLOW.md). android/ is not committed; CI runs `cap add android`, this (any order with the others), `cap sync`.
//
//   node scripts/apply-android-rhythm-now.mjs [androidDir]        (default ./android)
//
//   1. copies the vendored library native/android-rhythm-now/RhythmNow{Contract,,Provider,Reader}.java, UNCHANGED (package
//      com.asystemofcells.rhythmnow), and RhythmNowPlugin.java (package retargeted to appId), registered in MainActivity
//   2. AndroidManifest.xml: <uses-permission> for Ebbflow's READ_RHYTHM_NOW (it only lists Runout in Ebbflow; the person's switch there is what
//      lets it read) and a <queries> entry so Runout can see that Ebbflow is installed. No provider, no network.
//
// Idempotent. FAILS LOUDLY (exit 1, `::error::` line naming the anchor) if the generated project no longer matches.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity as registerIn, retargetPackage, AnchorError } from './apply-android-display.mjs';

export { AnchorError };
export const PLUGIN = 'RhythmNowPlugin';
export const LIBRARY = ['RhythmNowContract.java', 'RhythmNow.java', 'RhythmNowProvider.java', 'RhythmNowReader.java'];
export const LIBRARY_PACKAGE = 'com.asystemofcells.rhythmnow';
export const EBBFLOW = 'xyz.mdhv.ebbflow';
export const PERMISSION = `${EBBFLOW}.permission.READ_RHYTHM_NOW`;

export const patchMainActivity = (java) => registerIn(java, PLUGIN);

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  let add = '';
  if (!xml.includes(`android:name="${PERMISSION}"`)) add += `    <uses-permission android:name="${PERMISSION}" />\n`;
  if (!xml.includes(`<package android:name="${EBBFLOW}"`)) add += `    <queries>\n        <package android:name="${EBBFLOW}" />\n    </queries>\n`;
  return add ? xml.replace('</manifest>', () => `${add}</manifest>`) : xml;
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-rhythm-now');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const java = join(androidDir, 'app/src/main/java');
  const pkgDir = join(java, ...appId.split('.')), libDir = join(java, ...LIBRARY_PACKAGE.split('.'));
  const mainPath = join(pkgDir, 'MainActivity.java'), manPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
  const read = async (p, what) => { try { return await readFile(p, 'utf8'); } catch { throw new AnchorError(`not found: ${p} (${what})`); } };
  const main = await read(mainPath, 'did `cap add android` run?'), man = await read(manPath, 'did `cap add android` run?');
  const lib = await Promise.all(LIBRARY.map((f) => read(join(nativeDir, f), 'the vendored library')));
  const plugin = retargetPackage(await read(join(nativeDir, `${PLUGIN}.java`), 'the plugin'), appId);
  const newMain = patchMainActivity(main), newMan = patchManifest(man);   // all computed before any write
  await mkdir(libDir, { recursive: true });
  for (let i = 0; i < LIBRARY.length; i++) await writeFile(join(libDir, LIBRARY[i]), lib[i]);
  await writeFile(join(pkgDir, `${PLUGIN}.java`), plugin);
  await writeFile(mainPath, newMain);
  await writeFile(manPath, newMan);
  return { appId, mainChanged: newMain !== main, manifestChanged: newMan !== man };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android rhythm-now: ${PLUGIN} -> ${r.appId}; MainActivity ${r.mainChanged ? 'patched' : 'already patched'}; manifest ${r.manifestChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-rhythm-now failed: ${e.message}`);
    process.exit(1);
  }
}
