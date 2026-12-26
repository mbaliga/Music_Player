// toast.js — the app's one pop-up note. Every screen that tells the user something in passing ("Found 36 songs", "Right now: Daytime",
// "Cannot play …") goes through here, so there is one look (Hyle tokens: raised field, hairline, ink), one queue and one place.
//
//   import { toast } from './ui/toast.js';
//   toast('Found 36 songs');                                  routine note: polite live region, about 4-9 s
//   toast('Cannot play "Song": the file is damaged', { tone: 'error' });
//   toast('Storage is full', { tone: 'warn', ms: 8000, assertive: true });
//   toast('Found 36 songs', { again: true })                the answer to something the person just asked for: shown even if seen moments ago
//   toastScreenChanged()                                      the shell calls this on every section change: the note on screen is done
//
// The rules (review R1-06):
//   * one note at a time: later notes queue behind the one showing (and behind an action snackbar, src/ui/snackbar.js).
//   * never over controls (wave 2 ruling): the note goes in a band clear of every control on screen, as near as it can to just under the
//     active screen's header or just above its bottom bar (mini player and search key). Where the screen has no such band at full width it
//     wraps narrower into a clear gap; where even that fails it takes the place of the header's non-interactive part (the page title),
//     and only as a last resort the zone covering the least. While it shows it is checked again a few times a second, so a screen that
//     changes under it (a sheet closes, a page slides in) moves it clear. It never takes touches (pointer-events: none).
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

/** Longest name a note writes whole (a tape's, an album's): with "Tape made: " it still wraps to two lines on a 360 px phone. */
export const NAME_MAX = 48;

/**
 * A name as a note writes it: whole when it is short enough; else the part before " / " (an album without its artist); else shortened
 * by whole words (no ellipsis, R8-18). Never cut inside a word: a single word longer than `max` is written whole (the note wraps it).
 * Every note and snackbar that names a tape, song or album goes through this, so none of them cuts a name.
 */
export function noteName(name, max = NAME_MAX) {
  const t = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const head = t.split(' / ')[0].trim();
  if (head && head.length <= max) return head;
  const words = head.split(' ');
  let out = words[0];
  for (const w of words.slice(1)) { if ((out + ' ' + w).length > max - 1) break; out += ' ' + w; }
  out = out.replace(/[\s,.;:·•\/|–—-]+$/, '');
  return out;   // shortened by whole words, with no ellipsis (R8-18: round 7's rule is whole words, never an ellipsis)
}

/**
 * Whether a note should be added. state = { current: {text}|null, queue: [{text}], recent: Map<text, shownAt>, now, again }.
 * `again`: the note answers something the person just did (a Rescan), so the repeat window does not hold it back.
 * -> 'show' | 'extend' (the same note is on screen: keep it up longer) | 'skip'
 */
