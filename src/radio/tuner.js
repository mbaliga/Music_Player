// ─────────────────────────────────────────────────────────────────────────────
// tuner.js — the Radio tab's bespoke view: an analogue tuner. Browser glue over tuner-model.js (pure).
//
//   the glass    one long scale (FM 87.5–108, a break, AM 530–1700) behind a fixed, lit needle. Drag it sideways (a flick coasts), it
//                settles on a station within reach of the needle, else it stays between stations with a little more grain on the glass.
//                Arrow keys step station to station (role="slider", aria-valuetext names the frequency and the station); a tap near a
//                mark tunes to it; a sideways trackpad swipe drags it too.
//   the readout  frequency (mono), what kind of station, its name and tagline, and ONE Play pill (Stop while it plays).
//                Settling on a station never starts it: Play does, through the Radio tab's own play / stop flow (ctx.play).
//   zoom out     fingers together (or ctrl+wheel down) over the tuner cross one step of the shared zoom ladder: ctx.onZoomOut()
//                opens the radio shelf (src/browse/shelf.js) with the same stations as tiles.
// No sound: the tuner never touches the audio engine or the stream; "static" between stations is a texture, not noise.
// Station text is untrusted: text nodes only.
// ─────────────────────────────────────────────────────────────────────────────

import {
  FM, AM, BAND_PX, SNAP_PX, clampPos, posToFreq, formatFreq, snapIndex, stepIndex, labelRows, valueText, ticks, tileColours, placeStations,
} from './tuner-model.js';
import { attachPinchLadder } from '../vendor/zoom-ladder/index.js';
import { motionReduced } from '../haptics.js';

const SVG = 'http://www.w3.org/2000/svg';
const H = 112;                    // glass height, px (the strip's own coordinates)
export const KIND = Object.freeze({ offline: 'Offline show', you: 'You Radio', favourite: 'Favourite', recent: 'Recent' });
const TUNED_KEY = 'runout.radio.tuned';

const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
};
const s = (tag, attrs = {}, text) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
};

/** The shelf's generated tile for a tuner station: its frequency large (mono) and its name, on a colour from its id. */
export function tileArt(st, size) {
  const c = tileColours(st.key);
  const t = h('span', { class: 'tuner-tile' + (size === 'row' ? ' row' : ''), 'aria-hidden': 'true' },
    h('span', { class: 'tuner-tile-f' }, h('b', {}, formatFreq(st.band, st.freq)), h('small', {}, st.band)),
    size === 'row' ? null : h('span', { class: 'tuner-tile-n' }, st.short || st.name));
  t.style.setProperty('--tile-a', c.top); t.style.setProperty('--tile-b', c.bottom);
  return t;
}

/**
 * ctx = { play(station), paintButton(readEl), onZoomOut(), onTuned?(st|null), buzz?(ms), storage? }
 * -> { el, setStations({ offline, extras, you, kindOf }), stations, current, tuneTo(key, { animate }), focus(), destroy() }
 */
