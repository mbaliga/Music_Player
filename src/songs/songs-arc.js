// ─────────────────────────────────────────────────────────────────────────────
// songs-arc.js — the Songs section's bespoke view: a rotary selector. Browser glue over songs-arc-model.js (pure).
//
//   const arc = mountArc(hostEl, deps)   -> { el, refresh(), onShow(), markPlaying(id), focus(), destroy(), state }
//
//   the dial     a big machined disc whose centre is off-screen: its arc hugs the BOTTOM edge in portrait, the LEFT edge in landscape.
//                Outer ring: the values of the chosen category as ticks, spun behind a fixed accent pointer (drag along it, flick it,
//                tap a tick, the wheel, or the arrow keys: role="slider", aria-valuetext names the value and its song count).
//                Inner ring: four spokes, All / Genre / Artist / Year (a radiogroup; tap one, or drag along the inner ring).
//   the readout  the category, the value under the pointer, its song count and ONE Play all pill.
//   the list     the songs of that value, above the dial, then the values after it under their own headings, so the space above the dial
//                is filled with what comes next on the dial; a tap plays from that song on (the rest of ITS value queued after it).
//   zoom         fingers together over the arc (or ctrl+wheel down) step out to the grid, then the full list: songs-view.js owns that ladder.
// Song text is untrusted: text nodes only. No timers run while the view is idle.
//
// deps = { getEntries() -> songs-model entries, playFrom(tracks, info), toast(text), scanNow?(), allows?(kind), storage?, buzz?(ms),
//          onZoomOut() ("See every song") }
// ─────────────────────────────────────────────────────────────────────────────
import {
  CATEGORIES, DEFAULT_CATEGORY, isCategory, categoryIndex, bucketize, indexOfKey, arcGeometry, polar, thetaAt, ringAt, valuePitch,
  spokeThetas, spokeAt, rotationOf, clampRotation, indexAt, indexAtTheta, dragRotation, visibleRange, labelStride, labelAngle, valueText, spokeLabelPoint,
} from './songs-arc-model.js';
import { queueFrom } from './songs-model.js';
import { attachLongPress } from '../shell/song-menu.js';
import { unsupportedReason } from '../formats.js';
import { motionReduced } from '../haptics.js';

const SVG = 'http://www.w3.org/2000/svg';
const PREF_KEY = 'runout.songs.arc';
export const LIST_CAP = 120;               // rows drawn above the dial; the full list is one pinch away
export const LIST_FILL = 40;               // the list carries on into the next values until it holds at least this many songs
/** The values whose songs fill the list above the dial: the one under the pointer, then the ones after it until `fill` songs (capped at
 *  `cap` rows). -> [{ b: bucket index, from: 0, to: rows shown }] */
