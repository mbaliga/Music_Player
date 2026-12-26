// ─────────────────────────────────────────────────────────────────────────────
// tuner.js — the Radio tab's bespoke view: the radio set, an object at the scale of the turntable and the cassette deck (review R1-09).
// Browser glue over tuner-model.js (pure). Top to bottom (two columns on a phone on its side):
//
//   top bar      the set's wordmark, the on-air lamp, and "All stations" (one zoom step out, the same as fingers together)
//   screen       the station display: frequency (mono), what kind of station, its name and line, the favourite star, and, while a
//                station is on air, its now-playing state in place (the song, the hosts' last line: the session's panel mounts in the
//                screen's .ai-panel slot). Nothing is ever laid over the station list: the set IS the now-playing view (R1-34).
//   meter        TALK | MUSIC: a needle and two round lamps (the ON AIR lamp's shape) showing whether the host is talking or a song is
//                playing (labels and a filled lamp, never colour alone)
//   the glass    one long scale (FM 87.5–108, a break, AM 530–1700) behind a fixed, lit needle, numbered at every whole MHz (every
//                100 kHz on AM) so two or three numbers always show, with the station names printed above. Drag it sideways (a flick coasts), it
//                settles on a station within reach of the needle, else it stays between stations with a little more grain on the glass.
//                Arrow keys step station to station (role="slider", aria-valuetext names the frequency and the station); a tap near a
//                mark tunes to it; a sideways trackpad swipe drags it too.
//   the knob     a large tuning knob: turn it (a circular drag, or the mouse wheel over it) and the band moves under the needle;
//                letting go settles like a drag on the glass. Visual + pointer only: the glass is the keyboard / TalkBack control.
//   keys         hard square Hyle keys: Play (the tuned station), Stop (whatever is on air), then the session's own keys (Skip, Call in).
//   presets      six numbered keys: You Radio, You City, then favourites, then the offline shows. A press tunes, never starts.
//   voices       while a show is on, its cast's voices are one key on the display (beside the star): it opens them over the set and a tap
//                anywhere else, or Escape, puts them away (the set keeps its size; nothing hangs under it).
// Settling on a station never starts it: Play does, through the Radio tab's own play / stop flow (ctx.play).
//   zoom out     fingers together (or ctrl+wheel down) over the tuner cross one step of the shared zoom ladder: ctx.onZoomOut()
//                opens the radio shelf (src/browse/shelf.js) with the same stations as tiles.
// No sound: the tuner never touches the audio engine or the stream; "static" between stations is a texture, not noise.
// Station text is untrusted: text nodes only.
// ─────────────────────────────────────────────────────────────────────────────

import {
  FM, AM, BAND_PX, SNAP_PX, PRESET_COUNT, clampPos, posToFreq, formatFreq, snapIndex, stepIndex, labelRows, valueText, ticks, tileColours, placeStations,
  presetStations, knobAngle, angleDelta, knobToPx,
} from './tuner-model.js';
import { attachPinchLadder } from '../vendor/zoom-ladder/index.js';
import { motionReduced } from '../haptics.js';

const SVG = 'http://www.w3.org/2000/svg';
const H = 112;                    // glass height, px (the strip's own coordinates)
export const KIND = Object.freeze({ offline: 'Works offline',   // R8-23: the one phrase for a pre-written show, on the set, the tiles, its label while it plays and in search
  you: 'Your show', 'you-city': 'Your city', favourite: 'Favourite', recent: 'Recent', internet: 'Internet radio' });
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
    size === 'row' ? null : h('span', { class: 'tuner-tile-n' }, st.name || st.short));   // the station's one name, as its caption says (R8-23); a long one wraps
  t.style.setProperty('--tile-a', c.top); t.style.setProperty('--tile-b', c.bottom);
  return t;
}

/**
 * ctx = { play(station), stop?(), paintButton(readEl), onZoomOut(), onTuned?(st|null), buzz?(ms), storage?,
 *         kindLabel?(st) -> string, tagline?(st) -> string, canPlay?(st) -> boolean, setup?(st) -> null | { label, run() },
 *         isFav?(st) -> boolean, toggleFav?(st) }
 * -> { el, setStations({ offline, extras, you, youCity, kindOf }), stations, current, readout, playKey, slots: { panel, keys, foot },
 *      tuneTo(key, { animate }), setOnAir(info | null), setMeter('talk' | 'music' | 'idle'), setNotice(text, action?), repaint(),
 *      focus(), destroy() }
 */
