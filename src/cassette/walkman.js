// ─────────────────────────────────────────────────────────────────────────────
// walkman.js — the default mixtape player: the owner's Walkman (spec: "inky
// black shell, brushed-metal transport buttons"; the widget prototype: "cap and
// control rail both pitch black, cap text reads BALIGA (vertical), top wordmark
// reads RUNOUT, no stereo / arrow / Dolby text").
//
//   RUNOUT                                   ┌cap┐
//   ┌──────── window: the tape, landscape ───┐│ B │
//   │   (its own label: tan with the stripe  ││ A │
//   │    band and the handwritten name)      ││ L │
//   └────────────────────────────────────────┘│ I │
//   [ 00:00 ] [ A B ]             FLIP TAPE   │ G │
//   ┌ control rail (pitch black) ────────────┐│ A │
//   │  ◀◀   ▶   ■   ▶▶     brushed metal      │
//   │  ●AUTO   ⟲ FLIP   ⏏                     │
//   └────────────────────────────────────────┘
//
// Name-only rule: the shell prints no song; the tape's own label carries its
// name. Lit parts (side letter, AUTO lamp, the blinking note) take the app's
// accent through CSS (cassette.css, [data-on="true"]), never a fixed colour.
// The chassis artwork (shell, cap, rail, metal) is a physical object and keeps
// its own colours. Ids are generic; players.js prefixes them per instance.
// ─────────────────────────────────────────────────────────────────────────────

import { allowsGesture } from '../devicemode/guard.js';

const NS = 'http://www.w3.org/2000/svg';
const UI = 'Archivo, system-ui, sans-serif';
const MONO = "'JetBrains Mono', ui-monospace, Menlo, monospace";

export const WALKMAN = Object.freeze({
  W: 1000, H: 1500,
  win: { x: 56, y: 176, w: 764, h: 502, r: 30 },   // the window the tape sits in (players.js clips the cassette to it)
  at: [438, 427],                                  // the tape's centre
  len: 700,                                        // the tape's body length across the window
  rail: { y: 860, h: 604 },
  row1: { y: 896, h: 270, x0: 78, w: 196, gap: 20 },    // REW PLAY STOP FF
  row2: { y: 1196, h: 228, x0: 78, w: 268, gap: 20 },   // AUTO FLIP EJECT
});

/** The chassis (no keys: walkmanSkin draws them so they can be live). */
export const WALKMAN_SVG = [
  '<defs>',
  '<linearGradient id="wShell" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a191e"/><stop offset=".55" stop-color="#0e0e11"/><stop offset="1" stop-color="#08080a"/></linearGradient>',
  '<linearGradient id="wSheen" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".07"/><stop offset=".28" stop-color="#fff" stop-opacity="0"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".03"/></linearGradient>',
  '<linearGradient id="wMetal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ececed"/><stop offset=".42" stop-color="#cdced1"/><stop offset=".58" stop-color="#bfc0c4"/><stop offset="1" stop-color="#9c9ea3"/></linearGradient>',
  '<linearGradient id="wMetalLit" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>',
  '<pattern id="wBrush" width="240" height="5" patternUnits="userSpaceOnUse"><rect width="240" height="1" fill="#fff" fill-opacity=".22"/><rect y="2" width="160" height="1" fill="#000" fill-opacity=".07"/><rect x="90" y="3" width="150" height="1" fill="#fff" fill-opacity=".12"/></pattern>',
  '</defs>',
  // the shell
  '<rect x="0" y="0" width="1000" height="1500" rx="72" fill="url(#wShell)"/>',
  '<rect x="0" y="0" width="1000" height="1500" rx="72" fill="url(#wSheen)"/>',
  '<rect x="2.5" y="2.5" width="995" height="1495" rx="70" fill="none" stroke="#fff" stroke-opacity=".08" stroke-width="3"/>',
  // the top wordmark
  '<text x="66" y="122" font-family="' + UI + '" font-weight="800" font-size="64" letter-spacing="28" fill="#dcdcdf">RUNOUT</text>',
  // the cap: pitch black, BALIGA set vertically
  '<rect x="856" y="44" width="108" height="790" rx="30" fill="#020203"/>',
  '<rect x="857.5" y="45.5" width="105" height="787" rx="28.5" fill="none" stroke="#fff" stroke-opacity=".06" stroke-width="3"/>',
  '<circle cx="910" cy="86" r="9" fill="#141417"/><circle cx="910" cy="792" r="9" fill="#141417"/>',
  '<text transform="translate(910 439) rotate(90)" text-anchor="middle" dominant-baseline="central" font-family="' + UI + '" font-weight="800" font-size="56" letter-spacing="24" fill="#9b9ca2">BALIGA</text>',
  // the window's bezel (the tape goes in the window players.js lays over it)
  '<rect x="40" y="160" width="796" height="534" rx="42" fill="#030304"/>',
  '<rect x="56" y="176" width="764" height="502" rx="30" fill="#101014"/>',
  // the readouts: tape counter and side
  '<rect x="56" y="722" width="250" height="92" rx="14" fill="#030304" stroke="#26262b" stroke-width="2"/>',
  '<rect x="330" y="722" width="190" height="92" rx="14" fill="#030304" stroke="#26262b" stroke-width="2"/>',
  '<g id="readout"/>',
  // the control rail: pitch black
  '<rect x="36" y="860" width="928" height="604" rx="44" fill="#020203"/>',
  '<path d="M80 861.5H920" stroke="#fff" stroke-opacity=".07" stroke-width="3" stroke-linecap="round"/>',
  '<g id="keys"/>',
].join('');

