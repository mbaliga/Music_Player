// ─────────────────────────────────────────────────────────────────────────────
// panel.js — the You station's on-screen card: the "Automated host" disclosure, now-playing card, live captions of
// what the hosts say, skip / stop, the host-voice pickers, and plain-language notices (empty library, speech off).
// Browser glue only; every decision lives in show-state.js / show-runner.js. Styles are injected here (one <style>)
// so the shared index.html is untouched.
// Calls (src/radio/call): when the session takes calls, a "Call in" key opens the call sheet, and a ring from the station shows the
// incoming-call card here (never while the app is in the background: the card goes when the page is hidden).
// ─────────────────────────────────────────────────────────────────────────────

import { openCallSheet, mountRingCard } from '../call/sheet.js';

const CSS = `
.ai-card{display:flex;flex-direction:column;gap:10px;margin:10px 12px 8px;padding:12px;border-radius:12px;background:var(--surface);border:1px solid var(--border);color:var(--ink)}
.ai-card.hidden{display:none}
.ai-label{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink2)}
.ai-label .ai-dot{width:8px;height:8px;border-radius:50%;background:var(--secondary);flex:0 0 auto}
.ai-label small{font-weight:400;letter-spacing:0;text-transform:none}
.ai-now-title{font-size:16px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ai-now-sub{font-size:13px;color:var(--ink2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ai-captions{min-height:3.2em;display:flex;flex-direction:column;gap:4px;font-size:14px;line-height:1.35}
.ai-cap{color:var(--ink2);transition:color .2s,opacity .4s}
.ai-cap b{font-weight:700;margin-right:6px}
.ai-cap.live{color:var(--ink)}
.ai-cap.old,.ai-cap.idle{color:var(--ink3,var(--ink2))}
.ai-controls{display:flex;gap:8px}
.ai-controls button{flex:1;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface2);color:var(--ink);font:inherit;font-size:14px;cursor:pointer}
.ai-controls button:disabled{opacity:.5;cursor:default}
.ai-voices summary{cursor:pointer;font-size:13px;color:var(--ink2)}
.ai-voices label{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13px}
.ai-voices select{flex:1;min-width:0;padding:6px;border-radius:8px;border:1px solid var(--border);background:var(--surface2);color:var(--ink);font:inherit;font-size:13px}
.ai-note{font-size:13px;color:var(--ink2)}
.ai-note:empty{display:none}
.ai-note.warn{color:var(--hy-color-feedback-warning)}
`;

let styled = false;
export function ensureStyles(doc) {
  if (styled) return;
  styled = true;
  const s = doc.createElement('style');
  s.setAttribute('data-ai-panel', '');
  s.textContent = CSS;
  doc.head.append(s);
}

/**
 * The captions box on the radio set's display is a few lines high: a long line starts at its beginning and then steps down a line at a
 * time, about as fast as it is read out (a jump, not an animation). `.more` marks a box with words still below (a fade at the bottom).
 * Returns { shown() } to call after each render; it cancels the previous line's steps.
 */
export function captionScroller(box, { stepMs = 2600 } = {}) {
  let t = 0;
  const mark = () => box.classList.toggle('more', box.scrollHeight - box.scrollTop - box.clientHeight > 2);
  return {
    shown() {
      clearInterval(t); t = 0;
      box.scrollTop = 0;
      mark();
      if (box.scrollHeight <= box.clientHeight + 2) return;
      const line = parseFloat(getComputedStyle(box).lineHeight) || 17;
      t = setInterval(() => {
        box.scrollTop = Math.min(box.scrollHeight, box.scrollTop + line);
        mark();
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 1) { clearInterval(t); t = 0; }
      }, stepMs);
    },
    stop() { clearInterval(t); t = 0; },
  };
}

export const el = (doc, tag, props = {}, ...kids) => {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);
  return e;
};

/**
 * Mount the card into `container` for `session` (a station-session.js session). Returns unmount().
 * `onStop` is called when the user taps Stop (the host UI stops the session and tidies its own state).
 * In the Radio tab's set (src/radio/tuner.js) the panel is the screen's now-playing part and the set owns Stop:
 *   keys    an element for this session's own keys (Skip, Call in): given, they go there and the panel draws no Stop
 *   foot    an element for the host-voice pickers (under the set, not on its screen)
 *   onMode  called with 'talk' while a host speaks and 'music' between (the set's TALK | MUSIC meter)
 */
