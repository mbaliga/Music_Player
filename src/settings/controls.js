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

// Hyle markup (src/hyle/hyle.css, ported from the Hyle design system's src/hyle/*.ts, 24 Dec 2026):
//   seg       the choice capsule (cells.ts, choice="one"): a capsule with tiles inside; the chosen tile is filled, its name in contrast text
//   sw        a settings capsule (status dot on the left, the round disc toggle on the right, the whole row is the target)
//   capField  the capsule text field (capsule.ts): the left status badge (dot, tick, "!", asterisk, off bar) and its wash
//   themeSwitch  the light/dark capsule (sun or moon) with Auto fused beside it (theme.ts)
// Explanatory text goes behind an info key (`tip`), not on the surface.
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

// A state control sets how the machine runs now (Repeat, the sleep timer); the 24 Dec ruling draws it hard and squarish outside, with the
// same irregular seams inside. A choice (a value: a ground, a size, a writer) keeps the capsule. Callers that do not pass { state } yet are
// recognised by their label.
const STATE_LABELS = new Set(['Repeat', 'Sleep timer']);
export function seg(label, options, get, set, { state = STATE_LABELS.has(label) } = {}) {
  const wrap = h('div', { class: 'st-seg hy-cells' + (options.length > 4 ? ' dense' : '') + (state ? ' state' : ''), role: 'radiogroup', 'aria-label': label });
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

// ── the capsule text field (Hyle capsule.ts) ──────────────────────────────────────────────────────────────────────────────────────
// The badge is Madhav's field drawing: 320 units, centred on 0,0. One group per state; the field shows one at a time (data-glyph).
const STAR = 'M506.916 719.965C504.277 723.401 499.382 724.112 495.875 721.569C492.241 718.934 491.485 713.825 494.201 710.251L516.585 680.798C518.239 678.621 517.271 675.464 514.682 674.588L483.272 663.964C479.214 662.592 476.968 658.254 478.192 654.147C479.47 649.855 484.035 647.461 488.293 648.849L519.88 659.15C522.466 659.993 525.12 658.066 525.12 655.347V622C525.12 617.582 528.781 614 533.2 614C537.618 614 541.279 617.582 541.279 622V655.334C541.279 658.057 543.94 659.984 546.527 659.134L578.032 648.786C582.198 647.418 586.71 649.72 588.123 653.871C589.547 658.052 587.333 662.659 583.152 664.084L552.319 674.59C549.743 675.468 548.777 678.606 550.412 680.781L572.58 710.259C575.268 713.834 574.469 718.943 570.847 721.568C567.353 724.102 562.446 723.43 559.799 720.02L536.376 689.835C534.77 687.765 531.64 687.773 530.044 689.851L506.916 719.965Z';   // Hyle's asterisk, drawn about 533,670
function badgeSvg() {
  const el = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const g = (cls, ...kids) => { const x = el('g', { class: cls }); x.append(...kids); return x; };
  const svg = el('svg', { class: 'hy-fbadge', viewBox: '-160 -160 320 320', 'aria-hidden': 'true' });
  svg.append(
    g('dot', el('circle', { r: '45', class: 'plain' })),
    g('off', el('rect', { x: '-65', y: '-22.67', width: '130', height: '45.33', rx: '22.67', class: 'plain' })),
    g('alert', el('circle', { r: '85', class: 'bg' }), el('rect', { x: '-5.5', y: '-37', width: '11', height: '50', rx: '5.5', class: 'mk' }), el('circle', { cy: '29', r: '7', class: 'mk' })),
    g('check', el('circle', { r: '85', class: 'bg' }), el('path', { d: 'M-28 18.4L-4.75 31.9L28 -25', class: 'tick' })),
    g('star', el('path', { d: STAR, class: 'st', transform: 'scale(.88) translate(-533 -670)' })));
  return svg;
}

let capSeq = 0;
/**
 * capField({ label, type, placeholder, value, inputmode, required, check, saved, mono, autocomplete }) -> { el, input, settle(strict), report(), setError(text), clear() }
 *   check(value) -> a short reason when the value is wrong, else null (the field shows "!" and the reason under it)
 *   saved() -> true when a secret is stored for this field (an empty field then shows the tick: "there is one, it is not shown")
 * The reason sits under the field, never inside it, so a narrow phone never cuts it.
 */
export function capField({ label, type = 'text', placeholder = '', value = '', inputmode = 'text', required = false, check = null, saved = null, mono = false, autocomplete = 'off' } = {}) {
  const id = 'hy-capf-' + (++capSeq);
  const input = h('input', { class: 'hy-capf-in', type, inputmode, placeholder, 'aria-label': label, autocomplete, autocapitalize: 'off', spellcheck: 'false', required: required || null });
  if (value) input.value = value;
  const hint = h('div', { class: 'hy-capf-hint', id: id + '-h', role: 'status', 'aria-live': 'polite', hidden: true });
  const cap = h('div', { class: 'hy-cap', 'data-glyph': 'dot' }, badgeSvg(), input);
  const el = h('div', { class: 'hy-capf' + (mono ? ' mono' : '') }, cap, hint);
  let forced = null;
  const show = (glyph, wash) => { cap.setAttribute('data-glyph', glyph); if (wash) cap.setAttribute('data-wash', wash); else cap.removeAttribute('data-wash'); };
  function settle(strict = false) {
    const v = String(input.value || ''), focus = document.activeElement === input;
    let wrong = forced;
    if (!wrong && v && check) { try { wrong = check(v); } catch { wrong = null; } }
    if (!wrong && !v && strict && required) wrong = 'Needed';
    if (input.disabled) show('off', null);
    else if (wrong) show('alert', 'signal');
    else if (v && check) show('check', focus ? 'focus' : 'ok');
    else if (!v && saved && saved()) show('check', focus ? 'focus' : null);
    else show(required && !v ? 'star' : 'dot', focus ? 'focus' : null);
    hint.hidden = !wrong; hint.textContent = wrong || '';
    input.setAttribute('aria-invalid', String(!!wrong));
    if (wrong) input.setAttribute('aria-describedby', hint.id); else input.removeAttribute('aria-describedby');
    return !wrong;
  }
  input.addEventListener('input', () => { forced = null; settle(); });
  input.addEventListener('focus', () => settle());
  input.addEventListener('blur', () => settle());
  settle();
  return {
    el, input, settle,
    /** true when the field may be used (marks an empty required field too). */
    report() { return settle(true); },
    /** Show a reason that came from elsewhere (a failed save or test); cleared by the next keystroke. */
    setError(text) { forced = text || null; settle(); },
    clear() { input.value = ''; forced = null; settle(); },
  };
}

// ── the light / dark capsule and Auto (Hyle theme.ts) ─────────────────────────────────────────────────────────────────────────────
/** The join between two controls that work together: a neck whose sides are quarter circles. hold 0..1: a thread (they know each
 *  other) to a full neck (one is driving the other now). Between two round ends of radius r whose centres are `apart` px apart. */
export function neck(r, apart, hold) {
  const n2 = (v) => Math.round(v * 100) / 100 + 0;
  const k = Math.max(0, Math.min(1, hold)), a = 0.38 + 0.5 * k, y = Math.sin(a) * r, x = Math.cos(a) * r, mid = r * 0.2 + r * 0.38 * k, c = 2 * mid - y;
  return `M${n2(x)} ${n2(-y)}Q${n2(apart / 2)} ${n2(-c)} ${n2(apart - x)} ${n2(-y)}L${n2(apart - x)} ${n2(y)}Q${n2(apart / 2)} ${n2(c)} ${n2(x)} ${n2(y)}Z`;
}

/**
 * themeSwitch({ isLight, isAuto, setLight(bool), setAuto(bool) }) -> { el, paint }
 * The capsule shows the sun in Light and the crescent moon in Dark and says which; a press turns to the other (and stops Auto). Auto is the
 * round clock beside it: pressed, the phone decides, the minute hand ticks round (and its face is ringed in the accent ink, so it reads
 * without motion too), and the neck between the two is full; off, the clock stands still and the neck thins to a thread.
 */
export function themeSwitch({ isLight, isAuto, setLight, setAuto }) {
  const svgEl = (tag, attrs) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const neckPath = svgEl('path', {});
  const neckSvg = svgEl('svg', { class: 'hy-theme-neck', 'aria-hidden': 'true' }); neckSvg.append(neckPath);
  // the sun (a disc with eight rays) and the crescent moon: Hyle's own glyphs (the Hyle repo's components/icon/icons.ts, sun and moon), on
  // one wheel, so the sun sets as the moon rises (R2-15: a crescent, not a plain disc that reads as a second sun)
  const sunSvg = svgEl('svg', { viewBox: '0 0 24 24', class: 'hy-glyph' });
  sunSvg.append(svgEl('circle', { cx: '12', cy: '12', r: '4.2', class: 'core' }), svgEl('path', { d: 'M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2', class: 'rays' }));
  const moonSvg = svgEl('svg', { viewBox: '0 0 24 24', class: 'hy-glyph' });
  moonSvg.append(svgEl('path', { d: 'M20 14A9 9 0 1 1 10 4A7 7 0 0 0 20 14Z', class: 'crescent' }));
  const sunI = h('i', { class: 'sun' }), moonI = h('i', { class: 'moon' }); sunI.append(sunSvg); moonI.append(moonSvg);
  const wheel = h('span', { class: 'hy-theme-wheel' }, sunI, moonI);
  // the wheel turns inside its own round slot at the capsule's left end, which clips it: the sun sets and the moon rises there and never
  // pass under the word (review R3-19)
  const slot = h('span', { class: 'hy-theme-slot', 'aria-hidden': 'true' }, wheel);
  const word = h('span', { class: 'hy-theme-w' });
  const sky = h('button', { type: 'button', class: 'hy-theme-sky', 'data-part': 'theme-sky', onclick: () => { setLight(!isLight()); paint(); } }, slot, word);
  // Auto: a clock face with two hands (the 7-8 Dec ruling: a still clock when off, a ticking clock when on)
  const clock = svgEl('svg', { viewBox: '0 0 40 40', 'aria-hidden': 'true' });
  const hourHand = svgEl('path', { d: 'M20 20V12.5', class: 'hand-h' }), minHand = svgEl('path', { d: 'M20 20H28.5', class: 'hand-m' });
  clock.append(svgEl('circle', { cx: '20', cy: '20', r: '14.5', class: 'face' }), hourHand, minHand, svgEl('circle', { cx: '20', cy: '20', r: '1.9', class: 'pin' }));
  const auto = h('button', { type: 'button', class: 'hy-theme-auto', 'data-part': 'theme-auto', 'aria-label': 'Auto: follow the phone’s light or dark setting', onclick: () => { setAuto(!isAuto()); paint(); } }, clock);
  const el = h('div', { class: 'hy-theme', role: 'group', 'aria-label': 'Light or dark' }, neckSvg, sky, auto);
  let turns = -1;
  function paint() {
    const light = !!isLight(), on = !!isAuto();
    if (turns < 0) turns = light ? 0 : 1; else if (turns % 2 !== (light ? 0 : 1)) turns++;
    if (wheel.style && wheel.style.setProperty) wheel.style.setProperty('--a', `${-turns * 180}deg`);
    word.textContent = light ? 'Light' : 'Dark';
    sky.dataset.v = light ? 'light' : 'dark';
    sky.setAttribute('aria-label', light ? 'Light. Press for dark.' : 'Dark. Press for light.');
    auto.setAttribute('aria-pressed', String(on));
    el.dataset.auto = String(on);
    neckPath.setAttribute('d', neck(22, 48, on ? 1 : 0));
  }
  paint();
  return { el, paint, sky, auto };
}
