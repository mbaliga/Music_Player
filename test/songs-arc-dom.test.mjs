// The Songs arc's browser glue (src/songs/songs-arc.js) and the arc <-> list switch in songs-view.js, on a tiny stand-in DOM.
// No browser here: just enough DOM for mountArc / mountSongs (the real layout is checked by scripts/verify-tour.py's songs-arc step).
import test from 'node:test';
import assert from 'node:assert/strict';
import { arcGeometry, polar, valuePitch, spokeThetas } from '../src/songs/songs-arc-model.js';

// ── a stand-in DOM ─────────────────────────────────────────────────────────
function matches(el, sel) {
  return sel.split(',').map((x) => x.trim()).some((one) => {
    const m = one.match(/^([a-z]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i); if (!m) throw new Error('selector ' + one);
    if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
    for (const c of (m[2] || '').split('.').filter(Boolean)) if (!el.classList.contains(c)) return false;
    for (const a of (m[3] || '').match(/\[[^\]]+\]/g) || []) {
      const [, k, v] = a.match(/^\[([\w-]+)(?:="(.*)")?\]$/);
      if (!el.hasAttribute(k)) return false;
      if (v !== undefined && el.getAttribute(k) !== v) return false;
    }
    return true;
  });
}
const SIZE = { sa: [412, 700], 'sa-dial': [412, 200], 'sg-scroll': [412, 480], 'sg-list': [412, 480] };
const DIAL_TOP = 500;
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this._text = '';
    this.style = { setProperty() {}, getPropertyValue() { return ''; } }; this.scrollTop = 0;
    const self = this;
    this.classList = {
      add: (...c) => { const s = new Set(self._cls()); c.forEach((x) => s.add(x)); self.className = [...s].join(' '); },
      remove: (...c) => { self.className = self._cls().filter((x) => !c.includes(x)).join(' '); },
      toggle: (c, on) => { const has = self._cls().includes(c); const want = on === undefined ? !has : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; },
      contains: (c) => self._cls().includes(c),
    };
    this.dataset = new Proxy({}, {
      get: (_, k) => self.attrs['data-' + String(k).replace(/[A-Z]/g, (x) => '-' + x.toLowerCase())],
      set: (_, k, v) => { self.attrs['data-' + String(k).replace(/[A-Z]/g, (x) => '-' + x.toLowerCase())] = String(v); return true; },
      deleteProperty: (_, k) => { delete self.attrs['data-' + k]; return true; },
    });
  }
  get ownerDocument() { return globalThis.document; }
  _cls() { return String(this.attrs.class || '').split(/\s+/).filter(Boolean); }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = String(v); }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) { for (const c of kids) { const n = typeof c === 'string' ? Object.assign(new El('#text'), { _text: c }) : c; if (n.parentNode) n.parentNode.children.splice(n.parentNode.children.indexOf(n), 1); n.parentNode = this; this.children.push(n); } }
  insertBefore(n, ref) { this.append(n); const i = this.children.indexOf(ref); if (i >= 0) { this.children.splice(this.children.indexOf(n), 1); this.children.splice(i, 0, n); } }
  replaceChildren(...kids) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = ''; this.append(...kids); }
  remove() { if (this.parentNode) { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }
  set textContent(v) { this.replaceChildren(); this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter((e) => e.tagName !== '#TEXT' && matches(e, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n; n = n.parentNode) if (n.tagName !== '#TEXT' && matches(n, sel)) return n; return null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === body; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatch(type, ev = {}) {
    let stopped = false; const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, timeStamp: 0, ...ev };
    for (let n = this; n && !stopped; n = n.parentNode) for (const f of n.listeners[type] || []) f(e);
    if (['pointerup', 'pointercancel'].includes(type)) for (const f of win.listeners[type] || []) f(e);
    return e;
  }
  click() { this.dispatch('click'); }
  _size() { const k = this._cls().find((c) => SIZE[c]); let n = this; while (n) { if (n.hidden) return [0, 0]; n = n.parentNode; } return k ? SIZE[k] : [360, 48]; }
  get clientWidth() { return this._size()[0]; } get clientHeight() { return this._size()[1]; } get offsetWidth() { return this.clientWidth; }
  getBoundingClientRect() { const [w, h] = this._size(); const top = this.classList.contains('sa-dial') ? DIAL_TOP : 0; return { left: 0, top, width: w, height: h, right: w, bottom: top + h }; }
  setPointerCapture() {} focus() { globalThis.document.activeElement = this; }
}
const win = { listeners: {}, addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
  reduce: true, matchMedia() { return { matches: this.reduce }; } };   // reduced motion by default: every spin lands at once (no frames to pump)
const body = new El('body');
globalThis.document = { createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), defaultView: win, documentElement: { dataset: {} }, body };
win.document = globalThis.document;
globalThis.window = win;
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 4); globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const frames = (ms) => new Promise((r) => setTimeout(r, ms));