export function mountYouPanel(container, session, { onStop, doc = document, stationName = 'You Radio', keys = null, foot = null, onMode = null } = {}) {
  ensureStyles(doc);
  container.replaceChildren();
  container.classList.remove('hidden');
  const title = el(doc, 'div', { class: 'ai-now-title' }, 'Tuning in…');
  const sub = el(doc, 'div', { class: 'ai-now-sub' }, '');
  const caps = el(doc, 'div', { class: 'ai-captions', 'aria-live': 'polite', 'aria-label': 'What the hosts are saying' });
  const note = el(doc, 'div', { class: 'ai-note', role: 'status' });
  const inSet = !!keys;
  const skip = el(doc, 'button', { type: 'button', class: inSet ? 'set-key radio-skip' : null, 'data-act': 'skip', 'data-radio-key': inSet ? 'skip' : null, onclick: () => session.skip() }, inSet ? '⏭ Skip' : 'Skip');
  const stop = inSet ? null : el(doc, 'button', { type: 'button', 'data-act': 'stop', onclick: () => (onStop ? onStop() : session.stop()) }, 'Stop');
  const mode = (m) => { if (onMode) { try { onMode(m); } catch { /* the meter is decoration */ } } };
  const selA = el(doc, 'select', { 'aria-label': 'Host one voice', 'data-host': 'a' });
  const selB = el(doc, 'select', { 'aria-label': 'Host two voice', 'data-host': 'b' });
  const voices = el(doc, 'details', { class: 'ai-voices' }, el(doc, 'summary', { 'aria-label': 'Host voices' }, el(doc, 'span', { class: 'ai-voices-t' }, 'Host voices')),
    el(doc, 'div', { class: 'ai-voices-body' }, el(doc, 'label', {}, 'Casey', selA), el(doc, 'label', {}, 'Jo', selB),
      el(doc, 'div', { class: 'ai-note', 'data-voice-note': '' })));
  const label = el(doc, 'div', { class: 'ai-label', role: 'note', 'data-ai-label': '' },
    el(doc, 'span', { class: 'ai-dot' }), 'Automated host', el(doc, 'small', {}, ' · lines written on your phone, read by its built-in voice'));
  // the call key: Hyle pill, its own row (the station takes calls only when its session offers them)
  let sheet = null, ring = null;
  const openSheet = (mode = 'in', question = '') => {
    if (ring) { ring.remove(); ring = null; }
    sheet = openCallSheet({ session, mode, question, stationName, doc, onClose: () => { sheet = null; try { callKey && callKey.focus({ preventScroll: true }); } catch { /* */ } } });
  };
  const callKey = session.call ? el(doc, 'button', { type: 'button', class: inSet ? 'set-key call-in-key' : 'hy-btn primary call-in-key', 'data-act': 'call-in', 'aria-haspopup': 'dialog', onclick: () => openSheet('in') }, 'Call in') : null;
  const callNote = callKey ? el(doc, 'span', { class: 'call-row-note', 'data-part': 'call-row-note', 'data-phase': 'idle' }, 'Talk to the show or ask for a song') : null;
  const callRow = callKey ? (inSet ? el(doc, 'div', { class: 'call-row' }, callNote) : el(doc, 'div', { class: 'call-row' }, callKey, callNote)) : null;
  const card = inSet
    ? el(doc, 'div', { class: 'ai-card in-set' }, label, el(doc, 'div', { class: 'ai-now' }, title, sub), caps, note, callRow)
    : el(doc, 'div', { class: 'ai-card' }, label, el(doc, 'div', {}, title, sub), caps, note, el(doc, 'div', { class: 'ai-controls' }, skip, stop), callRow, voices);
  container.append(card);
  if (inSet) { keys.replaceChildren(skip, ...(callKey ? [callKey] : [])); if (foot) foot.replaceChildren(voices); else card.append(voices); }

  let lines = [];
  const scroller = inSet ? captionScroller(caps) : null;
  const renderCaps = () => {
    caps.replaceChildren(...lines.slice(-3).map((l, i, a) => el(doc, 'div', { class: `ai-cap ${l.live ? 'live' : i === a.length - 1 ? '' : 'old'}${l.idle ? ' idle' : ''}`.trim() }, el(doc, 'b', {}, `${l.name}:`), l.text)));
    if (scroller) scroller.shown();
  };

  const fillVoices = () => {
    const list = session.voice.voices();
    const hosts = session.voice.hosts();
    for (const [sel, who] of [[selA, 'a'], [selB, 'b']]) {
      sel.replaceChildren(...(list.length ? list : [{ id: '', name: 'System default' }]).map((v) => {
        const o = el(doc, 'option', { value: v.id }, `${v.name}${v.lang ? ` (${v.lang})` : ''}`);
        if (v.id === hosts[who]) o.selected = true;
        return o;
      }));
      sel.disabled = !list.length;
    }
    voices.querySelector('[data-voice-note]').textContent = list.length
      ? 'Pick a voice for each host. If both are the same voice they are told apart by pitch.'
      : 'No English voices were reported by this device; the hosts use the system default.';
  };
  const onPick = (who) => (e) => { session.voice.setHost(who, e.target.value); session.saveVoices(); };
  selA.addEventListener('change', onPick('a'));
  selB.addEventListener('change', onPick('b'));

  const off = session.onEvent((e) => {
    if (e.type === 'now') { title.textContent = e.track.title || 'Unknown title'; sub.textContent = [e.track.artist, e.track.album].filter((x) => x && !/^unknown/i.test(x)).join(' · '); fillVoices(); mode('music'); }
    else if (e.type === 'caption') { lines = lines.map((l) => ({ ...l, live: false })); lines.push({ name: e.name, text: e.text, live: true }); if (lines.length > 12) lines.shift(); renderCaps(); mode('talk'); }
    else if (e.type === 'caption-clear') { lines = lines.map((l) => ({ ...l, live: false })); renderCaps(); mode('music'); }
    else if (e.type === 'speech' && e.state === 'idle') mode('music');   // the host has stopped: the meter and the display go back to the song at once
    else if (e.type === 'caption-fade') { lines = lines.map((l) => ({ ...l, live: false, idle: true })); renderCaps(); mode('music'); }
    else if (e.type === 'notice') { note.textContent = e.text; note.classList.add('warn'); }
    else if (e.type === 'ring' && session.call && !sheet && !doc.hidden) {
      ring = mountRingCard(card, { question: e.question, stationName, onAnswer: () => { ring = null; openSheet('out', e.question); }, onDecline: () => { ring = null; } });
    }
    else if (e.type === 'call' && callRow) {
      const n = callRow.querySelector('[data-part="call-row-note"]');
      if (n) { n.textContent = e.phase === 'queued' ? 'Your call is on air in the next break' : e.phase === 'airing' ? 'You are on air' : 'Talk to the show or ask for a song'; n.dataset.phase = e.phase === 'queued' || e.phase === 'airing' ? e.phase : 'idle'; }
    }
    else if (e.type === 'state') {
      if (e.phase === 'empty' && e.error) { note.textContent = e.error.message; note.classList.remove('warn'); title.textContent = 'Nothing to play yet'; skip.disabled = true; }
      else if (e.phase === 'error' && e.error) { note.textContent = e.error.message; note.classList.add('warn'); }
      else if (e.phase === 'playing' && e.speech === 'off') { note.textContent = session.voice.available ? 'Music only: the hosts are staying quiet.' : session.voice.unavailableReason === 'no_local_voice' ? 'No offline voice on this device. Music only.' : 'This device reported no speech engine, so the hosts will stay quiet. Music only.'; note.classList.add('warn'); }
      else if (e.phase === 'starting') { note.textContent = ''; skip.disabled = false; }
    }
  });
  session.voice.init?.().then(fillVoices).catch(() => {});
  fillVoices();

  const onVis = () => { try { session.setBackground(doc.hidden); } catch { /* */ } if (doc.hidden && ring) { ring.remove(); ring = null; } };
  doc.addEventListener('visibilitychange', onVis);

  return function unmount() {
    off(); if (scroller) scroller.stop();
    if (ring) { ring.remove(); ring = null; }
    if (sheet) { sheet.close(); sheet = null; }
    doc.removeEventListener('visibilitychange', onVis);
    container.replaceChildren();
    container.classList.add('hidden');
    if (inSet) { keys.replaceChildren(); if (foot) foot.replaceChildren(); mode('idle'); }
  };
}
