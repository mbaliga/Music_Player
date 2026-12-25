// The Hyle components Settings is built from (R1-19), on the small stand-in DOM: the confirmation pop-up (src/ui/confirm.js), the capsule
// text field with its status badge and the light/dark capsule with Auto (src/settings/controls.js), and the settings behind them
// (appearance.auto and appearance.darkTone: src/settings/settings.js, apply.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, byText, flush } from './radio-cloud/fake-dom.mjs';
import { createSettingsStore, validate, SETTINGS_KEY } from '../src/settings/settings.js';
import { planAppearance, effectiveMode } from '../src/settings/apply.js';

const { confirmDialog } = await import('../src/ui/confirm.js');
const { capField, themeSwitch, seg, neck } = await import('../src/settings/controls.js');
const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const withBody = () => { const d = installDom(); d.doc.body = d.doc.createElement('body'); return d; };

test('confirmDialog: a large question, the filled answer, "Take me back" under it; true only on the answer', async () => {
  const { doc, uninstall } = withBody();
  try {
    const opener = doc.createElement('button'); opener.focus();
    let p = confirmDialog({ message: 'Remove your Claude key?', confirm: 'Remove key', doc });
    const d = doc.body.children[0];
    assert.equal(d.tagName, 'DIALOG'); assert.equal(d.className, 'hy-sheet'); assert.equal(d.getAttribute('role'), 'alertdialog');
    assert.ok(d.hasAttribute('open'));
    const [q, go, back] = d.children;
    assert.equal(q.className, 'hy-sheet-q'); assert.equal(q.textContent, 'Remove your Claude key?');
    assert.equal(go.className, 'hy-sheet-go'); assert.equal(go.textContent, 'Remove key');
    assert.equal(back.className, 'hy-sheet-back'); assert.equal(back.textContent, 'Take me back');
    assert.equal(doc.activeElement, back, 'focus starts on the safe answer');
    assert.equal(d.getAttribute('aria-labelledby'), q.id);
    back.click();
    assert.equal(await p, false);
    assert.equal(doc.body.children.length, 0, 'gone once answered');
    assert.equal(doc.activeElement, opener, 'focus goes back where it was');
    p = confirmDialog({ message: 'Clear recents?', confirm: 'Clear recents', doc });
    doc.body.children[0].children[1].click();
    assert.equal(await p, true);
    p = confirmDialog({ message: 'x', doc });
    doc.body.children[0].dispatch('keydown', { key: 'Escape' });
    assert.equal(await p, false, 'Escape is Take me back');
    p = confirmDialog({ message: 'first', doc });
    const p2 = confirmDialog({ message: 'second', doc });
    assert.equal(await p, false, 'a second pop-up closes the first as Take me back');
    assert.equal(doc.body.children.length, 1);
    doc.body.children[0].children[2].click(); assert.equal(await p2, false);
  } finally { uninstall(); }
  assert.equal(await confirmDialog({ message: 'no document', doc: null }), false, 'never throws without a document');
});