const { mountArc } = await import('../src/songs/songs-arc.js');
const { mountSongs } = await import('../src/songs/songs-view.js');
const { prepare } = await import('../src/songs/songs-model.js');

const T = (title, over = {}) => ({ id: `id-${title}`, title, artist: 'Zed', album: 'LP', durationSec: 100, added: 1000, file: {}, ...over });
const LIB = [
  T('Apple', { genre: 'Jazz', year: 2001 }), T('Almond', { genre: 'Rock', year: 1999 }), T('Avocado', { genre: 'Folk', year: 1999 }),
  T('Banana', { genre: 'Jazz', artist: 'Mara', year: 2001 }), T('Cherry', { genre: 'Rock', artist: 'Mara', year: 1987 }), T('Date', { genre: 'Rock', year: 2010 }),
];
const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

function makeArc(extra = {}) {
  const host = new El('div'); body.append(host);
  const calls = { play: [], zoom: 0, buzz: 0, toast: [] };
  const storage = extra.storage || memStore();
  const arc = mountArc(host, {
    getEntries: () => prepare(extra.tracks || LIB), playFrom: async (tracks, info) => { calls.play.push({ tracks, info }); return true; },
    toast: (t) => calls.toast.push(t), onZoomOut: () => { calls.zoom++; }, buzz: () => { calls.buzz++; }, storage,
  });
  arc.onShow();
  const knob = arc.el.querySelector('.sa-knob');
  return { arc, calls, storage, host, knob, dial: arc.el.querySelector('.sa-dial') };
}
const vt = (knob) => knob.getAttribute('aria-valuetext');
// the songs of the value under the pointer (the list then carries on into the next values, under their own headings)
const rows = (arc) => arc.el.querySelectorAll('.sa-row').filter((b) => b.dataset.b === String(arc.state.index)).map((b) => b.querySelector('.sa-t').textContent);
const allRows = (arc) => arc.el.querySelectorAll('.sa-row').map((b) => b.querySelector('.sa-t').textContent);