export function listPlan(buckets, index, { fill = LIST_FILL, cap = LIST_CAP } = {}) {
  const out = []; let n = 0;
  for (let b = Math.max(0, index); b < (buckets || []).length && n < cap; b++) {
    if (b > index && n >= fill) break;
    const k = Math.min(buckets[b].rows.length, cap - n);
    out.push({ b, from: 0, to: k }); n += k;
  }
  return out;
}
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const songsN = (n) => `${fmt(n)} ${n === 1 ? 'song' : 'songs'}`;
const dur = (s) => { const n = Math.round(Number(s) || 0); return n > 0 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}` : ''; };
const DEG = 180 / Math.PI;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function sv(tag, attrs = {}, text) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}
const r2 = (n) => Math.round(n * 100) / 100;

export function mountArc(host, deps) {
  const allows = deps.allows || (() => true);
  const store = (() => { try { return deps.storage !== undefined ? deps.storage : globalThis.localStorage; } catch { return null; } })();
  const saved = (() => { try { const o = JSON.parse(store && store.getItem(PREF_KEY) || 'null'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
  const state = {
    category: isCategory(saved.cat) ? saved.cat : DEFAULT_CATEGORY,
    keys: saved.keys && typeof saved.keys === 'object' ? { ...saved.keys } : {},   // the last value per category
    index: 0, rotation: 0, pitch: 0.1, buckets: [], playingId: '', geom: null,
  };
  const save = () => { try { store && store.setItem(PREF_KEY, JSON.stringify({ cat: state.category, keys: state.keys })); } catch { /* private mode */ } };

  // ── DOM ───────────────────────────────────────────────────────────────────
  const root = el('section', 'sa'); root.setAttribute('aria-label', 'Songs by category'); root.setAttribute('data-songs-arc', '');
  const main = el('div', 'sa-main');
  const noteId = 'sa-note';
  const info = el('button', 'hy-info'); info.type = 'button'; info.setAttribute('aria-expanded', 'false'); info.setAttribute('aria-controls', noteId); info.setAttribute('aria-label', 'About the songs dial');
  const note = el('p', 'hy-note sa-note', 'Pick All, Genre, Artist or Year on the inner spokes, then spin the outer ring: the songs under the pointer show above it. Tap one to play it. Pinch in, fingers together, for the full list with search and sorting.');
  note.id = noteId; note.hidden = true;
  info.addEventListener('click', () => { const open = note.hidden; note.hidden = !open; info.setAttribute('aria-expanded', String(open)); });
  const title = el('span', 'sa-title hy-label', 'Songs'); title.append(info);
  // (no view switch of its own: the page's one rung bar, src/ui/view-switch.js, stands under the header over the arc too; R2-09)
  const head = el('div', 'sa-head'); head.append(title);

  // the readout (R4-16): the heading names the category and its WHOLE count ("All songs · by title ... 214 songs"); the value under the
  // pointer carries its own count beside it ("A  12 songs"), so the letter's count never reads as the library's
  const catEl = el('div', 'sa-cat hy-label');
  const metaEl = el('div', 'sa-meta');
  const valEl = el('div', 'sa-val');
  const valN = el('div', 'sa-valn'); valN.setAttribute('role', 'status'); valN.setAttribute('aria-live', 'polite');
  const valRow = el('div', 'sa-valrow'); valRow.append(valEl, valN);
  const playAll = el('button', 'sa-play', 'Play all'); playAll.type = 'button';
  const readTop = el('div', 'sa-readtop'); readTop.append(catEl, metaEl);
  const read = el('div', 'sa-read'); read.append(readTop, valRow, playAll);
  const list = el('ol', 'sa-list'); list.setAttribute('aria-label', 'Songs under the pointer');
  const empty = el('div', 'sa-empty'); empty.hidden = true;
  main.append(head, note, read, list, empty);

  const dial = el('div', 'sa-dial');
  const svg = sv('svg', { class: 'sa-svg', 'aria-hidden': 'true', focusable: 'false' });
  const defs = sv('defs');
  const grad = sv('radialGradient', { id: 'saFaceGrad', gradientUnits: 'userSpaceOnUse' });
  grad.append(sv('stop', { offset: '0.55', class: 'sa-g0' }), sv('stop', { offset: '0.93', class: 'sa-g1' }), sv('stop', { offset: '1', class: 'sa-g2' }));
  defs.append(grad);
  const face = sv('circle', { class: 'sa-face', fill: 'url(#saFaceGrad)' });
  const hub = sv('circle', { class: 'sa-hub' });
  const spokeG = sv('g', { class: 'sa-spokes' });
  const scale = sv('g', { class: 'sa-scale' });
  const pointer = sv('path', { class: 'sa-pointer' });
  svg.append(defs, face, hub, spokeG, scale, pointer);
  const knob = el('div', 'sa-knob'); knob.tabIndex = 0; knob.setAttribute('role', 'slider'); knob.setAttribute('aria-label', 'Songs dial');
  knob.setAttribute('aria-valuemin', '0'); knob.setAttribute('aria-orientation', 'horizontal');
  const spokes = el('div', 'sa-spk'); spokes.setAttribute('role', 'radiogroup'); spokes.setAttribute('aria-label', 'Browse by');
  const spokeBtns = CATEGORIES.map((c, k) => {
    const b = el('button', 'sa-spoke', c.label); b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.cat = c.id;
    b.addEventListener('click', () => { if (allows('button')) setCategory(c.id, { focusSpoke: false }); });
    b.addEventListener('keydown', (e) => {
      let d = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') d = 1; else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') d = -1;
      else if (e.key === 'Home') d = -k; else if (e.key === 'End') d = CATEGORIES.length - 1 - k; else return;
      e.preventDefault();
      if (!allows('button')) return;
      const n = (k + d + CATEGORIES.length) % CATEGORIES.length;
      setCategory(CATEGORIES[n].id, { focusSpoke: true });
    });
    return b;
  });
  spokes.append(...spokeBtns);
  dial.append(svg, knob, spokes);
  root.append(main, dial);
  host.append(root);

  // ── data ──────────────────────────────────────────────────────────────────
  let entriesFor = null;
  const bucketCache = new Map();
  function bucketsFor(cat) {
    const entries = deps.getEntries() || [];
    if (entries !== entriesFor) { bucketCache.clear(); entriesFor = entries; }
    if (!bucketCache.has(cat)) bucketCache.set(cat, bucketize(entries, cat));
    return bucketCache.get(cat);
  }
  const current = () => state.buckets[state.index] || null;

  // ── geometry + drawing ────────────────────────────────────────────────────
  let drawn = [0, -1];          // tick indices in the document
  const tickEls = new Map();    // index -> <g>
  let stride = 1;

  let laidFor = '';
  /** Fit the dial to its box. Redraws only when the box, the orientation or the library changed (a resize must not reset the list's scroll). */
  function layout() {
    const rw = root.clientWidth, rh = root.clientHeight;
    if (!rw || !rh) return false;
    // landscape by the PAGE's box, not the arc's own: in landscape the page gives the arc its bottom band back (songs.css), and judging by
    // the arc's own height would let that flip the orientation back and forth
    const pg = root.closest ? root.closest('.page') : null;
    const land = pg && pg.clientWidth && pg.clientHeight ? pg.clientWidth > pg.clientHeight : rw > rh;
    if (root.dataset.orient !== (land ? 'landscape' : 'portrait')) {
      root.dataset.orient = land ? 'landscape' : 'portrait';
      // landscape: the "Songs" heading row goes (the page's own header says it), its "i" key moves into the readout's top line
      if (land) catEl.after(info); else title.append(info);
    }
    const bw = dial.clientWidth, bh = dial.clientHeight;
    if (!bw || !bh) return false;
    const sig = `${bw}x${bh}:${land}`;
    if (sig === laidFor && entriesFor === (deps.getEntries() || [])) return true;
    laidFor = sig;
    const g = arcGeometry(bw, bh, { landscape: land });
    state.geom = g;
    svg.setAttribute('width', String(bw)); svg.setAttribute('height', String(bh)); svg.setAttribute('viewBox', `0 0 ${bw} ${bh}`);
    face.setAttribute('cx', r2(g.cx)); face.setAttribute('cy', r2(g.cy)); face.setAttribute('r', r2(g.R));
    hub.setAttribute('cx', r2(g.cx)); hub.setAttribute('cy', r2(g.cy)); hub.setAttribute('r', r2(g.rValueIn));
    grad.setAttribute('cx', r2(g.cx)); grad.setAttribute('cy', r2(g.cy)); grad.setAttribute('r', r2(g.R));
    // the pointer: a notch at the apex, over the value ring's rim
    const a = polar(g, g.R + 3, 0), tip = polar(g, g.R - 26, 0);
    const n = g.landscape ? { x: 0, y: 1 } : { x: 1, y: 0 };   // across the pointer
    pointer.setAttribute('d', `M${r2(a.x - n.x * 6)},${r2(a.y - n.y * 6)} L${r2(a.x + n.x * 6)},${r2(a.y + n.y * 6)} L${r2(tip.x)},${r2(tip.y)} Z`);
    drawSpokes();
    setData({ keepIndex: true });
    return true;
  }

  function drawSpokes() {
    const g = state.geom; if (!g) return;
    const th = spokeThetas(g);
    const kids = [];
    const on = categoryIndex(state.category);
    const gap = g.landscape ? 34 : 14;
    th.forEach((t, k) => {
      const o = polar(g, g.rSpokeOut, t), i1 = polar(g, g.rSpoke + gap, t), i2 = polar(g, g.rSpoke - gap, t), i3 = polar(g, g.rSpokeIn - 40, t);
      const cls = 'sa-sp' + (k === on ? ' on' : '');
      kids.push(sv('line', { class: cls, x1: r2(o.x), y1: r2(o.y), x2: r2(i1.x), y2: r2(i1.y) }));
      kids.push(sv('line', { class: cls + ' in', x1: r2(i2.x), y1: r2(i2.y), x2: r2(i3.x), y2: r2(i3.y) }));
      if (k === on) { const d = polar(g, g.rSpokeOut, t); kids.push(sv('circle', { class: 'sa-sp-dot', cx: r2(d.x), cy: r2(d.y), r: 3 })); }
      const btn = spokeBtns[k], ang = labelAngle(g, t);
      // placed by the key's own box (its 48 px target), so no spoke key reaches past the screen's edge (R4-07)
      const p = spokeLabelPoint(g, t, ang, CATEGORIES[k].label.length, { w: btn.offsetWidth, h: btn.offsetHeight });
      btn.style.transform = `translate(${r2(p.x)}px, ${r2(p.y)}px) translate(-50%, -50%) rotate(${r2(ang)}deg)`;
      btn.setAttribute('aria-checked', String(k === on)); btn.tabIndex = k === on ? 0 : -1;
      btn.classList.toggle('on', k === on);
    });
    spokeG.replaceChildren(...kids);
  }

  function drawTicks(force = false) {
    const g = state.geom; if (!g) return;
    const n = state.buckets.length;
    const need = visibleRange(state.rotation, state.pitch, n, g.half, 2);
    if (!force && need[0] >= drawn[0] && need[1] <= drawn[1]) return;
    const [lo, hi] = visibleRange(state.rotation, state.pitch, n, g.half, 14);
    tickEls.clear();
    const kids = [];
    for (let i = lo; i <= hi; i++) {
      const b = state.buckets[i], t = i * state.pitch, lab = i % stride === 0;
      const gi = sv('g', { class: 'sa-tk' + (lab ? ' lab' : '') + (i === state.index ? ' on' : '') });
      const p0 = polar(g, g.R - 5, t), p1 = polar(g, g.R - (lab ? 17 : 11), t);
      gi.append(sv('line', { x1: r2(p0.x), y1: r2(p0.y), x2: r2(p1.x), y2: r2(p1.y) }));
      if (lab) {
        const p = polar(g, g.landscape ? g.R - 24 : g.R - 30, t);
        gi.append(sv('text', { x: r2(p.x), y: r2(p.y), 'text-anchor': g.landscape ? 'end' : 'middle', 'dominant-baseline': 'central', transform: `rotate(${r2(labelAngle(g, t))} ${r2(p.x)} ${r2(p.y)})` }, b.short));
      }
      tickEls.set(i, gi); kids.push(gi);
    }
    scale.replaceChildren(...kids);
    drawn = [lo, hi];
  }

  function setRotation(rot, { live = true } = {}) {
    const n = state.buckets.length;
    state.rotation = clampRotation(rot, state.pitch, n);
    const g = state.geom;
    if (g) scale.setAttribute('transform', `rotate(${r2(-state.rotation * DEG)} ${r2(g.cx)} ${r2(g.cy)})`);
    drawTicks();
    const i = indexAt(state.rotation, state.pitch, n);
    if (i !== state.index && i >= 0) {
      const was = state.index; state.index = i;
      tickEls.get(was)?.classList.remove('on'); tickEls.get(i)?.classList.add('on');
      if (live) { paintRead(); scheduleList(); if (deps.buzz) try { deps.buzz(4); } catch { /* */ } }
    }
  }

  // the readout and the list of the value under the pointer
  function paintRead() {
    const b = current(), c = CATEGORIES[categoryIndex(state.category)];
    catEl.textContent = c.id === 'all' ? 'All songs · by title' : c.label;
    const n = state.buckets.length;
    const total = (deps.getEntries() || []).length;
    metaEl.textContent = !total ? '' : c.id === 'all' ? songsN(total) : `${fmt(n)} ${c.unit}${n === 1 ? '' : 's'} · ${songsN(total)}`;
    knob.setAttribute('aria-valuemax', String(Math.max(0, n - 1)));
    knob.setAttribute('aria-valuenow', String(Math.max(0, state.index)));
    knob.setAttribute('aria-valuetext', valueText(state.category, b));
    knob.setAttribute('aria-label', `Songs dial, ${c.label}`);
    if (!b) { valEl.textContent = ''; valN.textContent = ''; playAll.hidden = true; return; }
    valEl.textContent = b.label;
    const k = b.rows.length;
    valN.textContent = songsN(k);
    playAll.hidden = false;
    playAll.setAttribute('aria-label', `Play all ${fmt(k)} ${k === 1 ? 'song' : 'songs'}: ${c.id === 'all' ? 'titles under ' + b.label : b.label}`);
  }

  let listRaf = 0;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(f, 16);
  function scheduleList() { if (listRaf) return; listRaf = raf(() => { listRaf = 0; paintList(); }); }
  function paintList() {
    const b = current();
    const total = (deps.getEntries() || []).length;
    empty.hidden = total > 0;
    list.hidden = !total;
    if (!total) {
      empty.replaceChildren(el('b', '', 'No songs yet'), el('span', '', 'Scan your phone and every song on it shows up here.'));
      if (deps.scanNow) { const s = el('button', 'sa-play', 'Scan music'); s.type = 'button'; s.addEventListener('click', () => { Promise.resolve(deps.scanNow()).catch(() => {}); }); empty.append(s); }
      list.replaceChildren(); return;
    }
    const kids = [];
    const plan = b ? listPlan(state.buckets, state.index) : [];
    let shownAll = 0;
    for (const part of plan) {
      const bk = state.buckets[part.b], rows = bk.rows, next = part.b !== state.index;
      if (next) {   // the next value on the dial: its own heading, so the list reads as the dial's order
        const hd = el('li', 'sa-sec');
        const hb = el('button', 'sa-secbtn'); hb.type = 'button'; hb.dataset.b = String(part.b);
        hb.append(el('span', 'sa-sect', bk.label), el('span', 'sa-secn', `${fmt(rows.length)} ${rows.length === 1 ? 'song' : 'songs'}`));
        hb.setAttribute('aria-label', `${valueText(state.category, bk)}. Turn the dial to it.`);
        hd.append(hb); kids.push(hd);
      }
      for (let i = part.from; i < part.to; i++) kids.push(rowEl(rows[i].t, part.b, i, next));
      shownAll += part.to - part.from;
    }
    const left = plan.length ? state.buckets.slice(plan[plan.length - 1].b).reduce((n, x) => n + x.rows.length, 0) - (plan[plan.length - 1].to) : 0;
    if (shownAll >= LIST_CAP && left > 0) {
      const li = el('li', 'sa-li sa-more');
      const m = el('button', 'sa-morebtn', 'See every song'); m.type = 'button';
      m.addEventListener('click', () => { if (allows('button')) deps.onZoomOut && deps.onZoomOut(); });
      li.append(m); kids.push(li);
    }
    list.replaceChildren(...kids);
    list.scrollTop = 0;
  }
  function rowEl(t, bIndex, i, next) {
    const un = unsupportedReason(t);
    const li = el('li', 'sa-li');
    const btn = el('button', 'sa-row' + (next ? ' next' : '') + (un ? ' unsup' : '') + (t.id && t.id === state.playingId ? ' on' : '')); btn.type = 'button';
    btn.dataset.i = String(i); btn.dataset.b = String(bIndex); btn.dataset.id = t.id || '';
    const tx = el('span', 'sa-tx');
    tx.append(el('span', 'sa-t', t.title || 'Untitled'), el('span', 'sa-s', un ? `${t.artist || ''}${t.artist ? ' · ' : ''}unsupported format` : [t.artist, t.album].filter(Boolean).join(' · ')));
    btn.append(tx, el('span', 'sa-d', dur(t.durationSec)));
    btn.setAttribute('aria-label', `${t.title || 'Untitled'}${t.artist ? ', ' + t.artist : ''}${dur(t.durationSec) ? ', ' + dur(t.durationSec) : ''}${un ? ', unsupported format' : ''}. Tap to play.`);
    li.append(btn);
    return li;
  }

  list.addEventListener('click', (e) => {
    const sec = e.target && e.target.closest ? e.target.closest('.sa-secbtn') : null;
    if (sec) { if (allows('button')) animateTo(Number(sec.dataset.b) || 0, commit); return; }
    const btn = e.target && e.target.closest ? e.target.closest('.sa-row') : null;
    if (!btn || !allows('button')) return;
    playRow(Number(btn.dataset.i) || 0, btn.dataset.b != null ? Number(btn.dataset.b) : state.index);
  });
  playAll.addEventListener('click', () => { if (allows('button')) playRow(0); });
  // R5-04: a held song (or a right click, or the menu key): its menu, Play next / Add to queue / Add to a tape
  if (deps.songMenu) attachLongPress(list, (btn) => {
    if (!allows('button')) return;
    const b = state.buckets[btn.dataset.b != null ? Number(btn.dataset.b) : state.index], e = b && b.rows[Number(btn.dataset.i) || 0];
    if (e) deps.songMenu(e.t);
  }, { match: '.sa-row' });

  async function playRow(i, bIndex = state.index) {
    const b = state.buckets[bIndex]; if (!b) return;
    const e = b.rows[i]; if (!e) return;
    const why = unsupportedReason(e.t);
    if (why) { deps.toast && deps.toast(`Cannot play “${e.t.title || 'this song'}”: ${why}`); return; }
    const q = queueFrom(b.rows, i);
    try { await deps.playFrom(q.tracks, { truncated: q.truncated, total: b.rows.length - i }); } catch { /* playFrom reports its own failure */ }
  }

  /** Rebuild the buckets for the category; keepIndex lands on the remembered value of this category. */
  function setData({ keepIndex = true } = {}) {
    stopAnim();
    state.buckets = bucketsFor(state.category);
    const n = state.buckets.length;
    const g = state.geom;
    state.pitch = g ? valuePitch(g, n) : 0.1;
    stride = g ? labelStride(g, state.pitch, Math.max(1, ...state.buckets.slice(0, 400).map((b) => b.short.length))) : 1;
    const want = keepIndex ? indexOfKey(state.buckets, state.keys[state.category]) : 0;
    state.index = n ? want : -1;
    state.rotation = rotationOf(Math.max(0, want), state.pitch);
    drawn = [0, -1];
    if (g) { scale.setAttribute('transform', `rotate(${r2(-state.rotation * DEG)} ${r2(g.cx)} ${r2(g.cy)})`); drawTicks(true); }
    root.classList.toggle('sa-none', !n);
    paintRead(); paintList();
  }

  function commit() {
    const b = current();
    if (b) { state.keys[state.category] = b.key; save(); }
    paintRead(); scheduleList();
  }

  function setCategory(id, { focusSpoke = false } = {}) {
    if (!isCategory(id)) return;
    if (id !== state.category) {
      state.category = id; save();
      drawSpokes(); setData({ keepIndex: true });
      root.classList.remove('sa-swap'); void root.offsetWidth; root.classList.add('sa-swap');   // a brief settle of the new scale (CSS; none when motion is reduced)
    }
    if (focusSpoke) try { spokeBtns[categoryIndex(id)].focus({ preventScroll: true }); } catch { /* */ }
  }

  // ── motion ────────────────────────────────────────────────────────────────
  let anim = 0;
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const caf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
  function stopAnim() { if (anim) caf(anim); anim = 0; }
  function animateTo(index, done) {
    stopAnim();
    const n = state.buckets.length; if (!n) return;
    const to = rotationOf(Math.max(0, Math.min(n - 1, index)), state.pitch), from = state.rotation;
    if (motionReduced() || Math.abs(to - from) < 1e-4) { setRotation(to); done && done(); return; }
    const d = Math.min(420, 140 + Math.abs(to - from) * state.geom.R * 0.6), t0 = now();
    const tick = () => {
      const k = Math.min(1, (now() - t0) / d), e = 1 - Math.pow(1 - k, 3);
      setRotation(from + (to - from) * e);
      if (k < 1) anim = raf(tick); else { anim = 0; done && done(); }
    };
    anim = raf(tick);
  }
  const settle = () => animateTo(Math.max(0, indexAt(state.rotation, state.pitch, state.buckets.length)), commit);
  function fling(v) {   // v in rad/ms, in rotation terms
    if (motionReduced() || Math.abs(v) < 0.0004) { settle(); return; }
    stopAnim();
    let last = now();
    const max = Math.max(0, state.buckets.length - 1) * state.pitch;
    const tick = () => {
      const t = now(), dt = Math.min(48, t - last); last = t;
      setRotation(state.rotation + v * dt);
      v *= Math.pow(0.994, dt);
      if (Math.abs(v) > 0.00015 && state.rotation > 0 && state.rotation < max) anim = raf(tick); else { anim = 0; settle(); }
    };
    anim = raf(tick);
  }
  function step(d) {
    const n = state.buckets.length; if (!n) return;
    animateTo(Math.max(0, Math.min(n - 1, state.index + d)), commit);
  }

  // ── input: the dial ───────────────────────────────────────────────────────
  let drag = null;
  const downs = new Set();
  let afterPinch = false;
  const local = (e) => { const r = dial.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  dial.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    downs.add(e.pointerId);
    if (downs.size > 1) { if (drag) { drag = null; dial.classList.remove('dragging'); } afterPinch = true; return; }   // a second finger: the zoom gesture
    const g = state.geom; if (!g || !allows('button')) return;
    const p = local(e), ring = ringAt(g, p.x, p.y);
    if (!ring) return;
    stopAnim();
    const th = thetaAt(g, p.x, p.y);
    drag = { id: e.pointerId, ring, th0: th, last: th, lastT: e.timeStamp, rot0: state.rotation, x0: e.clientX, y0: e.clientY, v: 0, moved: false, onBtn: !!(e.target && e.target.closest && e.target.closest('.sa-spoke')) };
    if (ring === 'value') { try { dial.setPointerCapture(e.pointerId); } catch { /* */ } }   // (never over a spoke: capture would steal its click)
  });
  dial.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const g = state.geom, p = local(e), th = thetaAt(g, p.x, p.y);
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      drag.moved = true; dial.classList.add('dragging');
    }
    if (drag.ring === 'value') {
      const dt = e.timeStamp - drag.lastT;
      const rot = dragRotation(drag.rot0, drag.th0, th);
      if (dt > 0) drag.v = 0.7 * ((rot - state.rotation) / dt) + 0.3 * drag.v;
      drag.lastT = e.timeStamp;
      setRotation(rot);
    } else {
      const k = spokeAt(g, th);
      if (CATEGORIES[k].id !== state.category) setCategory(CATEGORIES[k].id);
    }
  });
  const up = (e) => {
    if (!downs.delete(e.pointerId)) return;
    if (drag && e.pointerId === drag.id) {
      const d = drag; drag = null; dial.classList.remove('dragging');
      if (d.ring === 'value') {
        if (!d.moved) { if (e.type === 'pointerup') { const g = state.geom, p = local(e); animateTo(indexAtTheta(state.rotation, thetaAt(g, p.x, p.y), state.pitch, state.buckets.length), commit); } return; }
        if (e.type === 'pointercancel' || e.timeStamp - d.lastT > 80) settle(); else fling(d.v);
      } else if (!d.moved && !d.onBtn && e.type === 'pointerup') {
        const g = state.geom, p = local(e);
        setCategory(CATEGORIES[spokeAt(g, thetaAt(g, p.x, p.y))].id);
      }
      return;
    }
    if (!downs.size && afterPinch) { afterPinch = false; settle(); }
  };
  dial.addEventListener('pointerup', up); dial.addEventListener('pointercancel', up);
  dial.addEventListener('lostpointercapture', (e) => { if (drag && e.pointerId === drag.id) up(e); });
  dial.addEventListener('contextmenu', (e) => e.preventDefault());

  // a plain wheel (or a sideways trackpad swipe) over the dial spins it a value per notch; ctrl+wheel is the zoom (songs-view.js)
  let wheelAcc = 0;
  dial.addEventListener('wheel', (e) => {
    if (e.ctrlKey || !allows('button')) return;
    e.preventDefault();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheelAcc += e.deltaMode === 1 ? d * 16 : d;
    const steps = Math.trunc(wheelAcc / 40);
    if (steps) { wheelAcc -= steps * 40; step(steps); }
  }, { passive: false });

  knob.addEventListener('keydown', (e) => {
    const k = e.key, n = state.buckets.length;
    if (!n) return;
    let d = null;
    if (k === 'ArrowRight' || k === 'ArrowUp') d = 1; else if (k === 'ArrowLeft' || k === 'ArrowDown') d = -1;
    else if (k === 'PageUp') d = 10; else if (k === 'PageDown') d = -10;
    else if (k === 'Home') d = -state.index; else if (k === 'End') d = n - 1 - state.index;
    else if (k === 'Enter') { e.preventDefault(); if (allows('button')) playRow(0); return; }
    if (d === null) return;
    e.preventDefault();
    if (allows('button')) step(d);
  });

  // ── life cycle ────────────────────────────────────────────────────────────
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!root.hidden && root.isConnected) layout(); }) : null;
  if (ro) { ro.observe(root); ro.observe(dial); }

  return {
    el: root, state,
    /** the library changed: rebuild the buckets, staying on the same value where it still exists */
    refresh() { bucketCache.clear(); entriesFor = null; laidFor = ''; if (!layout()) setData({ keepIndex: true }); },
    onShow() { if (!layout()) setData({ keepIndex: true }); },
    markPlaying(id) {
      state.playingId = id || '';
      for (const b of list.querySelectorAll('.sa-row')) b.classList.toggle('on', !!state.playingId && b.dataset.id === state.playingId);
    },
    setCategory, step,
    focus() { try { knob.focus({ preventScroll: true }); } catch { /* */ } },
    destroy() { stopAnim(); ro && ro.disconnect(); root.remove(); },
    _knob: knob, _list: list, _spokes: spokeBtns,
  };
}
