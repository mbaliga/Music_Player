// jacket.js — a mixtape in its jacket: the clear Norelco case, the J-card behind the tape with its spine strip on top (the tape's
// name handwritten in the tape's own pen and ink, the tape length printed at the end), and the cassette itself. The cassette is the
// one shared rendering (Cassette.mount, static), so a jacket always shows the tape's chosen look; only the case and the card are new.
// DOM + CSS (src/cassette/cassette.css .cj*), sized by its width (aspect JACKET_ASPECT). Text goes in through textContent only.
import { Cassette } from './index.js';
import { JACKET_ASPECT } from './crate-layout.js';

export { JACKET_ASPECT };

/** The J-card's colours and pen from a cassette cfg (mixtape.js:cassetteCfg): the card takes the tape's label colour, the spine its paper and ink. */
export function jacketLook(cfg) {
  const st = Cassette.style(cfg && cfg.style) || {}, H = Cassette.helpers;
  const S = Object.assign({ panel: '#CDA760', body: '#353537', accent: '#E9463C', paper: '#EDEBE3', ink: '#2B2A28' }, st.slots || {}, (cfg && cfg.slots) || {});
  let card = st.clear ? H.mix(S.body, S.panel, 0.55) : S.panel;
  if (st.clear && H.lum(card) > 0.8) card = H.mix(card, '#8E949B', 0.3);
  const pen = Cassette.PENS[cfg && cfg.pen] || Cassette.PENS.marker;
  return { card, accent: S.accent, paper: S.paper, ink: S.ink, pen };
}

/**
 * Build a jacket. item = { cfg, name?, length? ('C60', 'LP' …) }. opts.tape === false leaves the cassette out (a cheap stand-in).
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
  spine.append(name);
  if (item.length) { const len = d.createElement('span'); len.className = 'cj-len'; len.textContent = String(item.length); spine.append(len); }
  const tape = d.createElement('div'); tape.className = 'cj-tape';
  if (opts.tape !== false) { try { Cassette.mount(tape, Object.assign({}, cfg, { static: true })); } catch { /* the case still reads without its tape */ } }
  const glass = d.createElement('i'); glass.className = 'cj-glass'; glass.setAttribute('aria-hidden', 'true');
  root.append(card, spine, tape, glass);
  root.setAttribute('aria-hidden', 'true');
  return root;
}
