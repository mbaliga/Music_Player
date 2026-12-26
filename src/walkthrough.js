// walkthrough.js — first-run tour. Plain DOM, no deps. Five short coach marks: after a welcome card, each step lights the real control it
// is about (the menu key, Records, the search key, the lock) and sits its card next to it, pointing at it. Skip is always on screen.
// Review R1-37: the old cards were large half-empty modals with generic text and an off-palette logo. Styles: src/shell/walkthrough.css.

import { trapFocus } from './ui/focus-trap.js';
import { logoSvg } from './shell/logo.js';

// target: which real control the step points at (TARGETS below). A step whose control is not on screen shows its card centred.
export const STEPS = [
  {
    logo: true,
    title: 'Welcome to Runout',
    body: 'Your music as records, cassettes and a radio dial.',
  },
  {
    title: 'The menu',
    body: 'Library, Turntable, Mixtapes, Radio. Or drag in from the left edge.',
    target: 'menu',
  },
  {
    title: 'Records',
    body: 'Flip through your records, put one on. Drag the disc to scratch.',
    target: 'records',
  },
  {
    title: 'Search',
    body: 'Songs, albums, tapes and stations, from any screen.',
    target: 'search',
  },
  {
    title: 'Lock',
    body: 'Music plays on with the screen off. Hold the lock to ignore touches.',
    target: 'lock',
    cta: true,   // the last card offers to scan the music (Walkthrough({ onScan, scanLabel }))
  },
];

/** CSS selectors for each target, first visible one wins. */
export const TARGETS = Object.freeze({
  menu: ['.page:not([hidden]) > .page-head > .hamburger'],
  records: ['.page:not([hidden]) #btnLibrary', '#cdLibBtn'],
  search: ['.page:not([hidden]) .page-search'],
  lock: ['.page:not([hidden]) .dm-key'],
});

/**
 * Where a coach-mark card goes for a target rect (pure). r = target rect or null, card = { w, h }, view = { w, h }.
 * -> { left, top, place: 'below' | 'above' | 'centre', arrowX }  (arrowX: the target's centre, in px from the card's left edge)
 */
export function placeCard(r, card, view, gap = 16, margin = 16) {
  const w = Math.min(card.w, view.w - 2 * margin);
  if (!r) return { left: Math.round((view.w - w) / 2), top: Math.round(Math.max(margin, (view.h - card.h) / 2)), place: 'centre', arrowX: null };
  const cx = (r.left + r.right) / 2;
  const left = Math.round(Math.min(Math.max(margin, cx - w / 2), view.w - margin - w));
  const below = (r.top + r.bottom) / 2 < view.h / 2;
  const top = below ? Math.round(r.bottom + gap) : Math.round(Math.max(margin, r.top - gap - card.h));
  const arrowX = Math.round(Math.min(Math.max(22, cx - left), w - 22));
  return { left, top, place: below ? 'below' : 'above', arrowX };
}

export class Walkthrough {
  /** opts: { onScan(), scanLabel, hasMusic() } — the last card's button ('Choose music folder' on the web, 'Scan my music' on the phone); hidden once there is music. */
  constructor(opts = {}) {
    this._step = 0;
    this._el = null;
    this._o = opts;
    this._onResize = () => { if (this._el && !this._el.classList.contains('hidden')) this._place(); };
  }

  showIfFirstRun() {
    if (!localStorage.getItem('runout.wtDone')) {
      setTimeout(() => this.show(0), 900);
    }
  }

  show(step = 0) {
    this._step = step;
    if (!this._el) this._build();
    this._el.classList.remove('hidden');
    this._render();
    if (!this._release) this._release = trapFocus(this._el.querySelector('.wt-card'), { initial: this._el.querySelector('.wt-next'), onEscape: () => this.hide() });
    window.addEventListener('resize', this._onResize);
  }

  hide() {
    if (this._release) { const r = this._release; this._release = null; r(); }
    window.removeEventListener('resize', this._onResize);
    this._ringEl?.classList.add('hidden');
    this._el?.classList.add('hidden');
    localStorage.setItem('runout.wtDone', '1');
  }

