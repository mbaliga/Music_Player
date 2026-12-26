// Review round 6, Hyle and the shell: one look for every one-of choice (R6-04), what Light changes (R6-13), one icon per meaning on the Radio
// screen (R6-14), the drawer's names, glyphs and its one theme model (R6-15), the solid Sort and filter pop-over (R6-17), the Songs grid's
// More key off the art (R6-18), the tape label's unreadable second line (R6-20), the first-Light note beside its switch (R6-22) and Rescan out
// of the carousel's way (R6-23).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom } from './radio-cloud/fake-dom.mjs';
import { SECTIONS } from '../src/shell/sections.js';
import { createSettingsStore } from '../src/settings/settings.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const css = read('src/hyle/hyle.css');
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('R6-04: the mixtape editor\'s tabs are one Hyle choice capsule, not the recessed bar with a floating pill', () => {
  const ed = read('src/cassette/editor.js');
  assert.match(ed, /class: 'ed-tabs hy-cells', role: 'tablist'/);
  assert.match(ed, /role: 'tab', class: 'hy-cell', id: 'edtab-' \+ id/);
  assert.match(css, /\.hy-cells > \.hy-cell\[aria-selected="true"\] \{ background: var\(--hy-accent-ink\); color: var\(--hy-on-accent-ink\); font-weight: 650; \}/, 'a chosen tab is filled like any chosen cell');
  assert.match(css, /\.ed \.ed-tabs\.hy-cells \{[^}]*padding: 0; gap: 0;/, 'no well around the tabs');
});

