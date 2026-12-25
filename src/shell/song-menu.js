// song-menu.js — one menu for any song (R5-04): Play next, Add to queue, Add to tape. The same sheet opens from the Songs list's
// "More" key, a search result's "More" key, and a long press (or right click, or the keyboard's menu key) on a track of a sleeve's back
// or under the records carousel. It is a Hyle sheet (src/shell/last.css .sm-sheet) in the top layer: the song first, then its actions,
// then Close.
//
//   openSongMenu({ title, sub, actions: [{ id, label, run }], doc }) -> { close() }      one at a time; a second one replaces the first
//   attachLongPress(el, fn, { ms = 480, match })                       -> off()          fn(target, event) after a still press of `ms`;
//                                                                                        the click that ends that press is swallowed
// Every text goes in through textContent.

let current = null;

const ICONS = {
  next: '<path d="M4 7h10M4 12h10M4 17h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15.5 14.5v6l5-3z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  queue: '<path d="M4 7h16M4 12h16M4 17h9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M18 14v6M15 17h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  tape: '<rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="8.5" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="15.5" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.7"/>',
};
export const songMenuIcon = (id) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">${ICONS[id] || ''}</svg>`;

export function openSongMenu({ title = '', sub = '', actions = [], doc = (typeof document !== 'undefined' ? document : null) } = {}) {
  const handle = { close() {} };
  if (!doc || !doc.body) return handle;
  if (current) current();
  const was = doc.activeElement || null;
  const d = doc.createElement('dialog');
  d.className = 'sm-sheet'; d.dataset.part = 'song-menu';
  const head = doc.createElement('div'); head.className = 'sm-head';
  const t = doc.createElement('p'); t.className = 'sm-title'; t.id = 'sm-t-' + Math.random().toString(36).slice(2, 8); t.textContent = String(title || 'Untitled');
  const s = doc.createElement('p'); s.className = 'sm-sub'; s.textContent = String(sub || '');
  head.append(t); if (sub) head.append(s);
  d.setAttribute('aria-labelledby', t.id);
  let downOn = null;
  const ours = (e) => !e || e.detail === 0 || (downOn != null && d.contains(downOn));
  const list = doc.createElement('div'); list.className = 'sm-acts'; list.setAttribute('role', 'group'); list.setAttribute('aria-label', 'Song actions');
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    if (current === close) current = null;
    try { if (typeof d.close === 'function' && d.open) d.close(); } catch { /* closed */ }
    d.remove();
    try { if (was && was.isConnected && typeof was.focus === 'function') was.focus({ preventScroll: true }); } catch { /* gone */ }
  };
  for (const a of actions) {
    const b = doc.createElement('button'); b.type = 'button'; b.className = 'sm-act'; b.dataset.act = a.id;
    b.innerHTML = songMenuIcon(a.id);
    const l = doc.createElement('span'); l.className = 'sm-act-l'; l.textContent = a.label; b.append(l);
    // the action runs once the sheet has left the screen, so the note it shows is placed against the page, not against the sheet
    b.addEventListener('click', (e) => { if (!ours(e)) return; close(); setTimeout(() => { try { Promise.resolve(a.run && a.run()).catch(() => {}); } catch { /* the action reports its own failure */ } }, 0); });
    list.append(b);
  }
  const back = doc.createElement('button'); back.type = 'button'; back.className = 'sm-close'; back.textContent = 'Close'; back.dataset.part = 'song-menu-close';
  back.addEventListener('click', (e) => { if (ours(e)) close(); });
  d.append(head, list, back);
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
  // a tap on the dimmed backdrop closes it. The finger that held a song to open this sheet is still down when it rises under that finger: its
  // release is not a press on whatever key is there now, so a click counts only when its press began on the sheet (or came from the keyboard)
  d.addEventListener('pointerdown', (e) => { downOn = e.target; });
  d.addEventListener('click', (e) => { if (e.target === d && downOn === d) close(); setTimeout(() => { downOn = null; }, 0); });
  doc.body.append(d);
  try { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); } catch { d.setAttribute('open', ''); }
  try { const first = list.querySelector('button'); (first || back).focus({ preventScroll: true }); } catch { /* */ }
  current = close;
  handle.close = close;
  return handle;
}
export const songMenuOpen = () => !!current;
export const closeSongMenu = () => { if (current) current(); };

/** A still press of `ms` on `el` (or on a descendant `match` accepts) calls fn(target, e); the click that ends it does nothing else. Right click
 *  and the keyboard's menu key (Shift+F10, ContextMenu) call it at once. */
export function attachLongPress(el, fn, { ms = 480, match = null } = {}) {
  let timer = 0, sx = 0, sy = 0, fired = false, tgt = null, pid = null;
  const view = (el.ownerDocument && el.ownerDocument.defaultView) || globalThis;
  const pick = (e) => (match ? (e.target && e.target.closest ? e.target.closest(match) : null) : el);
  const unwatch = () => { view.removeEventListener('pointermove', move, true); view.removeEventListener('pointerup', clear, true); view.removeEventListener('pointercancel', clear, true); };
  function clear() { clearTimeout(timer); timer = 0; pid = null; unwatch(); }
  // the press is followed on the window: a scroller or a drag may capture the pointer, and its moves then never reach `el`
  function move(e) { if (timer && e.pointerId === pid && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) clear(); }
  const down = (e) => {
    fired = false; clear();
    if (e.pointerType === 'mouse') return;
    tgt = pick(e); if (!tgt || !el.contains(tgt)) return;
    sx = e.clientX; sy = e.clientY; pid = e.pointerId;
    view.addEventListener('pointermove', move, true); view.addEventListener('pointerup', clear, true); view.addEventListener('pointercancel', clear, true);
    timer = setTimeout(() => { timer = 0; unwatch(); fired = true; try { navigator.vibrate && navigator.vibrate(12); } catch { /* */ } fn(tgt, e); }, ms);
  };
  const click = (e) => { if (fired) { fired = false; e.stopImmediatePropagation(); e.preventDefault(); } };
  const ctx = (e) => { const t = pick(e); if (!t || !el.contains(t)) return; e.preventDefault(); if (fired) return; clear(); fired = true; fn(t, e); };   // fired: the click a touch may still send is swallowed (the next press resets it)
  const key = (e) => { if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return; const t = pick(e); if (!t || !el.contains(t)) return; e.preventDefault(); fn(t, e); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('click', click, true);
  el.addEventListener('contextmenu', ctx);
  el.addEventListener('keydown', key);
  return () => {
    clear();
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('click', click, true); el.removeEventListener('contextmenu', ctx); el.removeEventListener('keydown', key);
  };
}
