// providers.js — who writes the talk for the You and You City stations. Three providers behind one small interface, so the writer
// (writer.js) never knows which one it is talking to:
//
//   provider = {
//     id: 'anthropic' | 'openai' | 'asom', label,
//     complete({ system, prompt, schema, schemaHint, maxTokens }) -> Promise<{ text, usage? }>      one break's JSON, as text
//     test() -> Promise<{ ok, message }>                                                         one tiny request, for the Test button
//     listModels?() -> Promise<[{ id, ownedBy }]>                                                OpenAI-compatible and ASOM only
//   }
//   Every failure is thrown as a ProviderError with a `kind` the writer and the Settings page can act on (no_key, bad_key, billing,
//   rate_limited, refusal, too_long, not_paired, no_engine, model_unknown, unreachable, timeout, bad_response, error). Messages never
//   carry a key: they are built here from the status and the server's own error text, and the key is scrubbed from that text too.
//
// anthropic  The listener's own Claude API key, called from the phone through the official SDK (vendored at src/vendor/anthropic-sdk.mjs).
//            The model is the listener's choice in Settings > Radio (settings-model.js ANTHROPIC_MODELS: Opus 5.5 by default, Sonnet 5.5,
//            Haiku 5.5, by their exact ids). Structured JSON output, low effort, server-side refusal fallbacks where the model has them (Opus
//            and Sonnet; Haiku 5.5 has none, so its request leaves them out). Thinking is left at the model's default (adaptive; these
//            models refuse a request that turns it off), and a short break at low effort needs little of it. Nothing is ever sent without
//            the listener's own key: with none saved, the provider throws no_key before the SDK is even loaded.
// openai     Any OpenAI-compatible server: base URL + optional key + model name, POST {base}/chat/completions. This is also how GGUF
//            models are reached: llama.cpp's server, Ollama and LM Studio all serve this API.
// asom       ASOM (A System of Models), the owner's on-device model daemon: OpenAI-compatible on http://127.0.0.1:11435, bearer token
//            from ASOM's pairing. Its catalogue's downloadable models are listed as the "bouquet"; ASOM, not Runout, downloads them, from
//            its own Models tab. Runout never fetches a model file and has no download URL.

import { ASOM_BASE, asomBase, ANTHROPIC_MODELS, ANTHROPIC_DEFAULT_MODEL, anthropicModelId } from './settings-model.js';

export { ANTHROPIC_MODELS };
/** The default Claude model (the listener can choose another in Settings > Radio). */
export const ANTHROPIC_MODEL = ANTHROPIC_DEFAULT_MODEL;
/** The models with server-side refusal fallbacks (Haiku 5.5 has none: the field would be refused). */
const HAS_FALLBACKS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);
export const TIMEOUT_MS = 15000;
export const TEST_TIMEOUT_MS = 20000;
export const ASOM_ADMIN = ASOM_BASE.replace(/\/v1$/, '/admin');

export class ProviderError extends Error {
  constructor(kind, message) { super(message || kind); this.name = 'ProviderError'; this.kind = kind; }
}

/** Remove any secret that a server echoed back into an error message. */
export function scrub(text, secrets = []) {
  let s = String(text == null ? '' : text).slice(0, 300);
  for (const k of secrets) if (k && k.length >= 6) s = s.split(k).join('[key]');
  return s.replace(/\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+\S+)/g, '[key]');
}

// ── transport ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// http({ url, method, headers, body, timeoutMs }) -> Promise<{ status, data }>, data = parsed JSON when the answer is JSON, else text.
// Throws ProviderError('timeout' | 'unreachable'). In the Android app, CapacitorHttp sends the request natively: an OpenAI-compatible
// server on the LAN or ASOM on 127.0.0.1 sends no CORS headers, so the WebView's own fetch could not read its answers.

export function fetchHttp(fetchImpl) {
  return async ({ url, method = 'GET', headers = {}, body, timeoutMs = TIMEOUT_MS }) => {
    if (typeof fetchImpl !== 'function') throw new ProviderError('unreachable', 'No network here.');
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const t = ctl ? setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs) : 0;
    try {
      const r = await fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      const text = await r.text();
      let data = text;
      try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ }
      return { status: r.status, data };
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      throw new ProviderError(timedOut ? 'timeout' : 'unreachable', timedOut ? 'The server took too long to answer.' : 'Could not reach the server.');
    } finally { if (t) clearTimeout(t); }
  };
}