export function admit(text, tone, state) {
  const { current, queue = [], recent = new Map(), now = Date.now(), again = false } = state || {};
  if (!text) return 'skip';
  if (current && current.text === text) return 'extend';
  if (queue.some((q) => q.text === text)) return 'skip';
  const at = recent.get(text);
  if (tone !== 'error' && !again && Number.isFinite(at) && now - at < REPEAT_MS) return 'skip';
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

/**
 * Where the note goes, clear of every control (wave 2). W, H: the viewport. sizes: [{ w, h }] the note at its natural width first, then
 * narrower (taller) wraps. obstacles: rects of the visible controls. top: the header's bottom edge; bottom: the top of the bottom bar.
 * -> { left, top, w, h, size, overlap: 0, where: 'body' | 'header' } of the best clear spot (near the header, then near the bottom bar, wide,
 * centred), or null when no spot is clear. A spot in the header band (over the page title) costs more than one in the body.
 */
export function findSpot({ W, H, sizes, obstacles = [], top = 64, bottom, pad = 8, gap = GAP, step = 4, margin = 3 }) {
  const bot = Number.isFinite(bottom) ? bottom : H - 12;
  const obs = obstacles.map((o) => ({ left: o.left - margin, right: o.right + margin, top: o.top - margin, bottom: o.bottom + margin }));
  let best = null;
  (sizes || []).forEach((s, si) => {
    const w = Math.min(s.w, W - 2 * pad), h = s.h;
    if (!(w > 0 && h > 0)) return;
    for (let y = pad; y + h <= H - pad; y += step) {
      const band = obs.filter((o) => o.bottom > y && o.top < y + h);
      const lefts = new Set([(W - w) / 2, pad, W - pad - w]);
      for (const o of band) { lefts.add(o.right + 1); lefts.add(o.left - 1 - w); }
      for (const x of lefts) {
        if (x < pad - 0.5 || x + w > W - pad + 0.5) continue;
        if (band.some((o) => o.right > x && o.left < x + w)) continue;
        const inHeader = y < top;
        const dv = Math.min(Math.abs(y - (top + gap)), Math.abs(y + h - (bot - gap)));
        const score = dv + (inHeader ? 160 : 0) + si * 40 + Math.abs(x + w / 2 - W / 2) * 0.5;
        if (!best || score < best.score) best = { left: x, top: y, w, h, size: si, overlap: 0, where: inHeader ? 'header' : 'body', score };
      }
    }
  });
  return best;
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const S = { doc: null, el: null, msgEl: null, badgeEl: null, current: null, queue: [], recent: new Map(), timer: 0, waitT: 0, watchT: 0, spot: null };

// every control a finger can hit (the CI tour's own list): a note may not sit on any of them
const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=slider], [role=spinbutton], [role=combobox], [role=searchbox], [tabindex]:not([tabindex="-1"])';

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

/** The header's bottom edge and the bottom bar's top edge on the active screen. */
function anchorsFor(doc, layer) {
  const win = doc.defaultView || globalThis;
  const H = win.innerHeight || 800;
  const firstBottom = (sels) => { for (const s of sels) { const e = layer.root.querySelector(s); if (shown(e)) return e.getBoundingClientRect().bottom; } return NaN; };
  let top = firstBottom(['.so-chips', '.so-head', '.ed-tabs', '.ly-head', '.tp-top', ':scope > .page-head', '.page:not([hidden]) > .page-head']);
  if (!Number.isFinite(top) || top > H * 0.5) top = 64;
  const tops = [];
  const bars = layer.kind === 'shell'
    ? [layer.root.querySelector('.minibar:not([hidden])'), layer.root.querySelector('.page:not([hidden]) .page-search')]
    : [doc.getElementById('searchKeyFloat')];
  for (const b of bars) if (shown(b)) { const r = b.getBoundingClientRect(); if (r.top > H * 0.5) tops.push(r.top); }
  return { top, bottom: tops.length ? Math.min(...tops) : H - 12 };
}

/** The part of el's box that can be seen: cut by the viewport and by every ancestor that clips (scrollers, overflow: hidden). */
function visibleRect(win, el, cs = (e) => win.getComputedStyle(e)) {
  const W = win.innerWidth || 400, H = win.innerHeight || 800;
  const r = el.getBoundingClientRect();
  let x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(W, r.right), y1 = Math.min(H, r.bottom);
  for (let p = el.parentElement; p && p.tagName !== 'BODY' && p.tagName !== 'HTML' && x1 > x0 && y1 > y0; p = p.parentElement) {
    const st = cs(p);
    if (st.overflowX !== 'visible' || st.overflowY !== 'visible') {
      const q = p.getBoundingClientRect();
      if (st.overflowX !== 'visible') { x0 = Math.max(x0, q.left); x1 = Math.min(x1, q.right); }
      if (st.overflowY !== 'visible') { y0 = Math.max(y0, q.top); y1 = Math.min(y1, q.bottom); }
    }
    if (st.position === 'fixed') break;
  }
  return x1 - x0 >= 2 && y1 - y0 >= 2 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
}

/** Something else is drawn over the control (an open sheet or overlay): a finger cannot reach it, so the note may cover it. */
function covered(doc, win, e, v, cs = (x) => win.getComputedStyle(x)) {
  if (typeof doc.elementsFromPoint !== 'function') return false;
  let A = e;
  while (A && A.parentElement && cs(A).pointerEvents === 'none') A = A.parentElement;
  const x = (v.left + v.right) / 2, y = (v.top + v.bottom) / 2;
  let hit = null;
  try { hit = doc.elementsFromPoint(x, y).find((s) => s !== S.el && !(S.el && S.el.contains(s)) && !(C.el && C.el.contains(s))); } catch { return false; }
  if (!hit || hit === A || A.contains(hit) || hit.contains(A)) return false;
  for (let p = hit; p && p.tagName !== 'BODY' && p.tagName !== 'HTML'; p = p.parentElement) {
    if (p.contains(A)) return false;
    if (cs(p).position === 'fixed') return true;   // a layer drawn over it that does not hold it
  }
  return false;
}

/** Rects of every control that can be seen and reached on screen now. */
function obstaclesFor(doc, raw = false) {
  const win = doc.defaultView || globalThis;
  const out = [];
  const W = win.innerWidth || 400, H = win.innerHeight || 800;
  const list = doc.querySelectorAll(INTERACTIVE);
  const styled = typeof win.getComputedStyle === 'function';
  const memo = new Map();   // one pass reads each ancestor's style once
  const cs = (e) => { let v = memo.get(e); if (!v) { v = win.getComputedStyle(e); memo.set(e, v); } return v; };
  for (let i = 0; i < list.length && out.length < 600; i++) {
    const e = list[i];
    if (e === S.el || (S.el && S.el.contains(e)) || (C.el && C.el.contains(e))) continue;
    if (e.closest && e.closest('[inert]')) continue;
    const r = e.getBoundingClientRect();
    if (!(r.width >= 2 && r.height >= 2) || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) continue;   // off screen: cheap out first
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const v = styled ? visibleRect(win, e, cs) : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    if (!v) continue;
    if (styled && covered(doc, win, e, v, cs)) continue;
    // raw: the control's whole box, also the part a scroller cuts off (a card must not reach under a half-shown list row either)
    out.push(raw ? { left: Math.max(0, r.left), top: Math.max(0, r.top), right: Math.min(W, r.right), bottom: Math.min(H, r.bottom) } : v);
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

const setStyle = (el, k, v) => el.style.setProperty(k, v, 'important');

/** The note at its natural width, then wrapped narrower: [{ w, h }]. */
function measureSizes(el, W) {
  setStyle(el, 'width', 'max-content'); setStyle(el, 'max-width', Math.min(420, W - 32) + 'px');
  const r0 = el.getBoundingClientRect();
  const sizes = [{ w: r0.width || 300, h: r0.height || 44 }];
  const min = Math.min(r0.width, 150);
  for (const f of [0.78, 0.6, 0.45]) {
    const w = Math.round(r0.width * f);
    if (w < min || w < 120) break;
    setStyle(el, 'width', w + 'px');
    const r = el.getBoundingClientRect();
    sizes.push({ w, h: r.height || sizes[0].h });
  }
  return sizes;
}

function place(doc) {
  const el = S.el, win = doc.defaultView || globalThis;
  const W = win.innerWidth || 400, H = win.innerHeight || 800;
  el.style.visibility = 'hidden'; el.hidden = false;
  setStyle(el, 'transform', 'none'); setStyle(el, 'bottom', 'auto');
  const layer = activeLayer(doc);
  const { top, bottom } = anchorsFor(doc, layer);
  const sizes = measureSizes(el, W);
  const obstacles = obstaclesFor(doc);
  let spot = findSpot({ W, H, sizes, obstacles, top, bottom });
  if (!spot) {   // no clear spot anywhere: the zone covering the least, at full width
    const s0 = sizes[0];
    const z = pickZone([{ edge: 'top', y: top + GAP }, { edge: 'bottom', y: bottom - GAP }], { width: s0.w, height: s0.h, centerX: W / 2 }, obstacles);
    const y = z && z.edge === 'bottom' ? z.y - s0.h : (z ? z.y : 64);
    spot = { left: (W - s0.w) / 2, top: y, w: s0.w, h: s0.h, size: 0, overlap: z ? z.overlap : 0, where: 'least' };
  }
  setStyle(el, 'width', spot.size ? spot.w + 'px' : 'max-content');
  setStyle(el, 'left', Math.round(spot.left) + 'px');
  setStyle(el, 'top', Math.round(spot.top) + 'px');
  el.dataset.zone = spot.where === 'header' ? 'header' : spot.top + spot.h / 2 < H / 2 ? 'top' : 'bottom';
  el.style.visibility = '';
  S.spot = spot;
}

/** While a note shows: if the screen moved under it (a sheet closed, a page slid in, a list scrolled), move it clear again. */
function watch(doc) {
  clearTimeout(S.watchT);
  S.watchT = setTimeout(() => {
    if (!S.current || !S.el || S.el.hidden) return;
    try {
      const r = S.el.getBoundingClientRect();
      const hit = obstaclesFor(doc, true).some((o) => Math.min(o.right, r.right) - Math.max(o.left, r.left) > 1 && Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top) > 1);
      if (hit) place(doc);
    } catch { /* placement is best effort */ }
    watch(doc);
  }, 300);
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
  try { place(doc); } catch { el.hidden = false; el.style.visibility = ''; }
  watch(doc);
  S.recent.set(n.text, Date.now());
  S.timer = setTimeout(endCurrent, n.ms);
}

function endCurrent() {
  clearTimeout(S.timer); clearTimeout(S.watchT);
  if (S.current) S.recent.set(S.current.text, Date.now());
  S.current = null;
  if (S.el) { S.el.hidden = true; if (S.msgEl) S.msgEl.textContent = ''; }
  if (S.queue.length) S.waitT = setTimeout(showNext, 180);
}

/** Show a note. -> { dismiss() } */
export function toast(message, opts = {}) {
  const { tone: t = 'info', ms, assertive = false, again = false } = opts || {};
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const handle = { dismiss() {} };
  if (!doc || !doc.body) return handle;
  const tone = t === 'warn' || t === 'error' ? t : 'info';
  const text = clipText(message);
  S.doc = doc;
  const verdict = admit(text, tone, { current: S.current, queue: S.queue, recent: S.recent, now: Date.now(), again: !!again });
  if (verdict === 'skip') return handle;
  if (verdict === 'extend') { clearTimeout(S.timer); S.timer = setTimeout(endCurrent, noteMs(text, ms)); return { dismiss: () => { if (S.current && S.current.text === text) endCurrent(); } }; }
  const note = { text, tone, assertive: !!assertive, ms: noteMs(text, ms) };
  S.queue.push(note);
  if (!S.current) showNext();
  return { dismiss() { if (S.current === note) endCurrent(); else { const i = S.queue.indexOf(note); if (i >= 0) S.queue.splice(i, 1); } } };
}

/** The screen changed (another section, search closed): the note on screen has done its job and does not follow the user. */
export function toastScreenChanged() { if (S.current) endCurrent(); if (C.el) endCard(); }

// ── a card that belongs to a screen (R5-05) ────────────────────────────────────────────────────────────────────────────────────────
// An action card ("Tape made: X"  Play  Edit  Undo, src/ui/snackbar.js) is about the screen that made it. pinCard(el, handle) keeps it
// there: it sits just above the bottom bar (mini player, search key), never over a control or the view switch, and it ends when the
// person leaves that screen (another section, search, a sheet that closes or opens, the records library folding back to the player).
//   const s = showSnackbar('Tape made: X.', { actions });  pinCard(lastSnack(document), s);
// Where no clear room is left above the bottom bar, the page itself makes room: its bottom padding grows by the card's height while the
// card shows, so the list ends above the card instead of running under it. Only as a last resort (a screen with no room anywhere) does it
// take the spot that covers least.
const C = { el: null, handle: null, sig: '', layer: null, lift: null, watchT: 0, doc: null, liftSteps: 0, noLift: false, full: null, short: '' };

/** Which screen the person is looking at, as a string that changes when they leave it. */
export function screenSig(doc) {
  const layer = activeLayer(doc);
  const parts = [layer.kind];
  if (layer.kind === 'shell') {
    const pg = layer.root.querySelector('.page:not([hidden])');
    if (pg) parts.push(pg.id || pg.dataset.section || '', pg.dataset.browse === '1' ? 'browse' : 'player');
  } else parts.push(layer.root.className || '');
  const modals = [...doc.querySelectorAll('[aria-modal="true"], dialog[open]')].filter((m) => shown(m) && !(C.el && C.el.contains(m)));
  for (const m of modals) parts.push('m:' + (m.id || m.className || m.tagName));
  return parts.join('|');
}

/** The card's spot: centred just above the bottom bar, `w` wide; and how much control area it covers there. -> { left, top, w, h, overlap } */
export function cardSpot({ W, bottom, w, h, obstacles = [], gap = GAP, margin = 3 }) {
  const left = Math.round((W - w) / 2), top = Math.round(bottom - gap - h);
  const r = { left, right: left + w, top, bottom: top + h };
  let overlap = 0;
  for (const o of obstacles) overlap += area(r, { left: o.left - margin, right: o.right + margin, top: o.top - margin, bottom: o.bottom + margin });
  return { left, top, w, h, overlap };
}

function cardWidth(W) { return Math.max(200, Math.min(460, W - 24)); }

/** The shell's pages make room for the card: the pages' frame (#shellPages) ends `need` px higher, so every page (a list, the records
 *  library, the Songs arc) lays itself out in the shorter frame, as it would on a shorter phone, and nothing runs under the card. */
function liftPage(doc, layer, need) {
  if (layer.kind !== 'shell') return null;
  const fr = doc.getElementById('shellPages');
  if (!fr) return null;
  const prev = fr.style.getPropertyValue('margin-bottom'), prevP = fr.style.getPropertyPriority('margin-bottom');
  const set = (px) => { fr.style.setProperty('margin-bottom', Math.max(0, Math.round(px)) + 'px', 'important'); fr.dataset.cardLift = String(Math.max(0, Math.round(px))); };
  set(need);
  return { el: fr, need, set, undo() { if (prev) fr.style.setProperty('margin-bottom', prev, prevP); else fr.style.removeProperty('margin-bottom'); delete fr.dataset.cardLift; } };
}

function dropLift() { if (C.lift) { try { C.lift.undo(); } catch { /* */ } C.lift = null; } }

/** The top of whatever sits at the bottom of the screen under the card's columns (the mini player, the search key), else the screen's
 *  bottom edge: the card sits right above it. In landscape the centred card clears the corner key and goes down to the edge. */
function cardFloor(doc, layer, left, right, H) {
  const bars = layer.kind === 'shell'
    ? [layer.root.querySelector('.minibar:not([hidden])'), layer.root.querySelector('.page:not([hidden]) .page-search')]
    : [doc.getElementById('searchKeyFloat')];
  let floor = H - 10;
  for (const b of bars) {
    if (!shown(b)) continue;
    const r = b.getBoundingClientRect();
    if (r.top > H * 0.5 && r.right > left - GAP && r.left < right + GAP) floor = Math.min(floor, r.top);
  }
  return floor;
}

/** One row (the words, then Play Edit Undo) where it fits in two lines of words; else the words above the keys. -> height */
function layoutCard(el) {
  const msg = el.querySelector('.rt-snack-msg'), keys = [...el.querySelectorAll('.rt-snack-btn')];
  if (!msg) return el.getBoundingClientRect().height;
  setStyle(el, 'flex-wrap', 'nowrap'); setStyle(msg, 'flex', '1 1 auto'); setStyle(msg, 'padding-bottom', '10px');
  for (const k of keys) setStyle(k, 'margin-left', '0');
  const lh = parseFloat((el.ownerDocument.defaultView || globalThis).getComputedStyle(msg).lineHeight) || 20;
  const one = msg.getBoundingClientRect().height <= 2 * lh + 22 && msg.scrollWidth <= msg.clientWidth + 1;
  if (!one) for (const [x, k] of [[el, 'flex-wrap'], [msg, 'flex'], [msg, 'padding-bottom'], ...keys.map((b) => [b, 'margin-left'])]) x.style.removeProperty(k);
  el.dataset.row = one ? 'one' : 'two';
  return el.getBoundingClientRect().height;
}

/** A spot in the lower half of a landscape screen where the card (full width, else narrower down to 300 px) covers no control. */
/** The boxes of the words on screen (each visible text node's lines), so a card kept low beside the keys never sits on a line of text,
 *  such as the records library's "36 songs" under the bin (R7-10). The card and the note themselves are skipped. */
function textObstacles(doc, W, H) {
  const win = doc.defaultView || globalThis, out = [];
  if (!doc.createTreeWalker || !doc.createRange) return out;
  const tw = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = tw.nextNode(); n && out.length < 400; n = tw.nextNode()) {
    if (!/\S/.test(n.data)) continue;
    const e = n.parentElement;
    if (!e || (C.el && C.el.contains(e)) || (S.el && S.el.contains(e)) || e.closest('[inert], [hidden], [aria-hidden="true"], script, style, template')) continue;
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const rg = doc.createRange(); rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) {
      if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) continue;
      if (typeof win.getComputedStyle === 'function' && +win.getComputedStyle(e).opacity < 0.05) break;
      out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
  }
  return out;
}

