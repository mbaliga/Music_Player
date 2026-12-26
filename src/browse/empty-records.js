// empty-records.js — what the Records library says while it holds no music yet (R2-14). DOM only; main.js decides when it shows.
//
// One clear empty state, under the demo record's cover: a short line on what Runout does with your music, ONE primary key that scans it
// (the scan chip, the underlined hint and the sleeve-flip key of the full library step aside while this shows: empty-records.css), and the
// demo record offered as the secondary choice. It sits in the library's own scrolling column, so nothing is cut off in landscape.

/** The words, by platform and scan phase. native: the Android app (scans the phone); else the browser build (picks a folder). */
export function emptyRecordsText({ native = false, busy = false, hidden = 0 } = {}) {
  return {
    title: 'No records yet',
    body: 'Runout turns the albums on your phone into records you can spin, and your playlists into tapes.'
      + (hidden ? ` ${hidden.toLocaleString('en-US')} songs are hidden by your Settings (Library).` : ''),
    scan: busy ? 'Scanning…' : (native ? 'Scan my phone' : 'Scan my music'),
    scanAria: busy ? 'Scanning for music' : (native ? 'Scan this phone for music' : 'Choose your music folder'),
    demo: 'Try the demo record',
  };
}

/**
 * opts = { onScan(), onDemo() }. Mount into the library's scroll column (after the cover's title), or anywhere.
 * -> { el, update({ show, native, busy, hidden }) }
 */
export function mountEmptyRecords(host, after = null, opts = {}) {
  const doc = host.ownerDocument || document;
  const mk = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const box = mk('div', 'er-box'); box.id = 'emptyRecords'; box.hidden = true;
  box.setAttribute('role', 'group'); box.setAttribute('aria-labelledby', 'emptyRecordsTitle');
  const title = mk('h2', 'er-title'); title.id = 'emptyRecordsTitle';
  const body = mk('p', 'er-body');
  const scan = mk('button', 'hy-btn primary er-scan'); scan.type = 'button';
  const demo = mk('button', 'hy-btn er-demo'); demo.type = 'button';
  box.append(title, body, scan, demo);
  if (after && after.parentNode === host) host.insertBefore(box, after.nextSibling); else host.appendChild(box);
  scan.addEventListener('click', () => { if (!scan.disabled) { try { opts.onScan && opts.onScan(); } catch { /* */ } } });
  demo.addEventListener('click', () => { try { opts.onDemo && opts.onDemo(); } catch { /* */ } });
  const lib = host.closest ? host.closest('.tl-lib') : null;
  return {
    el: box,
    update({ show = false, native = false, busy = false, hidden = 0 } = {}) {
      const t = emptyRecordsText({ native, busy, hidden });
      title.textContent = t.title; body.textContent = t.body;
      scan.textContent = t.scan; scan.setAttribute('aria-label', t.scanAria); scan.disabled = !!busy;
      demo.textContent = t.demo;
      box.hidden = !show;
      if (lib) { if (show) lib.dataset.emptyCard = '1'; else delete lib.dataset.emptyCard; }
    },
  };
}
