#!/usr/bin/env node
// apply-android-network.mjs — what the You / You City station writers need from the GENERATED Android project (android/ is not committed;
// CI runs `cap add android`, the other apply-android-* scripts, then this).
//
//   node scripts/apply-android-network.mjs [androidDir]        (default ./android)
//
// Idempotent; fails loudly (non-zero exit naming the anchor) if the generated project no longer looks like the template.
//   1. res/xml/network_security_config.xml: plain http is allowed by the platform (Android can't limit it to address ranges), and the app's
//      own check, src/net/home-network.js, keeps it to this phone (ASOM at 127.0.0.1:11435) and servers on the home network (the owner's
//      decision, 25 Dec 2026: a Navidrome or llama.cpp / Ollama server on the Wi-Fi). Public addresses still need https.
//   2. <application android:networkSecurityConfig="@xml/network_security_config">.
//   3. ACCESS_COARSE_LOCATION (city-level only, no fine location): "Use this phone's location" for You City. The WebView's geolocation asks
//      for it at the moment it is tapped; nothing asks at launch.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export class AnchorError extends Error {}

export const NETWORK_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by scripts/apply-android-network.mjs. Plain http is allowed here because Android can't name address ranges; the app's own
     check (src/net/home-network.js) lets it reach only this phone and servers on the home network. Public addresses need https. -->
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

export const PERMISSIONS = ['android.permission.ACCESS_COARSE_LOCATION'];

export function patchManifest(xml) {
  if (!/<manifest[\s>]/.test(xml) || !xml.includes('</manifest>')) throw new AnchorError('AndroidManifest.xml: <manifest> ... </manifest> anchors not found');
  const app = /<application\b[^>]*>/.exec(xml);
  if (!app) throw new AnchorError('AndroidManifest.xml: <application> not found');
  let out = xml;
  if (/android:networkSecurityConfig=/.test(app[0])) {
    if (!app[0].includes('@xml/network_security_config')) throw new AnchorError('AndroidManifest.xml: <application> already names another networkSecurityConfig');
  } else {
    out = out.replace(app[0], app[0].replace(/<application\b/, '<application android:networkSecurityConfig="@xml/network_security_config"'));
  }
  if (/android:usesCleartextTraffic="true"/.test(out)) throw new AnchorError('AndroidManifest.xml: usesCleartextTraffic="true" would open plain http everywhere');
  const missing = PERMISSIONS.filter((p) => !out.includes(`android:name="${p}"`));
  if (missing.length) out = out.replace('</manifest>', `${missing.map((p) => `    <uses-permission android:name="${p}" />`).join('\n')}\n</manifest>`);
  return out;
}

export async function apply(androidDir) {
  const manifestPath = join(androidDir, 'app/src/main/AndroidManifest.xml');
  let manifest;
  try { manifest = await readFile(manifestPath, 'utf8'); } catch { throw new AnchorError(`not found: ${manifestPath} (did \`cap add android\` run?)`); }
  const next = patchManifest(manifest);
  const xmlDir = join(androidDir, 'app/src/main/res/xml');
  await mkdir(xmlDir, { recursive: true });
  await writeFile(join(xmlDir, 'network_security_config.xml'), NETWORK_CONFIG);
  await writeFile(manifestPath, next);
  return { manifestChanged: next !== manifest };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = await apply(resolve(process.argv[2] || 'android'));
    console.log(`android network: local-only plain http, coarse location; manifest ${r.manifestChanged ? 'patched' : 'already patched'}`);
  } catch (e) {
    console.error(`::error::apply-android-network failed: ${e.message}`);
    process.exit(1);
  }
}
