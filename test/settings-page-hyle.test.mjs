// Settings on Hyle (src/settings/page.js) on the stand-in DOM: the light/dark capsule with Auto and the dark ground, the capsule fields
// in Sources with the https rule said up front, the You and You City group shown whatever the Radio tab's switch says, and every
// destructive key asking first through the confirmation pop-up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, flush } from './radio-cloud/fake-dom.mjs';
import { createSettingsStore } from '../src/settings/settings.js';
import { checkServerUrl } from '../src/sources/subsonic.js';

const { mountSettings } = await import('../src/settings/page.js');
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const part = (root, p) => root.find((e) => e.getAttribute('data-part') === p);

function mount(extra = {}) {
  const d = installDom();
  const store = createSettingsStore({ storage: mem() });
  const asked = [];
  let answer = false;
  let server = { url: 'https://music.example.com', user: 'me', hasPassword: true };
  const forgot = [];
  const sources = {
    get: () => server, checkUrl: (u) => checkServerUrl(u), save: () => ({ ok: true }), test: async () => ({ ok: true, text: 'ok' }), sync: async () => ({ ok: true }),
    status: () => ({ phase: 'off' }), transcode: () => false, setTranscode() {}, shown: () => true, setShown() {}, forget: () => { forgot.push(1); server = { url: '', user: '', hasPassword: false }; },
  };
  const cleared = [];
  const radio = { favouriteCount: () => 2, recentCount: () => 3, clearFavourites: () => cleared.push('fav'), clearRecents: () => cleared.push('rec'), resetVoices: () => cleared.push('voices') };
  const ui = mountSettings(d.host, { store, sources, radio, confirm: async (o) => { asked.push(o); return answer; }, ...extra });
  return { ...d, store, ui, asked, forgot, cleared, setAnswer: (v) => { answer = v; } };
}

test('Appearance: the light/dark capsule with Auto, and the dark ground as a choice capsule (no three-way leaning tabs)', () => {
  const { host, store, uninstall } = mount();
  try {
    const sky = part(host, 'theme-sky'), auto = part(host, 'theme-auto');
    assert.ok(sky && auto, 'the fused sun/moon capsule and the Auto clock');
    assert.equal(host.findAll((e) => e.getAttribute('aria-label') === 'Theme').length, 0, 'the old Dark / OLED black / Light switcher is gone');
    assert.equal(sky.dataset.v, 'dark');
    sky.click();
    assert.equal(store.get('appearance.theme'), 'light'); assert.equal(sky.dataset.v, 'light');
    sky.click();
    assert.equal(store.get('appearance.theme'), 'dark');
    auto.click();
    assert.equal(store.get('appearance.auto'), true); assert.equal(auto.getAttribute('aria-pressed'), 'true');
    sky.click();
    assert.equal(store.get('appearance.auto'), false, 'a hand on the capsule ends Auto');
    const tone = host.find((e) => e.getAttribute('aria-label') === 'Dark ground');
    assert.match(tone.className, /hy-cells/);
    tone.children.find((c) => c.textContent === 'OLED black').click();
    assert.equal(store.get('appearance.darkTone'), 'oled');
    const hex = host.find((e) => e.getAttribute('aria-label') === 'Custom accent colour as a hex code');
    assert.equal(hex.className, 'hy-capf-in', 'the colour code is a capsule field');
    hex.value = '#12'; hex.dispatch('input');
    assert.equal(hex.parentNode.getAttribute('data-glyph'), 'alert');
    hex.value = '#fe5031'; hex.dispatch('input');
    assert.equal(store.get('appearance.accent'), 'orange');
  } finally { uninstall(); }
});

