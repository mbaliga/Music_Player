// ─────────────────────────────────────────────────────────────────────────────
// mixtape-ui.js — DOM wiring for mixtapes: the shelf (stack / spines), editor,
// back-of-case, JSON import/export, the cassette player and localStorage
// persistence. All decisions live in the pure mixtape.js; the cassette system
// (drawing, reels, skins, editor) in src/cassette/*. This file is glue only.
//
// Player rule (spec'd by the owner): while playing you see the MIXTAPE NAME ONLY
// (the cassette; reels visibly change size with tape progress); tapping the
// cassette reveals the song list. The reels are driven by REAL playback
// (tapeProgress from the gapless queue + the engine position); the wind keys
// (hold left = rewind, right = fast-forward) scrub the tape visually and then
// seek the real playback on release, within the track or across tracks.
// ─────────────────────────────────────────────────────────────────────────────

import { buzz } from './haptics.js';
import {
  STORAGE_KEY, cassetteCfg, resolveTracks, tapeProgress, locateTape, estimateTapeSeconds,
  serializeMixtape, parseImport, serializeCollection, parseCollection, newMixtapeId,
  isFutureCollection, collectionVersion, MIXTAPE_VERSION, withAutoReverse, withRefDuration, withDurations,
  sideOfFlat, flatIndex, sideRefs, cleanDur, suggestName, songCount, tapeMark,
} from './mixtape.js';
import { tapesFromTracks, appendToTape, albumTapeName, quickMixPick, quickMixName } from './mixtape-quick.js';
import { createTransport, reduce as tpReduce, runMode, deckMessage } from './cassette/transport.js';
import { suggestTapes, draftToMixtape, SUGGEST_KEYS, suggestionBlurb } from './mixtape-suggest.js';
import { createQueue, reduce as queueReduce } from './queue.js';
import { mountPlayer, SKINS, SKIN_IDS, DEFAULT_SKIN } from './cassette/players.js';
import { mountLibrary } from './cassette/shelf.js';
import { mountCrate } from './cassette/crate.js';           // the Stack view: the tapes in their jackets as a crate dig
import { makeJacket } from './cassette/jacket.js';
import { mountShelf } from './browse/shelf.js';  // the shared zoomed-out views: grid, small grid, spines, list, and the page's one view switch
import { Cassette } from './cassette/index.js';
import { SPIN, spinProgress } from './cassette/reels-physics.js';   // spin a reel = wind by the angle turned
import { openEditor, openBack, closeBack } from './cassette/editor.js';
import { allowsGesture } from './devicemode/guard.js';
import { trapFocus } from './ui/focus-trap.js';
import { showSnackbar } from './ui/snackbar.js';
/** An action card ("Tape made"  Play  Edit  Undo) that belongs to the screen that made it: above the bottom bar, clear of every control,
 *  gone when the person leaves that screen (src/ui/toast.js pinCard, R5-05). */
function cardNote(text, opts) {
  const s = showSnackbar(text, opts), card = lastCard();
  holdCardRoom(card);
  try { pinCard(card, s, { short: opts && opts.short }); } catch { /* the bar still shows */ }
  return s;
}
/** R9-06: while the card is up on the tapes page, the one-line suggestions (TRY) step aside for it (portrait, cassette.css), so the card sits
 *  in their place above the mini bar and the page never shrinks under it: the stack keeps its size before, during and after the note. */
function holdCardRoom(card) {
  const page = typeof document !== 'undefined' && document.getElementById('pageMixtapes');
  if (!page || !card || !card.isConnected || typeof MutationObserver === 'undefined') return;
  page.dataset.card = '1';
  const mo = new MutationObserver(() => { if (!card.isConnected) { mo.disconnect(); if (!document.querySelector('.rt-snack[data-pinned]')) delete page.dataset.card; } });
  mo.observe(document.body, { childList: true });
}
import { noteName, pinCard, lastCard } from './ui/toast.js';   // a name in a note: whole, or shortened by words (R3-21); a card kept on its screen (R5-05)
import { onAodOutlineMode } from './devicemode/aodhooks.js';
import { ask, noteScreenChanged } from './cassette/shared-ui.js';   // the shared Hyle confirmation pop-up (Delete tape)

const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);
  return e;
};

/** Small stroked icons (static path data only; nothing untrusted ever reaches an attribute here). */
const IC = {
  back: 'M15 5l-7 7 7 7', list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  look: 'M3 6h18v12H3zM6.5 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M14.5 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0M7 18l1.5-3h7l1.5 3', close: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', plus: 'M12 5v14M5 12h14',
};
function ico(d, size = 20) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'tp-ico' })) s.setAttribute(k, v);
  p.setAttribute('d', d); s.append(p); return s;
}

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  /** true when the value was really written (private mode / a full quota make setItem throw: the caller must not claim a save) */
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
};
let saveFailed = () => {};   // MixtapeUI points this at the app's toast
export const SAVE_FAIL_TEXT = 'Could not save: this phone\u2019s storage is full or blocked. The change works until you close the app, then it is lost. Free some space and save again.';

// Settings keys (documented in docs/MIXTAPES.md for the Settings page)
export const KEY_AUTO_DEFAULT = 'runout.cassette.auto';      // '1' | '0': AUTO default for NEW tapes (also written when the key is pressed)
export const KEY_CLICKS = 'runout.cassette.clicks';          // '1': a soft click on the AUTO / FLIP keys (off by default). Set in Settings, read at each press
export const KEY_HAPTICS = 'runout.cassette.haptics';        // '0': no vibration on the deck keys (on by default). Set in Settings (path 'haptics'), read at each press
export const KEY_SKIN = 'runout.mixtapes.skin';              // the player's look: 'walkman' (default) | 'deck' | 'player'
export const KEY_RECENT_TAPES = 'runout.mixtapes.recent';    // JSON array of tape ids, the most recently added-to / made first (the "Add to tape" choices)

let active = null;
/**
 * Seam for the global search ("add to mixtape"): open the editor on a NEW draft that already holds these library
 * tracks (ids from the library; or pass `tracks` directly). Never saves by itself. -> true when the editor opened.
 *   startMixtapeFrom({ trackIds: ['t-…', …], name?: 'Late night' })
 */
export function startMixtapeFrom(opts) { return active ? active.startFrom(opts || {}) : false; }

export const WIND_MIN_MS = 450;   // a quick tap still winds this long (~10 s of tape)
const WIND_SLOW = 24;             // x real time at the start of a hold
const WIND_FAST = 64;             // x real time after WIND_RAMP_MS of holding
const WIND_RAMP_MS = 2500;

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = parseCollection(raw);
    // Never let an unreadable blob (e.g. written by a NEWER app) be silently
    // overwritten by the next save: park a copy first. Same for a pre-v3 blob that
    // is about to migrate (v1/v2 styles/fonts map to the nearest new ones, which
    // is one-way): keep the original once.
    if (raw) {
      if (!list.length && isFutureCollection(raw)) ls.set(STORAGE_KEY + '.backup', raw);
      const v = collectionVersion(raw);
      if (list.length && v !== null && v < MIXTAPE_VERSION) ls.set(`${STORAGE_KEY}.v${v}.backup`, raw);
    }
    return list;
  } catch { return []; }
}
function save(list) { const ok = ls.set(STORAGE_KEY, serializeCollection(list)); if (!ok) { try { saveFailed(SAVE_FAIL_TEXT); } catch { /* */ } } return ok; }

/** Fill unknown durations with the mean of the known (else 4 min) so the tape is always time-weighted. */
function fillDurations(durations) {
  const n = durations.length, ok = durations.filter((d) => d > 0 && isFinite(d));
  const mean = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : 240;
  return durations.map((d) => (d > 0 && isFinite(d) ? d : mean)).slice(0, n);
}

/** R4-11: a one-line row of chips shows only the chips that fit whole. The row wraps and is one chip high (cassette.css); every chip that wrapped
 *  onto the clipped second line is marked data-off (hidden: out of the tab order and the screen reader). Re-fitted whenever the row's width changes. */
export function fitChipRow(row) {
  const fit = () => {
    const kids = [...row.children];
    if (!kids.length) return;
    for (const k of kids) k.removeAttribute('data-off');
    if (typeof getComputedStyle === 'function' && /column/.test(getComputedStyle(row).flexDirection)) return;   // the short-landscape column scrolls instead (cassette.css)
    const top = kids[0].offsetTop;
    for (const k of kids) if (k.offsetTop > top + 2) k.setAttribute('data-off', '');
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(row);
  else if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fit);
  return fit;
}

/** "C60 · A 7 · B 5" for the shelf (a Long play tape names the length it has reached, never "LP": tapeMark). */
export function tapeMeta(m) {
  return `${tapeMark(m)} · A ${m.sides.A.length} · B ${m.sides.B.length}`;
}
/** The plain-words line under a tape on the shelf: "C60 tape · Side A 7 songs · Side B 0 songs". */
export function tapeCaption(m) {
  const n = (k) => `${k} song${k === 1 ? '' : 's'}`;
  return `${m.tape.length === 'LP' ? 'Long play' : m.tape.length + ' tape'} · Side A ${n(m.sides.A.length)} · Side B ${n(m.sides.B.length)}`;
}