function sv(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

/** mm:ss for the counter (99:59 at most). */
export function counterText(sec) {
  const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.min(99, Math.floor(s / 60)), r = m === 99 ? Math.min(59, s - 99 * 60) : s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

/** The key layout: [{ id, x, y, w, h, label }] (pure; the tests check nothing overlaps and every key is a 44 px target at phone size). */
export function walkmanKeys() {
  const K = WALKMAN, out = [];
  const row = (r, defs) => defs.forEach((d, i) => out.push({ ...d, x: r.x0 + i * (r.w + r.gap), y: r.y, w: r.w, h: r.h }));
  row(K.row1, [
    { id: 'rew', label: 'Rewind (hold, or spin a reel)' },
    { id: 'play', label: 'Play or pause' },
    { id: 'stop', label: 'Stop' },
    { id: 'ff', label: 'Fast forward (hold, or spin a reel)' },
  ]);
  row(K.row2, [
    { id: 'auto', label: 'Auto-reverse (latching): flips to side B by itself at the end of side A' },
    { id: 'flip', label: 'Flip the tape to the other side' },
    { id: 'eject', label: 'Eject: stop the tape and go back to the shelf' },
  ]);
  return out;
}

/* skin: Walkman. Brushed-metal keys on the black rail, a counter, the side, the tape in the window. */
export function walkmanSkin(X) {
  const api = X.api, $ = X.$;
  const ink = '#1d1d21';
  // ── readouts
  const ro = $('readout');
  const counter = sv('text', { x: 181, y: 786, 'text-anchor': 'middle', 'font-family': MONO, 'font-weight': 600, 'font-size': 56, 'letter-spacing': 4, fill: '#e4e4e6', 'data-part': 'counter' }, ro);
  counter.textContent = '00:00';
  const sideLetters = {};
  for (const [ch, x] of [['A', 385], ['B', 465]]) {
    const t = sv('text', { x, y: 790, 'text-anchor': 'middle', 'font-family': UI, 'font-weight': 800, 'font-size': 62, fill: '#36363c', 'data-side': ch, 'data-on': 'false', class: 'wm-side' }, ro);
    t.textContent = ch; sideLetters[ch] = t;
  }
  const sideMsg = sv('text', { x: 836, y: 784, 'text-anchor': 'end', 'font-family': UI, 'font-weight': 800, 'font-size': 40, 'letter-spacing': 4, class: 'wm-msg', 'data-part': 'side-msg' }, ro);

  // ── keys
  const keysG = $('keys'), keyEls = {};
  let autoLamp = null;
  const tri = (pts) => sv('polygon', { points: pts, fill: ink, stroke: ink, 'stroke-width': 6, 'stroke-linejoin': 'round' });
  for (const k of walkmanKeys()) {
    const cx = k.x + k.w / 2, cy = k.y + k.h / 2;
    const g = sv('g', { class: 'key' + (k.id === 'auto' || k.id === 'flip' ? ' side-key' : ''), tabindex: 0, role: 'button', 'aria-label': k.label, 'data-key': k.id }, keysG);
    sv('rect', { x: k.x, y: k.y + 9, width: k.w, height: k.h, rx: 20, fill: '#000' }, g);   // the key's shadow in the rail
    const cap = sv('g', { class: 'cap' }, g);
    sv('rect', { class: 'face', x: k.x, y: k.y, width: k.w, height: k.h, rx: 20, fill: X.url('wMetal') }, cap);
    sv('rect', { x: k.x, y: k.y, width: k.w, height: k.h, rx: 20, fill: X.url('wBrush') }, cap);
    sv('rect', { x: k.x, y: k.y, width: k.w, height: k.h * 0.55, rx: 20, fill: X.url('wMetalLit'), opacity: 0.6 }, cap);
    sv('path', { d: 'M' + (k.x + 16) + ' ' + (k.y + 2.5) + 'H' + (k.x + k.w - 16), stroke: '#fff', 'stroke-opacity': 0.85, 'stroke-width': 3, 'stroke-linecap': 'round' }, cap);
    sv('path', { d: 'M' + (k.x + 16) + ' ' + (k.y + k.h - 2) + 'H' + (k.x + k.w - 16), stroke: '#000', 'stroke-opacity': 0.35, 'stroke-width': 3, 'stroke-linecap': 'round' }, cap);
    const ic = sv('g', {}, cap);
    if (k.id === 'rew') { ic.appendChild(tri((cx - 4) + ',' + (cy - 40) + ' ' + (cx - 4) + ',' + (cy + 40) + ' ' + (cx - 52) + ',' + cy)); ic.appendChild(tri((cx + 50) + ',' + (cy - 40) + ' ' + (cx + 50) + ',' + (cy + 40) + ' ' + (cx + 2) + ',' + cy)); }
    else if (k.id === 'ff') { ic.appendChild(tri((cx - 50) + ',' + (cy - 40) + ' ' + (cx - 50) + ',' + (cy + 40) + ' ' + (cx - 2) + ',' + cy)); ic.appendChild(tri((cx + 4) + ',' + (cy - 40) + ' ' + (cx + 4) + ',' + (cy + 40) + ' ' + (cx + 52) + ',' + cy)); }
    else if (k.id === 'play') ic.appendChild(tri((cx - 30) + ',' + (cy - 44) + ' ' + (cx - 30) + ',' + (cy + 44) + ' ' + (cx + 42) + ',' + cy));
    else if (k.id === 'stop') sv('rect', { x: cx - 34, y: cy - 34, width: 68, height: 68, rx: 6, fill: ink }, ic);
    else if (k.id === 'eject') { ic.appendChild(tri((cx - 42) + ',' + (cy - 6) + ' ' + (cx + 42) + ',' + (cy - 6) + ' ' + cx + ',' + (cy - 50))); sv('rect', { x: cx - 44, y: cy + 8, width: 88, height: 18, rx: 5, fill: ink }, ic); }
    else if (k.id === 'auto') {
      autoLamp = sv('circle', { cx: k.x + 40, cy: k.y + 40, r: 13, fill: '#55565c', stroke: '#2a2a2f', 'stroke-width': 3, class: 'wm-lamp', 'data-on': 'false' }, cap);
      sv('text', { x: cx, y: cy + 18, 'text-anchor': 'middle', 'font-family': UI, 'font-weight': 800, 'font-size': 52, 'letter-spacing': 6, fill: ink }, ic).textContent = 'AUTO';
    } else if (k.id === 'flip') {
      const f = sv('g', { fill: 'none', stroke: ink, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', transform: 'translate(' + (cx - 84) + ' ' + cy + ') scale(.5)' }, ic);   // the arrows and the word keep a clear gap
      sv('path', { d: 'M-62 -6A62 62 0 0 1 36 -50M62 6A62 62 0 0 1 -36 50' }, f);
      sv('path', { d: 'M20 -70L40 -48L14 -34M-20 70L-40 48L-14 34' }, f);
      sv('text', { x: cx + 44, y: cy + 16, 'text-anchor': 'middle', 'font-family': UI, 'font-weight': 800, 'font-size': 46, 'letter-spacing': 5, fill: ink }, ic).textContent = 'FLIP';
    }
    sv('rect', { class: 'ring', x: k.x + 5, y: k.y + 5, width: k.w - 10, height: k.h - 10, rx: 16 }, cap);
    keyEls[k.id] = g;
  }

  // ── key input (the same contract as the Deck: hold REW / FF winds, AUTO latches, FLIP and the rest are momentary)
  let held = null;
  const release = () => { if (held) { held.classList.remove('down'); held = null; api.release(); } };
  const blip = (g) => { g.classList.add('down'); setTimeout(() => { g.classList.remove('down'); paint(true); }, 140); };
  const act = (id, g) => {
    if (id === 'play') api.toggle();
    else if (id === 'stop') { api.stop(); blip(g); }
    else if (id === 'eject') { api.eject(); blip(g); }
    else if (id === 'auto') api.auto(!X.state.auto);
    else if (id === 'flip') { api.flip(); blip(g); }
  };
  keysG.addEventListener('pointerdown', (e) => {
    const g = e.target.closest ? e.target.closest('.key') : null; if (!g) return; e.preventDefault();
    const id = g.getAttribute('data-key');
    if (id === 'rew' || id === 'ff') { if (!allowsGesture('wind-hold')) return; held = g; g.classList.add('down'); api.hold(id === 'ff' ? 1 : -1); return; }
    if ((id === 'auto' || id === 'flip') && !allowsGesture('button')) return;   // device mode: transport stays live while locked, like the Deck
    act(id, g);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => keysG.addEventListener(t, release));
  keysG.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const g = e.target.closest ? e.target.closest('.key') : null; if (!g) return; e.preventDefault();
    const id = g.getAttribute('data-key'); if (id !== 'rew' && id !== 'ff') act(id, g);
  });

  // ── paint
  let lastSide = null, lastAuto = null, lastMsg = null, lastPlaying = null, lastTime = null;
  function paint(force) {
    const st = X.state, now = performance.now();
    const t = counterText(st.loaded ? st.time : 0);
    if (t !== lastTime) { lastTime = t; counter.textContent = t; }
    const side = st.loaded ? st.side : '';
    if (side !== lastSide || force) { lastSide = side; for (const k of ['A', 'B']) sideLetters[k].setAttribute('data-on', String(side === k)); }
    if (st.auto !== lastAuto || force) {
      lastAuto = st.auto;
      keyEls.auto.classList.toggle('down', !!st.auto); keyEls.auto.setAttribute('aria-pressed', String(!!st.auto));
      autoLamp.setAttribute('data-on', String(!!st.auto));
    }
    if (st.playing !== lastPlaying || force) { lastPlaying = st.playing; keyEls.play.classList.toggle('down', !!st.playing); keyEls.play.setAttribute('aria-pressed', String(!!st.playing)); }
    const msg = st.loaded && st.msg ? (Math.floor(now / 550) % 2 === 0 ? st.msg : '') : '';
    if (msg !== lastMsg) {
      lastMsg = msg; sideMsg.textContent = msg;
      if (msg) sideMsg.setAttribute('font-size', Math.max(24, Math.min(40, 300 / (msg.length * 0.72))).toFixed(1));
    }
  }
  paint(true);
  return { paint, dispose: release };
}
