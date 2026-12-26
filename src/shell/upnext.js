// upnext.js — the Up next sheet (R5-04): the song that plays, then what comes after it in the order it will play, for every queue the
// record player holds (an album, a CD, Songs, Right now, a search pick). A song can be taken out (the round x key), dragged by its grip
// to another place (or moved with the arrow keys on the grip), or tapped to play it now. Opened from the player's header key and from the
// mini bar's Up next key; one sheet for both. A Hyle sheet in the top layer (src/shell/last.css .un-sheet).
//
//   const un = mountUpNext({ getQueue, describe, onRemove, onMove, onPlay, shuffled?, doc? })
//     getQueue()            -> the player's queue ({ items, index, order }) or null
//     describe(item)        -> { title, sub }                    the row's two lines
//     onRemove(pos)         the song at position pos of Up next leaves the queue (main.js edits the queue, then calls un.refresh())
//     onMove(from, to)      it moves                              onPlay(pos)  it plays now
//     shuffled()            -> bool: shuffle is on (the list says the order is the shuffle's)
//     onSearch()            optional: the round search key at the sheet's bottom right (R9-16) closes the sheet and opens search
//     then()                -> { label, items } | null: what plays after this queue runs out (the next disc of a CD set, R9-05); listed
//                              under its label as plain rows (not editable: it is not in the queue until its disc goes in)
//   un.open() · un.close() · un.refresh() · un.isOpen
import { upcoming, upNextSummary } from './upnext-model.js';

const GRIP = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M5 8h14M5 12h14M5 16h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const SEARCH = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M15 15l5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';
const CROSS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