test('confirm.js sets every text with textContent and the shared contract signature', () => {
  const src = readFileSync(new URL('../src/ui/confirm.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /innerHTML/);
  assert.match(src, /export function confirmDialog\(\{ message, confirm = 'Remove', cancel = 'Take me back', danger = true, doc = /);
});

test('capField: the badge says the state (dot, "!", tick, asterisk, off) and the reason is written under the field', () => {
  const { host, doc, uninstall } = installDom();
  try {
    let saved = false;
    const f = capField({ label: 'Server address', check: (v) => (v.startsWith('https://') ? null : 'The server needs https.'), saved: () => saved });
    host.append(f.el);
    const cap = f.el.children[0], hint = f.el.children[1];
    assert.equal(f.el.className, 'hy-capf'); assert.equal(cap.className, 'hy-cap'); assert.equal(f.input.getAttribute('aria-label'), 'Server address');
    assert.equal(cap.getAttribute('data-glyph'), 'dot'); assert.ok(hint.hidden);
    f.input.value = 'http://192.168.1.5'; f.input.dispatch('input');
    assert.equal(cap.getAttribute('data-glyph'), 'alert'); assert.equal(cap.getAttribute('data-wash'), 'signal');
    assert.equal(hint.hidden, false); assert.equal(hint.textContent, 'The server needs https.');
    assert.equal(f.input.getAttribute('aria-invalid'), 'true'); assert.equal(f.input.getAttribute('aria-describedby'), hint.id);
    f.input.value = 'https://music.example.com'; f.input.dispatch('input');
    assert.equal(cap.getAttribute('data-glyph'), 'check'); assert.ok(hint.hidden);
    f.input.focus(); f.input.dispatch('focus');
    assert.equal(cap.getAttribute('data-wash'), 'focus');
    f.clear(); saved = true; f.settle();
    assert.equal(cap.getAttribute('data-glyph'), 'check', 'a saved secret: tick with an empty field');
    f.setError('The server said no.');
    assert.equal(cap.getAttribute('data-glyph'), 'alert'); assert.equal(hint.textContent, 'The server said no.');
    const r = capField({ label: 'City', required: true });
    assert.equal(r.el.children[0].getAttribute('data-glyph'), 'star', 'needed: the violet asterisk');
    assert.equal(r.report(), false); assert.equal(r.el.children[1].textContent, 'Needed');
    r.input.disabled = true; r.settle();
    assert.equal(r.el.children[0].getAttribute('data-glyph'), 'off');
    void doc;
  } finally { uninstall(); }
});

test('seg: the choice capsule markup the stylesheet fills (radiogroup of .hy-cell radios, arrow keys move the choice)', () => {
  const { host, doc, uninstall } = installDom();
  try {
    let v = 'b';
    const s = seg('View', [{ value: 'a', label: 'Carousel' }, { value: 'b', label: 'Grid' }, { value: 'c', label: 'List' }], () => v, (x) => { v = x; });
    host.append(s.el);
    assert.equal(s.el.getAttribute('role'), 'radiogroup'); assert.match(s.el.className, /hy-cells/);
    const cells = s.el.children;
    assert.deepEqual(cells.map((c) => c.getAttribute('aria-checked')), ['false', 'true', 'false']);
    assert.deepEqual(cells.map((c) => c.tabIndex), [-1, 0, -1]);
    cells[1].focus(); s.el.dispatch('keydown', { key: 'ArrowRight' });
    assert.equal(v, 'c'); assert.equal(cells[2].getAttribute('aria-checked'), 'true'); assert.equal(doc.activeElement, cells[2]);
  } finally { uninstall(); }
});

test('themeSwitch: the capsule says Light or Dark and turns to the other; Auto is pressed or not, and the neck is full only with Auto', () => {
  const { host, uninstall } = installDom();
  try {
    const st = { light: false, auto: true };
    const t = themeSwitch({ isLight: () => st.light, isAuto: () => st.auto, setLight: (on) => { st.auto = false; st.light = on; }, setAuto: (on) => { st.auto = on; } });
    host.append(t.el);
    assert.equal(t.el.getAttribute('role'), 'group'); assert.equal(t.el.getAttribute('aria-label'), 'Light or dark');
    assert.equal(t.sky.textContent, 'Dark'); assert.equal(t.sky.dataset.v, 'dark'); assert.equal(t.sky.getAttribute('aria-label'), 'Dark. Press for light.');
    assert.equal(t.auto.getAttribute('aria-pressed'), 'true');
    const neckD = () => t.el.children[0].children[0].getAttribute('d');
    const full = neckD();
    t.sky.click();
    assert.deepEqual(st, { light: true, auto: false }, 'a hand on the capsule ends Auto');
    assert.equal(t.sky.textContent, 'Light'); assert.equal(t.sky.dataset.v, 'light'); assert.equal(t.auto.getAttribute('aria-pressed'), 'false');
    assert.notEqual(neckD(), full, 'the neck thins to a thread once a hand has set it');
    t.auto.click(); assert.equal(st.auto, true); assert.equal(neckD(), full);
    assert.equal(t.sky.dataset.part, 'theme-sky'); assert.equal(t.auto.dataset.part, 'theme-auto');
  } finally { uninstall(); }
  assert.match(neck(22, 48, 1), /^M[\d.]+ -[\d.]+Q24 /); assert.notEqual(neck(22, 48, 0), neck(22, 48, 1));
});

test('appearance.auto and appearance.darkTone: Auto follows the phone, dark uses the tone; the theme and the tone stay in step', () => {
  const s = (a) => ({ appearance: { theme: 'dark', darkTone: 'dark', auto: false, accent: 'violet', ...a } });
  assert.equal(planAppearance(s({ auto: true }), { systemLight: true }).theme, 'light');
  assert.equal(planAppearance(s({ auto: true, darkTone: 'oled' }), { systemLight: false }).theme, 'oled');
  assert.deepEqual([planAppearance(s({ auto: true, darkTone: 'oled' })).attrs['data-theme'], planAppearance(s({ auto: true, darkTone: 'oled' })).attrs['data-tone']], ['dark', null]);
  assert.equal(planAppearance(s({ theme: 'light' }), { systemLight: false }).theme, 'light', 'without Auto the phone has no say');
  assert.equal(effectiveMode(s({ auto: true }), true), 'light');
  const st = mem(); const store = createSettingsStore({ storage: st });
  assert.equal(store.get('appearance.auto'), false); assert.equal(store.get('appearance.darkTone'), 'dark');
  store.set('appearance.theme', 'oled'); assert.equal(store.get('appearance.darkTone'), 'oled', 'choosing OLED black is also the tone');
  store.set('appearance.theme', 'light'); assert.equal(store.get('appearance.darkTone'), 'oled', 'Light keeps the tone for later');
  store.set('appearance.darkTone', 'dark'); assert.equal(store.get('appearance.theme'), 'light', 'a tone chosen in Light waits');
  store.set('appearance.theme', 'oled'); store.set('appearance.darkTone', 'dark'); assert.equal(store.get('appearance.theme'), 'dark', 'a tone chosen in the dark shows at once');
  assert.equal(store.set('appearance.darkTone', 'light'), false);
  // a saved OLED choice from before the tone existed keeps its tone
  assert.equal(validate({ v: 1, appearance: { theme: 'oled' } }).appearance.darkTone, 'oled');
  assert.equal(createSettingsStore({ storage: mem({ [SETTINGS_KEY]: JSON.stringify({ v: 1, appearance: { theme: 'oled' } }) }) }).get('appearance.darkTone'), 'oled');
});

test('boot-theme.js paints Auto before first paint, from the phone\'s own setting', () => {
  const src = readFileSync(new URL('../src/boot-theme.js', import.meta.url), 'utf8');
  assert.match(src, /appearance\.auto === true/); assert.match(src, /prefers-color-scheme: light/); assert.match(src, /darkTone === 'oled'/);
});

void byText; void flush;
