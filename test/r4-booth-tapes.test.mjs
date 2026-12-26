// Round 4 (R4-03, R4-04, R4-05, R4-07, R4-11, R4-13, R4-17): the Booth is told a record is on the platter and scratches it from its own pad,
// opens without starting anything, keeps the plate and the effect pads on screen; tapes name their own length; the suggestion row shows only
// whole chips; the mixtape editor has the round search key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createMixtape, tapeMark, withTape } from '../src/mixtape.js';
import { fitChipRow } from '../src/mixtape-ui.js';
import { HINTS, NO_BLEND, TIP_TEXT, STOPPED } from '../src/fx/ui.js';

const read = (f) => readFile(new URL(`../${f}`, import.meta.url), 'utf8');
const slice = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('R4-03: boothDeps passes hasPlatter (read live), the scratch hooks and a Play for the listener', async () => {
  const main = await read('src/main.js');
  const deps = slice(main, 'function boothDeps()', 'const radioPhase');
  assert.match(deps, /hasPlatter: \(\) => state\.view === 'vinyl' && !!state\.track && !engineOwner\(\)/);
  assert.match(deps, /scratch,/);
  assert.match(deps, /begin\(angle\)[\s\S]*state\.touchingPlatter = true/);
  assert.match(deps, /end\(\) \{[^}]*state\.touchingPlatter = false/);
  assert.match(deps, /play: async \(\) =>/);
  const ui = await read('src/fx/ui.js');
  assert.match(ui, /hasPlatter: typeof d\.hasPlatter === 'function'/, 'the Booth reads hasPlatter as a function');
  assert.ok(!/!api\.hasPlatter[^(]/.test(ui), 'never read as a fixed boolean');
  assert.match(ui, /function syncPlatter\(\)[\s\S]*removeAttribute\('aria-disabled'\)/, 'BLEND turns on when a record goes on the platter');
  assert.match(ui, /sc\.begin\(\(scrAng = padAngle\(p\)\)\)/, 'the big pad scratches the platter');
  assert.match(ui, /if \(ctl\.mode === 'blend'\) ctl\.pointerDown\(/, 'Blend engages the song under the scratch');
  assert.match(ui, /if \(scratching\) \{ try \{ api\.host\.scratch\.move\(scrAng\)/, 'fed once a frame, so a resting finger holds the record still');
});

test('R4-05: opening the Booth never starts playback; a stopped record shows a Play on the plate', async () => {
  const main = await read('src/main.js');
  const shown = slice(main, 'function boothShown()', '// the last album the player had');
  assert.ok(!/dispatch\(|onToggle\(|cdPlaying = true|playTarget\(/.test(shown), 'no play, toggle or needle-down in boothShown');
  assert.match(shown, /scheduleAdopt\(\)/, 'the demo is swapped for the focused album, silently and stopped');
  const ui = await read('src/fx/ui.js');
  assert.match(ui, /isStopped\(now\) \? 'stopped'/);
  assert.match(ui, /np\.playing \|\| np\.busy/, 'a record change between songs is not shown as a stop');
  assert.match(main, /busy: !!\(state\.jumping \|\| \(stage && stage\.swap\)\)/);
  assert.equal(STOPPED.go, 'Play');
  assert.match(STOPPED.sub, /until you press Play/);
});

test('R4-04: the hint and the tip name no place; portrait puts the pads under the plate, before the switches and knobs', async () => {
  for (const t of [TIP_TEXT, ...Object.values(HINTS), ...Object.values(NO_BLEND)]) assert.ok(!/\b(bottom|below|above|top|left|right)\b/i.test(t), t);
  for (const t of Object.values(HINTS)) assert.ok(t.length <= 50, t);
  for (const t of Object.values(NO_BLEND)) assert.ok(t.length <= 42, t);
  const css = (await read('src/fx/fx.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /grid-template-areas: "deck deck" "rack rack" "plate side" "pads pads" "sw sw" "knobs knobs"/);
  assert.match(css, /--plate: clamp\(150px, min\(calc\(100cqh - var\(--fx-fixed\)/, 'the face is sized from the room the Booth has');
  assert.match(css, /container-type: size/);
  assert.match(css, /\.fx-screen\.has-tip \.fx-deck \{ display: none; \}/, 'the tip stands in the deck strip\'s place');
});

test('R4-07: landscape keeps the face, the rack and the pads on screen; MIX / LEVEL are no longer turned sideways', async () => {
  const css = (await read('src/fx/fx.css')).replace(/\/\*[\s\S]*?\*\//g, '');
  const land = css.slice(css.indexOf('@media (orientation: landscape) and (max-height: 640px) {\n  .fx-screen'));
  assert.match(land, /grid-template-areas: "plate side deck deck" "plate side rack pads" "sw sw knobs knobs"/);
  assert.match(land, /calc\(100cqh - 16px - 38px/, 'the face takes the height less the hint band');
  assert.ok(!/writing-mode/.test(css), 'no label is turned on its side');
  const ui = await read('src/fx/ui.js');
  assert.match(ui, /side\.prepend\(plateHead\)/, 'the plate\'s words move beside the face in landscape');
});

test('R4-13: a tape names its own length, never "LP"', () => {
  const song = (s) => ({ title: 't', artist: 'a', album: 'b', dur: s });
  const c60 = createMixtape({ id: 'a', name: 'x', sides: { A: [song(200)], B: [] }, tape: 'C60' });
  assert.equal(tapeMark(c60), 'C60');
  const lp = withTape(createMixtape({ id: 'b', name: 'y', sides: { A: [song(200)], B: [] }, tape: 'C60' }), 'LP');
  assert.equal(lp.tape.length, 'LP');
  assert.equal(tapeMark(lp), 'C30', 'a 3-minute Long play tape is a C30, never a C90 (R5-11)');
  const long = withTape(createMixtape({ id: 'c', name: 'z', sides: { A: Array.from({ length: 14 }, () => song(240)), B: [] }, tape: 'C60' }), 'LP');
  assert.equal(tapeMark(long), 'C120', 'a 56-minute side has grown the gauge to an hour');
  assert.ok(!/LP/.test(tapeMark(long)));
});

test('R4-13: the stack, the crate and the back of the case use tapeMark', async () => {
  const ui = await read('src/mixtape-ui.js');
  assert.match(ui, /length: tapeMark\(m\)/);
  assert.match(ui, /return `\$\{tapeMark\(m\)\} · A/);
  const ed = await read('src/cassette/editor.js');
  assert.ok(!/· \$\{m\.tape\.length\}`|' · ', m\.tape\.length/.test(ed), 'the back of the case says the tape\'s mark');
});

test('R4-11: a row of suggestion chips shows only whole chips; the ones that wrapped are hidden', async () => {
  const kid = (top) => { const a = new Map(); return { offsetTop: top, setAttribute: (k, v) => a.set(k, v), removeAttribute: (k) => a.delete(k), off: () => a.has('data-off') }; };
  const kids = [kid(0), kid(0), kid(50), kid(50)];
  const fit = fitChipRow({ children: kids });
  fit();
  assert.deepEqual(kids.map((k) => k.off()), [false, false, true, true]);
  kids[2].offsetTop = 0; fit();
  assert.deepEqual(kids.map((k) => k.off()), [false, false, false, true], 'a wider row shows the chip again');
  const css = await read('src/cassette/cassette.css');
  assert.match(css, /\.mt-sug-line \.mt-sug-row\{[^}]*flex-wrap:wrap[^}]*height:44px;overflow:hidden/);
  assert.match(css, /\.mt-sug-chip\[data-off\]\{visibility:hidden\}/);
  assert.ok(!/^\.mt-sug-line \.mt-sug-row\{[^}]*mask-image/m.test(css), 'no fade cutting through a name on the line');
});

test('R4-17: the mixtape editor has the round search key, last in its tab order, opening Add with the search field focused', async () => {
  const ed = await read('src/cassette/editor.js');
  assert.match(ed, /class: 'ed-search rt-search-key'[^)]*onclick: \(\) => \{ goTab\('add'\); addTab\.focusSearch\(\); \}/);
  assert.match(ed, /bar, top, tabs, panel, live, searchKey\)/);
  const css = await read('src/cassette/cassette.css');
  assert.match(css, /\.ed \.ed-search\{position:absolute;right:/);
});
