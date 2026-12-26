// The call sheet and the incoming-call card (src/radio/call/sheet.js) on a small stand-in DOM, with a fake recorder: the three states
// (ready "Say something for the hosts" -> recording -> sent), the typed fallback when there is no microphone, the request shown after
// sending, Cancel call, the privacy note behind the info key, and the ring card's Answer / Decline / missed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, flush } from '../radio-cloud/fake-dom.mjs';
import { openCallSheet, mountRingCard, PRIVACY_NOTE } from '../../src/radio/call/sheet.js';

function dom() {
  const d = installDom();
  const { doc } = d;
  const El = d.host.constructor;
  // the few more things the sheet uses
  El.prototype.querySelector = function (sel) {
    const m = /^\.([\w-]+)$/.exec(sel) || null;
    const a = /^\[([\w-]+)(?:="([^"]+)")?\]$/.exec(sel) || null;
    return this.find((e) => (m ? e.className.split(/\s+/).includes(m[1]) : a ? (a[2] === undefined ? e.hasAttribute(a[1]) : e.getAttribute(a[1]) === a[2]) : false));
  };
  El.prototype.contains = function (n) { return n === this || this.all().includes(n); };
  El.prototype.dispatchEvent = function () { return true; };
  doc.body = new El('body', doc);
  doc.documentElement = doc.body;
  doc.querySelector = (sel) => doc.body.querySelector(sel);
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  doc.hidden = false;
  globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  return { ...d, doc };
}

const part = (root, p) => root.find((e) => e.getAttribute('data-part') === p);
const act = (root, a) => root.find((e) => e.getAttribute('data-act') === a);

function fakeSession({ ok = true, request = null, asked = null } = {}) {
  const log = [];
  let open = false, held = 0, cb = null;
  return {
    log, get open() { return open; }, get held() { return held; }, fire(e) { cb && cb(e); },
    onEvent(f) { cb = f; return () => { cb = null; }; },
    call: {
      plugin: null, pending: null,
      setSheetOpen(b) { open = b; },
      holdForRecording() { held++; return () => { held--; }; },
      async makeClip(blob) { log.push(['clip', blob]); return { durationSec: 3, dispose() { log.push(['dispose']); } }; },
      submit(c) { log.push(['submit', c]); return ok ? { ok: true, id: 'c1', request, asked, replaced: false } : { ok: false }; },
      cancel(id) { log.push(['cancel', id]); return true; },
    },
  };
}
const fakeRecorder = (startResult = { ok: true }, stopResult = { blob: 'BLOB', transcript: 'play clocks please', source: 'native' }) => (opts) => ({
  transcriber: 'native', async start() { this.opts = opts; return startResult; }, async stop() { return stopResult; }, cancel() { this.cancelled = true; },
});
const withMic = { navigator: { mediaDevices: { getUserMedia() {} } }, MediaRecorder: function () {} };

test('ready -> recording -> sent: the status says when it airs, the music is ducked while recording, the request is shown', async () => {
  const { doc, uninstall } = dom();
  try {
    const s = fakeSession({ request: { trackId: 't9', title: 'Clocks', artist: 'Coldplay' } });
    const sh = openCallSheet({ session: s, doc, win: withMic, recorderFactory: fakeRecorder(), stationName: 'You City' });
    assert.equal(s.open, true);
    assert.equal(sh.state(), 'ready');
    assert.equal(part(sh.el, 'call-status').textContent, 'Say something for the hosts. It goes out in the next break.');   // R9-17: not "On air" before anything is sent
    assert.ok(sh.el.find((e) => e.textContent === 'Call You City Radio'), 'the full station name, never "Call You City" (R1-33)');
    // the privacy note sits behind the info key
    const key = part(sh.el, 'call-privacy');
    const note = sh.el.find((e) => e.className === 'hy-note' && e.textContent === PRIVACY_NOTE);
    assert.ok(key && note && note.hidden);
    key.click(); assert.equal(note.hidden, false);
    assert.match(PRIVACY_NOTE, /stays on this phone/); assert.match(PRIVACY_NOTE, /deletes it/);
    act(sh.el, 'main').click(); await flush();
    assert.equal(sh.state(), 'recording'); assert.equal(s.held, 1);
    assert.equal(act(sh.el, 'main').textContent, 'Send');
    act(sh.el, 'main').click(); await flush(); await flush();
    assert.equal(sh.state(), 'sent'); assert.equal(s.held, 0, 'the music came back up');
    const sub = s.log.find((x) => x[0] === 'submit')[1];
    assert.equal(sub.transcript, 'play clocks please'); assert.equal(sub.direction, 'in'); assert.equal(sub.airNow, false); assert.ok(sub.clip);
    assert.equal(part(sh.el, 'call-status').textContent, 'Sent. On air in the next break.');
    assert.equal(part(sh.el, 'call-request').textContent, 'Next up: Clocks · Coldplay');
    // after it aired
    s.fire({ type: 'call', phase: 'aired', callId: 'c1' });
    assert.match(part(sh.el, 'call-status').textContent, /recording has been deleted/);
    act(sh.el, 'main').click();   // Done
    assert.equal(s.open, false);
  } finally { uninstall(); }
});