function lowClearSpot(doc, el, layer, W, H, w) {
  const obs = [...obstaclesFor(doc, true), ...textObstacles(doc, W, H)].map((o) => ({ left: o.left - 3, right: o.right + 3, top: o.top - 3, bottom: o.bottom + 3 }));
  const msg = el.querySelector('.rt-snack-msg'), keys = [...el.querySelectorAll('.rt-snack-btn')];
  const full = C.full != null ? C.full : (msg ? msg.textContent : '');
  // the full words at full width, then narrower; then, where only a narrow slot is free, the short words (C.short: "Tape made.") with
  // the keys a little tighter, so the card still fits beside the screen's keys instead of over them
  const tries = [...new Set([w, Math.max(300, Math.round(w * 0.8)), 300])].map((cw) => [cw, false]);
  if (C.short && msg) for (const cw of [300, 280, 260]) tries.push([cw, true]);
  for (const [cw, short] of tries) {
    if (cw > W - 16) continue;
    if (msg) msg.textContent = short ? C.short : full;
    for (const k of keys) { if (short) { setStyle(k, 'min-width', '52px'); setStyle(k, 'padding', '0 10px'); } else { k.style.removeProperty('min-width'); k.style.removeProperty('padding'); } }
    setStyle(el, 'width', cw + 'px');
    const ch = Math.ceil(layoutCard(el)) || 64;
    const xs = new Set([Math.round((W - cw) / 2), 8, W - 8 - cw]);
    for (const o of obs) { xs.add(Math.round(o.right + 1)); xs.add(Math.round(o.left - 1 - cw)); }
    const floorAt = (x) => cardFloor(doc, layer, x, x + cw, H);
    let best = null;
    for (const x of xs) {
      if (x < 8 || x + cw > W - 8) continue;
      // only right on the bottom edge (or on the bar under it): never up in the screen, over a title or a picture
      const y = Math.round(floorAt(x) - GAP - ch);
      const r = { left: x, right: x + cw, top: y, bottom: y + ch };
      if (y < H * 0.45 || obs.some((o) => o.right > r.left && o.left < r.right && o.bottom > r.top && o.top < r.bottom)) continue;
      const score = -y * 4 + Math.abs(x + cw / 2 - W / 2);   // lowest first, then nearest the middle
      if (!best || score < best.score) best = { left: x, top: y, w: cw, h: ch, score };
    }
    if (best) { setStyle(el, 'width', best.w + 'px'); layoutCard(el); return best; }
  }
  if (msg) msg.textContent = full;
  for (const k of keys) { k.style.removeProperty('min-width'); k.style.removeProperty('padding'); }
  return null;
}

