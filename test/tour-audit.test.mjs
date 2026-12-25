// The CI tour's screen audit (scripts/verify-tour.py, AUDIT_JS) runs in headless Chromium on every screenshot. Its pure half (colour,
// contrast, word breaks, chosen-vs-unchosen cues, the round key) is checked here in node, so a green tour keeps meaning what it says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOUR = join(ROOT, 'scripts/verify-tour.py');
const py = readFileSync(TOUR, 'utf8');

function between(src, start, end) {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `${start} is in verify-tour.py`);
  const j = src.indexOf(end, i + start.length);
  assert.ok(j > i, `${start} is closed`);
  return src.slice(i + start.length, j);
}
const AUDIT_SRC = between(py, "AUDIT_JS = r'''", "'''");
const PLAY_SRC = between(py, 'PLAY_KEYS_JS = r"""', '"""');
const audit = (0, eval)(AUDIT_SRC);
const H = audit({ selftest: true });
const c = (s) => H.parseColor(s);

test('the audit is one arrow function (Playwright calls it with its options) and its helpers load without a DOM', () => {
  assert.match(AUDIT_SRC.trim(), /^\(opts\) =>/);
  assert.equal(typeof audit, 'function');
  for (const k of ['parseColor', 'ratio', 'composite', 'worstContrast', 'needs', 'tokens', 'lineCount', 'cueDiff', 'roundKey']) assert.equal(typeof H[k], 'function', k);
  assert.equal(typeof (0, eval)(PLAY_SRC), 'function');
});

test('colours parse in the forms getComputedStyle gives', () => {
  assert.deepEqual(c('rgb(18, 18, 18)'), [18, 18, 18, 1]);
  assert.deepEqual(c('rgba(255, 255, 255, 0.5)'), [255, 255, 255, 0.5]);
  assert.deepEqual(c('rgb(255 255 255 / 38%)'), [255, 255, 255, 0.38]);
  assert.deepEqual(c('#8E7BFF'), [142, 123, 255, 1]);
  assert.deepEqual(c('#fff'), [255, 255, 255, 1]);
  assert.deepEqual(c('#00000080').map((n) => Math.round(n * 100) / 100), [0, 0, 0, 0.5]);
  assert.deepEqual(c('transparent'), [0, 0, 0, 0]);
  const s = c('color(srgb 1 0.5 0 / 0.25)');
  assert.deepEqual(s.map((n) => Math.round(n * 100) / 100), [255, 127.5, 0, 0.25]);
});

test('contrast: the review\'s failing pairs fail and plain ink passes', () => {
  // violet text on the light theme's near-white (R1-18): about 3:1, below 4.5
  const r1 = H.ratio(c('#8E7BFF'), c('#F4F4F6'));
  assert.ok(r1 > 2.7 && r1 < 3.3, `violet on near-white ${r1}`);
  // dim ink at 38 % on #121212 (R1-18): composited, below 4.5
  const bg = H.composite([[c('#121212')]]);
  const dim = H.worstContrast([255, 255, 255, 0.38], bg);
  assert.ok(dim.ratio < 4.5 && dim.ratio > 2.5, `38 % ink ${dim.ratio}`);
  assert.ok(H.worstContrast([255, 255, 255, 0.87], bg).ratio >= 4.5);
  // a translucent layer over an opaque one composites; white base under everything transparent
  assert.deepEqual(H.composite([[[0, 0, 0, 0.5]]])[0].map(Math.round), [128, 128, 128, 1]);
  // a gradient behind text is judged at its worst stop
  const grad = H.composite([H.gradientStops('linear-gradient(rgb(0, 0, 0), rgb(240, 240, 240))').map(c)]);
  assert.equal(grad.length, 2);
  assert.ok(H.worstContrast([255, 255, 255, 1], grad).ratio < 1.2);
});

test('large text needs 3:1 (24 px, or 18.66 px bold); everything else 4.5:1', () => {
  assert.equal(H.needs(24, 400), 3);
  assert.equal(H.needs(19, 700), 3);
  assert.equal(H.needs(18, 700), 4.5);
  assert.equal(H.needs(16, 400), 4.5);
  assert.equal(H.needs(11, 800), 4.5);
});

