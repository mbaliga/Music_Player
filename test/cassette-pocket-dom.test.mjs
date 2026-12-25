// The Pocket player's keys (src/cassette/walkman.js walkmanSkin) on a tiny stand-in DOM: the transport latches, REW / FF hold to wind,
// AUTO latches with its lamp, FLIP is momentary, the side and the blinking note are marked with data-on (lit in the accent by CSS).
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkmanSkin, walkmanKeys } from '../src/cassette/walkman.js';

class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {}; this._text = ''; const self = this;
    this.classList = { add: (c) => { const s = new Set(self._c()); s.add(c); self.attrs.class = [...s].join(' '); }, remove: (c) => { self.attrs.class = self._c().filter((x) => x !== c).join(' '); },
      toggle: (c, on) => { const want = on === undefined ? !self._c().includes(c) : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; }, contains: (c) => self._c().includes(c) }; }
  _c() { return String(this.attrs.class || '').split(/\s+/).filter(Boolean); }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  set textContent(v) { this._text = String(v); } get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  closest(sel) { const k = sel.slice(1); for (let n = this; n; n = n.parentNode) if (n._c && n._c().includes(k)) return n; return null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(type) { const e = { type, target: this, preventDefault() {}, key: '' }; for (let n = this; n; n = n.parentNode) for (const f of n.listeners[type] || []) f(e); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
}
globalThis.document = { createElementNS: (_, tag) => new El(tag) };

function mount(state = {}) {
  const groups = { readout: new El('g'), keys: new El('g') }, calls = [];
  const api = new Proxy({}, { get: (_, k) => (...a) => calls.push([k, ...a]) });
  const X = { svg: new El('svg'), api, state: { loaded: true, side: 'A', auto: true, playing: false, time: 0, msg: '', ...state }, $: (id) => groups[id], url: (id) => `url(#${id})` };
  const skin = walkmanSkin(X);
  const key = (id) => groups.keys.all().find((e) => e.getAttribute('data-key') === id);
  const part = (sel) => groups.readout.all().filter((e) => Object.entries(sel).every(([k, v]) => e.getAttribute(k) === v));
  return { X, skin, calls, key, part, groups };
}

test('every key is a labelled role=button with a focus ring; AUTO and FLIP are the player\'s own keys', () => {
  const { key } = mount();
  for (const k of walkmanKeys()) {
    const g = key(k.id);
    assert.ok(g, k.id); assert.equal(g.getAttribute('role'), 'button'); assert.equal(g.getAttribute('tabindex'), '0');
    assert.ok(g.getAttribute('aria-label').length > 3);
    assert.ok(g.all().some((e) => e._c().includes('ring')), `${k.id} focus ring`);
  }
  assert.ok(key('auto')._c().includes('side-key') && key('flip')._c().includes('side-key'));
});

test('play toggles, stop and eject act, REW / FF hold and release, AUTO asks for the other state, FLIP flips', () => {
  const { key, calls } = mount();
  key('play').fire('pointerdown'); key('stop').fire('pointerdown'); key('eject').fire('pointerdown');
  key('ff').fire('pointerdown'); key('ff').fire('pointerup');
  key('rew').fire('pointerdown'); key('rew').fire('pointercancel');
  key('auto').fire('pointerdown'); key('flip').fire('pointerdown');
  assert.deepEqual(calls.map((c) => c.join(':')), ['toggle', 'stop', 'eject', 'hold:1', 'release', 'hold:-1', 'release', 'auto:false', 'flip']);
});

test('paint: the play key latches while playing, AUTO and its lamp follow the state, the side and the note are data-on, the counter reads mm:ss', () => {
  const { X, skin, key, part } = mount({ playing: true, side: 'B', auto: true, time: 125, msg: 'FLIP TAPE' });
  skin.paint(true);
  assert.ok(key('play')._c().includes('down')); assert.equal(key('play').getAttribute('aria-pressed'), 'true');
  assert.ok(key('auto')._c().includes('down'));
  assert.equal(key('auto').all().find((e) => e._c().includes('wm-lamp')).getAttribute('data-on'), 'true');
  assert.equal(part({ 'data-side': 'B' })[0].getAttribute('data-on'), 'true');
  assert.equal(part({ 'data-side': 'A' })[0].getAttribute('data-on'), 'false');
  assert.equal(part({ 'data-part': 'counter' })[0].textContent, '02:05');
  const msg = part({ 'data-part': 'side-msg' })[0];
  assert.ok(['FLIP TAPE', ''].includes(msg.textContent));                 // it blinks
  X.state.auto = false; X.state.playing = false; skin.paint(false);
  assert.ok(!key('auto')._c().includes('down') && !key('play')._c().includes('down'));
  // no fixed amber anywhere: the lit colour comes from CSS
  assert.ok(part({}).every((e) => !/ffb347/i.test(JSON.stringify(e.attrs))));
});
