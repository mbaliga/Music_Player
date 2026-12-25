// R2-24: the cassette deck keeps the app's standard header (Back in the menu key's place, the section name, the header's keys: the
// look key here, then the lyrics key and the lock key that main.js and devicemode put in every .page-head .page-actions at start-up).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the deck builds a .page-head with Back, the title and a .page-actions holding the look key', () => {
  const ui = rd('src/mixtape-ui.js');
  assert.match(ui, /this\.top = h\('header', \{ class: 'page-head tp-head tp-top' \},\s*this\.backBtn, h\('h2', \{ class: 'page-title tp-title' \}, 'Mixtapes'\), h\('div', \{ class: 'page-actions' \}, this\.skinBtn\)\)/);
  assert.match(ui, /class: 'btn-close tp-back'/, 'the tour and the Back registry still find .tp .btn-close / .tp-back');
  assert.match(ui, /class: 'tp-chip tp-look'/);
  assert.ok(!/'Look: ' \+ SKINS/.test(ui), 'no "Look: Pocket" pill in the top row any more');
  // the deck is built when MixtapeUI is made (installLibrary), before main.js mounts the lyrics and lock keys into every header
  const main = rd('src/main.js');
  assert.ok(main.indexOf('state.mixtapes = new MixtapeUI(') < main.indexOf('mountLyricsKeys();   '), 'the deck header exists when the keys are mounted');
  assert.ok(main.indexOf('mountLyricsKeys();   ') < main.indexOf('deviceMode.mountKeys();'));
});

test('the header CSS: full width at the top in both orientations, the floating lock key away while the deck is up, lyrics over the deck', () => {
  const css = rd('src/cassette/cassette.css');
  assert.match(css, /\.tp > \.tp-head\{align-self:stretch/);
  assert.match(css, /\.tp > \.tp-head\{grid-column:1 \/ -1;grid-row:1/, 'landscape: the header spans both columns');
  assert.match(css, /body:has\(> \.tp:not\(\.hidden\)\):not\(:has\(\.ly-ov:not\(\[hidden\]\)\)\) \.dm-key-float\{display:none\}/);
  assert.match(rd('src/lyrics/lyrics.css'), /body:has\(> \.tp:not\(\.hidden\)\) \.ly-ov \{ z-index: 125; \}/);
});