export function capacitorHttp(plugin) {
  return async ({ url, method = 'GET', headers = {}, body, timeoutMs = TIMEOUT_MS }) => {
    let r;
    try {
      r = await plugin.request({ url, method, headers, data: body, connectTimeout: Math.min(timeoutMs, 10000), readTimeout: timeoutMs, responseType: 'text' });
    } catch (e) {
      const timeout = /time ?out/i.test(String(e && e.message));
      throw new ProviderError(timeout ? 'timeout' : 'unreachable', timeout ? 'The server took too long to answer.' : 'Could not reach the server.');
    }
    let data = r && r.data;
    if (typeof data === 'string') { try { data = data ? JSON.parse(data) : null; } catch { /* plain text */ } }
    return { status: Number(r && r.status) || 0, data };
  };
}

/** The transport for this platform: native HTTP inside the Android app, fetch elsewhere (a desktop browser, tests). */
export function pickHttp(win = globalThis) {
  try {
    const cap = win && win.Capacitor;
    const plugin = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
    if (plugin && typeof plugin.request === 'function' && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return capacitorHttp(plugin);
  } catch { /* fall through */ }
  return fetchHttp(win && typeof win.fetch === 'function' ? win.fetch.bind(win) : null);
}

// ── shared ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** An HTTP status (and the server's error code, if any) -> a ProviderError kind. */
export function kindForStatus(status, code = '') {
  const c = String(code || '').toUpperCase();
  if (c === 'NOT_PAIRED' || c === 'TOKEN_REVOKED') return 'not_paired';
  if (c === 'LOCAL_ENGINE_ABSENT') return 'no_engine';
  if (c === 'MODEL_UNKNOWN' || c === 'MODEL_NOT_FOUND') return 'model_unknown';
  if (c === 'NO_PROVIDER_KEY' || c === 'ALL_PROVIDERS_COOLING') return 'error';
  if (status === 401 || status === 403) return 'bad_key';
  if (status === 402) return 'billing';
  if (status === 404) return 'model_unknown';
  if (status === 429) return 'rate_limited';
  if (status === 501) return 'no_engine';
  return 'error';
}

/** Plain words for the Settings page and the station card. */
export function describeError(kind, provider = '') {
  const who = provider === 'asom' ? 'ASOM' : provider === 'anthropic' ? 'Claude' : 'The server';
  switch (kind) {
    case 'no_key': return provider === 'asom' ? 'No ASOM pairing token yet.' : 'No key saved yet.';
    case 'bad_key': return provider === 'anthropic' ? 'Claude did not accept this key.' : 'The server did not accept this key.';
    case 'billing': return 'The account behind this key has no credit left.';
    case 'rate_limited': return `${who} asked us to slow down. Try again in a minute.`;
    case 'refusal': return `${who} declined to write this one; the show uses its own words instead.`;
    case 'too_long': return 'The answer was cut off.';
    case 'not_paired': return 'Runout is not paired with ASOM yet, or the pairing was revoked.';
    case 'no_engine': return 'ASOM has no on-device engine to run this model yet.';
    case 'model_unknown': return provider === 'asom' ? 'ASOM does not have this model. Download it in ASOM first.' : 'The server does not know this model name.';
    case 'unreachable': return provider === 'asom' ? 'ASOM is not running on this phone.' : 'Could not reach the server.';
    case 'timeout': return `${who} took too long to answer.`;
    case 'bad_response': return `${who} answered with something that is not a show script.`;
    default: return `${who} answered with an error.`;
  }
}

/** Model text -> the first JSON object in it (servers without schema support sometimes wrap it in a code fence or a sentence). */
export function extractJson(text) {
  const s = String(text == null ? '' : text).trim();
  try { return JSON.parse(s); } catch { /* look inside */ }
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { /* keep looking */ } }
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* none */ } }
  return null;
}

