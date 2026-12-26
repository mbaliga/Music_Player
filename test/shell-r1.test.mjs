// Round-1 review fixes in the shell (R1-03, R1-07, R1-08, R1-14, R1-30, R1-36, R1-37): the pure parts, plus source checks for the wiring
// that only a browser can run (the CI tour drives the rest).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stackPlan, EMPTY_TAPE_NAME, SONG_CARDS } from '../src/browse/stacks.js';
import { placeCard, STEPS, TARGETS } from '../src/walkthrough.js';
import { rungIcon, RUNG_ICONS, shelfLadder } from '../src/browse/shelf.js';
import { isBrowse, HOME_SECTION } from '../src/shell/sections.js';
import { logoSvg } from '../src/shell/logo.js';
import { ALWAYS_FROZEN } from '../src/devicemode/faces.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('R1-14: an empty Library still draws every stack as its object, with one action', () => {
  const p = stackPlan({});
  assert.equal(p.records.blanks, 3);
  assert.equal(p.tapes.emptyJacket, true);
  assert.equal(p.songs.blanks, SONG_CARDS);
  assert.equal(p.action, 'scan');
  assert.equal(EMPTY_TAPE_NAME, 'Make your first tape');
  const full = stackPlan({ albums: 7, tapes: 1, songs: 36, shownSongs: 1 });
  assert.equal(full.records.sub, '7 albums'); assert.equal(full.tapes.sub, '1 tape'); assert.equal(full.songs.sub, '36 songs');
  assert.equal(full.records.blanks, 0); assert.equal(full.tapes.emptyJacket, false);
  assert.equal(full.songs.blanks, 2, 'a short library still shows a pile of three song cards');
  assert.equal(full.action, null);
});

test('R1-37: the walkthrough is five short coach marks that point at real controls', () => {
  assert.equal(STEPS.length, 5);
  for (const s of STEPS) assert.ok(s.body.length <= 80, 'short: ' + s.body);
  for (const s of STEPS.filter((x) => x.target)) assert.ok(TARGETS[s.target] && TARGETS[s.target].length, s.target);
  const view = { w: 360, h: 780 };
  const menu = { left: 6, right: 54, top: 4, bottom: 52 };
  const a = placeCard(menu, { w: 340, h: 180 }, view);
  assert.equal(a.place, 'below'); assert.ok(a.top >= menu.bottom); assert.ok(a.left >= 16 && a.left + 328 <= 360 - 16 + 1);
  assert.ok(a.arrowX >= 22 && a.arrowX <= 328 - 22);
  const key = { left: 292, right: 348, top: 714, bottom: 770 };
  const b = placeCard(key, { w: 340, h: 180 }, view);
  assert.equal(b.place, 'above'); assert.ok(b.top + 180 <= key.top);
  assert.equal(placeCard(null, { w: 340, h: 180 }, view).place, 'centre');
});

test('R8-15 (replaces R1-37): one Runout mark: the drawer and the walkthrough show the launcher icon\'s own mark, never a second redrawn R', () => {
  const m = logoSvg(56, 'Runout');
  assert.match(m, /^<img class="rt-logo" src="\.\/assets\/icon-192\.png" width="56" height="56" alt="Runout"/);
  assert.match(logoSvg(44), /alt="" aria-hidden="true"/, 'unnamed, it is decoration');
  assert.doesNotMatch(m, /<svg|provenance-native/, 'no redrawn radium R');
  assert.match(read('scripts/apply-icon.py'), /assets\/logo\.png/, 'the launcher icon is made from the same logo');
  assert.doesNotMatch(read('index.html'), /class="drawer-mark" src=/);
});

test('R1-03: view switchers are icons with names, never words cut to fit', () => {
  const L = shelfLadder('Carousel');
  for (const r of L.rungs) assert.match(rungIcon('albums', r.key), /^<svg /);
  assert.equal(rungIcon('radio', 'bespoke'), RUNG_ICONS.radio);
  assert.equal(rungIcon('nope', 'bespoke'), RUNG_ICONS.bespoke);
  const src = read('src/ui/view-switch.js');   // the one view switch every collection uses (R2-09)
  assert.match(src, /setAttribute\('aria-label', r\.label\)/);
});

