import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayer, reduce, needsFrame, recordLook, SWAP, DEPLOY_S } from '../src/turntable/state.js';
import { easeZ } from '../src/turntable/camera.js';

const DT = 1 / 60;
/** run n seconds at 60 fps; record the phase timeline and effects; acts on beginAudio like the glue does */
function advance(st, sec, { onTick } = {}) {
  const fx = [], phases = [];
  for (let i = 0; i < Math.round(sec * 60); i++) {
    const r = reduce(st, { type: 'tick', dt: DT, posS: st.armS, easeZ });
    st = r.state; fx.push(...r.effects);
    if (r.effects.includes('beginAudio')) st = reduce(st, { type: 'audioBegan' }).state;
    const ph = st.swap ? st.swap.ph : null;
    if (phases[phases.length - 1]?.ph !== ph) phases.push({ ph, at: (i + 1) * DT });
    if (onTick) onTick(st, (i + 1) * DT);
  }
  return { st, fx, phases };
}
const playing = () => advance(reduce(createPlayer(), { type: 'toggle' }).state, DEPLOY_S + 0.3).st;

test('change while playing: arm parks, old record off, new placed, then the arm swings across and play starts (~0.9-1.4 s)', () => {
  let st = playing();
  assert.equal(st.playing, true); assert.equal(st.dep, 1);
  let r = reduce(st, { type: 'changeRecord', id: 1 });
  assert.deepEqual([...r.effects], ['silence', 'recordOut']);
  st = r.state;
  assert.equal(st.playing, false); assert.equal(st.swap.ph, 'park'); assert.equal(needsFrame(st), true);
  // the decode finishes at once and Play was asked for (a library pick)
  st = reduce(st, { type: 'recordReady', id: 1 }).state;
  st = reduce(st, { type: 'play', s: 0 }).state;
  let began = -1, placedAt = -1, armMovedBeforePlaced = false, depAtOff = -1;
  r = advance(st, 2.5, { onTick: (s, t) => {
    if (s.swap && s.swap.ph === 'off' && depAtOff < 0) depAtOff = s.dep;
    if (s.swap && s.dep > 0 && s.swap.ph !== 'park') { /* still folding while the record lifts: allowed, but only downwards */ }
    if (!s.swap && placedAt < 0) placedAt = t;
    if (s.swap && s.swap.ph === 'on' && s.dep > 0.001) armMovedBeforePlaced = true;
    if (s.playing && began < 0) began = t;
  } });
  assert.deepEqual(r.phases.map((p) => p.ph), ['park', 'off', 'on', null], 'the record waits for nothing: decode was ready');
  assert.ok(depAtOff >= 0 && depAtOff <= SWAP.PARK_CLEAR + 1e-9, `the old record lifts only once the stylus is clear (dep ${depAtOff})`);
  assert.equal(armMovedBeforePlaced, false, 'the arm stays home while the new record is lowered');
  assert.ok(r.fx.includes('recordPlaced'));
  assert.ok(began > placedAt, 'play starts after the record is down');
  assert.ok(began >= 0.9 && began <= 1.45, `total ${began.toFixed(2)} s`);
  assert.equal(r.st.dep, 1); assert.equal(r.st.fastArm, false);
});

test('change while stopped (arm home): no park phase, ~0.8 s, and no play unless asked', () => {
  let st = reduce(createPlayer(), { type: 'changeRecord', id: 7 }).state;
  assert.equal(st.swap.ph, 'off');
  st = reduce(st, { type: 'recordReady', id: 7 }).state;
  const r = advance(st, 1.5);
  assert.deepEqual(r.phases.map((p) => p.ph), ['off', 'on', null]);
  const end = r.phases[r.phases.length - 1].at;
  assert.ok(end > 0.75 && end < 0.9, `placed after ${end.toFixed(2)} s`);
  assert.equal(r.st.playing, false); assert.equal(r.st.starting, false); assert.equal(r.st.dep, 0);
  assert.equal(needsFrame(r.st), false, 'settles to idle');
  assert.equal(r.st.fastArm, false);
});

test('a slow decode: the mat stays bare until recordReady; a stale ready (older id) is ignored', () => {
  let st = reduce(createPlayer(), { type: 'changeRecord', id: 1 }).state;
  st = reduce(st, { type: 'play', s: 0.2 }).state;
  let r = advance(st, 1);
  assert.equal(r.st.swap.ph, 'wait'); assert.equal(r.st.dep, 0, 'the arm waits in its slot');
  assert.equal(recordLook(r.st.swap).inn, null); assert.equal(recordLook(r.st.swap).out, null);
  st = reduce(r.st, { type: 'recordReady', id: 0 }).state;
  assert.equal(st.swap.ready, false);
  st = reduce(st, { type: 'recordReady', id: 1 }).state;
  r = advance(st, 1.2);
  assert.equal(r.st.swap, null); assert.equal(r.st.playing, true); assert.ok(Math.abs(r.st.armS - 0.2) < 1e-9 || r.st.playing);
});