test('the arc opens on All: a slider on the letters, the songs under the pointer above it, the spokes a radiogroup', () => {
  const { arc, knob } = makeArc();
  assert.equal(arc.el.dataset.orient, 'portrait', 'a tall page: the dial hugs the bottom edge');
  assert.equal(knob.getAttribute('role'), 'slider');
  assert.equal(vt(knob), 'Titles starting with A, 3 songs');
  assert.equal(knob.getAttribute('aria-valuemax'), '3');
  assert.deepEqual(rows(arc), ['Almond', 'Apple', 'Avocado']);
  assert.equal(arc.el.querySelector('.sa-val').textContent, 'A');
  assert.equal(arc.el.querySelector('.sa-meta').textContent, '6 songs', 'the heading carries the whole count (R4-16)');
  assert.equal(arc.el.querySelector('.sa-valn').textContent, '3 songs', 'the letter carries its own count, beside it');
  const spk = arc.el.querySelector('.sa-spk');
  assert.equal(spk.getAttribute('role'), 'radiogroup');
  const radios = arc.el.querySelectorAll('.sa-spoke');
  assert.deepEqual(radios.map((b) => [b.textContent, b.getAttribute('aria-checked')]), [['All', 'true'], ['Genre', 'false'], ['Artist', 'false'], ['Year', 'false']]);
  assert.ok(arc.el.querySelectorAll('.sa-tk').length === 4 && arc.el.querySelectorAll('.sa-tk.on').length === 1, 'one tick per letter, the one under the pointer lit');
  assert.ok(radios.every((b) => /translate\(/.test(b.style.transform)), 'the spokes are placed on their ring');
  // the space above the dial is filled with what comes next on the dial: B, C and D under their own headings
  assert.deepEqual(allRows(arc), ['Almond', 'Apple', 'Avocado', 'Banana', 'Cherry', 'Date']);
  assert.deepEqual(arc.el.querySelectorAll('.sa-sect').map((e) => e.textContent), ['B', 'C', 'D']);
  assert.ok(arc.el.querySelectorAll('.sa-row').filter((b) => b.classList.contains('next')).length === 3, 'the next values\' rows are marked');
});

test('a song from a later value plays from there, its own value queued after it; a heading turns the dial to its value', async () => {
  const { arc, calls, knob } = makeArc();
  const cherry = arc.el.querySelectorAll('.sa-row').find((b) => b.querySelector('.sa-t').textContent === 'Cherry');
  cherry.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.play[0].tracks.map((t) => t.title), ['Cherry']);
  arc.el.querySelectorAll('.sa-secbtn')[2].click();   // D
  await frames(20);
  assert.equal(vt(knob), 'Titles starting with D, 1 song');
});

test('listPlan: the value under the pointer whole, then the next values until the list is full, never past the cap', async () => {
  const { listPlan } = await import('../src/songs/songs-arc.js');
  const B = (n) => ({ rows: Array.from({ length: n }, () => ({})) });
  assert.deepEqual(listPlan([B(1), B(3), B(50), B(9)], 0, { fill: 10, cap: 30 }), [{ b: 0, from: 0, to: 1 }, { b: 1, from: 0, to: 3 }, { b: 2, from: 0, to: 26 }]);
  assert.deepEqual(listPlan([B(60), B(2)], 0, { fill: 10, cap: 30 }), [{ b: 0, from: 0, to: 30 }], 'a big value fills the list on its own');
  assert.deepEqual(listPlan([B(2), B(2)], 1, { fill: 10, cap: 30 }), [{ b: 1, from: 0, to: 2 }], 'the last value: nothing after it');
  assert.deepEqual(listPlan([], 0), []);
});

test('arrow keys spin a value at a time, End / Home go to the ends, and the value is remembered per category', async () => {
  const { arc, knob, storage, calls } = makeArc();
  knob.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(vt(knob), 'Titles starting with B, 1 song');
  await frames(20);
  assert.deepEqual(rows(arc), ['Banana']);
  assert.ok(calls.buzz >= 1, 'a detent as a value passes');
  knob.dispatch('keydown', { key: 'End' });
  assert.equal(vt(knob), 'Titles starting with D, 1 song');
  knob.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(vt(knob), 'Titles starting with D, 1 song', 'the end is closed');
  assert.deepEqual(JSON.parse(storage.getItem('runout.songs.arc')), { cat: 'all', keys: { all: 'D' } });
  // a fresh arc on the same storage lands where this one stopped
  const again = makeArc({ storage });
  assert.equal(vt(again.knob), 'Titles starting with D, 1 song');
  knob.dispatch('keydown', { key: 'Home' });
  assert.equal(vt(knob), 'Titles starting with A, 3 songs');
});

