// sheet.js — calling the station, on screen: the call sheet (opened by the "Call in" key on the playing You / You City station, or by
// Answer on an incoming call) and the incoming-call card. Hyle: micro-labels, pill keys (.hy-btn), the info key (.hy-info) for the
// privacy note, a capsule text field for typing. Browser glue only; what goes on air and when is decided in the show (show-runner.js).
//
//   openCallSheet({ session, mode: 'in'|'out', question?, stationName?, doc?, win?, recorderFactory?, onClose? }) -> { el, close, state() }
//     states: ready ("Say something for the hosts. It goes out in the next break.", R9-17: nothing is on air before it is sent) -> recording (the timer, the words as they are heard) -> sent; typing is the fallback
//     when there is no microphone or no permission, and can be chosen at any time ("Type instead").
//   mountRingCard(host, { question, stationName, onAnswer, onDecline, timeoutMs, timers }) -> { el, remove() }
//
// The microphone is asked for only when the listener taps "Start talking" here (getUserMedia / the CallIn plugin), never before.
import { h, tip } from '../../settings/controls.js';
import { trapFocus } from '../../ui/focus-trap.js';
import { createCallRecorder, recorderSupport } from './capture.js';
import { CALL_RULES } from './schedule.js';

export const PRIVACY_NOTE = 'Your call stays on this phone. Runout records it here, plays it once in the next break, then deletes it. The recording is never sent anywhere. Only the words go to the writer you chose in Settings > Radio (Claude, a server or ASOM), so the hosts can answer; with the writer Off, nothing leaves the phone. On the phone the words are worked out by Android\'s own on-device speech recognition. In a desktop browser, the browser\'s speech service may hear them.';

/** The station's full name for the sheet and the ring card: "You" alone read as "CALL YOU", as if the station were calling (R1-33). */
export const fullStationName = (n) => { const s = String(n || '').trim() || 'You Radio'; return /\bradio$/i.test(s) ? s : `${s} Radio`; };

