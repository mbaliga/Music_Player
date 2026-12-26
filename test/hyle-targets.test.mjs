// Hyle touch targets and dormant keys (round 1, wave 2): the shared info key and chips reach 44 x 44 CSS px for a finger, and a key that
// cannot act stays readable (Hyle's dormant form) instead of fading below 4.5:1. Reads src/hyle/hyle.css as text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/hyle/hyle.css', import.meta.url), 'utf8');
const rule = (sel) => { const i = css.indexOf('\n' + sel + ' {'); assert.ok(i >= 0, `no rule for ${sel}`); return css.slice(i, css.indexOf('}', i)); };
const px = (body, prop) => { const m = body.match(new RegExp(`(?:^|[;{\\s])${prop}:\\s*(-?[\\d.]+)px`)); return m ? +m[1] : null; };

test('the info key draws at 36 px but its hit area reaches 44 x 44', () => {
  const key = rule('.hy-info'), reach = rule('.hy-info::after');
  assert.equal(px(key, 'width'), 36); assert.equal(px(key, 'height'), 36);
  assert.match(key, /position:\s*relative/);
  const inset = px(reach, 'inset');
  assert.ok(36 - 2 * inset >= 44, `hit area ${36 - 2 * inset} px`);
});

test('beside a label the key leaves its reach clear of the control below (the row gap is 10 px)', () => {
  const m = rule('.st-label > .hy-info'), [mt, , mb] = m.match(/margin:\s*([^;]+)/)[1].trim().split(/\s+/).map(parseFloat);
  assert.equal(px(m, 'width'), 44); assert.equal(px(m, 'height'), 44);
  const line = 44 + mt + mb;                     // the height the key takes in the label's line
  assert.ok(line / 2 + 10 >= 22, `centre to next control ${line / 2 + 10} px`);
  const sw = rule('.hy-swrap > .hy-info');
  assert.equal(px(sw, 'width'), 44); assert.equal(px(sw, 'height'), 44);
});

test('chips are at least 44 px tall, as a floor a screen may raise', () => {
  assert.equal(px(rule(':where(.sort-chip)'), 'min-height'), 44);
  assert.equal(px(rule('.sort-chip'), 'min-height'), null);
});

test('a disabled key is dormant: full opacity, ink-3 words, a dashed edge', () => {
  const i = css.indexOf('.hy-btn:disabled, .st-btn:disabled'), body = css.slice(i, css.indexOf('}', i));
  assert.match(body, /opacity:\s*1/); assert.match(body, /color:\s*var\(--hy-ink-3\)/); assert.match(body, /dashed/);
});

test('the theme sheet: words on the accent use the accent\'s contrast colour, the verdict notes use Hyle inks with a mark', () => {
  assert.match(rule('.theme-btn.primary'), /color:\s*var\(--on-accent\)/);
  assert.match(rule('.theme-ok'), /color:\s*var\(--hy-ink\)/);
  assert.match(rule('.theme-ok::before'), /content:/);
  assert.match(rule('.theme-error::before'), /content:/);
});
