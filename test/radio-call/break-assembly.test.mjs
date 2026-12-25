// A call on air, end to end on virtual time: the real show runner / offline writer / voice / ducking (test/radio-offline/rig.mjs), a fake
// clip and a fake player. Proves the break order (intro -> the caller's clip -> the host's answer -> the requested song), that the clip is
// deleted after it aired, that a waiting call is deleted when the show stops, and the ring (the station calls the listener).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rig } from '../radio-offline/rig.mjs';
import { createShowRunner, callTriggerAt, callAirSec } from '../../src/radio/offline/show-runner.js';
import { createOfflineContext } from '../../src/radio/offline/context.js';
import { createOfflineDirector } from '../../src/radio/offline/director.js';
import { createTemplateWriter } from '../../src/radio/offline/writer.js';
import { createSystemVoice, webSpeechBackend } from '../../src/radio/offline/voice.js';
import { createDuckController } from '../../src/radio/offline/ducking.js';
import { fakeTime, FakeSynth, FakeUtterance, VOICES, fakeLibrary, fakePlayer, fakeParam } from '../radio-offline/helpers.mjs';
import { INTRO_LINES } from '../../src/radio/call/reply.js';

function fakeClip(time, log, sec = 6) {
  const c = {
    durationSec: sec, disposed: false, plays: 0,
    play() { c.plays++; log.push(['clip-start', time.now()]); return new Promise((r) => time.setTimeout(() => { log.push(['clip-end', time.now()]); r(true); }, sec * 1000)); },
    stop() {},
    dispose() { c.disposed = true; log.push(['clip-disposed', time.now()]); },
  };
  return c;
}

/** run until the first song is playing and return the rig */
async function onAir(opts = {}) {
  const r = await rig({ seed: 5, ...opts });
  r.runner.start();
  await r.time.advance(3000);
  assert.equal(r.runner.phase, 'playing');
  return r;
}

test('callTriggerAt: a call airs over the end of the song like a break; an answered ring airs at once; no room waits for the next song', () => {
  assert.equal(callTriggerAt({ durSec: 200, posSec: 10, airSec: 30 }), 168);
  assert.equal(callTriggerAt({ durSec: 200, posSec: 10, airSec: 30, now: true }), 10);
  assert.equal(callTriggerAt({ durSec: 200, posSec: 180, airSec: 30 }), null, 'only 20 s left for a 30 s call');
  assert.equal(callTriggerAt({ durSec: 200, posSec: 169, airSec: 30 }), 169.5, 'just past the planned point, still room: at once');
  assert.equal(callAirSec({ clip: { durationSec: 45 } }), 18 + 20, 'the clip counts at most 20 s');
  assert.equal(callAirSec({ clip: null }), 18);
});

test('a call in the next break: intro, then the caller\'s clip, then the host\'s answer, then the requested song; the clip is deleted after', async () => {
  const r = await onAir();
  const log = [];
  const clip = fakeClip(r.time, log, 6);
  const req = r.lib[7];
  const firstSong = r.runner.current.track.title;
  const res = r.runner.takeCall({ id: 'c1', transcript: `hi, can you play ${req.title} please`, clip, request: { trackId: req.id }, direction: 'in' });
  assert.deepEqual(res, { ok: true, replaced: false });
  assert.equal(r.runner.callState, 'queued');
  await r.time.advance(5 * 60 * 1000);
  // the events of the call, in order
  const callEv = r.events.filter((e) => (e.type === 'caption' && String(e.slotId).startsWith('call-')) || e.type === 'call');
  const phases = callEv.filter((e) => e.type === 'call').map((e) => e.phase);
  assert.deepEqual(phases, ['queued', 'airing', 'aired']);
  const aired = r.events.find((e) => e.type === 'call' && e.phase === 'aired');
  assert.deepEqual(aired.steps, ['intro', 'clip', 'reply']);
  const caps = callEv.filter((e) => e.type === 'caption');
  assert.ok(INTRO_LINES.in.includes(caps[0].text), `the first line is the "we have a caller" bit: ${caps[0].text}`);
  assert.equal(caps[1].speaker, 'caller', 'then the caller');
  assert.ok(caps.slice(2).some((c) => c.text.includes(req.title)), `the host names the request: ${caps.slice(2).map((c) => c.text).join(' | ')}`);
  // the clip played exactly once, after the intro line began and before the answer
  assert.equal(clip.plays, 1);
  assert.ok(clip.disposed, 'the clip was deleted once the show used it');
  const iIntro = r.events.indexOf(caps[0]), iCaller = r.events.indexOf(caps[1]), iReply = r.events.indexOf(caps[2]);
  assert.ok(iIntro < iCaller && iCaller < iReply);
  // the requested song is the next song after the one the call aired over
  const played = r.player.played.map((p) => p.trackId);
  const at = r.player.played.findIndex((p) => p.trackId === req.id);
  assert.ok(at >= 1, `the request played (${played.join(',')})`);
  const nowEv = r.events.filter((e) => e.type === 'now').map((e) => e.track.title);
  assert.equal(nowEv[0], firstSong);
  assert.equal(nowEv[1], req.title, 'the request is the very next song');
  // the answer ended before the requested song started (end-of-song placement)
  const reqStart = r.player.played[at].startSec * 1000;
  const clipEnd = log.find((x) => x[0] === 'clip-end')[1];
  assert.ok(clipEnd <= reqStart, 'the clip ended before the request began');
  assert.equal(r.runner.callState, 'idle');
  // ducked under the call and restored after
  assert.ok(r.param.calls.some((c) => c[0] === 'ramp' && c[1] < 0.5), 'the music was ducked');
  r.runner.stop();
});

