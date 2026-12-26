// sections.js — the section registry, ordering and persistence of the last-visited section. Pure (storage is injected).

// ── THE NAME OF THE DJ / FX SECTION ─────────────────────────────────────────────────────────────────────────────────────
// 'Booth' is a working name (a DJ booth); the owner has not approved it. Rename it HERE, nowhere else: the drawer, the page
// title, the walkthrough and the now-playing bar all read this constant.
export const BOOTH_LABEL = 'Booth';

// ── ONE NAME PER PLACE (R2-11) ──────────────────────────────────────────────────────────────────────────────────────────────
// Library = the home, the three stacks. Records = the records stack and everything it opens (carousel, card file, grid, list, the header
// key that opens them). Turntable = the player that records and CDs play on (the 'albums' section; a CD shows the CD player inside it).
// Albums / songs / artists stay the words for the THINGS (search results, a stack's counts), never for a place.
export const PLACE = Object.freeze({ home: 'Library', records: 'Records', player: 'Turntable' });

/** Menu order. `home` = the section a now-playing source returns to. HOME_SECTION is where Back always returns (the owner's stacks).
 *  `browse`: a browse screen (the crate, the tuner, the songs arc and their grids and lists). Its header's top-left key is Back to the
 *  stacks instead of the menu (the menu stays one edge-drag away). Albums is a browse screen only while its carousel is open (main.js). */
export const HOME_SECTION = 'library';
// R6-15: every entry has a plain-word line under its name (none named a place twice: the drawer's Turntable is the record player, and the
// records themselves are Records, the stack and the header key that open them)
export const SECTIONS = Object.freeze([
  Object.freeze({ id: 'library', label: PLACE.home, sub: 'Your stacks' }),   // home: Records, Mixtapes and Songs as stacks; Back always returns here
  Object.freeze({ id: 'albums', label: PLACE.player, sub: 'The record player' }),   // the player: the records library opens over it (main.js)
  Object.freeze({ id: 'songs', label: 'Songs', sub: 'Every song', browse: true }),   // the flat A-Z list of everything on the phone
  Object.freeze({ id: 'mixtapes', label: 'Mixtapes', sub: 'Make and play tapes', browse: true }),
  Object.freeze({ id: 'radio', label: 'Radio', sub: 'Stations and shows', browse: true }),
  Object.freeze({ id: 'booth', label: BOOTH_LABEL, sub: 'Effects' }),   // `sub`: the small line under the drawer entry (a working name needs a plain-word gloss)
  Object.freeze({ id: 'settings', label: 'Settings', sub: 'Look, sound, sources', icon: 'gear' }),   // last, and the only one with a glyph (a simple gear)
]);

export const DEFAULT_SECTION = 'albums';
export const STORAGE_KEY = 'runout.section';

/** Is `id` a browse screen by default? */
export const isBrowse = (id, list = SECTIONS) => !!(list.find((s) => s.id === id) || {}).browse;

export const ids = (list = SECTIONS) => list.map((s) => s.id);
export const labelOf = (id, list = SECTIONS) => (list.find((s) => s.id === id) || {}).label || '';
export const indexOf = (id, list = SECTIONS) => Math.max(0, list.findIndex((s) => s.id === id));

/** A stored/unknown id -> a valid section id (the default for anything not in the registry). */
export function resolveSection(id, list = SECTIONS) {
  return list.some((s) => s.id === id) ? id : (list.some((s) => s.id === DEFAULT_SECTION) ? DEFAULT_SECTION : list[0].id);
}

export function loadSection(storage, list = SECTIONS) {
  try { return resolveSection(storage && storage.getItem(STORAGE_KEY), list); } catch { return resolveSection(null, list); }
}
export function saveSection(storage, id) {
  try { if (!storage) return false; storage.setItem(STORAGE_KEY, id); return true; } catch { return false; }
}

/** Keyboard navigation inside the menu: index after a key (wraps). Unhandled keys return the same index. */
export function stepMenu(index, key, n) {
  if (n <= 0) return 0;
  if (key === 'ArrowDown' || key === 'ArrowRight') return (index + 1) % n;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (index - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return index;
}

/** Which section a now-playing source belongs to (the mini bar sends you there). */
export const HOME_OF = Object.freeze({ album: 'albums', mixtape: 'mixtapes', radio: 'radio' });