export class MixtapeUI {
  /**
   * deps = {
   *   getLibraryTracks: () => track[]           scanned library tracks
   *   playFile: (file) => Promise<track|void>   load + play one file (main.js)
   *   closeLibrary: () => void
   *   relink?: () => Promise<void>               user-gesture re-link of persisted tracks
   * Cassette player hooks (all optional; the player degrades without them):
   *   seekFrac(frac) -> void                     seek the loaded track to a fraction of its length
   *   setPaused(on) -> void                      pause = brake the platter (existing semantics)
   *   muteBus(on) -> void                        silence the music bus while winding
   *   levelAt(t, T) -> 0..1                      loudness envelope under the needle (deck level meter)
   * Optional gapless hooks (all five or none; see queue.js + AudioEngine.prepareNext):
   *   decodeNext(file) -> Promise<track>         decode (+ envelope) without loading
   *   prepareNext(track) -> Promise<void>        park it on the engine's next deck
   *   joinNext(fadeSec) -> boolean               swap to it now (crossfade)
   *   dropNext() -> void
   *   adoptTrack(track) -> void                  tell the UI/render layer the track changed
   * }
   */
  constructor(deps) {
    this.d = deps;
    if (typeof deps.toast === 'function') saveFailed = (t) => deps.toast(t);
    this._aodOutline = false;
    onAodOutlineMode((on) => { this._aodOutline = !!on; });   // device mode AOD: outline cassette (CSS hairlines), reels frozen
    this.list = load();
    this.play = null;      // { mix, files[], relink[], durs[], idx, loading, ended, q, paused, wind, held }
    this.sel = null;       // selected mixtape id on the shelf
    this.view = 'stack';   // the page's own view is the crate; the spines are a rung of the shelf (an older stored 'spines' choice is ignored)
    this.skin = SKIN_IDS.includes(ls.get(KEY_SKIN)) ? ls.get(KEY_SKIN) : DEFAULT_SKIN;
    this._st = { playing: false, winding: false, progress: 0, time: 0, speed: 0, level: 0, side: 'A', auto: true, msg: '' };
    this._buildPlayer();
    active = this;
  }

  /** Vibration on the deck keys (Settings; on unless switched off). Read at each press, so a change in Settings counts at once. */
  // Settings > Haptics (app-wide) sets this through main.js; until it does, the stored tape key decides
  get haptics() { return this._hapticsOn !== undefined ? this._hapticsOn : ls.get(KEY_HAPTICS) !== '0'; }
  set haptics(v) { this._hapticsOn = !!v; }
  /** A soft click on AUTO / FLIP (Settings; off by default). */
  get clicks() { return ls.get(KEY_CLICKS) === '1'; }

  /** AUTO default for new tapes. */
  get autoDefault() { return ls.get(KEY_AUTO_DEFAULT) !== '0'; }

  mount(listEl, newBtn, importBtn) {
    this.listEl = listEl;
    newBtn.addEventListener('click', () => this.edit(null));
    importBtn.addEventListener('click', () => this.importDialog());
    newBtn.textContent = '+ New'; newBtn.title = 'Make a new mixtape from your library';
    // one tap: a tape from the queue, what you played lately, or 20 random songs
    this.quickBtn = h('button', { class: 'sort-chip mt-quick', id: 'mtQuick', type: 'button', 'data-hy-act': 'reduce', title: 'One tap: a tape from your queue, what you played lately, or 20 random songs', onclick: () => this.quickMix() }, 'Quick mix');
    newBtn.after(this.quickBtn);
    importBtn.title = 'Bring in a mixtape from its exported text';
    const bar = newBtn.parentNode;
    bar.append(h('span', { class: 'mt-bar-sp' }));
    // the view: no switch of its own. The page's one rung bar (the shared view switch, src/ui/view-switch.js) is the shelf's and stands under
    // the header on every rung: Stack (the crate), then the shared grid and small grid, the tapes by their spines, then the list (R2-09)
    // a wide screen (landscape phone, tablet) lays the tapes out as a grid: re-render when that changes
    try {
      this._wide = window.matchMedia('(min-width:700px)');
      const re = () => { if (this.listEl) this.render(); };
      this._wide.addEventListener ? this._wide.addEventListener('change', re) : this._wide.addListener?.(re);
    } catch { /* no matchMedia */ }
    this.render();
    this._ensureShelf();   // its view switch stands under the header from the start, over the crate too
    this._syncSwitch();
  }

  /** The view switch shows only when there are tapes to show another way (an empty page has nothing to zoom out to). */
  _syncSwitch() { if (this._shelf && this._shelf.row) this._shelf.row.hidden = !this.list.length; }

  /** Re-render after the library changed (persisted restore / re-link). */
  refresh() { if (this.listEl) this.render(); }

  byId(id) { return this.list.find((m) => m.id === id) || null; }
  /** Kept name: 'spines' opens the shelf on the spines rung, anything else shows the crate. */
  setView(v) { if (v === 'spines') this.openShelf('spines'); else { if (this._shelf) this._shelf.close(); this.render(); } }

  // ── Shelf ──────────────────────────────────────────────────────────────────
  render() {
    const el = this.listEl;
    if (this._crate) { this._crate.destroy(); this._crate = null; }
    el.classList.remove('mt-crate-on');
    el.replaceChildren();
    // the owner's tapes are the hero; suggestions are one quiet line at the END (never above the tapes, never a row of big cards)
    const sug = this._suggestRow();
    if (!this.list.length) {
      // no library yet: say so and put the Scan button right here (the same scan as Albums), instead of a "make one from your library" nobody has
      let noLib = false; try { noLib = !this.d.getLibraryTracks().length; } catch { /* */ }
      el.append(h('div', { class: 'mt-empty' },
        h('p', {}, sug ? 'No mixtapes yet. Tap “+ New”, or start from a suggestion below.' : noLib && this.d.scanMusic ? 'No mixtapes yet, and no music to put on one. Scan your music first.' : 'No mixtapes yet. Tap “+ New” to make one from your library.'),
        noLib && this.d.scanMusic ? h('button', { class: 'lib-scan mt-scan', type: 'button', onclick: async () => { try { await this.d.scanMusic(); } catch { /* cancelled */ } this.refresh(); } }, 'Scan music') : null));
      if (sug) el.append(sug);
      if (this._shelf) { this._shelf.close(); this._shelf.refresh(); }
      this._syncSwitch();
      return;
    }
    this._syncSwitch();
    const onMenu = (it) => { const m = this.byId(it.id); if (m) this._tapeMenu(m); };
    const host = h('div', { class: 'mt-tapes' });
    el.append(host);
    if (sug) el.append(sug);   // after the tapes: the crate measures what is left above it
    // the crate: the newest tape at the front, popped out; swipe to flip through, tap the popped case to play it, ⋯ (or a long
    // press) for its menu, Edit look for its Style tab; pinch out for the shelf's grid and list (src/cassette/crate.js)
    el.classList.add('mt-crate-on');
    const top = this.byId(this.sel) ? this.sel : this.list[this.list.length - 1].id;
    this.sel = top;
    this._crate = mountCrate(host, this._crateItems(), {
      focusId: top,
      onFocus: (it) => { this.sel = it.id; },
      onOpen: (it) => { const m = this.byId(it.id); if (m) this.startPlayback(m); },
      onMenu,
      onEditLook: (it) => { const m = this.byId(it.id); if (m) this.edit(m, { tab: 'style' }); },
      onZoomOut: (rung) => this.openShelf(rung),
    });
    if (this._shelf) this._shelf.refresh();
  }

  /** The crate's order: the newest tape first (at the front), the oldest at the back. */
  _crateItems() {
    return this.list.slice().reverse().map((m) => {
      const n = songCount(m);
      return { id: m.id, cfg: cassetteCfg(m), name: m.name || 'Untitled tape', length: tapeMark(m),
        meta: `${n} song${n === 1 ? '' : 's'} · ${tapeMark(m)}` };   // every tape states its length one way, as a C-length (a Long play tape the smallest that holds it, R7-12)
    });
  }

  /** The shared zoomed-out shelf (grid, small grid, list) over the Mixtapes page; picking a tape brings the crate back on it. */
  _ensureShelf() {
    if (this._shelf) return this._shelf;
    const page = this.listEl.closest('section') || this.listEl.parentNode;
    let refit = 0;
    this._shelf = mountShelf(page, {
      id: 'mixtapes', title: 'Mixtapes', bespokeLabel: 'Stack',
      beforeOpen: () => !!this.list.length && !document.querySelector('.ed-ov, .dm-sheet, .mt-menu-ov'),
      // the tapes seen by their spines: a rung of the ladder between the small grid and the list (was a second switch beside the stack, R2-09)
      extraRungs: [{ key: 'spines', label: 'Spines', before: 'list', mount: (body) => this._mountSpines(body) }],
      items: () => this._crateItems().map((it) => ({ key: it.id, title: it.name, sub: it.meta, item: it, mark: it.id === this.sel ? 'current' : null })),
      art: (it) => {
        const j = makeJacket({ cfg: it.item.cfg, name: it.item.name, length: it.item.length });
        cancelAnimationFrame(refit); refit = requestAnimationFrame(() => Cassette.refit());   // the label text fits once the tiles are in the page
        return j;
      },
      onPick: (it) => {
        this._shelf.close(); this.sel = it.key;
        if (this._crate) this._crate.focus(it.key, { animate: false });
        else this.render();   // the spines: the picked tape is the selected one
      },
      onLeave: () => { if (this._crate) this._crate.layout(); },
    });
    return this._shelf;
  }
  /** The spines rung, in the shelf's body: each tape as its spine; a tap selects it, a second tap shows the back of its case. */
  _mountSpines(body) {
    const host = h('div', { class: 'mt-shelf mt-tapes mt-spines' });
    host.classList.toggle('cs-wide', !!(this._wide && this._wide.matches));
    body.append(host);
    const items = this.list.map((m) => ({ id: m.id, cfg: cassetteCfg(m), meta: tapeMeta(m), caption: tapeCaption(m) }));
    mountLibrary(host, items, {
      selected: this.sel,
      onSelect: (it) => { if (it) this.sel = it.id; },
      onMenu: (it) => { const m = this.byId(it.id); if (m) this._tapeMenu(m); },
      onOpen: (it) => { const m = this.byId(it.id); if (m) this.back(m); },
    });
    return { destroy() { host.remove(); } };
  }

  /** Open the shelf on a rung ('grid' | 'grid-small' | 'spines' | 'list'), under the page's header. */
  openShelf(rung) {
    if (!this.list.length || document.querySelector('.ed-ov, .dm-sheet, .mt-menu-ov')) return;
    this._ensureShelf().open(rung || 'grid');
  }

