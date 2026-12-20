// shelf.js — the zoomed-out views every collection shares: a grid, a denser grid and a list, laid over a page's own bespoke view
// (the album carousel, the cassette stack, the radio tuner). One pinch model everywhere, from Shared-Libraries-asoc's zoom ladder
// (src/vendor/zoom-ladder): fingers together zoom OUT (bespoke view, then grid, then small grid, then list), fingers apart zoom IN
// (back towards the bespoke view; past it, the page's own detail view). The ladder's rungs also show as Hyle cell buttons in the
// shelf's head, so the views can be reached without a pinch (keyboard, TalkBack, one hand).
//
//   const shelf = mountShelf(pageEl, { id: 'albums', title: 'Albums', bespokeLabel: 'Carousel', items: () => [...], art, onPick, onLeave });
//   shelf.open('grid')   shelf.close()   shelf.refresh()   shelf.isOpen   shelf.rung
//   item = { key, title, sub?, mark? }       art(item, size: 'tile' | 'row') -> Node      onPick(item, index)      onLeave() — zoomed back in
import { createLadder, ZoomCursor, attachPinchLadder } from '../vendor/zoom-ladder/index.js';

/** The shared rungs, most zoomed-in first. Index 0 is the page's own bespoke view: stepping onto it closes the shelf. */
export function shelfLadder(bespokeLabel = 'Shelf') {
  return createLadder([
    { key: 'bespoke', kind: 'BESPOKE', label: bespokeLabel },
    { key: 'grid', kind: 'GRID', payload: { minTile: 148 }, label: 'Grid' },
    { key: 'grid-small', kind: 'GRID', payload: { minTile: 96 }, label: 'Small grid' },
    { key: 'list', kind: 'LIST', label: 'List' },
  ]);
}

/** Which shelf rung to remember: never the bespoke one (that is the page itself). Unknown keys fall back to the grid. */
export function rememberedRung(ladder, key) {
  const i = ladder.indexOfKeyOr(key, 1);
  return i < 1 ? 1 : i;
}

const store = {
  get(id) { try { return localStorage.getItem('runout.shelf.' + id); } catch { return null; } },
  set(id, v) { try { localStorage.setItem('runout.shelf.' + id, v); } catch { /* private mode */ } },
};

export function mountShelf(page, opts) {
  const { id, title, bespokeLabel, items, art, onPick, onLeave } = opts;
  const doc = page.ownerDocument;
  const ladder = shelfLadder(bespokeLabel);
  const cursor = new ZoomCursor(ladder, { startIndex: rememberedRung(ladder, store.get(id)) });
  const el = (tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e; };

  const root = el('div', 'shelf'); root.hidden = true; root.setAttribute('role', 'region'); root.setAttribute('aria-label', title + ', zoomed out');
  const cells = el('div', 'hy-cells shelf-rungs'); cells.setAttribute('role', 'radiogroup'); cells.setAttribute('aria-label', 'View');
  const rungBtns = ladder.rungs.map((r, i) => {
    const b = el('button', 'hy-cell', el('span', 'hy-cell-l', r.label)); b.type = 'button'; b.setAttribute('role', 'radio');
    b.addEventListener('click', () => go(i)); return b;
  });
  cells.append(...rungBtns);
  const head = el('div', 'shelf-head', el('div', 'shelf-title hy-label', title), cells);
  const body = el('div', 'shelf-body'); body.tabIndex = -1;
  root.append(head, body);
  page.append(root);

  let open = false;
  function paintRungs() {
    rungBtns.forEach((b, i) => { const on = i === cursor.index; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  }
  function render() {
    const r = ladder.rungs[cursor.index];
    root.dataset.rung = r.key;
    const list = items() || [];
    const isList = r.kind === 'LIST';
    const wrap = el(isList ? 'ol' : 'div', isList ? 'shelf-list' : 'shelf-grid');
    if (!isList) wrap.style.setProperty('--shelf-min', (r.payload && r.payload.minTile || 148) + 'px');
    wrap.setAttribute('role', 'list');
    list.forEach((it, i) => {
      const btn = el('button', isList ? 'shelf-row' : 'shelf-tile'); btn.type = 'button';
      const a = el('span', 'shelf-art'); const n = art && art(it, isList ? 'row' : 'tile'); if (n) a.append(n);
      const t = el('span', 'shelf-name', it.title || ''); const s = it.sub ? el('span', 'shelf-sub', it.sub) : null;
      btn.append(a, el('span', 'shelf-text', t, s));
      if (it.mark) btn.dataset.mark = it.mark;
      btn.setAttribute('aria-label', [it.title, it.sub].filter(Boolean).join(', '));
      btn.addEventListener('click', () => onPick && onPick(it, i));
      const li = el(isList ? 'li' : 'div', null, btn); li.setAttribute('role', 'listitem');
      wrap.append(li);
    });
    if (!list.length) wrap.append(el('p', 'shelf-empty', 'Nothing here yet.'));
    body.replaceChildren(wrap);
    paintRungs();
  }
  function go(i) {
    const idx = Math.max(0, Math.min(ladder.rungs.length - 1, i));
    if (idx === 0) { close(); if (onLeave) onLeave(); return; }
    cursor.jumpTo(idx); store.set(id, ladder.rungs[idx].key);
    render();
  }
  function openAt(key) {
    const i = key ? rememberedRung(ladder, key) : rememberedRung(ladder, store.get(id));
    cursor.jumpTo(i); open = true; root.hidden = false; page.classList.add('shelf-open');
    render(); body.scrollTop = 0;
    (rungBtns[cursor.index]).focus({ preventScroll: true });
  }
  function close() { if (!open) return; open = false; root.hidden = true; page.classList.remove('shelf-open'); }

  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); if (onLeave) onLeave(); } });

  const detach = attachPinchLadder(root, {
    cursor,
    onStep: (moved, { index }) => { if (index === 0) { close(); if (onLeave) onLeave(); return; } store.set(id, ladder.rungs[index].key); render(); },
  });

  return {
    open: openAt, close, refresh() { if (open) render(); },
    get isOpen() { return open; },
    get rung() { return ladder.rungs[cursor.index].key; },
    el: root, ladder,
    destroy() { detach(); root.remove(); },
  };
}
