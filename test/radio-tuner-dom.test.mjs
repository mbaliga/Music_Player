// The tuner's browser glue (src/radio/tuner.js) on a tiny stand-in DOM: settling, stepping, dragging, the Play pill, the zoom-out step.
// No browser here: just enough of the DOM for createTuner (the real layout is checked by scripts/verify-tour.py's radio-tuner step).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStationsIndex } from '../src/radio/canned/catalog.js';
import { freqToPos, SNAP_PX } from '../src/radio/tuner-model.js';

const INDEX = parseStationsIndex(JSON.parse(readFileSync(new URL('../content/stations/index.json', import.meta.url), 'utf8')));

// ── a stand-in DOM ─────────────────────────────────────────────────────────
function matches(el, sel) {
  return sel.split(',').map((x) => x.trim()).some((one) => {
    const m = one.match(/^([a-z]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i); if (!m) throw new Error('selector ' + one);
    if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
    for (const c of (m[2] || '').split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
    for (const a of (m[3] || '').match(/\[[^\]]+\]/g) || []) {
      const [, k, v] = a.match(/^\[([\w-]+)(?:="(.*)")?\]$/);
      if (!el.hasAttribute(k)) return false;
      if (v !== undefined && el.getAttribute(k) !== v.replace(/\\(.)/g, '$1')) return false;
    }
    return true;
  });
}
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this._text = '';
    const props = {}; this.style = { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: (k) => props[k] };
    const self = this;
    this.classList = {
      add: (...c) => { const s = new Set(self._cls()); c.forEach((x) => s.add(x)); self.className = [...s].join(' '); },
      remove: (...c) => { self.className = self._cls().filter((x) => !c.includes(x)).join(' '); },
      toggle: (c, on) => { const has = self._cls().includes(c); const want = on === undefined ? !has : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; },
      contains: (c) => self._cls().includes(c),
    };
    this.dataset = new Proxy({}, {
      get: (_, k) => self.attrs['data-' + k], set: (_, k, v) => { self.attrs['data-' + k] = String(v); return true; },
      deleteProperty: (_, k) => { delete self.attrs['data-' + k]; return true; }, has: (_, k) => ('data-' + k) in self.attrs,
    });
  }
  get ownerDocument() { return globalThis.document; }
  _cls() { return String(this.attrs.class || '').split(/\s+/).filter(Boolean); }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) { for (const c of kids) { const n = typeof c === 'string' ? Object.assign(new El('#text'), { _text: c }) : c; if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1); n.parentNode = this; this.children.push(n); } }
  replaceChildren(...kids) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ''; this.append(...kids); }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  set textContent(v) { this.replaceChildren(); this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter((e) => e.tagName !== '#TEXT' && matches(e, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatch(type, ev = {}) {
    let stopped = false; const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, timeStamp: 0, ...ev };
    for (let n = this; n && !stopped; n = n.parentNode) for (const f of n.listeners[type] || []) f(e);
    if (['pointerup', 'pointercancel'].includes(type)) for (const f of win.listeners[type] || []) f(e);
    return e;
  }
  click() { this.dispatch('click'); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 360, height: 112, right: 360, bottom: 112 }; }
  get clientHeight() { return 112; }
  setPointerCapture() {} focus() { globalThis.document.activeElement = this; }
  toggleAttribute(k, on) { if (on) this.attrs[k] = ''; else delete this.attrs[k]; return !!on; }
}
const win = { listeners: {}, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
  matchMedia: () => ({ matches: true }) };   // reduced motion: every move lands at once (no frames to pump)
globalThis.document = { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), defaultView: win, documentElement: { dataset: {} } };
win.document = globalThis.document;
globalThis.window = win;
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};

const { createTuner, tileArt } = await import('../src/radio/tuner.js');