// ── anthropic ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Pure: the Messages API request for one break. model: one of ANTHROPIC_MODELS' ids (anything else reads as the default). */
export function anthropicParams({ system, prompt, schema, maxTokens = 4096, model = ANTHROPIC_MODEL }) {
  const id = anthropicModelId(model);
  return {
    model: id,
    max_tokens: maxTokens,
    ...(HAS_FALLBACKS.has(id) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    output_config: { effort: 'low', ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
    messages: [{ role: 'user', content: prompt }],
  };
}

function anthropicErrorKind(e) {
  const status = e && e.status;
  if (status === 401 || status === 403) return 'bad_key';
  if (status === 402 || (e && /credit|billing/i.test(String(e.message)))) return 'billing';
  if (status === 429) return 'rate_limited';
  if (e && /timed? ?out/i.test(String(e.name) + ' ' + String(e.message))) return 'timeout';
  if (!status) return 'unreachable';
  return 'error';
}

/** deps = { getKey() -> string, loadSdk() -> Promise<{ Anthropic }>, timeoutMs, model } */
export function anthropicProvider({ getKey, loadSdk, timeoutMs = TIMEOUT_MS, model = ANTHROPIC_MODEL } = {}) {
  const modelId = anthropicModelId(model);
  let client = null, clientKey = null;
  const key = () => String((getKey && getKey()) || '').trim();
  const getClient = async (k, timeout) => {
    if (client && clientKey === k && !timeout) return client;
    const { Anthropic } = await loadSdk();
    // dangerouslyAllowBrowser: the key is the listener's own, typed on this phone, and sent only to Anthropic from it.
    const c = new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: timeout || timeoutMs });
    if (!timeout) { client = c; clientKey = k; }
    return c;
  };
  const call = async (params, timeout) => {
    const k = key();
    if (!k) throw new ProviderError('no_key', describeError('no_key', 'anthropic'));
    let msg;
    try { msg = await (await getClient(k, timeout)).beta.messages.create(params); }
    catch (e) {
      if (e instanceof ProviderError) throw e;
      const kind = anthropicErrorKind(e);
      throw new ProviderError(kind, kind === 'error' ? `Claude answered ${e.status}: ${scrub(e.message, [k])}` : describeError(kind, 'anthropic'));
    }
    return msg;
  };
  return {
    id: 'anthropic', label: 'Claude', model: modelId,
    async complete({ system, prompt, schema, maxTokens }) {
      const msg = await call(anthropicParams({ system, prompt, schema, maxTokens, model: modelId }));
      if (msg.stop_reason === 'refusal') throw new ProviderError('refusal', describeError('refusal', 'anthropic'));
      if (msg.stop_reason === 'max_tokens') throw new ProviderError('too_long', describeError('too_long'));
      const block = (msg.content || []).find((b) => b.type === 'text');
      if (!block || !block.text) throw new ProviderError('bad_response', describeError('bad_response', 'anthropic'));
      return { text: block.text, usage: msg.usage };
    },
    async test() {
      try {
        // The smallest useful request: a one-word answer. Any answer at all (even a cut-off one) proves the key, the credit and the model.
        await call(anthropicParams({ system: 'Answer with the single word: ok', prompt: 'Ready?', maxTokens: 256, model: modelId }), TEST_TIMEOUT_MS);
        const label = (ANTHROPIC_MODELS.find((m) => m.id === modelId) || ANTHROPIC_MODELS[0]).label;
        return { ok: true, message: `Claude ${label} answered. Your key works.` };
      } catch (e) { return { ok: false, message: e.message, kind: e.kind }; }
    },
  };
}

// ── openai-compatible (and ASOM) ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Pure: the chat/completions body. With a schema, structured output is asked for; the hint goes in the system prompt either way. */
export function chatBody({ model, system, prompt, schema, schemaHint, maxTokens = 1200, useSchema = true }) {
  const body = {
    model,
    messages: [{ role: 'system', content: schemaHint ? `${system}\n${schemaHint}` : system }, { role: 'user', content: prompt }],
    max_tokens: maxTokens,
    temperature: 0.8,
    stream: false,
  };
  if (schema && useSchema) body.response_format = { type: 'json_schema', json_schema: { name: 'show_script', strict: true, schema } };
  return body;
}

