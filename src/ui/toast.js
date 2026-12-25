// toast.js — the app's one pop-up note. Every screen that tells the user something in passing ("Found 36 songs", "Right now: Daytime",
// "Cannot play …") goes through here, so there is one look (Hyle tokens: raised field, hairline, ink), one queue and one place.
//
//   import { toast } from './ui/toast.js';
//   toast('Found 36 songs');                                  routine note: polite live region, about 4-9 s
//   toast('Cannot play "Song": the file is damaged', { tone: 'error' });
//   toast('Storage is full', { tone: 'warn', ms: 8000, assertive: true });
//   toastScreenChanged()                                      the shell calls this on every section change: the note on screen is done
//
// The rules (review R1-06):
//   * one note at a time: later notes queue behind the one showing (and behind an action snackbar, src/ui/snackbar.js).
//   * never over controls: the note goes in a reserved zone, just under the active screen's header or just above its bottom bar (mini
//     player and search key), whichever covers fewer interactive elements on that screen. It never takes touches (pointer-events: none).
//   * polite by default; `assertive` only for something that must interrupt.
//   * no repeats: a note that is showing or queued is not added again, and a routine note that has been shown is not shown again for a
//     while, so it does not follow the user from screen to screen. A note ends when the screen changes.
// Text goes in through textContent only. The element id stays #rtToast (the CI tour looks for it).

export const TOAST_ID = 'rtToast';
export const REPEAT_MS = 15000;      // a routine note already shown is not shown again within this window
export const MAX_CHARS = 160;
const GAP = 8;

/** How long a note stays: long enough to read (about 45 ms a character on top of 3.5 s), never past 9 s, unless the caller says. */
export function noteMs(text, ms) {
  if (Number.isFinite(ms) && ms > 0) return Math.min(20000, Math.max(1500, ms));
  const n = String(text || '').length;
  return Math.min(9000, Math.max(3500, 3500 + 45 * n));
}

/** Notes are short. A runaway message is cut at a word boundary (never inside a word) with an ellipsis. */
export function clipText(text, max = MAX_CHARS) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:–—-]+$/, '') + '…';
}

/**
 * Whether a note should be added. state = { current: {text}|null, queue: [{text}], recent: Map<text, shownAt>, now }.
 * -> 'show' | 'extend' (the same note is on screen: keep it up longer) | 'skip'
 */
export function admit(text, tone, state) {
  const { current, queue = [], recent = new Map(), now = Date.now() } = state || {};
  if (!text) return 'skip';
  if (current && current.text === text) return 'extend';
  if (queue.some((q) => q.text === text)) return 'skip';
  const at = recent.get(text);
  if (tone !== 'error' && Number.isFinite(at) && now - at < REPEAT_MS) return 'skip';
  return 'show';
}

const area = (a, b) => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
};

/**
 * Where the note goes. zones = [{ edge: 'top', y } | { edge: 'bottom', y }] in preference order (top: the note's top edge sits at y;
 * bottom: its bottom edge sits at y). box = { width, height, centerX }. obstacles = rects of the visible interactive elements.
 * -> { edge, y, overlap } of the zone whose note box covers the least control area (ties keep the earlier zone).
 */
