// jacket.js — a mixtape in its jacket: the clear Norelco case, the J-card behind the tape with its spine strip on top (the tape's
// name handwritten in the tape's own pen and ink, the tape length printed at the end), and the cassette itself. The cassette is the
// one shared rendering (Cassette.mount, static), so a jacket always shows the tape's chosen look; only the case and the card are new.
// DOM + CSS (src/cassette/cassette.css .cj*), sized by its width (aspect JACKET_ASPECT). Text goes in through textContent only.
import { Cassette } from './index.js';
import { JACKET_ASPECT } from './crate-layout.js';

export { JACKET_ASPECT };

const rgbOf = (c) => { const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(c || '').trim()); if (!m) return null; let x = m[1]; if (x.length === 3) x = x.split('').map((ch) => ch + ch).join(''); return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); };
const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const relLum = (rgb) => 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** WCAG contrast ratio of two hex colours (1..21); 1 when either is not a hex colour. */
export function contrastRatio(a, b) {
  const A = rgbOf(a), B = rgbOf(b); if (!A || !B) return 1;
  const x = relLum(A), y = relLum(B);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The spine's ink, pushed darker (or lighter, on a dark paper) until it reads at `min`:1 on the paper: printed text a listener reads. */
export function readableInk(ink, paper, min = 4.5) {
  const I = rgbOf(ink), P = rgbOf(paper);
  if (!I || !P) return ink;
  if (contrastRatio(ink, paper) >= min) return toHex(I);
  const to = relLum(P) > 0.18 ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0.1; t <= 1.0001; t += 0.1) {
    const c = toHex(I.map((v, i) => v + (to[i] - v) * t));
    if (contrastRatio(c, paper) >= min) return c;
  }
  return toHex(to);
}

/** The J-card's colours and pen from a cassette cfg (mixtape.js:cassetteCfg): the card takes the tape's label colour, the spine its paper and ink. */
export function jacketLook(cfg) {
  const st = Cassette.style(cfg && cfg.style) || {}, H = Cassette.helpers;
  const S = Object.assign({ panel: '#CDA760', body: '#353537', accent: '#E9463C', paper: '#EDEBE3', ink: '#2B2A28' }, st.slots || {}, (cfg && cfg.slots) || {});
  let card = st.clear ? H.mix(S.body, S.panel, 0.55) : S.panel;
  if (st.clear && H.lum(card) > 0.8) card = H.mix(card, '#8E949B', 0.3);
  const pen = Cassette.PENS[cfg && cfg.pen] || Cassette.PENS.marker;
  return { card, accent: S.accent, paper: S.paper, ink: readableInk(S.ink, S.paper), pen };
}

const SEP = /^[\s·•\-–—/|:,;+&]+|[\s·•\-–—/|:,;+&]+$/g;
/**
 * The ways a tape's name can be written on its spine, longest first, each shorter by whole words: the full name, then the part before
 * " / " (usually the album without the artist), then that part losing words from its end down to its first word. No form is ever cut
 * inside a word and none ends in a separator ("Double Set · CD 1" -> "Double Set · CD" -> "Double Set" -> "Double").
 */
export function spineForms(title) {
  const full = String(title || '').trim();
  const out = full ? [full] : [];
  const add = (t) => { t = t.replace(SEP, '').trim(); if (t && !out.includes(t)) out.push(t); };
  const head = full.split(' / ')[0].trim();
  add(head);
  const words = head.split(/\s+/);
  for (let n = words.length - 1; n >= 1; n--) add(words.slice(0, n).join(' '));
  return out;
}

/**
 * Does the text of `el` fit its box? scrollWidth / clientWidth are whole pixels (and scrollWidth never reads under clientWidth), so a name that
 * overflows by a fraction of a pixel passes them and still shows the spine's ellipsis ("Short Cuts / Tiny Ta…", review R7). Where the page can
 * measure, the text is measured to the fraction against the box, with the spine's slight tilt taken off for the moment of the measure (no
 * frame is drawn in between).
 */
function textFits(el) {
  if (el.scrollWidth > el.clientWidth) return false;
  const doc = el.ownerDocument, win = doc && doc.defaultView;
  if (!doc || !doc.createRange || !el.getBoundingClientRect) return true;
  const st = el.style, tr = st ? st.transform : '';
  if (st) st.transform = 'none';
  const rg = doc.createRange(); rg.selectNodeContents(el);
  const tw = rg.getBoundingClientRect().width, cs = win && win.getComputedStyle ? win.getComputedStyle(el) : null;
  const avail = el.getBoundingClientRect().width - (cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0);
  if (st) st.transform = tr;
  return tw <= avail + 0.001;
}

/**
 * Write the longest of `forms` that fits `el` without overflow (textFits). Pure DOM measuring; returns the form used. When not even the
 * shortest form fits, it is written a little smaller (down to 8 px) rather than cut, so no spine ever shows an ellipsis.
 */