const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function openCallSheet({ session, mode = 'in', question = '', stationName = 'You Radio', doc = document, win = typeof window !== 'undefined' ? window : {}, recorderFactory = createCallRecorder, timers, onClose } = {}) {
  stationName = fullStationName(stationName);
  const prior = doc.querySelector && doc.querySelector('.call-sheet');
  if (prior) prior.remove();
  const api = session && session.call;
  const answering = mode === 'out';
  const t = tip(PRIVACY_NOTE, 'your call');
  t.key.dataset.part = 'call-privacy';
  const label = h('span', { class: 'hy-label' }, answering ? `${stationName} is calling` : `Call ${stationName}`);
  const closeKey = h('button', { type: 'button', class: 'hy-btn text call-close', 'data-act': 'close' }, 'Close');
  const q = answering && question ? h('p', { class: 'call-q' }, question) : null;
  const status = h('p', { class: 'call-status', role: 'status', 'aria-live': 'polite', 'data-part': 'call-status' });
  const time = h('span', { class: 'call-time', 'data-part': 'call-time' }, '0:00');
  const meter = h('div', { class: 'call-meter', hidden: true }, h('span', { class: 'call-rec-dot', 'aria-hidden': 'true' }), time, h('span', { class: 'call-max' }, ` / ${mmss(CALL_RULES.maxRecordMs)}`));
  const heard = h('p', { class: 'call-heard', 'aria-live': 'polite', hidden: true });
  const req = h('div', { class: 'call-req', 'data-part': 'call-request', hidden: true });
  const text = h('textarea', { class: 'st-area call-text', rows: '3', maxlength: '400', placeholder: answering ? 'Type your answer' : 'Type your message or song request', 'aria-label': answering ? 'Your answer' : 'Your message', hidden: true });
  const main = h('button', { type: 'button', class: 'hy-btn primary call-main', 'data-act': 'main' });
  const alt = h('button', { type: 'button', class: 'hy-btn call-alt', 'data-act': 'alt' });
  const card = h('div', { class: 'call-card' },
    h('div', { class: 'call-head' }, label, t.key, closeKey), t.note, q, status, meter, heard, text, req, h('div', { class: 'call-keys' }, main, alt));
  const el = h('div', { class: 'call-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': answering ? 'Answer the call' : 'Call the station' }, card);

  const sup = recorderSupport(win);
  let state = 'ready', rec = null, release = null, sentId = null, closed = false, busy = false;
  let canMic = sup.canRecord;

  function paint(s, words) {
    state = s;
    el.dataset.state = s;
    meter.hidden = s !== 'recording';
    text.hidden = s !== 'typing';
    heard.hidden = !(s === 'recording' && heard.textContent);
    alt.hidden = false;
    main.disabled = false;
    if (s === 'ready') {
      status.textContent = words || (answering ? 'Say your answer: it goes on air right after.' : 'Say something for the hosts. It goes out in the next break.');
      main.textContent = 'Start talking'; alt.textContent = 'Type instead';
    } else if (s === 'recording') {
      status.textContent = words || 'Recording. Talk now.';
      main.textContent = 'Send'; alt.textContent = 'Cancel';
    } else if (s === 'typing') {
      status.textContent = words || (answering ? 'Type your answer: the hosts read it and answer on air.' : 'Type your message: the hosts answer it in the next break.');
      main.textContent = 'Send'; alt.textContent = canMic ? 'Talk instead' : 'Cancel'; alt.hidden = false;
    } else if (s === 'sending') {
      status.textContent = 'Sending…'; main.disabled = true; alt.hidden = true; main.textContent = 'Send';
    } else if (s === 'sent') {
      status.textContent = words || (answering ? 'Sent. You are on air now.' : 'Sent. On air in the next break.');
      main.textContent = 'Done'; alt.textContent = 'Cancel call'; alt.hidden = answering;
    }
  }

  const stopRecording = () => { if (rec) { try { rec.cancel(); } catch { /* */ } rec = null; } if (release) { release(); release = null; } };

  function close() {
    if (closed) return;
    closed = true;
    stopRecording();
    try { api && api.setSheetOpen(false); } catch { /* */ }
    try { off && off(); } catch { /* */ }
    el.remove(); releaseTrap();
    if (onClose) { try { onClose(); } catch { /* */ } }
  }

  async function startTalking() {
    if (busy) return;
    busy = true;
    try {
      rec = recorderFactory({ win, plugin: api && api.plugin, maxMs: CALL_RULES.maxRecordMs, timers,
        onPartial: (s) => { heard.textContent = s; heard.hidden = !s; },
        onTick: (ms) => { time.textContent = mmss(ms); if (ms >= CALL_RULES.maxRecordMs && state === 'recording') send(); } });
      release = api && api.holdForRecording ? api.holdForRecording() : null;
      const r = await rec.start();
      if (closed) { stopRecording(); return; }
      if (!r.ok) {
        stopRecording();
        if (r.reason === 'denied' || r.reason === 'no_mic') canMic = false;
        return paint('typing', r.reason === 'denied' ? 'Runout cannot use the microphone. You can type your message instead.' : 'This device cannot record here. You can type your message instead.');
      }
      heard.textContent = '';
      time.textContent = '0:00';
      paint('recording', rec.transcriber ? null : 'Recording. Talk now. (No speech recognition here: you can add the words after.)');
    } finally { busy = false; }
  }

  function showResult(res, hadWords) {
    sentId = res.id;
    if (res.request) { req.hidden = false; req.textContent = `Next up: ${res.request.title || 'your request'}${res.request.artist ? ` · ${res.request.artist}` : ''}`; }
    else if (res.asked) { req.hidden = false; req.textContent = `Not in your library: “${res.asked}”`; }
    else req.hidden = true;
    paint('sent', hadWords ? null : (answering ? 'Sent. You are on air now. We could not make out the words, so the hosts answer without them.' : 'Sent. On air in the next break. We could not make out the words, so the hosts answer without them.'));
  }

  async function send() {
    if (busy || state === 'sending' || state === 'sent') return;
    if (state === 'typing') {
      const words = text.value.replace(/\s+/g, ' ').trim();
      if (!words) { status.textContent = 'Type a few words first.'; return; }
      busy = true; paint('sending');
      try {
        const res = api.submit({ transcript: words, clip: null, direction: answering ? 'out' : 'in', question, airNow: answering });
        if (!res.ok) return paint('typing', 'The show is not playing, so the call cannot go on air.');
        showResult(res, true);
      } finally { busy = false; }
      return;
    }
    if (state !== 'recording' || !rec) return;
    busy = true; paint('sending');
    try {
      const r = await rec.stop();
      rec = null;
      if (release) { release(); release = null; }
      const clip = r.blob && api.makeClip ? await api.makeClip(r.blob) : null;
      if (closed) { try { clip && clip.dispose(); } catch { /* */ } return; }
      if (!clip && !r.transcript) { canMic = true; return paint('ready', 'We did not catch anything. Try again, or type it.'); }
      const res = api.submit({ transcript: r.transcript, clip, direction: answering ? 'out' : 'in', question, airNow: answering });
      if (!res.ok) { try { clip && clip.dispose(); } catch { /* */ } return paint('ready', 'The show is not playing, so the call cannot go on air.'); }
      showResult(res, !!r.transcript);
    } finally { busy = false; }
  }

  main.addEventListener('click', () => {
    if (state === 'ready') startTalking();
    else if (state === 'recording' || state === 'typing') send();
    else if (state === 'sent') close();
  });
  alt.addEventListener('click', () => {
    if (state === 'ready') { paint('typing'); try { text.focus(); } catch { /* */ } }
    else if (state === 'recording') { stopRecording(); paint('ready'); }
    else if (state === 'typing') { if (canMic) paint('ready'); else close(); }
    else if (state === 'sent' && sentId) { if (api.cancel(sentId)) { sentId = null; req.hidden = true; paint('ready', 'Call cancelled. Nothing was kept.'); } }
  });
  closeKey.addEventListener('click', close);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });

  // what happens to the call after it was sent
  const off = session && session.onEvent ? session.onEvent((e) => {
    if (e.type === 'call' && sentId && e.callId === sentId) {
      if (e.phase === 'airing') status.textContent = 'You are on air now.';
      else if (e.phase === 'aired') { status.textContent = 'Your call went out. The recording has been deleted.'; alt.hidden = true; }
    } else if (e.type === 'state' && (e.phase === 'idle' || e.phase === 'error') && state !== 'sent') close();
  }) : null;

  // an earlier call is still waiting: show it, with Cancel call
  const waiting = !answering && api && api.pending;
  if (waiting) {
    sentId = waiting.id;
    if (waiting.request) { req.hidden = false; req.textContent = `Next up: ${waiting.request.title || 'your request'}${waiting.request.artist ? ` · ${waiting.request.artist}` : ''}`; }
    paint('sent', 'Your call is waiting: on air in the next break.');
  } else if (!canMic) paint('typing', 'This device cannot record here. You can type your message instead.');
  else paint('ready');

  try { api && api.setSheetOpen(true); } catch { /* */ }
  (doc.body || doc.documentElement).append(el);
  const releaseTrap = trapFocus(card, { initial: main, onEscape: close });
  return { el, close, state: () => state, send, startTalking };
}

