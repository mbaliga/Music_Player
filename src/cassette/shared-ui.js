// shared-ui.js — the cassette screens' door to the app's shared note and confirmation pop-up.
//
//   note(message, { tone, ms, assertive })   the app's one toast (src/ui/toast.js, #rtToast): queued, in its reserved zone
//   noteScreenChanged()                       the editor / player closed: the note on screen ends with it
//   noteUndo(message, onUndo, { ms })        a note with an Undo key (src/ui/snackbar.js: the shared bar that carries actions)
//   ask({ message, confirm, cancel, danger }) -> Promise<boolean>   the Hyle confirmation pop-up (src/ui/confirm.js)
//
// The two shared modules are loaded on first use, so the cassette code never draws its own toast or pop-up. If a module cannot
// be loaded (an older build) the snackbar stands in for the toast and the browser's own confirm for the pop-up.
import { showSnackbar } from '../ui/snackbar.js';

const toastSlot = { p: null }, confirmSlot = { p: null };
const load = (path, slot) => slot.p || (slot.p = import(path).catch(() => null));

/** A short note in the app's toast. Never throws; the message is text only. */
export function note(message, { tone = 'info', ms, assertive = false } = {}) {
  const text = String(message || '');
  if (!text) return Promise.resolve();
  return load('../ui/toast.js', toastSlot).then((m) => {
    if (m && typeof m.toast === 'function') { m.toast(text, { tone, ms, assertive }); return; }
    showSnackbar(text, { ms: ms || (tone === 'info' ? 3600 : 5200) });
  }).catch(() => {});
}

/** The screen the person looks at changed (the editor or the player closed): the note on it has done its job and must not stay
 *  behind over the screen underneath (where it would sit on that screen's keys). */
export function noteScreenChanged() {
  return load('../ui/toast.js', toastSlot).then((m) => { if (m && typeof m.toastScreenChanged === 'function') m.toastScreenChanged(); }).catch(() => {});
}

/** A note that can be taken back (a removed song). The shared snackbar carries the Undo key. */
export function noteUndo(message, onUndo, { ms = 6000 } = {}) {
  return showSnackbar(String(message || ''), { action: 'Undo', onAction: onUndo, ms });
}

/** The Hyle confirmation pop-up. Resolves true only when the person confirms. */
export async function ask({ message, confirm = 'Remove', cancel = 'Take me back', danger = true } = {}) {
  const m = await load('../ui/confirm.js', confirmSlot);
  if (m && typeof m.confirmDialog === 'function') {
    try { return !!(await m.confirmDialog({ message, confirm, cancel, danger })); } catch { return false; }
  }
  try { return typeof window !== 'undefined' && typeof window.confirm === 'function' ? !!window.confirm(message) : false; } catch { return false; }
}