function make(extra = {}) {
  const calls = { play: [], zoom: 0, paints: 0, buzz: 0, tuned: [] };
  const mem = new Map();
  const storage = extra.storage || { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const t = createTuner({
    play: (s) => calls.play.push(s), paintButton: () => { calls.paints++; }, onZoomOut: () => { calls.zoom++; }, buzz: () => { calls.buzz++; },
    onTuned: (st) => calls.tuned.push(st && st.key), storage,
  });
  return { t, calls, storage, glass: t.el.querySelector('.tuner-glass'), read: t.el.querySelector('.tuner-read'), play: t.el.querySelector('.tuner-play') };
}
const text = (el, sel) => el.querySelector(sel).textContent;
const sorted = () => INDEX.map((e) => ({ e, x: e.dial && parseFloat(e.dial) >= 520 ? freqToPos('AM', parseFloat(e.dial)) : freqToPos('FM', parseFloat(e.dial)) })).sort((a, b) => a.x - b.x).map((o) => o.e);

test('with the shows loaded the band settles on the first show, names it, and offers Play without playing', () => {
  const { t, calls, glass, read, play } = make();
  t.setStations({ offline: INDEX });
  const first = sorted()[0];
  assert.equal(read.dataset.k, `canned|${first.id}`);
  assert.equal(text(read, '.tuner-name'), first.name);
  assert.equal(text(read, '.tuner-kind'), 'Works offline');   // R8-23: the one phrase
  assert.equal(glass.getAttribute('role'), 'slider');
  assert.equal(glass.getAttribute('aria-valuetext'), `${first.dial} FM, ${first.name}`);
  assert.equal(play.hidden, false);
  assert.equal(play.dataset.name, first.name);
  assert.ok(calls.paints >= 1, 'the Radio tab paints Play / Stop on it');
  assert.equal(calls.play.length, 0, 'settling never starts a station');
  assert.equal(t.el.querySelectorAll('.tn-st').length, INDEX.length, 'every show is marked on the glass');
  play.click();
  assert.equal(calls.play.length, 1); assert.equal(calls.play[0].id, first.id); assert.equal(calls.play[0].type, 'canned');
});

test('arrow keys step station to station along the band; Home and End go to the ends', () => {
  const { t, glass, read, calls } = make();
  t.setStations({ offline: INDEX });
  const order = sorted();
  glass.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(read.dataset.k, `canned|${order[1].id}`);
  glass.dispatch('keydown', { key: 'End' });
  assert.equal(read.dataset.k, `canned|${order[order.length - 1].id}`);
  assert.match(glass.getAttribute('aria-valuetext'), / AM, /);
  glass.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(read.dataset.k, `canned|${order[order.length - 1].id}`, 'the end of the band stays put');
  glass.dispatch('keydown', { key: 'Home' });
  assert.equal(read.dataset.k, `canned|${order[0].id}`);
  assert.equal(calls.play.length, 0);
});

test('a drag that ends near a mark settles on it; one that ends between stations says so and hides Play', () => {
  const { t, glass, read, play, calls } = make();
  t.setStations({ offline: INDEX });
  const order = sorted();
  const a = freqToPos('FM', parseFloat(order[0].dial)), b = freqToPos('FM', parseFloat(order[1].dial));
  // drag left by (b - a) - 20 px: the band moves right-to-left, the needle ends 20 px short of the second show
  const dx = (b - a) - 20;
  glass.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 300, timeStamp: 0 });
  glass.dispatch('pointermove', { pointerId: 1, clientX: 290, timeStamp: 10 });
  glass.dispatch('pointermove', { pointerId: 1, clientX: 300 - dx, timeStamp: 20 });
  assert.equal(text(read, '.tuner-name'), order[1].name, 'mid-drag the readout previews the station under the needle');
  assert.ok(read.classList.contains('live'));
  glass.dispatch('pointerup', { pointerId: 1, clientX: 300 - dx, timeStamp: 400 });   // held still before letting go: no flick
  assert.equal(read.dataset.k, `canned|${order[1].id}`);
  assert.ok(!read.classList.contains('live'));
  assert.ok(calls.buzz >= 1, 'a light tick on settling');
  // now drag far into empty FM (half-way to the next show, beyond the snap radius)
  const c = freqToPos('FM', parseFloat(order[2].dial));
  const mid = (b + c) / 2; assert.ok(c - b > 2 * SNAP_PX + 10);
  glass.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 300, timeStamp: 1000 });
  glass.dispatch('pointermove', { pointerId: 2, clientX: 300 - (mid - b), timeStamp: 1010 });
  glass.dispatch('pointerup', { pointerId: 2, clientX: 300 - (mid - b), timeStamp: 1500 });
  assert.equal(read.dataset.k, undefined);
  assert.equal(text(read, '.tuner-name'), 'No station here');
  assert.equal(play.hidden, true);
  assert.match(glass.getAttribute('aria-valuetext'), /FM, no station$/);
  // a re-render (favourites changed) keeps the band where the finger left it
  t.setStations({ offline: INDEX });
  assert.equal(text(read, '.tuner-name'), 'No station here');
  assert.equal(calls.play.length, 0);
});

