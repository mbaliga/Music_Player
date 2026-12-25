// Hyle colour checks on the real stylesheets (src/hyle/tokens.css + src/hyle/hyle.css, the two that set the app's palettes last):
//   R1-18  every text role reads at 4.5:1 or better on the surfaces it sits on, in OLED black, the soft Dark and Light, and on the
//          always-dark player surfaces and the warm label paper; the accent as words, for every accent preset, in both themes.
//   R1-17  the chosen option of a choice capsule differs from the others by more than colour: its fill is 3:1 or more apart in luminance
//          (so it reads in greyscale), its name is heavier, and there is no underline left to carry it.
// A tiny resolver: the custom properties of the root blocks, var() followed (with fallbacks), rgba() composited over the surface.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCENT_PRESETS, accentInk, contrastRatio, INK_SURFACE } from '../src/theme.js';

const css = (p) => readFileSync(new URL('../src/hyle/' + p, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const TOKENS = css('tokens.css'), HYLE = css('hyle.css');

/** selector -> { --prop: value } for blocks whose selector list is exactly `sel` (later blocks win). */
function block(text, sel) {
  const out = {};
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() !== sel) continue;
    for (const d of m[2].split(';')) { const i = d.indexOf(':'); if (i > 0 && d.trim().startsWith('--')) out[d.slice(0, i).trim()] = d.slice(i + 1).trim(); }
  }
  return out;
}
const SOFT = ':root[data-theme="dark"][data-tone="soft"]', LIGHT = ':root[data-theme="light"]';
const THEMES = {
  oled: { ...block(TOKENS, ':root'), ...block(HYLE, ':root') },
  soft: { ...block(TOKENS, ':root'), ...block(HYLE, ':root'), ...block(HYLE, SOFT) },
  light: { ...block(TOKENS, ':root'), ...block(TOKENS, LIGHT), ...block(HYLE, ':root'), ...block(HYLE, LIGHT) },
};

function resolve(env, v, depth = 0) {
  if (depth > 20) throw new Error('var loop: ' + v);
  return v.replace(/var\((--[\w-]+)(?:\s*,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name, fb) => {
    if (env[name] !== undefined) return resolve(env, env[name], depth + 1);
    if (fb !== undefined) return resolve(env, fb.trim(), depth + 1);
    throw new Error('undefined ' + name);
  });
}
/** -> [r, g, b, a] in 0..255 / 0..1 */
function parse(c) {
  c = c.trim();
  let m = c.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = c.match(/^#([0-9a-f]{3})$/i);
  if (m) return [...m[1]].map((x) => parseInt(x + x, 16)).concat(1);
  m = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i);
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
  throw new Error('not a colour: ' + c);
}
const over = (fg, bg) => fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3])).concat(1);
const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const color = (env, name) => parse(resolve(env, `var(${name})`));
/** contrast of text `fg` on surface `bg` (both role names), the text composited over the surface first */
function ratio(env, fg, bg) { const b = color(env, bg); return contrastRatio(hex(over(color(env, fg), b)), hex(b)); }

const SURFACES = ['--bg', '--surface', '--surface2', '--hy-base', '--hy-ground', '--hy-pane', '--hy-control', '--hy-field'];
const TEXTS = ['--ink', '--ink2', '--ink3', '--hy-ink', '--hy-ink-2', '--hy-ink-3', '--hy-accent-ink', '--hy-signal-ink', '--hy-ok-ink', '--hy-local-ink', '--hy-cloud-ink'];

for (const [name, env] of Object.entries(THEMES)) {
  test(`R1-18 ${name}: every text role reads at 4.5:1 or better on every surface`, () => {
    const bad = [];
    for (const t of TEXTS) for (const s of SURFACES) { const r = ratio(env, t, s); if (r < 4.5) bad.push(`${t} on ${s}: ${r.toFixed(2)}`); }
    assert.deepEqual(bad, []);
  });
  test(`R1-18 ${name}: words on fills (primary buttons, the chosen tile) read at 4.5:1`, () => {
    assert.ok(ratio(env, '--on-accent', '--violet') >= 4.5, 'on-accent on the accent');
    assert.ok(ratio(env, '--hy-on-accent-ink', '--hy-accent-ink') >= 4.5, 'the chosen name on its fill');
    for (const s of ['--hy-pressed', '--hy-control', '--hy-field']) assert.ok(ratio(env, '--hy-ink-2', s) >= 4.5, `an unchosen name on ${s}`);
  });
  test(`R1-17 ${name}: the chosen tile's fill is 3:1 or more apart in luminance from every part of an unchosen tile (greyscale-safe)`, () => {
    for (const s of ['--hy-pressed', '--hy-control', '--hy-field']) {
      const r = contrastRatio(hex(color(env, '--hy-accent-ink')), hex(color(env, s)));
      assert.ok(r >= 3, `${s}: ${r.toFixed(2)}`);
    }
  });
}

