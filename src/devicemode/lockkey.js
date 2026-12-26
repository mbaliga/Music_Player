// lockkey.js — the lock key (DOM). Hyle's round disc toggle at header size (review R8-03), per the owner's control ruling of 6 Dec 2026, "only
// the round disc toggle as drawn (grey/red off, green on)", and the 7 Dec capsule-toggle ruling: the white pill turns clockwise to switch on
// and anticlockwise to switch off, and the colour change is instant. Unlocked is a rest state, so the disc is grey; locked is on, so green.
// The disc is the same .hy-disc the Settings rows draw (src/hyle/hyle.css), switched by aria-pressed through .hy-tog. A small padlock sits on
// the disc's lower right so the key still reads as the lock: its shackle stands open while unlocked and is shut while locked (a cue by
// shape as well as the disc's colour and the pill's turn). Tap = lock. Unlock = press-and-hold (a trace runs round the disc), or double-tap,
// or slide (the same trace follows the finger), per setting. 44 px target.
// A11y: a real <button>, aria-pressed, label 'Lock controls' / 'Hold to unlock'. Keyboard: Enter toggles; hold Space to unlock.
// Assistive-technology activation (a click with detail 0) toggles directly: TalkBack must always be able to reach the unlock control.
export const HOLD_MS = 800;
export const DOUBLE_MS = 350;
export const SLIDE_PX = 22;

// the padlock: its body with the keyhole disc cut out (evenodd), and two shackles, one shut into the body, one lifted and swung open
const LOCK = '<svg class="dm-glyph" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">'
  + '<path class="dm-body" fill-rule="evenodd" d="M4.5 9.2h11a1 1 0 0 1 1 1v6.3a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-6.3a1 1 0 0 1 1-1ZM10 11.3a1.55 1.55 0 1 0 0 3.1a1.55 1.55 0 1 0 0-3.1Z" fill="currentColor"/>'
  + '<path class="dm-shut" d="M6.4 9.2V6.6a3.6 3.6 0 0 1 7.2 0v2.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="butt"/>'
  + '<path class="dm-open" d="M13.6 9.2V5.2a3.6 3.6 0 0 0-7.2 0v1.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>'
  + '</svg>';
// the hold / slide trace: a circle round the disc (its centre 20,20), starting at the top centre, clockwise (pathLength 100 = all the way round)
const RING_D = 'M20 1.6A18.4 18.4 0 1 1 20 38.4A18.4 18.4 0 1 1 20 1.6Z';
const RING = `<svg class="dm-ring" viewBox="0 0 44 44" aria-hidden="true" focusable="false"><path class="dm-ring-bg" d="${RING_D}"/><path class="dm-ring-fg" d="${RING_D}" pathLength="100"/></svg>`;

/** Pure: is the second tap a deliberate double tap? */
export const isDoubleTap = (prevMs, ms, gap = DOUBLE_MS) => Number.isFinite(prevMs) && ms - prevMs > 0 && ms - prevMs <= gap;
/** Pure: how far through a slide (0..1) */
export const slideProgress = (dx, span = SLIDE_PX) => Math.max(0, Math.min(1, dx / span));

/**
 * deps = { host, floating?, getLocked(), getMethod(), onLock(), onUnlock(), onHint(msg), onTick?(), reduced():bool, haptic?(ms) }
 * Returns { el, setLocked(b), destroy() }.
 */
