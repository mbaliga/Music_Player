#!/usr/bin/env node
// vendor-anthropic.mjs — bundle the official Anthropic TypeScript SDK (@anthropic-ai/sdk, a devDependency pinned in package.json) into ONE
// browser ES module, src/vendor/anthropic-sdk.mjs, for the You and You City stations (src/radio/cloud/). The app has no bundler: src/ is
// served as-is and copied into the APK, so the SDK's bare imports have to be resolved once, here. The file is committed so the dev
// server and CI need nothing extra; `npm test` fails if it no longer matches the pinned SDK version.
//
//   npm run vendor:anthropic        (after changing the @anthropic-ai/sdk pin and `npm install`)
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'src/vendor/anthropic-sdk.mjs');
const version = JSON.parse(await readFile(join(root, 'node_modules/@anthropic-ai/sdk/package.json'), 'utf8')).version;
const r = await build({
  stdin: { contents: "export { default as Anthropic } from '@anthropic-ai/sdk';", resolveDir: root, loader: 'js' },
  bundle: true, format: 'esm', platform: 'browser', target: 'es2020', minify: true, legalComments: 'eof', write: false,
  external: ['node:*'],
});
const banner = `// @anthropic-ai/sdk ${version} — bundled by scripts/vendor-anthropic.mjs. Do not edit; regenerate with \`npm run vendor:anthropic\`.\n`;
await writeFile(out, banner + r.outputFiles[0].text);
console.log(`vendored @anthropic-ai/sdk ${version} -> src/vendor/anthropic-sdk.mjs (${Math.round(r.outputFiles[0].contents.length / 1024)} KB)`);