test('a typed call (no clip) that comes too late for this song waits for the next one, and its request follows the call, not before', async () => {
  const r = await onAir({ seed: 9 });
  await r.time.advance(150 * 1000);   // 8 s before the end of a 160 s song: no room for a call
  const req = r.lib.find((t) => !r.player.played.some((p) => p.trackId === t.id) && (!r.player.next || r.player.next.id !== t.id));
  r.runner.takeCall({ id: 'c2', transcript: `play ${req.title}`, clip: null, request: { trackId: req.id }, direction: 'in' });
  await r.time.advance(8 * 60 * 1000);
  const aired = r.events.find((e) => e.type === 'call' && e.phase === 'aired');
  assert.deepEqual(aired.steps, ['intro', 'reply']);
  const i = r.events.indexOf(aired);
  const before = r.events.slice(0, i).filter((e) => e.type === 'now').map((e) => e.track.title);
  const after = r.events.slice(i).filter((e) => e.type === 'now').map((e) => e.track.title);
  assert.ok(!before.includes(req.title), `the request did not play before the call (${before.join(', ')})`);
  assert.equal(after[0], req.title, 'the song right after the call is the request');
  assert.ok(before.length >= 2, 'the call waited for the next song');
  r.runner.stop();
});

test('a request when the next song is already preloaded: the preloaded song steps aside', async () => {
  const r = await onAir({ seed: 9 });
  await r.time.advance(130 * 1000);   // inside the last 40 s: the next song is decoded and prepared
  assert.ok(r.player.next, 'the next song is preloaded');
  const pre = r.player.next.id;
  const req = r.lib.find((t) => t.id !== pre && !r.player.played.some((p) => p.trackId === t.id));
  r.runner.takeCall({ id: 'o2', transcript: `put on ${req.title}`, clip: null, request: { trackId: req.id }, direction: 'out', question: 'What would you like to hear next?' }, { airNow: true });
  await r.time.advance(4 * 60 * 1000);
  assert.ok(r.player.ev.some((e) => e[0] === 'dropNext' && e[1] === pre), 'the preloaded song was dropped');
  assert.equal(r.player.played[1].trackId, req.id, 'the request is the next song');
  r.runner.stop();
});