test('R6-04: Records\' Sort and filter, the editor\'s side choice and its tape length wear the same capsule (rim, seams, filled choice)', () => {
  for (const sel of ['#shell .tl-grp', '.ed .pk-seg', '.ed .ed-lens']) assert.ok(css.includes(sel), sel);
  const box = css.slice(css.indexOf('#shell .tl-grp, .ed .pk-seg, .ed .ed-lens {'));
  assert.match(box.slice(0, box.indexOf('}')), /border-radius: 999px;[^}]*box-shadow: 0 0 0 1px color-mix\(in srgb, var\(--hy-edge\) 80%, transparent\)/);
  assert.match(css, /:is\(#shell \.tl-grp > \.tl-chip\[aria-pressed="true"\], \.ed \.pk-seg > \.pk-sidebtn\.on, \.ed \.ed-lens > \.ed-len\.on\) \{ background: var\(--hy-accent-ink\); color: var\(--hy-on-accent-ink\); font-weight: 650; \}/);
  assert.match(css, /clip-path: polygon\(calc\(var\(--hy-lean\) - var\(--pa\)\) 0/, 'the tiles lean like .hy-cell');
  assert.ok(!/\.hy-cells\.state/.test(css), 'no hard-cornered second outline for a choice');
});

test('R6-17 / R6-23: the Sort and filter pop-over is solid; Rescan lives at its foot, never over the carousel', () => {
  const tools = css.slice(css.indexOf('#shell .tl-lib .tl-tools {'));
  assert.match(tools.slice(0, tools.indexOf('}')), /background: var\(--tl-face\);/, 'an opaque surface');
  assert.match(css, /\.tl-bar:not\(:has\(> \.tl-tools:not\(\[hidden\]\)\)\) \.tl-row1 > \.tl-scan \{ display: none; \}/);
  assert.match(css, /\.tl-bar:has\(> \.tl-tools:not\(\[hidden\]\)\) \.tl-row1 > \.tl-scan \{ position: absolute;/);
});

test('R6-15: every drawer entry has its line; the Turntable is the record player, never "Records and CDs"', () => {
  for (const s of SECTIONS) assert.ok(s.sub && s.sub.length <= 22, `${s.id}: ${s.sub}`);
  assert.ok(!SECTIONS.some((s) => /records and cds/i.test(s.sub)), 'one name per place');
});

test('R6-15: the drawer\'s foot has drawn glyphs and the Settings theme capsule (no typed ?, ◦, ☾ and no Light -> Dark -> OLED pill)', () => {
  const html = read('index.html');
  const foot = html.slice(html.indexOf('<div class="drawer-foot">'), html.indexOf('</nav>'));
  assert.match(foot, /id="drawerTheme"/);
  assert.equal((foot.match(/class="ig" aria-hidden="true"><svg/g) || []).length, 1, 'Help carries a drawn glyph (the Audiophile key left the menu: R9-11)');
  assert.ok(!/id="btnMode"/.test(foot), 'the turntable dials are a setting, not a menu key (R9-11)');
  assert.ok(!/>\?<|>☾<|<span class="ic" aria-hidden="true">◦<\/span><span class="lb"/.test(foot), 'no typed characters as icons');
  assert.ok(!/id="btnTheme"/.test(html), 'the old pill and its hidden hook are gone (R7)');
  assert.ok(!/btnTheme/.test(read('src/main.js')), 'nothing listens for it');
  assert.match(read('src/shell/shell.css'), /--peek: #c9cbd1;/, 'the peeking card is a card, not a coloured slab');
  assert.ok(!/--peek: color-mix\(in srgb, var\(--violet\)/.test(read('src/shell/shell.css')));
});

test('R6-15 / R6-13 / R6-22: the drawer mounts the same sun/moon capsule; its press is Light <-> dark, never a third step; the first-Light note sits under the switch that was pressed', async () => {
  const d = installDom();
  try {
    const { doc } = d;
    const mk = (tag) => doc.createElement(tag);
    const root = mk('html'); root.style = { setProperty() {}, removeProperty() {} };
    const host = mk('div'); host.attrs.id = 'drawerTheme';
    const shellEl = mk('div'); shellEl.attrs.id = 'shell'; shellEl.dataset.open = 'true';
    doc.documentElement = root; doc.getElementById = (id) => (id === 'drawerTheme' ? host : id === 'shell' ? shellEl : null);
    const win = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
    const { initSettings, LIGHT_NOTE } = await import('../src/settings/wire.js');
    const toasts = [];
    const s = initSettings({ win, doc, storage: mem() });
    s.onFirstLight(() => toasts.push('toast'));
    const sw = s.drawerTheme();
    assert.ok(sw && host.children[0] === sw.el, 'the capsule is mounted in the drawer');
    assert.equal(sw.el.getAttribute('aria-label'), 'Light or dark');
    assert.equal(sw.sky.getAttribute('data-part'), 'drawer-theme-sky', 'the Settings capsule keeps the theme-sky hook to itself');
    const note = host.children[1];
    assert.equal(note.textContent, LIGHT_NOTE); assert.ok(note.hidden);
    const seen = [];
    s.cycleTheme(); seen.push(s.store.get('appearance.theme'));
    assert.equal(note.hidden, false, 'the first Light: its note shows under the drawer\'s switch');
    for (let i = 0; i < 3; i++) { s.cycleTheme(); seen.push(s.store.get('appearance.theme')); }
    assert.deepEqual(seen, ['light', 'dark', 'light', 'dark'], 'no Light -> Dark -> OLED cycle');
    assert.equal(note.hidden, true, 'dark again: the note is gone');
    assert.deepEqual(toasts, [], 'the drawer was open: the note showed under its switch, not as a floating toast');
  } finally { d.uninstall(); delete globalThis.document; }
});

test('R6-13 / R6-22: Settings says the one true sentence and shows it under the switch, not over other rows', () => {
  const page = read('src/settings/page.js');
  assert.match(page, /row\('Light or dark', 'Tap the capsule to switch\. Auto, the clock beside it, follows your phone’s own setting\. ' \+ LIGHT_NOTE, theme\)/);
  assert.match(page, /theme\.after\(lightNote\)/);
  assert.match(page, /claimFirstLight\(/);
});

test('R6-14: the station display\'s voices key is a cast of two people, not the header\'s lyrics microphone', () => {
  const r = read('src/radio/radio.css');
  const rule = r.slice(r.indexOf('.set-foot .ai-voices > summary::before'), r.indexOf('}', r.indexOf('.set-foot .ai-voices > summary::before')));
  assert.ok(!/rect x='9' y='3' width='6' height='11' rx='3'/.test(rule), 'no microphone capsule');
  assert.match(rule, /circle cx='9' cy='8\.5' r='3\.2'/); assert.match(rule, /circle cx='16\.6' cy='7\.4' r='2\.6'/);
});

test('R6-18: on a narrow grid tile the sleeve is drawn smaller so the More key never stands on the art', () => {
  const s = read('src/songs/songs.css');
  assert.match(s, /\.sg-grid \.sg-item \{ container: sgtile \/ inline-size; \}/);
  assert.match(s, /calc\(100% - 148px\)/, 'a full tile keeps 48 px of key clear of the art');
  assert.match(s, /@container sgtile \(max-width: 151\.98px\)/);
});

test('R6-20: the label\'s automatic "Side A · N songs" line is not drawn; a note the owner wrote is', async () => {
  const { Cassette } = await import('../src/cassette/index.js');
  const id = Cassette.styles()[0].id;
  const render = (note) => Cassette.render({ style: id, text: { title: 'Blips', subtitle: '', note, side: 'A' } });
  assert.doesNotMatch(render('Side A · 2 songs'), /side a · 2 songs/i);
  assert.doesNotMatch(render('Side B · 1 song'), /side b · 1 song/i);
  assert.match(render('for the drive home'), /for the drive home/i);
});