test('a tap near a mark tunes to it; a tap on empty glass does nothing', () => {
  const { t, glass, read } = make();
  t.setStations({ offline: INDEX });
  const order = sorted();
  const a = freqToPos('FM', parseFloat(order[0].dial)), b = freqToPos('FM', parseFloat(order[1].dial));
  // the stand-in glass reports its centre at x = 180: a tap 10 px past the mark that sits (b - a) px right of the needle (a wide screen)
  glass.dispatch('pointerdown', { pointerId: 5, pointerType: 'mouse', button: 0, clientX: 180 + (b - a) + 10, timeStamp: 0 });
  glass.dispatch('pointerup', { pointerId: 5, clientX: 180 + (b - a) + 10, timeStamp: 50 });
  assert.equal(read.dataset.k, `canned|${order[1].id}`);
  const before = read.dataset.k;
  glass.dispatch('pointerdown', { pointerId: 6, pointerType: 'mouse', button: 0, clientX: 5, timeStamp: 100 });
  glass.dispatch('pointerup', { pointerId: 6, clientX: 5, timeStamp: 150 });
  assert.equal(read.dataset.k, before);
});

test('ctrl+wheel down over the tuner is one zoom-out step: the shelf opens; up does not', () => {
  const { t, calls } = make();
  t.setStations({ offline: INDEX });
  t.el.dispatch('wheel', { ctrlKey: true, deltaY: -120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(calls.zoom, 0);
  const e = t.el.dispatch('wheel', { ctrlKey: true, deltaY: 120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(calls.zoom, 1);
  assert.ok(e.defaultPrevented, 'the page itself does not zoom');
  t.destroy();
});

test('the tuned station is remembered, internet favourites and You Radio join the band, tuneTo follows playback', () => {
  const mem = new Map([['runout.radio.tuned', 'radio-browser|abc']]);
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const { t, read } = make({ storage });
  const fav = { type: 'radio-browser', id: 'abc', name: 'Jazz FM London Smooth', country: 'UK', tags: ['jazz'] };
  const you = { type: 'ai-you', id: 'you', name: 'You Radio', tags: ['ai'] };
  t.setStations({ offline: INDEX, extras: [fav], you, kindOf: () => 'favourite' });
  assert.equal(read.dataset.k, 'radio-browser|abc');
  assert.equal(text(read, '.tuner-kind'), 'Favourite');
  assert.ok(t.el.querySelector('.tn-st[data-k="radio-browser|abc"]'));
  assert.ok(t.tuneTo('ai-you|you', { animate: false }));
  assert.equal(text(read, '.tuner-freq'), '107.9FM');
  assert.equal(mem.get('runout.radio.tuned'), 'ai-you|you');
  assert.equal(t.tuneTo('radio-browser|not-on-the-band'), false);
  assert.equal(t.current.key, 'ai-you|you');
});

test('shelf tiles: the frequency on a colour from the id; the name is the caption\'s alone (R9-08)', () => {
  const st = { key: 'canned|x', band: 'FM', freq: 91.5, name: 'A Station', short: 'A Station' };
  const tile = tileArt(st, 'tile');
  assert.equal(tile.textContent, '91.5FM', 'no second copy of the name inside the art');
  assert.match(tile.style.getPropertyValue('--tile-a'), /^color-mix\(in srgb, var\(--hy-/);
  assert.equal(tileArt(st, 'row').textContent, '91.5FM');
});

// ── the radio set (R1-09, R1-02, R1-34) ─────────────────────────────────────
const YOU = { type: 'ai-you', id: 'you', name: 'You Radio', tags: ['ai'] };
const YOU_CITY = { type: 'ai-you-city', id: 'you-city:home', name: 'You City Radio', tags: ['ai'] };

test('the set is one object: screen, meter, dial, knob, keys, presets, in that order', () => {
  const { t } = make();
  const order = t.el.children.map((c) => c.className.split(' ')[0]);
  assert.deepEqual(order, ['set-top', 'dial-sub', 'set-screen', 'set-meter', 'tuner-glass', 'set-deck', 'set-presets']);
  assert.ok(t.el.querySelector('.set-screen').querySelector('.ai-panel'), 'what is on air shows in the screen, not over a list');
  assert.equal(t.el.querySelector('.set-foot').parentNode, t.el.querySelector('.set-freq-row'), "the show's voices are a key on the display, not a row hanging under the set");
  assert.equal(t.slots.foot, t.el.querySelector('.set-foot'));
  assert.ok(t.el.querySelector('.set-knob'));
  assert.equal(t.el.querySelectorAll('.set-preset').length, 6);
});

test('You Radio and You City are always on the dial (107.9 / 107.5) and hold presets 1 and 2; the rest go to the offline shows', () => {
  const { t, read, calls } = make();
  t.setStations({ offline: INDEX, you: YOU, youCity: YOU_CITY });
  assert.ok(t.el.querySelector('.tn-st[data-k="ai-you|you"]'));
  assert.ok(t.el.querySelector('.tn-st[data-k="ai-you-city|you-city:home"]'));
  const keys = t.el.querySelectorAll('.set-preset').map((b) => b.dataset.k);
  assert.equal(keys[0], 'ai-you|you'); assert.equal(keys[1], 'ai-you-city|you-city:home');
  for (const k of keys.slice(2)) assert.match(k, /^canned\|/);
  const p2 = t.el.querySelectorAll('.set-preset')[1];
  assert.match(p2.getAttribute('aria-label'), /^Preset 2: You City Radio, 107\.5 FM$/);
  p2.click();
  assert.equal(read.dataset.k, 'ai-you-city|you-city:home', 'a preset tunes');
  assert.equal(p2.getAttribute('aria-pressed'), 'true', 'and holds its disc');
  assert.equal(text(read, '.tuner-freq'), '107.5FM');
  assert.equal(calls.play.length, 0, 'a preset never starts a station');
});

test('without a writer, You City offers "Set up a writer" instead of Play; You Radio keeps Play and offers it too', () => {
  const opened = [];
  const mem = new Map();
  const t = createTuner({
    play: () => {}, paintButton: () => {}, onZoomOut: () => {}, storage: { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) },
    canPlay: (st) => st.kind !== 'you-city',
    setup: (st) => (st.kind === 'you' || st.kind === 'you-city' ? { label: 'Set up a writer', run: () => opened.push(st.kind) } : null),
    tagline: (st) => (st.kind === 'you' ? 'Hosts chat between your own songs. Works offline.' : null),
  });
  t.setStations({ offline: INDEX, you: YOU, youCity: YOU_CITY });
  const play = t.el.querySelector('.tuner-play'), setup = t.el.querySelector('.set-setup'), read = t.el.querySelector('.tuner-read');
  t.tuneTo('ai-you-city|you-city:home', { animate: false });
  assert.equal(play.hidden, true); assert.equal(setup.hidden, false); assert.equal(setup.textContent, 'Set up a writer');
  setup.onclick();
  assert.deepEqual(opened, ['you-city']);
  t.tuneTo('ai-you|you', { animate: false });
  assert.equal(play.hidden, false); assert.equal(setup.hidden, false);
  assert.equal(text(read, '.tuner-tag'), 'Hosts chat between your own songs. Works offline.');
  t.tuneTo(`canned|${INDEX[0].id}`, { animate: false });
  assert.equal(setup.hidden, true, 'an offline show needs no writer');
});

test('on air: the lamp lights, Stop appears, the meter moves; off air puts it all back', () => {
  const stops = [];
  const t = createTuner({ play: () => {}, stop: () => stops.push(1), paintButton: () => {}, onZoomOut: () => {} });
  t.setStations({ offline: INDEX });
  const stop = t.el.querySelector('.radio-stop'), lamp = t.el.querySelector('.set-lamp'), meter = t.el.querySelector('.set-meter');
  assert.equal(stop.hidden, true); assert.equal(lamp.textContent, 'Off air');
  const k = t.current.key;
  t.setOnAir({ key: k, name: 'X', phase: 'playing' });
  assert.equal(stop.hidden, false); assert.equal(lamp.dataset.on, 'true'); assert.equal(lamp.textContent, 'On air');
  assert.equal(lamp.dataset.source, 'native', 'an offline show: the radium lamp');
  t.setOnAir({ key: k, name: 'X', phase: 'playing', provenance: 'cloud' }); assert.equal(lamp.dataset.source, 'cloud', 'from off the phone: the alien diamond');
  t.setOnAir({ key: k, name: 'X', phase: 'playing', provenance: 'native' }); assert.equal(lamp.dataset.source, 'native');
  assert.equal(t.el.dataset.onair, 'tuned');
  t.setMeter('talk'); assert.equal(meter.dataset.mode, 'talk'); assert.match(meter.getAttribute('aria-label'), /talking/);
  t.setMeter('music'); assert.equal(meter.dataset.mode, 'music');
  stop.click(); assert.equal(stops.length, 1);
  t.setOnAir(null);
  assert.equal(stop.hidden, true); assert.equal(meter.dataset.mode, 'idle'); assert.equal(lamp.textContent, 'Off air');
  t.setNotice('Scan your music first.', { label: 'Open Records', run: () => {} });
  const n = t.el.querySelector('.set-notice');
  assert.equal(n.hidden, false); assert.match(n.textContent, /Scan your music first\.Open Records/);
  t.setNotice(''); assert.equal(n.hidden, true);
});

test('turning the knob moves the band and settles like a drag', () => {
  const { t, read, glass } = make();
  t.setStations({ offline: INDEX });
  const knob = t.el.querySelector('.set-knob'), cap = t.el.querySelector('.set-knob-cap');
  const before = Number(glass.getAttribute('aria-valuenow'));
  // the stand-in box is 360 x 112: its centre is (180, 56). A quarter turn clockwise: from the right of centre to below it
  knob.dispatch('pointerdown', { pointerId: 9, pointerType: 'touch', clientX: 240, clientY: 56 });
  knob.dispatch('pointermove', { pointerId: 9, clientX: 180, clientY: 116 });
  assert.ok(Number(glass.getAttribute('aria-valuenow')) > before, 'clockwise is up the band');
  assert.match(String(cap.style.transform), /^rotate\(/);
  knob.dispatch('pointerup', { pointerId: 9, clientX: 180, clientY: 116 });
  assert.ok(read.dataset.k === undefined || read.dataset.k.startsWith('canned|'), 'it settles on a show or says there is none');
});

// ── the Radio tab on the set (src/radio-player.js), with stand-in sessions ─────────────────────────────────────────────
test('Radio tab: You and You City are on the set with no writer; You City offers "Set up a writer"; a show plays and stops from the set\'s keys', async () => {
  const mem = new Map();
  win.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  globalThis.document.body = new El('body');
  globalThis.document.querySelector = () => null;
  globalThis.fetch = async () => { throw new Error('no network in tests'); };
  try {
    const st = await import('../src/stations.js');
    const { RadioUI } = await import('../src/radio-player.js?set-test');
    // a stand-in pre-written show: it plays at once, and its panel puts Skip into the set's keys
    let cb = () => {}; const log = [];
    st.registerStationType({ id: 'canned', createSession: () => ({
      usesEngine: true, isCanned: true, state: { phase: 'idle' }, onChange(f) { cb = f; },
      start() { this.state = { phase: 'playing' }; cb(this.state); }, stop() { log.push('stop'); this.state = { phase: 'idle' }; },
      signOff() { log.push('signOff'); }, attachPanel(el, o) { log.push(o && o.keys ? 'panel-in-set' : 'panel'); },
    }) });
    const ui = new RadioUI({ onActive: () => {}, aiHost: {} });
    const pane = new El('div');
    ui.mount(pane);
    ui._onIndex(INDEX);
    const set = pane.querySelector('.radio-set');
    assert.ok(set, 'the tab is the radio set');
    assert.equal(pane.querySelector('.radio-input'), null, 'no search box of its own (the round search key covers stations)');
    const presets = set.querySelectorAll('.set-preset').map((b) => b.dataset.k);
    assert.deepEqual(presets.slice(0, 2), ['ai-you|you', 'ai-you-city|you-city:home'], 'You and You City are always there');
    ui.tuner.tuneTo('ai-you-city|you-city:home', { animate: false });
    assert.equal(set.querySelector('.tuner-play').hidden, true, 'You City cannot start without a writer');
    assert.equal(set.querySelector('.set-setup').textContent, 'Set up a writer');
    ui.tuner.tuneTo('ai-you|you', { animate: false });
    assert.equal(set.querySelector('.tuner-tag').textContent, 'Hosts chat between your own songs. Works offline.', 'the offline wording, only for the Off writer');
    assert.equal(set.querySelector('.tuner-play').hidden, false);
    // with a Claude key saved, You names its writer and drops the setup key
    mem.set('runout.radio.claudeKey.v1', 'sk-ant-test');
    ui.tuner.repaint();
    assert.match(set.querySelector('.tuner-tag').textContent, /written by Claude/);
    assert.equal(set.querySelector('.set-setup').hidden, true);
    // play an offline show from the set: the lamp lights, Play gives way to Stop, the panel mounts in the set
    const show = `canned|${INDEX[0].id}`;
    ui.tuner.tuneTo(show, { animate: false });
    set.querySelector('.tuner-play').click();
    assert.ok(log.includes('panel-in-set'));
    assert.equal(set.querySelector('.set-lamp').textContent, 'On air');
    assert.equal(set.querySelector('.tuner-play').hidden, true);
    assert.equal(set.querySelector('.radio-stop').hidden, false);
    // tuned away: the screen says what still plays, with a key back
    ui.tuner.tuneTo('ai-you|you', { animate: false });
    assert.match(set.querySelector('.set-notice').textContent, /^Still on air: /);
    // Stop: a pre-written show signs off first, a second press stops at once
    set.querySelector('.radio-stop').click();
    assert.deepEqual(log.filter((x) => x !== 'panel-in-set'), ['signOff']);
    assert.equal(set.querySelector('.radio-stop').textContent, '■ Stop now');
    set.querySelector('.radio-stop').click();
    assert.equal(ui.station, null);
    assert.equal(set.querySelector('.set-lamp').textContent, 'Off air');
    assert.equal(set.querySelector('.radio-stop').hidden, true);
  } finally { delete globalThis.fetch; }
});