test('a spoke tap sets the category; arrow keys move along the spokes; each category keeps its own value', async () => {
  const { arc, knob } = makeArc();
  const [, genre, artist, year] = arc.el.querySelectorAll('.sa-spoke');
  genre.click();
  assert.equal(genre.getAttribute('aria-checked'), 'true');
  assert.equal(vt(knob), 'Genre Folk, 1 song');
  assert.match(arc.el.querySelector('.sa-meta').textContent, /^\d+ genres? · 6 songs$/, 'the heading: how many genres, and every song (R4-16)');
  knob.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(vt(knob), 'Genre Jazz, 2 songs');
  await frames(20);
  assert.deepEqual(rows(arc), ['Banana', 'Apple'], 'artist by artist inside a genre: Mara before Zed');
  genre.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(artist.getAttribute('aria-checked'), 'true');
  assert.match(vt(knob), /^Artist (Mara|Zed), \d songs?$/);
  artist.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(year.getAttribute('aria-checked'), 'true');
  assert.equal(vt(knob), 'Year 1987, 1 song');
  year.dispatch('keydown', { key: 'Home' });
  assert.equal(vt(knob), 'Titles starting with A, 3 songs');
  genre.click();
  assert.equal(vt(knob), 'Genre Jazz, 2 songs', 'back on Genre: still on Jazz');
});

test('a tap on a song plays it and queues the rest of the value after it; Play all plays the value from the top', async () => {
  const { arc, calls } = makeArc();
  arc.el.querySelectorAll('.sa-row')[1].click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.play[0].tracks.map((t) => t.title), ['Apple', 'Avocado']);
  arc.el.querySelector('.sa-play').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls.play[1].tracks.map((t) => t.title), ['Almond', 'Apple', 'Avocado']);
});

test('dragging along the value ring spins the scale with the finger; a drag along the spokes changes category', () => {
  const { arc, knob, dial } = makeArc();
  const g = arcGeometry(412, 200, { landscape: false });
  const p = valuePitch(g, 4);
  const at = (r, th) => { const q = polar(g, r, th); return { clientX: q.x, clientY: q.y + DIAL_TOP }; };
  dial.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, ...at(g.R - 12, 0) });
  dial.dispatch('pointermove', { pointerId: 1, timeStamp: 10, ...at(g.R - 12, -1 * p) });
  dial.dispatch('pointermove', { pointerId: 1, timeStamp: 20, ...at(g.R - 12, -2 * p) });
  assert.equal(vt(knob), 'Titles starting with C, 1 song', 'two ticks to the left brings the value two on under the pointer');
  dial.dispatch('pointerup', { pointerId: 1, timeStamp: 400, ...at(g.R - 12, -2 * p) });
  assert.equal(vt(knob), 'Titles starting with C, 1 song');
  // a tap on a tick one to the right of the pointer goes there
  dial.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, ...at(g.R - 12, p) });
  dial.dispatch('pointerup', { pointerId: 2, timeStamp: 500, ...at(g.R - 12, p) });
  assert.equal(vt(knob), 'Titles starting with D, 1 song');
  // along the inner ring, the spoke under the finger wins
  const th = spokeThetas(g);
  dial.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0, ...at(g.rSpoke + 20, th[0]) });
  dial.dispatch('pointermove', { pointerId: 3, timeStamp: 600, ...at(g.rSpoke + 20, th[3]) });
  dial.dispatch('pointerup', { pointerId: 3, timeStamp: 700, ...at(g.rSpoke + 20, th[3]) });
  assert.equal(arc.el.querySelectorAll('.sa-spoke')[3].getAttribute('aria-checked'), 'true');
  assert.match(vt(knob), /^Year /);
});

