// The canvas painters' Hyle values (src/turntable/palette.js) are the tokens' own: a token change in Hyle fails here until the palette follows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HY, rgba, accentNow } from '../src/turntable/palette.js';

const css = readFileSync(new URL('../src/hyle/tokens.css', import.meta.url), 'utf8');
const tok = (name) => { const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(css); assert.ok(m, name); return m[1].trim().toLowerCase(); };

test('palette.js mirrors the Hyle tokens', () => {
  assert.equal(HY.ink, tok('hy-color-palette-ink-pure'));
  assert.equal(HY.void, tok('hy-color-palette-field-void'));
  assert.equal(HY.key, tok('hy-control-surface'));
  assert.equal(HY.screenDim, tok('hy-control-screen-dim'));
  assert.equal(HY.accent, tok('hy-color-palette-accent-violet'));
  assert.equal(HY.warning, tok('hy-color-palette-signal-warning'));
});

test('rgba and the live accent', () => {
  assert.equal(rgba('#ece8e4', 0.5), 'rgba(236,232,228,0.5)');
  assert.equal(rgba('#fff', 1), 'rgba(255,255,255,1)');
  assert.equal(rgba('oklch(70% .1 280)', 0.5), 'oklch(70% .1 280)');
  assert.equal(accentNow(null), HY.accent);
});