export function createTuner(ctx) {
  let stations = [];
  let pos = 0;
  let tunedKey = null;
  let signature = '';
  let anim = 0;
  let drag = null;
  const downs = new Set();
  let settleAfterPinch = false;
  let wheelT = 0;
  try { tunedKey = ctx.storage ? ctx.storage.getItem(TUNED_KEY) : null; } catch { tunedKey = null; }

  // ── DOM ────────────────────────────────────────────────────────────────────
  const noteId = 'tuner-note';
  const note = h('p', { class: 'dial-sub hy-note', id: noteId, hidden: true },
    'Drag the band to tune, or use the arrow keys. The offline shows sit at their own frequencies; your favourite and recent internet stations fill the spare ones. Tuning in never starts a station: press Play. Pinch in, fingers together, to see every station as tiles.');
  const info = h('button', { type: 'button', class: 'hy-info', 'aria-expanded': 'false', 'aria-controls': noteId, 'aria-label': 'About the tuner' });
  info.addEventListener('click', () => { const open = note.hidden; note.hidden = !open; info.setAttribute('aria-expanded', String(open)); });
  const seeAll = h('button', { type: 'button', class: 'hy-btn text tuner-all', 'aria-label': 'See every tuner station as tiles', onclick: () => ctx.onZoomOut() }, 'See all');
  const head = h('div', { class: 'radio-sec-head tuner-head' }, h('span', {}, 'Tuner', info), seeAll);

  const svg = s('svg', { class: 'tuner-scale', width: BAND_PX, height: H, viewBox: `0 0 ${BAND_PX} ${H}`, 'aria-hidden': 'true', focusable: 'false' });
  const strip = h('div', { class: 'tuner-strip' }); strip.append(svg);
  const needle = h('div', { class: 'tuner-needle', 'aria-hidden': 'true' });
  const glass = h('div', { class: 'tuner-glass', role: 'slider', tabindex: '0', 'aria-label': 'Tuner', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(BAND_PX)), 'aria-valuenow': '0', 'aria-valuetext': '' }, strip, needle);

  const freqB = h('b', {}); const bandS = h('span', { class: 'tuner-band' });
  const kindEl = h('div', { class: 'tuner-kind hy-label' });
  const nameEl = h('div', { class: 'tuner-name' });
  const tagEl = h('div', { class: 'tuner-tag' });
  const play = h('button', { class: 'tuner-play', type: 'button', 'data-name': '', onclick: () => { const st = current(); if (st) ctx.play(st.station); } }, '▶ Play');
  const nowEl = h('span', { class: 'rr-now', 'data-now': '', role: 'status' });
  const read = h('div', { class: 'tuner-read' },
    h('div', { class: 'tuner-freq' }, freqB, bandS), kindEl, nameEl, tagEl, h('div', { class: 'tuner-acts' }, play, nowEl));
  const el = h('section', { class: 'tuner', 'aria-label': 'Tuner' }, head, note, glass, read);

  // ── drawing ────────────────────────────────────────────────────────────────
  function drawScale() {
    const kids = [];
    for (const seg of [FM, AM]) {
      kids.push(s('text', { class: 'tn-bandname', x: seg.x0 - 16, y: 100, 'text-anchor': 'end' }, seg.band));
      for (const t of ticks(seg)) {
        const y2 = t.size === 'major' ? 84 : t.size === 'mid' ? 78 : 73;
        kids.push(s('line', { class: 'tn-tick ' + t.size, x1: t.x, x2: t.x, y1: 66, y2 }));
        if (t.label) kids.push(s('text', { class: 'tn-num', x: t.x, y: 100, 'text-anchor': 'middle' }, t.label));
      }
    }
    const rows = labelRows(stations);
    stations.forEach((st, i) => {
      const g = s('g', { class: 'tn-st', 'data-k': st.key, 'data-kind': st.kind });
      g.append(s('circle', { cx: st.x, cy: 56, r: 3 }));
      if (rows[i] >= 0) g.append(s('text', { x: st.x, y: rows[i] ? 42 : 24, 'text-anchor': 'middle' }, st.short));
      kids.push(g);
    });
    svg.replaceChildren(...kids);
  }

  const centreX = () => { const r = glass.getBoundingClientRect(); return r.left + r.width / 2; };

  function setPos(x, live = true) {
    pos = clampPos(x);
    strip.style.transform = `translate3d(${-pos}px,0,0)`;
    const i = snapIndex(stations, pos);
    const near = i >= 0 ? stations[i] : null;
    // grain on the glass grows between stations (texture, not sound)
    const d = near ? Math.abs(near.x - pos) : SNAP_PX * 2;
    glass.style.setProperty('--static', Math.min(1, d / (SNAP_PX * 2)).toFixed(2));
    if (live) paintRead(near, true);
  }

  function paintRead(st, live = false) {
    const f = st ? { band: st.band, freq: st.freq } : posToFreq(pos);
    freqB.textContent = formatFreq(f.band, f.freq);
    bandS.textContent = f.band;
    kindEl.textContent = st ? (KIND[st.kind] || '') : '';
    nameEl.textContent = st ? st.name : 'No station here';
    tagEl.textContent = st ? (st.tagline || '') : (stations.length ? 'Drag to a mark on the glass to tune in.' : 'Stations appear here once the list has loaded.');
    read.classList.toggle('empty', !st);
    read.classList.toggle('live', !!live);
    glass.setAttribute('aria-valuenow', String(Math.round(pos)));
    glass.setAttribute('aria-valuetext', valueText(pos, st));
    svg.querySelectorAll('.tn-st.near').forEach((g) => g.classList.remove('near'));
    if (st) svg.querySelector(`.tn-st[data-k="${cssEsc(st.key)}"]`)?.classList.add('near');
    if (live) return;
    // the settled station: the readout and its Play pill belong to it (the Radio tab paints Play / Stop and the now-playing line)
    if (st) {
      read.dataset.k = st.key;
      play.dataset.name = st.name; play.dataset.dial = `${formatFreq(st.band, st.freq)} ${st.band}`;
      play.hidden = false;
      ctx.paintButton(read);
    } else {
      delete read.dataset.k; play.hidden = true; read.classList.remove('on'); nowEl.textContent = '';
    }
  }

  function commit(i, { quiet = false } = {}) {
    const st = i >= 0 ? stations[i] : null;
    const was = tunedKey;
    tunedKey = st ? st.key : null;
    if (st) setPos(st.x, false);
    paintRead(st);
    if (st && tunedKey) { try { ctx.storage && ctx.storage.setItem(TUNED_KEY, tunedKey); } catch { /* private mode */ } }
    if (st && was !== tunedKey && !quiet && ctx.buzz) ctx.buzz(6);
    if (ctx.onTuned) try { ctx.onTuned(st); } catch { /* */ }
  }

  function current() { return stations.find((x) => x.key === tunedKey && read.dataset.k === x.key) || null; }

  // ── motion ─────────────────────────────────────────────────────────────────
  const stop = () => { if (anim) cancelAnimationFrame(anim); anim = 0; };
  function animateTo(x, done) {
    stop();
    const from = pos, to = clampPos(x);
    if (motionReduced() || Math.abs(to - from) < 1) { setPos(to); done && done(); return; }
    const dur = Math.min(420, 160 + Math.abs(to - from) * 0.12); const t0 = performance.now();
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - k, 3);
      setPos(from + (to - from) * e);
      if (k < 1) anim = requestAnimationFrame(tick); else { anim = 0; done && done(); }
    };
    anim = requestAnimationFrame(tick);
  }
  function settle() {
    const i = snapIndex(stations, pos);
    if (i < 0) { commit(-1); return; }
    animateTo(stations[i].x, () => commit(i));
  }
  function fling(v) {
    if (motionReduced() || Math.abs(v) < 0.08) { settle(); return; }
    stop();
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(48, now - last); last = now;
      setPos(pos + v * dt);
      v *= Math.pow(0.993, dt);
      if (Math.abs(v) > 0.03 && pos > 0 && pos < BAND_PX) anim = requestAnimationFrame(tick); else { anim = 0; settle(); }
    };
    anim = requestAnimationFrame(tick);
  }
  function tuneTo(key, { animate = true } = {}) {
    const i = stations.findIndex((x) => x.key === key);
    if (i < 0) return false;
    if (drag) return false;   // never yank the band from under a finger
    if (key === tunedKey && read.dataset.k === key && !anim && Math.abs(pos - stations[i].x) < 0.5) return true;
    if (animate) animateTo(stations[i].x, () => commit(i, { quiet: true })); else { stop(); commit(i, { quiet: true }); }
    return true;
  }
  function stepTo(dir) {
    const i = stepIndex(stations, pos, dir);
    if (i >= 0) animateTo(stations[i].x, () => commit(i));
  }

  // ── input ──────────────────────────────────────────────────────────────────
  glass.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    downs.add(e.pointerId);
    if (downs.size > 1) { if (drag) { drag = null; glass.classList.remove('dragging'); } settleAfterPinch = true; return; }   // a second finger: the zoom gesture
    stop();
    drag = { id: e.pointerId, x0: e.clientX, p0: pos, lastX: e.clientX, lastT: e.timeStamp, v: 0, moved: false };
    try { glass.setPointerCapture(e.pointerId); } catch { /* */ }   // a drag that leaves the glass still ends here
  });
  glass.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true; glass.classList.add('dragging');
    }
    const dt = e.timeStamp - drag.lastT;
    if (dt > 0) drag.v = 0.7 * ((drag.lastX - e.clientX) / dt) + 0.3 * drag.v;
    drag.lastX = e.clientX; drag.lastT = e.timeStamp;
    setPos(drag.p0 - dx);
  });
  const up = (e) => {
    if (!downs.delete(e.pointerId)) return;
    if (drag && e.pointerId === drag.id) {
      const d = drag; drag = null; glass.classList.remove('dragging');
      if (!d.moved) { if (e.type === 'pointerup') tapAt(e.clientX); return; }   // a cancel (the page took a vertical scroll) is not a tap
      if (e.type === 'pointercancel' || e.timeStamp - d.lastT > 80) settle(); else fling(d.v);
      return;
    }
    if (!downs.size && settleAfterPinch) { settleAfterPinch = false; settle(); }
  };
  glass.addEventListener('pointerup', up); glass.addEventListener('pointercancel', up);
  glass.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.id) up(e); });
  function tapAt(clientX) {
    const x = pos + (clientX - centreX());
    const i = snapIndex(stations, x, 40);
    if (i >= 0) animateTo(stations[i].x, () => commit(i));
  }
  glass.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowUp' || k === 'PageUp') { e.preventDefault(); stepTo(1); }
    else if (k === 'ArrowLeft' || k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); stepTo(-1); }
    else if (k === 'Home' && stations.length) { e.preventDefault(); animateTo(stations[0].x, () => commit(0)); }
    else if (k === 'End' && stations.length) { e.preventDefault(); const i = stations.length - 1; animateTo(stations[i].x, () => commit(i)); }
  });
  // a sideways trackpad swipe drags the band; vertical wheels scroll the page; ctrl+wheel is the zoom (below)
  glass.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault(); stop();
    setPos(pos + e.deltaX);
    clearTimeout(wheelT); wheelT = setTimeout(settle, 180);
  }, { passive: false });

  // fingers together (or ctrl+wheel down) by one ladder step over the tuner: zoom out to the shelf
  const detachPinch = attachPinchLadder(el, {
    touchAction: 'pan-y',
    onStep: (delta) => { if (delta > 0) { drag = null; glass.classList.remove('dragging'); ctx.onZoomOut(); } },
  });

  // ── data ───────────────────────────────────────────────────────────────────
  function setStations(input) {
    const next = placeStations(input);
    const sig = next.map((x) => `${x.key}@${x.x}:${x.short}`).join('|');
    stations = next;
    if (sig !== signature) { signature = sig; drawScale(); }
    if (drag || anim) return;   // a finger, a flick or a step is moving the band: it commits where it lands
    const i = stations.findIndex((x) => x.key === tunedKey);
    if (i >= 0) { stop(); commit(i, { quiet: true }); return; }
    if (signature && read.dataset.k === undefined && tunedKey === null && pos > 0) { setPos(pos, false); paintRead(null); return; }
    if (stations.length) { stop(); commit(stations.findIndex((x) => x.kind === 'offline') >= 0 ? stations.findIndex((x) => x.kind === 'offline') : 0, { quiet: true }); }
    else { setPos(pos, false); paintRead(null); }
  }

  setPos(0, false); paintRead(null);

  return {
    el, setStations, tuneTo,
    get stations() { return stations; },
    get current() { return current(); },
    get readout() { return read; },
    focus() { try { glass.focus({ preventScroll: true }); } catch { /* */ } },
    destroy() { stop(); detachPinch(); el.remove(); },
  };
}

function cssEsc(v) { return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'); }
