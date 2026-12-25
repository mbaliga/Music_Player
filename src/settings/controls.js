// controls.js — the Settings look, shared: DOM helper `h`, segmented choice `seg`, switch `sw`, slider `range`. Used by the Settings page and by the
// Device mode sheet so both read as one family (Hyle capsules with the disc toggle, Hyle cell buttons; no native checkboxes or <select>s).
// Styles: settings.css (.st-*) and src/hyle/hyle.css (.hy-*).
export const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};

// Hyle markup (src/hyle/hyle.css, from the Hyle design system's capsule reference): `seg` is a row of Hyle cell buttons (each option its own
// tile, the shared walls leaning, the chosen name in the accent with an underline, no highlight box); `sw` is a Hyle settings capsule (status dot
// on the left, the round disc toggle on the right, the whole row is the target). Explanatory text goes behind an info key (`tip`), not on the surface.
const SVG = 'http://www.w3.org/2000/svg';
/** The capsule's left status badge: a dot (the rest state). */
export function badge() {
  const b = h('span', { class: 'hy-badge', 'aria-hidden': 'true' });
  const svg = document.createElementNS(SVG, 'svg'); svg.setAttribute('viewBox', '-136 -136 272 272');
  const dot = document.createElementNS(SVG, 'circle'); dot.setAttribute('r', '45'); dot.setAttribute('class', 'hy-dot');
  svg.append(dot); b.append(svg);
  return b;
}

/** An info key and the note it opens: tip(text, about) -> { key, note }. The note is hidden until the key is pressed. */
let tipSeq = 0;
export function tip(text, about = '') {
  const id = 'hy-tip-' + (++tipSeq);
  const note = h('div', { class: 'hy-note', id, hidden: true }, text);
  const key = h('button', { type: 'button', class: 'hy-info', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': about ? `About ${about}` : 'More about this', onclick: (e) => {
    e.stopPropagation(); const open = note.hidden; note.hidden = !open; key.setAttribute('aria-expanded', String(open));
  } });
  return { key, note };
}

/** A labelled row: the label (with an info key when there is explanatory text), then the control, then the note the key opens. */
export function labelled(label, hint, control, cls = '') {
  const lab = label ? h('div', { class: 'st-label' }, label) : null;
  const row = h('div', { class: 'st-row ' + cls }, lab, control);
  if (hint) { const t = tip(hint, label); if (lab) { lab.append(t.key); lab.after(t.note); } else row.prepend(t.key, t.note); }
  return row;
}

export function seg(label, options, get, set) {
  const wrap = h('div', { class: 'st-seg hy-cells' + (options.length > 4 ? ' dense' : ''), role: 'radiogroup', 'aria-label': label });
  const btns = options.map((o) => h('button', { type: 'button', role: 'radio', class: 'hy-cell', 'data-v': String(o.value), onclick: () => { set(o.value); paint(); } }, h('span', { class: 'hy-cell-l' }, o.label), o.sub ? h('small', {}, o.sub) : null));
  const paint = () => { const cur = String(get()); btns.forEach((b) => { const on = b.dataset.v === cur; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }); };
  wrap.addEventListener('keydown', (e) => {
    const i = btns.indexOf(document.activeElement);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step || i < 0) return;
    e.preventDefault(); const n = btns[(i + step + btns.length) % btns.length]; n.focus(); n.click();
  });
  wrap.append(...btns); paint();
  return { el: wrap, paint };
}

/** A Hyle settings capsule with the disc toggle. sw(label, hint, get, set, { negative }) -> { el, paint, button }.
 *  negative: off is a bad outcome, so the off disc is red (the Hyle rule: grey off is a rest state, red off is a negative one). */
export function sw(label, hint, get, set, { negative = false } = {}) {
  const btn = h('button', { type: 'button', class: 'st-switch hy-cap hy-row' + (negative ? ' neg' : ''), role: 'switch', onclick: () => { set(!get()); paint(); } },
    badge(), h('span', { class: 'hy-name st-label' }, label), h('span', { class: 'hy-disc', 'aria-hidden': 'true' }, h('i')));
  const wrap = h('div', { class: 'hy-swrap' }, btn);
  if (hint) { const t = tip(hint, label); btn.setAttribute('aria-describedby', t.note.id); wrap.classList.add('has-tip'); wrap.append(t.key, t.note); }
  const paint = () => { const on = !!get(); btn.setAttribute('aria-checked', String(on)); btn.dataset.wash = on ? 'on' : 'off'; };
  paint();
  return { el: wrap, paint, button: btn };
}

/** A slider with a live value readout: range(label, hint, {min,max,step?}, get, set, fmt?) -> { el, paint }. Commits on release, shows the value while dragging. */
export function range(label, hint, { min, max, step = 1 }, get, set, fmt = (v) => String(v)) {
  const val = h('span', { class: 'st-val' });
  const input = h('input', { class: 'st-range', type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  const paint = () => { input.value = String(get()); val.textContent = fmt(Number(input.value)); };
  input.addEventListener('input', () => { val.textContent = fmt(Number(input.value)); });
  input.addEventListener('change', () => { set(Number(input.value)); paint(); });
  const head = h('div', { class: 'st-rangehead' }, h('div', { class: 'st-label' }, label), val);
  const el = h('div', { class: 'st-row' }, head, input);
  if (hint) { const t = tip(hint, label); head.firstChild.append(t.key); head.after(t.note); }
  paint();
  return { el, paint };
}
