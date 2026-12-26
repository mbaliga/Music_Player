// The groove shows the music: a track with real dynamics (swells, quiet passages, gaps) gives a groove whose thickness varies a lot, both
// where the disc is magnified under the needle and on the far turns; a steady tone gives an even groove. (Madhav: "the lines on the disc ...
// are supposed to be of variable thickness to show the actual music playing".)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, computePeaks, fillRibbon, makeTables, M, AMP } from '../src/turntable/spiral.js';

const SR = 8000, SEC = 20, N = SR * SEC;
const dynamic = (i) => { const t = i / SR; const swell = 0.12 + 0.88 * Math.abs(Math.sin(Math.PI * t * 0.35)); const gap = (t % 2.5) < 0.3 ? 0.02 : 1; return Math.sin(2 * Math.PI * 220 * t) * swell * gap; };
const steady = (i) => 0.4 * Math.sin(2 * Math.PI * 220 * i / SR);
const spread = (env, i0, i1) => { const v = []; for (let i = i0; i <= i1; i++) v.push(env.hi[i] - env.lo[i]); v.sort((a, b) => a - b); return { p10: v[Math.floor(v.length * 0.1)], p90: v[Math.floor(v.length * 0.9)] }; };

test('a track with dynamics gives a groove of widely varying height; a steady tone an even one', () => {
  const a = makeEnv(); computePeaks(a, dynamic, N, 0, 999);
  const b = makeEnv(); computePeaks(b, steady, N, 0, 999);
  const sa = spread(a, 0, 999), sb = spread(b, 0, 999);
  assert.ok(sa.p90 > 1.6 && sa.p10 < 0.8, `dynamic: p10 ${sa.p10.toFixed(2)} p90 ${sa.p90.toFixed(2)}`);
  assert.ok(sb.p90 - sb.p10 < 0.05, `steady: p10 ${sb.p10.toFixed(2)} p90 ${sb.p90.toFixed(2)}`);
});

test('the drawn ribbon is visibly thicker on loud bins than on quiet ones, magnified and on the far turns', () => {
  const T = makeTables(), env = makeEnv(); computePeaks(env, dynamic, N, 0, M - 1);
  const pts = new Float32Array(4 * M), s = 0.5; fillRibbon(pts, T, env, s, 1, 0);
  const width = (i) => Math.hypot(pts[4 * i] - pts[4 * i + 2], pts[4 * i + 1] - pts[4 * i + 3]);
  const range = (i0, i1) => { let lo = Infinity, hi = 0; for (let i = i0; i <= i1; i++) { const w = width(i); if (w < lo) lo = w; if (w > hi) hi = w; } return { lo, hi }; };
  const iS = Math.round(s * (M - 1)), near = range(iS - 60, iS + 60), far = range(200, 2000);
  assert.ok(near.hi - near.lo > 10, `magnified: ${near.lo.toFixed(1)}..${near.hi.toFixed(1)} disc units`);
  assert.ok(far.hi / far.lo > 2.2, `far turns: ${far.lo.toFixed(2)}..${far.hi.toFixed(2)} disc units (base ${AMP.base})`);
});
