// claude-writer.js — the Writer for the You and You City stations: Claude writes each talk break from the facts the show hands it, with
// the listener's own API key, called straight from the phone (no server of ours in between). Same seam as the template writer:
//     write({ slot, facts, persona, seed, brief }) -> Script (runout/script/1)
// The show still runs every script through validateScript and the grounding verifier (show-runner.js): a line that claims weather or a
// place without citing the fact is regenerated once, then replaced by a canned link. Any failure here (no key, offline, a timeout, an
// error, a refusal, bad JSON) falls back to the template writer for that break, so the show never waits on the network.
//
// Model: Claude Opus 5.5 (`claude-opus-5-5`), structured JSON output, low effort (a 10 to 30 second link is short work and the break
// has to be ready before the song ends), server-side refusal fallbacks on. The SDK is the official @anthropic-ai/sdk, bundled into
// src/vendor/anthropic-sdk.mjs; `dangerouslyAllowBrowser` is right here because the key is the listener's own, typed on this phone.

export const MODEL = 'claude-opus-5-5';
export const TIMEOUT_MS = 15000;
const EMOTIONS = ['warm', 'wry', 'hype', 'hushed', 'wistful', 'deadpan', 'playful', 'serious'];
const WORDS_PER_SEC = 2.6;

export const SCRIPT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    utterances: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          speaker: { type: 'string', enum: ['a', 'b'] },
          text: { type: 'string' },
          emotion: { type: 'string', enum: EMOTIONS },
          factRefs: { type: 'array', items: { type: 'string' } },
        },
        required: ['speaker', 'text', 'emotion', 'factRefs'],
        additionalProperties: false,
      },
    },
  },
  required: ['utterances'],
  additionalProperties: false,
});

const FOCUS = {
  you: 'This station is about the listener: their own music library, their listening, their day and the weather where they are.',
  city: 'This station is about the listener\'s city: its weather today, its sunrise and sunset, the day of the week there, and the listener\'s own songs.',
};

/** Pure: the system prompt (stable across breaks, so it caches) */
export function systemPrompt({ stationName, hostA, hostB, focus }) {
  return [
    `You write the spoken talk for "${stationName}", a personal radio station that plays one listener's own songs. Two hosts speak: ${hostA} (speaker "a") and ${hostB} (speaker "b").`,
    FOCUS[focus] || FOCUS.you,
    'Each request gives one break: its kind, a purpose, a time budget in seconds, and a list of FACTS with ids. Write what the hosts say in that break.',
    'Rules:',
    '- Use only the facts given. Do not invent weather, places, events, news, numbers, dates, or anything about the artists beyond the fact text.',
    '- Every utterance that uses a fact lists that fact\'s id in factRefs. Talk about weather, rain, temperature, sunrise or sunset only when you cite a fact of that kind.',
    '- Never mention traffic, commutes, delays, roads or accidents, and never say the exact clock time. To say the time, write {{time.spoken}} exactly; for the part of the day write {{time.daypart}}.',
    '- Speak to the listener as "you". Never use their name, and never claim to know where they are beyond the city in the facts.',
    '- Plain spoken sentences only: no emoji, no stage directions, no lists, no curly braces except the two time tokens above.',
    `- Fit the budget: about ${WORDS_PER_SEC} words a second, aim for three quarters of it. Short breaks are one utterance; longer ones may pass between the hosts.`,
    '- When a next song is given, end by introducing it by its title and artist from the facts.',
    '- Warm and a little witty. No filler like "stay tuned". Don\'t repeat the station name in every break.',
  ].join('\n');
}

/** Pure: the user message for one break */
export function breakPrompt({ slot, facts, brief }) {
  const talk = (slot && slot.talk) || {};
  const lines = [
    `Break kind: ${slot.kind}. Purpose: ${talk.purpose || 'chat'}. Budget: ${Math.round(talk.budgetSec || 12)} seconds.`,
    brief && brief.daypart ? `Part of the day: ${String(brief.daypart).replace('_', ' ')}.` : '',
    brief && Number.isFinite(brief.nextEnergy) ? `The next song's energy is ${brief.nextEnergy < 0.4 ? 'low' : brief.nextEnergy > 0.65 ? 'high' : 'medium'}.` : '',
    'FACTS (id: text):',
    ...(facts || []).map((f) => `${f.id}: ${String(f.say).replace(/[\n\r]/g, ' ')}`),
  ];
  if (!facts || !facts.length) lines.push('(none: keep it to friendly chat about the music, with no factual claims)');
  return lines.filter(Boolean).join('\n');
}

