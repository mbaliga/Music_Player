#!/usr/bin/env node
// apply-android-widgets.mjs — put Runout's home screen widgets (docs/WIDGETS.md) into the GENERATED Capacitor Android project. android/ is not
// committed; CI runs `cap add android`, then this (after apply-android-playback.mjs, whose service the widgets ask about), then `cap sync`.
//
//   node scripts/apply-android-widgets.mjs [androidDir]        (default ./android)
//
//   1. native/android-widgets/*.java -> beside MainActivity (package retargeted to appId)
//   2. native/android-widgets/widget-kit (a copy of Shared-Libraries-asoc's widget-kit) -> its own package, with the app's R imported
//   3. both res/ folders -> app/src/main/res
//   4. AndroidManifest.xml: one receiver per widget, the two private receivers behind their buttons
//   5. MainActivity: registers RunoutWidgetsPlugin
//
// No permission is added. Idempotent. FAILS LOUDLY (exit 1, `::error::` line naming the anchor) if the generated project no longer matches.
import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity, retargetPackage, AnchorError } from './apply-android-display.mjs';

export const PLUGIN = 'RunoutWidgetsPlugin';
export const KIT_PACKAGE = 'com.asystemofcells.widgetkit';
/** class in RunoutWidgets.java, info file, name in the launcher's list */
export const WIDGETS = Object.freeze([
  ['Mixtape', 'rw_mixtape_info', 'rw_mixtape'],
  ['NowPlaying', 'rw_now_info', 'rw_now'],
  ['UpNext', 'rw_next_info', 'rw_next_up'],
  ['Tapes', 'rw_tapes_info', 'rw_tapes'],
  ['Stations', 'rw_stations_info', 'rw_stations'],
  ['QuickStart', 'rw_quick_info', 'rw_quick'],
]);
export { AnchorError };

export function patchManifest(xml, appId) {
  if (!/<application[\s>]/.test(xml) || !xml.includes('</application>')) throw new AnchorError('AndroidManifest.xml: <application> ... </application> anchors not found');
  if (xml.includes('RunoutWidgets$')) return xml;
  const one = ([cls, info, label]) => `
        <receiver android:name="${appId}.RunoutWidgets$${cls}" android:exported="true" android:label="@string/${label}">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="android.intent.action.LOCALE_CHANGED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/${info}" />
        </receiver>`;
  const all = `
        <!-- Home screen widgets (docs/WIDGETS.md). The launcher must be able to reach the first six; the last two answer only Runout's own buttons. -->${WIDGETS.map(one).join('')}
        <receiver android:name="${appId}.RunoutWidgetControl" android:exported="false" />
        <receiver android:name="${KIT_PACKAGE}.WidgetSwitch" android:exported="false" />
`;
  return xml.replace('</application>', () => `${all}    </application>`);
}

/** The kit's one file that names resources reads them from the app they were copied into. */
export function importR(java, appId) {
  if (!/\bR\.(layout|id|drawable)\b/.test(java) || java.includes(`import ${appId}.R;`)) return java;
  return java.replace(/^package\s+[\w.]+;/m, (m) => `${m}\n\nimport ${appId}.R;`);
}

export async function apply(androidDir, { appId, nativeDir } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-widgets');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const main = join(androidDir, 'app/src/main');
  const pkgDir = join(main, 'java', ...appId.split('.'));
  const kitDir = join(main, 'java', ...KIT_PACKAGE.split('.'));
  const read = async (p) => { try { return await readFile(p, 'utf8'); } catch { throw new AnchorError(`not found: ${p} (did \`cap add android\` run?)`); } };
  const activity = await read(join(pkgDir, 'MainActivity.java')), manifest = await read(join(main, 'AndroidManifest.xml'));
  const newActivity = patchMainActivity(activity, PLUGIN), newManifest = patchManifest(manifest, appId);      // every patch before any write
  const own = (await readdir(nativeDir)).filter((f) => f.endsWith('.java'));
  const kitSrc = join(nativeDir, 'widget-kit/java', ...KIT_PACKAGE.split('.'));
  const kit = (await readdir(kitSrc)).filter((f) => f.endsWith('.java'));
  if (!own.includes(`${PLUGIN}.java`) || !kit.includes('WidgetKit.java')) throw new AnchorError('native/android-widgets is incomplete');
  await mkdir(kitDir, { recursive: true });
  for (const f of own) await writeFile(join(pkgDir, f), retargetPackage(await readFile(join(nativeDir, f), 'utf8'), appId));
  for (const f of kit) await writeFile(join(kitDir, f), importR(await readFile(join(kitSrc, f), 'utf8'), appId));
  await cp(join(nativeDir, 'widget-kit/res'), join(main, 'res'), { recursive: true });
  await cp(join(nativeDir, 'res'), join(main, 'res'), { recursive: true });
  await writeFile(join(pkgDir, 'MainActivity.java'), newActivity);
  await writeFile(join(main, 'AndroidManifest.xml'), newManifest);
  return { appId, copied: [...own, ...kit], widgets: WIDGETS.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android widgets: ${r.widgets} widgets, ${r.copied.length} files -> ${r.appId}`);
  } catch (e) {
    console.error(`::error::apply-android-widgets failed: ${e.message}`);
    process.exit(1);
  }
}
