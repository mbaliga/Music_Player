// R3-16: no text on the Booth plate crosses a ring or the knob. The words live in the bands above and below the face (fx.css, ui.js);
// the zone names drawn on the face fit their zones and the light ring, and always stand on the side away from the knob.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FACE, sliceZones, zoneLabels, pickDir, labelHitsKnob, knobRadius, ringInner, fitInKnob } from '../src/fx/plate-geom.js';
import { divisionFromDrag } from '../src/fx/gesture.js';

const SIZES = [85, 92, 118, 144, 165, 210];   // half-widths of the face: the narrowest landscape plate up to the widest portrait one

test('zones run 1/1 outside to 1/16 inside, matching the gesture (inward = shorter)', () => {
  const z = sliceZones(100);
  assert.deepEqual(z.map((x) => x.div), ['1/1', '1/2', '1/4', '1/8', '1/16']);
  for (let i = 1; i < z.length; i++) assert.ok(z[i].r1 <= z[i - 1].r0 + 1e-9 && z[i].r0 < z[i - 1].r0);
  assert.equal(divisionFromDrag('1/4', 0.5, 0.3), '1/8', 'sliding inward picks a shorter slice: the zone drawn further in');
});

test('every zone name sits inside its own zone, corners included, and inside the light ring', () => {
  for (const R of SIZES) for (const dir of [1, -1]) {
    const zs = sliceZones(R);
    for (const [i, l] of zoneLabels(R, dir).entries()) {
      const z = zs[i], near = Math.min(Math.abs(l.top), Math.abs(l.bottom)), far = Math.max(Math.abs(l.top), Math.abs(l.bottom));
      assert.ok(near >= z.r0 + FACE.gap - 1e-9, `R ${R} ${l.div}: clear of its inner line`);
      assert.ok(Math.hypot(l.hw, far) <= Math.min(z.r1, ringInner(R)) - FACE.gap + 1e-9, `R ${R} ${l.div}: corners inside its outer line and the ring`);
      assert.ok(l.font >= 8, `R ${R}: readable`);
    }
  }
});

test('wherever the knob goes, the zone names are on the other side and never under it', () => {
  for (const R of SIZES) {
    let dir = 1;
    for (let a = 0; a < 720; a += 3) for (const u of [0, 0.15, 0.4, 0.7, 1]) {
      const r = R * FACE.rIn + u * R * (FACE.rOut - FACE.rIn), t = (a * Math.PI) / 180;
      const knob = { x: r * Math.cos(t), y: r * Math.sin(t) };
      dir = pickDir(R, knob, dir);
      assert.ok(!zoneLabels(R, dir).some((l) => labelHitsKnob(l, knob, R)), `R ${R} knob at ${a}° u ${u}`);
    }
    // resting knob at the top (as drawn when nothing is held): the names go below
    assert.equal(pickDir(R, { x: 0, y: -(R * FACE.rIn + 0.55 * R * (FACE.rOut - FACE.rIn)) }, 1), 1);
  }
});

test('the word on the resting knob fits inside it', () => {
  for (const R of SIZES) { const r = knobRadius(R); const f = fitInKnob(r, (s) => s * 2.9); assert.ok(f * 2.9 <= r * 1.5 || f === 7); }
});

test('no word is placed over the face: the plate is head / face / foot, and the hints fit two lines', async () => {
  const ui = await readFile(new URL('../src/fx/ui.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../src/fx/fx.css', import.meta.url), 'utf8');
  assert.match(ui, /class: 'fx-plate-head'[\s\S]*class: 'fx-face' \}, pad\)[\s\S]*class: 'fx-plate-foot'/);
  for (const sel of ['.fx-plate-top', '.fx-psub', '.fx-ax', '.fx-hint']) assert.ok(!new RegExp(`\\${sel} \\{[^}]*position: absolute`).test(css), `${sel} is in the flow`);
  const { HINTS, AXES, NO_BLEND, plateSub } = await import('../src/fx/ui.js');
  for (const t of Object.values(HINTS)) assert.ok(t.length <= 50, t);
  for (const a of Object.values(AXES)) for (const t of [a.x, a.y]) assert.ok(t.length <= 22, t);
  for (const t of Object.values(NO_BLEND)) assert.ok((HINTS.scratch + ' · ' + t).length <= 56, t);   // measured: two lines at the 154 px landscape foot
  assert.equal(plateSub({ beat: { bpm: 117.53 }, sliceMs: 128.2 }), '117.5 BPM · 128 ms loop');
  assert.equal(plateSub({ beat: { bpm: 120, fixed: true }, sliceMs: 125 }), 'Steady beat · 125 ms loop');
  assert.equal(plateSub({ analysing: true }), 'Finding the tempo…');
  assert.equal(plateSub({ tempo: false }), '');
});