const TIME_TOKEN = /\{\{(time\.spoken|time\.daypart|date\.spoken)\}\}/g;
/** Pure: the model's JSON -> a Script. Strips stray braces (markup) and unknown fact ids; caps lengths. */
export function toScript(json, { slot, facts }) {
  const ids = new Set((facts || []).map((f) => f.id));
  const raw = json && Array.isArray(json.utterances) ? json.utterances.slice(0, 8) : [];
  const utterances = [];
  for (const u of raw) {
    if (!u || typeof u.text !== 'string') continue;
    const tokens = [];
    let text = u.text.replace(TIME_TOKEN, (m, name) => { tokens.push(name); return `\u0001${tokens.length - 1}\u0001`; });
    text = text.replace(/[{}\\|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 380);
    text = text.replace(/\u0001(\d+)\u0001/g, (m, i) => `{{${tokens[Number(i)]}}}`);
    if (!text) continue;
    const templates = [...new Set(tokens)];
    utterances.push({
      id: `${slot.slotId}.${utterances.length + 1}`,
      text,
      speaker: u.speaker === 'b' ? 'b' : 'a',
      style: { emotion: EMOTIONS.includes(u.emotion) ? u.emotion : 'warm', energy: 0.55, pace: 1 },
      factRefs: (Array.isArray(u.factRefs) ? u.factRefs : []).filter((x) => ids.has(x)).slice(0, 20),
      droppable: utterances.length > 0,
      pauseAfterMs: 250,
      ...(templates.length ? { templates } : {}),
    });
  }
  if (!utterances.length) return null;
  const claimed = (facts || []).filter((f) => f.id.startsWith('trk.') && f.value && f.value.trackId).map((f) => String(f.value.trackId));
  return { schemaVersion: 1, slotId: slot.slotId, utterances, ...(claimed.length ? { claimedTrackIds: claimed.slice(0, 12) } : {}) };
}

/**
 * deps = { getKey() -> string, loadSdk() -> Promise<{ Anthropic }>, fallback: Writer, focus: 'you'|'city', hosts: {a, b},
 *          online() -> bool, timeoutMs, onUsage?(usage), onError?(kind, message) }
 */
export function createClaudeWriter(deps) {
  let client = null, clientKey = null, failures = 0, pausedUntil = 0;
  const stats = { calls: 0, ok: 0, fallbacks: 0, lastError: null };
  const getClient = async (key) => {
    if (client && clientKey === key) return client;
    const { Anthropic } = await deps.loadSdk();
    client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: deps.timeoutMs || TIMEOUT_MS });
    clientKey = key;
    return client;
  };
  const fallback = (args, why) => { stats.fallbacks++; stats.lastError = why || stats.lastError; return deps.fallback.write(args); };

  return {
    name: 'claude-writer',
    stats,
    usedIds: () => (deps.fallback && deps.fallback.usedIds ? deps.fallback.usedIds() : []),
    async write(args) {
      const key = String((deps.getKey && deps.getKey()) || '').trim();
      if (!key) return fallback(args, 'no_key');
      if (deps.online && !deps.online()) return fallback(args, 'offline');
      if (Date.now() < pausedUntil) return fallback(args, 'paused');
      stats.calls++;
      const persona = args.persona || {};
      try {
        const c = await getClient(key);
        const msg = await c.beta.messages.create({
          model: MODEL,
          max_tokens: 2000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: [{ type: 'text', text: systemPrompt({ stationName: persona.stationName || 'You Radio', hostA: deps.hosts.a, hostB: deps.hosts.b, focus: deps.focus }), cache_control: { type: 'ephemeral' } }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: SCRIPT_SCHEMA } },
          messages: [{ role: 'user', content: breakPrompt(args) }],
        });
        try { deps.onUsage && deps.onUsage(msg.usage); } catch { /* */ }
        if (msg.stop_reason === 'refusal') return fallback(args, 'refusal');
        if (msg.stop_reason === 'max_tokens') return fallback(args, 'too_long');
        const textBlock = (msg.content || []).find((b) => b.type === 'text');
        if (!textBlock) return fallback(args, 'empty');
        let json;
        try { json = JSON.parse(textBlock.text); } catch { return fallback(args, 'invalid_json'); }
        const script = toScript(json, args);
        if (!script) return fallback(args, 'empty');
        failures = 0; stats.ok++;
        return script;
      } catch (e) {
        const status = e && e.status;
        const kind = status === 401 || status === 403 ? 'bad_key' : status === 429 ? 'rate_limited' : status === 402 || (e && /credit|billing/i.test(String(e.message))) ? 'billing' : 'error';
        failures++;
        if (kind === 'bad_key' || kind === 'billing') pausedUntil = Date.now() + 10 * 60 * 1000;   // don't hammer a key that can't work
        else if (failures >= 3) pausedUntil = Date.now() + 2 * 60 * 1000;
        try { deps.onError && deps.onError(kind, String((e && e.message) || e).slice(0, 200)); } catch { /* */ }
        return fallback(args, kind);
      }
    },
  };
}