test('no microphone: the typed fallback; Cancel call after sending deletes it', async () => {
  const { doc, uninstall } = dom();
  try {
    const s = fakeSession({ asked: 'wonderwall' });
    const sh = openCallSheet({ session: s, doc, win: {}, recorderFactory: fakeRecorder() });
    assert.equal(sh.state(), 'typing');
    const box = sh.el.find((e) => e.tagName === 'TEXTAREA');
    act(sh.el, 'main').click(); await flush();
    assert.equal(part(sh.el, 'call-status').textContent, 'Type a few words first.');
    box.value = '  please play wonderwall ';
    act(sh.el, 'main').click(); await flush();
    assert.equal(sh.state(), 'sent');
    assert.deepEqual(s.log.find((x) => x[0] === 'submit')[1].transcript, 'please play wonderwall');
    assert.equal(s.log.find((x) => x[0] === 'submit')[1].clip, null);
    assert.equal(part(sh.el, 'call-request').textContent, 'Not in your library: “wonderwall”');
    act(sh.el, 'alt').click();   // Cancel call
    assert.deepEqual(s.log.at(-1), ['cancel', 'c1']);
    assert.equal(sh.state(), 'ready');
    sh.close();
  } finally { uninstall(); }
});

test('the microphone was refused: a plain sentence and the typed fallback; nothing stays held', async () => {
  const { doc, uninstall } = dom();
  try {
    const s = fakeSession();
    const sh = openCallSheet({ session: s, doc, win: withMic, recorderFactory: fakeRecorder({ ok: false, reason: 'denied' }) });
    act(sh.el, 'main').click(); await flush();
    assert.equal(sh.state(), 'typing');
    assert.match(part(sh.el, 'call-status').textContent, /cannot use the microphone/);
    assert.equal(s.held, 0);
    sh.close();
  } finally { uninstall(); }
});

test('answering a ring: the question is shown, the answer airs at once, and nothing heard but a clip still sends', async () => {
  const { doc, uninstall } = dom();
  try {
    const s = fakeSession();
    const sh = openCallSheet({ session: s, doc, win: withMic, mode: 'out', question: 'What are you up to right now?', recorderFactory: fakeRecorder({ ok: true }, { blob: 'B', transcript: '' }) });
    assert.ok(sh.el.find((e) => e.className === 'call-q' && e.textContent === 'What are you up to right now?'));
    act(sh.el, 'main').click(); await flush();
    act(sh.el, 'main').click(); await flush(); await flush();
    const sub = s.log.find((x) => x[0] === 'submit')[1];
    assert.equal(sub.direction, 'out'); assert.equal(sub.airNow, true); assert.equal(sub.question, 'What are you up to right now?');
    assert.match(part(sh.el, 'call-status').textContent, /on air now/);
    assert.equal(act(sh.el, 'alt').hidden, true, 'an answer that airs at once has no Cancel call');
    sh.close();
  } finally { uninstall(); }
});

test('the ring card: Answer, Decline, or missed after the timeout', async () => {
  const { doc, uninstall } = dom();
  try {
    const host = doc.createElement('div');
    const seen = [];
    let fire = null;
    const timers = { setTimeout: (f) => { fire = f; return 1; }, clearTimeout: () => { fire = null; } };
    const a = mountRingCard(host, { question: 'How is your day going so far?', stationName: 'You', onAnswer: () => seen.push('answer'), onDecline: (w) => seen.push(w), timers });
    assert.equal(host.children[0], a.el);
    assert.ok(a.el.find((e) => e.textContent === 'You Radio is calling'), 'a bare "You" is named in full');
    assert.ok(a.el.find((e) => e.textContent === 'How is your day going so far?'));
    act(a.el, 'answer').click();
    assert.deepEqual(seen, ['answer']); assert.equal(host.children.length, 0); assert.equal(fire, null);
    const b = mountRingCard(host, { question: 'Q?', onDecline: (w) => seen.push(w), timers });
    act(b.el, 'decline').click();
    mountRingCard(host, { question: 'Q?', onDecline: (w) => seen.push(w), timers });
    fire();
    assert.deepEqual(seen, ['answer', 'declined', 'missed']);
    assert.equal(host.children.length, 0);
  } finally { uninstall(); }
});

