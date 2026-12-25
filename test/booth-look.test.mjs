// The Booth's look (R1-03, R1-01): every faceplate label fits its cell at 360 and 412 wide and in landscape without breaking inside a word,
// the tempo readout's unit sits under its number, and the Booth / Songs / Lyrics stylesheets take every colour from Hyle tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SWITCH_LABELS, FADER_NAME, bpmUnitLabel, withAlpha, mix, paletteFrom } from '../src/fx/ui.js';

// Archivo bold capitals, advance in em (rounded UP from the face's metrics, so the estimate errs wide); letter-spacing adds per glyph
const CAP_EM = { A: 0.7, B: 0.68, C: 0.7, D: 0.72, E: 0.62, F: 0.6, G: 0.74, H: 0.74, I: 0.32, K: 0.7, L: 0.58, M: 0.88, N: 0.74, O: 0.76, P: 0.66,
  R: 0.68, S: 0.64, T: 0.62, U: 0.72, V: 0.7, W: 0.96, X: 0.68, Y: 0.66, ' ': 0.28, '½': 0.74, '×': 0.62, '/': 0.38, 2: 0.62 };
const wordPx = (w, px = 12, track = 0.03) => [...w].reduce((n, c) => n + (CAP_EM[c] ?? 0.76) * px + track * px, 0);
// the switch cell's inner width (fx.css): portrait 5 a row in (width - 24 screen padding - 2 border - 8 panel padding - 12 gaps) / 5, less
// 2 border + 4 padding; landscape the strip under the plate and the 60 px side column (plate 184 at 915 x 412, 5 cells, 1 px padding)
const cellPortrait = (vw) => (vw - 24 - 2 - 8 - 12) / 5 - 6;
const cellLandscape = ((160 + 6 + 96) - 2 - 6 - 12) / 5 - 4;   // R4-07: the strip under the narrowest landscape face (160 at 780 x 360) and the 96 px side column

test('the switch names are at most two short words and each word fits its cell at 360, 412 and landscape (no "TEMP / O", "RESTA / RT")', () => {
  for (const [id, { l, s }] of Object.entries(SWITCH_LABELS)) {
    assert.ok(l.split(' ').length <= 2 && s.split(' ').length <= 2, `${id}: two lines at most`);
    for (const w of l.split(' ')) for (const vw of [360, 412]) assert.ok(wordPx(w, 12, 0.01) <= cellPortrait(vw), `${id}: "${w}" fits ${vw} wide (${wordPx(w).toFixed(1)} <= ${cellPortrait(vw).toFixed(1)})`);
    for (const w of s.split(' ')) assert.ok(wordPx(w, 12, 0) <= cellLandscape, `${id}: "${w}" fits the landscape strip (${wordPx(w, 12, 0).toFixed(1)} <= ${cellLandscape.toFixed(1)})`);
  }
  assert.ok(!Object.values(SWITCH_LABELS).some((x) => /RESTART/.test(x.l)), 'RESTART (seven wide letters) is gone');
});

test('the fader and the meter are named in words that fit their ~42 px columns; the tempo unit says STEADY BPM only for the fallback beat', () => {
  const col = (93 - 2 - 4 - 2) / 2;   // the side panel at 360 and 412: 93 px, 1 px border, 2 px padding, a 2 px gap
  for (const w of [FADER_NAME, 'LEVEL']) assert.ok(wordPx(w, 12, 0.02) <= col, `${w} fits (${wordPx(w, 12, 0.02).toFixed(1)} <= ${col})`);
  assert.equal(bpmUnitLabel({ fixed: true, bpm: 120 }), 'STEADY BPM');
  assert.equal(bpmUnitLabel({ fixed: false, bpm: 98 }), 'BPM');
  assert.equal(bpmUnitLabel(null), 'BPM');
});

test('the tempo readout: number and unit are two spans in the flow (nothing absolutely placed over the number)', async () => {
  const css = await readFile(new URL('../src/fx/fx.css', import.meta.url), 'utf8');
  assert.ok(!/\.fx-bpm::after/.test(css), 'no unit drawn over the number');
  assert.match(css, /\.fx-bpm-u \{[^}]*white-space: nowrap/);
  const ui = await readFile(new URL('../src/fx/ui.js', import.meta.url), 'utf8');
  assert.match(ui, /class: 'fx-bpm-v'/); assert.match(ui, /class: 'fx-bpm-u'/);
});

