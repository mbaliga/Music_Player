// shelf.js — the zoomed-out views every collection shares: a grid, a denser grid and a list, laid over a page's own bespoke view
// (the album carousel, the cassette stack, the radio tuner). One pinch model everywhere, from Shared-Libraries-asoc's zoom ladder
// (src/vendor/zoom-ladder): fingers together zoom OUT (bespoke view, then grid, then small grid, then list), fingers apart zoom IN
// (back towards the bespoke view; past it, the page's own detail view). The ladder's rungs also show as Hyle cell buttons in the
// shelf's head, so the views can be reached without a pinch (keyboard, TalkBack, one hand). Each rung is drawn as an icon (its name is the
// button's accessible name and tooltip), so "Carousel" or "Small grid" never has to be cut to fit a phone-width capsule (review R1-03).
//
//   const shelf = mountShelf(pageEl, { id: 'albums', title: 'Albums', bespokeLabel: 'Carousel', items: () => [...], art, onPick, onLeave });
//   shelf.open('grid')   shelf.close()   shelf.refresh()   shelf.isOpen   shelf.rung
//   item = { key, title, sub?, mark? }       art(item, size: 'tile' | 'row') -> Node      onPick(item, index, rungKey)      onLeave() — zoomed back in
//   extraRungs: [{ key, label, mount(body, { items, art, onPick }) -> { destroy } }]   a page's own views, between its bespoke one and the grid
import { createLadder, ZoomCursor, attachPinchLadder } from '../vendor/zoom-ladder/index.js';

/** The shared rungs, most zoomed-in first. Index 0 is the page's own bespoke view: stepping onto it closes the shelf. */
export function shelfLadder(bespokeLabel = 'Shelf', extra = []) {
  return createLadder([
    { key: 'bespoke', kind: 'BESPOKE', label: bespokeLabel },
    ...extra.map((r) => ({ key: r.key, kind: 'BESPOKE', label: r.label, payload: { mount: r.mount } })),   // a page's own second view (Albums: the record bin / card file)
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

// static icon markup (no user text); 22 px, stroked in currentColor so the chosen cell's contrast text colour carries over
const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${d}</svg>`;
export const RUNG_ICONS = Object.freeze({
  // the page's own view: covers fanned in depth (albums), a stack of tapes (mixtapes), a tuning dial (radio)
  albums: svg('<rect x="8" y="5" width="8" height="14" rx="1.2"/><path d="M5.5 7v10M3 8.5v7M18.5 7v10M21 8.5v7"/>'),
  mixtapes: svg('<rect x="3.5" y="13" width="17" height="6.5" rx="1.2"/><rect x="4.5" y="8.5" width="15" height="4.5" rx="1"/><path d="M6 6.5V4.5h12v2"/>'),
  radio: svg('<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M7 4l9 3"/><path d="M7 11v4M10 11v4M13 11v4"/><circle cx="17" cy="13" r="1.8"/>'),
  bespoke: svg('<rect x="4" y="5" width="16" height="14" rx="2"/>'),
  grid: svg('<rect x="4" y="4" width="7" height="7" rx="1.2"/><rect x="13" y="4" width="7" height="7" rx="1.2"/><rect x="4" y="13" width="7" height="7" rx="1.2"/><rect x="13" y="13" width="7" height="7" rx="1.2"/>'),
  'grid-small': svg('<rect x="3.5" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="16" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="3.5" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="16" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="3.5" y="16" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="16" width="4.5" height="4.5" rx=".8"/><rect x="16" y="16" width="4.5" height="4.5" rx=".8"/>'),
  list: svg('<path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11"/>'),
  // the record bin / card file: sleeves standing in their crate, one leaning out
  bin: svg('<path d="M3 13.5h18v6.5H3z"/><path d="M6 13.5V8M8.5 13.5V8M14 13.5V8.5M16.5 13.5V8M19 13.5V8.5"/><rect x="9.5" y="4" width="4.5" height="9.5" rx=".6" transform="rotate(-10 11.75 8.75)"/>'),
});
/** The icon for rung `key` of the shelf `id` (the bespoke rung takes the page's own icon). */
export const rungIcon = (id, key) => (key === 'bespoke' ? RUNG_ICONS[id] || RUNG_ICONS.bespoke : RUNG_ICONS[key] || RUNG_ICONS.bespoke);

const store = {
  get(id) { try { return localStorage.getItem('runout.shelf.' + id); } catch { return null; } },
  set(id, v) { try { localStorage.setItem('runout.shelf.' + id, v); } catch { /* private mode */ } },
};

export function mountShelf(page, opts) {
  const { id, title, bespokeLabel, items, art, onPick, onLeave, extraRungs = [] } = opts;
  const doc = page.ownerDocument;
  const ladder = shelfLadder(bespokeLabel, extraRungs);
  let custom = null;   // the mounted view of a page's own extra rung (destroyed on the next render)
  const cursor = new ZoomCursor(ladder, { startIndex: rememberedRung(ladder, store.get(id)) });
  const el = (tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e; };

  const root = el('div', 'shelf'); root.hidden = true; root.setAttribute('role', 'region'); root.setAttribute('aria-label', title + ', zoomed out');
  const cells = el('div', 'hy-cells shelf-rungs'); cells.setAttribute('role', 'radiogroup'); cells.setAttribute('aria-label', 'View');
  const rungBtns = ladder.rungs.map((r, i) => {
    const b = el('button', 'hy-cell shelf-rung'); b.type = 'button'; b.setAttribute('role', 'radio');
    b.dataset.rung = r.key; b.setAttribute('aria-label', r.label); b.title = r.label;
    const ic = el('span', 'hy-cell-l shelf-rung-ic'); ic.innerHTML = rungIcon(id, r.key); b.append(ic);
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
    if (custom) { try { custom.destroy(); } catch { /* */ } custom = null; }
    if (r.payload && typeof r.payload.mount === 'function') {
      body.replaceChildren();
      custom = r.payload.mount(body, { items: list, art, onPick: (it, i) => onPick && onPick(it, i, r.key) });
      paintRungs(); return;
    }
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
  function close() { if (!open) return; open = false; root.hidden = true; page.classList.remove('shelf-open'); if (custom) { try { custom.destroy(); } catch { /* */ } custom = null; } }

  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); if (onLeave) onLeave(); } });

  const detach = attachPinchLadder(root, {
    cursor,
    onStep: (moved, { index }) => { if (index === 0) { close(); if (onLeave) onLeave(); return; } store.set(id, ladder.rungs[index].key); render(); },
  });

  return {
    open: openAt, close, refresh() { if (open) render(); },
    get isOpen() { return open; },
    get rung() { return ladder.rungs[cursor.index].key; },
    get view() { return custom; },
    el: root, ladder,
    destroy() { detach(); root.remove(); },
  };
}
