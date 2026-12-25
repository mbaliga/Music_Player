// view-switch.js — the one view switch of the pinch ladder (review R2-09). Every collection (Records, Mixtapes, Radio, Songs) shows the same
// rung bar in the same place, on every rung, the bespoke one included: a Hyle choice capsule of icons straight under the page's header,
// the chosen rung filled with the accent ink and its icon in the contrast colour (the 24 Dec choice-capsule ruling: fill, no underline).
// The rungs are the zoom ladder's (Shared-Libraries-asoc, src/vendor/zoom-ladder): the collection's own view first, then the shared ones.
// The bespoke rung's icon is the collection's own (covers in depth, tape jackets, a tuner, an arc); the shared rungs use one icon set.
//
//   const sw = createViewSwitch({ collection: 'albums', rungs: [{ key: 'bespoke', label: 'Carousel' }, { key: 'grid', label: 'Grid' }, ...],
//                                 index: 0, onPick(key, index), extraClass, cellClass, doc })
//   sw.el            the .hy-cells.vswitch radiogroup          sw.set(index)   paint the chosen rung (no event)
//   sw.index         the chosen rung                           sw.focus()      focus the chosen cell
//   const row = placeViewSwitch(page, sw)   a .vswitch-row holding it, put right after the page's own .page-head (or first in `page`)
//
// Each cell is an icon; its name is the accessible name and the tooltip, so "Small grid" is never cut to fit a phone-width capsule.