export function pickZone(zones, box, obstacles = []) {
  let best = null;
  for (const z of zones || []) {
    if (!z || !Number.isFinite(z.y)) continue;
    const left = box.centerX - box.width / 2, right = box.centerX + box.width / 2;
    const r = z.edge === 'bottom' ? { left, right, top: z.y - box.height, bottom: z.y } : { left, right, top: z.y, bottom: z.y + box.height };
    let o = 0;
    for (const ob of obstacles) o += area(r, ob);
    if (!best || o < best.overlap) best = { edge: z.edge, y: z.y, overlap: o };
    if (o === 0) break;
  }
  return best;
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const S = { doc: null, el: null, msgEl: null, badgeEl: null, current: null, queue: [], recent: new Map(), timer: 0, waitT: 0 };

const INTERACTIVE = 'button, a[href], input, select, textarea, [role="button"], [role="slider"], [role="switch"], [role="radio"], [role="checkbox"], [role="tab"], [role="option"], [tabindex]:not([tabindex="-1"])';

const shown = (el) => {
  if (!el || !el.isConnected || el.hidden || (el.classList && el.classList.contains('hidden'))) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/** The screen the user is looking at: the topmost open overlay, else the shell (the current page and its bottom bar). */
function activeLayer(doc) {
  for (const sel of ['.ed-ov', '.search-ov:not(.hidden)', '.tp:not(.hidden)', '.ly-ov:not([hidden])']) {
    const all = [...doc.querySelectorAll(sel)].filter(shown);
    if (all.length) return { root: all[all.length - 1], kind: sel };
  }
  return { root: doc.getElementById('shell') || doc.body, kind: 'shell' };
}

function zonesFor(doc, layer) {
  const win = doc.defaultView || globalThis;
  const H = win.innerHeight || 800;
  const firstBottom = (sels) => { for (const s of sels) { const e = layer.root.querySelector(s); if (shown(e)) return e.getBoundingClientRect().bottom; } return NaN; };
  let top = firstBottom(['.so-chips', '.so-head', '.ed-tabs', '.ly-head', '.tp-top', ':scope > .page-head', '.page:not([hidden]) > .page-head']);
  if (!Number.isFinite(top)) top = 64;
  // the bottom bar: the mini player and the round search key (page or floating), whichever starts highest
  const tops = [];
  const bars = layer.kind === 'shell'
    ? [layer.root.querySelector('.minibar:not([hidden])'), layer.root.querySelector('.page:not([hidden]) .page-search')]
    : [doc.getElementById('searchKeyFloat')];
  for (const b of bars) if (shown(b)) { const r = b.getBoundingClientRect(); if (r.top > H * 0.5) tops.push(r.top); }
  const bottom = tops.length ? Math.min(...tops) : H - 12;
  return [{ edge: 'top', y: top + GAP }, { edge: 'bottom', y: bottom - GAP }];
}

function obstaclesFor(doc, layer) {
  const out = [];
  const scope = layer.kind === 'shell' ? [layer.root.querySelector('.page:not([hidden])'), layer.root.querySelector('.minibar:not([hidden])')] : [layer.root];
  for (const s of scope) {
    if (!s) continue;
    const list = s.querySelectorAll(INTERACTIVE);
    for (let i = 0; i < list.length && out.length < 500; i++) {
      const e = list[i];
      if (e.id === TOAST_ID || e.disabled) continue;
      const r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
  }
  return out;
}

function ensureEl(doc) {
  if (S.el && S.el.isConnected && S.doc === doc) return S.el;
  let el = doc.getElementById(TOAST_ID);
  if (!el) { el = doc.createElement('div'); el.id = TOAST_ID; doc.body.appendChild(el); }
  el.className = 'rt-toast';
  el.hidden = true;
  el.replaceChildren();
  const badge = doc.createElement('span'); badge.className = 'rt-toast-badge'; badge.setAttribute('aria-hidden', 'true');
  const msg = doc.createElement('span'); msg.className = 'rt-toast-msg';
  el.append(badge, msg);
  S.doc = doc; S.el = el; S.msgEl = msg; S.badgeEl = badge;
  return el;
}

function place(doc) {
  const el = S.el, win = doc.defaultView || globalThis;
  el.style.removeProperty('top'); el.style.removeProperty('bottom');
  el.style.visibility = 'hidden'; el.hidden = false;
  const r = el.getBoundingClientRect();
  const layer = activeLayer(doc);
  const z = pickZone(zonesFor(doc, layer), { width: r.width || 300, height: r.height || 44, centerX: (win.innerWidth || 400) / 2 }, obstaclesFor(doc, layer));
  const H = win.innerHeight || 800;
  if (z && z.edge === 'bottom') { el.style.setProperty('bottom', Math.max(0, H - z.y) + 'px', 'important'); el.style.setProperty('top', 'auto', 'important'); }
  else { el.style.setProperty('top', ((z && z.y) || 64) + 'px', 'important'); el.style.setProperty('bottom', 'auto', 'important'); }
  el.dataset.zone = z ? z.edge : 'top';
  el.style.visibility = '';
}

function showNext() {
  clearTimeout(S.timer); clearTimeout(S.waitT);
  const doc = S.doc;
  if (!doc || !S.queue.length) return;
  if (doc.querySelector('.rt-snack')) { S.waitT = setTimeout(showNext, 400); return; }   // an action bar (Undo) is up: one note at a time
  const n = S.queue.shift();
  const el = ensureEl(doc);
  S.current = n;
  el.dataset.tone = n.tone;
  el.setAttribute('role', n.assertive ? 'alert' : 'status');
  el.setAttribute('aria-live', n.assertive ? 'assertive' : 'polite');
  S.badgeEl.textContent = n.tone === 'info' ? '' : '!';
  S.msgEl.textContent = n.text;
  try { place(doc); } catch { el.hidden = false; }
  S.recent.set(n.text, Date.now());
  S.timer = setTimeout(endCurrent, n.ms);
}

function endCurrent() {
  clearTimeout(S.timer);
  if (S.current) S.recent.set(S.current.text, Date.now());
  S.current = null;
  if (S.el) { S.el.hidden = true; if (S.msgEl) S.msgEl.textContent = ''; }
  if (S.queue.length) S.waitT = setTimeout(showNext, 180);
}

/** Show a note. -> { dismiss() } */
export function toast(message, opts = {}) {
  const { tone: t = 'info', ms, assertive = false } = opts || {};
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const handle = { dismiss() {} };
  if (!doc || !doc.body) return handle;
  const tone = t === 'warn' || t === 'error' ? t : 'info';
  const text = clipText(message);
  S.doc = doc;
  const verdict = admit(text, tone, { current: S.current, queue: S.queue, recent: S.recent, now: Date.now() });
  if (verdict === 'skip') return handle;
  if (verdict === 'extend') { clearTimeout(S.timer); S.timer = setTimeout(endCurrent, noteMs(text, ms)); return { dismiss: () => { if (S.current && S.current.text === text) endCurrent(); } }; }
  const note = { text, tone, assertive: !!assertive, ms: noteMs(text, ms) };
  S.queue.push(note);
  if (!S.current) showNext();
  return { dismiss() { if (S.current === note) endCurrent(); else { const i = S.queue.indexOf(note); if (i >= 0) S.queue.splice(i, 1); } } };
}

/** The screen changed (another section, search closed): the note on screen has done its job and does not follow the user. */
export function toastScreenChanged() { if (S.current) endCurrent(); }

/** Tests only. */
export function _resetToast() { clearTimeout(S.timer); clearTimeout(S.waitT); Object.assign(S, { doc: null, el: null, msgEl: null, badgeEl: null, current: null, queue: [], recent: new Map(), timer: 0, waitT: 0 }); }
export const _toastState = () => S;
