// theme-preview.js — the custom theme's confirm step shows the theme, not its text (R5-17).
//
// "Confirm theme" (index.html #themeStepPreview) used to ask the listener to approve a block of JSON. A designer judges colours by looking
// at them, so the step now leads with a sample screen per mode (dark and light): the theme's own background, a card on its surface, the title
// and the quieter line in its inks, a Play key in its primary with the contrast word Runout would set on it, a chip on its surface variant,
// a progress rail in its secondary, and the eight colours as labelled swatches. The exact text that was pasted stays one tap away, in a
// disclosure under the sample, byte for byte as typed (main.js still fills #themePreviewText with textContent and nothing else).
//
// Nothing here applies a theme: every colour is set on the sample's own elements, never on <html>. The colours come only from parseTheme(),
// which accepts nothing but "#RRGGBB" / "#AARRGGBB", and every word goes in through textContent.
//
//   sampleSpec(theme)                 -> pure: [{ mode, label, colours: { key: css }, onPrimary, ink2, swatches: [{ key, name, hex, css }] }]
//   renderThemeSample(host, raw, doc) -> fills host with the sample for the pasted text (empty and hidden when the text is not a theme)
//   installThemePreview(doc)          -> keeps #themeSample in step with #themePreviewText, whoever writes it

import { parseTheme, PALETTE_KEYS, hexToCssColor, withAlpha, onAccent } from './theme.js';

/** Plain names for the eight schema keys, in schema order. */
export const SWATCH_NAMES = Object.freeze({
  primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary',
  background: 'Background', surface: 'Surface', surfaceVariant: 'Surface variant',
  onBackground: 'On background', onSurface: 'On surface',
});

/** A validated theme -> what the sample shows for each mode, dark first (the player side of Runout is dark). Pure. */
export function sampleSpec(theme) {
  if (!theme || !theme.colors) return [];
  return ['dark', 'light'].filter((m) => theme.colors[m]).map((mode) => {
    const c = theme.colors[mode];
    const colours = {};
    for (const k of PALETTE_KEYS) colours[k] = hexToCssColor(c[k]);
    return {
      mode, label: mode === 'dark' ? 'Dark' : 'Light', colours,
      onPrimary: onAccent(c.primary),
      ink2: withAlpha(c.onSurface, mode === 'dark' ? 0.64 : 0.68),
      swatches: PALETTE_KEYS.map((k) => ({ key: k, name: SWATCH_NAMES[k], hex: c[k].toUpperCase(), css: colours[k] })),
    };
  });
}

function mk(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

/** Fill `host` with the sample screens for `raw` (the pasted text). Returns true when a sample was drawn. */
export function renderThemeSample(host, raw, doc = host && host.ownerDocument) {
  if (!host || !doc) return false;
  host.replaceChildren();
  const r = parseTheme(String(raw == null ? '' : raw));
  if (!r.ok) { host.hidden = true; return false; }
  host.hidden = false;
  const name = mk(doc, 'div', 'tps-name', r.theme.name);
  host.append(name);
  const row = mk(doc, 'div', 'tps-row');
  for (const s of sampleSpec(r.theme)) {
    const fig = mk(doc, 'figure', 'tps-mode');
    fig.dataset.mode = s.mode;
    fig.setAttribute('aria-label', `${r.theme.name}, ${s.label.toLowerCase()} colours`);
    const screen = mk(doc, 'div', 'tps-screen');
    screen.style.background = s.colours.background; screen.style.color = s.colours.onBackground;
    screen.append(mk(doc, 'div', 'tps-head', s.label));
    const card = mk(doc, 'div', 'tps-card');
    card.style.background = s.colours.surface; card.style.color = s.colours.onSurface;
    const title = mk(doc, 'div', 'tps-title', 'Now playing');
    const sub = mk(doc, 'div', 'tps-sub', 'Artist · Album'); sub.style.color = s.ink2;
    const keys = mk(doc, 'div', 'tps-keys');
    const play = mk(doc, 'span', 'tps-play', 'Play'); play.style.background = s.colours.primary; play.style.color = s.onPrimary;
    const chip = mk(doc, 'span', 'tps-chip', 'Shuffle'); chip.style.background = s.colours.surfaceVariant; chip.style.color = s.colours.onSurface;
    keys.append(play, chip);
    const rail = mk(doc, 'div', 'tps-rail'); rail.style.background = s.colours.surfaceVariant;
    const fill = mk(doc, 'i', 'tps-fill'); fill.style.background = s.colours.secondary;
    const dot = mk(doc, 'i', 'tps-dot'); dot.style.background = s.colours.tertiary;
    rail.append(fill, dot);
    card.append(title, sub, keys, rail);
    screen.append(card);
    fig.append(screen);
    const list = mk(doc, 'ul', 'tps-swatches');
    list.setAttribute('aria-label', `${s.label} colours`);
    for (const w of s.swatches) {
      const li = mk(doc, 'li', 'tps-sw');
      li.dataset.key = w.key;
      const chipEl = mk(doc, 'span', 'tps-chipcol'); chipEl.style.background = w.css; chipEl.setAttribute('aria-hidden', 'true');
      li.append(chipEl, mk(doc, 'span', 'tps-swname', w.name), mk(doc, 'span', 'tps-hex', w.hex));
      list.append(li);
    }
    fig.append(list);
    row.append(fig);
  }
  host.append(row);
  return true;
}

/** Keep #themeSample drawn from #themePreviewText: main.js writes the pasted text there on Preview, and the sample follows. */
export function installThemePreview(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || typeof doc.getElementById !== 'function') return null;
  const text = doc.getElementById('themePreviewText');
  const host = doc.getElementById('themeSample');
  if (!text || !host) return null;
  const draw = () => renderThemeSample(host, text.textContent, doc);
  draw();
  const View = doc.defaultView;
  if (!View || typeof View.MutationObserver !== 'function') return null;
  const mo = new View.MutationObserver(draw);
  mo.observe(text, { childList: true, characterData: true, subtree: true });
  // the pasted text, verbatim, behind its own key; each new preview starts with it folded away again (hidden = not drawn, still the exact text)
  const key = doc.getElementById('themeRawKey');
  const fold = (open) => { text.hidden = !open; if (key) key.setAttribute('aria-expanded', open ? 'true' : 'false'); };
  if (key) key.addEventListener('click', () => fold(text.hidden));
  new View.MutationObserver(() => fold(false)).observe(text, { childList: true, characterData: true, subtree: true });
  return mo;
}

if (typeof document !== 'undefined' && typeof window !== 'undefined' && !window.__rtThemePreview) {
  window.__rtThemePreview = true;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => installThemePreview(document), { once: true });
  else installThemePreview(document);
}
