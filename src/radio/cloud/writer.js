// writer.js — the Writer for the You and You City stations, whoever answers (providers.js): Claude with the listener's key, an
// OpenAI-compatible server (a GGUF model under llama.cpp, Ollama or LM Studio, or a hosted API), or ASOM on this phone.
//     write({ slot, facts, persona, seed, brief }) -> Script        (the same seam as the template writer, src/radio/offline)
// Any failure falls back to the template writer for that break: no provider, offline, a timeout, an error, a refusal, a cut-off or
// unreadable answer. Nothing waits on the network for long, and the offline show keeps playing with no key at all.

import { systemPrompt, breakPrompt, toScript, SCRIPT_SCHEMA, SCHEMA_HINT } from './script.js';
import { extractJson, ProviderError } from './providers.js';

const PAUSE_BAD_KEY_MS = 10 * 60 * 1000;   // a key that cannot work is not asked again for a while
const PAUSE_FAILING_MS = 2 * 60 * 1000;    // three failures in a row: rest, then try again

/**
 * deps = { provider (providers.js) | null, fallback: Writer, focus: 'you'|'city', hosts: {a, b}, online() -> bool,
 *          now?() -> ms, onUsage?(usage), onError?(kind, message) }
 */
export function createCloudWriter(deps) {
  const now = deps.now || (() => Date.now());
  let failures = 0, pausedUntil = 0;
  const stats = { calls: 0, ok: 0, fallbacks: 0, lastError: null, provider: deps.provider ? deps.provider.id : null };
  const fallback = (args, why) => { stats.fallbacks++; stats.lastError = why || stats.lastError; return deps.fallback.write(args); };

  return {
    name: deps.provider ? `cloud-writer-${deps.provider.id}` : 'cloud-writer-off',
    stats,
    usedIds: () => (deps.fallback && deps.fallback.usedIds ? deps.fallback.usedIds() : []),
    async write(args) {
      const p = deps.provider;
      if (!p) return fallback(args, 'no_provider');
      if (deps.online && !deps.online() && p.id !== 'asom') return fallback(args, 'offline');   // ASOM is on this phone: offline is fine
      if (now() < pausedUntil) return fallback(args, 'paused');
      stats.calls++;
      const persona = args.persona || {};
      try {
        const system = systemPrompt({ stationName: persona.stationName || 'You Radio', hostA: deps.hosts.a, hostB: deps.hosts.b, focus: deps.focus });
        const { text, usage } = await p.complete({ system, prompt: breakPrompt(args), schema: SCRIPT_SCHEMA, schemaHint: p.id === 'anthropic' ? '' : SCHEMA_HINT });
        try { if (usage && deps.onUsage) deps.onUsage(usage); } catch { /* */ }
        const json = extractJson(text);
        if (!json) throw new ProviderError('bad_response', 'unreadable answer');
        const script = toScript(json, args);
        if (!script) throw new ProviderError('bad_response', 'empty script');
        failures = 0; stats.ok++;
        return script;
      } catch (e) {
        const kind = (e && e.kind) || 'error';
        // A refusal or an odd answer is about this break, not the provider: no pause for those.
        if (!['refusal', 'bad_response', 'too_long'].includes(kind)) {
          failures++;
          if (kind === 'bad_key' || kind === 'billing' || kind === 'not_paired' || kind === 'no_key') pausedUntil = now() + PAUSE_BAD_KEY_MS;
          else if (failures >= 3) pausedUntil = now() + PAUSE_FAILING_MS;
        }
        try { if (deps.onError) deps.onError(kind, String((e && e.message) || kind).slice(0, 200)); } catch { /* */ }
        return fallback(args, kind);
      }
    },
  };
}