const LIFT_STEPS = 6;
function placeCard(doc) {
  const el = C.el, win = doc.defaultView || globalThis;
  const W = win.innerWidth || 400, H = win.innerHeight || 800;
  const layer = activeLayer(doc);
  const w = cardWidth(W), left = Math.round((W - w) / 2);
  for (const [k, v] of [['position', 'fixed'], ['transform', 'none'], ['right', 'auto'], ['margin', '0'], ['width', w + 'px'], ['max-width', 'none'], ['bottom', 'auto']]) setStyle(el, k, v);
  const h = Math.ceil(layoutCard(el)) || 64;
  const put = (sp, where) => { setStyle(el, 'left', sp.left + 'px'); setStyle(el, 'top', sp.top + 'px'); el.dataset.zone = where; };
  const tryBottom = () => cardSpot({ W, bottom: cardFloor(doc, layer, left, left + w, H), w, h, obstacles: obstaclesFor(doc, true) });
  // how far the lowest control under the card reaches below its top edge
  const under = (sp) => Math.max(0, ...obstaclesFor(doc, true).filter((o) => o.bottom > sp.top - 3 && o.top < sp.top + h + 3 && o.right > sp.left - 3 && o.left < sp.left + w + 3).map((o) => o.bottom + 4 - sp.top));
  // 1. as the screen stands (with the room it already made, if any)
  let s = tryBottom();
  const cap = H - s.top + 6 * GAP;   // the page gives up at most what lies from the card's top down, and a list row
  if (!s.overlap) return put(s, C.lift ? 'lifted' : 'bottom');
  // 1b. landscape: a short screen gives up less by keeping its layout and taking a clear spot low down (beside the record bin's keys, under
  //     a column), the card narrower if that is what fits, than by shrinking every page's frame
  if (W > H && !C.lift) {
    const low = lowClearSpot(doc, el, layer, W, H, w);
    if (low) return put(low, 'low');
    setStyle(el, 'width', w + 'px'); layoutCard(el);
  }
  // 2. the page makes room above the bottom bar: by what the lowest control under the card needs. A page may lay itself out a frame
  //    later (a records library, the Songs arc), so it is checked again on the next frames and lifted further while that still helps.
  if (!C.noLift && layer.kind === 'shell') {
    for (let i = 0; i < 3 && C.liftSteps < LIFT_STEPS; i++) {
      const total = (C.lift ? C.lift.need : 0) + under(s);
      if (!(total > 0) || total > cap) break;
      if (!C.lift) C.lift = liftPage(doc, layer, total); else { C.lift.need = total; C.lift.set(total); }
      if (!C.lift) break;
      C.liftSteps++;
      s = tryBottom();
      if (!s.overlap) return put(s, 'lifted');
    }
    if (C.lift && C.liftSteps < LIFT_STEPS && under(s) + C.lift.need <= cap) {
      put(s, 'lifting');
      const raf = win.requestAnimationFrame ? (f) => win.requestAnimationFrame(() => win.requestAnimationFrame(f)) : (f) => setTimeout(f, 34);
      raf(() => { if (C.el === el) { try { placeCard(doc); } catch { /* */ } } });
      return;
    }
    dropLift(); C.noLift = true;
  }
  // 3. any clear room in the body (never the header: that holds the view switch and the page's keys)
  const { top, bottom } = anchorsFor(doc, layer);
  const f = findSpot({ W, H, sizes: [{ w, h }], obstacles: obstaclesFor(doc, true), top, bottom });
  if (f && f.where === 'body') return put({ left: Math.round(f.left), top: Math.round(f.top) }, 'body');
  // 4. last resort: the bottom spot
  put(tryBottom(), 'least');
}