test('no songs: the arc says so and offers a scan; the slider names no value', () => {
  const host = new El('div'); body.append(host);
  let scans = 0;
  const arc = mountArc(host, { getEntries: () => [], playFrom: async () => true, scanNow: () => { scans++; }, onZoomOut() {}, storage: memStore() });
  arc.onShow();
  assert.equal(arc.el.querySelector('.sa-empty').hidden, false);
  assert.equal(arc.el.querySelector('.sa-knob').getAttribute('aria-valuetext'), 'All: no songs');
  arc.el.querySelector('.sa-empty').querySelector('.sa-play').click();
  assert.equal(scans, 1);
});

function makeSongs(storage = memStore()) {
  const host = new El('div'); body.append(host);
  const s = mountSongs(host, { getTracks: () => LIB, playFrom: async () => true, storage, toast() {}, mixtapes: () => null });
  return { s, host, storage, list: host.querySelector('.sg'), arcEl: host.querySelector('.sa') };
}

test('Songs opens on the arc; fingers together (ctrl+wheel down) step out to the grid, then the list; fingers apart, the switch or Back return', () => {
  const { s, list, arcEl, storage } = makeSongs();
  assert.equal(s.layout, 'arc');
  assert.ok(list.hidden && !arcEl.hidden);
  arcEl.dispatch('wheel', { ctrlKey: true, deltaY: 120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(s.layout, 'grid', 'one notch out: the grid');
  assert.ok(!list.hidden && arcEl.hidden && list.classList.contains('sg-grid'));
  assert.equal(storage.getItem('runout.songs.layout'), 'grid');
  list.dispatch('wheel', { ctrlKey: true, deltaY: 120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(s.layout, 'list', 'one more: the list');
  assert.ok(!list.classList.contains('sg-grid'));
  assert.equal(s.zoomIn(), true); assert.equal(s.layout, 'grid', 'Back after a pinch: one rung in');
  assert.equal(s.zoomIn(), true); assert.equal(s.layout, 'arc');
  assert.equal(s.zoomIn(), false, 'on the arc there is nothing to zoom back into');
  list.dispatch('wheel', { ctrlKey: true, deltaY: -120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(s.layout, 'arc', 'ctrl+wheel up over the list (shown as the arc now): nothing moves past the end');
  s.setLayout('list');
  list.dispatch('wheel', { ctrlKey: true, deltaY: -120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(s.layout, 'grid', 'ctrl+wheel up over the list: back in to the grid');
  // ONE view switch (src/ui/view-switch.js), the page's rung bar: outside the arc and the list, the same cells on every rung (R2-09)
  const { host } = { host: list.parentNode };
  assert.equal(host.querySelectorAll('.vswitch').length, 1, 'one view switch, not one per rung');
  assert.equal(arcEl.querySelectorAll('.vswitch').length + list.querySelectorAll('.vswitch').length, 0, 'it is neither the arc\'s nor the list\'s own');
  const cells = host.querySelector('.sg-views').querySelectorAll('.hy-cell');
  assert.deepEqual(cells.map((c) => c.dataset.rung), ['arc', 'grid', 'list']);
  assert.deepEqual(cells.map((c) => c.getAttribute('aria-label')), ['Arc: the songs dial', 'Grid', 'List'], 'icons, named for screen readers');
  cells[0].click();
  assert.equal(s.layout, 'arc');
  assert.deepEqual(cells.map((c) => c.getAttribute('aria-checked')), ['true', 'false', 'false']);
  cells[2].click();
  assert.equal(s.layout, 'list', 'the List cell on the arc');
  assert.equal(s.zoomIn(), true); assert.equal(s.layout, 'arc', 'Back from a list reached by the switch: straight back to the arc');
  cells[1].click();
  assert.equal(s.layout, 'grid', 'the Grid cell on the arc');
  assert.deepEqual(cells.map((c) => c.getAttribute('aria-checked')), ['false', 'true', 'false'], 'the switch follows the rung');
  cells[2].click(); assert.equal(s.layout, 'list');
  list.dispatch('wheel', { ctrlKey: true, deltaY: -120, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(cells[1].getAttribute('aria-checked'), 'true', 'a pinch moves the switch too');
});

test('the grid draws tiles two across on a phone, each with its record glyph; arrow keys move across and down', () => {
  const st = memStore(); st.setItem('runout.songs.layout', 'grid');
  const { s, list } = makeSongs(st);
  assert.equal(s.layout, 'grid');
  const items = list.querySelectorAll('.sg-item');
  assert.ok(items.length >= 6, 'every tile is drawn');
  const tf = (title) => items.find((r) => r.querySelector('.sg-title').textContent === title).style.transform;
  assert.match(tf('Almond'), /^translate\(0px, 0px\)$/);
  assert.match(tf('Apple'), /^translate\([1-9]\d*px, 0px\)$/, 'the second tile sits beside the first');
  assert.match(tf('Avocado'), /^translate\(0px, [1-9]\d*px\)$/, 'the third starts the next row');
  // R3-10: a song on an album wears its album's sleeve (the cover the Records carousel paints for it), no letter
  const art = items.find((r) => r.querySelector('.sg-title').textContent === 'Banana').querySelector('.sg-art');
  assert.equal(art.dataset.art, 'cover'); assert.equal(art.textContent, '');
  const sc = list.querySelector('.sg-scroll');
  sc.dispatch('keydown', { key: 'ArrowDown' }); assert.equal(s.state.cursor, 2, 'down: one row of two');
  sc.dispatch('keydown', { key: 'ArrowRight' }); assert.equal(s.state.cursor, 3);
});

test('Songs remembers the last view; a remembered list opens as the list', () => {
  const st = memStore(); st.setItem('runout.songs.layout', 'list');
  const { s, list, arcEl } = makeSongs(st);
  assert.equal(s.layout, 'list');
  assert.ok(!list.hidden && arcEl.hidden);
  assert.ok(list.querySelectorAll('.sg-item').length >= 6, 'the list draws its rows');
  const junk = memStore(); junk.setItem('runout.songs.layout', 'shelf');
  assert.equal(makeSongs(junk).s.layout, 'arc', 'an unknown view falls back to the arc');
});

test('with motion: a flick coasts, then the dial comes to rest exactly on a value and remembers it', async () => {
  win.reduce = false;
  try {
    const many = Array.from({ length: 26 }, (_, i) => T(String.fromCharCode(65 + i) + ' song'));
    const { arc, knob, dial, storage } = makeArc({ tracks: many });
    const g = arcGeometry(412, 200, { landscape: false }), p = valuePitch(g, 26);
    const at = (th) => { const q = polar(g, g.R - 12, th); return { clientX: q.x, clientY: q.y + DIAL_TOP }; };
    dial.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, timeStamp: 0, ...at(0) });
    for (let i = 1; i <= 5; i++) dial.dispatch('pointermove', { pointerId: 1, timeStamp: i * 10, ...at(-i * p * 0.6) });
    dial.dispatch('pointerup', { pointerId: 1, timeStamp: 55, ...at(-3 * p) });
    await frames(2500);
    const i = arc.state.index;
    assert.ok(i > 3, `the flick carried on past where the finger let go (${i})`);
    assert.ok(Math.abs(arc.state.rotation - i * p) < 1e-9, 'at rest on a value');
    assert.equal(JSON.parse(storage.getItem('runout.songs.arc')).keys.all, String.fromCharCode(65 + i));
    assert.equal(vt(knob), `Titles starting with ${String.fromCharCode(65 + i)}, 1 song`);
    // a keyboard step eases there too, and lands exactly
    knob.dispatch('keydown', { key: 'ArrowLeft' });
    await frames(700);
    assert.equal(arc.state.index, i - 1);
    assert.ok(Math.abs(arc.state.rotation - (i - 1) * p) < 1e-9);
  } finally { win.reduce = true; }
});