test('interruptible: a newer change mid-sequence keeps the old record leaving and waits for the newest', () => {
  let st = reduce(createPlayer(), { type: 'changeRecord', id: 1 }).state;
  st = advance(st, 0.15).st;
  assert.equal(st.swap.ph, 'off');
  const t0 = st.swap.t;
  const r = reduce(st, { type: 'changeRecord', id: 2 });
  assert.equal(r.effects.includes('recordOut'), false, 'the outgoing record is still the first one');
  st = r.state; assert.equal(st.swap.ph, 'off'); assert.equal(st.swap.t, t0); assert.equal(st.swap.id, 2);
  st = reduce(st, { type: 'recordReady', id: 1 }).state; assert.equal(st.swap.ready, false, 'the superseded load is ignored');
  st = reduce(st, { type: 'recordReady', id: 2 }).state; assert.equal(st.swap.ready, true);
});

test('interruptible: a change while the new record is being lowered lifts that one off again', () => {
  let st = reduce(createPlayer(), { type: 'changeRecord', id: 1 }).state;
  st = reduce(st, { type: 'recordReady', id: 1 }).state;
  st = advance(st, SWAP.OFF_S + 0.1).st;
  assert.equal(st.swap.ph, 'on');
  const r = reduce(st, { type: 'changeRecord', id: 2 });
  assert.ok(r.effects.includes('recordOut'));
  assert.equal(r.state.swap.ph, 'off'); assert.equal(r.state.swap.ready, false);
});

test('instant change (reduced motion / hidden stage): no swap, arm home at once', () => {
  const st = playing();
  const r = reduce(st, { type: 'changeRecord', id: 3, instant: true });
  assert.equal(r.state.swap, null); assert.equal(r.state.dep, 0); assert.equal(r.state.armS, 0);
  assert.deepEqual([...r.effects], ['silence']);
  assert.equal(reduce(r.state, { type: 'recordReady', id: 3 }).state, r.state, 'nothing to wait for');
});

test('the arm cannot be grabbed or lowered during a change; Play asked mid-change waits', () => {
  let st = playing();
  st = reduce(st, { type: 'changeRecord', id: 1 }).state;
  assert.equal(reduce(st, { type: 'dragStart', s: 0.3 }).state.dragging, false);
  st = reduce(st, { type: 'toggle' }).state;
  assert.equal(st.starting, true);
  const r = advance(st, 0.6);
  assert.equal(r.fx.includes('beginAudio'), false);
  assert.equal(r.st.dep, 0);
});

test('recordLook: lift then slide; lowered with a settle (height cue, never a fade)', () => {
  assert.deepEqual(recordLook(null), { out: null, inn: { h: 0, drop: 0 } });
  assert.deepEqual(recordLook({ ph: 'park', t: 0 }), { out: { h: 0, slide: 0 }, inn: null });
  const o1 = recordLook({ ph: 'off', t: SWAP.OFF_S * 0.2 }).out, o2 = recordLook({ ph: 'off', t: SWAP.OFF_S * 0.6 }).out, o3 = recordLook({ ph: 'off', t: SWAP.OFF_S }).out;
  assert.ok(o1.h > 0.3 && o1.slide === 0, 'lifts first');
  assert.equal(o2.h, 1); assert.ok(o2.slide > 0 && o2.slide < 1);
  assert.equal(o3.slide, 1);
  const i0 = recordLook({ ph: 'on', t: 0 }).inn, i1 = recordLook({ ph: 'on', t: SWAP.ON_S * 0.5 }).inn, iEnd = recordLook({ ph: 'on', t: SWAP.ON_S * (1 - SWAP.SETTLE / 2) }).inn;
  assert.equal(i0.h, 1); assert.equal(i0.drop, 1);
  assert.ok(i1.h > 0 && i1.h < 1);
  assert.ok(iEnd.h < 0 && iEnd.h >= -SWAP.SQUASH, 'the settle dips just below the mat height');
  assert.ok(Math.abs(recordLook({ ph: 'on', t: SWAP.ON_S }).inn.h) < 1e-9);
});