function endCard() {
  clearTimeout(C.watchT);
  dropLift();
  const h = C.handle;
  C.el = null; C.handle = null; C.sig = ''; C.layer = null; C.full = null; C.short = '';
  if (h && typeof h.dismiss === 'function') { try { h.dismiss(); } catch { /* */ } }
}

function watchCard(doc) {
  clearTimeout(C.watchT);
  C.watchT = setTimeout(() => {
    if (!C.el) return;
    if (!C.el.isConnected) { endCard(); return; }        // it ended on its own (timed out, an action pressed)
    if (screenSig(doc) !== C.sig) { endCard(); return; }  // the person left the screen it belongs to
    try {
      const r = C.el.getBoundingClientRect();
      const hit = obstaclesFor(doc, true).some((o) => Math.min(o.right, r.right) - Math.max(o.left, r.left) > 1 && Math.min(o.bottom, r.bottom) - Math.max(o.top, r.top) > 1);
      if (hit) placeCard(doc);
    } catch { /* best effort */ }
    watchCard(doc);
  }, 250);
}

/** The newest action card on screen (the element src/ui/snackbar.js just added). */
export function lastCard(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return null;
  const all = doc.querySelectorAll('.rt-snack');
  return all.length ? all[all.length - 1] : null;
}

/** Keep an action card on the screen that made it (see above). handle: what showSnackbar returned ({ dismiss }). opts.short: shorter words
 *  ("Tape made.") for a landscape screen whose only free room is a narrow slot. -> handle */
