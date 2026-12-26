// rightnow-mark.js — the persistent "Right now" mark on the player (R2-25). DOM only; main.js decides when it shows and what a nudge does.
//
// While a Right now queue is on the platter a small mark under the header names it and the moment it was picked for ("Right now · Morning").
// A tap opens a card: why these songs (each reason on its own line), how many songs it has measured so far, and two keys that nudge the
// picks, "Calmer" and "More energy". A nudge re-picks the songs that have not started yet, at once. The mark updates whenever Right now
// re-picks, so a change of pace or heart rate shows where the listener is looking, not only in a three-second note.
import { trapFocus } from '../ui/focus-trap.js';

const h = (doc, tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const WAVE = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M3 12h3l2-5 3 10 3-8 2 3h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The short words on the mark: the first reason (the time of day) and, when there is one, the activity. */
/** The card's line on how much of the library is measured. R9-09: the genre sentence only while some songs are still unmeasured. */
export function learnText(l) {
  if (!(l && l.of > 0)) return '';
  const n = (x) => Number(x).toLocaleString('en-US');
  if (l.learned >= l.of) return l.of === 1 ? 'Your one song is measured.' : `All ${n(l.of)} songs are measured.`;
  return `Measured so far: ${n(l.learned)} of ${n(l.of)} songs. ${l.learned < l.of * 0.2 ? 'Until a song is measured its genre stands in, so early picks lean on genre.' : 'Songs not measured yet are judged by their genre.'}`;
}

export function markText(target) {
  const r = (target && Array.isArray(target.reasons) ? target.reasons : []).filter(Boolean);
  if (!r.length) return 'Right now';
  const act = r.find((x) => /^(walking|running)/.test(x));
  const nudge = r.find((x) => /^you asked for /.test(x));
  const second = act ? act.split(',')[0] : nudge ? nudge.replace(/^you asked for /, '') : '';
  return `Right now · ${r[0]}${second ? ' · ' + second : ''}`;
}

/**
 * host: the Albums page. opts = { onNudge(dir: -1 | 1), learned?: () => ({ learned, of }), note?: string, before?: Element }
 * -> { el, show(target), hide(), open(), close(), get shown, get isOpen }
 */
export function mountRightNowMark(host, opts = {}) {
  const doc = host.ownerDocument || document;
  const b = h(doc, 'button', 'rn-mark'); b.type = 'button'; b.id = 'rightNowMark'; b.hidden = true;
  b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false');
  const ic = h(doc, 'span', 'rn-ic'); ic.innerHTML = WAVE;
  const tx = h(doc, 'span', 'rn-tx', 'Right now');
  b.append(ic, tx);
  if (opts.before && opts.before.parentNode === host) host.insertBefore(b, opts.before); else host.appendChild(b);

  // the card
  const card = h(doc, 'div', 'rn-card'); card.id = 'rightNowCard'; card.hidden = true;
  card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-labelledby', 'rightNowCardTitle');
  const scrim = h(doc, 'div', 'rn-scrim'); scrim.setAttribute('aria-hidden', 'true');
  const box = h(doc, 'div', 'rn-box');
  const title = h(doc, 'h2', 'rn-title', 'Right now'); title.id = 'rightNowCardTitle';
  const lead = h(doc, 'p', 'rn-lead', 'These songs were picked for:');
  const list = h(doc, 'ul', 'rn-reasons');
  const learnEl = h(doc, 'p', 'rn-learn');
  const keys = h(doc, 'div', 'rn-keys'); keys.setAttribute('role', 'group'); keys.setAttribute('aria-label', 'Nudge the picks');
  const calmer = h(doc, 'button', 'hy-btn rn-key rn-calmer', 'Calmer'); calmer.type = 'button';
  const more = h(doc, 'button', 'hy-btn rn-key rn-more', 'More energy'); more.type = 'button';
  keys.append(calmer, more);
  const hint = h(doc, 'p', 'rn-hint', 'A nudge re-picks the songs that have not started yet.');
  const close = h(doc, 'button', 'hy-btn text rn-close', 'Close'); close.type = 'button';
  box.append(title, lead, list, learnEl, keys, hint, close);
  card.append(scrim, box);
  doc.body.appendChild(card);

  let target = null, release = null;
  function paint() {
    tx.textContent = markText(target);
    b.setAttribute('aria-label', `${markText(target)}. Why these songs, and nudge them`);
    list.textContent = '';
    for (const r of (target && target.reasons) || []) list.append(h(doc, 'li', '', r.charAt(0).toUpperCase() + r.slice(1)));
    const l = opts.learned ? opts.learned() : null;
    learnEl.textContent = learnText(l);
    learnEl.hidden = !learnEl.textContent;
    const n = (target && target.nudge) || 0;
    calmer.disabled = n <= -2; more.disabled = n >= 2;
  }
  function open() {
    if (b.hidden) return;
    paint(); card.hidden = false; b.setAttribute('aria-expanded', 'true');
    if (!release) release = trapFocus(box, { initial: close, onEscape: shut });
  }
  function shut() {
    if (card.hidden) return;
    card.hidden = true; b.setAttribute('aria-expanded', 'false');
    if (release) { const r = release; release = null; r(); }
  }
  b.addEventListener('click', open);
  close.addEventListener('click', shut);
  scrim.addEventListener('click', shut);
  calmer.addEventListener('click', () => { try { opts.onNudge && opts.onNudge(-1); } catch { /* */ } });
  more.addEventListener('click', () => { try { opts.onNudge && opts.onNudge(1); } catch { /* */ } });

  return {
    el: b, card,
    show(t) { target = t || target; b.hidden = false; paint(); },
    hide() { b.hidden = true; shut(); },
    open, close: shut,
    get shown() { return !b.hidden; },
    get isOpen() { return !card.hidden; },
  };
}