  /** The per-tape menu (the ⋯ button, or a long press on a tape): play, edit, export. A bottom sheet; text nodes only. */
  _tapeMenu(m) {
    if (document.querySelector('.mt-menu-ov')) return;
    const ov = h('div', { class: 'mt-dialog mt-menu-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Tape menu' });
    let release = () => {};
    const done = () => { ov.remove(); release(); };
    const item = (label, sub, fn, cls = '') => h('button', { class: 'mt-menu-item ' + cls, type: 'button', onclick: () => { done(); fn(); } }, h('b', {}, label), sub ? h('small', {}, sub) : null);
    const sheet = h('div', { class: 'mt-menu' },
      h('div', { class: 'mt-menu-title' }, m.name || 'Untitled tape', h('small', {}, tapeCaption(m))),
      item('Play', 'Open the cassette player', () => this.startPlayback(m)),
      item('Songs and details', 'See the tracklist on the back of the case', () => this.back(m)),
      item('Edit tape', 'Change the songs, sides and title', () => this.edit(m)),
      item('Edit look', 'Cassette type, handwriting and ink', () => this.edit(m, { tab: 'style' })),
      item('Export', 'Copy this mixtape as text to back it up or share it', () => this.exportDialog(m)),
      item('Delete tape', 'Asks first. You can undo it for a few seconds', () => this.deleteTape(m.id), 'mt-menu-danger'),
      item('Cancel', '', () => {}, 'mt-menu-cancel'));
    ov.append(sheet);
    ov.addEventListener('click', (e) => { if (e.target === ov) done(); });
    document.body.append(ov);
    release = trapFocus(sheet, { initial: sheet.querySelector('button'), onEscape: done });
  }