test('stopping the show deletes a waiting call\'s clip; a second call replaces the first and deletes its clip; cancel deletes it', async () => {
  const r = await onAir();
  const log = [];
  const a = fakeClip(r.time, log), b = fakeClip(r.time, log), c = fakeClip(r.time, log);
  r.runner.takeCall({ id: 'a', transcript: 'hello', clip: a, direction: 'in' });
  assert.equal(r.runner.takeCall({ id: 'b', transcript: 'hello again', clip: b, direction: 'in' }).replaced, true);
  assert.ok(a.disposed && !b.disposed);
  assert.equal(r.runner.cancelCall('b'), true);
  assert.ok(b.disposed);
  assert.equal(r.runner.callState, 'idle');
  r.runner.takeCall({ id: 'c', transcript: 'hello', clip: c, direction: 'in' });
  r.runner.stop();
  assert.ok(c.disposed, 'the show stopped: nothing kept');
  assert.equal(c.plays, 0);
  // a stopped show takes no calls (and the clip is deleted at once)
  const d = fakeClip(r.time, log);
  assert.equal(r.runner.takeCall({ id: 'd', transcript: 'x', clip: d }).ok, false);
  assert.ok(d.disposed);
});

test('an answered ring airs at once, over the playing song, without waiting for the end', async () => {
  const r = await onAir();
  const log = [];
  const clip = fakeClip(r.time, log, 4);
  const pos0 = r.player.position().t;
  r.runner.takeCall({ id: 'o1', transcript: 'just cooking dinner', clip, direction: 'out', question: 'What are you up to right now?' }, { airNow: true });
  await r.time.advance(30 * 1000);
  const aired = r.events.find((e) => e.type === 'call' && e.phase === 'aired');
  assert.ok(aired, 'aired within 30 s');
  const start = log.find((x) => x[0] === 'clip-start');
  assert.ok(start && (start[1] - r.time.now()) > -30000);
  assert.ok(r.player.position().t > pos0 && r.player.played.length === 1, 'the same song is still playing');
  const caps = r.events.filter((e) => e.type === 'caption' && String(e.slotId).startsWith('call-'));
  assert.ok(INTRO_LINES.out.includes(caps[0].text), caps[0].text);
  r.runner.stop();
});

// ── the ring ─────────────────────────────────────────────────────────────────

async function ringRig({ ring, hidden = false } = {}) {
  const time = fakeTime();
  const lib = fakeLibrary(12);
  const player = fakePlayer(time);
  const synth = new FakeSynth(time, { voices: VOICES });
  const voice = createSystemVoice({ backends: [webSpeechBackend({ synth, Utterance: FakeUtterance, timers: time.timers })], timers: time.timers, now: time.now });
  const context = createOfflineContext({ getTracks: () => lib, utcOffsetMin: 0, seed: 2 });
  const events = [];
  const asked = [];
  const runner = createShowRunner({
    now: time.now, timers: time.timers, context, director: createOfflineDirector({ seed: 2 }), writer: createTemplateWriter({ seed: 2 }), voice, player,
    duck: createDuckController({ param: fakeParam(1), now: () => time.now() / 1000 }), seed: 2, utcOffsetMin: 0,
    getTrack: (id) => lib.find((t) => t.id === id) || null, emit: (e) => events.push(e),
    shouldRing: async (a) => { asked.push(a); return ring(a); },
  });
  await voice.init();
  if (hidden) runner.setBackground(true);
  runner.start();
  return { time, runner, events, asked, player };
}

test('a break may ring the listener with one short question; the ring policy is asked with the show time and background state', async () => {
  const r = await ringRig({ ring: ({ showMs }) => showMs >= 10 * 60 * 1000 });
  await r.time.advance(25 * 60 * 1000);
  const rings = r.events.filter((e) => e.type === 'ring');
  assert.ok(r.asked.length >= 1, 'the policy was asked at breaks');
  assert.ok(r.asked.every((a) => a.background === false && Number.isFinite(a.showMs)));
  assert.ok(rings.length >= 1, 'it rang once allowed');
  assert.match(rings[0].question, /\?$/);
  assert.ok(rings[0].question.length <= 140);
  // the ring was spoken first: the question is among the captions
  assert.ok(r.events.some((e) => e.type === 'caption' && e.text === rings[0].question));
  r.runner.stop();
});

test('never a ring when the policy says no, and never while the app is in the background', async () => {
  const no = await ringRig({ ring: () => false });
  await no.time.advance(20 * 60 * 1000);
  assert.equal(no.events.filter((e) => e.type === 'ring').length, 0);
  no.runner.stop();
  const bg = await ringRig({ ring: () => true, hidden: true });
  await bg.time.advance(20 * 60 * 1000);
  assert.equal(bg.events.filter((e) => e.type === 'ring').length, 0, 'background: no ring');
  bg.runner.stop();
});
