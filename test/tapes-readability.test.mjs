// Readability on the Mixtapes screens (round 1, wave 2): the spine's printed ink reads at 4.5:1 on its paper, a lone tape sits centred
// in the crate (no empty band above it), and an editor note shows in place of its tab's status line for a while, then gives it back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crateGeometry, INFO_H } from '../src/cassette/crate-layout.js';

test('the spine ink is pushed until it reads at 4.5:1 on the paper; a readable ink is kept', async () => {
  const { readableInk, contrastRatio } = await import('../src/cassette/jacket.js');
  assert.ok(contrastRatio('#000000', '#ffffff') > 20.9);
  assert.equal(contrastRatio('#123456', 'nope'), 1);
  assert.equal(readableInk('#2b2a28', '#edebe3'), '#2b2a28');                 // already dark on cream: unchanged
  for (const [ink, paper] of [['#64708f', '#eef1f6'], ['#a59a85', '#e9dabd'], ['#c9c9c9', '#ffffff'], ['#3a3a3a', '#202020'], ['#888888', '#777777']]) {
    const out = readableInk(ink, paper);
    assert.ok(contrastRatio(out, paper) >= 4.5, `${ink} on ${paper} -> ${out} (${contrastRatio(out, paper).toFixed(2)})`);
  }
  assert.equal(readableInk('not a colour', '#fff'), 'not a colour');
});

test('one tape: the stack centres it (nothing stacked behind it); many: the spines stack above it', () => {
  const many = crateGeometry(360, 560), one = crateGeometry(360, 560, 1);
  assert.equal(one.cx, 180); assert.equal(one.fit, 0);
  assert.ok(one.cy < many.cy, `lone cy ${one.cy} vs ${many.cy}: the stack above pushes the chosen tape down`);
  assert.ok(one.info.y + INFO_H.portrait <= 560 + 1e-9, 'its name and keys still fit under it');
  assert.ok(many.cy - many.caseH / 2 - many.fit * many.gap >= 0 && many.fit >= 3, 'the spines above fit on screen');
  const land = crateGeometry(915, 300, 1);
  const left = land.cx - land.caseW / 2, right = land.info.x + land.info.w;
  assert.ok(land.landscape && land.side && Math.abs((left + right) / 2 - 457.5) < 1, `one tape: the case and its name column sit centred together (${left}..${right})`);
});

test('an editor note takes the status line for its time, then the line is repainted with its own text', async () => {
  const { createFlash } = await import('../src/cassette/editor-songs.js');
  let t = 1000, ended = 0;
  const f = createFlash(() => { ended++; }, () => t);
  assert.equal(f.text(), null);
  f.show('Added 7 songs to side A.', { ms: 2000 });
  assert.deepEqual({ ...f.text() }, { text: 'Added 7 songs to side A.', bad: false, until: 3000 });
  f.show('Side A is full', { bad: true, ms: 2000 });
  assert.equal(f.text().text, 'Side A is full'); assert.equal(f.text().bad, true);
  t = 3001; assert.equal(f.text(), null, 'past its time the note is gone even before the timer fires');
  f.show(''); assert.equal(f.text(), null, 'an empty note is not shown');
  f.clear();
  const g = createFlash(() => { ended++; });
  g.show('Moved “Blip” to side B.', { ms: 20 }); g.clear();
  const h = createFlash(() => { ended += 10; });
  h.show('Added “Blip” to side A.', { ms: 20 });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(ended, 10, 'a cleared note does not call back; one that runs out repaints its line');
});

test('landscape (R5-12): the name and keys get a column beside the case, at least SIDE_INFO_MIN wide, never past the stage, and the case is bigger for it', async () => {
  const { SIDE_INFO_MIN, JACKET_ASPECT } = await import('../src/cassette/crate-layout.js');
  for (const [w, h] of [[695, 196], [915, 300], [520, 200], [535, 178]]) {
    const g = crateGeometry(w, h);
    assert.ok(g.side, `${w}x${h}: beside`);
    assert.ok(g.info.w >= SIDE_INFO_MIN - 1e-6, `${w}x${h}: info ${g.info.w}`);
    assert.ok(g.info.x + g.info.w <= w - 12 + 1e-6, `${w}x${h}: ends inside the stage`);
    const under = Math.min(w * 0.4, (h - INFO_H.landscape - 36) / JACKET_ASPECT, 420);
    assert.ok(g.caseW > under * 1.12, `${w}x${h}: case ${g.caseW.toFixed(0)} vs ${under.toFixed(0)} with the name under it`);
  }
  for (const [w, h] of [[430, 200]]) {
    const g = crateGeometry(w, h);
    assert.ok(!g.side && g.info.x + g.info.w <= w - 12 + 1e-6 && g.info.w >= g.caseW, `${w}x${h}: a narrow stage keeps the row under the case`);
  }
  const p = crateGeometry(360, 600);
  assert.equal(p.info.w, p.caseW, 'portrait keeps the info block the width of the case');
});
