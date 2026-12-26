// shelf.js — the zoomed-out views every collection shares: a grid, a denser grid and a list, laid over a page's own bespoke view
// (the album carousel, the cassette stack, the radio tuner). One pinch model everywhere, from Shared-Libraries-asoc's zoom ladder
// (src/vendor/zoom-ladder): fingers together zoom OUT (bespoke view, then grid, then small grid, then list), fingers apart zoom IN
// (back towards the bespoke view; past it, the page's own detail view). The ladder's rungs show as ONE view switch (src/ui/view-switch.js)
// that the shelf puts straight under the page's header as soon as it is mounted, so the same rung bar stands in the same place on every
// rung, the page's own view included (review R2-09); the views can be reached without a pinch (keyboard, TalkBack, one hand).
//
//   const shelf = mountShelf(pageEl, { id: 'albums', title: 'Albums', bespokeLabel: 'Carousel', items: () => [...], art, onPick, onLeave });
//   shelf.open('grid')   shelf.close()   shelf.refresh()   shelf.isOpen   shelf.rung   shelf.switch (the view switch)   shelf.row
//   item = { key, title, sub?, mark? }       art(item, size: 'tile' | 'row') -> Node      onPick(item, index, rungKey)      onLeave() — zoomed back in
//   extraRungs: [{ key, label, before?, mount(body, { items, art, onPick }) -> { destroy } }]   a page's own views: next to its bespoke one, or
//               before the shared rung `before` names ('list': the mixtapes' spines sit between the small grid and the list)
//   beforeOpen?(rungKey) -> false to refuse        the page's own check before the switch opens the shelf (an editor is open, no items)
import { createLadder, ZoomCursor, attachPinchLadder } from '../vendor/zoom-ladder/index.js';
import { createViewSwitch, placeViewSwitch, RUNG_ICONS, rungIcon } from '../ui/view-switch.js';

export { RUNG_ICONS, rungIcon };

/** The shared rungs, most zoomed-in first. Index 0 is the page's own bespoke view: stepping onto it closes the shelf. */
export function shelfLadder(bespokeLabel = 'Shelf', extra = []) {
  const shared = [
    { key: 'grid', kind: 'GRID', payload: { minTile: 148 }, label: 'Grid' },
    { key: 'grid-small', kind: 'GRID', payload: { minTile: 96 }, label: 'Small grid' },
    { key: 'list', kind: 'LIST', label: 'List' },
  ];
  const own = (r) => ({ key: r.key, kind: 'BESPOKE', label: r.label, payload: { mount: r.mount } });
  const next = extra.filter((r) => !r.before || !shared.some((x) => x.key === r.before)).map(own);   // a page's own second view (Albums: the record bin / card file)
  const rungs = [{ key: 'bespoke', kind: 'BESPOKE', label: bespokeLabel }, ...next];
  for (const r of shared) { for (const x of extra) if (x.before === r.key) rungs.push(own(x)); rungs.push(r); }
  return createLadder(rungs);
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
  const { id, title, bespokeLabel, items, art, onPick, onLeave, extraRungs = [] } = opts;
  const doc = page.ownerDocument;
  const ladder = shelfLadder(bespokeLabel, extraRungs);
  let custom = null;   // the mounted view of a page's own extra rung (destroyed on the next render)
  const cursor = new ZoomCursor(ladder, { startIndex: rememberedRung(ladder, store.get(id)) });
  const el = (tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e; };

  const root = el('div', 'shelf'); root.hidden = true; root.setAttribute('role', 'region'); root.setAttribute('aria-label', title + ', zoomed out');
  root.dataset.collection = id;
  // the one view switch, under the page's header on every rung (the bespoke one included): the shelf's rungs, the page's own view first
  const host = (page.closest && page.closest('.page')) || page;
  const sw = createViewSwitch({ doc, collection: id, rungs: ladder.rungs.map((r) => ({ key: r.key, label: r.label })), index: 0,
    extraClass: 'shelf-rungs', cellClass: 'shelf-rung', label: title + ' view',
    onPick: (key, i, { again }) => { if (again) return; if (i === 0) { if (open) { close(); if (onLeave) onLeave(); } return; } if (open) go(i); else openAt(key, { keepFocus: true }); } });
  const row = opts.placeSwitch === false ? null : placeViewSwitch(host, sw, doc);
  if (row) row.dataset.collection = id;
  const body = el('div', 'shelf-body'); body.tabIndex = -1;
  root.append(body);
  page.append(root);

  let open = false;
  function paintRungs() { sw.set(open ? cursor.index : 0); }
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
  function openAt(key, { keepFocus = false } = {}) {
    if (!open && opts.beforeOpen && opts.beforeOpen(key) === false) { paintRungs(); return; }
    const i = key ? rememberedRung(ladder, key) : rememberedRung(ladder, store.get(id));
    cursor.jumpTo(i); open = true; root.hidden = false; page.classList.add('shelf-open'); host.classList.add('shelf-open');
    render(); body.scrollTop = 0;
    // the view switch keeps its place above the shelf: a press on it keeps the focus there; a pinch moves it into the shelf's body
    if (!keepFocus) { try { body.focus({ preventScroll: true }); } catch { /* */ } }
  }
  function close() {
    if (!open) return; open = false; root.hidden = true; page.classList.remove('shelf-open'); host.classList.remove('shelf-open');
    if (custom) { try { custom.destroy(); } catch { /* */ } custom = null; }
    paintRungs();
  }

  // Escape zooms back in, from the shelf or from its view switch (which stands outside it, under the header)
  const onEscape = (e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); if (onLeave) onLeave(); } };
  root.addEventListener('keydown', onEscape);
  sw.el.addEventListener('keydown', onEscape);

  const detach = attachPinchLadder(root, {
    cursor,
    onStep: (moved, { index }) => { if (index === 0) { close(); if (onLeave) onLeave(); return; } store.set(id, ladder.rungs[index].key); render(); },
  });

  return {
    open: openAt, close, refresh() { if (open) render(); },
    get isOpen() { return open; },
    get rung() { return ladder.rungs[cursor.index].key; },
    get view() { return custom; },
    el: root, ladder, switch: sw, row,
    destroy() { detach(); root.remove(); if (row) row.remove(); },
  };
}
