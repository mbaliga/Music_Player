import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { detectPath, describePath, reportAudioPath, isolationPlugin, PATH_SHARED, PATH_MESSAGE } from '../src/audio-engine-path.js';

const SAB = globalThis.SharedArrayBuffer;
const app = (plugin) => ({ SharedArrayBuffer: SAB, crossOriginIsolated: false, Capacitor: { isNativePlatform: () => true, Plugins: plugin ? { RunoutIsolation: plugin } : {} } });

test('detectPath: shared memory only with SharedArrayBuffer AND crossOriginIsolated === true', () => {
  assert.equal(detectPath({ SharedArrayBuffer: SAB, crossOriginIsolated: true }).path, PATH_SHARED);
  assert.equal(detectPath({ SharedArrayBuffer: SAB, crossOriginIsolated: false }).path, PATH_MESSAGE);
  assert.equal(detectPath({ SharedArrayBuffer: SAB }).path, PATH_MESSAGE, 'undefined is not isolated');
  assert.equal(detectPath({ crossOriginIsolated: true }).path, PATH_MESSAGE);
});

test('describePath names the path and, on the fallback, why', () => {
  const ok = describePath({ path: PATH_SHARED, isolated: true, sab: true });
  assert.equal(ok.text, 'Shared memory, the low-latency path.');
  assert.match(ok.line, /^Runout audio path: shared-memory \(crossOriginIsolated=true, SharedArrayBuffer=yes\)$/);
  const old = describePath({ path: PATH_MESSAGE, isolated: false, sab: true },
    { headers: true, allowlist: 'unsupported', reason: 'this WebView has no cross-origin-isolated allowlist (needs WebView 153 or later)', responses: 12, webView: 'com.google.android.webview 140.0', androidxWebkit: '1.18.0+' });
  assert.match(old.text, /^Message passing, the slower fallback: this WebView has no cross-origin-isolated allowlist \(needs WebView 153 or later\)\.$/);
  assert.match(old.line, /allowlist=unsupported, isolated responses=12, WebView com\.google\.android\.webview 140\.0, androidx\.webkit 1\.18\.0\+/);
  const refused = describePath({ path: PATH_MESSAGE, isolated: false, sab: true }, { headers: true, allowlist: 'set', reason: '', responses: 3 });
  assert.match(refused.text, /did not isolate the page, though the app asked/);
  assert.match(describePath({ path: PATH_MESSAGE, isolated: false, sab: true }, null, { inApp: true }).text, /no isolation support/);
  assert.match(describePath({ path: PATH_MESSAGE, isolated: false, sab: true }).text, /not cross-origin isolated/);
});

test('reportAudioPath logs once, hands the line to the native plugin (logcat) and keeps the result', async () => {
  const sent = []; const logs = [];
  const g = app({ status: async () => ({ headers: true, allowlist: 'set', reason: '', responses: 40 }), report: async (o) => { sent.push(o.line); } });
  g.crossOriginIsolated = true;
  const r = await reportAudioPath({ g, log: (s) => logs.push(s) });
  assert.equal(r.path, PATH_SHARED);
  assert.equal(logs.length, 1); assert.deepEqual(sent, logs);
  assert.equal(g.__runoutAudioPath, r);
});

test('a slow or broken plugin never blocks or breaks the report', async () => {
  const g = app({ status: () => new Promise(() => {}), report: async () => { throw new Error('x'); } });
  const r = await reportAudioPath({ g, log: () => {}, ms: 20 });
  assert.equal(r.path, PATH_MESSAGE);
  assert.match(r.text, /no isolation support/, 'no status in the app reads as missing support, not a crash');
  const r2 = await reportAudioPath({ g: app({ status: async () => { throw new Error('boom'); } }), log: () => {} });
  assert.equal(r2.path, PATH_MESSAGE);
  assert.equal(isolationPlugin({}), null, 'a browser has no plugin');
  assert.equal(isolationPlugin({ Capacitor: { isNativePlatform: () => false, Plugins: { RunoutIsolation: {} } } }), null);
});

test('the engine still chooses by crossOriginIsolated === true and reports the path from init()', async () => {
  const src = await readFile(new URL('../src/audio-engine.js', import.meta.url), 'utf8');
  assert.match(src, /return typeof SharedArrayBuffer !== 'undefined' && self\.crossOriginIsolated === true;/);
  assert.match(src, /import \{ reportAudioPath \} from '\.\/audio-engine-path\.js';/);
  assert.match(src, /this\.pathReport = reportAudioPath\(\)\.catch\(\(\) => null\);/);
});
