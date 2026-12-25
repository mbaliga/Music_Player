// ─────────────────────────────────────────────────────────────────────────────
// theme.js — JSON-based custom theming (paste → preview → apply).
//
// Schema (shared byte-for-byte with the Fylz/Fyl-Manager and Fotoz/Foto-Xplorr
// apps — do not diverge from this shape):
//
//   {
//     "version": 1,
//     "name": "My Theme",
//     "colors": {
//       "light": { "primary": "#RRGGBB", "secondary": "#RRGGBB", "tertiary": "#RRGGBB",
//                  "background": "#RRGGBB", "surface": "#RRGGBB", "surfaceVariant": "#RRGGBB",
//                  "onBackground": "#RRGGBB", "onSurface": "#RRGGBB" },
//       "dark":  { ...same 8 keys... }
//     }
//   }
//
// "#AARRGGBB" (8-digit, alpha-prefixed — Android's Color.parseColor shape) is
// accepted too, as a superset. There is no platform color parser here, so hex
// shape is validated by hand below.
//
// The parsing/validation half of this file (parseTheme + the hex helpers) is
// pure — no DOM, no browser global — so it is unit-testable the same way
// model.js is (see test/theme.test.mjs). Only setThemeVars/clearThemeVars touch
// `document`, and only from inside a function body, so importing this module
// under plain Node (as the tests do) is safe as long as those two are never
// called outside a browser.
// ─────────────────────────────────────────────────────────────────────────────

import { mountActs } from './hyle/acts.js';

// Hyle's action keys are drawn, not just boxed (src/hyle/acts.js, review R3-05). Every screen loads this module through main.js, so the
// drawing starts here, once the page has its body; under plain Node (the tests) there is no document and nothing happens.
if (typeof document !== 'undefined' && document.documentElement && typeof window !== 'undefined' && !window.__hyActs) {
  window.__hyActs = true;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => mountActs(document), { once: true });
  else mountActs(document);
  // the custom theme's confirm step shows the theme's colours, not its text (R5-17): src/theme-preview.js keeps #themeSample in step
  import('./theme-preview.js').catch(() => { /* the step still shows the pasted text */ });
}

export const SCHEMA_VERSION = 1;

/** The 8 required color keys, per mode, in schema order. */
export const PALETTE_KEYS = [
  'primary', 'secondary', 'tertiary',
  'background', 'surface', 'surfaceVariant',
  'onBackground', 'onSurface',
];

const MODES = ['light', 'dark'];

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validate one hex color string. Accepts "#RRGGBB" or the 8-digit
 * alpha-prefixed "#AARRGGBB" superset. Returns null when valid, or a
 * human-readable reason naming the exact field and the bad value.
 */
export function validateHexColor(value, fieldPath) {
  if (typeof value !== 'string') {
    return `Invalid color for "${fieldPath}": ${JSON.stringify(value)} (expected a "#RRGGBB" or "#AARRGGBB" hex string).`;
  }
  if (value.charAt(0) !== '#') {
    return `Invalid color for "${fieldPath}": "${value}" (missing leading "#").`;
  }
  const body = value.slice(1);
  if (body.length !== 6 && body.length !== 8) {
    return `Invalid color for "${fieldPath}": "${value}" (expected 6 or 8 hex digits after "#", got ${body.length}).`;
  }
  if (!/^[0-9a-fA-F]+$/.test(body)) {
    return `Invalid color for "${fieldPath}": "${value}" (contains a non-hex digit).`;
  }
  return null;
}

/**
 * Parse and validate a theme JSON document from raw text.
 *
 * Returns { ok: true, theme } on success (theme is normalized: version,
 * name, colors.light.*, colors.dark.* — always present in canonical order),
 * or { ok: false, error } with ONE specific, named reason on failure. Never
 * throws — every malformed shape is caught and named instead.
 */
