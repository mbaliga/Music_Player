// The call door of the real You session (src/radio/offline/station-session.js): submit() matches a request in the library and puts the
// call on air; the ring policy reads the listener's setting, the phone's call state and the app's visibility, at most once an hour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineSession } from '../../src/radio/offline/station-session.js';
import { aiYouStation } from '../../src/stations.js';
import { saveStationSetting } from '../../src/radio/cloud/settings-model.js';
import { loadCallLog } from '../../src/radio/call/schedule.js';
import { fakeTime, FakeSynth, FakeUtterance, VOICES, fakeLibrary, fakePlayer, fakeParam } from '../radio-offline/helpers.mjs';

function sessionRig({ callMe = false, inCall = false, hidden = () => false, random = () => 0 } = {}) {
  const time = fakeTime();
  const lib = fakeLibrary(10);
  const player = fakePlayer(time);
  const param = fakeParam(1);
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  if (callMe) saveStationSetting(storage, 'callMe', true);
  const host = { ...player, getTracks: () => lib, busParam: () => param, audioNow: () => time.now() / 1000 };
  Object.defineProperty(host, 'position', { value: () => player.position() });
  const statusCalls = [];
  const callNative = { async status() { statusCalls.push(time.now()); return { inCall }; } };
  const synth = new FakeSynth(time, { voices: VOICES });
  const session = createOfflineSession(aiYouStation(), { aiHost: host, storage, timers: time.timers, now: time.now, speechSynthesis: synth, Utterance: FakeUtterance, capPlugin: null, utcOffsetMin: 0, seed: 4, callNative, isHidden: hidden, random });
  const events = [];
  session.onEvent((e) => events.push(e));
  return { time, lib, player, param, storage, session, events, statusCalls };
}

test('submit(): the words name a song in the library -> it is the request; the call waits for the next break; the call-in is logged', async () => {
  const r = sessionRig();
  await r.session.start();
  await r.time.advance(3000);
  const want = r.lib[6];
  const res = r.session.call.submit({ transcript: `hey you, could you play ${want.title} by ${want.artist}`, clip: null });
  assert.equal(res.ok, true);
  assert.equal(res.request.trackId, want.id);
  assert.equal(r.session.call.state, 'queued');
  assert.equal(r.session.call.pending.request.trackId, want.id);
  assert.ok(loadCallLog(r.storage).lastCallInAt > 0);
  // a request that is not there is reported as asked-for, and the call still goes on air
  const miss = r.session.call.submit({ transcript: 'please play wonderwall', clip: null });
  assert.equal(miss.ok, true); assert.equal(miss.replaced, true); assert.equal(miss.request, null); assert.equal(miss.asked, 'wonderwall');
  assert.deepEqual(r.session.call.submit({ transcript: '   ', clip: null }).ok, false, 'nothing to send');
  await r.time.advance(6 * 60 * 1000);
  assert.ok(r.events.some((e) => e.type === 'call' && e.phase === 'aired'));
  r.session.stop();
});

test('the recording ducks the music while the listener talks, and lets it back up after', async () => {
  const r = sessionRig();
  await r.session.start();
  await r.time.advance(60 * 1000);   // the opening talk is over; the next break is at the end of the song
  const before = r.param.calls.length;
  const release = r.session.call.holdForRecording();
  assert.ok(r.param.calls.length > before);
  assert.ok(r.param.calls.some((c) => c[0] === 'ramp' && c[1] < 0.5));
  release();
  assert.equal(r.param.calls.filter((c) => c[0] === 'ramp').at(-1)[1], 1);
  r.session.stop();
});

test('ring policy: off by default, so a whole evening never rings', async () => {
  const r = sessionRig();
  await r.session.start();
  await r.time.advance(40 * 60 * 1000);
  assert.equal(r.events.filter((e) => e.type === 'ring').length, 0);
  assert.equal(r.statusCalls.length, 0, 'not even the phone is asked');
  r.session.stop();
});

test('ring policy: on, it rings once after the first 10 minutes and then not again within the hour; the time is stored', async () => {
  const r = sessionRig({ callMe: true });
  await r.session.start();
  await r.time.advance(50 * 60 * 1000);
  const rings = r.events.filter((e) => e.type === 'ring');
  assert.equal(rings.length, 1, `${rings.length} rings in 50 minutes`);
  const log = loadCallLog(r.storage);
  assert.ok(log.lastRingAt - Date.parse('2026-11-04T18:05:00Z') >= 10 * 60 * 1000, 'not in the first 10 minutes');
  r.session.stop();
});

test('ring policy: never while the phone is in a call, never while the app is hidden', async () => {
  const a = sessionRig({ callMe: true, inCall: true });
  await a.session.start();
  await a.time.advance(40 * 60 * 1000);
  assert.equal(a.events.filter((e) => e.type === 'ring').length, 0);
  assert.ok(a.statusCalls.length >= 1, 'the phone was asked');
  a.session.stop();
  const b = sessionRig({ callMe: true, hidden: () => true });
  await b.session.start();
  await b.time.advance(40 * 60 * 1000);
  assert.equal(b.events.filter((e) => e.type === 'ring').length, 0);
  b.session.stop();
});