/** The incoming-call card (the station rings the listener): the question, Answer and Decline. Unanswered, it goes after timeoutMs. */
export function mountRingCard(host, { question, stationName = 'You Radio', onAnswer, onDecline, timeoutMs = CALL_RULES.ringTimeoutMs, timers = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t) } } = {}) {
  stationName = fullStationName(stationName);
  const prev = host.querySelector && host.querySelector('.call-ring');
  if (prev) prev.remove();
  let gone = false, timer = null;
  const remove = () => { if (gone) return; gone = true; if (timer) timers.clearTimeout(timer); el.remove(); };
  const answer = h('button', { type: 'button', class: 'hy-btn primary', 'data-act': 'answer', onclick: () => { remove(); onAnswer && onAnswer(); } }, 'Answer');
  const decline = h('button', { type: 'button', class: 'hy-btn', 'data-act': 'decline', onclick: () => { remove(); onDecline && onDecline('declined'); } }, 'Decline');
  const el = h('div', { class: 'call-ring', role: 'alertdialog', 'aria-label': `${stationName} is calling`, 'data-part': 'call-ring' },
    h('span', { class: 'hy-label' }, h('span', { class: 'call-ring-dot', 'aria-hidden': 'true' }), `${stationName} is calling`),
    h('p', { class: 'call-q' }, question || 'What are you up to right now?'),
    h('div', { class: 'call-keys' }, answer, decline));
  host.prepend(el);
  timer = timers.setTimeout(() => { if (!gone) { remove(); onDecline && onDecline('missed'); } }, timeoutMs);
  try { answer.focus({ preventScroll: true }); } catch { /* */ }
  return { el, remove };
}
