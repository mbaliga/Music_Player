// cassette-pocket.test.mjs — round 1 fixes on the mixtape player: the default Pocket player (the owner's Walkman reference: R1-10),
// winding the tape with a finger round a reel (R1-23), and the cassette screens' colours coming from Hyle tokens (R1-01).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SPIN, OMEGA_MID, spinProgress, spinTapeSeconds } from '../src/cassette/reels-physics.js';
import { WALKMAN, WALKMAN_SVG, walkmanKeys, counterText } from '../src/cassette/walkman.js';
import { SKINS, SKIN_IDS, DEFAULT_SKIN } from '../src/cassette/players.js';
import { Cassette } from '../src/cassette/index.js';
import { NEW_TAPE_STYLE_ID, createMixtape, cassetteStyles } from '../src/mixtape.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} !~ ${b}`);
const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// ── R1-23: drag-to-wind maths ─────────────────────────────────────────────────────────────────────────────────────────────────
test('a finger round a reel winds the side by the angle: one counter-clockwise turn = 2π·GAIN/OMEGA_MID seconds of tape', () => {
  const tapeSec = 900, perTurn = 2 * Math.PI * SPIN.GAIN / OMEGA_MID;
  let p = 0.5;
  for (let i = 0; i < 60; i++) p = spinProgress(p, -2 * Math.PI / 60, 1 / 60, tapeSec);   // one turn in a second
  near(p, 0.5 + perTurn / tapeSec, 1e-9);
  // clockwise winds back by the same amount
  for (let i = 0; i < 60; i++) p = spinProgress(p, 2 * Math.PI / 60, 1 / 60, tapeSec);
  near(p, 0.5, 1e-9);
});

test('the wind rate follows the angular velocity, capped at the fastest hold-wind', () => {
  const tapeSec = 1800, dt = 0.016;
  const slow = spinProgress(0.5, -0.05, dt, tapeSec) - 0.5, fast = spinProgress(0.5, -0.1, dt, tapeSec) - 0.5;
  near(fast, 2 * slow, 1e-12);                                   // twice the turn in the same time = twice the tape
  const flick = spinProgress(0.5, -40, dt, tapeSec) - 0.5;       // far past the cap
  near(flick, SPIN.MAX_MUL * dt / tapeSec, 1e-12);
  near(spinTapeSeconds(-40, dt), SPIN.MAX_MUL * dt);
});

test('winding stops at either end of the side and never jumps on bad input', () => {
  assert.equal(spinProgress(0.999, -50, 1, 100), 1);
  assert.equal(spinProgress(0.001, 50, 1, 100), 0);
  assert.equal(spinProgress(0.4, -1, 0.1, 0), 0.4);              // a side with no length does not move
  assert.equal(spinProgress(0.4, -1, 0.1, NaN), 0.4);
  assert.equal(spinProgress(0.4, NaN, 0.1, 600), 0.4);
  assert.equal(spinProgress(NaN, -1, 0.1, 600) >= 0, true);
});

test('the player follows the finger: mixtape-ui winds through spinProgress, and the counter reads the wound position', () => {
  const ui = rd('src/mixtape-ui.js');
  assert.match(ui, /spinProgress\(w\.p, dTheta, dt, tapeSec\)/);
  assert.match(ui, /w\.time = loc\.frac \* \(p\.sideDurs\[side\]\[loc\.index\] \|\| 0\)/);   // the counter follows the tape while winding
});

// ── R1-10: the Pocket player (the owner's Walkman) ────────────────────────────────────────────────────────────────────────────
test('the Pocket player is the default look, with the deck and the player one tap away', () => {
  assert.equal(DEFAULT_SKIN, 'walkman');
  assert.deepEqual([...SKIN_IDS], ['walkman', 'deck', 'player']);
  assert.equal(SKINS.walkman.name, 'Pocket');
  assert.ok(!/walkman|sony/i.test(SKINS.walkman.name + ' ' + SKINS.walkman.note), 'no brand word on the look');
});

test('the chassis prints RUNOUT on top and BALIGA on the cap, and no stereo, arrow or Dolby text', () => {
  const words = [...WALKMAN_SVG.matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1].trim());
  assert.deepEqual(words, ['RUNOUT', 'BALIGA']);
  assert.match(WALKMAN_SVG, /rotate\(90\)[^>]*>BALIGA</, 'BALIGA is set vertically');
  assert.ok(!/stereo|dolby|walkman|auto reverse|◀|▶|→|←/i.test(WALKMAN_SVG));
  for (const k of walkmanKeys()) assert.ok(!['RUNOUT', 'BALIGA'].includes(k.label));
});

test('the keys sit on the rail without overlapping, and stay real touch targets at phone size', () => {
  const keys = walkmanKeys(), R = WALKMAN.rail;
  assert.deepEqual(keys.map((k) => k.id), ['rew', 'play', 'stop', 'ff', 'auto', 'flip', 'eject']);
  for (const k of keys) {
    assert.ok(k.x >= 36 && k.x + k.w <= 964 && k.y >= R.y && k.y + k.h + 9 <= R.y + R.h, `${k.id} on the rail`);
    for (const o of keys) if (o !== k) assert.ok(k.x + k.w <= o.x || o.x + o.w <= k.x || k.y + k.h <= o.y || o.y + o.h <= k.y, `${k.id} overlaps ${o.id}`);
  }
  // the smallest the player is drawn: 915 x 412 landscape (the host is (412 - 16) * W/H wide) and a 320 px portrait phone
  for (const width of [(412 - 16) * WALKMAN.W / WALKMAN.H, 320 - 24]) {
    const s = width / WALKMAN.W;
    for (const k of keys) assert.ok(k.w * s >= 44 && k.h * s >= 44, `${k.id} is ${Math.round(k.w * s)} x ${Math.round(k.h * s)} px at ${Math.round(width)} px`);
  }
});