test('Sources: capsule fields, https said up front with an example, a public http address refused in one line, a home one allowed; Forget asks first', async () => {
  const { host, asked, forgot, setAnswer, uninstall } = mount();
  try {
    const url = host.find((e) => e.getAttribute('aria-label') === 'Server address');
    assert.equal(url.className, 'hy-capf-in'); assert.equal(url.getAttribute('placeholder'), 'music.example.com');
    assert.match(part(host, 'https-needed').textContent, /A server on the internet needs https, like https:\/\/music\.example\.com/);
    assert.match(part(host, 'https-needed').textContent, /home Wi-Fi can use http:\/\/, but then its traffic, password included, is not encrypted/);
    url.value = 'http://music.example.com'; url.dispatch('input');
    assert.equal(url.parentNode.getAttribute('data-glyph'), 'alert');
    assert.match(url.parentNode.parentNode.textContent, /needs https/);
    url.value = 'http://192.168.1.20:4533'; url.dispatch('input');
    assert.notEqual(url.parentNode.getAttribute('data-glyph'), 'alert', 'a home-network server may use plain http');
    for (const l of ['User name', 'Password']) assert.equal(host.find((e) => e.getAttribute('aria-label') === l).className, 'hy-capf-in');
    byText(host, 'button', 'Forget this server').click(); await flush();
    assert.equal(asked.length, 1); assert.match(asked[0].message, /Forget this server\?/); assert.equal(forgot.length, 0, 'Take me back keeps it');
    setAnswer(true);
    byText(host, 'button', 'Forget this server').click(); await flush();
    assert.equal(forgot.length, 1);
    assert.ok(!host.textContent.includes('Tap again'), 'no tap-again relabelling anywhere');
  } finally { uninstall(); }
});

test('Radio: You and You City lead the group (no switch); the clears and the voice reset ask first', async () => {
  const { host, store, asked, cleared, setAnswer, uninstall } = mount();
  try {
    assert.equal(store.get('radio.aiStations'), undefined, 'no switch: You and You City are always on the dial');
    const radio = host.find((e) => e.getAttribute('data-group') === 'radio');
    const stations = part(radio, 'stations-host');
    assert.ok(stations && !stations.hidden, 'shown');
    const body = radio.children[1];
    assert.equal(body.children[0], stations, 'first in the group');
    assert.match(radio.textContent, /not generated by AI/);
    for (const [label, what] of [['Clear favourites', 'fav'], ['Clear recents', 'rec'], ['Reset host voices', 'voices']]) {
      setAnswer(false); byText(host, 'button', label).click(); await flush();
      assert.ok(!cleared.includes(what), label + ': Take me back keeps them');
      setAnswer(true); byText(host, 'button', label).click(); await flush();
      assert.ok(cleared.includes(what), label);
    }
    assert.equal(asked.length, 6);
  } finally { uninstall(); }
});

test('Right now: its group says how it learns (LEARNING_NOTE), so early picks that lean on genre are not a surprise', async () => {
  const { LEARNING_NOTE } = await import('../src/context/rules.js');
  const rightNow = { native: () => false, play() {}, request: async () => 'granted', openHealthSettings() {} };
  const { host, uninstall } = mount({ rightNow });
  try {
    const note = part(host, 'right-now-learning');
    assert.ok(note, 'the learning note is in the Right now group');
    assert.equal(note.textContent, LEARNING_NOTE);
  } finally { uninstall(); }
});

test('Ebbflow: only where the app can read it; the lowest volume and the reading show once a direction is picked', async () => {
  const none = mount(); try { assert.equal(none.host.find((e) => e.getAttribute('data-group') === 'ebbflow'), null); } finally { none.uninstall(); }
  let opened = 0;
  const eb = { available: true, reading: { why: 'not_allowed' }, text: 'Switch Runout on in Ebbflow.', subscribe: () => () => {}, openEbbflow: async () => { opened++; return true; } };
  const { host, store, uninstall } = mount({ ebbflow: eb });
  try {
    const g = host.find((e) => e.getAttribute('data-group') === 'ebbflow');
    const way = g.find((e) => e.getAttribute('aria-label') === 'Volume as you concentrate' && e.getAttribute('role') === 'radiogroup');
    const line = part(host, 'ebbflow-now');
    assert.equal(store.get('ebbflow.volume'), 'off'); assert.equal(line.hidden, true);
    way.children.find((c) => c.textContent === 'Quieter').click(); await flush();
    assert.equal(store.get('ebbflow.volume'), 'quieter'); assert.equal(line.hidden, false); assert.equal(line.textContent, 'Switch Runout on in Ebbflow.');
    byText(g, 'button', 'Open Ebbflow').click(); await flush(); assert.equal(opened, 1);
  } finally { uninstall(); }
});
