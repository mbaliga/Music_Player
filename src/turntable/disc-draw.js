// disc-draw.js — canvas painting of the record (body, waveform spiral, label, spindle), the dot-matrix display and the seek ghost.
// Ported from the prototype's drawDisc / drawDisplay. All coordinates are STAGE units; the caller sets the canvas transform.
//
// Hot-loop rule: nothing is allocated per frame here. The ribbon points live in one Float32Array, the display bitmap in one
// Uint8Array, gradients are built once, strings come from small precomputed tables.
import { C, RDISC, DISP, rOf, Tp, phiOf, toDisc, AD, DS, ARM_BAR } from './geometry.js';
import { M, makeTables, makeEnv, fillRibbon, fillRibbonRange, loupeEnvelopes, playIndex, highlightRange, AMP } from './spiral.js';
import * as D from './display.js';
import { HY, rgba } from './palette.js';

const TAU7 = 7;   // > 2*PI, the prototype's full-circle sweep
const LOUPE_STEP = 6;   // points per piece of the magnified groove: its fade along the groove is drawn in pieces this short, so no step shows

export class DiscPainter {
  constructor() {
    this.tables = makeTables();
    this.env = makeEnv();
    this.pts = new Float32Array(M * 4);
    // the loupe (the magnified groove under the needle): its own outline and core points and envelopes, allocated once
    this.lpts = new Float32Array(M * 4); this.cpts = new Float32Array(M * 4);
    this.hiS = new Float32Array(M); this.loS = new Float32Array(M); this.core = new Float32Array(M); this.ncore = new Float32Array(M);
    this.lit = new Uint8Array(D.GRID * D.GRID);
    this.eqHold = new Float32Array(D.EQ_BARS);
    this.eqVals = new Float32Array(D.EQ_BARS);
    this.label = null;       // Image, set by the stage once rasterised
    this.labelArt = null;    // canvas: the current album's own label (label-art.js); the default art above when null
    this.accent = null;      // the user's accent (palette.js accentNow), set by the stage when a seek ghost appears
    this._g = null;          // cached gradients, per context
    this._ctx = null;
  }

  _grads(ctx) {
    if (this._ctx === ctx && this._g) return this._g;
    const body = ctx.createRadialGradient(C.x - 90, C.y - 140, 40, C.x, C.y, RDISC);
    body.addColorStop(0, '#18181b'); body.addColorStop(0.55, '#0d0d0f'); body.addColorStop(1, '#09090a');
    let cone = null;
    if (ctx.createConicGradient) {
      cone = ctx.createConicGradient(-0.55, C.x, C.y);
      cone.addColorStop(0, 'rgba(255,255,255,0)'); cone.addColorStop(0.07, 'rgba(255,255,255,.075)'); cone.addColorStop(0.14, 'rgba(255,255,255,0)');
      cone.addColorStop(0.5, 'rgba(255,255,255,0)'); cone.addColorStop(0.57, 'rgba(255,255,255,.06)'); cone.addColorStop(0.64, 'rgba(255,255,255,0)');
      cone.addColorStop(1, 'rgba(255,255,255,0)');
    }
    const spindle = ctx.createRadialGradient(C.x - 5, C.y - 6, 1, C.x, C.y, 17);
    spindle.addColorStop(0, '#c4c4c8'); spindle.addColorStop(0.6, '#7d7d82'); spindle.addColorStop(1, '#55555a');
    const bezel = ctx.createLinearGradient(-60, -90, 60, 90);
    bezel.addColorStop(0, 'rgba(200,200,210,.42)'); bezel.addColorStop(0.5, 'rgba(120,120,130,.18)'); bezel.addColorStop(1, 'rgba(200,200,210,.30)');
    const haze = ctx.createRadialGradient(C.x, C.y, RDISC * 0.86 * 0.3, C.x, C.y, RDISC * 0.86);
    haze.addColorStop(0, 'rgba(170,170,200,0)'); haze.addColorStop(1, 'rgba(170,170,200,0.5)');
    this._ctx = ctx; this._g = { body, cone, spindle, bezel, haze };
    return this._g;
  }