  _build() {
    const el = document.createElement('div');
    el.className = 'wt-overlay hidden';
    el.innerHTML = `
      <div class="wt-ring hidden" aria-hidden="true"></div>
      <div class="wt-card" role="dialog" aria-modal="true" aria-label="Walkthrough">
        <button class="wt-x" type="button" aria-label="Close tour"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
        <div class="wt-icon"></div>
        <h2 class="wt-title"></h2>
        <p class="wt-body"></p>
        <div class="wt-cta" hidden><button class="wt-scan" type="button"></button></div>
        <footer class="wt-foot">
          <div class="wt-dots" aria-hidden="true"></div>
          <div class="wt-nav">
            <button class="wt-skip" type="button">Skip</button>
            <span class="wt-sp"></span>
            <button class="wt-prev" type="button">Back</button>
            <button class="wt-next" type="button">Next</button>
          </div>
        </footer>
      </div>`;
    document.body.appendChild(el);
    this._el = el;
    this._ringEl = el.querySelector('.wt-ring');

    el.querySelector('.wt-x').addEventListener('click', () => this.hide());
    el.querySelector('.wt-skip').addEventListener('click', () => this.hide());
    el.querySelector('.wt-scan').addEventListener('click', () => { const f = this._o.onScan; this.hide(); if (f) { try { f(); } catch { /* the scan reports its own errors */ } } });
    el.addEventListener('click', (e) => { if (e.target === el || e.target === this._ringEl) this.hide(); });
    el.querySelector('.wt-prev').addEventListener('click', () => {
      if (this._step > 0) { this._step--; this._render(); }
    });
    el.querySelector('.wt-next').addEventListener('click', () => {
      if (this._step < STEPS.length - 1) { this._step++; this._render(); }
      else this.hide();
    });

    // Swipe left/right
    let sx = null;
    el.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx;
      sx = null;
      if (Math.abs(dx) < 40) return;
      if (dx < 0 && this._step < STEPS.length - 1) { this._step++; this._render(); }
      else if (dx > 0 && this._step > 0) { this._step--; this._render(); }
    }, { passive: true });
  }

  /** The step's real control, if it is on screen. */
  _target(s) {
    for (const sel of TARGETS[s.target] || []) {
      const e = document.querySelector(sel);
      if (!e) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return e;
    }
    return null;
  }

  _place() {
    const s = STEPS[this._step];
    const card = this._el.querySelector('.wt-card');
    const t = s.target ? this._target(s) : null;
    const r = t ? t.getBoundingClientRect() : null;
    const ring = this._ringEl;
    if (r) {
      const pad = 6, round = getComputedStyle(t).borderRadius === '50%' || Math.abs(r.width - r.height) < 2;
      Object.assign(ring.style, { left: (r.left - pad) + 'px', top: (r.top - pad) + 'px', width: (r.width + 2 * pad) + 'px', height: (r.height + 2 * pad) + 'px', borderRadius: round ? '50%' : '16px' });
      ring.classList.remove('hidden');
    } else ring.classList.add('hidden');
    this._el.dataset.spot = r ? '1' : '0';
    card.style.left = '0px'; card.style.top = '0px';
    const cr = card.getBoundingClientRect();
    const p = placeCard(r, { w: cr.width || 340, h: cr.height || 220 }, { w: window.innerWidth, h: window.innerHeight });
    card.style.left = p.left + 'px'; card.style.top = p.top + 'px';
    card.dataset.place = p.place;
    if (p.arrowX != null) card.style.setProperty('--wt-arrow-x', p.arrowX + 'px'); else card.style.removeProperty('--wt-arrow-x');
  }

  _render() {
    const s = STEPS[this._step];
    const card = this._el.querySelector('.wt-card');
    const icon = card.querySelector('.wt-icon');
    if (s.logo) icon.innerHTML = logoSvg(56, 'Runout');   // static markup (logo.js), no user text
    else icon.replaceChildren();
    card.querySelector('.wt-title').textContent = s.title;
    card.querySelector('.wt-body').textContent = s.body;
    const cta = card.querySelector('.wt-cta'), want = !!(s.cta && this._o.onScan && !(this._o.hasMusic && this._o.hasMusic()));
    cta.hidden = !want;
    if (want) card.querySelector('.wt-scan').textContent = this._o.scanLabel || 'Choose music folder';
    card.setAttribute('aria-label', `Tour, step ${this._step + 1} of ${STEPS.length}`);

    const next = card.querySelector('.wt-next');
    next.textContent = this._step === STEPS.length - 1 ? 'Let\u2019s go' : 'Next';
    card.querySelector('.wt-prev').style.visibility = this._step === 0 ? 'hidden' : '';

    card.querySelector('.wt-dots').innerHTML = STEPS.map((_, i) =>
      `<span class="wt-dot${i === this._step ? ' on' : ''}"></span>`
    ).join('');

    this._place();
  }
}