  // ── Suggested tapes: a small dismissible row of auto-generated drafts (docs/MIXTAPES.md) ──
  get suggestEnabled() { return ls.get(SUGGEST_KEYS.enabled) !== '0'; }
  _dismissed() { try { const a = JSON.parse(ls.get(SUGGEST_KEYS.dismissed) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(-200) : []; } catch { return []; } }
  _suggestions() {
    if (!this.suggestEnabled) return [];
    // The local play history (src/radio/offline/play-history.js owns the format; this is a defensive read of
    // its blob, not an import: the radio code is only reachable through its own door, see boot-path.test.mjs).
    let history = null;
    try { const j = JSON.parse(ls.get('runout.radio.offline.history.v1') || 'null'); if (j && j.v === 1 && j.tracks && typeof j.tracks === 'object') history = j; } catch { /* no history yet */ }
    try {
      const lib = this.d.getLibraryTracks(), dismissed = this._dismissed();
      // the generators walk the whole library: recompute only when it (or the history / dismissals) changed
      const sig = `${lib.length}:${lib[0] ? lib[0].id : ''}:${lib.length ? lib[lib.length - 1].id : ''}:${history ? Object.keys(history.tracks).length : 0}:${dismissed.join(',')}`;
      if (this._sugCache && this._sugCache.sig === sig) return this._sugCache.list;
      const list = suggestTapes(lib, { history, dismissed });
      this._sugCache = { sig, list };
      return list;
    } catch { return []; }
  }
  /** Suggested tapes: ONE quiet line under the owner's own tapes. Each suggestion is a small named key (opens it as a draft in the editor);
   *  × hides the line (Settings switches it back on). */
  _suggestRow() {
    const list = this._suggestions();
    if (!list.length) return null;
    const row = h('div', { class: 'mt-sug-row' }, ...list.map((sg) => h('div', { class: 'mt-sug-chip' },
        h('button', { class: 'mt-sug-open', type: 'button', 'aria-label': `Suggested tape ${sg.name}: ${suggestionBlurb(sg)}. Opens it as a draft`, title: suggestionBlurb(sg), onclick: () => this._openSuggestion(sg) },
          ico(IC.plus, 16), h('b', {}, sg.name)))));
    fitChipRow(row);
    return h('section', { class: 'mt-sug mt-sug-line', 'aria-label': 'Suggested tapes' },
      h('span', { class: 'mt-sug-head', 'aria-hidden': 'true' }, 'Try'),
      row,
      h('button', { class: 'mt-sug-hide', type: 'button', 'aria-label': 'Hide suggested tapes', title: 'Hide suggestions (switch them back on in Settings)', onclick: () => { ls.set(SUGGEST_KEYS.enabled, '0'); this.render(); } }, ico(IC.close, 18)));
  }
  _openSuggestion(sg) {
    const m = draftToMixtape(sg, { id: newMixtapeId(Date.now(), Math.random(), this.list) });
    this.edit({ ...m, autoReverse: this.autoDefault }, { draft: true });
  }

  /** Seam (also exported as startMixtapeFrom): a NEW draft pre-filled with library tracks, opened in the editor. */
  startFrom({ trackIds, tracks, name } = {}) {
    const lib = this.d.getLibraryTracks();
    let picks = [];
    if (Array.isArray(trackIds)) {
      const byId = new Map(lib.map((t) => [t.id, t]));
      picks = trackIds.map((id) => byId.get(id)).filter(Boolean);
    } else if (Array.isArray(tracks)) picks = tracks.filter((t) => t && typeof t.title === 'string');
    const id = newMixtapeId(Date.now(), Math.random(), this.list);
    const m = { ...draftToMixtape({ id, name: name || 'x', tracks: picks, tagline: '' }, { id }), name: name || '', autoReverse: this.autoDefault };
    const skipped = picks.length - m.tracks.length;
    this.edit(m, { draft: true, notice: skipped > 0 ? `${skipped} song${skipped === 1 ? '' : 's'} did not fit on the tape and ${skipped === 1 ? 'was' : 'were'} left off.` : '' });
    return true;
  }

  // ── One-tap tapes (src/mixtape-quick.js is the model; this is the glue) ───────────────────────────────────────────────────
  _recentIds() { try { const a = JSON.parse(ls.get(KEY_RECENT_TAPES) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; } }
  _touchRecent(id) { ls.set(KEY_RECENT_TAPES, JSON.stringify([id, ...this._recentIds().filter((x) => x !== id)].slice(0, 12))); }
  /** The tapes the "Add to tape" sheet offers: recently used first, then the newest ones, at most `n`. */
  recentTapes(n = 5) {
    const out = [], seen = new Set();
    for (const id of [...this._recentIds(), ...this.list.map((m) => m.id).reverse()]) { const m = this.byId(id); if (m && !seen.has(id)) { seen.add(id); out.push(m); } if (out.length >= n) break; }
    return out;
  }
  _go(sectionFirst) { try { this.d.goMixtapes && this.d.goMixtapes(); } catch { /* */ } if (sectionFirst) sectionFirst(); }

  /**
   * ONE TAP: these library tracks become a tape (more than one when they do not fit a tape). Saved at once, with a snackbar:
   * "Tape made: <name>"  Play  Edit  Undo. Returns the tapes made ([] when nothing could be placed).
   */
  quickMake(tracks, { name = '', tagline = '' } = {}) {
    const made = tapesFromTracks(tracks, { name: name || suggestName(tracks), tagline, autoReverse: this.autoDefault, ids: () => { const id = newMixtapeId(Date.now(), Math.random(), [...this.list, ...(this._pending || [])]); (this._pending = this._pending || []).push({ id }); return id; } });
    this._pending = [];
    if (!made.tapes.length) { this.d.toast && this.d.toast('Those songs do not fit on a tape.'); return []; }
    const was = this.sel;
    for (const m of made.tapes) this.list.push(m);
    this.sel = made.tapes[made.tapes.length - 1].id;
    this._touchRecent(this.sel);
    save(this.list); this.render();
    const first = made.tapes[0], many = made.tapes.length > 1;
    const nm = noteName(first.name);   // whole, or shortened by words: the snackbar wraps it to a second line, never cuts it
    const left = made.leftOff ? ` ${made.leftOff} song${made.leftOff === 1 ? '' : 's'} did not fit.` : '';
    cardNote(many ? `${made.tapes.length} tapes made from ${made.used} songs.${left}` : `Tape made: ${nm}${/[.!?…]$/.test(nm) ? '' : '.'}${left}`, {
      ms: 10000, short: many ? `${made.tapes.length} tapes made.` : 'Tape made.',
      actions: [
        { label: 'Play', onAction: () => { this._go(); this.startPlayback(first); } },
        { label: 'Edit', onAction: () => { this._go(); this.edit(first); } },
        { label: 'Undo', onAction: () => { const ids = new Set(made.tapes.map((x) => x.id)); this.list = this.list.filter((x) => !ids.has(x.id)); this.sel = was && this.byId(was) ? was : null; save(this.list); this.render(); } },
      ],
    });
    return made.tapes;
  }

  /** ONE TAP on an album: a tape named "<Album> / <Artist>" with its songs (side A, then B). */
  makeAlbumTape(item) {
    const tracks = (item && item.tracks) || [];
    if (!tracks.length) return [];
    return this.quickMake(tracks, { name: albumTapeName(item.album || item.title || item.label, item.artist), tagline: item.artist || '' });
  }

  /** Add library tracks to the tape `id` (side A first, then B). Undo restores it. Returns { added, duplicates, skipped } or null. */
  addToTape(id, tracks) {
    const m = this.byId(id);
    if (!m) return null;
    const r = appendToTape(m, tracks);
    const i = this.list.findIndex((x) => x.id === id);
    if (r.added) { this.list[i] = r.mixtape; this._touchRecent(id); save(this.list); this.render(); }
    const nm = noteName(m.name);
    const dup = r.duplicates ? ` ${r.duplicates} already on it.` : '', over = r.skipped.length ? ` ${r.skipped.length} did not fit.` : '';
    const msg = r.added ? `Added ${r.added} song${r.added === 1 ? '' : 's'} to ${nm}.${dup}${over}` : `Nothing added to ${nm}.${dup}${over}`;
    cardNote(msg, {
      ms: 9000, short: r.added ? `Added ${r.added}.` : 'Nothing added.',
      actions: r.added ? [
        { label: 'Open', onAction: () => { this._go(); this.back(this.byId(id)); } },
        { label: 'Undo', onAction: () => { const j = this.list.findIndex((x) => x.id === id); if (j >= 0) { this.list[j] = m; save(this.list); this.render(); } } },
      ] : [],
    });
    return { added: r.added, duplicates: r.duplicates, skipped: r.skipped };
  }

  /** The "Add to tape" sheet: New tape, or one of the recent tapes. */
  chooseTape(tracks, { title = '', onDone = null } = {}) {
    if (!tracks || !tracks.length || document.querySelector('.mt-menu-ov')) return false;
    const ov = h('div', { class: 'mt-dialog mt-menu-ov', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add to tape' });
    let release = () => {};
    const done = () => { ov.remove(); release(); };
    const n = tracks.length;
    const item = (label, sub, fn, cls = '') => h('button', { class: 'mt-menu-item ' + cls, type: 'button', onclick: () => { done(); fn(); } }, h('b', {}, label), sub ? h('small', {}, sub) : null);
    const recents = this.recentTapes(5);
    const sheet = h('div', { class: 'mt-menu' },
      h('div', { class: 'mt-menu-title' }, `Add ${n === 1 ? (title || '1 song') : n + ' songs'} to a tape`, h('small', {}, recents.length ? 'Pick a tape, or start a new one' : 'You have no tapes yet')),
      item('New tape', `Make a tape named “${suggestName(tracks)}”`, () => { this.quickMake(tracks); onDone && onDone(); }),
      ...recents.map((m) => item(m.name || 'Untitled tape', tapeCaption(m), () => { this.addToTape(m.id, tracks); onDone && onDone(); })),
      item('Cancel', '', () => {}, 'mt-menu-cancel'));
    ov.append(sheet);
    ov.addEventListener('click', (e) => { if (e.target === ov) done(); });
    document.body.append(ov);
    release = trapFocus(sheet, { initial: sheet.querySelector('button'), onEscape: done });
    return true;
  }

  /** "Quick mix": one tap, a tape from the queue, else what was played lately, else 20 random songs. */
  quickMix() {
    if (!allowsGesture('button')) return [];
    const lib = this.d.getLibraryTracks();
    if (!lib.length) { this.d.toast && this.d.toast('No music to put on a tape yet. Scan your music first.'); return []; }
    let history = null;
    try { const j = JSON.parse(ls.get('runout.radio.offline.history.v1') || 'null'); if (j && j.v === 1 && j.tracks) history = j; } catch { /* no history */ }
    const byId = new Map(lib.map((t) => [t.id, t]));
    const queue = (this.d.getQueueTracks ? this.d.getQueueTracks() : []).map((x) => byId.get(x && x.id) || null).filter(Boolean);
    const recent = history ? Object.entries(history.tracks).map(([id, r]) => ({ t: byId.get(id), last: Number(r && r.last) || 0 })).filter((x) => x.t).sort((a, b) => b.last - a.last).map((x) => x.t) : [];
    const pick = quickMixPick({ queue, recent, library: lib, n: 20 });
    if (!pick.tracks.length) { this.d.toast && this.d.toast('No playable songs to put on a tape.'); return []; }
    return this.quickMake(pick.tracks, { name: quickMixName(), tagline: pick.label });
  }

  back(m) {
    openBack({ mixtape: m, onPlay: (mx, i) => this.startPlayback(mx, i), onEdit: (mx) => this.edit(mx) });
  }

  // ── Editor ─────────────────────────────────────────────────────────────────
  edit(existing, opts = {}) {
    if (!allowsGesture('editor')) return;   // device mode: the editor is frozen while locked
    openEditor({
      mixtape: existing,
      draft: !!opts.draft,
      notice: opts.notice || '',
      tab: opts.tab,
      defaultAuto: this.autoDefault,
      existing: this.list,
      getLibraryTracks: () => this.d.getLibraryTracks(),
      relink: this.d.relink ? async () => { await this.d.relink(); this.refresh(); } : null,
      scanMusic: this.d.scanMusic ? async () => { await this.d.scanMusic(); this.refresh(); } : null,
      onSave: (m) => {
        const i = this.list.findIndex((x) => x.id === m.id);
        if (i >= 0) this.list[i] = m; else this.list.push(m);
        this.sel = m.id; const ok = save(this.list); this.render();
        return ok;   // false: storage refused it; the editor stays open under the "Could not save" note
      },
      onDelete: (id) => this.deleteTape(id),
      onPlay: (m, i) => this.startPlayback(m, i),
      onExport: (m) => this.exportDialog(m),
      onDuplicate: (m) => {
        const copy = { ...m, id: newMixtapeId(Date.now(), Math.random(), this.list), name: (m.name + ' copy').slice(0, 40) };
        this.list.push(copy); this.sel = copy.id; save(this.list); this.render();
        return copy;
      },
      onAutoDefault: (on) => ls.set(KEY_AUTO_DEFAULT, on ? '1' : '0'),
    });
  }

  /** Delete a tape (the ⋯ menu and the editor share this). Asks first with the shared Hyle pop-up; a snackbar Undo then puts it back at its old place.
   *  -> Promise<boolean>: true when the tape was deleted. */
  async deleteTape(id) {
    const m0 = this.byId(id);
    if (!m0) return false;
    const name = m0.name || 'Untitled tape';
    const short = noteName(name);
    const ok = await ask({ message: `Delete the tape “${short}”?`, confirm: 'Delete tape', cancel: 'Take me back', danger: true });
    if (!ok) return false;
    const i = this.list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    const gone = this.list[i], wasSel = this.sel === id;
    this.list = this.list.filter((x) => x.id !== id); if (wasSel) this.sel = null; save(this.list); this.render();
    cardNote(`Deleted “${short}”.`, {
      action: 'Undo', ms: 9000, short: 'Tape deleted.',
      onAction: () => {
        if (this.list.some((x) => x.id === gone.id)) return;
        this.list.splice(Math.min(i, this.list.length), 0, gone); if (wasSel) this.sel = gone.id; save(this.list); this.render();
      },
    });
    return true;
  }

  // ── JSON export (plain text, verbatim) / import (paste → verbatim preview → add) ──
  exportDialog(m) {
    this._dialog('Export mixtape', (body, done) => {
      const text = serializeMixtape(m);
      body.append(
        h('div', { class: 'theme-hint' }, 'This exact text is the mixtape. Copy it to back up or share.'),
        h('pre', { class: 'theme-preview' }, text),
        h('div', { class: 'theme-foot' }, h('span'),
          h('div', { class: 'theme-foot-right' },
            h('button', { class: 'theme-btn', type: 'button', onclick: () => { try { navigator.clipboard.writeText(text); } catch { /* no clipboard */ } } }, 'Copy'),
            h('button', { class: 'theme-btn primary', type: 'button', onclick: done }, 'Close'))));
    });
  }

  importDialog() {
    if (!allowsGesture('editor')) return;
    // ONE way back, as Settings' custom-theme sheet (R4-19): on a phone the header's Back is it ("← Back" closes on the paste step, "← Edit"
    // returns from the preview), so the foot carries only the act; on a tablet or desktop the card has no header, and the foot keeps Cancel
    // on the paste step and "← Back to edit" (Hyle's back key) on the preview, never both with a second Cancel. Escape / Android Back go
    // the header's way. The layout is index.html's (.mt-imp-* in its mixtape-dialog rules).
    this._dialog('Import mixtape', (body, done) => {
      const ta = h('textarea', { class: 'mt-textarea', spellcheck: 'false', placeholder: '{ "version": 4, "name": "…", "cfg": { … }, "tape": { "length": "C60" }, "sides": { "A": [ … ], "B": [ … ] } }' });
      const step1 = h('div', { class: 'theme-step' }, ta,
        h('div', { class: 'theme-foot' }, h('span'), h('div', { class: 'theme-foot-right' },
          h('button', { class: 'theme-btn mt-imp-cancel', type: 'button', onclick: done }, 'Cancel'),
          h('button', { class: 'theme-btn primary', type: 'button', onclick: preview }, 'Preview →'))));
      const step2 = h('div', { class: 'theme-step hidden' });
      body.append(h('div', { class: 'theme-hint' }, 'Paste a mixtape JSON document (any Runout version), or the data from the standalone Mixtape Deck (its “mixtape-deck:v1” blob). You will see it back exactly as pasted before anything is added.'), step1, step2);
      const ui = this, headBack = body.querySelector('.theme-head .theme-x'), headTitle = body.querySelector('.theme-head .theme-title'), deskTitle = body.querySelector('.theme-title-desk');
      const setHead = (onPreview) => {
        if (headBack) headBack.replaceChildren(h('span', { 'aria-hidden': 'true' }, '\u2190'), onPreview ? ' Edit' : ' Back');
        if (headBack) headBack.setAttribute('aria-label', onPreview ? 'Back to edit' : 'Back');
        for (const t of [headTitle, deskTitle]) if (t) t.textContent = onPreview ? 'Check mixtape' : 'Import mixtape';
      };
      const toEdit = () => { step2.classList.add('hidden'); step1.classList.remove('hidden'); setHead(false); try { ta.focus({ preventScroll: true }); } catch { /* */ } };
      function preview() {
        const raw = ta.value; // shown byte-for-byte via textContent, never reformatted
        let n = 0;
        const r = parseImport(raw, { newId: () => newMixtapeId(Date.now() + n++, Math.random(), ui.list) });
        const add = h('button', { class: 'theme-btn primary', type: 'button', disabled: r.ok ? null : '', onclick: () => {
          if (!r.ok) return;
          for (const m of r.mixtapes) ui.list.push(m);
          save(ui.list); ui.render(); done();
        } }, 'Add');
        const pre = h('pre', { class: 'theme-preview' }); pre.textContent = raw;
        const note = r.ok && r.source === 'deck' ? ' Songs from the standalone deck are names only: add them again from your library in the editor to make them playable.' : '';
        step2.replaceChildren(pre,
          r.ok ? h('div', { class: 'theme-ok' }, `Looks good — ${r.mixtapes.length} mixtape${r.mixtapes.length === 1 ? '' : 's'}: ${r.mixtapes.slice(0, 3).map((m) => '“' + m.name + '”').join(', ')}${r.mixtapes.length > 3 ? '…' : ''}.${note}`)
               : h('div', { class: 'theme-error' }, r.error),
          h('div', { class: 'theme-foot' },
            h('button', { class: 'theme-btn mt-imp-back', type: 'button', onclick: toEdit }, '← Back to edit'),
            h('div', { class: 'theme-foot-right' }, add)));
        step1.classList.add('hidden'); step2.classList.remove('hidden'); setHead(true);
      }
      // the header's Back (and Escape / Android Back): from the preview, back to the pasted text; from the paste step, out
      return () => { if (!step2.classList.contains('hidden')) { toEdit(); return true; } return false; };
    });
  }

  _dialog(title, build) {
    if (this._dlg && this._dlg.isConnected) return;   // one dialog at a time: three quick taps on Import / Export must not stack three
    const ov = h('div', { class: 'theme-overlay mt-dialog' });
    let release = () => {}, stepBack = null;
    const done = () => { ov.remove(); release(); if (this._dlg === ov) this._dlg = null; };
    const back = () => { if (!(stepBack && stepBack())) done(); };   // a dialog with steps goes back a step first (build may return that step)
    this._dlg = ov;
    const card = h('div', { class: 'theme-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'theme-head' }, h('button', { class: 'theme-x', type: 'button', onclick: () => back() }, h('span', { 'aria-hidden': 'true' }, '\u2190'), ' Back'), h('div', { class: 'theme-title' }, title)),
      h('div', { class: 'theme-title theme-title-desk' }, title));
    ov.append(card);
    ov.addEventListener('click', (e) => { if (e.target === ov) done(); });
    const r = build(card, done);
    if (typeof r === 'function') stepBack = r;
    document.body.append(ov);
    release = trapFocus(card, { onEscape: back });
  }

  // ── Player ────────────────────────────────────────────────────────────────
  _buildPlayer() {
    this.host = h('div', { class: 'tp-host', 'data-lock-surface': '' });
    this.listHead = h('div', { class: 'tp-sides', role: 'tablist', 'aria-label': 'Tape side' });
    this.listBody = h('ol', { class: 'tp-songs' });
    this.listPanel = h('div', { class: 'tp-list hidden' }, this.listHead, this.listBody);
    this.msg = h('div', { class: 'tp-msg hidden' });
    // the app's standard header (R2-24): Back in the menu key's place, the section's name, then the header's keys. The player's look is
    // one of them; main.js adds the lyrics key and the lock key to every .page-head .page-actions at start-up (this header included), so
    // the deck keeps the same keys in the same places as every other screen. AUTO and FLIP are the deck's own keys; click sounds and
    // vibration live in Settings.
    this.backBtn = h('button', { class: 'btn-close tp-back', type: 'button', 'aria-label': 'Back to the shelf. The tape stays loaded and keeps playing', title: 'Back to the shelf: the tape stays loaded (the mini bar controls it)', onclick: () => this._closePlayer() }, ico(IC.back, 24));
    this.skinBtn = h('button', { class: 'tp-chip tp-look', type: 'button', onclick: () => this._nextLook() });
    // the now-playing block: the tape's NAME only (the owner's rule). A tap on the cassette, or Songs, reveals the song list.
    // The song under the head is still said to a screen reader (.tp-np-song is visually hidden, polite, throttled to song changes).
    this.npTape = h('div', { class: 'tp-np-tape' });
    this.npSide = h('div', { class: 'tp-np-side' });
    this.npSong = h('div', { class: 'tp-np-song tp-sr', 'aria-live': 'polite' });
    this.songsBtn = h('button', { class: 'tp-songs-btn', type: 'button', 'aria-expanded': 'false', title: 'Show the songs on this tape', onclick: () => this._toggleList() }, ico(IC.list), h('span', {}, 'Songs'));
    this.np = h('div', { class: 'tp-np' },
      h('div', { class: 'tp-np-main' }, h('div', { class: 'tp-np-text' }, this.npTape, this.npSide, this.npSong), this.songsBtn),
      this.msg);
    this.top = h('header', { class: 'page-head tp-head tp-top' },
      this.backBtn, h('h2', { class: 'page-title tp-title' }, 'Mixtapes'), h('div', { class: 'page-actions' }, this.skinBtn));
    // landscape: the Pocket shell's key rail stands in its own slot beside the window, under the tape's name (R5-06; players.js setSplit)
    this.railSlot = h('div', { class: 'tp-rail' });
    this.root = h('div', { class: 'tp hidden', role: 'dialog', 'aria-label': 'Mixtape player', 'data-skin': this.skin }, this.top, this.host, this.np, this.railSlot, this.listPanel);
    this._landMq = typeof matchMedia === 'function' ? matchMedia('(orientation: landscape) and (max-height: 600px)') : null;
    if (this._landMq && this._landMq.addEventListener) this._landMq.addEventListener('change', () => this._applySplit());
    this._syncToggles();
    document.body.append(this.root);
  }

  _toggleList() { this.listPanel.classList.toggle('hidden'); if (!this.listPanel.classList.contains('hidden')) this._placeList(); this._syncSongsBtn(); }
  /** Portrait: the song list opens above the now-playing block (the Songs button stays reachable to close it); landscape: over the lower part of the right column, clear of the lock key. */
  _placeList() {
    const st = this.listPanel.style, r = this.np.getBoundingClientRect(), land = r.left > innerWidth * 0.25;
    st.maxHeight = ''; st.top = ''; st.bottom = ''; st.left = ''; st.right = '';
    if (land) { st.left = r.left + 'px'; st.right = '76px'; st.top = Math.round(r.top + 96) + 'px'; st.bottom = '10px'; st.maxHeight = 'none'; }
    else st.bottom = Math.round(innerHeight - r.top + 6) + 'px';
  }
  _syncSongsBtn() { this.songsBtn.setAttribute('aria-expanded', String(!this.listPanel.classList.contains('hidden'))); }
  _syncToggles() {
    this.skinBtn.replaceChildren(ico(IC.look, 22));
    this.skinBtn.setAttribute('aria-label', `Player look: ${SKINS[this.skin].name}. Tap for the next look`);
    this.skinBtn.title = `Look: ${SKINS[this.skin].name} (tap for the next look)`;
    this.root && this.root.setAttribute('data-skin', this.skin);
  }

  /** The now-playing block: the tape's name and the side in the deck. The song itself is only spoken (screen readers), never shown. */
  _updateNow(force) {
    const p = this.play; if (!p) return;
    const now = performance.now();
    if (!force && now - (this._npAt || 0) < 200) return;
    this._npAt = now;
    const side = p.tp.side, refs = p.mix.sides[side];
    const cur = p.idx >= 0 ? sideOfFlat(p.mix, p.idx) : null;
    const onSide = !!cur && cur.side === side;
    const i = onSide ? cur.index : Math.max(0, Math.min(refs.length - 1, (p.tp.pos[side] && p.tp.pos[side].index) || 0));
    const name = p.mix.name || 'Untitled tape';
    if (this.npTape.textContent !== name) this.npTape.textContent = name;
    const sideTxt = `Side ${side}`;
    if (this.npSide.textContent !== sideTxt) this.npSide.textContent = sideTxt;
    const r = refs[i];
    const said = r ? `Now playing ${r.title}${r.artist ? ' by ' + r.artist : ''}, side ${side}, song ${i + 1} of ${refs.length}` : `Nothing on side ${side}`;
    if (this.npSong.textContent !== said) this.npSong.textContent = said;
    this._syncSongsBtn();
  }

  _buzz(ms) { buzz(ms, { enabled: this.haptics }); }

  /** A short soft key click (off unless Settings > Playback > Click sounds on tape keys is on). A tiny noise burst; never throws. */
  _click() {
    if (!this.clicks) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ac = this._ac || (this._ac = new AC());
      if (ac.state === 'suspended') ac.resume?.();
      const n = Math.floor(ac.sampleRate * 0.012), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
      const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      f.type = 'bandpass'; f.frequency.value = 1800; g.gain.value = 0.22;
      src.buffer = buf; src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
    } catch { /* no audio */ }
  }

  /** The header's look key: the next look, named in a passing note (the key itself is an icon, like the header's other keys). */
  _nextLook() {
    this._setSkin(SKIN_IDS[(SKIN_IDS.indexOf(this.skin) + 1) % SKIN_IDS.length]);
    try { this.d.toast && this.d.toast(`Look: ${SKINS[this.skin].name}`); } catch { /* no note */ }
  }

  _setSkin(id) {
    if (id === this.skin && this.pl) return;
    this.skin = id; ls.set(KEY_SKIN, id);
    this._syncToggles();
    if (!this.root.classList.contains('hidden')) this._mountSkin();
  }

  _mountSkin() {
    if (this.pl) this.pl.destroy();
    const sk = SKINS[this.skin];
    this.host.style.setProperty('--ar', String(sk.W / sk.H));
    const pl = this.pl = mountPlayer(this.host, { player: this.skin });
    pl.on('toggle', () => this._toggle()).on('stop', () => this._stop()).on('eject', () => this._eject())
      .on('next', () => this._step(1)).on('prev', () => this._step(-1)).on('skip', (s) => this._skip(s))
      .on('hold', (dir) => this._windStart(dir)).on('release', () => this._windEnd())
      .on('spinStart', (dir) => this._spinStart(dir)).on('spin', (o) => this._spin(o)).on('spinEnd', () => this._windEnd())
      .on('auto', (on) => this._setAuto(on)).on('flip', () => this._flipKey())
      .on('tap', () => this._toggleList());
    const p = this.play;
    if (p) {
      this._pushState(0, 0, performance.now(), true);
      pl.update({ side: p.tp.side, auto: p.tp.auto, msg: deckMessage(p.tp) });
      pl.insert(cassetteCfg(p.mix, { side: p.tp.side }));
    }
    this._applySplit();
  }

  /** A short landscape phone: the shell comes apart so the window (and its reels) takes the screen's height and the keys stand beside it,
   *  under the tape's name (R5-06). Portrait, and the looks that cannot split, keep the whole shell. */
  _applySplit() {
    const pl = this.pl;
    const on = !!(pl && pl.canSplit && this._landMq && this._landMq.matches);
    if (pl && pl.canSplit) pl.setSplit(on);
    if (pl) this.host.style.setProperty('--ar', String(pl.aspect || (SKINS[this.skin].W / SKINS[this.skin].H)));
    if (on && pl.rail) this.railSlot.replaceChildren(pl.rail); else this.railSlot.replaceChildren();
    if (on) this.root.dataset.split = '1'; else delete this.root.dataset.split;
  }

  /** The deck's eject key: stop the tape, then leave. (Back keeps the tape loaded and playing; the two used to do the same thing.) */
  _eject() {
    const p = this.play;
    if (p && !p.ended && p.tp && (p.tp.phase === 'playing' || p.tp.phase === 'flip')) this._dispatch({ type: 'stop' });
    this._closePlayer();
  }

  _closePlayer() {
    this.root.classList.add('hidden');
    this._windCancel();
    clearTimeout(this._msgTimer);
    const p = this.play;
    // Closing the player leaves a paused tape paused (the mini bar can resume it); it used to restart the record behind the user's back.
    if (this.pl) { this.pl.destroy(); this.pl = null; }
    noteScreenChanged();   // a note shown over the deck ends with it, so it never lands on the shelf's keys underneath
  }
  /** Is the cassette player on screen? (a paused tape with the player closed stays on the mini bar) */
  get playerOpen() { return !!this.pl && !this.root.classList.contains('hidden'); }

  async startPlayback(m, startIndex = 0) {
    closeBack();
    this.releaseEngine();   // a tape already in the deck is ended cleanly (mini bar, engine owner) before the new one is mounted
    const resolved = resolveTracks(m, this.d.getLibraryTracks());
    const files = resolved.map((t) => (t && t.file ? t.file : null));
    const relink = resolved.map((t) => !!(t && !t.file));   // known to the library, file not linked yet
    // real durations beat the hints; a freshly learned one is written back (and may be saved) below
    m = withDurations(m, resolved);
    const durations = m.tracks.map((r, i) => (resolved[i] && resolved[i].durationSec) || cleanDur(r.dur) || null);
    this._dropQueued();
    this._windCancel();
    if (this.play && this.play.paused) this.d.setPaused?.(false);
    const nA = m.sides.A.length;
    const start = Math.max(0, Math.min(m.tracks.length - 1, startIndex | 0));
    const startSide = m.tracks.length && start >= nA ? 'B' : 'A';   // an empty tape stays on Side A (nA = 0 would otherwise read as "past side A")
    const playableIn = (lo, hi) => files.slice(lo, hi).filter(Boolean).length;
    let tp = createTransport({ side: startSide, auto: m.autoReverse, nA: playableIn(0, nA), nB: playableIn(nA, files.length) });
    tp = { ...tp, pos: { ...tp.pos, [startSide]: { index: startSide === 'B' ? start - nA : start, frac: 0 } } };
    this.play = { mix: m, files, relink, durs: durations, sideDurs: null, idx: -1, loading: false, ended: false, tok: 0,
      paused: false, wind: null, held: false, T: 0, lastT: 0, lastIdx: -1, learned: -1, tp, viewSide: startSide, lastProgAt: 0,
      q: createQueue({ playable: files.map(Boolean), durations }) };
    this._sideDurations();
    this.sel = m.id;
    this.d.closeLibrary();
    this.root.classList.remove('hidden');
    this.listPanel.classList.add('hidden');
    this._msgOverride = null; this._flipHold = null;
    this._mountSkin();
    this._fillList();
    this._applyRunMode(runMode(tp));
    if (!tp.n.A && !tp.n.B) {
      this._showMsg(!m.tracks.length
        ? 'This tape has no songs yet. Add some in the editor, then play it.'
        : relink.some(Boolean)
        ? 'This tape’s tracks are remembered but need re-linking to your music folder.'
        : 'None of this tape’s tracks are in the library right now. Scan your music (Scan phone on Android), then play again.',
      relink.some(Boolean));
      // nothing to play: this tape must not hold the engine (engineOwner() would say 'mixtape' forever: album audio stopped, Play dead, mini bar "playing")
      this.play.ended = true; this.play.released = true;
      return;
    }
    this.msg.classList.add('hidden');
    // if the requested side has nothing playable, begin on the other one
    if (!tp.n[startSide]) this._dispatch({ type: 'flip' });
    this._dispatch({ type: 'play' });
  }

  /** Per-side durations with unknowns filled by the side's mean, so a side's tape is always time-weighted. */
  _sideDurations() {
    const p = this.play, nA = p.mix.sides.A.length;
    p.sideDurs = { A: fillDurations(p.durs.slice(0, nA)), B: fillDurations(p.durs.slice(nA)) };
  }
  _nSide(side) { return this.play.mix.sides[side].length; }

  _showMsg(text, withRelink) {
    this.msg.replaceChildren(text);
    if (withRelink && this.d.relink) {
      this.msg.append(' ', h('button', { class: 'sort-chip relink-btn', type: 'button', onclick: async () => {
        await this.d.relink();
        const p = this.play; if (p) this.startPlayback(p.mix);
      } }, 'Re-link…'));
    }
    this.msg.classList.remove('hidden');
  }

  /** The tracklist behind a tap on the cassette: the CURRENT SIDE's songs, the other side one tap away. */
  _fillList() {
    const p = this.play;
    if (!p) return;
    const view = p.viewSide || p.tp.side;
    this.listHead.replaceChildren(...['A', 'B'].map((sd) => h('button', {
      class: 'tp-side' + (sd === view ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(sd === view),
      onclick: (e) => { e.stopPropagation(); p.viewSide = sd; this._fillList(); },
    }, `Side ${sd}`, h('small', {}, ` ${p.mix.sides[sd].length}`), sd === p.tp.side ? h('i', { class: 'tp-in', title: 'In the deck' }, ' ●') : null)));
    const off = flatIndex(p.mix, view, 0);
    this.listBody.replaceChildren(...p.mix.sides[view].map((t, i) => {
      const f = off + i;
      return h('li', {
        class: (f === p.idx ? 'now ' : '') + (p.files[f] ? '' : 'missing'),
        onclick: (e) => { e.stopPropagation(); if (p.files[f]) { this.listPanel.classList.add('hidden'); this._jumpTo(f); } },
      }, t.title, h('small', {}, ` ${t.artist}`), p.relink[f] ? h('small', { class: 'relink' }, ' · needs re-link') : null);
    }));
    if (!p.mix.sides[view].length) this.listBody.append(h('li', { class: 'missing' }, 'Nothing on this side'));
    this._updateNow(true);
  }

  // ── Transport: the pure state machine (src/cassette/transport.js) decides, this performs ──
  _dispatch(ev) {
    const p = this.play; if (!p) return [];
    const r = tpReduce(p.tp, ev);
    p.tp = r.state;
    if (p.tp.phase === 'flip' || p.tp.phase === 'end') p.ended = true;
    for (const a of r.actions) this._act(a);
    if (this.pl) this.pl.update({ side: p.tp.side, auto: p.tp.auto, msg: this._msgOverride != null ? this._msgOverride : deckMessage(p.tp) });
    this._syncToggles(); this._updateNow(true);
    return r.actions;
  }

  _act(a) {
    const p = this.play;
    switch (a.type) {
      case 'start': {
        const side = a.side, lo = flatIndex(p.mix, side, 0), hi = lo + this._nSide(side);
        let i = -1;
        for (let k = lo + a.index; k < hi; k++) if (p.files[k]) { i = k; break; }
        if (i < 0) for (let k = lo; k < hi; k++) if (p.files[k]) { i = k; break; }
        if (i < 0) return;
        p.viewSide = side;
        p.paused = false; this.d.setPaused?.(false);
        this._applyRunMode(runMode(p.tp));
        Promise.resolve(this._goto(i, i === lo + a.index ? a.frac : 0)).catch((err) => { try { console.warn('tape start failed', err); } catch { /* */ } });
        break;
      }
      case 'resume': p.paused = false; this.d.setPaused?.(false); break;
      case 'pause': case 'stopPlayback': if (!p.paused) { p.paused = true; this.d.setPaused?.(true); } break;
      case 'flipAnim': this._flipView(a.to, a.reason); break;
      case 'queueMode': this._applyRunMode(a.playable); break;
      case 'notice': this._flash(a.text); break;
      case 'persistAuto': this._persistAuto(a.on); break;
      default: break;
    }
  }

  /** Which songs the gapless run may cover: 'both' (AUTO on side A: A then B as one run), or one side. */
  _applyRunMode(mode) {
    const p = this.play; if (!p) return;
    const nA = p.mix.sides.A.length;
    const playable = p.files.map((f, i) => !!f && (mode === 'both' || (mode === 'A' ? i < nA : i >= nA)));
    if (p.q.playable.length === playable.length && p.q.playable.every((v, i) => v === playable[i])) return;
    this._dropQueued();
    p.q = { ...p.q, playable, phase: 'idle', next: -1, nextBytes: 0, cold: false };
  }
  _inRun(i) { const p = this.play; return !!p.q.playable[i]; }

  /** Flip the picture: the cassette turns over (3D), the label shows the new side, the reels start that side's own tape. */
  _flipView(to, reason) {
    const p = this.play; if (!p) return;
    p.viewSide = to;
    this._buzz(reason === 'auto' ? [14, 40, 14] : 22); this._click();
    this._fillList();
    if (!this.pl) return;
    this._flipHold = { prog: this._st.progress };             // the old side's reels stay put until the cassette is edge-on
    clearTimeout(this._flipTimer);
    this._flipTimer = setTimeout(() => { this._flipHold = null; }, 175);
    const startP = p.tp.pos[to] ? tapeProgress(p.tp.pos[to].index, this._nSide(to), p.tp.pos[to].frac, p.sideDurs[to]) : 0;
    this.pl.flipTo(cassetteCfg(p.mix, { side: to }), reason === 'auto' ? 0 : startP);
  }

  _flash(text) {
    if (!this.play || !this.pl) return;
    this._msgOverride = text;
    clearTimeout(this._msgTimer);
    this._msgTimer = setTimeout(() => { this._msgOverride = null; }, 1600);
  }

  _persistAuto(on) {
    ls.set(KEY_AUTO_DEFAULT, on ? '1' : '0');
    const p = this.play; if (!p) return;
    p.mix = withAutoReverse(p.mix, on);
    const i = this.list.findIndex((x) => x.id === p.mix.id);
    if (i >= 0) { this.list[i] = withAutoReverse(this.list[i], on); save(this.list); }
  }

  _setAuto(on) { this._buzz(18); this._click(); this._dispatch({ type: 'setAuto', on: !!on }); }
  _flipKey() { this._buzz(10); this._dispatch({ type: 'flip' }); }

  _toggle() { this._dispatch({ type: 'toggle' }); }
  _stop() {
    const p = this.play; if (!p) return;
    const was = p.tp.phase;
    this._dispatch({ type: 'stop' });
    if (was !== 'playing' && was !== 'flip') this._rewindSide();   // second press: wind back to the top, ready to play
  }
  /** Top of the current side, braked. */
  _rewindSide() {
    const p = this.play;
    const side = p.tp.side, lo = flatIndex(p.mix, side, 0), hi = lo + this._nSide(side);
    p.ended = false;
    if (!p.paused) { p.paused = true; this.d.setPaused?.(true); }
    for (let k = lo; k < hi; k++) if (p.files[k]) { this._goto(k); break; }
  }

  /** Public: another source (the user's own album track) took the engine. End the tape session without touching the engine, so the mini bar,
   *  the Booth and the shell stop calling it "playing". */
  releaseEngine() {
    const p = this.play; if (!p || p.ended || p.released) return;
    this._windCancel(); clearTimeout(this._msgTimer);
    const wasPaused = p.paused;
    p.ended = true; p.released = true; p.tok++; p.nextTrack = null; p.paused = false;   // `released`: tick() leaves the engine alone from now on
    if (wasPaused) this.d.setPaused?.(false);   // the pause braked the platter: lift it, or the album that replaces the tape starts silent and stuck
    this.d.dropNext?.();
    if (this.pl) { this.pl.destroy(); this.pl = null; }
    this.root.classList.add('hidden');
  }

  /** Public: the mini bar's Play / Pause for the tape on the player. */
  togglePlayback() { return this._toggle(); }

  /** Public: the mini bar's Next. Skips to the following song (flipping to side B when needed); no-op past the last. */
  nextSong() { const p = this.play; if (p) this._jumpTo(p.idx + 1); }

  /** Public: the media-button / notification Previous. Skips to the song before; no-op before the first. */
  prevSong() { const p = this.play; if (p) this._jumpTo(p.idx - 1); }

  /** Jump to a song by flat index, flipping to its side first when it is on the other one. */
  _jumpTo(flat) {
    const p = this.play; if (!p || p.loading || !p.files[flat]) return;
    const { side, index } = sideOfFlat(p.mix, flat);
    if (side !== p.tp.side) {
      this._dispatch({ type: 'flip' });
      p.tp = { ...p.tp, pos: { ...p.tp.pos, [side]: { index, frac: 0 } } };
    } else p.tp = { ...p.tp, pos: { ...p.tp.pos, [side]: { index, frac: 0 } } };
    p.ended = false;
    this._dispatch({ type: 'play' });
    if (p.idx !== flat) this._goto(flat, 0, { manual: true });
  }

  _playable(from, dir) {
    const p = this.play;
    for (let i = from; i >= 0 && i < p.files.length; i += dir) if (p.files[i] && this._inRun(i)) return i;
    return -1;
  }
  _step(dir) {
    const p = this.play; if (!p || p.loading) return;
    if (dir < 0 && p.lastT > 2 && p.idx >= 0) { this.d.seekFrac?.(0); return; }   // like a deck: restart first
    const i = this._playable(p.idx + dir, dir);
    if (i >= 0) this._goto(i, 0, { manual: true }); else if (dir < 0) this.d.seekFrac?.(0);
    this._buzz(10);
  }
  _skip(sec) {
    const p = this.play; if (!p || p.loading || p.idx < 0) return;
    const T = p.T, t = p.lastT + sec;
    if (T > 0 && t >= 0 && t < T - 1) { this.d.seekFrac?.(t / T); return; }
    this._step(sec > 0 ? 1 : -1);
  }

  // ── Wind: hold left = rewind, right = fast-forward — on the CURRENT SIDE's own tape ─────────
  // The reels spin and the pack radii change as the tape runs past; the music bus is silent
  // meanwhile. On release the side's tape position is resolved to (track, time) and the real
  // playback seeks there. Rewinding past the start of the side stops; winding off the end is the
  // end of the side (auto-reverse or "flip tape", per the transport).
  _windStart(dir) {
    const p = this.play; if (!p || p.idx < 0 || p.loading || p.tp.phase === 'flip' || p.tp.phase === 'end') return;
    this._windCancel(true);
    const cur = this._progressNow();
    p.wind = { dir, p: cur, t0: performance.now(), mul: WIND_SLOW, track: p.idx, time: p.lastT, lastLoc: 0 };
    p.held = true;
    this.d.muteBus?.(true);
    this._buzz(14);
  }
  _windEnd() { const p = this.play; if (p) p.held = false; }
  // ── Spin: a finger round either reel winds by the ANGLE turned (counter-clockwise = forward), the rate following the finger
  // (reels-physics.js spinTapeSeconds, capped at the hold-wind's top speed). A hold that turns into a circle becomes a spin and keeps
  // the tape position it reached. Release commits like a wind (no minimum: the finger decided how far).
  _spinStart(dir) {
    const p = this.play; if (!p || p.idx < 0 || p.loading || p.tp.phase === 'flip' || p.tp.phase === 'end' || !allowsGesture('wind-hold')) return;
    if (!p.wind) this._windStart(dir);
    const w = p.wind; if (!w) return;
    w.spin = true; w.spinMul = 0; w.spinAt = performance.now(); p.held = true;
  }
  _spin({ dTheta, dt } = {}) {
    const p = this.play, w = p && p.wind;
    if (!w || !w.spin) return;
    const side = p.tp.side, tapeSec = estimateTapeSeconds(p.sideDurs[side], this._nSide(side));
    const next = spinProgress(w.p, dTheta, dt, tapeSec), sec = (next - w.p) * tapeSec;
    if (!sec) return;
    w.p = next;
    w.dir = sec > 0 ? 1 : -1;
    w.spinMul = dt > 0 ? sec / dt : 0; w.spinAt = performance.now();   // the reels' drawn speed: tape seconds per second
  }
  _windCancel(keepMute) {
    const p = this.play;
    if (!p || !p.wind) return;
    p.wind = null; p.held = false;
    if (!keepMute) this.d.muteBus?.(false);
  }
  _windCommit(edge) {
    const p = this.play, w = p.wind;
    p.wind = null; p.held = false;
    const side = p.tp.side, lo = flatIndex(p.mix, side, 0), n = this._nSide(side);
    if (edge === 'start') {
      this.d.muteBus?.(false);
      this._dispatch({ type: 'windEdge', edge: 'start' });
      this._rewindSide();
      return;
    }
    if (edge === 'end') {
      this.d.muteBus?.(false);
      this._dispatch({ type: 'windEdge', edge: 'end' });
      return;
    }
    const loc = locateTape(w.p, n, p.sideDurs[side]);
    let i = lo + loc.index;
    if (!p.files[i]) {
      let j = -1;
      for (let k = i; k >= lo && k < lo + n; k += w.dir) if (p.files[k]) { j = k; break; }
      if (j < 0) for (let k = i; k >= lo && k < lo + n; k -= w.dir) if (p.files[k]) { j = k; break; }
      i = j; loc.frac = w.dir > 0 ? 0 : 0.99;
    }
    if (i < 0) { this.d.muteBus?.(false); return; }
    const frac = Math.max(0, Math.min(0.985, loc.frac));
    this._dispatch({ type: 'seek', index: i - lo, frac });
    if (i === p.idx) { this.d.seekFrac?.(frac); this.d.muteBus?.(false); }
    else this._goto(i, frac, { manual: true }).then(() => this.d.muteBus?.(false));
  }

  /** Whole-SIDE tape progress (each side is its own tape: B's is not a mirror of A's). */
  _progressNow() {
    const p = this.play;
    if (!p) return 0;
    if (p.wind) return p.wind.p;
    if (this._flipHold) return this._flipHold.prog;
    if (p.idx < 0) return 0;
    const side = p.tp.side, { side: isd, index } = sideOfFlat(p.mix, p.idx);
    if (isd !== side) { const q = p.tp.pos[side]; return tapeProgress(q.index, this._nSide(side), q.frac, p.sideDurs[side]); }   // flipped, not started yet
    const frac = p.ended ? 1 : (p.T > 0 ? p.lastT / p.T : 0);
    return tapeProgress(index, this._nSide(side), frac, p.sideDurs[side]);
  }

  /** Start song `i` (flat index). If it cannot be decoded, a song the listener picked (opts.manual: a row, Next / Previous, a scrub across songs) is tried
   *  alone, as albums do (main.js jumpTo, R6-03): the tape stays on the song that is still loaded and says so. Otherwise (the tape starting, the run going
   *  on) the next playable song in the direction of travel is tried; with none left a natural advance ends the side and any other start falls back to the
   *  song that is still loaded, so the index shown is always the one that is audible. */
  async _goto(i, frac = 0, opts = {}) {
    const p = this.play;
    if (!p || !p.files[i]) return;
    const prev = p.idx, dir = opts.dir || (i >= prev ? 1 : -1);
    p.idx = i; p.loading = true; p.ended = false;
    this._fillList();
    // Tell the queue first: jumping to the track it already decoded joins it
    // with no re-decode; any other jump discards the queued deck.
    const acts = this._q({ type: 'start', index: i });
    if (acts.some((a) => a.type === 'join') && p.nextTrack && p.nextTrack.index === i) {
      this._applyJoin(i, 0.02);
      p.loading = false;
      if (frac > 0) this.d.seekFrac?.(frac);
      return;
    }
    p.tok++; p.nextTrack = null; this.d.dropNext?.();
    const gtok = p.gtok = (p.gtok || 0) + 1;
    const stale = () => this.play !== p || p.released || p.gtok !== gtok;
    let k = i;
    for (;;) {
      try {
        const tr = await this.d.playFile(p.files[k]);
        if (stale()) return;
        if (tr && tr.frames) p.q = { ...p.q, curBytes: tr.frames * (tr.nch || (tr.channels ? tr.channels.length : 2)) * 4 };
        if (frac > 0 && k === i) this.d.seekFrac?.(frac);
        break;
      } catch (e) {
        if (stale() || (e && e.message === 'superseded')) return;
        this.msg.textContent = 'Could not play “' + (p.mix.tracks[k] ? p.mix.tracks[k].title : 'that song') + '”.'; this.msg.classList.remove('hidden');
        p.files[k] = null; p.q = { ...p.q, playable: p.q.playable.map((v, j) => (j === k ? false : v)) };   // never offered again this session
        const name = (j) => (p.mix.tracks[j] ? p.mix.tracks[j].title : 'that song');
        if (opts.manual) {   // the listener's own pick: nothing else starts; the loaded song stays, and the note says which one that is
          p.idx = prev; p.loading = false; this._fillList();
          if (prev >= 0 && p.files[prev]) this.msg.textContent = 'Could not play “' + name(k) + '”. Still on “' + name(prev) + '”.';
          return;
        }
        const nxt = this._playable(k + dir, dir);
        if (nxt >= 0) { k = nxt; p.idx = k; this._fillList(); continue; }
        if (opts.natural) { p.loading = false; p.ended = true; this._dispatch({ type: 'sideEnd' }); return; }   // the run is over: nothing is audible, nothing claims to play
        p.idx = prev; p.loading = false; this._fillList(); return;                                                // a manual jump: stay on the song that is still loaded
      }
    }
    p.loading = false;
  }

  // ── Gapless queue host (policy in queue.js; engine hooks in audio-engine.js) ──
  get _gapless() { return !!(this.d.decodeNext && this.d.prepareNext && this.d.joinNext && this.d.adoptTrack); }

  /** Feed an event to the pure queue; run the actions it returns. */
  _q(ev) {
    const p = this.play;
    if (!p) return [];
    const { state, actions } = queueReduce(p.q, ev);
    p.q = state;
    for (const a of actions) {
      if (ev.type === 'start') continue; // _goto handles start's actions itself
      if (a.type === 'preload') this._preload(a.index);
      else if (a.type === 'join') this._applyJoin(a.index, a.fadeSec);
      else if (a.type === 'cold') this._goto(a.index, 0, { natural: true, dir: 1 });
      else if (a.type === 'end') { p.ended = true; this._dispatch({ type: 'sideEnd' }); }
      else if (a.type === 'drop-next') { p.tok++; p.nextTrack = null; this.d.dropNext?.(); }
    }
    return actions;
  }

  async _preload(index) {
    const p = this.play;
    const tok = ++p.tok;
    try {
      const tr = await this.d.decodeNext(p.files[index]);
      if (this.play !== p || p.tok !== tok) return;   // user jumped / new tape: discard
      await this.d.prepareNext(tr);                   // engine copies the PCM...
      const bytes = tr.frames * (tr.channels ? tr.channels.length : 2) * 4;
      tr.channels = null;                             // ...so drop ours: bounded memory
      if (this.play !== p || p.tok !== tok) { this.d.dropNext?.(); return; }
      p.nextTrack = { index, tr };
      this._q({ type: 'preloaded', index, bytes });
    } catch {
      if (this.play === p && p.tok === tok) this._q({ type: 'preloadFailed', index });
    }
  }

  _applyJoin(index, fadeSec) {
    const p = this.play;
    const nt = p && p.nextTrack;
    if (!nt || nt.index !== index || !this.d.joinNext(fadeSec)) {
      // Nothing usable queued after all: fall back to a plain cold load.
      this._dropQueued();
      if (p) { p.q = createQueue({ playable: p.q.playable, durations: p.q.durations }); this._goto(index); }
      return;
    }
    p.nextTrack = null;
    p.idx = index;
    this.d.adoptTrack(nt.tr);
    this._q({ type: 'joined' });
    this._fillList();
  }

  _dropQueued() {
    if (this.play) { this.play.tok++; this.play.nextTrack = null; }
    this.d.dropNext?.();
  }

  _pushState(t, level, now, force) {
    const p = this.play, s = this._st;
    s.playing = !!p && !p.paused && !p.ended && !p.loading && p.idx >= 0;
    s.winding = !!(p && p.wind);
    s.progress = this._progressNow();
    s.time = p && p.wind ? p.wind.time || 0 : t;
    s.level = level;
    if (p) { s.side = p.tp.side; s.auto = p.tp.auto; s.msg = this._msgOverride != null ? this._msgOverride : deckMessage(p.tp); }
    if (this.pl) this.pl.update(s);
    this._updateNow(!!force);
  }

  /** A real duration is known (decoded): write it onto the tape's ref (and save), so caps use the truth from now on. */
  _learn(p) {
    if (p.learned === p.idx || !(p.T > 0.5)) return;
    p.learned = p.idx;
    const next = withRefDuration(p.mix, p.idx, p.T);
    p.durs[p.idx] = p.T;
    this._sideDurations();
    if (next === p.mix) return;
    p.mix = next;
    const i = this.list.findIndex((x) => x.id === next.id);
    if (i >= 0) { this.list[i] = withRefDuration(this.list[i], p.idx, p.T); save(this.list); }
  }

  /** Called every frame by main.js with the live playback state. */
  tick(t, T, rate, dt) {
    const p = this.play;
    if (!p || p.released) return;
    p.lastT = t; p.T = T;
    if (p.idx !== p.lastIdx) {
      p.lastIdx = p.idx; if (p.wind) p.wind.track = p.idx;
      if (p.idx >= 0) { const { side, index } = sideOfFlat(p.mix, p.idx); this._dispatch({ type: 'changed', side, index }); }
    }
    if (!p.loading && p.idx >= 0) this._learn(p);
    if (!p.loading && p.idx >= 0 && !p.wind) {
      if (this._gapless) {
        // Bounded-memory gapless advance: preload the next track ahead of the runout, join at it.
        if (p.q.cur !== p.idx) p.q = { ...p.q, cur: p.idx };
        this._q({ type: 'tick', t, T, rate });
      } else if (!p.ended && T > 0.5 && t >= T - 0.05) {
        // No engine hooks: plain load-at-the-runout (a short gap).
        const next = this._playable(p.idx + 1, 1);
        if (next >= 0) this._goto(next, 0, { natural: true, dir: 1 }); else { p.ended = true; this._dispatch({ type: 'sideEnd' }); }
      }
      if (p.tp.phase === 'playing') {
        const nowMs = performance.now();
        if (nowMs - p.lastProgAt > 250) {            // the side's own tape position, remembered for a later flip back
          p.lastProgAt = nowMs;
          const { side, index } = sideOfFlat(p.mix, p.idx);
          if (side === p.tp.side) this._dispatch({ type: 'progress', index, frac: T > 0 ? t / T : 0 });
        }
      }
    }
    if (this.root.classList.contains('hidden') || !this.pl) return;   // nothing visible: no per-frame work
    const now = performance.now();
    let mul = p.ended || p.loading ? 0 : rate;
    const w = p.wind;
    if (w) {
      const held = now - w.t0, side = p.tp.side, n = this._nSide(side);
      if (w.spin) mul = now - (w.spinAt || 0) > SPIN.IDLE_S * 1000 ? 0 : (w.spinMul || 0);   // the finger moves the tape (_spin): the reels show its rate
      else {
        w.mul = WIND_SLOW + (WIND_FAST - WIND_SLOW) * Math.min(1, held / WIND_RAMP_MS);
        const tapeSec = estimateTapeSeconds(p.sideDurs[side], n);
        w.p = Math.max(0, Math.min(1, w.p + w.dir * w.mul * dt / tapeSec));
        mul = w.dir * w.mul;
      }
      const edge = w.dir > 0 && w.p >= 1 ? 'end' : (w.dir < 0 && w.p <= 0 ? 'start' : null);
      if (edge || (!p.held && (w.spin || held >= WIND_MIN_MS))) { this._windCommit(edge); mul = 0; }
      else if (now - (w.lastLoc || 0) > 120) {            // track number / time readout, ~8x a second
        w.lastLoc = now;
        const loc = locateTape(w.p, n, p.sideDurs[side]);
        w.time = loc.frac * (p.sideDurs[side][loc.index] || 0);
        const flat = flatIndex(p.mix, side, loc.index);
        if (flat !== w.track) { w.track = flat; this._buzz(8); }
      }
    }
    const level = this.d.levelAt ? this.d.levelAt(t, T) : 0;
    this._pushState(t, level, now, false);
    this.pl.frame(this._st.progress, this._aodOutline ? 0 : mul, dt, now);   // AOD: the reels stay frozen (the time, side and title still update)
  }
}
