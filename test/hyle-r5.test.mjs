// Round 5 fixes owned by the Hyle / settings engineer: R5-10, R5-13, R5-16, R5-17, R5-20 (R5-18 is in test/radio-cloud).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const hyle = read('src/hyle/hyle.css');
const block = (from) => { const i = hyle.indexOf(from); assert.ok(i >= 0, `hyle.css has ${from}`); const j = hyle.indexOf('/* ──', i + 10); return hyle.slice(i, j < 0 ? undefined : j); };

test('R5-10: every browse bar key is drawn one way: sentence case, 13 px at 600, no spaced capitals, no outline', () => {
  const b = block('R5-10: one toolbar key');
  for (const sel of ['.tl-scan .tl-pill', '.tl-toolkey', '.sg-chip', '#mtBar']) assert.ok(b.includes(sel), `${sel} is in the one style`);
  assert.match(b, /\.tl-toolkey \{[^}]*text-transform: none/);
  assert.match(b, /\.tl-scan \.tl-pill[^{]*\{[^}]*border: 0[^}]*text-transform: none/);
  assert.match(b, /\.sg-chip:not\(\.sg-toolkey\):not\(\.active\):not\(\[aria-pressed="true"\]\) \{[^}]*border-color: transparent; background: var\(--surface2\)/);
  assert.ok(!/letter-spacing: \.0[5-9]em|letter-spacing: \.1/.test(b), 'no spaced capitals');
});