test('the tape fits its window (landscape, the label readable), clear of the cap and the rail', () => {
  const sk = SKINS.walkman, w = sk.win;
  const tapeW = sk.len, tapeH = sk.len * 495 / 792;
  assert.equal(sk.rot, 0);
  assert.ok(sk.at[0] - tapeW / 2 >= w.x && sk.at[0] + tapeW / 2 <= w.x + w.w, 'fits across');
  assert.ok(sk.at[1] - tapeH / 2 >= w.y && sk.at[1] + tapeH / 2 <= w.y + w.h, 'fits down');
  assert.ok(w.x + w.w < 856, 'the window ends before the cap');
  assert.ok(w.y + w.h < WALKMAN.rail.y, 'the window ends above the rail');
});

test('the counter reads mm:ss', () => {
  assert.equal(counterText(0), '00:00'); assert.equal(counterText(61.9), '01:01'); assert.equal(counterText(-3), '00:00');
  assert.equal(counterText(NaN), '00:00'); assert.equal(counterText(99 * 60 + 80), '99:59');
});

test('the Pocket tape: tan label, an orange / red / white upright stripe band, no printed words; new tapes start in it', () => {
  const st = Cassette.style('pocket');
  assert.ok(st && st.name === 'Pocket');
  assert.equal(NEW_TAPE_STYLE_ID, 'pocket');
  assert.ok(cassetteStyles().some((s) => s.id === NEW_TAPE_STYLE_ID));
  const tan = st.slots.panel.toLowerCase();
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(tan.slice(i, i + 2), 16));
  assert.ok(r > g && g > b && r - b > 50 && r > 150, `the label is tan (${tan})`);
  const deco = st.deco({ S: st.slots });
  const stripes = [...deco.matchAll(/<rect x="(\d+)" y="34" width="(\d+)" height="333"[^>]*fill="(#[0-9A-Fa-f]+)"/g)];
  assert.equal(stripes.length, 3, 'three upright stripes');
  for (let i = 1; i < 3; i++) assert.equal(+stripes[i][1], +stripes[i - 1][1] + +stripes[i - 1][2], 'side by side');
  const m = Cassette.render({ style: 'pocket', text: { title: 'Late Night', subtitle: '', note: '', side: 'A' } });
  const printed = [...m.matchAll(/>([^<>]{2,})<\/text>/g)].map((x) => x[1]).join('|');
  assert.ok(/late night/i.test(printed) && !/stereo|dolby|type|normal|bias/i.test(printed), printed);
  assert.equal(createMixtape({ id: 'x', cfg: { style: NEW_TAPE_STYLE_ID } }).cfg.style, 'pocket');
});

// ── R1-01: colours ────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('no private amber: the cassette screens take the Hyle accent (the user\'s choice) and Hyle tokens', () => {
  const css = rd('src/cassette/cassette.css');
  for (const f of ['src/cassette/cassette.css', 'src/cassette/players.js', 'src/cassette/walkman.js', 'src/mixtape-ui.js', 'src/cassette/editor.js', 'src/cassette/editor-songs.js']) {
    const t = rd(f);
    assert.ok(!/#ffb347|255,\s*179,\s*71|#ff9f43|#ff9230|#D92D26|#8fb4ff/i.test(t), `${f} still has the private amber or its friends`);
  }
  assert.match(css, /--cs-accent:\s*var\(--violet/);
  // UI chrome uses tokens: the literal colours left are the chassis, the back of the case and the jackets (artwork), all named
  const lines = css.split('\n').filter((l) => /#[0-9a-f]{3,8}\b/i.test(l));
  for (const l of lines) assert.match(l, /^\.(sk-deck\{|sk-player\{|sk-player \.label|bk-card|cj-)/, `a hand-typed colour in UI chrome: ${l.slice(0, 90)}`);
  const hex = (css.match(/#[0-9a-f]{3,8}\b/gi) || []).length, vars = (css.match(/var\(--/g) || []).length;
  assert.ok(hex <= 12 && vars > 200, `hex ${hex}, var ${vars}`);
});

test('a chosen option carries a cue besides colour (the owner cannot rely on hue)', () => {
  const css = rd('src/cassette/cassette.css');
  assert.match(css, /\.ed-gauge\.on \.g-top b::before\{content:/);           // a mark on the chosen side
  assert.match(css, /\.ed-sty\[aria-pressed="true"\]::after\{content:'\\2713'/); // a check on the chosen look
  assert.match(rd('src/hyle/hyle.css'), /\.hy-cells > \.hy-cell\[aria-selected="true"\] \{[^}]*font-weight: 650/);   // the chosen tab (a Hyle cell) is bolder
  assert.match(css, /\.tp-songs li\.now::before\{content:'\\25B6/);           // the song under the head is marked
});
