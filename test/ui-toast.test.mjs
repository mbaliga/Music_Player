// The one toast (src/ui/toast.js, review R1-06): its pure rules (how long, how it is cut, what is a repeat, which zone is clear) and its queue
// on a tiny stand-in DOM (one note at a time, an equal note is not stacked, a screen change ends the note). The real placement on screen is
// checked by the CI tour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { noteMs, clipText, admit, pickZone, REPEAT_MS, toast, toastScreenChanged, _resetToast, _toastState, TOAST_ID } from '../src/ui/toast.js';

test('a note stays long enough to read, and not forever', () => {
  assert.equal(noteMs(''), 3500);
  assert.ok(noteMs('x'.repeat(60)) > noteMs('x'.repeat(10)));
  assert.equal(noteMs('x'.repeat(500)), 9000);
  assert.equal(noteMs('anything', 4500), 4500);
});

test('a runaway note is cut at a word boundary, never inside a word', () => {
  const long = 'Cannot play this track because ' + 'the file is damaged '.repeat(12);
  const c = clipText(long);
  assert.ok(c.length <= 160 && c.endsWith('…'));
  const words = long.split(' ');
  const kept = c.slice(0, -1).split(' ');
  assert.ok(words.includes(kept[kept.length - 1]), 'the last word kept is whole: ' + kept[kept.length - 1]);
  assert.equal(clipText('  Found   36 songs '), 'Found 36 songs');
});

test('repeats: on screen extends, queued is skipped, a routine note shown recently is skipped, an error may come back', () => {
  const now = 1e6;
  assert.equal(admit('A', 'info', { current: { text: 'A' }, now }), 'extend');
  assert.equal(admit('B', 'info', { current: { text: 'A' }, queue: [{ text: 'B' }], now }), 'skip');
  const recent = new Map([['Right now: Daytime', now - 2000]]);
  assert.equal(admit('Right now: Daytime', 'info', { recent, now }), 'skip');
  assert.equal(admit('Right now: Daytime', 'info', { recent, now: now + REPEAT_MS }), 'show');
  assert.equal(admit('Right now: Daytime', 'error', { recent, now }), 'show');
  assert.equal(admit('', 'info', {}), 'skip');
});

test('the zone: the first one clear of controls wins; else the one covering the least', () => {
  const box = { width: 300, height: 44, centerX: 200 };
  const zones = [{ edge: 'top', y: 64 }, { edge: 'bottom', y: 700 }];
  const chipsUnderHeader = [{ left: 20, right: 380, top: 70, bottom: 110 }];
  assert.equal(pickZone(zones, box, chipsUnderHeader).edge, 'bottom');
  assert.equal(pickZone(zones, box, []).edge, 'top');
  const keysAtBottom = [{ left: 40, right: 360, top: 660, bottom: 700 }];
  assert.equal(pickZone(zones, box, keysAtBottom).edge, 'top');
  const both = [{ left: 190, right: 210, top: 70, bottom: 80 }, ...keysAtBottom];
  const z = pickZone(zones, box, both);
  assert.equal(z.edge, 'top'); assert.ok(z.overlap > 0);
});

// ── a stand-in DOM ─────────────────────────────────────────────────────────
function fakeDoc() {
  const byId = new Map();
  const mk = (tag) => {
    const e = {
      tagName: tag.toUpperCase(), children: [], dataset: {}, attrs: {}, hidden: false, isConnected: true, className: '', _id: '', _text: '',
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } },
      classList: { contains: () => false },
      get id() { return this._id; }, set id(v) { this._id = v; byId.set(v, this); },
      get textContent() { return this._text; }, set textContent(v) { this._text = String(v); },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      append(...k) { this.children.push(...k); }, appendChild(k) { this.children.push(k); return k; }, replaceChildren(...k) { this.children = k; },
      querySelector: () => null, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 50, right: 350, top: 0, bottom: 44, width: 300, height: 44 }),
    };
    return e;
  };
  const body = mk('body');
  return { body, createElement: mk, getElementById: (id) => byId.get(id) || null, querySelector: () => null, querySelectorAll: () => [], defaultView: { innerWidth: 400, innerHeight: 800 } };
}

test('one note at a time, polite by default; an equal note is not stacked; a screen change ends the note and the next one shows', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  _resetToast();
  const doc = fakeDoc();
  toast('Found 36 songs', { doc });
  const el = doc.getElementById(TOAST_ID);
  assert.ok(el && !el.hidden);
  assert.equal(el.attrs['aria-live'], 'polite'); assert.equal(el.attrs.role, 'status');
  assert.equal(_toastState().msgEl.textContent, 'Found 36 songs');
  toast('Found 36 songs', { doc });                                 // the same: not queued again
  toast('Right now: Daytime', { doc, tone: 'warn', assertive: true });
  assert.equal(_toastState().queue.length, 1);
  assert.equal(_toastState().msgEl.textContent, 'Found 36 songs');  // still the first: one at a time
  toastScreenChanged();
  assert.ok(el.hidden);
  t.mock.timers.tick(200);
  assert.equal(_toastState().msgEl.textContent, 'Right now: Daytime');
  assert.equal(el.dataset.tone, 'warn'); assert.equal(el.attrs['aria-live'], 'assertive');
  assert.ok(el.style.top || el.style.bottom, 'placed in a zone');
  t.mock.timers.tick(10000);
  assert.ok(el.hidden);
  toast('Found 36 songs', { doc });                                 // shown a moment ago: it does not come back on the next screen
  assert.ok(el.hidden);
  _resetToast();
});