/** Pure: request headers. No Authorization header at all when there is no key (a local llama.cpp or Ollama server needs none). */
export function chatHeaders(key) {
  return { 'Content-Type': 'application/json', Accept: 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) };
}

const errCode = (data) => (data && typeof data === 'object' && data.error && typeof data.error === 'object' ? data.error.code || data.error.type || '' : '');
const errText = (data) => (data && typeof data === 'object' && data.error ? (typeof data.error === 'string' ? data.error : data.error.message) : typeof data === 'string' ? data : '');

/** deps = { id?, label?, baseUrl, getKey() -> string, model, http, timeoutMs, requireKey? } */
export function openAICompatibleProvider({ id = 'openai', label = 'OpenAI-compatible server', baseUrl, getKey = () => '', model, http, timeoutMs = TIMEOUT_MS, requireKey = false } = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  let schemaRefused = false;   // the server rejected response_format once: ask without it from then on (the prompt still says JSON)
  const key = () => String((getKey && getKey()) || '').trim();

  async function send(path, { method = 'GET', body, timeout } = {}) {
    const k = key();
    if (requireKey && !k) throw new ProviderError('no_key', describeError('no_key', id));
    if (!base) throw new ProviderError('error', 'No server address yet.');
    let r;
    try {
      r = await http({ url: `${base}${path}`, method, headers: method === 'GET' ? { Accept: 'application/json', ...(k ? { Authorization: `Bearer ${k}` } : {}) } : chatHeaders(k), body, timeoutMs: timeout || timeoutMs });
    } catch (e) {
      const kind = e instanceof ProviderError ? e.kind : 'unreachable';
      throw new ProviderError(kind, describeError(kind, id));
    }
    if (r.status >= 200 && r.status < 300) return r.data;
    const kind = kindForStatus(r.status, errCode(r.data));
    const detail = scrub(errText(r.data), [k]);
    const e = new ProviderError(kind, kind === 'error' ? `${id === 'asom' ? 'ASOM' : 'The server'} answered ${r.status}${detail ? `: ${detail}` : ''}` : describeError(kind, id));
    e.status = r.status;
    throw e;
  }

  async function complete({ system, prompt, schema, schemaHint, maxTokens, timeout }) {
    if (!model) throw new ProviderError('model_unknown', 'No model chosen yet.');
    let data;
    try {
      data = await send('/chat/completions', { method: 'POST', body: chatBody({ model, system, prompt, schema, schemaHint, maxTokens, useSchema: !schemaRefused }), timeout });
    } catch (e) {
      if (schema && !schemaRefused && (e.status === 400 || e.status === 422)) {   // no structured output here: once more without it
        schemaRefused = true;
        data = await send('/chat/completions', { method: 'POST', body: chatBody({ model, system, prompt, schema, schemaHint, maxTokens, useSchema: false }), timeout });
      } else throw e;
    }
    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    if (!choice || !choice.message) throw new ProviderError('bad_response', describeError('bad_response', id));
    if (choice.message.refusal || choice.finish_reason === 'content_filter') throw new ProviderError('refusal', describeError('refusal', id));
    if (choice.finish_reason === 'length') throw new ProviderError('too_long', describeError('too_long'));
    const c = choice.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('') : '';
    if (!text.trim()) throw new ProviderError('bad_response', describeError('bad_response', id));
    return { text, usage: data.usage };
  }

  return {
    id, label, baseUrl: base,
    complete,
    async listModels() {
      const data = await send('/models');
      const list = data && Array.isArray(data.data) ? data.data : data && Array.isArray(data.models) ? data.models : [];
      return list.filter((m) => m && typeof m.id === 'string').map((m) => ({ id: m.id.slice(0, 120), ownedBy: typeof m.owned_by === 'string' ? m.owned_by : '' }));
    },
    async test() {
      try {
        await complete({ system: 'Answer with the single word: ok', prompt: 'Ready?', maxTokens: 16, timeout: TEST_TIMEOUT_MS });
        return { ok: true, message: `${model} answered. It works.` };
      } catch (e) {
        if (e.kind === 'too_long') return { ok: true, message: `${model} answered. It works.` };   // 16 tokens ran out: still an answer
        return { ok: false, message: e.message, kind: e.kind };
      }
    },
  };
}

