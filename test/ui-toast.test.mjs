// The one toast (src/ui/toast.js, review R1-06): its pure rules (how long, how it is cut, what is a repeat, which zone is clear) and its queue
// on a tiny stand-in DOM (one note at a time, an equal note is not stacked, a screen change ends the note). The real placement on screen is
// checked by the CI tour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { noteMs, clipText, admit, pickZone, findSpot, REPEAT_MS, toast, toastScreenChanged, _resetToast, _toastState, TOAST_ID } from '../src/ui/toast.js';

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
  assert.equal(admit('Right now: Daytime', 'info', { recent, now, again: true }), 'show');   // the answer to the person's own Rescan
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

// wave 2: a note never covers a control. It finds a clear band, near the header first; wraps narrower into a gap; takes the header's
// non-interactive part (the title) only when the body has nothing clear; and says so (null) when nothing at all is clear.
const meets = (a, b) => Math.min(a.left + a.w, b.right) - Math.max(a.left, b.left) > 0 && Math.min(a.top + a.h, b.bottom) - Math.max(a.top, b.top) > 0;
test('findSpot: just under the header when that is clear (the turntable: the disc under the header has no controls)', () => {
  const keys = [{ left: 30, right: 230, top: 600, bottom: 730 }, { left: 300, right: 356, top: 720, bottom: 776 }];
  const head = [{ left: 6, right: 54, top: 4, bottom: 52 }, { left: 74, right: 344, top: 4, bottom: 52 }];
  const s = findSpot({ W: 360, H: 780, sizes: [{ w: 200, h: 40 }], obstacles: [...head, ...keys], top: 56, bottom: 720 });
  assert.ok(s && s.where === 'body' && s.top < 780 * 0.4, JSON.stringify(s));
  for (const o of [...head, ...keys]) assert.ok(!meets(s, o));
});
test('findSpot: skips a row of chips under the header and lands in the clear band below it', () => {
  const chips = [{ left: 14, right: 255, top: 56, bottom: 100 }, { left: 14, right: 190, top: 105, bottom: 155 }, { left: 75, right: 330, top: 290, bottom: 600 }, { left: 0, right: 360, top: 640, bottom: 780 }];
  const s = findSpot({ W: 360, H: 780, sizes: [{ w: 190, h: 40 }], obstacles: chips, top: 56, bottom: 714 });
  assert.ok(s && s.top >= 155 && s.top + s.h <= 290, JSON.stringify(s));
});
test('findSpot: wraps narrower into a side gap when no full-width band is clear', () => {
  const rows = [];
  for (let y = 0; y < 780; y += 46) rows.push({ left: 14, right: 346, top: y, bottom: y + 44 });
  rows.splice(9, 1, { left: 14, right: 117, top: 9 * 46, bottom: 9 * 46 + 44 });   // one short row ("Pick several") leaves a gap to its right
  const s = findSpot({ W: 360, H: 780, sizes: [{ w: 300, h: 40 }, { w: 220, h: 40 }], obstacles: rows, top: 56, bottom: 780 });
  assert.ok(s && s.left > 117 && s.size === 1, JSON.stringify(s));
  for (const o of rows) assert.ok(!meets(s, o));
});
test('findSpot: the header title when the body is full; null when nothing is clear', () => {
  const body = [{ left: 0, right: 360, top: 60, bottom: 780 }];
  const head = [{ left: 6, right: 54, top: 4, bottom: 52 }, { left: 296, right: 344, top: 4, bottom: 52 }];   // Back and Lock; the title between
  const s = findSpot({ W: 360, H: 780, sizes: [{ w: 200, h: 40 }], obstacles: [...head, ...body], top: 56, bottom: 780 });
  assert.ok(s && s.where === 'header' && s.left > 54 && s.left + s.w < 296, JSON.stringify(s));
  assert.equal(findSpot({ W: 360, H: 780, sizes: [{ w: 200, h: 40 }], obstacles: [{ left: 0, right: 360, top: 0, bottom: 780 }] }), null);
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