export function pinCard(el, handle, opts = {}, doc = el && el.ownerDocument) {
  if (!el || !doc) return handle;
  if (C.el && C.el !== el) { clearTimeout(C.watchT); dropLift(); C.el = null; C.handle = null; }
  if (S.current) endCurrent();   // one note at a time: the card is the newer news (a queued note waits for it, see showNext)
  C.el = el; C.handle = handle || null; C.doc = doc; C.sig = screenSig(doc); C.liftSteps = 0; C.noLift = false;
  const m0 = el.querySelector('.rt-snack-msg');
  C.full = m0 ? m0.textContent : null; C.short = String((opts && opts.short) || '');
  el.dataset.pinned = '1';
  try { placeCard(doc); } catch { /* the stylesheet's place stands */ }
  watchCard(doc);
  return handle;
}

/** The person left the screen: the pinned card ends with it. (toastScreenChanged calls this too.) */
export function cardScreenChanged() { if (C.el) endCard(); }

/** Tests only. */
export function _resetToast() { clearTimeout(C.watchT); dropLift(); Object.assign(C, { el: null, handle: null, sig: '', layer: null, lift: null, watchT: 0, doc: null, liftSteps: 0, noLift: false, full: null, short: '' }); clearTimeout(S.timer); clearTimeout(S.waitT); clearTimeout(S.watchT); Object.assign(S, { doc: null, el: null, msgEl: null, badgeEl: null, current: null, queue: [], recent: new Map(), timer: 0, waitT: 0, watchT: 0, spot: null }); }
export const _toastState = () => S;
export const _obstaclesFor = (doc) => obstaclesFor(doc);   // tests and profiling
