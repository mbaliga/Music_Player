// Round 7 review, the fixes: R7-03 (card-file tabs never on a name), R7-04 (the lock key is a Hyle state key, not a slide switch),
// R7-12 (every tape states its own length), R7-15 (the loupe is drawn as a waveform), and the cassette label fit timing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardPoses, cardRise, cardFit, CARD } from '../src/browse/record-bin.js';
import { fillRibbonRange, loupeEnvelopes, makeTables, makeEnv, fillRibbon } from '../src/turntable/spiral.js';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('R7-03: the card file never stacks above its room: a short screen holds fewer bands, each at least minBand', () => {
  for (const [size, room] of [[266, 222], [266, 82], [240, 30], [305, 330]]) {
    const fit = cardFit(size, room);
    const poses = cardPoses(20, 0, size, CARD, room).filter((p) => p.visible && p.d >= 0 && p.opacity > 0.05);
    const deepest = Math.max(...poses.map((p) => cardRise(p.d, p.band)));
    assert.ok(deepest <= room + 0.5, `size ${size}, room ${room}: the deepest card stands ${deepest.toFixed(1)} px up (fit ${fit})`);
    assert.ok(poses.every((p) => p.band >= CARD.minBand * size - 1e-6 || room <= 0), 'no band below minBand');
  }
  assert.equal(cardFit(266, null), CARD.bands, 'unknown room: the full stack');
});

test('R7-03: the card tabs stand at the sides, right and left in turn, inside the card\'s own button', () => {
  const js = rd('src/browse/record-bin.js'), css = rd('src/browse/shelf.css');
  assert.match(js, /'rbin-tab rbin-tab-' \+ tb\.side/);   // R8-08: the sides take turns among the tabbed cards (indexTabs)
  assert.match(css, /\.rbin-tab-r \{ left: calc\(100% - var\(--rb-tabw, 0px\) \+ 2px\)/);
  assert.match(css, /\.rbin-file \.rbin-sl \{ left: calc\(50% - var\(--rb-size\) \/ 2 - var\(--rb-tabw\)\); width: calc\(var\(--rb-size\) \+ 2 \* var\(--rb-tabw\)\)/);
  assert.match(js, /W = root\.offsetWidth \|\| 360; H = root\.offsetHeight \|\| 400;/, 'measured by layout, not by the zooming box on screen');
});

test('R7-04: the lock key is a hard square holding a padlock (shut or open shackle), never a sliding thumb', () => {
  const css = rd('src/devicemode/devicemode.css'), js = rd('src/devicemode/lockkey.js');
  assert.ok(!/\.dm-thumb[^{]*\{[^}]*translateX/.test(css), 'no thumb slides');
  assert.ok(!/dm-led/.test(js), 'no LED');
  assert.match(css, /\.dm-housing \{ position: absolute; left: 5px; top: 5px; width: 34px; height: 34px; box-sizing: border-box; border-radius: 3px;/);
  assert.match(css, /\.dm-key\[aria-pressed="true"\] \.dm-housing \{ background: var\(--dm-on\)/);
  assert.match(js, /class="dm-shut"/); assert.match(js, /class="dm-open"/);
  assert.match(css, /\.dm-key\[aria-pressed="true"\] \.dm-glyph \.dm-shut \{ display: inline; \}/);
});

test('R7-12: shells print the tape\'s own length; the shelf states every tape as a C-length', () => {
  const st = rd('src/cassette/styles-1.js');
  assert.ok(!/t\(\d+, \d+, '(74|C 60|C-60)'/.test(st), 'no fixed length printed on a shell');
  assert.match(rd('src/mixtape-ui.js'), /meta: `\$\{n\} song\$\{n === 1 \? '' : 's'\} · \$\{tapeMark\(m\)\}`/);
});

test('R7-15: the loupe envelopes: peaks smoothed 1-2-1, the body a mean level inside them; the range ribbon lies on the spiral', () => {
  const env = makeEnv(), n = env.n;
  for (let i = 0; i < n; i++) { const v = i % 2 ? 1 : 0.2; env.hi[i] = v; env.lo[i] = -v; }
  const hiS = new Float32Array(n), loS = new Float32Array(n), core = new Float32Array(n);
  loupeEnvelopes(env, 100, 200, hiS, loS, core);
  for (let i = 101; i < 200; i++) { assert.ok(hiS[i] > 0.35 && hiS[i] < 0.85, `smoothed ${hiS[i]}`); assert.ok(core[i] <= Math.max(hiS[i], 0.7) && core[i] > 0.4, `core ${core[i]}`); }
  const T = makeTables(), a = new Float32Array(n * 4), b = new Float32Array(n * 4);
  fillRibbon(a, T, env, 0.3, 1, 0.5);
  fillRibbonRange(b, T, env.hi, env.lo, 0.3, 1, 0.5, 4000, 4100);
  for (let i = 4000; i <= 4100; i++) for (let k = 0; k < 4; k++) assert.ok(Math.abs(a[4 * i + k] - b[4 * i + k]) < 1e-3);
  const dd = rd('src/turntable/disc-draw.js');
  assert.ok(!/HI_STR|BUMP_STEP/.test(dd), 'no stepped white overlay');
});

test('cassette labels are fitted once laid out: an unmeasured svg is watched (ResizeObserver), never left at full size', () => {
  const core = rd('src/cassette/core.js');
  assert.match(core, /if \(!fit\(svg\)\) watchFit\(svg\);/);
  assert.match(core, /function watchFit\(svg\)/);
});

test('R7-09: no now-line name is cut with an ellipsis: a long one runs as a ticker; a tour audit counts any CSS ellipsis that cuts words', () => {
  const css = rd('src/turntable/turntable.css'), st = rd('src/turntable/stage.js'), lib = rd('src/turntable/library.css');
  assert.ok(!/\.tt-now-(title|sub) \{[^}]*text-overflow: ellipsis/.test(css), 'the now line has no CSS ellipsis');
  assert.match(css, /@keyframes tt-tick/); assert.match(st, /function tick\(box, tx\)/);
  assert.ok(!/\.tl-landscape[^{]*\.tl-title \{[^}]*line-clamp/.test(lib), 'the landscape album title is never clamped');
  assert.match(rd('scripts/verify-tour.py'), /1c\. R7-09: ANY visible text that CSS cuts with an ellipsis/);
});