export function parseTheme(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `Not valid JSON: ${e.message}` };
  }

  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Theme must be a JSON object (got ' + (Array.isArray(raw) ? 'an array' : typeof raw) + ').' };
  }

  if (!('version' in raw)) {
    return { ok: false, error: 'Missing "version" field (expected 1).' };
  }
  if (raw.version !== SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported "version": ${JSON.stringify(raw.version)} (expected ${SCHEMA_VERSION}).` };
  }

  // "name" has no named malformed case in the spec — tolerate absence/bad type
  // rather than refusing the whole theme over a cosmetic label.
  const name = (typeof raw.name === 'string' && raw.name.trim()) ? raw.name : 'Custom theme';

  if (!isPlainObject(raw.colors)) {
    return { ok: false, error: 'Missing "colors" object.' };
  }

  const colors = {};
  for (const mode of MODES) {
    const modeColors = raw.colors[mode];
    if (!isPlainObject(modeColors)) {
      return { ok: false, error: `Missing "colors.${mode}" object.` };
    }
    const parsed = {};
    for (const key of PALETTE_KEYS) {
      const fieldPath = `colors.${mode}.${key}`;
      if (!(key in modeColors)) {
        return { ok: false, error: `Missing "${fieldPath}".` };
      }
      const err = validateHexColor(modeColors[key], fieldPath);
      if (err) return { ok: false, error: err };
      parsed[key] = modeColors[key];
    }
    colors[mode] = parsed;
  }

  return { ok: true, theme: { version: SCHEMA_VERSION, name, colors } };
}

// ── Hex → CSS color helpers ──────────────────────────────────────────────────

/** Split a validated "#RRGGBB" or "#AARRGGBB" string into {r,g,b,a}. a is 0..1. */
export function hexToRgb(hex) {
  const body = hex.slice(1);
  if (body.length === 8) {
    // Android Color.parseColor order: alpha first.
    const a = parseInt(body.slice(0, 2), 16);
    const r = parseInt(body.slice(2, 4), 16);
    const g = parseInt(body.slice(4, 6), 16);
    const b = parseInt(body.slice(6, 8), 16);
    return { r, g, b, a: a / 255 };
  }
  const r = parseInt(body.slice(0, 2), 16);
  const g = parseInt(body.slice(2, 4), 16);
  const b = parseInt(body.slice(4, 6), 16);
  return { r, g, b, a: 1 };
}

/** A validated hex string → a CSS color value (passthrough for 6-digit, rgba() for 8-digit). */
export function hexToCssColor(hex) {
  const { r, g, b, a } = hexToRgb(hex);
  if (a >= 1) return `#${hex.slice(-6)}`;
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(4))})`;
}

/** A validated hex string's RGB, recombined with a NEW alpha (ignores its own alpha). */
export function withAlpha(hex, alpha) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// ── Schema key → CSS custom property mapping ─────────────────────────────────
//
// index.html's :root/[data-theme="light"] blocks define 8 tokens today:
//   --violet (fixed accent, same in both modes), --violet-glow, --bg, --surface,
//   --surface2, --border, --ink, --ink2. The schema's 8 keys map onto them as
//   follows (documented at length in HANDOFF.md):
//
//   primary        → --violet        (the instrument's core accent: toolbar
//                                      active state, RPM dial, brake, sliders,
//                                      stat readouts, walkthrough nav)
//   secondary      → --secondary     (new var; the library/browsing surface —
//                                      sort-chip active state, scan button)
//   tertiary       → --tertiary      (new var; optional/audiophile info
//                                      surfaces — feel-knob values, latency
//                                      readout)
//   background     → --bg
//   surface        → --surface
//   surfaceVariant → --surface2
//   onSurface      → --ink           (most UI text sits on --surface)
//   onBackground   → --ink-bg        (new var, used ONLY by .logo, which is
//                                      the one bit of text painted directly on
//                                      --bg; falls back to --ink when unset so
//                                      the built-in theme needs no new default)
//
// --border and --violet-glow/--ink2 have no direct schema slot:
//   --violet-glow and --ink2 ARE derived (alpha-blended from primary/onSurface,
//     matching the built-in convention: glow at .28 dark/.18 light, ink2 at
//     .48 dark/.5 light) — same kind of call the Fotoz agent made blending its
//     AccentPalette presets into concrete secondary/tertiary hex.
//   --border is deliberately left as the built-in low-alpha hairline (not
//     derived from the palette) — it's a structural separator, not a themed
//     color slot in the schema, and a low-alpha white/black line reads fine
//     over any custom background/surface.
export const CSS_VAR_MAP = {
  primary: '--violet',
  secondary: '--secondary',
  tertiary: '--tertiary',
  background: '--bg',
  surface: '--surface',
  surfaceVariant: '--surface2',
  onSurface: '--ink',
  onBackground: '--ink-bg',
};

const GLOW_ALPHA = { dark: 0.28, light: 0.18 };
const INK2_ALPHA = { dark: 0.64, light: 0.68 };

/** Every CSS custom property a custom theme may set — used to clear them all cleanly. */
export const THEME_CSS_VARS = [
  ...Object.values(CSS_VAR_MAP),
  '--violet-glow', '--ink2', '--ink3', '--on-accent', '--on-secondary', '--accent-ink-dark', '--accent-ink-light',
];
const INK3_ALPHA = { dark: 0.56, light: 0.66 };

export const STORAGE_KEY = 'runout.customTheme';

/** Apply a validated theme's colors for one mode ('light'|'dark') as inline CSS vars. */
export function setThemeVars(theme, mode) {
  const c = theme.colors[mode];
  const style = document.documentElement.style;
  for (const [schemaKey, cssVar] of Object.entries(CSS_VAR_MAP)) {
    style.setProperty(cssVar, hexToCssColor(c[schemaKey]));
  }
  style.setProperty('--violet-glow', withAlpha(c.primary, GLOW_ALPHA[mode]));
  style.setProperty('--ink2', withAlpha(c.onSurface, INK2_ALPHA[mode]));
  style.setProperty('--ink3', withAlpha(c.onSurface, INK3_ALPHA[mode]));
  style.setProperty('--on-accent', onAccent(c.primary));
  style.setProperty('--on-secondary', onAccent(c.secondary));
  // the accent as words, readable on each theme's own surfaces (Hyle's accent-ink role)
  style.setProperty('--accent-ink-dark', accentInk('#' + theme.colors.dark.primary.slice(-6), 'dark', '#' + theme.colors.dark.surfaceVariant.slice(-6)));
  style.setProperty('--accent-ink-light', accentInk('#' + theme.colors.light.primary.slice(-6), 'light', '#' + theme.colors.light.surfaceVariant.slice(-6)));
}

/** Remove every inline var a custom theme set, reverting to the built-in stylesheet defaults. */
export function clearThemeVars() {
  const style = document.documentElement.style;
  for (const v of THEME_CSS_VARS) style.removeProperty(v);
}

/** Persist a validated theme as the active custom theme. */
export function storeTheme(theme) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
}

/** Read back the stored custom theme, if any. Never throws — a corrupt entry reads as none. */
export function loadStoredTheme() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  const result = parseTheme(raw);
  return result.ok ? result.theme : null;
}

/** Remove the stored custom theme (revert to the built-in default). */
export function clearStoredTheme() {
  localStorage.removeItem(STORAGE_KEY);
}

// ── Accent colour (Settings → Appearance) ────────────────────────────────────────────────────────────────────────────────
// A single accent replaces --violet (and the glow derived from it) when NO custom theme is active; a custom theme brings its own
// primary and wins. The helpers are pure, like the parser above; only setAccentVars/clearAccentVars touch `document`.

/** id -> hex. 'violet' is the built-in accent, 'orange' is the logo colour. */
export const ACCENT_PRESETS = Object.freeze([
  Object.freeze({ id: 'violet', label: 'Violet', hex: '#8E7BFF' }),
  Object.freeze({ id: 'orange', label: 'Logo orange', hex: '#FE5031' }),
  Object.freeze({ id: 'teal', label: 'Teal', hex: '#2EC4B6' }),
  Object.freeze({ id: 'blue', label: 'Blue', hex: '#4C9AFF' }),
  Object.freeze({ id: 'green', label: 'Green', hex: '#3DDC84' }),
  Object.freeze({ id: 'pink', label: 'Pink', hex: '#FF5FA2' }),
  Object.freeze({ id: 'amber', label: 'Amber', hex: '#FFB020' }),
]);
export const DEFAULT_ACCENT = 'violet';

/** A preset id, or "#rrggbb" (any case) -> { id, hex } (id is the preset id or the lower-case hex), else null. Never throws. */
export function resolveAccent(value) {
  if (typeof value !== 'string') return null;
  const p = ACCENT_PRESETS.find((a) => a.id === value);
  if (p) return { id: p.id, hex: p.hex };
  if (/^#[0-9a-fA-F]{6}$/.test(value)) {
    const hex = value.toUpperCase();
    const q = ACCENT_PRESETS.find((a) => a.hex === hex);
    return { id: q ? q.id : value.toLowerCase(), hex };
  }
  return null;
}

/** WCAG relative luminance of "#rrggbb" / "#aarrggbb" (alpha ignored). */
export function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** WCAG contrast ratio between two hex colours (1..21). */
export function contrastRatio(a, b) {
  const la = relativeLuminance(a), lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** Text colour ('#FFFFFF' or '#111111') that reads best on an accent-coloured button. */
export function onAccent(hex) { return contrastRatio(hex, '#FFFFFF') >= contrastRatio(hex, '#111111') ? '#FFFFFF' : '#111111'; }

// ── the accent as words (Hyle's accent-ink) ──────────────────────────────────────────────────────────────────────────────
// Any accent can be a fill, but not every accent can be read as text: violet on white is under 3:1. accentInk() moves the accent's
// lightness (OKLab, hue and chroma kept) until it reads at 4.5:1 on the theme's control surface, the darkest surface text sits on in
// light and the lightest in dark. The same figures as Hyle's src/hyle/colour.ts accentRamp().
const lin8 = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const delin8 = (c) => { const v = Math.max(0, Math.min(1, c)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; };
function oklab(hex) {
  const { r, g, b } = hexToRgb(hex);
  const [R, G, B] = [r, g, b].map((v) => lin8(v / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function unlab(L, a, b) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + c.map((v) => Math.round(delin8(v) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}
/** The surfaces accent words must read on: Hyle's control surface in each theme. */
export const INK_SURFACE = Object.freeze({ dark: '#212128', light: '#E9E9ED' });
/** "#rrggbb" accent + 'dark'|'light' -> "#RRGGBB" that reads at 4.5:1 or better on `surface`. Pure. */
export function accentInk(hex, mode = 'dark', surface = INK_SURFACE[mode === 'light' ? 'light' : 'dark']) {
  const dir = mode === 'light' ? -0.02 : 0.02;
  const [L, a, b] = oklab(hex);
  let ink = hex.toUpperCase();
  // each step is measured from the accent itself, so rounding never sticks; chroma eases off near white or black so the hue stays in gamut
  for (let i = 1; i <= 50 && contrastRatio(ink, surface) < 4.5; i++) { const k = Math.max(0.35, 1 - i * 0.015); ink = unlab(Math.max(0, Math.min(1, L + dir * i)), a * k, b * k); }
  return ink;
}

export const ACCENT_CSS_VARS = ['--violet', '--violet-glow', '--on-accent', '--accent-ink-dark', '--accent-ink-light'];

/** The custom properties an accent sets, for a mode ('light'|'dark'). Pure. null for an invalid accent. Both accent-ink values are set,
 *  because the players stay dark in the light theme and read the dark one (--hy-deck-accent-ink). */
export function accentVars(value, mode = 'dark') {
  const a = resolveAccent(value);
  if (!a) return null;
  return { '--violet': a.hex, '--violet-glow': withAlpha(a.hex, GLOW_ALPHA[mode === 'light' ? 'light' : 'dark']), '--on-accent': onAccent(a.hex),
    '--accent-ink-dark': accentInk(a.hex, 'dark'), '--accent-ink-light': accentInk(a.hex, 'light') };
}
export function setAccentVars(value, mode) {
  const v = accentVars(value, mode);
  const style = document.documentElement.style;
  if (!v) { for (const k of ACCENT_CSS_VARS) style.removeProperty(k); return false; }
  for (const [k, val] of Object.entries(v)) style.setProperty(k, val);
  return true;
}
export function clearAccentVars() { const style = document.documentElement.style; for (const k of ACCENT_CSS_VARS) style.removeProperty(k); }

// ── Export / starter template ────────────────────────────────────────────────────────────────────────────────────────────
// The built-in palettes written in the shared schema, so "Export" always has something to hand over and the owner has a valid
// starting point to edit. parseTheme() accepts it unchanged (test/settings-theme.test.mjs).
export function builtinThemeTemplate(name = 'Runout built-in') {
  return {
    version: SCHEMA_VERSION, name,
    colors: {
      dark:  { primary: '#8E7BFF', secondary: '#8E7BFF', tertiary: '#8E7BFF', background: '#000000', surface: '#0D0D12', surfaceVariant: '#16161E', onBackground: '#E8E8F0', onSurface: '#E8E8F0' },
      light: { primary: '#8E7BFF', secondary: '#8E7BFF', tertiary: '#8E7BFF', background: '#EBEBF2', surface: '#FFFFFF', surfaceVariant: '#E0E0EA', onBackground: '#0E0E1A', onSurface: '#0E0E1A' },
    },
  };
}
/** A validated theme -> the exact JSON text Export shows (2-space indent, canonical key order). */
export function exportThemeText(theme) { return JSON.stringify(theme, null, 2); }