// ── ASOM ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** ASOM's catalogue (GET /admin/catalogue) -> the bouquet: the chat models it can download and run on a phone, in ASOM's own order.
 *  installedIds: the ids /v1/models lists as on this device (owned_by 'asom-local'). */
export function bouquetFrom(adminCatalogue, installedIds = []) {
  const cat = adminCatalogue && adminCatalogue.catalogue ? adminCatalogue.catalogue : adminCatalogue;
  const models = cat && Array.isArray(cat.models) ? cat.models : [];
  const have = new Set(installedIds);
  return models
    .filter((m) => m && typeof m.id === 'string' && (m.kind || 'chat') === 'chat' && !m.ciOnly && Array.isArray(m.files) && m.files.length)
    .filter((m) => !Array.isArray(m.deviceClasses) || m.deviceClasses.includes('phone'))
    .map((m) => {
      const f = m.files[0] || {};
      const one = m.oneClick && typeof m.oneClick === 'object' ? m.oneClick : null;
      return {
        id: m.id.slice(0, 120),
        family: typeof m.family === 'string' ? m.family : '',
        licence: typeof m.licence === 'string' ? m.licence : '',
        sizeBytes: Number.isFinite(f.bytes) ? f.bytes : null,
        minRamBytes: Number.isFinite(m.minRamBytes) ? m.minRamBytes : null,
        starter: !!(one && Array.isArray(one.starterFor) && one.starterFor.some((s) => s === 'phone' || String(s).startsWith('phone:'))),
        order: one && Number.isFinite(one.order) ? one.order : 1000,
        installed: have.has(m.id),
      };
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** ASOM as a provider: OpenAI-compatible on 127.0.0.1 at the port ASOM reported (11435 by default) with its pairing token, plus its catalogue for the bouquet. */
export function asomProvider({ getToken = () => '', model, http, timeoutMs = 30000, port } = {}) {
  // A local model on a phone is slower than a cloud API: give it twice the time before the show falls back to its own words.
  const base = asomBase(port);
  const admin = base.replace(/\/v1$/, '/admin');
  const p = openAICompatibleProvider({ id: 'asom', label: 'ASOM (on this phone)', baseUrl: base, getKey: getToken, model, http, timeoutMs, requireKey: true });
  return {
    ...p,
    /** -> { running, models: [{ id, ownedBy, local }], bouquet, error? } — never throws; "not running" is an answer, not an error. */
    async status() {
      let models;
      try { models = await p.listModels(); }
      catch (e) { return { running: e.kind !== 'unreachable' && e.kind !== 'timeout', models: [], bouquet: [], error: e.message, kind: e.kind }; }
      const local = models.filter((m) => m.ownedBy === 'asom-local').map((m) => m.id);
      let bouquet = [];
      try {
        const t = String((getToken && getToken()) || '').trim();
        const r = await http({ url: `${admin}/catalogue`, method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${t}` }, timeoutMs: 10000 });
        if (r.status >= 200 && r.status < 300) bouquet = bouquetFrom(r.data, local);
      } catch { /* the models still list */ }
      return { running: true, models: models.map((m) => ({ ...m, local: m.ownedBy === 'asom-local' })), bouquet };
    },
  };
}

// ── selection ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** settings (settings-model.js loadStationSettings) + secrets + platform -> the provider, or null for 'off' / not set up. */
export function providerFromSettings(settings, { readSecret = () => '', http = pickHttp(), loadSdk, timeoutMs } = {}) {
  if (!settings) return null;
  switch (settings.provider) {
    case 'anthropic': return settings.anthropic.hasKey ? anthropicProvider({ getKey: () => readSecret('anthropic'), loadSdk, timeoutMs, model: settings.anthropic.model }) : null;
    case 'openai': return settings.openai.baseUrl && settings.openai.model
      ? openAICompatibleProvider({ baseUrl: settings.openai.baseUrl, getKey: () => readSecret('openai'), model: settings.openai.model, http, timeoutMs }) : null;
    case 'asom': return settings.asom.model ? asomProvider({ getToken: () => readSecret('asom'), model: settings.asom.model, http, port: settings.asom.port }) : null;
    default: return null;
  }
}