export function createLockKey(deps) {
  const el = document.createElement('button');
  el.type = 'button'; el.className = 'dm-key hy-tog' + (deps.floating ? ' dm-key-float' : '');
  // the disc (Hyle's toggle: a disc and its white pill), then the padlock badge on its lower right
  el.innerHTML = `${RING}<span class="dm-housing hy-disc" aria-hidden="true"><i></i></span><span class="dm-thumb" aria-hidden="true">${LOCK}</span>`;
  const fg = el.querySelector('.dm-ring-fg');
  let holdT = 0, lastTap = NaN, slide = null, space = false, fired = false;   // fired: the press that just unlocked must not re-lock on release

  const paint = () => {
    const l = deps.getLocked();
    el.setAttribute('aria-pressed', String(l));
    el.setAttribute('aria-label', l ? 'Hold to unlock' : 'Lock controls');
    el.title = l ? (deps.getMethod() === 'hold' ? 'Hold to unlock' : deps.getMethod() === 'double' ? 'Double-tap to unlock' : 'Slide to unlock') : 'Lock controls';
    el.dataset.locked = String(l);
    if (!holdT && !slide) { el.classList.remove('dm-holding'); fg.style.transition = 'none'; fg.style.strokeDashoffset = '100'; }
  };
  const ring = (on) => {
    el.classList.toggle('dm-holding', on);
    fg.style.transition = on ? `stroke-dashoffset ${HOLD_MS}ms linear` : 'none';
    fg.style.strokeDashoffset = on ? '0' : '100';
  };
  let nudgeT = 0;   // a tap on a locked key: ring + "Hold to unlock" tag beside it for 1.8 s (CSS hides the tag in AOD)
  const nudge = () => { el.classList.add('dm-nudge'); clearTimeout(nudgeT); nudgeT = setTimeout(() => el.classList.remove('dm-nudge'), 1800); };
  const stopHold = () => { if (holdT) { clearTimeout(holdT); holdT = 0; } ring(false); };
  const startHold = () => {
    stopHold(); ring(false); void el.getBoundingClientRect(); ring(true);
    holdT = setTimeout(() => { holdT = 0; ring(false); fired = true; deps.onUnlock(); }, HOLD_MS);
  };

  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    fired = false;
    if (!deps.getLocked()) return;                    // locking happens on release (a tap)
    const m = deps.getMethod();
    if (m === 'hold') startHold();
    else if (m === 'slide') { slide = { x0: e.clientX, id: e.pointerId }; try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }
  });
  el.addEventListener('pointermove', (e) => {
    if (!slide || e.pointerId !== slide.id) return;
    const p = slideProgress(slide.x0 - e.clientX);   // the trace runs round the key as far as the finger has slid
    el.classList.add('dm-holding'); fg.style.transition = 'none'; fg.style.strokeDashoffset = String(Math.round(100 * (1 - p)));
    if (p >= 1) { slide = null; fired = true; ring(false); deps.onUnlock(); }
  });
  const up = (e) => {
    if (e.type === 'pointercancel') { stopHold(); slide = null; paint(); return; }
    if (fired) { fired = false; return; }
    const wasHolding = !!holdT, hadSlide = !!slide;
    stopHold(); if (slide) { slide = null; paint(); }
    if (!e.isPrimary) return;
    if (!deps.getLocked()) { deps.onLock(); return; }
    const m = deps.getMethod();
    if (m === 'double') { const t = e.timeStamp; if (isDoubleTap(lastTap, t)) { lastTap = NaN; deps.onUnlock(); } else { lastTap = t; deps.onHint('Double-tap to unlock'); } }
    else if (m === 'hold' && wasHolding) nudge();
    else if (m === 'slide' && hadSlide) deps.onHint('Slide to unlock');
    deps.onTick && deps.onTick();
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', () => { if (holdT) stopHold(); });
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  // keyboard + assistive technology
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) (deps.getLocked() ? deps.onUnlock() : deps.onLock()); }
    else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (!e.repeat && !space) { space = true; if (deps.getLocked()) startHold(); else deps.onLock(); } }
  });
  el.addEventListener('keyup', (e) => { if (e.key === ' ') { e.preventDefault(); space = false; stopHold(); } });
  el.addEventListener('blur', () => { space = false; stopHold(); });
  el.addEventListener('click', (e) => {
    if (e.detail !== 0) return;                    // a real pointer click was handled above; detail 0 = keyboard / TalkBack action
    if (e.pointerType) return;
    if (document.activeElement === el && space) return;
    deps.getLocked() ? deps.onUnlock() : deps.onLock();
  });

  paint();
  deps.host.append(el);
  return { el, setLocked: paint, repaint: paint, destroy() { stopHold(); el.remove(); } };
}