test('the You panel: a "Call in" key when the session takes calls (none otherwise); a ring shows the card in the panel', async () => {
  const { doc, uninstall } = dom();
  try {
    const { mountYouPanel } = await import('../../src/radio/offline/panel.js');
    doc.head = doc.createElement('head');
    const El = doc.body.constructor;
    const make = (withCalls) => {
      let cb = null;
      const s = {
        skip() {}, stop() {}, setBackground() {}, saveVoices() {},
        voice: { voices: () => [], hosts: () => ({ a: null, b: null }), setHost() {}, init: () => Promise.resolve(), available: true },
        onEvent(f) { cb = f; return () => { cb = null; }; }, fire: (e) => cb && cb(e),
        ...(withCalls ? { call: fakeSession().call } : {}),
      };
      return s;
    };
    const host = doc.createElement('div'); host.className = 'ai-panel hidden';
    const s = make(true);
    const unmount = mountYouPanel(host, s, { doc, stationName: 'You City' });
    const key = act(host, 'call-in');
    assert.ok(key, 'the Call in key'); assert.equal(key.textContent, 'Call in'); assert.match(key.className, /hy-btn primary/);
    s.fire({ type: 'ring', callId: 'r1', question: 'What are you up to right now?' });
    const ring = part(host, 'call-ring');
    assert.ok(ring, 'the incoming-call card');
    assert.ok(ring.find((e) => e.textContent === 'You City Radio is calling'));
    act(ring, 'decline').click();
    assert.equal(part(host, 'call-ring'), null);
    s.fire({ type: 'call', phase: 'queued', callId: 'c1' });
    assert.equal(part(host, 'call-row-note').textContent, 'Your call is on air in the next break');
    unmount();
    const host2 = doc.createElement('div');
    mountYouPanel(host2, make(false), { doc });
    assert.equal(act(host2, 'call-in'), null, 'no calls offered: no key');
  } finally { uninstall(); }
});

test('R1-33: the call sheet and ring card always use the full station name', async () => {
  const { fullStationName } = await import('../../src/radio/call/sheet.js');
  assert.equal(fullStationName('You'), 'You Radio');
  assert.equal(fullStationName('You City'), 'You City Radio');
  assert.equal(fullStationName('You Radio'), 'You Radio');
  assert.equal(fullStationName(''), 'You Radio');
  assert.equal(fullStationName(null), 'You Radio');
});

test('the You panel inside the radio set: Skip and Call in go to the set\'s keys, no Stop of its own, voices to the foot, the meter follows the talk', async () => {
  const { doc, uninstall } = dom();
  try {
    const { mountYouPanel } = await import('../../src/radio/offline/panel.js');
    doc.head = doc.createElement('head');
    let cb = null;
    const s = {
      skip() {}, stop() {}, setBackground() {}, saveVoices() {},
      voice: { voices: () => [], hosts: () => ({ a: null, b: null }), setHost() {}, init: () => Promise.resolve(), available: true },
      onEvent(f) { cb = f; return () => { cb = null; }; }, call: fakeSession().call,
    };
    const host = doc.createElement('div'); const keys = doc.createElement('div'); const foot = doc.createElement('div');
    const modes = [];
    const unmount = mountYouPanel(host, s, { doc, stationName: 'You Radio', keys, foot, onMode: (m) => modes.push(m) });
    assert.ok(act(keys, 'skip'), 'Skip is a set key'); assert.match(act(keys, 'skip').className, /set-key radio-skip/);
    assert.ok(act(keys, 'call-in'), 'Call in is a set key');
    assert.equal(act(host, 'stop'), null, 'the set owns Stop');
    assert.equal(act(host, 'skip'), null);
    assert.ok(foot.children.length === 1, 'the voices sit under the set');
    cb({ type: 'caption', name: 'Casey', text: 'Hello.' });
    cb({ type: 'now', track: { title: 'A song', artist: 'Someone' } });
    assert.deepEqual(modes, ['talk', 'music']);
    unmount();
    assert.equal(keys.children.length, 0, 'the keys leave with the session');
    assert.equal(foot.children.length, 0);
    assert.equal(modes[modes.length - 1], 'idle');
  } finally { uninstall(); }
});
