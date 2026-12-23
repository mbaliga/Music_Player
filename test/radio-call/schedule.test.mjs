// The call queue and the ring policy (src/radio/call/schedule.js): pure, on plain numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ringVerdict, createCallQueue, loadCallLog, saveCallLog, CALL_RULES, CALL_STORE } from '../../src/radio/call/schedule.js';

const MIN = 60 * 1000;
const T0 = Date.parse('2026-12-23T18:00:00Z');
const ok = (o) => ringVerdict({ enabled: true, nowMs: T0 + 30 * MIN, showStartMs: T0, log: {}, roll: 0, ...o });

test('the station never rings unless the listener turned it on (off by default)', () => {
  assert.deepEqual(ringVerdict({ nowMs: T0 + 30 * MIN, showStartMs: T0, roll: 0 }), { ok: false, why: 'off' });
  assert.deepEqual(ok({}), { ok: true });
});

test('never in the first 10 minutes of a show', () => {
  assert.equal(ok({ nowMs: T0 + 9 * MIN + 59000 }).why, 'too_soon');
  assert.equal(ok({ nowMs: T0 + 10 * MIN }).ok, true);
  assert.equal(ok({ showStartMs: NaN }).why, 'too_soon', 'no show start: no ring');
});

test('at most once an hour, kept across shows (the log is stored)', () => {
  const now = T0 + 30 * MIN;
  assert.equal(ok({ log: { lastRingAt: now - 59 * MIN } }).why, 'rang_recently');
  assert.equal(ok({ log: { lastRingAt: now - 60 * MIN } }).ok, true);
  // a stamp from the future (the clock was set back) does not block rings for ever
  assert.equal(ok({ log: { lastRingAt: now + 5 * 60 * MIN } }).ok, true);
  const mem = new Map();
  const st = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  assert.deepEqual(loadCallLog(st), { lastRingAt: 0, lastCallInAt: 0 });
  assert.equal(saveCallLog(st, { lastRingAt: now, lastCallInAt: 5 }), true);
  assert.deepEqual(loadCallLog(st), { lastRingAt: now, lastCallInAt: 5 });
  mem.set(CALL_STORE, '{broken');
  assert.deepEqual(loadCallLog(st), { lastRingAt: 0, lastCallInAt: 0 });
  assert.equal(saveCallLog({ setItem() { throw new Error('full'); } }, {}), false);
});

test('a cool-down after the listener called in', () => {
  const now = T0 + 30 * MIN;
  assert.equal(ok({ log: { lastCallInAt: now - 19 * MIN } }).why, 'called_recently');
  assert.equal(ok({ log: { lastCallInAt: now - CALL_RULES.afterCallInMs } }).ok, true);
});

test('never in the background, never during a phone call, never with the hosts silent, never on top of another call', () => {
  assert.equal(ok({ background: true }).why, 'background');
  assert.equal(ok({ inPhoneCall: true }).why, 'phone_call');
  assert.equal(ok({ speechOn: false }).why, 'speech_off');
  assert.equal(ok({ busy: true }).why, 'busy');
  // background wins over everything but the setting
  assert.equal(ok({ background: true, inPhoneCall: true, busy: true }).why, 'background');
});

test('only now and then: the chance per eligible break', () => {
  assert.equal(ok({ roll: CALL_RULES.ringChance - 0.001 }).ok, true);
  assert.equal(ok({ roll: CALL_RULES.ringChance }).why, 'not_this_time');
  assert.equal(ok({ roll: NaN }).why, 'not_this_time');
  // over a long evening with the chance and the hourly gap, at most one ring an hour
  let last = 0, rings = 0, x = 7;
  const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let t = T0; t < T0 + 6 * 60 * MIN; t += 4 * MIN) {
    if (ringVerdict({ enabled: true, nowMs: t, showStartMs: T0, log: { lastRingAt: last }, roll: rnd() }).ok) { assert.ok(!last || t - last >= CALL_RULES.ringGapMs); last = t; rings++; }
  }
  assert.ok(rings >= 3 && rings <= 6, `${rings} rings in six hours`);
});

test('the queue: one call waits; a new call replaces it and deletes its clip; begin/finish deletes the aired clip; clear deletes all', () => {
  const q = createCallQueue();
  const clip = () => ({ disposed: 0, dispose() { this.disposed++; } });
  const a = { id: 'a', clip: clip() }, b = { id: 'b', clip: clip() }, c = { id: 'c', clip: clip() };
  assert.equal(q.state, 'idle');
  assert.deepEqual(q.enqueue(null), { ok: false, replaced: false });
  assert.deepEqual(q.enqueue(a), { ok: true, replaced: false });
  assert.equal(q.state, 'queued');
  const aClip = a.clip;
  assert.deepEqual(q.enqueue(b), { ok: true, replaced: true });
  assert.equal(aClip.disposed, 1); assert.equal(a.clip, null);
  assert.equal(q.peek(), b);
  const bClip = b.clip;
  assert.equal(q.begin(), b); assert.equal(q.state, 'airing');
  assert.equal(q.begin(), null, 'nothing else waits');
  q.enqueue(c);
  assert.equal(q.begin(), null, 'one call on air at a time');
  assert.equal(q.finish('zzz'), false);
  assert.equal(q.finish('b'), true); assert.equal(bClip.disposed, 1);
  assert.equal(q.state, 'queued');
  assert.equal(q.cancel('nope'), false);
  const cClip = c.clip;
  q.clear(); assert.equal(cClip.disposed, 1); assert.equal(q.state, 'idle');
  // a clip that throws on dispose does not break the queue
  q.enqueue({ id: 'd', clip: { dispose() { throw new Error('x'); } } });
  assert.equal(q.cancel('d'), true);
});