test('R1-08: browse screens put Back to the stacks in the top-left spot; Records is not called Library', () => {
  assert.equal(HOME_SECTION, 'library');
  for (const id of ['songs', 'mixtapes', 'radio']) assert.ok(isBrowse(id), id);
  for (const id of ['library', 'albums', 'settings', 'booth']) assert.ok(!isBrowse(id), id);
  const nav = read('src/shell/nav.js');
  assert.match(nav, /class="page-back"[^`]*aria-label="Back to Library"/);
  assert.match(nav, /addEventListener\('click', \(\) => go\(HOME_SECTION\)\)/);
  const main = read('src/main.js');
  assert.doesNotMatch(main, /'Player' : 'Records'/, 'R2-11: the Records key keeps one name and shows its state by fill');
  assert.match(main, /lb\.setAttribute\('aria-pressed', String\(!!open\)\)/);
  assert.match(main, /shell\.setBrowsing\('albums', !!open\)/);
  assert.match(main, /shell\.go\('library'\)/, 'a first scan lands on the stacks');
  assert.ok(ALWAYS_FROZEN.includes('.page-back'), 'Back is frozen while the screen is locked');
});

test('R1-07: one round search key per page and over the deck and the lyrics; the radio key opens on stations', () => {
  const nav = read('src/shell/nav.js');
  assert.match(nav, /page-search rt-search-key/);
  assert.match(nav, /page\.append\(sb\)/, 'the key is the page\'s, not a header magnifier');
  assert.doesNotMatch(nav, /head\.querySelector\('\.page-actions'\)\.append\(sb\)/);
  assert.match(nav, /id = 'searchKeyFloat'/);
  assert.match(read('src/main.js'), /where === 'radio' \? \{ chip: 'stations' \}/);
  const css = read('src/shell/last.css');
  assert.match(css, /#shell \.page \.page-search, \.rt-search-float \{\s*position: fixed; right:/);
  const idx = read('index.html');
  assert.ok(idx.indexOf('src/shell/last.css') > idx.indexOf('src/hyle/hyle.css'), 'last.css is loaded after hyle.css');
});

test('R1-30 / R1-36: the edge tab only shows in use; AOD lights only the clock, the title and a thin arc', () => {
  assert.match(read('src/shell/nav.js'), /handle\.style\.opacity = String\(handleShown\(\)/);
  const dm = read('src/devicemode/devicemode.css');
  assert.match(dm, /body\[data-devicemode~="aod"\] :is\(#shell, \.tp, \.ly-ov, \.rt-toast, \.rt-snack\) \{ visibility: hidden !important; \}/);
  assert.doesNotMatch(dm, /canvas\.tt-disc\[data-outline="1"\] \{ visibility: visible/);
  assert.match(read('src/devicemode/index.js'), /'dm-arc'/);
});

// wave 2: the empty Library (no records scanned yet) used to throw in mount ("reading 'length'": Array.from's map gets no third
// argument), which the tour saw as a console error in landscape. The blank sleeves now count themselves.
test('the stacks mount with no records, no tapes and no songs (blank sleeves, the Scan action)', async () => {
  const { mountStacks } = await import('../src/browse/stacks.js');
  const mk = (tag) => {
    const e = { tagName: tag.toUpperCase(), children: [], className: '', dataset: {}, style: {}, attrs: {}, hidden: false,
      get firstChild() { return this.children[0] || null; },
      append(...k) { this.children.push(...k.map((x) => (typeof x === 'string' ? { text: x } : x))); },
      replaceChildren(...k) { this.children = []; this.append(...k); },
      setAttribute(k, v) { this.attrs[k] = String(v); }, addEventListener() {},
      classList: { toggle() {} }, querySelector() { return null; } };
    return e;
  };
  const host = mk('div'); host.ownerDocument = { createElement: mk };
  const deps = { records: () => [{ builtin: true }], tapes: () => [], songCount: () => 0, songs: () => [], recordArt: () => mk('i'), tapeArt: () => null, go() {}, scan() {} };
  const s = mountStacks(host, deps);
  const list = s.el.children[0];
  assert.equal(list.children.length, 3);
  assert.equal(s.el.dataset.empty, '1');
  assert.doesNotThrow(() => s.refresh());
});

// wave 2: tapping "Search the internet radio directory" re-renders the results; the tapped button was dropped and focus fell to <body>,
// outside the overlay, so Escape (and Tab) stopped working. Every re-render now goes through swapBody, which keeps focus inside.
test('search re-renders keep focus inside the overlay (Escape still closes it after the directory button)', async () => {
  const { readFileSync } = await import('node:fs');
  const ui = readFileSync(new URL('../src/search/ui.js', import.meta.url), 'utf8');
  assert.equal((ui.match(/bodyEl\.replaceChildren\(frag\)/g) || []).length, 1, 'only swapBody replaces the rows');
  assert.equal((ui.match(/swapBody\(frag\)/g) || []).length, 3);
  assert.match(ui, /function swapBody[\s\S]{0,400}querySelector\('\.so-dirbtn'\)\) \|\| input/);
});