export function createTuner(ctx) {
  let stations = [];
  let pos = 0;
  let tunedKey = null;
  let signature = '';
  let anim = 0;
  let drag = null;
  let knobDrag = null;
  const downs = new Set();
  let settleAfterPinch = false;
  let wheelT = 0;
  let onAir = null;
  try { tunedKey = ctx.storage ? ctx.storage.getItem(TUNED_KEY) : null; } catch { tunedKey = null; }
  const kindLabel = (st) => (ctx.kindLabel ? ctx.kindLabel(st) : '') || KIND[st.kind] || '';
  const tagline = (st) => (ctx.tagline ? ctx.tagline(st) : null) ?? (st.tagline || '');
  const canPlay = (st) => !ctx.canPlay || ctx.canPlay(st) !== false;

  // ── DOM ────────────────────────────────────────────────────────────────────
  const noteId = 'tuner-note';
  const note = h('p', { class: 'dial-sub hy-note set-help', id: noteId, hidden: true },
    'Turn the knob or drag the dial to tune, or use the arrow keys on the dial. The offline shows sit at their own frequencies, You Radio at 107.9 and You City at 107.5; your favourite, recent and top internet stations fill the spare ones. Tuning in never starts a station: press Play. Pinch in, fingers together, to see every station as tiles, then as a list.');
  const info = h('button', { type: 'button', class: 'hy-info', 'aria-expanded': 'false', 'aria-controls': noteId, 'aria-label': 'About the radio' });
  info.addEventListener('click', () => { const open = note.hidden; note.hidden = !open; info.setAttribute('aria-expanded', String(open)); });
  // (no "All" key of its own: the page's one view switch, under the header, holds the tuner, the tiles and the list; R2-09)
  const lampTxt = h('span', { class: 'set-lamp-t' }, 'Off air');
  const lamp = h('span', { class: 'set-lamp', 'data-part': 'on-air', 'data-on': 'false', 'data-source': 'native' }, h('span', { class: 'set-lamp-dot', 'aria-hidden': 'true' }), lampTxt);
  const head = h('div', { class: 'set-top tuner-head' },
    h('span', { class: 'set-brand' }, h('b', {}, 'RUNOUT'), info), lamp);

  const svg = s('svg', { class: 'tuner-scale', width: BAND_PX, height: H, viewBox: `0 0 ${BAND_PX} ${H}`, 'aria-hidden': 'true', focusable: 'false' });
  const strip = h('div', { class: 'tuner-strip' }); strip.append(svg);
  const needle = h('div', { class: 'tuner-needle', 'aria-hidden': 'true' });
  const glass = h('div', { class: 'tuner-glass', role: 'slider', tabindex: '0', 'aria-label': 'Tuning dial', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(BAND_PX)), 'aria-valuenow': '0', 'aria-valuetext': '' }, strip, needle);

  // the screen: the tuned station, then (while on air) the session's own now-playing panel
  const freqB = h('b', {}); const bandS = h('span', { class: 'tuner-band' });
  const kindEl = h('div', { class: 'tuner-kind hy-label' });
  const nameEl = h('div', { class: 'tuner-name' });
  const tagEl = h('div', { class: 'tuner-tag' });
  const nowEl = h('span', { class: 'rr-now', 'data-now': '', role: 'status' });
  const setupKey = h('button', { type: 'button', class: 'hy-btn set-setup', 'data-act': 'setup', hidden: true });
  const star = h('button', { type: 'button', class: 'radio-star set-star', 'aria-pressed': 'false', hidden: true, onclick: () => { const st = current(); if (st && ctx.toggleFav) ctx.toggleFav(st.station); } }, '☆');
  const foot = h('div', { class: 'set-foot' });   // the session's voices: a key on the display, its list over the set
  const read = h('div', { class: 'tuner-read' },
    h('div', { class: 'set-freq-row' }, h('div', { class: 'tuner-freq' }, freqB, bandS), foot, star),
    kindEl, nameEl, tagEl, h('div', { class: 'set-read-acts' }, setupKey, nowEl));
  const panel = h('div', { class: 'ai-panel hidden', 'data-part': 'now-playing' });
  const noticeTxt = h('span', { class: 'set-notice-t' });
  const noticeAct = h('button', { type: 'button', class: 'hy-btn set-notice-act', hidden: true });
  const notice = h('div', { class: 'set-notice', role: 'status', hidden: true }, noticeTxt, noticeAct);
  const screen = h('div', { class: 'set-screen' }, read, panel, notice);

  // the meter: TALK | MUSIC
  const mNeedle = h('span', { class: 'set-meter-needle', 'aria-hidden': 'true' });
  const meter = h('div', { class: 'set-meter', 'data-mode': 'idle', role: 'img', 'aria-label': 'Meter: off air' },
    h('span', { class: 'set-meter-l', 'data-side': 'talk' }, h('i', { 'aria-hidden': 'true' }), 'Talk'),
    h('span', { class: 'set-meter-dial', 'aria-hidden': 'true' }, h('span', { class: 'set-meter-arc' }), mNeedle),
    h('span', { class: 'set-meter-l', 'data-side': 'music' }, 'Music', h('i', { 'aria-hidden': 'true' })));

  // the knob and the keys
  const knobCap = h('span', { class: 'set-knob-cap' }, h('span', { class: 'set-knob-mark' }));
  const knob = h('div', { class: 'set-knob', 'aria-hidden': 'true' }, knobCap, h('span', { class: 'set-knob-l' }, 'Tune'));
  const play = h('button', { class: 'tuner-play set-key primary', type: 'button', 'data-name': '', onclick: () => { const st = current(); if (st) ctx.play(st.station); } }, '▶ Play');
  // data-radio-key: the keys that stay live on the always-on display (src/devicemode/default-faces.js): Stop and Skip, never the dial
  const stopKey = h('button', { class: 'radio-stop set-key', type: 'button', 'data-act': 'stop', 'data-radio-key': 'stop', hidden: true, onclick: () => ctx.stop && ctx.stop() }, '■ Stop');
  const sessionKeys = h('div', { class: 'set-session' });   // the session's own keys (Skip, Call in), mounted by its panel
  const keys = h('div', { class: 'set-keys ai-controls', role: 'group', 'aria-label': 'Radio keys' }, play, stopKey, sessionKeys);
  const deck = h('div', { class: 'set-deck' }, knob, keys);

  const presetBtns = Array.from({ length: PRESET_COUNT }, (_, i) => {
    const b = h('button', { type: 'button', class: 'set-preset', 'data-n': String(i + 1), 'aria-pressed': 'false' },
      h('span', { class: 'set-preset-n' }, String(i + 1)), h('span', { class: 'set-preset-name' }), h('span', { class: 'set-preset-held', 'aria-hidden': 'true' }));
    b.addEventListener('click', () => { const k = b.dataset.k; if (k && tuneTo(k)) { if (ctx.buzz) ctx.buzz(6); } });
    return b;
  });
  const presets = h('div', { class: 'set-presets', role: 'group', 'aria-label': 'Presets' }, ...presetBtns);
  const el = h('section', { class: 'tuner radio-set', 'aria-label': 'Radio', 'data-meter': 'idle' }, head, note, screen, meter, glass, deck, presets);
  // the voices list is a pop-over: a tap outside it, or Escape, closes it
  const shut = () => { for (const d of foot.querySelectorAll('details[open]')) d.open = false; };
  const onDocDown = (e) => { if (!foot.contains(e.target)) shut(); };
  const onKey = (e) => { if (e.key === 'Escape' && foot.querySelector('details[open]')) { shut(); try { foot.querySelector('summary')?.focus(); } catch { /* */ } } };
  if (typeof document.addEventListener === 'function') document.addEventListener('pointerdown', onDocDown, true);
  el.addEventListener('keydown', onKey);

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

  function paintPresets() {
    const list = presetStations(stations);
    list.forEach((st, i) => {
      const b = presetBtns[i];
      const nm = b.querySelector('.set-preset-name');
      if (!st) { delete b.dataset.k; b.disabled = true; b.setAttribute('aria-label', `Preset ${i + 1}: empty`); nm.textContent = ''; b.setAttribute('aria-pressed', 'false'); return; }
      b.disabled = false; b.dataset.k = st.key; nm.textContent = st.short || st.name;
      b.setAttribute('aria-label', `Preset ${i + 1}: ${st.name}, ${formatFreq(st.band, st.freq)} ${st.band}`);
    });
    paintPresetState();
  }
  function paintPresetState() {
    for (const b of presetBtns) {
      const on = !!b.dataset.k && b.dataset.k === tunedKey && read.dataset.k === tunedKey;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('air', !!onAir && b.dataset.k === onAir.key);
    }
  }

  const centreX = () => { const r = glass.getBoundingClientRect(); return r.left + r.width / 2; };

  function setPos(x, live = true) {
    pos = clampPos(x);
    strip.style.transform = `translate3d(${-pos}px,0,0)`;
    knobCap.style.transform = `rotate(${knobAngle(pos).toFixed(1)}deg)`;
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
    kindEl.textContent = st ? kindLabel(st) : '';
    nameEl.textContent = st ? st.name : 'No station here';
    tagEl.textContent = st ? tagline(st) : (stations.length ? 'Turn the knob to a mark on the dial to tune in.' : 'Stations appear here once the list has loaded.');
    read.classList.toggle('empty', !st);
    read.classList.toggle('live', !!live);
    glass.setAttribute('aria-valuenow', String(Math.round(pos)));
    glass.setAttribute('aria-valuetext', valueText(pos, st));
    svg.querySelectorAll('.tn-st.near').forEach((g) => g.classList.remove('near'));
    if (st) svg.querySelector(`.tn-st[data-k="${cssEsc(st.key)}"]`)?.classList.add('near');
    if (live) return;
    // the settled station: the screen, its star and the Play key belong to it (the Radio tab paints Play / Stop and the now-playing line)
    if (st) {
      read.dataset.k = st.key;
      play.dataset.name = st.name; play.dataset.dial = `${formatFreq(st.band, st.freq)} ${st.band}`;
      play.hidden = !canPlay(st);
      const fav = !!(ctx.isFav && ctx.isFav(st.station));
      star.hidden = !ctx.toggleFav || st.kind === 'you' || st.kind === 'you-city';   // You and You City are always on the band and the presets
      star.textContent = fav ? '★' : '☆'; star.classList.toggle('on', fav); star.setAttribute('aria-pressed', String(fav));
      star.setAttribute('aria-label', (fav ? 'Remove ' : 'Add ') + st.name + (fav ? ' from favourites' : ' to favourites'));
      const su = ctx.setup ? ctx.setup(st) : null;
      setupKey.hidden = !su;
      if (su) { setupKey.textContent = su.label; setupKey.onclick = () => su.run(); }
      ctx.paintButton(read);
    } else {
      delete read.dataset.k; play.hidden = true; read.classList.remove('on'); nowEl.textContent = ''; star.hidden = true; setupKey.hidden = true;
    }
    paintPresetState();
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
    if (drag || knobDrag) return false;   // never yank the band from under a finger
    if (key === tunedKey && read.dataset.k === key && !anim && Math.abs(pos - stations[i].x) < 0.5) return true;
    if (animate) animateTo(stations[i].x, () => commit(i, { quiet: true })); else { stop(); commit(i, { quiet: true }); }
    return true;
  }
  function stepTo(dir) {
    const i = stepIndex(stations, pos, dir);
    if (i >= 0) animateTo(stations[i].x, () => commit(i));
  }

  // ── input: the glass ───────────────────────────────────────────────────────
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

  // ── input: the knob (turn it like a real one: the angle of the finger around its centre moves the band) ──────────────────
  const knobAngleAt = (e) => { const r = knob.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
  knob.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (knobDrag) return;
    stop();
    knobDrag = { id: e.pointerId, a: knobAngleAt(e), moved: false };
    knob.classList.add('turning');
    try { knob.setPointerCapture(e.pointerId); } catch { /* */ }
    e.preventDefault();
  });
  knob.addEventListener('pointermove', (e) => {
    if (!knobDrag || e.pointerId !== knobDrag.id) return;
    const a = knobAngleAt(e), d = angleDelta(knobDrag.a, a);
    if (!knobDrag.moved && Math.abs(d) < 3) return;
    knobDrag.moved = true; knobDrag.a = a;
    setPos(pos + knobToPx(d));
  });
  const knobUp = (e) => {
    if (!knobDrag || e.pointerId !== knobDrag.id) return;
    const moved = knobDrag.moved; knobDrag = null; knob.classList.remove('turning');
    if (moved) settle();
  };
  knob.addEventListener('pointerup', knobUp); knob.addEventListener('pointercancel', knobUp);
  knob.addEventListener('lostpointercapture', knobUp);
  knob.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;
    e.preventDefault(); stop();
    setPos(pos + (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * 0.5);
    clearTimeout(wheelT); wheelT = setTimeout(settle, 220);
  }, { passive: false });

  // fingers together (or ctrl+wheel down) by one ladder step over the set: zoom out to the shelf
  const detachPinch = attachPinchLadder(el, {
    touchAction: 'pan-y',
    onStep: (delta) => { if (delta > 0) { drag = null; knobDrag = null; glass.classList.remove('dragging'); knob.classList.remove('turning'); ctx.onZoomOut(); } },
  });

  // ── data ───────────────────────────────────────────────────────────────────
  function setStations(input) {
    const next = placeStations(input);
    const sig = next.map((x) => `${x.key}@${x.x}:${x.short}`).join('|');
    stations = next;
    if (sig !== signature) { signature = sig; drawScale(); paintPresets(); }
    if (drag || knobDrag || anim) return;   // a finger, a flick or a step is moving the band: it commits where it lands
    const i = stations.findIndex((x) => x.key === tunedKey);
    if (i >= 0) { stop(); commit(i, { quiet: true }); return; }
    if (signature && read.dataset.k === undefined && tunedKey === null && pos > 0) { setPos(pos, false); paintRead(null); return; }
    if (stations.length) { stop(); const o = stations.findIndex((x) => x.kind === 'offline'); commit(o >= 0 ? o : 0, { quiet: true }); }
    else { setPos(pos, false); paintRead(null); }
  }

  /** What is on air: { key, name, band?, freq?, phase, provenance?: 'native' | 'cloud' } or null. The lamp, Stop and the presets follow it.
   *  The lamp wears Hyle's provenance mark: a round radium lamp for what is made on this phone (an offline show, an on-phone writer), an
   *  alien diamond for what comes from off it (an internet stream, Claude or another server writing the talk). */
  function setOnAir(info) {
    onAir = info && info.key ? info : null;
    const on = !!onAir && onAir.phase !== 'idle';
    lamp.dataset.on = String(on);
    lamp.dataset.phase = onAir ? onAir.phase || '' : '';
    lamp.dataset.source = onAir && onAir.provenance === 'cloud' ? 'cloud' : 'native';
    lampTxt.textContent = !onAir ? 'Off air' : onAir.phase === 'error' ? 'No signal' : onAir.phase === 'playing' ? 'On air' : 'Tuning in';
    stopKey.hidden = !on;
    el.dataset.onair = on ? (onAir.key === tunedKey ? 'tuned' : 'other') : 'off';
    if (!on) setMeter('idle');
    paintPresetState();
  }

  /** The meter: 'talk' (a host is speaking), 'music' (a song or a live stream), 'idle' (nothing on air). */
  function setMeter(mode) {
    const m = mode === 'talk' || mode === 'music' ? mode : 'idle';
    if (meter.dataset.mode === m) return;
    meter.dataset.mode = m;
    el.dataset.meter = m;   // the display's slot follows it: the song while music plays, the host's words while a host talks
    meter.setAttribute('aria-label', m === 'talk' ? 'Meter: the host is talking' : m === 'music' ? 'Meter: music playing' : 'Meter: off air');
  }

  /** A line on the screen (an error, a "scan your music first"), with an optional key: action = { label, run }. Empty text hides it. */
  function setNotice(text, action) {
    notice.hidden = !text;
    noticeTxt.textContent = text || '';
    noticeAct.hidden = !(text && action);
    if (text && action) { noticeAct.textContent = action.label; noticeAct.onclick = () => action.run(); }
  }

  setPos(0, false); paintRead(null); paintPresets();

  return {
    el, setStations, tuneTo, setOnAir, setMeter, setNotice,
    get stations() { return stations; },
    get current() { return current(); },
    get readout() { return read; },
    get playKey() { return play; },
    get stopKey() { return stopKey; },
    slots: { panel, keys: sessionKeys, foot },
    /** Re-read kind labels, taglines, setup keys and the star for the settled station (a writer or a favourite changed). */
    repaint() { const st = current(); if (st && !drag && !knobDrag && !anim) paintRead(st); },
    focus() { try { glass.focus({ preventScroll: true }); } catch { /* */ } },
    destroy() { stop(); detachPinch(); if (typeof document.removeEventListener === 'function') document.removeEventListener('pointerdown', onDocDown, true); el.remove(); },
  };
}

function cssEsc(v) { return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, '\\$&'); }