export function fitSpine(el, forms) {
  if (!el || !forms || !forms.length) return '';
  const st = el.style, ds = el.dataset;
  if (st && ds && ds.fs0 != null) { st.fontSize = ds.fs0; delete ds.fs0; }   // a shrink from an earlier fit is undone: the room may have grown
  for (const t of forms) {
    if (el.textContent !== t) el.textContent = t;
    if (textFits(el)) return t;
  }
  const win = el.ownerDocument && el.ownerDocument.defaultView;
  if (st && ds && win && win.getComputedStyle && el.clientWidth > 0) {
    const fs0 = st.fontSize || '';
    let px = parseFloat(win.getComputedStyle(el).fontSize) || 12;
    while (px > 8 && !textFits(el)) { px -= 0.5; st.fontSize = px + 'px'; }
    if (st.fontSize !== fs0) ds.fs0 = fs0;
  }
  return el.textContent;
}

// every spine that may need a shorter form, re-fitted when any web font loads (one listener for all jackets, not one each)
const LIVE = new Set();
let fontHooked = false;
function refitSpines() {
  for (const e of LIVE) {
    if (!e.el.isConnected) { if (e.seen) LIVE.delete(e); continue; }
    e.seen = true;
    if (e.el.clientWidth) fitSpine(e.el, e.forms);
  }
}
function hookFonts() {
  if (fontHooked) return;
  const fonts = typeof document !== 'undefined' && document.fonts;
  if (!fonts) return;
  fontHooked = true;
  if (fonts.addEventListener) fonts.addEventListener('loadingdone', refitSpines);
  if (fonts.ready && fonts.ready.then) fonts.ready.then(refitSpines, () => {});
}
function watchSpine(el, forms, fam) {
  const e = { el, forms, seen: false };
  LIVE.add(e);
  hookFonts();
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => { if (!el.clientWidth) return; e.seen = true; fitSpine(el, forms); }).observe(el);
  }
  // the pen's face may still be on its way when the spine first lays out: check again once it is in
  const fonts = typeof document !== 'undefined' && document.fonts;
  if (fonts && fonts.load && fam) fonts.load('16px ' + fam).then(() => { if (el.isConnected && el.clientWidth) fitSpine(el, forms); }, () => {});
}

/**
 * Build a jacket. item = { cfg, name?, length? ('C60', 'C90' …: tapeMark, never 'LP') }. opts.tape === false leaves the cassette out (a cheap stand-in).
 * -> the .cj element (not yet in the document; call Cassette.refit() once it is, so the label text fits).
 */
export function makeJacket(item, opts = {}) {
  const cfg = item.cfg || {}, look = jacketLook(cfg);
  const d = document;
  const root = d.createElement('div'); root.className = 'cj';
  root.style.setProperty('--cj-card', look.card);
  root.style.setProperty('--cj-acc', look.accent);
  root.style.setProperty('--cj-paper', look.paper);
  root.style.setProperty('--cj-ink', look.ink);
  root.style.setProperty('--cj-pen', look.pen.family);
  const card = d.createElement('div'); card.className = 'cj-card';
  const spine = d.createElement('div'); spine.className = 'cj-spine';
  const name = d.createElement('span'); name.className = 'cj-name';
  const title = String(item.name || (cfg.text && cfg.text.title) || 'Untitled');
  name.textContent = look.pen.upper ? title.toUpperCase() : title;
  name.style.transform = 'rotate(' + (look.pen.tilt || 0) * 0.6 + 'deg)';
  // a long name is written smaller rather than cut (the spine strip is what shows of every tape in the stack): about 23 letters fit at full size
  const fit = Math.max(0.6, Math.min(1, (look.pen.upper ? 18 : 22) / Math.max(1, [...title].length)));   // capitals run wider
  if (fit < 1) name.style.fontSize = `max(12px, calc(6.6cqw * ${fit.toFixed(3)}))`;   // ... but never under 12 px: past that the spine cuts it with an ellipsis
  spine.append(name);
  // a name still too long for the spine at 12 px is written shorter by whole words (spineForms), never cut. It is re-checked whenever
  // the spine changes size and whenever a web font finishes loading: the handwriting pens are web fonts, and a name that fitted in the
  // fallback face can overflow once the pen's own face arrives
  const forms = spineForms(title).map((t) => (look.pen.upper ? t.toUpperCase() : t));
  if (forms.length > 1) watchSpine(name, forms, look.pen.family);
  if (item.length) { const len = d.createElement('span'); len.className = 'cj-len'; len.textContent = String(item.length); spine.append(len); }
  const tape = d.createElement('div'); tape.className = 'cj-tape';
  if (opts.tape !== false) { try { Cassette.mount(tape, Object.assign({}, cfg, { static: true })); } catch { /* the case still reads without its tape */ } }
  const glass = d.createElement('i'); glass.className = 'cj-glass'; glass.setAttribute('aria-hidden', 'true');
  root.append(card, spine, tape, glass);
  root.setAttribute('aria-hidden', 'true');
  return root;
}
