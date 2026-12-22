#!/usr/bin/env node
// apply-android-rhythm-feed.mjs — patch the GENERATED Capacitor Android project so Runout serves rhythm-feed/1 (README, "Sharing with Ebbflow"):
// totals of the person's listening, read on the phone only by an app they allow. android/ is not committed; CI runs `cap add android`, then
// this (any order with the other apply-android-*.mjs scripts), then `cap sync`.
//
//   node scripts/apply-android-rhythm-feed.mjs [androidDir]        (default ./android)
//
//   1. copies the vendored library native/android-rhythm-feed/RhythmFeed{Contract,Store,Provider}.java, UNCHANGED (package
//      com.asystemofcells.rhythmfeed), into app/src/main/java/com/asystemofcells/rhythmfeed/, and RhythmFeedHooks.java (package retargeted to
//      appId) next to MediaPlaybackService, which calls it
//   2. AndroidManifest.xml: the dangerous permission ${applicationId}.permission.READ_RHYTHM_FEED (com.runout.app.permission.READ_RHYTHM_FEED;
//      only an app the person grants it to can read) and the read-only, exported <provider> at ${applicationId}.rhythmfeed guarded by it
//   3. res/values/strings.xml: the permission's label and description, which Android shows in its permission dialog
//   No <uses-permission>: Runout writes its own file and needs no new permission. No network.
//
// Idempotent. FAILS LOUDLY (exit 1, `::error::` line naming the anchor) if the generated project no longer matches.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LIBRARY = ['RhythmFeedContract.java', 'RhythmFeedStore.java', 'RhythmFeedProvider.java'];
export const LIBRARY_PACKAGE = 'com.asystemofcells.rhythmfeed';
export const HOOKS = 'RhythmFeedHooks.java';
export const STRINGS = [
  ['rhythm_feed_permission_label', 'read your listening in Runout'],
  ['rhythm_feed_permission_description', 'Lets an app you choose, such as Ebbflow, read how much you listened and when. Only totals: no songs, artists or stations.'],
];

export class AnchorError extends Error {}

// Gradle's manifest placeholder, as the template's own FileProvider uses: it is the package the provider reads at run time (getPackageName()),
// so the authority and permission follow any applicationId suffix. For the shipped app it is com.runout.app.
export const APP_ID = '${applicationId}';
export const PERMISSION = `${APP_ID}.permission.READ_RHYTHM_FEED`;

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  if (!/<application[\s>]/.test(xml) || !xml.includes('</application>')) throw new AnchorError('AndroidManifest.xml: <application> ... </application> anchors not found');
  let out = xml;
  const perm = PERMISSION;
  if (!out.includes(`android:name="${perm}"`)) {
    const decl = [
      '    <!-- rhythm-feed/1: only an app the person grants this to (e.g. Ebbflow) can read Runout\'s listening totals. -->',
      '    <permission',
      `        android:name="${perm}"`,
      '        android:protectionLevel="dangerous"',
      '        android:label="@string/rhythm_feed_permission_label"',
      '        android:description="@string/rhythm_feed_permission_description" />',
      '',
    ].join('\n');
    const app = /\n[ \t]*<application\b/.exec(out);
    out = out.slice(0, app.index) + '\n' + decl + out.slice(app.index);
  }
  if (!out.includes('com.asystemofcells.rhythmfeed.RhythmFeedProvider')) {
    const prov = [
      '        <provider',
      `            android:name="${LIBRARY_PACKAGE}.RhythmFeedProvider"`,
      `            android:authorities="${APP_ID}.rhythmfeed"`,
      '            android:exported="true"',
      `            android:readPermission="${perm}">`,
      '            <meta-data android:name="com.asystemofcells.rhythm_feed" android:value="1" />',
      '        </provider>',
      '',
    ].join('\n');
    out = out.replace('</application>', () => `\n${prov}    </application>`);
  }
  return out;
}

const escXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/'/g, "\\'");

export function patchStrings(xml) {
  if (!/<resources[\s>]/.test(xml) || !xml.includes('</resources>')) throw new AnchorError('strings.xml: <resources> anchors not found');
  const add = STRINGS.filter(([n]) => !xml.includes(`name="${n}"`)).map(([n, v]) => `    <string name="${n}">${escXml(v)}</string>\n`).join('');
  return add ? xml.replace('</resources>', () => `${add}</resources>`) : xml;
}

export function retargetPackage(java, appId) {
  if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(appId)) throw new AnchorError(`bad appId ${appId}`);
  if (!/^package\s+[\w.]+;/m.test(java)) throw new AnchorError('hooks source has no package line');
  return java.replace(/^package\s+[\w.]+;/m, `package ${appId};`);
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-rhythm-feed');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const main = join(androidDir, 'app/src/main');
  const pkgDir = join(main, 'java', ...appId.split('.'));
  const libDir = join(main, 'java', ...LIBRARY_PACKAGE.split('.'));
  const read = async (p, what) => { try { return await readFile(p, 'utf8'); } catch { throw new AnchorError(`not found: ${p} (${what}; did \`cap add android\` run?)`); } };
  const manifest = await read(join(main, 'AndroidManifest.xml'), 'manifest');
  const strings = await read(join(main, 'res/values/strings.xml'), 'strings');

  // Compute every patch before writing anything, so a failed anchor leaves the tree untouched.
  const newManifest = patchManifest(manifest);
  const newStrings = patchStrings(strings);
  const lib = [];
  for (const f of LIBRARY) {
    const src = await read(join(nativeDir, f), 'vendored rhythm-feed source');
    if (!new RegExp(`^package ${LIBRARY_PACKAGE.replace(/\./g, '\\.')};`, 'm').test(src)) throw new AnchorError(`${f}: not in package ${LIBRARY_PACKAGE}`);
    lib.push([f, src]);
  }
  const hooks = retargetPackage(await read(join(nativeDir, HOOKS), 'hooks source'), appId);

  await mkdir(libDir, { recursive: true });
  for (const [f, src] of lib) await writeFile(join(libDir, f), src);
  await mkdir(pkgDir, { recursive: true });
  await writeFile(join(pkgDir, HOOKS), hooks);
  await writeFile(join(main, 'AndroidManifest.xml'), newManifest);
  await writeFile(join(main, 'res/values/strings.xml'), newStrings);
  return { appId, copied: [...LIBRARY, HOOKS], manifestChanged: newManifest !== manifest, stringsChanged: newStrings !== strings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android rhythm feed: ${r.copied.join(', ')} -> ${r.appId}; manifest ${r.manifestChanged ? 'patched' : 'already patched'}, strings ${r.stringsChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-rhythm-feed failed: ${e.message}`);
    process.exit(1);
  }
}
