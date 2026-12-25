// Review round 2, Hyle and Settings: the one view switch of the pinch ladder (R2-09), the 24 Dec rulings on action keys, state controls and
// the one chosen look (R2-10), the sun / crescent moon and the clock (R2-15), the privacy wording (R2-17), and the Sources keys asleep until
// there is an address (R2-26).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, byText } from './radio-cloud/fake-dom.mjs';
import { createSettingsStore } from '../src/settings/settings.js';
import { checkServerUrl } from '../src/sources/subsonic.js';
import { createViewSwitch, placeViewSwitch, rungIcon, RUNG_ICONS } from '../src/ui/view-switch.js';
import { shelfLadder } from '../src/browse/shelf.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const { mountSettings, secretsLine, INTERNET_ASKED, INTERNET_AUTO } = await import('../src/settings/page.js');
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// ── R2-09 ────────────────────────────────────────────────────────────────────
test('R2-09: the view switch is one radiogroup of named icon cells; the first rung is the collection\'s own view', () => {
  const d = installDom();
  try {
    const picks = [];
    const sw = createViewSwitch({ doc: document, collection: 'radio', rungs: [{ key: 'bespoke', label: 'Tuner' }, { key: 'grid', label: 'Grid' }, { key: 'list', label: 'List' }], onPick: (k, i) => picks.push([k, i]) });
    assert.match(sw.el.className, /\bhy-cells\b/); assert.match(sw.el.className, /\bvswitch\b/);
    assert.equal(sw.el.getAttribute('role'), 'radiogroup');
    assert.deepEqual(sw.buttons.map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-checked'), b.dataset.rung]), [['Tuner', 'true', 'bespoke'], ['Grid', 'false', 'grid'], ['List', 'false', 'list']]);
    sw.buttons[2].click();
    assert.deepEqual(picks, [['list', 2]]); assert.equal(sw.index, 2);
    assert.deepEqual(sw.buttons.map((b) => b.tabIndex), [-1, -1, 0], 'only the chosen cell is a Tab stop');
    sw.set(1);
    assert.equal(sw.buttons[1].getAttribute('aria-checked'), 'true');
    assert.equal(picks.length, 1, 'set() paints without an event');
    // placed straight under the page's header, once
    const page = document.createElement('section'), head = document.createElement('header'), body = document.createElement('div');
    head.className = 'page-head'; page.append(head, body);
    const row = placeViewSwitch(page, sw);
    assert.equal(page.children[1], row, 'right after the header');
    assert.equal(placeViewSwitch(page, sw), row, 'one row per page');
  } finally { d.uninstall(); }
});

test('R2-09: every collection uses the same icon set; the bespoke rung takes the collection\'s own icon', () => {
  for (const c of ['albums', 'mixtapes', 'radio', 'songs']) assert.equal(rungIcon(c, 'bespoke'), RUNG_ICONS[c]);
  for (const k of ['grid', 'grid-small', 'list', 'bin', 'spines']) assert.match(RUNG_ICONS[k], /^<svg /);
  assert.equal(rungIcon('albums', 'grid'), rungIcon('mixtapes', 'grid'));
});

test('R2-09: a page\'s own extra rung can stand before a shared one (the mixtapes\' spines sit between the small grid and the list)', () => {
  const L = shelfLadder('Stack', [{ key: 'spines', label: 'Spines', before: 'list', mount() {} }]);
  assert.deepEqual(L.rungs.map((r) => r.key), ['bespoke', 'grid', 'grid-small', 'spines', 'list']);
  const A = shelfLadder('Carousel', [{ key: 'bin', label: 'Record bin', mount() {} }]);
  assert.deepEqual(A.rungs.map((r) => r.key), ['bespoke', 'bin', 'grid', 'grid-small', 'list']);
});

test('R2-09: no screen keeps a view switch of its own beside the shared one', () => {
  assert.doesNotMatch(read('src/mixtape-ui.js'), /mt-view-cell|'Shelf view'/, 'Mixtapes: no Stack / Spines switch');
  assert.doesNotMatch(read('src/radio/tuner.js'), /tuner-all/, 'Radio: no All key on the set');
  assert.doesNotMatch(read('src/songs/songs-arc.js'), /sa-views/, 'Songs: no second capsule on the arc');
  for (const f of ['src/main.js', 'src/mixtape-ui.js', 'src/radio-player.js']) assert.match(read(f), /ensure\w*Shelf\(\);/, f + ' mounts its shelf (and so its switch) up front');
  assert.match(read('src/songs/songs-view.js'), /createViewSwitch\(/);
});

// ── R2-10 ────────────────────────────────────────────────────────────────────
const css = read('src/hyle/hyle.css');
const rule = (sel) => { const i = css.indexOf(sel + ' {'); assert.ok(i >= 0, 'rule ' + sel); return css.slice(i, css.indexOf('}', i)); };

test('R2-10: action keys are hard squares (no pill), with a round part per act', () => {
  const base = rule('.hy-btn, .st-btn');
  assert.match(base, /border-radius: var\(--hy-hard\)/); assert.doesNotMatch(base, /999px/);
  for (const act of ['send', 'back', 'keep', 'copy', 'join', 'reduce', 'find', 'remove']) assert.match(css, new RegExp(`\\[data-hy-act="${act}"\\]`), act);
  assert.match(css, /\[data-form="more"\]::after/, 'a key that opens choices shows its outlets');
});

test('R2-10: Settings keys carry their act; destructive keys are drawn as remove', () => {
  const d = installDom();
  try {
    const sources = { get: () => ({ url: '', user: '', hasPassword: false }), checkUrl: (u) => checkServerUrl(u), save: () => ({ ok: true }), test: async () => ({ ok: true }), sync: async () => ({ ok: true }),
      status: () => ({ phase: 'off' }), transcode: () => false, setTranscode() {}, shown: () => true, setShown() {}, forget() {} };
    mountSettings(d.host, { store: createSettingsStore({ storage: mem() }), sources, about: { build: 'x', walkthrough() {} } });
    const act = (label) => byText(d.host, 'button', label).getAttribute('data-hy-act');
    assert.equal(act('Test'), 'find'); assert.equal(act('Sync now'), 'join'); assert.equal(act('Forget this server'), 'remove'); assert.equal(act('Show the tour again'), 'back');
  } finally { d.uninstall(); }
});

test('R2-10: state controls are squarish outside; one chosen look (accent-ink fill, contrast name) for chips, sorts and speeds', () => {
  assert.match(rule('.hy-cells.state'), /border-radius: var\(--hy-hard-cell, 2\.4px\)/);
  const chosen = css.slice(css.indexOf(':root :is(.sort-chip.active'), css.indexOf('}', css.indexOf(':root :is(.sort-chip.active')));
  for (const s of ['.sort-chip.active', '.so-chip.on', '.sg-chip[aria-pressed="true"]', '.tl-chip[aria-pressed="true"] .tl-pill']) assert.ok(chosen.includes(s), s);
  assert.match(chosen, /background: var\(--hy-accent-ink\)/); assert.match(chosen, /color: var\(--hy-on-accent-ink\)/);
  assert.doesNotMatch(css, /\.so-chip\.on \{ background: var\(--ink\)/, 'no second (cream) chosen look');
  const songs = read('src/songs/songs.css');
  const spoke = songs.slice(songs.indexOf('.sa-spoke.on {'), songs.indexOf('}', songs.indexOf('.sa-spoke.on {')));
  assert.doesNotMatch(spoke, /underline/, 'the arc marks its chosen spoke by fill, not an underline');
  assert.match(spoke, /background-color: var\(--hy-accent-ink\)/);
});

test('R2-10: Repeat and the sleep timer are state controls; other segments stay choices', async () => {
  const d = installDom();
  try {
    const { seg } = await import('../src/settings/controls.js');
    assert.match(seg('Repeat', [{ value: 'off', label: 'Off' }, { value: 'all', label: 'All' }], () => 'off', () => {}).el.className, /\bstate\b/);
    assert.match(seg('Sleep timer', [{ value: 0, label: 'Off' }], () => 0, () => {}).el.className, /\bstate\b/);
    assert.doesNotMatch(seg('Dark ground', [{ value: 'dark', label: 'Soft' }], () => 'dark', () => {}).el.className, /\bstate\b/);
    assert.match(seg('Anything', [{ value: 1, label: 'One' }], () => 1, () => {}, { state: true }).el.className, /\bstate\b/);
  } finally { d.uninstall(); }
});

// ── R2-15 ────────────────────────────────────────────────────────────────────
test('R2-15: the capsule carries a sun with rays and a crescent moon; Auto is a clock face with two hands that tick only when on', async () => {
  const d = installDom();
  try {
    const { themeSwitch } = await import('../src/settings/controls.js');
    let auto = false;
    const t = themeSwitch({ isLight: () => false, isAuto: () => auto, setLight() {}, setAuto: (v) => { auto = v; } });
    const all = (sel) => t.el.findAll((e) => (e.getAttribute('class') || '').split(/\s+/).includes(sel));
    assert.equal(all('rays').length, 1, 'the sun has rays'); assert.equal(all('crescent').length, 1, 'the moon is a crescent');
    assert.match(all('crescent')[0].getAttribute('d'), /A9 9 0 1 1 .*A7 7 0 0 0/, 'two arcs: a crescent, not a disc');
    assert.equal(all('face').length, 1); assert.equal(all('hand-h').length, 1); assert.equal(all('hand-m').length, 1);
  } finally { d.uninstall(); }
  assert.match(css, /\.hy-theme-auto\[aria-pressed="true"\] \.hand-m \{ animation: hy-tick/);
  assert.doesNotMatch(css, /\.pend\b/, 'no pendulum left');
});

// ── R2-17 ────────────────────────────────────────────────────────────────────
test('R2-17: Privacy names every request the app makes by itself', () => {
  for (const w of ['Opening Radio', 'radio-browser.info', 'LRCLIB', 'Find lyrics online', 'You City', 'Open-Meteo']) assert.ok(INTERNET_AUTO.includes(w), w);
  assert.doesNotMatch(INTERNET_ASKED + INTERNET_AUTO, /only when you ask/);
});

test('R2-17: the key-storage line has three cases: the phone app whose Keystore failed is told so, not "the phone app encrypts them"', () => {
  assert.match(secretsLine({ secretsInKeystore: () => true }), /encrypted on this phone/);
  const failed = secretsLine({ secretsInKeystore: () => false }, { native: false, failed: true }, {});
  assert.match(failed, /could not be used/); assert.match(failed, /not encrypted/);
  assert.match(secretsLine({}, { native: false, failed: false }, { Capacitor: { isNativePlatform: () => true } }), /could not be used/, 'the phone app without the Keystore');
  const browser = secretsLine({}, { native: false, failed: false }, {});
  assert.match(browser, /In this browser/); assert.match(browser, /not encrypted/);
  assert.doesNotMatch(failed, /phone app encrypts/);
});

// ── R2-26 ────────────────────────────────────────────────────────────────────
test('R2-26: Test and Sync now sleep until the address reads as a server; the address carries the mandatory asterisk', () => {
  const d = installDom();
  try {
    const sources = { get: () => ({ url: '', user: '', hasPassword: false }), checkUrl: (u) => checkServerUrl(u), save: () => ({ ok: true }), test: async () => ({ ok: true }), sync: async () => ({ ok: true }),
      status: () => ({ phase: 'off' }), transcode: () => false, setTranscode() {}, shown: () => true, setShown() {}, forget() {} };
    mountSettings(d.host, { store: createSettingsStore({ storage: mem() }), sources });
    const url = d.host.find((e) => e.getAttribute('aria-label') === 'Server address');
    const testK = byText(d.host, 'button', 'Test'), sync = byText(d.host, 'button', 'Sync now');
    assert.equal(url.parentNode.getAttribute('data-glyph'), 'star', 'needed: the asterisk badge');
    assert.ok(testK.disabled && sync.disabled, 'asleep with nothing to act on');
    url.value = 'https://music.example.com'; url.dispatch('input');
    assert.ok(!testK.disabled && !sync.disabled, 'awake once the address is good');
    url.value = 'http://music.example.com'; url.dispatch('input');
    assert.ok(testK.disabled && sync.disabled, 'asleep again for an address that will be refused');
  } finally { d.uninstall(); }
});
