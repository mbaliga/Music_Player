// The You / You City writer (src/radio/cloud/writer.js): whatever the provider, a good answer becomes a Script, and any failure falls
// back to the offline template writer for that break, with a rest after a key that cannot work. Plus a whole simulated show written by
// a stub OpenAI-compatible server, and the station seam (stations.js) choosing the writer from Settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudWriter } from '../../src/radio/cloud/writer.js';
import { ProviderError, openAICompatibleProvider, fetchHttp } from '../../src/radio/cloud/providers.js';
import { cloudEnvFor } from '../../src/radio/cloud/index.js';
import { saveStationSetting, saveSecret, LOCATION_STORE } from '../../src/radio/cloud/settings-model.js';
import { SCHEMA_HINT } from '../../src/radio/cloud/script.js';
import { memStorage, fetchStub, chatOk, SCRIPT_JSON, breakArgs, fakeFallback } from './helpers.mjs';

const provider = (id, complete) => { const p = { id, calls: 0, async complete(req) { p.calls++; p.last = req; return complete(req, p.calls); } }; return p; };
const mk = (p, extra = {}) => { const fb = fakeFallback(); let t = 1000; const w = createCloudWriter({ provider: p, fallback: fb, focus: 'you', hosts: { a: 'Casey', b: 'Jo' }, online: () => true, now: () => t, ...extra }); return { w, fb, tick: (ms) => { t += ms; } }; };

test('a good answer becomes a Script; the prompt carries the station, the hosts and the facts', async () => {
  const p = provider('openai', () => ({ text: SCRIPT_JSON }));
  const { w, fb } = mk(p);
  const s = await w.write(breakArgs());
  assert.equal(s.slotId, 's1');
  assert.equal(s.utterances[0].text, 'That was a good one. Up next, more of your songs.');
  assert.equal(fb.calls, 0);
  assert.match(p.last.system, /"You", a personal radio station/);
  assert.match(p.last.system, /Casey \(speaker "a"\) and Jo \(speaker "b"\)/);
  assert.match(p.last.prompt, /time\.weekday: it is Sunday/);
  assert.equal(p.last.schemaHint, SCHEMA_HINT, 'servers without schema support get the shape in words');
  assert.deepEqual(w.stats, { calls: 1, ok: 1, fallbacks: 0, lastError: null, provider: 'openai' });
  const claude = provider('anthropic', () => ({ text: SCRIPT_JSON }));
  await mk(claude).w.write(breakArgs());
  assert.equal(claude.last.schemaHint, '', 'Claude is held to the schema itself');
});

test('no provider, offline, a refusal, an unreadable or empty answer: the offline writer takes that break', async () => {
  const none = mk(null);
  await none.w.write(breakArgs());
  assert.equal(none.fb.calls, 1);
  assert.equal(none.w.name, 'cloud-writer-off');

  const net = mk(provider('openai', () => ({ text: SCRIPT_JSON })), { online: () => false });
  await net.w.write(breakArgs());
  assert.deepEqual([net.fb.calls, net.w.stats.lastError], [1, 'offline']);
  const asom = provider('asom', () => ({ text: SCRIPT_JSON }));
  const local = mk(asom, { online: () => false });
  await local.w.write(breakArgs());
  assert.deepEqual([local.fb.calls, asom.calls], [0, 1], 'ASOM is on the phone: no internet needed');

  for (const [answer, why] of [
    [() => { throw new ProviderError('refusal', 'declined'); }, 'refusal'],
    [() => ({ text: 'I cannot do JSON today' }), 'bad_response'],
    [() => ({ text: '{"utterances":[]}' }), 'bad_response'],
    [() => { throw new ProviderError('too_long', 'cut'); }, 'too_long'],
  ]) {
    const p = provider('openai', answer);
    const errors = [];
    const { w, fb } = mk(p, { onError: (k, m) => errors.push(k) });
    const s = await w.write(breakArgs());
    assert.equal(s.utterances[0].text, 'fallback line', why);
    assert.deepEqual([fb.calls, w.stats.lastError, errors[0]], [1, why, why]);
    await w.write(breakArgs());
    assert.equal(p.calls, 2, `${why}: about one break, so no pause`);
  }
});

test('a key that cannot work rests for 10 minutes; three failures in a row rest for 2', async () => {
  const bad = provider('anthropic', () => { throw new ProviderError('bad_key', 'nope'); });
  const a = mk(bad);
  await a.w.write(breakArgs());
  await a.w.write(breakArgs());
  assert.deepEqual([bad.calls, a.fb.calls, a.w.stats.lastError], [1, 2, 'paused']);
  a.tick(10 * 60 * 1000 + 1);
  await a.w.write(breakArgs());
  assert.equal(bad.calls, 2);

  const flaky = provider('openai', (req, n) => { if (n <= 3) throw new ProviderError('unreachable', 'down'); return { text: SCRIPT_JSON }; });
  const b = mk(flaky);
  for (let i = 0; i < 4; i++) await b.w.write(breakArgs());
  assert.equal(flaky.calls, 3, 'the fourth break did not ask');
  b.tick(2 * 60 * 1000 + 1);
  const s = await b.w.write(breakArgs());
  assert.equal(s.utterances[0].text, 'That was a good one. Up next, more of your songs.');
  assert.equal(b.w.stats.ok, 1);
});

test('the writer never throws, even when the provider throws something odd or the error hook throws', async () => {
  const p = provider('openai', () => { throw 'a string'; });   // eslint-disable-line no-throw-literal
  const { w, fb } = mk(p, { onError: () => { throw new Error('hook'); }, onUsage: () => { throw new Error('hook'); } });
  await w.write(breakArgs());
  assert.equal(fb.calls, 1);
});