test('canvas colour helpers: alpha and mix on the token colours; the palette falls back to the token values', () => {
  assert.equal(withAlpha('#ece8e4', 0.5), 'rgba(236, 232, 228, 0.5)');
  assert.equal(withAlpha('#fff', 0.25), 'rgba(255, 255, 255, 0.25)');
  assert.equal(withAlpha('rgba(236, 232, 228, 0.42)', 0.5), 'rgba(236, 232, 228, 0.21)');
  assert.equal(withAlpha('hsl(1 2% 3%)', 0.5), 'hsl(1 2% 3%)', 'a colour it cannot read is left alone');
  assert.equal(mix('#000000', '#ffffff', 0.5), 'rgb(128, 128, 128)');
  const p = paletteFrom((n) => ({ '--violet': '#ff00aa', '--fx-hot': 'not a colour' })[n] || '', 'Archivo');
  assert.equal(p.violet, '#ff00aa', 'the chosen accent');
  assert.equal(p.hot, '#e5564b', 'Hyle signal.danger when the property is missing or unreadable');
  assert.equal(p.font, 'Archivo');
});

test('fx.css, songs.css and lyrics.css hard-code no colour: every one is a Hyle token or a theme role (R1-01)', async () => {
  for (const f of ['../src/fx/fx.css', '../src/songs/songs.css', '../src/lyrics/lyrics.css']) {
    const css = (await readFile(new URL(f, import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const lit = css.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black)\b(?!-)/gi) || [];
    assert.deepEqual(lit, [], `${f}: colour literals ${lit.slice(0, 6).join(', ')}`);
    assert.ok(!/font:[^;]*\bArchivo\b/.test(css), `${f}: the face comes from the token (var(--ui-font)), not a hard-coded name`);
  }
});

test('Booth in Hyle (R2-12): no hue per effect, no rainbow, signal colours on the meter only, Hyle keys, effects told apart by icon', async () => {
  const ui = await readFile(new URL('../src/fx/ui.js', import.meta.url), 'utf8');
  const ring = await readFile(new URL('../src/fx/ring.js', import.meta.url), 'utf8') + await readFile(new URL('../src/fx/ring-draw.js', import.meta.url), 'utf8');
  for (const src of [ui, ring]) {
    assert.ok(!/\bhsla?\(/.test(src), 'no colour is made up from a hue');
    assert.ok(!/MODE_HUE|rainbow/i.test(src.replace(/\/\/.*$/gm, '')), 'no per-effect hue table, no spectrum');
  }
  assert.ok(!/--c:\$\{/.test(ui), 'no per-element effect colour');
  // the signal colours (hot / warm / ok) are read only by the level meter
  const uses = [...ui.matchAll(/\bp\.(hot|warm|ok)\b/g)].map((m) => m.index);
  const meterAt = ui.indexOf('function drawMeter'), meterEnd = ui.indexOf('// ── plate drawing');
  assert.ok(uses.length > 0 && uses.every((i) => i > meterAt && i < meterEnd), 'signal colours only inside drawMeter');
  assert.match(ui, /class: 'hy-btn primary fx-tip-ok'/); assert.match(ui, /class: 'hy-btn primary fx-btn fx-go'/);
  const { RACK_ICONS } = await import('../src/fx/ui.js');
  for (const id of ['scratch', 'blend', 'repeat', 'stutter', 'bandpass', 'echo']) assert.ok(RACK_ICONS[id] && RACK_ICONS[id].length, `${id} has an icon`);
  const css = (await readFile(new URL('../src/fx/fx.css', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.fx-root \{[^}]*--c: var\(--violet\)/, 'the effect colour is the chosen accent');
  assert.match(css, /\.fx-row\[aria-selected="true"\] \{[^}]*background: var\(--fx-on\)/, 'the chosen effect takes the accent fill');
  assert.ok(!/\.fx-tip-ok \{[^}]*(background|border-radius)/.test(css) && !/\.fx-btn \{[^}]*(background|border-radius)/.test(css), 'the keys are drawn by Hyle, not here');
  // a player surface: dark in every theme (Hyle's .hy-deck), so nothing on it is re-coloured for the light theme
  assert.match(ui, /class: 'fx-screen hy-deck'/);
  assert.ok(!/\[data-theme="light"\]/.test(css), 'no light-theme overrides inside the instrument');
});