  _ribbon(ctx, i0, i1, fill) {
    if (i1 <= i0) return;
    const p = this.pts;
    ctx.beginPath();
    ctx.moveTo(p[4 * i0], p[4 * i0 + 1]);
    for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(p[4 * i], p[4 * i + 1]);
    for (let i = i1; i >= i0; i--) ctx.lineTo(p[4 * i + 2], p[4 * i + 3]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }

  /**
   * The magnified groove under the needle (review R7-15: it read as a flat white smear with stepped edges). It is drawn as a waveform is:
   * the peaks as a soft outer band, the music's body (its mean level) as a brighter core inside it, a fine bright edge along each wall
   * near the needle (the groove walls catching the light) and the groove's own bottom as a dark thread down the middle. The two bands are
   * each ONE path (no pieces, so no seams or steps); the window's ends match the plain groove because the magnification itself (the
   * amplitude) falls to the plain groove's there. Only the walls' edges and the bottom thread fade in along the groove, in pieces of
   * LOUPE_STEP points that meet end to end. The played side keeps the played groove's darker tone. The envelopes are smoothed a little
   * (spiral.js loupeEnvelopes), so a real song's bin-to-bin noise never draws a ragged edge 25 px wide.
   */
  _loupe(ctx, env, s, wv, phi, iS, a0, a1) {
    if (a1 <= a0) return;
    const T = this.tables, lp = this.lpts, cp = this.cpts, core = this.core, nc = this.ncore;
    loupeEnvelopes(env, a0, a1, this.hiS, this.loS, core);
    for (let i = a0; i <= a1; i++) nc[i] = -core[i];
    fillRibbonRange(lp, T, this.hiS, this.loS, s, wv, phi, a0, a1);
    fillRibbonRange(cp, T, core, nc, s, wv, phi, a0, a1, 0.74);
    const band = (p, i0, i1, fill) => {
      if (i1 <= i0) return;
      ctx.beginPath(); ctx.moveTo(p[4 * i0], p[4 * i0 + 1]);
      for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(p[4 * i], p[4 * i + 1]);
      for (let i = i1; i >= i0; i--) ctx.lineTo(p[4 * i + 2], p[4 * i + 3]);
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    };
    band(lp, a0, iS, 'rgba(128,128,140,.5)'); band(cp, a0, iS, 'rgba(150,150,162,.9)');        // played
    band(lp, iS, a1, 'rgba(214,214,224,.34)'); band(cp, iS, a1, 'rgba(238,238,246,.96)');      // still to play
    const { rU, cU, sU } = T, c0 = Math.cos(phi), s0 = Math.sin(phi), n1 = M - 1, ga = ctx.globalAlpha, w = Math.max(0, Math.min(1, wv));
    if (w < 0.01) return;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    for (let j = a0; j < a1; ) {
      const j1 = Math.min(a1, j < iS && j + LOUPE_STEP > iS ? iS : j + LOUPE_STEP);   // pieces split at the needle
      const dd = (((j + j1) / 2) / n1 - s) / AMP.width, k = Math.exp(-dd * dd) * w;   // 0 towards the window's ends, 1 at the needle
      if (k > 0.02) {
        const dim = j1 <= iS ? 0.7 : 1;
        ctx.globalAlpha = ga * k * dim; ctx.lineWidth = 1.2; ctx.strokeStyle = '#ffffff';
        ctx.beginPath(); ctx.moveTo(lp[4 * j], lp[4 * j + 1]); for (let i = j + 1; i <= j1; i++) ctx.lineTo(lp[4 * i], lp[4 * i + 1]);
        ctx.moveTo(lp[4 * j + 2], lp[4 * j + 3]); for (let i = j + 1; i <= j1; i++) ctx.lineTo(lp[4 * i + 2], lp[4 * i + 3]);
        ctx.stroke();
        ctx.globalAlpha = ga * k * 0.55; ctx.lineWidth = 1.3; ctx.strokeStyle = '#0b0b0e';
        ctx.beginPath();
        for (let i = j; i <= j1; i++) { const c = cU[i] * c0 - sU[i] * s0, sn = sU[i] * c0 + cU[i] * s0, x = C.x + rU[i] * c, y = C.y + rU[i] * sn; if (i === j) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.stroke();
      }
      j = j1;
    }
    ctx.globalAlpha = ga;
  }

  /**
   * s = playhead 0..1 (the disc is rotated so the playhead sits under the stylus);  /**
   * s = playhead 0..1 (the disc is rotated so the playhead sits under the stylus); wv = waveform amount 0..1; dust 0..1 wear haze.
   * rec (optional) = another record's { env, label } (the outgoing one during a record change, see snapshot()).
   */
  drawDisc(ctx, s, wv = 1, dust = 0, rec = null) {
    const g = this._grads(ctx);
    const env = rec ? rec.env : this.env;
    const phi = phiOf(s);
    ctx.save();
    ctx.beginPath(); ctx.arc(C.x, C.y, RDISC, 0, TAU7); ctx.fillStyle = g.body; ctx.fill();
    if (g.cone) { ctx.beginPath(); ctx.arc(C.x, C.y, RDISC, 0, TAU7); ctx.fillStyle = g.cone; ctx.fill(); }
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255,255,255,.11)'; ctx.beginPath(); ctx.arc(C.x, C.y, RDISC - 1.5, 0, TAU7); ctx.stroke();
    ctx.lineWidth = 14; ctx.strokeStyle = 'rgba(255,255,255,.022)'; ctx.beginPath(); ctx.arc(C.x, C.y, RDISC - 12, 0, TAU7); ctx.stroke();
    if (wv > 0 || true) {   // the spiral is always drawn (wv only scales the playhead magnification)
      fillRibbon(this.pts, this.tables, env, s, wv, phi);
      const iS = playIndex(s);
      const [a0, a1] = highlightRange(iS);
      this._ribbon(ctx, 0, a0, 'rgba(128,128,140,.62)');      // played, outside the loupe
      this._ribbon(ctx, a1, M - 1, 'rgba(214,214,224,.88)');  // still to play
      this._loupe(ctx, env, s, wv, phi, iS, a0, a1);
    }
    // label + spindle
    ctx.beginPath(); ctx.arc(C.x, C.y, 226, 0, TAU7); ctx.fillStyle = '#0b0b0c'; ctx.fill();
    ctx.save(); ctx.translate(C.x, C.y); ctx.rotate(phi);
    const lab = rec ? rec.label : this.labelArt || this.label;
    if (lab) ctx.drawImage(lab, -217, -217, 434, 434);
    ctx.restore();
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.arc(C.x, C.y, 216, 0, TAU7); ctx.stroke();
    ctx.beginPath(); ctx.arc(C.x, C.y, 17, 0, TAU7); ctx.fillStyle = g.spindle; ctx.fill();
    if (dust > 0.001) {   // the old wear haze, kept: more plays = a faint dusty rim
      ctx.globalAlpha = Math.min(0.28, dust * 0.16);
      ctx.beginPath(); ctx.arc(C.x, C.y, RDISC * 0.86, 0, TAU7); ctx.fillStyle = g.haze; ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** A copy of the record on the platter (grooves + label), for drawing it while it leaves; `into` is reused between changes. */
  snapshot(into = null) {
    const o = into && into.env.n === this.env.n ? into : { env: { n: this.env.n, hi: new Float32Array(this.env.n), lo: new Float32Array(this.env.n) }, label: null, cv: null };
    o.env.hi.set(this.env.hi); o.env.lo.set(this.env.lo);
    const lab = this.labelArt || this.label;
    if (lab && lab === this.labelArt && typeof document !== 'undefined') {   // the album label canvas is repainted for the next album: copy it
      if (!o.cv) { o.cv = document.createElement('canvas'); o.cv.width = o.cv.height = 434; }
      const c = o.cv.getContext('2d'); c.clearRect(0, 0, 434, 434); c.drawImage(lab, 0, 0, 434, 434);
      o.label = o.cv;
    } else o.label = lab;
    return o;
  }

  /** A soft contact shadow under a lifted record (h = height 0..1). Call with the record's own matrix set; ox / oy / blur in device px. */
  drawLiftShadow(ctx, h, ox, oy, blur) {
    if (h <= 0.001) return;
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${(0.35 + 0.3 * h).toFixed(3)})`; ctx.shadowBlur = blur; ctx.shadowOffsetX = ox; ctx.shadowOffsetY = oy;
    ctx.beginPath(); ctx.arc(C.x, C.y, RDISC - 2, 0, TAU7); ctx.fillStyle = '#000'; ctx.fill();
    ctx.restore();
  }

  /**
   * The dot-matrix display. opts = { portrait, active, mode (0 name+pips / 1 EQ), name, trackCount, trackIndex, now (ms), vals (EQ 0..1 x13 | null) }
   */
  drawDisplay(ctx, o) {
    const g = this._grads(ctx), lit = this.lit;
    ctx.save(); ctx.translate(DISP.x, DISP.y); if (o.portrait) ctx.rotate(-Math.PI / 2);
    ctx.beginPath(); ctx.arc(0, 0, D.R_BEZEL, 0, TAU7); ctx.fillStyle = HY.void; ctx.fill();
    ctx.lineWidth = 2.2; ctx.strokeStyle = g.bezel; ctx.beginPath(); ctx.arc(0, 0, 107, 0, TAU7); ctx.stroke();
    let any = false;
    if (o.active) {
      lit.fill(0); any = true;
      if (o.mode === 0) {
        const nm = o.name || '';
        if (!o.msg && nm !== 'LOADING...' && nm.length > D.FIT_CHARS) {   // a 25-column window shows ~4 letters: a long title scrolled through it reads as fragments ("ALLY", "QUI"), so the display shows the track number and the stage prints the title
          D.fillName(lit, D.textColsCached(String((o.trackIndex | 0) + 1).padStart(2, '0')), -5);
        } else {
          const cols = D.textColsCached(nm);
          D.fillName(lit, cols, nm.length <= D.FIT_CHARS ? -Math.floor((D.DN * 2 + 1 - (nm.length * 6 - 1)) / 2) : D.scrollOffset(o.now / 1000, cols.length));
        }
        D.fillPips(lit, D.pipLayout(o.trackCount, o.trackIndex));
      } else if (o.vals) D.fillEq(lit, o.vals, this.eqHold);
    }
    const R2 = D.R_USE * D.R_USE, W2 = D.GRID, P = D.DP;
    ctx.fillStyle = HY.key; ctx.beginPath();
    for (let j = -D.DN; j <= D.DN; j++) for (let i = -D.DN; i <= D.DN; i++) { const x = i * P, y = j * P; if (x * x + y * y > R2) continue; ctx.moveTo(x + D.R_UNLIT, y); ctx.arc(x, y, D.R_UNLIT, 0, TAU7); }
    ctx.fill();
    if (any) {
      ctx.fillStyle = HY.ink; ctx.beginPath();
      for (let j = -D.DN; j <= D.DN; j++) for (let i = -D.DN; i <= D.DN; i++) { if (lit[(j + D.DN) * W2 + (i + D.DN)] !== 1) continue; const x = i * P, y = j * P; if (x * x + y * y > R2) continue; ctx.moveTo(x + D.R_LIT, y); ctx.arc(x, y, D.R_LIT, 0, TAU7); }
      ctx.fill();
      ctx.fillStyle = HY.screenDim; ctx.beginPath();
      for (let j = -D.DN; j <= D.DN; j++) for (let i = -D.DN; i <= D.DN; i++) { if (lit[(j + D.DN) * W2 + (i + D.DN)] !== 2) continue; const x = i * P, y = j * P; ctx.moveTo(x + D.R_PIP, y); ctx.arc(x, y, D.R_PIP, 0, TAU7); }
      ctx.fill();
      ctx.globalAlpha = 0.16; ctx.fillStyle = HY.ink; ctx.beginPath();
      for (let j = -D.DN; j <= D.DN; j++) for (let i = -D.DN; i <= D.DN; i++) { if (lit[(j + D.DN) * W2 + (i + D.DN)] !== 1) continue; const x = i * P, y = j * P; if (x * x + y * y > R2) continue; ctx.moveTo(x + D.R_GLOW, y); ctx.arc(x, y, D.R_GLOW, 0, TAU7); }
      ctx.fill(); ctx.globalAlpha = 1;
    } else { ctx.fillStyle = rgba(HY.ink, 0.35); ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU7); ctx.fill(); }
    ctx.restore();
  }

  /**
   * Silent-seek ghost (the old needle-fx overlay, re-expressed on the chord): a dashed ring at the groove radius under the stylus
   * position `s`, a marker on the chord, a pill label, and after a set-down an expanding ripple.
   *   ghost = { s, label, gap }, drop = { s, t (0..1) } | null
   */
  drawGhost(ctx, ghost, drop, portrait, k = 1) {   // drawn in the DISC frame (k = its scale, so the pill keeps its stage size)
    if (!ghost && !drop) return;
    ctx.save();
    if (ghost) {
      const r = rOf(ghost.s), p = toDisc(Tp(ghost.s));
      const tone = ghost.gap ? HY.warning : this.accent || HY.accent;   // a seek into a gap: the warning signal (and a thicker ring), else the user's accent
      ctx.strokeStyle = rgba(tone, 0.85);
      ctx.lineWidth = ghost.gap ? 3 : 2; ctx.setLineDash([9, 9]);
      ctx.beginPath(); ctx.arc(C.x, C.y, r, 0, TAU7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = tone; ctx.beginPath(); ctx.arc(p.x, p.y, 8 / k, 0, TAU7); ctx.fill();
      if (ghost.label) {
        // the time pill stands past the arm's head, on the line of the arm (R2-20): the arm is drawn above this canvas, and a pill beside the
        // stylus slid under it at every point of the sweep. Along the arm, beyond its rounded end, nothing covers it at any disc size.
        ctx.font = '600 24px Archivo, system-ui, sans-serif';
        const w = ctx.measureText(ghost.label).width + 28;
        const lc = toDisc(timePillAt(ghost.s, w, portrait));
        ctx.translate(lc.x, lc.y); ctx.scale(1 / k, 1 / k); if (portrait) ctx.rotate(-Math.PI / 2);
        ctx.fillStyle = rgba(HY.key, 0.9); ctx.strokeStyle = rgba(HY.ink, 0.18); ctx.lineWidth = 1.5;
        pill(ctx, -w / 2, -22, w, 44); ctx.fill(); ctx.stroke();
        ctx.fillStyle = HY.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(ghost.label, 0, 1);
      }
    }
    if (drop && drop.t < 1) {
      const k = drop.t;
      ctx.strokeStyle = rgba(this.accent || HY.accent, +(0.7 * (1 - k)).toFixed(3)); ctx.lineWidth = 6 * (1 - k) + 1;
      ctx.beginPath(); ctx.arc(C.x, C.y, rOf(drop.s) + 28 * (1 - Math.pow(1 - k, 2)), 0, TAU7); ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Where the seek-time pill's centre goes, in STAGE units, for arm position s and a pill w x 44 (stage units; on screen it is upright, so in
 * portrait its long side runs along stage y): on the arm's line, past its head end by a margin plus the pill's own half-extent along it. Pure.
 */
export function timePillAt(s, w, portrait, margin = 40) {   // 40: clear even of the arm a frame later while the finger sweeps it fast
  const T = Tp(s), ux = -Math.cos(AD), uy = Math.sin(AD);              // the arm's direction, from the carriage toward the head
  const ax = portrait ? 22 : w / 2, ay = portrait ? w / 2 : 22;        // the pill's half-size along stage x and y
  const half = Math.abs(ux) * ax + Math.abs(uy) * ay;                  // its half-extent along the arm's line
  const off = (ARM_BAR.x + ARM_BAR.w - DS) + margin + half;            // from the stylus, past the head end
  return { x: T.x + ux * off, y: T.y + uy * off };
}

function pill(ctx, x, y, w, h) {
  const r = h / 2;
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