test('R5-13: in the light theme the records library (data-browse) takes the theme back; the covers keep their own materials', () => {
  const b = block('R5-13: the records library is a browse screen');
  assert.match(hyle, /:root \{ --th-bg: var\(--bg\);/, 'the theme roles are kept under names #pageAlbums does not override');
  assert.match(b, /:root\[data-theme="light"\] #shell #pageAlbums\[data-browse="1"\] :is\(\.page-head, \.vswitch-row, \.tt-libbg, \.tt-lib, \.tl-lib, \.shelf, \.page-search\)/);
  for (const v of ['--tt-ground: var(--th-card)', '--tl-ink: var(--th-ink)', '--tl-face: var(--th-surface2)', '--ink: var(--th-ink)', '--hy-accent-ink: var(--accent-ink-light)'])
    assert.ok(b.includes(v), v);
  assert.match(b, /\.card:has\(#pageAlbums\[data-browse="1"\]:not\(\[hidden\]\)\) \.minibar/, 'the mini player over the library follows too');
  assert.match(hyle, /#pageAlbums\[data-browse="1"\] :is\(\.tl-cv, \.rbin-tab, \.tl-sleeve\) \{[^}]*--tl-ink: var\(--hy-color-palette-ink-pure\)/, 'sleeves and jewel cases stay dark objects');
  // the player itself is untouched: no rule turns #pageAlbums light without data-browse
  assert.ok(!/data-theme="light"\][^{]*#pageAlbums(?!\[data-browse)[^{]*\{[^}]*--th-/.test(b.replace(/#pageAlbums\[data-browse="1"\]/g, '')), 'only the browse state is relit');
});

test('R5-16: the snackbar keys take the accent (deck accent-ink), not a fixed violet', () => {
  assert.match(block('R5-16'), /\.rt-snack \.rt-snack-btn \{ color: var\(--hy-deck-accent-ink/);
});

// a small stand-in document for the theme sample
function doc() {
  const mk = (tag) => {
    const e = { tagName: tag.toUpperCase(), children: [], style: {}, dataset: {}, attrs: {}, hidden: false, _t: '', className: '',
      append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = [...k]; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      set textContent(v) { this._t = String(v); this.children = []; }, get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); },
      all() { return this.children.flatMap((c) => [c, ...c.all()]); } };
    return e;
  };
  return { createElement: mk };
}
const THEME = JSON.stringify({ version: 1, name: 'Tour <b>Blue</b>', colors: {
  dark: { primary: '#3366FF', secondary: '#33AAFF', tertiary: '#33FFAA', background: '#101828', surface: '#182236', surfaceVariant: '#22304A', onBackground: '#F0F4FF', onSurface: '#F0F4FF' },
  light: { primary: '#3366FF', secondary: '#33AAFF', tertiary: '#33FFAA', background: '#EEF2FF', surface: '#FFFFFF', surfaceVariant: '#DDE5FF', onBackground: '#101828', onSurface: '#80101828' } } });

test('R5-17: the confirm step shows the theme as sample screens and named swatches; nothing is applied; words go in as text', async () => {
  const { renderThemeSample, sampleSpec } = await import('../src/theme-preview.js');
  const d = doc(); const host = d.createElement('div');
  assert.equal(renderThemeSample(host, THEME, d), true);
  assert.equal(host.hidden, false);
  const all = host.all();
  const modes = all.filter((e) => e.className === 'tps-mode');
  assert.deepEqual(modes.map((m) => m.dataset.mode), ['dark', 'light']);
  const screen = all.find((e) => e.className === 'tps-screen');
  assert.equal(screen.style.background, '#101828', 'the theme’s own background');
  const play = all.find((e) => e.className === 'tps-play');
  assert.equal(play.style.background, '#3366FF'); assert.equal(play.style.color, '#FFFFFF', 'the word Runout would set on that accent');
  const sw = all.filter((e) => e.className === 'tps-sw');
  assert.equal(sw.length, 16, 'eight colours a mode, each named');
  assert.ok(host.textContent.includes('Surface variant') && host.textContent.includes('#22304A'));
  assert.ok(host.textContent.includes('Tour <b>Blue</b>'), 'the name is text, never markup');
  const spec = sampleSpec(JSON.parse(THEME));
  assert.equal(spec[1].colours.onSurface, 'rgba(16, 24, 40, 0.502)', 'an #AARRGGBB colour is shown with its alpha');
  assert.equal(typeof globalThis.document, 'undefined', 'nothing here reached for the page');
});

test('R5-17: a text that is not a theme draws no sample (the error line says why); the pasted text stays verbatim behind its key', async () => {
  const { renderThemeSample } = await import('../src/theme-preview.js');
  const d = doc(); const host = d.createElement('div');
  assert.equal(renderThemeSample(host, '{"version": 1, "name": "bad"}', d), false);
  assert.equal(host.hidden, true); assert.equal(host.children.length, 0);
  const html = read('index.html');
  assert.match(html, /<div class="theme-sample" id="themeSample" hidden><\/div>/);
  assert.match(html, /<button class="theme-raw-key" id="themeRawKey" type="button" aria-expanded="false" aria-controls="themePreviewText">/);
  assert.match(html, /<pre class="theme-preview" id="themePreviewText" hidden><\/pre>/, 'the verbatim text is still the one #themePreviewText main.js fills');
  assert.match(read('src/theme.js'), /import\('\.\/theme-preview\.js'\)/, 'theme.js (on every screen) brings the sample in, off the boot graph');
});

test('R5-20: a dormant key (disabled) with no drawing gives back the room of its round part, so its name is centred', () => {
  assert.match(block('R5-20'), /:is\(\.hy-btn, \.st-btn\):disabled\[data-hy-act\]:not\(\[data-hy-drawn\]\) \{ padding: 0 18px; margin: 0; \}/);
});
test('R7-14: a dormant key keeps its own drawn shape, dashed (Hyle\'s path.dormant), and Sources says why its keys sleep', () => {
  const css = read('src/hyle/hyle.css');
  assert.match(css, /:disabled > \.hy-actsvg path \{ fill: none !important;[^}]*stroke-dasharray: 3 4;/);
  assert.ok(!/:disabled > \.hy-actsvg \{ display: none; \}/.test(css), 'the drawing no longer steps aside');
  assert.match(read('src/settings/page.js'), /Add your server’s address first to test it or sync\./);
});
