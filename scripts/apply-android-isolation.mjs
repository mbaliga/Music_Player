#!/usr/bin/env node
// apply-android-isolation.mjs — let the APK's own pages become cross-origin isolated, so the audio engine takes its SharedArrayBuffer path
// (the low-latency one; README "Get a sideloadable APK") instead of the postMessage fallback. android/ is not committed; CI runs
// `cap add android`, the other apply-android-* scripts, then this, then `cap sync`.
//
//   node scripts/apply-android-isolation.mjs [androidDir]                           install (default ./android)
//   node scripts/apply-android-isolation.mjs [androidDir] --without-webkit-upgrade  keep the plugin, drop only the androidx.webkit line
//
//   1. copies native/android-isolation/CrossOriginIsolationPlugin.java into app/src/main/java/<appId path>/ (package retargeted)
//   2. registers it in MainActivity before super.onCreate (shared helper with apply-android-display.mjs), so its load() wraps Capacitor's
//      WebViewClient and sets the allowlist before the first page loads
//   3. app/build.gradle: implementation "androidx.webkit:webkit:1.18.0" (marked `// runout:isolation`). Android WebView ignores COOP/COEP;
//      1.18.0 adds Profile#setCrossOriginIsolatedAllowlist, which with the Document-Isolation-Policy header isolates an allowlisted origin
//      (WebView 153+). Capacitor 6 ships 1.9.0. The plugin calls the new API by reflection, so it compiles with or without this line:
//      CI builds once with it and, if Gradle refuses the newer library, runs this script with --without-webkit-upgrade and builds again
//      (the APK then keeps the postMessage path, and says so in Settings and logcat).
//   No permission and no manifest change. Idempotent; FAILS LOUDLY (exit 1, `::error::` naming the anchor) if the project no longer matches.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { patchMainActivity as registerIn, retargetPackage, AnchorError } from './apply-android-display.mjs';

export const PLUGIN = 'CrossOriginIsolationPlugin';
export const WEBKIT = 'androidx.webkit:webkit:1.18.0';
export const MARK = '// runout:isolation';
export const WEBKIT_LINE = `    implementation "${WEBKIT}" ${MARK}`;
export { AnchorError };

export const patchMainActivity = (java) => registerIn(java, PLUGIN);

/** androidx.webkit 1.18 needs minSdk 24 (Android 7.0); Capacitor 6's template says 22. Raise it only with the upgrade, never lower it. */
export const WEBKIT_MIN_SDK = 24;
export function patchVariablesGradle(vars, { upgrade = true } = {}) {
  if (!upgrade) return vars;
  const m = /(minSdkVersion\s*=\s*)(\d+)/.exec(vars);
  if (!m) throw new AnchorError('variables.gradle: minSdkVersion not found');
  return Number(m[2]) >= WEBKIT_MIN_SDK ? vars : vars.slice(0, m.index) + m[1] + WEBKIT_MIN_SDK + vars.slice(m.index + m[0].length);
}

/** Add (or, with upgrade=false, remove) the marked androidx.webkit line in app/build.gradle's top-level dependencies block. */
export function patchAppGradle(gradle, { upgrade = true } = {}) {
  const marked = gradle.split('\n').filter((l) => l.includes(MARK));
  let out = marked.length ? gradle.split('\n').filter((l) => !l.includes(MARK)).join('\n') : gradle;
  if (!upgrade) return out;
  const dep = /^dependencies\s*\{[^\n]*\n/m.exec(out);
  if (!dep) throw new AnchorError('app/build.gradle: top-level `dependencies {` block not found');
  if (!/implementation project\(':capacitor-android'\)/.test(out)) throw new AnchorError("app/build.gradle: implementation project(':capacitor-android') not found");
  out = out.slice(0, dep.index + dep[0].length) + WEBKIT_LINE + '\n' + out.slice(dep.index + dep[0].length);
  return out;
}

export async function apply(androidDir, { appId, nativeDir, upgrade = true } = {}) {
  const here = dirname(fileURLToPath(import.meta.url));
  nativeDir = nativeDir || join(here, '..', 'native', 'android-isolation');
  if (!appId) appId = JSON.parse(await readFile(join(here, '..', 'capacitor.config.json'), 'utf8')).appId;
  const pkgDir = join(androidDir, 'app/src/main/java', ...appId.split('.'));
  const mainPath = join(pkgDir, 'MainActivity.java');
  const gradlePath = join(androidDir, 'app/build.gradle');
  const read = async (p, what) => { try { return await readFile(p, 'utf8'); } catch { throw new AnchorError(`not found: ${p} (${what}; did \`cap add android\` run?)`); } };
  const main = await read(mainPath, `MainActivity, appId ${appId}`);
  const gradle = await read(gradlePath, 'app/build.gradle');
  const varsPath = join(androidDir, 'variables.gradle');
  const vars = await read(varsPath, 'variables.gradle');
  let src;
  try { src = await readFile(join(nativeDir, `${PLUGIN}.java`), 'utf8'); } catch { throw new AnchorError(`native/android-isolation/${PLUGIN}.java is missing`); }
  const newMain = patchMainActivity(main);          // every patch computed before anything is written
  const newGradle = patchAppGradle(gradle, { upgrade });
  const newVars = patchVariablesGradle(vars, { upgrade });
  const newSrc = retargetPackage(src, appId);
  await mkdir(pkgDir, { recursive: true });
  await writeFile(join(pkgDir, `${PLUGIN}.java`), newSrc);
  await writeFile(mainPath, newMain);
  await writeFile(gradlePath, newGradle);
  await writeFile(varsPath, newVars);
  return { appId, mainChanged: newMain !== main, gradleChanged: newGradle !== gradle, webkit: upgrade ? WEBKIT : 'Capacitor default' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const upgrade = !args.includes('--without-webkit-upgrade');
  const dir = args.find((a) => !a.startsWith('--')) || 'android';
  try {
    const r = await apply(resolve(dir), { upgrade });
    console.log(`android isolation: ${PLUGIN} -> ${r.appId}; MainActivity ${r.mainChanged ? 'patched' : 'already patched'}; androidx.webkit ${r.webkit} (build.gradle ${r.gradleChanged ? 'changed' : 'unchanged'})`);
  } catch (e) {
    console.error(`::error::apply-android-isolation failed: ${e.message}`);
    process.exit(1);
  }
}