// static icon markup (no user text); 22 px, stroked in currentColor so the chosen cell's contrast colour carries over
const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${d}</svg>`;
export const RUNG_ICONS = Object.freeze({
  // the collections' own views: covers fanned in depth (Records), a stack of tape jackets (Mixtapes), a tuner (Radio), the songs arc (Songs)
  albums: svg('<rect x="8" y="5" width="8" height="14" rx="1.2"/><path d="M5.5 7v10M3 8.5v7M18.5 7v10M21 8.5v7"/>'),
  mixtapes: svg('<rect x="3.5" y="13" width="17" height="6.5" rx="1.2"/><rect x="4.5" y="8.5" width="15" height="4.5" rx="1"/><path d="M6 6.5V4.5h12v2"/>'),
  radio: svg('<rect x="3" y="7" width="18" height="12" rx="2"/><path d="M7 4l9 3"/><path d="M7 11v4M10 11v4M13 11v4"/><circle cx="17" cy="13" r="1.8"/>'),
  songs: svg('<path d="M3 19a9 9 0 0 1 18 0"/><path d="M6.5 19a5.5 5.5 0 0 1 11 0"/><path d="M12 6.5v3.2"/><path d="M10.6 5h2.8L12 7z" fill="currentColor"/>'),
  bespoke: svg('<rect x="4" y="5" width="16" height="14" rx="2"/>'),
  // the shared rungs
  grid: svg('<rect x="4" y="4" width="7" height="7" rx="1.2"/><rect x="13" y="4" width="7" height="7" rx="1.2"/><rect x="4" y="13" width="7" height="7" rx="1.2"/><rect x="13" y="13" width="7" height="7" rx="1.2"/>'),
  'grid-small': svg('<rect x="3.5" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="16" y="3.5" width="4.5" height="4.5" rx=".8"/><rect x="3.5" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="16" y="9.75" width="4.5" height="4.5" rx=".8"/><rect x="3.5" y="16" width="4.5" height="4.5" rx=".8"/><rect x="9.75" y="16" width="4.5" height="4.5" rx=".8"/><rect x="16" y="16" width="4.5" height="4.5" rx=".8"/>'),
  list: svg('<path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11"/>'),
  // a collection's own second view: the record bin / card file (Records), the tapes seen by their spines (Mixtapes)
  bin: svg('<path d="M3 13.5h18v6.5H3z"/><path d="M6 13.5V8M8.5 13.5V8M14 13.5V8.5M16.5 13.5V8M19 13.5V8.5"/><rect x="9.5" y="4" width="4.5" height="9.5" rx=".6" transform="rotate(-10 11.75 8.75)"/>'),
  spines: svg('<rect x="3.5" y="4" width="17" height="4" rx=".8"/><rect x="3.5" y="10" width="17" height="4" rx=".8"/><rect x="3.5" y="16" width="17" height="4" rx=".8"/><path d="M6.5 6h7M6.5 12h5M6.5 18h8"/>'),
});
/** The icon for rung `key` of the collection `collection` (the bespoke rung, and a rung named after the collection, take its own icon). */
export const rungIcon = (collection, key) => (key === 'bespoke' || key === collection ? RUNG_ICONS[collection] || RUNG_ICONS.bespoke : RUNG_ICONS[key] || RUNG_ICONS.bespoke);

const ARROWS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function createViewSwitch({ collection = '', rungs = [], index = 0, onPick = null, label = 'View', extraClass = '', cellClass = '', doc = globalThis.document } = {}) {
  const el = doc.createElement('div');
  el.className = 'hy-cells vswitch' + (extraClass ? ' ' + extraClass : '');
  el.setAttribute('role', 'radiogroup'); el.setAttribute('aria-label', label);
  if (collection) el.dataset.collection = collection;
  el.dataset.rungs = String(rungs.length);
  let cur = Math.max(0, Math.min(rungs.length - 1, index | 0));
  const buttons = rungs.map((r, i) => {
    const b = doc.createElement('button');
    b.type = 'button'; b.className = 'hy-cell vswitch-rung' + (cellClass ? ' ' + cellClass : '');
    b.setAttribute('role', 'radio'); b.dataset.rung = r.key; b.setAttribute('aria-label', r.label); b.title = r.label;
    const ic = doc.createElement('span'); ic.className = 'hy-cell-l vswitch-ic'; ic.innerHTML = i === 0 ? RUNG_ICONS[collection] || RUNG_ICONS.bespoke : rungIcon(collection, r.key);   // the first rung is always the collection's own view
    b.append(ic);
    b.addEventListener('click', () => pick(i, false));
    return b;
  });
  el.append(...buttons);
  el.addEventListener('keydown', (e) => {
    const d = ARROWS[e.key] || 0;
    if (!d) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(buttons.length - 1, cur + d));
    if (i !== cur) pick(i, true);
  });
  function paint() { buttons.forEach((b, i) => { const on = i === cur; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }); }
  function pick(i, focus) {
    if (i === cur && !focus) { if (onPick) onPick(rungs[i].key, i, { again: true }); return; }
    cur = i; paint();
    if (focus) { try { buttons[i].focus({ preventScroll: true }); } catch { /* detached */ } }
    if (onPick) onPick(rungs[i].key, i, { again: false });
  }
  paint();
  return {
    el, buttons, rungs,
    get index() { return cur; },
    get key() { return rungs[cur] ? rungs[cur].key : ''; },
    set(i) { const n = Math.max(0, Math.min(rungs.length - 1, i | 0)); if (n !== cur) { cur = n; paint(); } },
    focus() { try { buttons[cur].focus({ preventScroll: true }); } catch { /* detached */ } },
  };
}

/** The row that holds a collection's switch: one place on every screen, straight under the page's header. Idempotent per page. */
export function placeViewSwitch(page, sw, doc = page && page.ownerDocument || globalThis.document) {
  let row = null;
  for (const c of Array.from(page.children || [])) if (c.classList && c.classList.contains('vswitch-row')) row = c;
  if (!row) {
    row = doc.createElement('div'); row.className = 'vswitch-row';
    const kids = Array.from(page.children || []), head = kids.find((c) => c.classList && c.classList.contains('page-head'));
    if (head && typeof head.after === 'function') head.after(row);
    else if (head && typeof page.insertBefore === 'function') page.insertBefore(row, kids[kids.indexOf(head) + 1] || null);
    else if (typeof page.prepend === 'function') page.prepend(row);
    else if (typeof page.insertBefore === 'function') page.insertBefore(row, (page.children || [])[0] || null);
    else page.append(row);
  }
  row.replaceChildren ? row.replaceChildren(sw.el) : row.append(sw.el);
  return row;
}