test('R1-18: the player surfaces (dark in every theme) and the warm label paper', () => {
  const env = THEMES.light;   // the deck roles must hold whatever theme <html> carries
  for (const t of ['--hy-deck-ink', '--hy-deck-ink-2', '--hy-deck-ink-3', '--hy-deck-accent-ink', '--hy-deck-signal-ink']) {
    for (const s of ['--hy-deck-ground', '--hy-deck-pane', '--hy-deck-control', '--hy-deck-pressed']) assert.ok(ratio(env, t, s) >= 4.5, `${t} on ${s}: ${ratio(env, t, s).toFixed(2)}`);
  }
  assert.ok(ratio(env, '--hy-deck-on-accent-ink', '--hy-deck-accent-ink') >= 4.5);
  for (const t of ['--hy-paper-ink', '--hy-paper-ink-2']) for (const s of ['--hy-paper', '--hy-paper-warm']) assert.ok(ratio(env, t, s) >= 4.5, `${t} on ${s}`);
});

test('R1-18: the dark context re-declared on the player surfaces keeps the dark roles inside them in the light theme', () => {
  const sel = [...HYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => m[1].includes('.hy-deck') && m[1].includes('#pageAlbums'));
  assert.ok(sel, 'the deck context block exists');
  const env = { ...THEMES.light, ...block(HYLE, sel[1].trim()), '--bg': '#000000', '--surface': '#0d0d12', '--surface2': '#1a1a22', '--ink': '#e8e8f0', '--ink2': 'rgba(232,232,240,.68)' };   // chrome.css's dark values on those elements
  for (const t of ['--hy-ink', '--hy-ink-2', '--hy-ink-3', '--hy-accent-ink']) for (const s of ['--hy-ground', '--hy-pane', '--hy-control', '--hy-field']) assert.ok(ratio(env, t, s) >= 4.5, `${t} on ${s}`);
  assert.ok(contrastRatio(hex(color(env, '--hy-accent-ink')), hex(color(env, '--hy-pressed'))) >= 3);
});

test('R1-18: the accent as words reads at 4.5:1 for every preset, in both themes, on every surface of that theme', () => {
  for (const a of ACCENT_PRESETS) {
    for (const mode of ['dark', 'light']) {
      const ink = accentInk(a.hex, mode);
      assert.ok(contrastRatio(ink, INK_SURFACE[mode]) >= 4.5, `${a.id} ${mode}`);
      const env = mode === 'dark' ? THEMES.soft : THEMES.light;
      for (const s of ['--bg', '--surface', '--surface2', '--hy-base']) assert.ok(contrastRatio(ink, hex(color(env, s))) >= 4.5, `${a.id} ${mode} on ${s}`);
      // and as a chosen tile's fill, 3:1 from a resting tile in greyscale
      for (const s of ['--hy-pressed', '--hy-control', '--hy-field']) assert.ok(contrastRatio(ink, hex(color(env, s))) >= 3, `${a.id} ${mode} fill vs ${s}`);
    }
  }
  // a custom accent too: violet, the hardest case on white, is deepened in Light
  assert.ok(contrastRatio(accentInk('#8E7BFF', 'light'), '#FFFFFF') >= 4.5);
  assert.ok(contrastRatio('#8E7BFF', '#FFFFFF') < 4.5, 'the plain violet fails as words on white, which is why the ink exists');
});

test('R1-17: the chosen option is filled, heavier and never underlined; the leaning cell tabs are gone', () => {
  const rules = [...HYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
  const chosen = rules.filter((r) => /\.hy-cells > \.hy-cell\[aria-checked="true"\]/.test(r.sel));
  assert.ok(chosen.length >= 1);
  const body = chosen.map((r) => r.body).join(';');
  assert.match(body, /background:\s*var\(--hy-accent-ink\)/, 'filled');
  assert.match(body, /color:\s*var\(--hy-on-accent-ink\)/, 'contrast text');
  const weight = (b) => Number((b.match(/font-weight:\s*(\d+)/) || [])[1]);
  const base = rules.find((r) => r.sel === '.hy-cells > .hy-cell');
  assert.ok(weight(body) - weight(base.body) >= 100, 'a heavier name: a cue that survives greyscale and any colour vision');
  for (const r of rules.filter((x) => /hy-cell/.test(x.sel))) assert.doesNotMatch(r.body, /text-decoration[^;]*underline/, `${r.sel}: no underline`);
  assert.match(rules.find((r) => r.sel === '.hy-cells').body, /border-radius:\s*999px/, 'a capsule outside');
  assert.doesNotMatch(HYLE, /--hy-lean:\s*10px/, 'the old 10 px wall lean is gone');
});
