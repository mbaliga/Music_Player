// Shared stand-ins for the You / You City provider tests: a Map-backed storage and a recording fetch. No real network anywhere.
export function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, _m: m };
}

/** fetchStub(handler) -> fetch; handler(url, init, n) -> { status, body } | throws. Every call is recorded on .calls. */
export function fetchStub(handler) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const r = await handler(url, init, calls.length);
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null);
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, text: async () => text };
  };
  f.calls = calls;
  return f;
}

export const chatOk = (content, extra = {}) => ({ status: 200, body: { id: 'x', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop', ...extra }], usage: { prompt_tokens: 10, completion_tokens: 5 } } });

export const SCRIPT_JSON = JSON.stringify({ utterances: [{ speaker: 'a', text: 'That was a good one. Up next, more of your songs.', emotion: 'warm', factRefs: [] }] });

export const breakArgs = () => ({
  slot: { slotId: 's1', kind: 'talk_break', talk: { budgetSec: 12, purpose: 'chat' } },
  facts: [{ id: 'time.weekday', say: 'it is Sunday' }],
  persona: { stationName: 'You' },
  brief: {},
});

export const fakeFallback = () => {
  const f = { calls: 0, write: async (args) => { f.calls++; return { schemaVersion: 1, slotId: args.slot.slotId, utterances: [{ id: 'fb', text: 'fallback line', speaker: 'a' }] }; }, usedIds: () => [] };
  return f;
};
