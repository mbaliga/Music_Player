// nav.js — the navigation shell (DOM + gestures). The current section is a big rounded card that is pulled aside to the right
// from the left edge; the section menu sits revealed behind it. Pure parts: drawer.js (physics/decisions), arbitration.js,
// sections.js. This file only wires them to the DOM. Contract and tunables: docs/SHELL.md.
//
// Expected markup (index.html): #shell > #drawer (nav) > #drawerMenu, #card > #cardInner > #shellPages > section[data-section],
// .minibar, .card-handle, #cardCover, #edgeStrip, .shell-peek. Section headers (hamburger + title) are created here.
import {
  DRAWER, openOffset, progress, cardScale, rubberBand, velocityFromSamples, settleTarget, classifyMove, springStep, isSettled,
} from './drawer.js';
import { drawerMayStart } from './arbitration.js';
import { SECTIONS, HOME_SECTION, loadSection, saveSection, resolveSection, stepMenu, isBrowse, labelOf } from './sections.js';
import { toastScreenChanged } from '../ui/toast.js';
import { dismissConfirm } from '../ui/confirm.js';
import { logoSvg } from './logo.js';
import { pickNowPlaying, miniBarVisible } from './nowplaying.js';
import { allowsGesture } from '../devicemode/guard.js';

const PAGE_MS = 300;   // the new page's slide/fade-in; the card's spring runs alongside (≈ 250-320 ms end to end)
const OVERLAYS = '.wt-overlay:not(.hidden), .theme-overlay:not(.hidden), .tp:not(.hidden), .mt-dialog, .ed-ov, .bk-ov, .ed, .search-ov:not(.hidden), .rn-card:not([hidden])';
const GEAR = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M18.02 10.53 L20.69 10.63 L20.69 13.37 L18.02 13.47 L17.30 15.22 L19.11 17.18 L17.18 19.11 L15.22 17.30 L13.47 18.02 L13.37 20.69 L10.63 20.69 L10.53 18.02 L8.78 17.30 L6.82 19.11 L4.89 17.18 L6.70 15.22 L5.98 13.47 L3.31 13.37 L3.31 10.63 L5.98 10.53 L6.70 8.78 L4.89 6.82 L6.82 4.89 L8.78 6.70 L10.53 5.98 L10.63 3.31 L13.37 3.31 L13.47 5.98 L15.22 6.70 L17.18 4.89 L19.11 6.82 L17.30 8.78Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M15 15l5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const HAMBURGER = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const storage = () => { try { return window.localStorage; } catch { return null; } };

/**
 * opts = {
 *   hooks: { [sectionId]: { mount?(host) -> controller|Promise, onShow?(), onHide? () } }   controller may also return {onShow,onHide,unmount}
 *   isPageGestureLive?: () => boolean     platter scrub / tonearm seek / pinch in progress (blocks the drawer)
 *   onSection?: (id) => void
 *   onSearch?: (where) => void            the round search key, bottom-right on every page (where = section id) and over the cassette deck
 *                                         and the lyrics sheet (where = 'tape' | 'lyrics'): one key, one place (src/search/)
 * }
 * Every page header: [menu | Back] title … actions. On a browse screen (sections.js `browse`, or setBrowsing(id, true)) the top-left key
 * is Back, which always returns to the stacks (HOME_SECTION).
 */