// ── a whole show, written by a stub OpenAI-compatible server ──
test('cloudEnvFor + the offline show: a stub GGUF server writes the breaks; the show stays grounded and never waits', async () => {
  const { runSimulatedShow } = await import('../../src/radio/core/sim.js');
  const { createVirtualClock } = await import('../../src/radio/core/fake-adapters.js');
  const { verifyScript } = await import('../../src/radio/core/grounding.js');
  const { createOfflineContext } = await import('../../src/radio/offline/context.js');
  const { createOfflineDirector } = await import('../../src/radio/offline/director.js');
  const { createTemplateWriter } = await import('../../src/radio/offline/writer.js');
  const { createSystemVoice, webSpeechBackend } = await import('../../src/radio/offline/voice.js');
  const { fakeTime, FakeSynth, FakeUtterance, VOICES, fakeLibrary } = await import('../radio-offline/helpers.mjs');

  const st = memStorage();
  saveStationSetting(st, 'provider', 'openai');
  saveStationSetting(st, 'openai.baseUrl', 'https://192.168.1.20:8080');
  saveStationSetting(st, 'openai.model', 'qwen3-4b');
  let served = 0;
  const f = fetchStub((url, init) => {
    served++;
    const body = JSON.parse(init.body);
    const ids = [...body.messages[1].content.matchAll(/^([a-z]+\.[a-z0-9_.]+): /gm)].map((m) => m[1]);
    const ref = ids.find((i) => i.startsWith('trk.')) || null;
    return chatOk(JSON.stringify({ utterances: [{ speaker: 'a', text: served % 2 ? 'More of your own music, right here.' : 'Here is another one from your shelves.', emotion: 'warm', factRefs: ref ? [ref] : [] }] }));
  });
  const env = cloudEnvFor({ type: 'ai-you' }, { focus: 'you', storage: st, http: fetchHttp(f) });
  assert.equal(env.provider, 'openai');
  assert.equal(env.stationName, 'You');

  const START = Date.parse('2026-12-20T18:05:00Z');
  const lib = fakeLibrary(40).map((t) => ({ ...t, durationSec: 170 + ((Number(t.id.slice(1)) * 13) % 80) }));
  const time = fakeTime(START);
  const voice0 = createSystemVoice({ backends: [webSpeechBackend({ synth: new FakeSynth(time, { voices: VOICES }), Utterance: FakeUtterance, timers: time.timers })], timers: time.timers, now: time.now });
  const writer = env.wrapWriter(createTemplateWriter({ seed: 2 }));
  const adapters = {
    clock: createVirtualClock(START), lib,
    context: Object.assign(createOfflineContext({ getTracks: () => lib, getLocation: () => null, utcOffsetMin: 0, seed: 2 }), { calls: [] }),
    director: Object.assign(createOfflineDirector({ seed: 2, ...env.director }), { calls: [] }),
    writer: Object.assign(writer, { calls: [] }),
    voice: { calls: [], capabilities: () => voice0.capabilities(), render(a) { return voice0.render(a); } },
    decoder: { calls: [], async decode(id) { return { trackId: id }; } },
    stt: null, brain: null,
  };
  const r = await runSimulatedShow({ adapters, durationSec: 1800, seed: 2 });
  assert.deepEqual(r.deadAir, []);
  assert.deepEqual(r.errors, []);
  assert.ok(served >= 3, `the server wrote only ${served} breaks`);
  assert.ok(writer.stats.ok >= 3);
  assert.ok(r.aired.some((x) => x.script.utterances.some((u) => /your own music|from your shelves/.test(u.text))), 'the server\'s lines aired');
  for (const x of r.aired) assert.equal(verifyScript(x.script, x.snapshot, { atMs: x.airAtMs }).ok, true, x.slotId);
  for (const c of f.calls) assert.equal(c.url, 'https://192.168.1.20:8080/v1/chat/completions');
});

// ── the station seam ──
test('stations.js: You City says what it needs; with a writer set up, cloudEnvFor gets the storage; You Radio needs no writer', async () => {
  const st = await import('../../src/stations.js');
  st._resetStationTypes();
  const storage = memStorage();
  const made = [];
  const inner = { onChange() {}, async start() {}, stop() {}, skip() {} };
  const loadHost = async () => ({ createOfflineSession: (station, env) => { made.push({ station: station.type, cloud: env.cloud || null }); return inner; } });
  let cloudLoads = 0;
  const loadCloud = async () => { cloudLoads++; return { cloudEnvFor: (station, o) => ({ focus: o.focus, storage: o.storage }) }; };
  st.registerAiStationTypes({ isEnabled: () => true, loadCore: async () => ({}), loadHost, loadCloud });

  const city = st.createSessionFor(st.aiYouCityStation('Hyderabad'), { aiHost: {}, storage });
  await city.start();
  assert.equal(city.state.phase, 'error');
  assert.match(city.state.error.message, /needs a writer/);

  const you = st.createSessionFor(st.aiYouStation(), { aiHost: {}, storage });
  await you.start();
  assert.deepEqual(made.pop(), { station: 'ai-you', cloud: null }, 'no writer: the offline show, and the cloud code is not even loaded');
  assert.equal(cloudLoads, 0);

  saveStationSetting(storage, 'provider', 'anthropic');
  saveSecret(storage, 'anthropic', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
  await city.start();
  assert.match(city.state.error.message, /needs your city/);
  storage.setItem(LOCATION_STORE, JSON.stringify({ lat: 17.4, lon: 78.5, label: 'Hyderabad' }));
  await city.start();
  assert.deepEqual(made.pop(), { station: 'ai-you-city', cloud: { focus: 'city', storage } });
  assert.equal(cloudLoads, 1);
  st._resetStationTypes();
});
