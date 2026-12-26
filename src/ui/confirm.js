// confirm.js — the Hyle confirmation pop-up (Madhav's 8 Dec 2026 ruling): one large centred question, one answer filled with the accent and
// set in its contrast colour, and a plain-text "Take me back" under it. Styles: .hy-sheet in src/hyle/hyle.css.
//
//   confirmDialog({ message, confirm = 'Remove', cancel = 'Take me back', danger = true, doc = document }) -> Promise<boolean>
//
// Resolves true only when the filled answer is pressed. "Take me back", Escape, the Android back key (the dialog's own cancel event) and a
// second pop-up opening over this one all resolve false. Focus starts on "Take me back", so a stray Enter never removes anything, and
// returns to whatever had it before. Every text is set with textContent. Uses <dialog>.showModal() where there is one; otherwise the same
// sheet is shown as a fixed layer with role="alertdialog".
let open = null;   // the pop-up on screen now (one at a time)

export function confirmDialog({ message, confirm = 'Remove', cancel = 'Take me back', danger = true, doc = (typeof document !== 'undefined' ? document : null) } = {}) {
  if (!doc || !doc.body) return Promise.resolve(false);
  if (open) open(false);
  return new Promise((resolve) => {
    const was = doc.activeElement || null;
    const d = doc.createElement('dialog');
    d.className = 'hy-sheet';
    d.setAttribute('role', 'alertdialog');
    d.setAttribute('aria-modal', 'true');
    if (danger) d.dataset.danger = 'true';
    const q = doc.createElement('p'); q.className = 'hy-sheet-q'; q.setAttribute('id', 'hy-sheet-q-' + Math.random().toString(36).slice(2, 8)); q.textContent = String(message || 'Are you sure?');
    const go = doc.createElement('button'); go.type = 'button'; go.className = 'hy-sheet-go'; go.textContent = confirm; go.dataset.part = 'confirm-go';
    const back = doc.createElement('button'); back.type = 'button'; back.className = 'hy-sheet-back'; back.textContent = cancel; back.dataset.part = 'confirm-back';
    d.setAttribute('aria-labelledby', q.getAttribute('id'));
    d.append(q, go, back);
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (open === finish) open = null;
      try { if (typeof d.close === 'function' && d.open) d.close(); } catch { /* already closed */ }
      d.remove();
      try { if (was && typeof was.focus === 'function') was.focus(); } catch { /* gone */ }
      resolve(ok);
    };
    open = finish;
    go.addEventListener('click', () => finish(true));
    back.addEventListener('click', () => finish(false));
    d.addEventListener('cancel', (e) => { if (e && e.preventDefault) e.preventDefault(); finish(false); });
    d.addEventListener('keydown', (e) => { if (e && e.key === 'Escape') { if (e.preventDefault) e.preventDefault(); finish(false); } });
    doc.body.append(d);
    try { if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); } catch { d.setAttribute('open', ''); }
    try { back.focus(); } catch { /* no focus */ }
  });
}

/** Close the pop-up on screen, if any, as "Take me back" (the shell calls this on navigation). */
export function dismissConfirm() { if (open) open(false); }