export function createShell(opts = {}) {
  const $ = (id) => document.getElementById(id);
  const shell = $('shell'), drawer = $('drawer'), card = $('card'), inner = $('cardInner'), cover = $('cardCover');
  const strip = $('edgeStrip'), menu = $('drawerMenu'), peek = shell.querySelector('.shell-peek');
  const handle = card.querySelector('.card-handle'), mini = shell.querySelector('.minibar');
  const hooks = opts.hooks || {};

  // ── sections / pages ────────────────────────────────────────────────────────────────────────────────────────────────
  const pages = {}, mounted = {}, ctrls = {};
  const hamburgers = [];
  for (const s of SECTIONS) {
    const page = shell.querySelector(`section[data-section="${s.id}"]`);
    if (!page) continue;
    page.classList.add('page'); page.id = page.id || `page-${s.id}`; page.setAttribute('aria-label', s.label); page.hidden = true;
    const head = document.createElement('header');
    head.className = 'page-head';
    head.innerHTML = `<button class="hamburger" type="button" aria-label="Menu" aria-expanded="false" aria-controls="drawer">${HAMBURGER}</button><button class="page-back" type="button" aria-label="Back to Library" title="Back to Library">${BACK}</button><h1 class="page-title"></h1><div class="page-actions"></div>`;
    head.querySelector('.page-title').textContent = s.label;
    head.querySelector('.page-back').addEventListener('click', () => go(HOME_SECTION));
    if (isBrowse(s.id)) page.dataset.browse = '1';
    if (opts.onSearch) {
      // the round search key: last in the page (so it is tabbed after the page's own controls), drawn fixed in the bottom-right corner
      const sb = document.createElement('button');
      sb.type = 'button'; sb.className = 'page-search rt-search-key'; sb.setAttribute('aria-label', s.id === 'radio' ? 'Search stations and music' : 'Search'); sb.title = 'Search'; sb.innerHTML = SEARCH;
      sb.addEventListener('click', () => opts.onSearch(s.id));
      page.append(sb);
    }
    page.prepend(head);
    hamburgers.push(head.querySelector('.hamburger'));
    pages[s.id] = page;
  }
  const list = SECTIONS.filter((s) => pages[s.id]);

  // ── menu ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const items = list.map((s) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'drawer-item'; b.dataset.section = s.id; b.textContent = s.label;
    if (s.icon === 'gear') { const g = document.createElement('span'); g.className = 'drawer-glyph'; g.setAttribute('aria-hidden', 'true'); g.innerHTML = GEAR; b.append(g); }   // beside the name, the line under it
    if (s.sub) { const t = document.createElement('span'); t.className = 'drawer-sub'; t.textContent = s.sub; b.append(' ', t); }
    b.addEventListener('click', () => go(s.id));
    li.append(b); menu.append(li);
    return b;
  });

  let cur = loadSection(storage(), list);
  // The edge tab (a drawn grab handle) duplicated the menu key and sat over the record, lists and cards at mid-height. It shows only while a
  // finger is on the edge strip, and as a short hint on the first few launches.
  let edgeHint = false;
  const handleShown = () => edgeHint || !!drag;
  let shellH = 0, isOpen = false, x = 0, v = 0, target = 0, raf = 0, lastT = 0, off = 0, lastFocus = null;

  // ── rendering: transforms (and the cheap opacities) only ───────────────────────────────────────────────────────────
  function render() {
    const p = progress(x, off);
    card.style.transform = `translate3d(${x.toFixed(2)}px,0,0) scale(${cardScale(x, off).toFixed(4)})`;
    cover.style.opacity = String(Math.min(1, p * 1.2));
    handle.style.opacity = String(handleShown() ? 1 - Math.min(1, p * 3) : 0);   // the edge tab shows only while the edge is in use or hinted (R1-30): never over content
    drawer.style.opacity = String(0.35 + 0.65 * p);
    drawer.style.transform = `translate3d(${((p - 1) * 28).toFixed(2)}px,0,0)`;
    peek.style.transform = `translate3d(${x.toFixed(2)}px,0,0) scale(${cardScale(x, off).toFixed(4)}) translateY(${(p * (shellH + 14)).toFixed(1)}px)`;
    peek.style.opacity = String(Math.min(1, p * 2));
  }
  function measure() {
    off = openOffset(shell.clientWidth);
    shellH = shell.clientHeight;
    shell.style.setProperty('--shell-h', shellH + 'px');
    shell.style.setProperty('--open-w', off + 'px');
    if (isOpen && !raf && !drag) { x = off; target = off; }
    render();
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016);
    lastT = now;
    const s = springStep({ x, v }, target, dt);
    x = s.x; v = s.v;
    if (isSettled(s, target)) { x = target; v = 0; raf = 0; render(); settled(); return; }
    render();
    raf = requestAnimationFrame(frame);
  }
  function animateTo(t, v0 = 0) {
    target = t; v = v0;
    if (reduced()) { cancelAnimationFrame(raf); raf = 0; x = t; v = 0; render(); settled(); return; }
    if (!raf) { lastT = performance.now(); raf = requestAnimationFrame(frame); }
  }
  function settled() {
    if (!isOpen) { drawer.style.visibility = 'hidden'; drawer.inert = true; }   // closed: not painted, not tabbable, not read out
    if (isOpen) { const a = menu.querySelector('.active') || items[0]; if (a && !drag) a.focus({ preventScroll: true }); }
  }

  // ── open / close ────────────────────────────────────────────────────────────────────────────────────────────────────
  function setOpenState(b) {
    if (b === isOpen) return;
    isOpen = b;
    if (b) { drawer.style.visibility = ''; drawer.inert = false; }
    shell.dataset.open = String(b);
    inner.inert = b;
    for (const mb of card.querySelectorAll('.minibar')) mb.inert = b;   // the rest of the page behind the drawer (the mini bar sits outside the inner box; the cover must stay tappable, so #card itself cannot be inert)
    cover.setAttribute('aria-hidden', String(!b));
    for (const h of hamburgers) { h.setAttribute('aria-expanded', String(b)); }
    if (b) { lastFocus = document.activeElement; }
    else if (lastFocus && (drawer.contains(document.activeElement) || document.activeElement === document.body)) {
      const hb = pages[cur] && [...pages[cur].querySelectorAll('.page-head > .hamburger, .page-head > .page-back')].find((b) => b.offsetParent !== null);   // the visible one: a browse screen shows Back there
      (hb || lastFocus).focus?.({ preventScroll: true }); lastFocus = null;
    }
  }
  function open(v0 = 0) { setOpenState(true); animateTo(off, v0); }
  function close(v0 = 0) { setOpenState(false); animateTo(0, v0); }
  function toggle() { isOpen ? close() : open(); }

  // ── gestures ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const live = new Set();
  window.addEventListener('pointerdown', (e) => live.add(e.pointerId), true);
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, (e) => live.delete(e.pointerId), true);
  const overlayOpen = () => !!document.querySelector(OVERLAYS);
  let drag = null;

  function attach(el, where) {
    el.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (!allowsGesture('drawer-drag')) return;   // Device mode: a locked device has a fixed face
      const others = [...live].filter((id) => id !== e.pointerId).length;
      const ok = drawerMayStart({ open: isOpen, where, pageGestureLive: !!(opts.isPageGestureLive && opts.isPageGestureLive()), otherPointers: others, overlayOpen: overlayOpen() });
      if (!ok) return;
      cancelAnimationFrame(raf); raf = 0;
      drag = { id: e.pointerId, el, where, x0: e.clientX, y0: e.clientY, pos0: x, go: false, samples: [{ x, t: e.timeStamp }], t0: e.timeStamp };
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      render();
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.go) {
        const c = classifyMove(dx, dy);
        if (c === 'wait') return;
        if (c === 'reject') { release(e, false); animateTo(isOpen ? off : 0); return; }
        drag.go = true; shell.classList.add('dragging');
      }
      x = rubberBand(drag.pos0 + dx, off);
      drag.samples.push({ x, t: e.timeStamp }); if (drag.samples.length > 12) drag.samples.shift();
      render();
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag, cancelled = e.type === 'pointercancel';
      release(e, true);
      if (d.go) {
        const vel = velocityFromSamples(d.samples);
        const t = settleTarget(x, cancelled ? 0 : vel, off);
        t === off ? open(vel) : close(vel);
      } else if (!cancelled) {
        isOpen ? close() : open();     // a tap: on the strip/handle opens, on the covered card closes
      } else animateTo(isOpen ? off : 0);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  function release(e, _final) {
    try { drag.el.releasePointerCapture(drag.id); } catch { /* already released */ }
    shell.classList.remove('dragging'); drag = null;
    render();
  }
  attach(strip, 'strip');
  attach(cover, 'cover');

  // ── keyboard: Esc closes, arrows + Enter in the menu, Tab trapped in the drawer while open ────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') { if (overlayOpen()) return; e.preventDefault(); close(); return; }
    const fs = [...drawer.querySelectorAll('button:not([disabled])')];
    if (e.key === 'Tab' && fs.length) {
      const i = fs.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); fs[fs.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === fs.length - 1)) { e.preventDefault(); fs[0].focus(); }
      return;
    }
    const mi = items.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const n = stepMenu(mi < 0 ? items.findIndex((b) => b.classList.contains('active')) : mi, e.key, items.length);
      items[n].focus();
    }
  });
  document.addEventListener('focusin', (e) => {
    if (isOpen && !drawer.contains(e.target) && !overlayOpen()) { (menu.querySelector('.active') || items[0]).focus({ preventScroll: true }); }
  });
  for (const h of hamburgers) h.addEventListener('click', toggle);

  // ── section switching ───────────────────────────────────────────────────────────────────────────────────────────────
  function paintMenu() {
    for (const b of items) {
      const on = b.dataset.section === cur;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  }
  async function ensureMounted(id) {
    if (mounted[id]) return mounted[id];
    const host = pages[id];
    const h = hooks[id] || {};
    mounted[id] = (async () => {
      let note = null;
      if (h.mount) {
        host.classList.add('loading');
        try { ctrls[id] = (await h.mount(host)) || {}; }
        catch (err) {
          console.error('section mount failed', id, err);
          note = document.createElement('p'); note.className = 'page-error';
          note.textContent = 'This section could not load. '; const r = document.createElement('button');
          r.type = 'button'; r.className = 'sort-chip'; r.textContent = 'Retry';
          r.addEventListener('click', () => { note.remove(); mounted[id] = null; if (cur === id) show(id); });
          note.append(r); host.append(note); ctrls[id] = {}; mounted[id] = null;
        }
        host.classList.remove('loading');
      } else ctrls[id] = {};
    })();
    return mounted[id];
  }
  async function show(id) {
    await ensureMounted(id);
    if (cur !== id) return;
    (ctrls[id].onShow || hooks[id]?.onShow)?.call(ctrls[id]);
  }
  function go(id, o = {}) {
    id = resolveSection(id, list);
    if (id !== cur) {
      const prev = cur; cur = id;
      saveSection(storage(), cur);
      pages[prev].hidden = true; (ctrls[prev]?.onHide || hooks[prev]?.onHide)?.call(ctrls[prev]);
      const pg = pages[cur]; pg.hidden = false;
      if (!reduced()) { pg.classList.remove('enter'); void pg.offsetWidth; pg.classList.add('enter'); setTimeout(() => pg.classList.remove('enter'), PAGE_MS + 40); }
      paintMenu(); show(cur);
      toastScreenChanged();   // a note belongs to the screen it was shown on
      dismissConfirm();       // so does a question: leaving the screen answers it "Take me back"
      opts.onSection && opts.onSection(cur);
      updateMini();
    }
    if (o.close !== false && isOpen) close();
  }

  // ── now-playing mini bar (every section but the source's own) ──────────────────────────────────────────────────────
  let np = null, npActions = {};
  const miniMain = mini.querySelector('.minibar-main'), miniTitle = mini.querySelector('.minibar-title'), miniSub = mini.querySelector('.minibar-sub'), miniStop = mini.querySelector('.minibar-stop');
  const miniToggle = mini.querySelector('.minibar-toggle'), miniNext = mini.querySelector('.minibar-next'), miniPrev = mini.querySelector('.minibar-prev');
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M8 6v12M16 6v12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
  const ICON_PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
  // a tap names the place the music comes from: its section, or, when that section is showing a browse view over its player (the records
  // carousel over the turntable), back to the player itself (R2-04)
  miniMain.addEventListener('click', () => { if (!np) return; if (np.home === cur && browsingOver.has(cur)) { npActions.show && npActions.show(np.source); return; } go(np.home); });
  miniStop.addEventListener('click', () => npActions.stop && npActions.stop());
  miniToggle.addEventListener('click', () => { if (np && npActions.toggle) npActions.toggle(np.source); });
  miniPrev.addEventListener('click', () => { if (np && npActions.prev) npActions.prev(np.source); });
  miniNext.addEventListener('click', () => { if (np && npActions.next) npActions.next(np.source); });
  // R5-04: Up next, from the bar: what the record player plays after this song (an album, a CD, Songs, Right now, a search pick)
  const miniQueue = document.createElement('button');
  miniQueue.type = 'button'; miniQueue.className = 'minibar-btn minibar-queue'; miniQueue.hidden = true; miniQueue.setAttribute('aria-label', 'Up next'); miniQueue.title = 'Up next';
  miniQueue.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M4 7h10M4 12h10M4 17h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15.5 14v6.5l5.5-3.25z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  (miniStop.parentNode || mini).insertBefore(miniQueue, miniStop);
  miniQueue.addEventListener('click', () => { if (np && npActions.queue) npActions.queue(np.source); });
  /** sources = { radio, mixtape, album } each null | {title, sub, playing?, canNext?, canPrev?}; actions = { stop?(), toggle?(source), prev?(source), next?(source), queue?(source) }. */
  function setNowPlaying(sources, actions = {}) {
    np = pickNowPlaying(sources); npActions = actions; updateMini();
    // what plays, on the shell itself (data-now-playing="album|mixtape|radio", empty when nothing plays): the Library home's Songs stack
    // says "Playing" from it whatever the player (vinyl, CD, tape, Right now; R4-15). A change is announced once, as rt-nowplaying.
    const now = np && np.playing ? np.source : '';
    if ((shell.dataset.nowPlaying || '') !== now) {
      shell.dataset.nowPlaying = now;
      try { shell.dispatchEvent(new CustomEvent('rt-nowplaying', { detail: { source: now } })); } catch { /* no CustomEvent */ }
    }
  }
  // The sub line ("Right now · paused · 3 of 10 · shuffle") is never cut: where the bar is short of room (a 360 px phone with the Up next
  // key) its parts step aside, the play mode first, then the source, then "paused" (the key and the grey dot say it too); the position stays.
  const DROP = (seg, i, n) => (/^\d+ of \d+$/.test(seg) ? 0 : /^(shuffle|repeat (all|one))$/.test(seg) ? 1 : i === 0 && n > 1 ? 2 : /^paused$/.test(seg) ? 3 : 1);
  function setSub(text) {
    const segs = String(text || '').split(' · ').filter(Boolean);
    miniSub.replaceChildren(...segs.map((seg, i) => {
      const sp = document.createElement('span');
      if (i) { const sep = document.createElement('span'); sep.className = 'mb-sep'; sep.textContent = ' · '; sp.append(sep); }
      sp.append(document.createTextNode(seg));
      const d = DROP(seg, i, segs.length); if (d) sp.dataset.drop = String(d);
      return sp;
    }));
  }
  function fitSub() {
    const parts = [...miniSub.querySelectorAll('[data-drop]')].sort((a, b) => a.dataset.drop - b.dataset.drop);
    for (const p of parts) p.hidden = false;
    const over = () => miniSub.scrollHeight > miniSub.clientHeight + 1 || miniSub.scrollWidth > miniSub.clientWidth + 1;
    for (const p of parts) { if (!over()) break; p.hidden = true; }
    // the first part shown never starts with the separator
    let first = true;
    for (const sp of miniSub.children) { sp.classList.toggle('mb-first', first && !sp.hidden); if (!sp.hidden) first = false; }
  }
  // R8-14: the title on one line, never cut mid-word nor with an ellipsis: a step or two smaller first (to 12 px), then whole words off its end
  // (at least the first word stays). The whole title stays in the bar's accessible name.
  let fullTitle = '';
  function fitTitle() {
    const words = fullTitle.split(/\s+/).filter(Boolean);
    miniTitle.style.removeProperty('--mb-title-size'); miniTitle.textContent = fullTitle;
    const over = () => miniTitle.scrollWidth > miniTitle.clientWidth + 0.5;
    if (!miniTitle.clientWidth || !over()) return;
    for (const px of [13, 12]) { miniTitle.style.setProperty('--mb-title-size', px + 'px'); if (!over()) return; }
    for (let n = words.length - 1; n >= 1; n--) { miniTitle.textContent = words.slice(0, n).join(' '); if (!over()) return; }
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (!mini.hidden) { fitTitle(); fitSub(); } }).observe(mini);
  function updateMini() {
    const vis = miniBarVisible(np, cur, browsingOver.has(cur));
    mini.hidden = !vis;
    card.dataset.mini = String(vis);
    if (vis) {
      fullTitle = np.title; miniTitle.textContent = np.title; setSub(np.sub);
      mini.dataset.source = np.source; mini.dataset.playing = String(np.playing); mini.dataset.provenance = np.provenance || 'native';   // Hyle's mark: radium (on the phone) or alien (off it)
      miniMain.setAttribute('aria-label', `Now playing ${np.title}. Open ${np.home === cur && browsingOver.has(cur) ? 'the player' : labelOf(np.home)}`);
      miniStop.hidden = !(np.source === 'radio' && npActions.stop);
      const canToggle = np.source !== 'radio' && !!npActions.toggle;
      miniToggle.hidden = !canToggle;
      if (canToggle) { miniToggle.innerHTML = np.playing ? ICON_PAUSE : ICON_PLAY; miniToggle.setAttribute('aria-label', np.playing ? 'Pause' : 'Play'); }
      miniNext.hidden = !(np.canNext && npActions.next);
      miniPrev.hidden = !(np.canPrev && npActions.prev);
      miniQueue.hidden = !(np.source === 'album' && npActions.queue);
      fitTitle(); fitSub();
    }
  }

  // ── browse screens: Back to the stacks in the top-left spot ─────────────────────────────────────────────────────────────
  // A section that is not a browse screen by default (Albums: the player) becomes one while its library is up over the player: the mini bar
  // then shows there too, since the player that says what plays is covered (R2-04).
  const browsingOver = new Set();
  function setBrowsing(id, on) {
    const pg = pages[id]; if (!pg) return;
    if (on) pg.dataset.browse = '1'; else delete pg.dataset.browse;
    if (!isBrowse(id)) { if (on) browsingOver.add(id); else browsingOver.delete(id); }
    updateMini();
  }

  // ── the search key over the body-level players (cassette deck, lyrics sheet): the same key in the same corner ────────────
  if (opts.onSearch && !document.getElementById('searchKeyFloat')) {
    const fk = document.createElement('button');
    fk.type = 'button'; fk.id = 'searchKeyFloat'; fk.className = 'rt-search-key rt-search-float'; fk.setAttribute('aria-label', 'Search'); fk.title = 'Search'; fk.innerHTML = SEARCH;
    const where = () => (document.querySelector('.ly-ov:not([hidden])') ? 'lyrics' : 'tape');
    fk.addEventListener('click', () => opts.onSearch(where()));
    document.body.append(fk);
    const sync = () => { document.body.dataset.searchFloat = document.querySelector('.tp:not(.hidden):not([hidden]), .ly-ov:not([hidden]):not(.hidden)') ? '1' : '0'; };
    if (typeof MutationObserver === 'function') {
      let q = false;
      new MutationObserver(() => { if (q) return; q = true; Promise.resolve().then(() => { q = false; sync(); }); })
        .observe(document.body, { attributes: true, attributeFilter: ['class', 'hidden'], subtree: true, childList: true });
    }
    sync();
  }

  // ── the brand mark in the drawer (Hyle palette) ─────────────────────────────────────────────────────────────────────────
  { const m = drawer.querySelector('.drawer-mark'); if (m && !m.firstChild) m.innerHTML = logoSvg(44); }

  // ── the edge hint: the first three launches show the tab for a moment, so the edge-drag is discoverable ─────────────────
  try {
    const st = storage(), n = Number(st && st.getItem('runout.edgeHint')) || 0;
    if (n < 3 && !reduced()) {
      st && st.setItem('runout.edgeHint', String(n + 1));
      setTimeout(() => { edgeHint = true; render(); setTimeout(() => { edgeHint = false; render(); }, 2200); }, 1400);
    }
  } catch { /* storage blocked: no hint */ }

  // ── start ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  pages[cur].hidden = false;
  paintMenu();
  cover.setAttribute('aria-hidden', 'true');
  drawer.style.visibility = 'hidden'; drawer.inert = true;
  window.addEventListener('resize', measure);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(shell);
  measure();
  show(cur);

  return {
    go, open, close, toggle, setNowPlaying, setBrowsing,
    /** Resolves when the section's page is mounted (lazy sections: Radio, Booth). Used by search to start a station. */
    ensure: (id) => ensureMounted(resolveSection(id, list)).then(() => ctrls[id] || {}),
    get current() { return cur; }, get isOpen() { return isOpen; },
    page: (id) => pages[id], el: shell,
  };
}
