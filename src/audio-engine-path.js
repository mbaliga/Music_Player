// ─────────────────────────────────────────────────────────────────────────────
// audio-engine-path.js — which of the engine's two paths this page gets, said once in the logs and readable in Settings.
//
//   shared-memory  SharedArrayBuffer control channel + PCM (the low-latency path; needs crossOriginIsolated === true)
//   postMessage    transferred buffers + messages (the automatic fallback when the page is not isolated)
//
// The choice itself stays in AudioEngine.isSharedMemory; this file only reports it. In the Android app the isolation comes from the
// RunoutIsolation plugin (native/android-isolation/, installed by scripts/apply-android-isolation.mjs); its status() explains a fallback
// (old WebView, old androidx.webkit, …) and its report() puts the line in logcat (tag "Runout"), since Capacitor's console relay is off.
//
//   detectPath(g)          { path, isolated, sab }                                   pure, sync
//   isolationPlugin(g)     the plugin, or null (a browser, or an APK built without it)
//   describePath(p, n)     { label, detail, text, line }   n = the plugin's status() or null
//   reportAudioPath(opts)  logs the line once (console + logcat), keeps the result on g.__runoutAudioPath, resolves it
//   audioPathText(opts)    the one sentence for Settings > Privacy & about (resolves the same report)
// ─────────────────────────────────────────────────────────────────────────────

export const PATH_SHARED = 'shared-memory';
export const PATH_MESSAGE = 'postMessage';

export function detectPath(g = globalThis) {
  const sab = typeof g.SharedArrayBuffer !== 'undefined';
  const isolated = g.crossOriginIsolated === true;
  return { path: sab && isolated ? PATH_SHARED : PATH_MESSAGE, isolated, sab };
}

export function isolationPlugin(g = globalThis) {
  try {
    const cap = g.Capacitor;
    if (!cap || !(cap.isNativePlatform ? cap.isNativePlatform() : cap.getPlatform && cap.getPlatform() !== 'web')) return null;
    return (cap.Plugins && cap.Plugins.RunoutIsolation) || null;
  } catch { return null; }
}

async function nativeStatus(plugin, ms) {
  if (!plugin || typeof plugin.status !== 'function') return null;
  let timer;
  try {
    return await Promise.race([plugin.status(), new Promise((r) => { timer = setTimeout(() => r(null), ms); })]);
  } catch { return null; } finally { clearTimeout(timer); }
}

/** Why the page is not isolated, in plain words, or '' when it is. */
function whyNot(p, n, inApp) {
  if (p.path === PATH_SHARED) return '';
  if (inApp && !n) return 'this build has no isolation support';
  if (n) {
    if (!n.headers) return n.reason || 'the isolation headers are not being sent';
    if (n.allowlist !== 'set') return n.reason || 'the WebView would not isolate the page';
    return 'the WebView did not isolate the page, though the app asked it to';
  }
  return p.isolated ? 'this browser has no shared memory' : 'the page is not cross-origin isolated';
}

export function describePath(p, n = null, { inApp = !!n } = {}) {
  const shared = p.path === PATH_SHARED;
  const label = shared ? 'Shared memory, the low-latency path' : 'Message passing, the slower fallback';
  const detail = whyNot(p, n, inApp);
  const text = detail ? `${label}: ${detail}.` : `${label}.`;
  const bits = [`crossOriginIsolated=${p.isolated}`, `SharedArrayBuffer=${p.sab ? 'yes' : 'no'}`];
  if (n) bits.push(`allowlist=${n.allowlist}`, `isolated responses=${n.responses | 0}`, n.webView ? `WebView ${n.webView}` : '', n.androidxWebkit ? `androidx.webkit ${n.androidxWebkit}` : '');
  const line = `Runout audio path: ${p.path} (${bits.filter(Boolean).join(', ')})${detail ? ` — ${detail}` : ''}`;
  return { ...p, label, detail, text, line, native: n || null };
}

let pending = null;

export function reportAudioPath({ g = globalThis, log = (s) => { try { console.info(s); } catch { /* */ } }, ms = 1500 } = {}) {
  if (pending && g === globalThis) return pending;
  const run = (async () => {
    const plugin = isolationPlugin(g);
    const inApp = !!(g.Capacitor && (g.Capacitor.isNativePlatform ? g.Capacitor.isNativePlatform() : false));
    const r = describePath(detectPath(g), await nativeStatus(plugin, ms), { inApp });
    log(r.line);
    if (plugin && typeof plugin.report === 'function') { try { await plugin.report({ line: r.line }); } catch { /* logcat is best effort */ } }
    try { g.__runoutAudioPath = r; } catch { /* */ }
    return r;
  })();
  if (g === globalThis) pending = run;
  return run;
}

export async function audioPathText(opts) {
  try { return (await reportAudioPath(opts)).text; } catch { return 'Unknown.'; }
}