test('words: a break inside a word is found, a break between words or after a hyphen is not a word break', () => {
  assert.deepEqual(H.tokens('RESTART').map((t) => t[2]), ['RESTART']);
  assert.deepEqual(H.tokens('½× TEMPO').map((t) => t[2]), ['½×', 'TEMPO']);
  assert.deepEqual(H.tokens('Hand-held / long-press').map((t) => t[2]), ['Hand', 'held', 'long', 'press']);
  assert.equal(H.lineCount([100, 100.4, 100.2], 14), 1);
  assert.equal(H.lineCount([100, 117], 14), 2);           // "RESTA" on one line, "RT" on the next
});

const base = { bg: [30, 30, 30, 1], border: { visible: false, width: 0, color: null }, weight: 500, italic: false, deco: 'none|none', ring: 'none|none', marks: '||SPAN' };
test('a choice that differs only in colour (violet text, a little heavier) has no cue; a filled or marked one does', () => {
  // R1-17: chosen = violet text at 600 on the same background as the others
  assert.deepEqual(H.cueDiff({ ...base, weight: 600 }, base), []);
  // a hue-only border: violet vs grey of the same lightness
  const b1 = { ...base, border: { visible: true, width: 1, color: [142, 123, 255, 1] } };
  const b2 = { ...base, border: { visible: true, width: 1, color: [150, 150, 150, 1] } };
  assert.deepEqual(H.cueDiff(b1, b2), []);
  // the 24 Dec capsule: filled with contrast text
  assert.ok(H.cueDiff({ ...base, bg: [142, 123, 255, 1] }, base).includes('background'));
  assert.ok(H.cueDiff({ ...base, weight: 800 }, { ...base, weight: 400 }).includes('weight'));
  assert.ok(H.cueDiff({ ...base, marks: '::before:"✓"||SPAN' }, base).includes('marker'));
  assert.ok(H.cueDiff({ ...base, border: { visible: true, width: 2, color: [255, 255, 255, 1] } }, base).includes('border'));
  assert.ok(H.cueDiff({ ...base, deco: 'underline|none' }, base).includes('underline'));
  // svg keys (the turntable's 33 / 45 / 78): the key's shape fill must step in lightness, not just turn violet
  const key = (fill, stroke = 0) => ({ ...base, bg: null, shapes: [[null, 0], [fill, stroke]] });
  assert.deepEqual(H.cueDiff(key([120, 100, 230, 1]), key([110, 110, 110, 1])), []);
  assert.ok(H.cueDiff(key([142, 123, 255, 1]), key([40, 40, 40, 1])).includes('background'));
  assert.ok(H.cueDiff(key([40, 40, 40, 1], 2), key([40, 40, 40, 1])).includes('border'));
});

test('the round search key: square box with a radius of half its side', () => {
  assert.equal(H.roundKey(56, 56, '50%'), true);
  assert.equal(H.roundKey(56, 56, '28px'), true);
  assert.equal(H.roundKey(56, 56, '999px'), true);
  assert.equal(H.roundKey(56, 56, '12px'), false);
  assert.equal(H.roundKey(88, 56, '50%'), false);
});

test('the tour measures the actual Play key, and its state-change shots compare against the state before (R1-24)', () => {
  assert.match(PLAY_SRC, /\.rr-play/);
  assert.doesNotMatch(py, /querySelector\('\.radio-row\[data-k\] button'\)/, 'not the first button in the row (the favourite star)');
  assert.match(py, /shot\(page, 'radio-playing', vs='radio-ducked'\)/);
  assert.match(py, /shot\(page, 'coverflow-swiped', vs='library-scanned'\)/);
  assert.match(py, /shot\(page, 'record-change', vs='disc-dynamics'\)/);
  // the record change is no longer screenshotted from behind the library (the 412 pair was the same picture)
  const lib = between(py, 'def s_library():', "step('library', s_library)");
  assert.ok(lib.indexOf("'record-change'") > lib.indexOf("'disc-dynamics'"));
  // every screenshot goes through the audit
  assert.doesNotMatch(py.replace(/def capture[\s\S]*?\n\n/, ''), /page\.screenshot\(/);
  for (const k of ['overflow', 'toast', 'contrast', 'hue', 'target', 'search']) assert.match(py, new RegExp(`'${k}': '`));
});

test('verify-tour.py compiles', { skip: spawnSync('python3', ['--version']).status !== 0 && 'no python3' }, () => {
  const r = spawnSync('python3', ['-c', 'import ast, sys; ast.parse(open(sys.argv[1]).read())', TOUR], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