export function mountUpNext(deps) {
  const doc = deps.doc || document;
  let d = null, list = null, sum = null, nowT = null, nowS = null, empty = null, note = null, was = null, drag = null, thenH = null, thenL = null;
  const mk = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  function build() {
    d = mk('dialog', 'un-sheet'); d.dataset.part = 'upnext';
    const head = mk('div', 'un-head');
    const h = mk('h2', 'un-h', 'Up next'); h.id = 'un-h-' + Math.random().toString(36).slice(2, 8);
    sum = mk('p', 'un-sum');
    const close = mk('button', 'un-close', 'Close'); close.type = 'button'; close.dataset.part = 'upnext-close';
    close.addEventListener('click', () => api.close());
    const ht = mk('div', 'un-htx'); ht.append(h, sum);
    head.append(ht, close);
    d.setAttribute('aria-labelledby', h.id);
    const now = mk('div', 'un-now');
    const lab = mk('span', 'un-now-l', 'Playing');
    nowT = mk('span', 'un-now-t'); nowS = mk('span', 'un-now-s');
    const tx = mk('span', 'un-now-tx'); tx.append(nowT, nowS);
    now.append(lab, tx);
    note = mk('p', 'un-note');
    list = mk('ol', 'un-list'); list.setAttribute('aria-label', 'Songs up next');
    empty = mk('p', 'un-empty', 'Nothing after this song. Hold a song anywhere in Runout, or use its More key, to play it next or add it here.');
    thenH = mk('h3', 'un-then-h'); thenH.id = h.id + '-then';
    thenL = mk('ol', 'un-list un-then'); thenL.setAttribute('aria-labelledby', thenH.id); thenL.dataset.part = 'upnext-then';
    const body = mk('div', 'un-body'); body.append(now, note, list, empty, thenH, thenL);
    d.append(head, body);
    if (deps.onSearch) {   // R9-16: search stays one round key away at the bottom right, over Up next too
      const sk = mk('button', 'un-search rt-search-key'); sk.type = 'button'; sk.innerHTML = SEARCH; sk.title = 'Search';
      sk.setAttribute('aria-label', 'Search'); sk.dataset.part = 'upnext-search';
      sk.addEventListener('click', () => { api.close(); deps.onSearch(); });
      d.classList.add('has-search'); d.append(sk);
    }
    d.addEventListener('cancel', (e) => { e.preventDefault(); api.close(); });
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); api.close(); } });
    let downOn = null;   // a tap on the dimmed backdrop closes it, not the release of a press that began elsewhere
    d.addEventListener('pointerdown', (e) => { downOn = e.target; });
    d.addEventListener('click', (e) => { if (e.target === d && downOn === d) api.close(); downOn = null; });
    list.addEventListener('click', onClick);
    list.addEventListener('keydown', onKey);
    list.addEventListener('pointerdown', onDown);
    doc.body.append(d);
  }

  function rowFor(item, pos) {
    const { title = 'Untitled', sub = '' } = deps.describe(item) || {};
    const li = mk('li', 'un-row' + (item && item.bad ? ' bad' : '')); li.dataset.pos = String(pos);
    const grip = mk('button', 'un-grip'); grip.type = 'button'; grip.innerHTML = GRIP; grip.dataset.pos = String(pos);
    grip.setAttribute('aria-label', `Move ${title}: arrow keys up or down, or drag`);
    const main = mk('button', 'un-main'); main.type = 'button'; main.dataset.pos = String(pos);
    const t = mk('span', 'un-t', title), s = mk('span', 'un-s', sub);
    main.append(t, s);
    main.setAttribute('aria-label', `${title}${sub ? ', ' + sub : ''}. Play it now`);
    const rm = mk('button', 'un-rm'); rm.type = 'button'; rm.innerHTML = CROSS; rm.dataset.pos = String(pos);
    rm.setAttribute('aria-label', `Remove ${title} from Up next`);
    li.append(grip, main, rm);
    return li;
  }

  function paint(focusPos = -1, focusPart = 'grip') {
    if (!d) return;
    const q = deps.getQueue();
    const items = q && Array.isArray(q.items) ? q.items : [];
    const cur = items[q ? q.index : -1];
    if (cur) { const c = deps.describe(cur) || {}; nowT.textContent = c.title || 'Untitled'; nowS.textContent = c.sub || ''; } else { nowT.textContent = 'Nothing is playing'; nowS.textContent = ''; }
    const up = q ? upcoming(q) : [];
    sum.textContent = q ? upNextSummary(q) : '';
    note.textContent = deps.shuffled && deps.shuffled() && up.length > 1 ? 'Shuffle is on: this is the order it picked.' : '';
    note.hidden = !note.textContent;
    list.replaceChildren(...up.map((slot, pos) => rowFor(items[slot], pos)));
    const then = deps.then ? deps.then() : null;
    const more = then && Array.isArray(then.items) && then.items.length ? then : null;
    empty.hidden = up.length > 0 || !!more;
    thenH.textContent = more ? more.label : ''; thenH.hidden = !more;
    thenL.replaceChildren(...(more ? more.items.map((it) => {
      const { title = 'Untitled', sub = '' } = deps.describe(it) || {};
      const li = mk('li', 'un-row un-row-then'); const tx = mk('span', 'un-main');
      tx.append(mk('span', 'un-t', title), mk('span', 'un-s', sub)); li.append(tx); return li;
    }) : [])); thenL.hidden = !more;
    if (focusPos >= 0) {
      const row = list.children[Math.min(focusPos, list.children.length - 1)];
      const b = row && row.querySelector(focusPart === 'rm' ? '.un-rm' : focusPart === 'main' ? '.un-main' : '.un-grip');
      try { (b || d.querySelector('.un-close')).focus({ preventScroll: false }); } catch { /* */ }
    }
  }

  function onClick(e) {
    if (drag && drag.moved) return;
    const b = e.target.closest && e.target.closest('button'); if (!b || !list.contains(b)) return;
    const pos = Number(b.dataset.pos);
    if (b.classList.contains('un-rm')) { deps.onRemove(pos); paint(pos, 'rm'); return; }
    if (b.classList.contains('un-main')) { deps.onPlay(pos); paint(); }
  }
  function onKey(e) {
    const b = e.target.closest && e.target.closest('.un-grip'); if (!b) return;
    const pos = Number(b.dataset.pos), n = list.children.length;
    const to = e.key === 'ArrowUp' ? pos - 1 : e.key === 'ArrowDown' ? pos + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0 || to >= n || to === pos) return;
    e.preventDefault();
    deps.onMove(pos, to); paint(to, 'grip');
  }
  // drag by the grip: the row follows the finger; where it is let go is its new place
  function onDown(e) {
    const g = e.target.closest && e.target.closest('.un-grip'); if (!g || (e.pointerType === 'mouse' && e.button > 0)) return;
    const li = g.closest('.un-row'); if (!li) return;
    const rows = [...list.children], h = li.getBoundingClientRect().height || 56;
    drag = { id: e.pointerId, from: Number(g.dataset.pos), y0: e.clientY, h, li, rows, to: Number(g.dataset.pos), moved: false };
    try { g.setPointerCapture(e.pointerId); } catch { /* */ }
    g.addEventListener('pointermove', onMove);
    g.addEventListener('pointerup', onUp);
    g.addEventListener('pointercancel', onUp);
    e.preventDefault();
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!drag.moved && Math.abs(dy) > 6) { drag.moved = true; drag.li.classList.add('lift'); }
    if (!drag.moved) return;
    const n = drag.rows.length;
    const to = Math.max(0, Math.min(n - 1, drag.from + Math.round(dy / drag.h)));
    drag.to = to;
    drag.li.style.transform = `translateY(${dy}px)`;
    drag.rows.forEach((r, i) => {
      if (r === drag.li) return;
      const shift = drag.from < to && i > drag.from && i <= to ? -drag.h : drag.from > to && i >= to && i < drag.from ? drag.h : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const g = e.currentTarget;
    g.removeEventListener('pointermove', onMove); g.removeEventListener('pointerup', onUp); g.removeEventListener('pointercancel', onUp);
    const { from, to, moved } = drag;
    for (const r of drag.rows) r.style.transform = '';
    drag.li.classList.remove('lift');
    setTimeout(() => { drag = null; }, 0);   // the click that ends a drag is not a tap
    if (moved && e.type === 'pointerup' && to !== from) { deps.onMove(from, to); paint(to, 'grip'); }
  }

  const api = {
    open() {
      if (!d) build();
      was = doc.activeElement || null;
      paint();
      if (!d.open) { try { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); } catch { d.setAttribute('open', ''); } }
      try { (list.querySelector('.un-main') || d.querySelector('.un-close')).focus({ preventScroll: true }); } catch { /* */ }
    },
    close() {
      if (!d || !(d.open || d.hasAttribute('open'))) return;
      try { if (typeof d.close === 'function' && d.open) d.close(); else d.removeAttribute('open'); } catch { d.removeAttribute('open'); }
      try { if (was && was.isConnected && typeof was.focus === 'function') was.focus({ preventScroll: true }); } catch { /* */ }
      was = null;
    },
    refresh() { if (d && (d.open || d.hasAttribute('open')) && !drag) paint(); },
    get isOpen() { return !!(d && (d.open || d.hasAttribute('open'))); },
    get el() { return d; },
  };
  return api;
}
