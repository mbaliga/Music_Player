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

test('one tape: the crate centres it (nothing recedes behind it); many: the row keeps its room up and to the left', () => {
  const many = crateGeometry(360, 560), one = crateGeometry(360, 560, 1);
  assert.equal(one.cx, 180);
  assert.ok(Math.abs(one.cy - (560 - INFO_H.portrait) / 2) < 1e-6 || one.cy < many.cy, `lone cy ${one.cy} vs ${many.cy}`);
  assert.ok(one.cy - one.caseH / 2 < many.cy - many.caseH / 2, 'the lone case starts higher: no empty band over it');
  assert.ok(one.info.y + INFO_H.portrait <= 560 + 1e-9, 'its name and keys still fit under it');
  assert.deepEqual(crateGeometry(360, 560, 5), many);
  const land = crateGeometry(915, 300, 1);
  assert.ok(land.landscape && land.cx === 457.5);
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

test('landscape: the name and the keys get one row under the case (wider than a small case, never past the stage)', () => {
  for (const [w, h] of [[695, 196], [915, 300], [520, 200]]) {
    const g = crateGeometry(w, h);
    assert.ok(g.info.w >= Math.min(380, w - g.info.x - 12) - 1e-6, `${w}x${h}: info ${g.info.w}`);
    assert.ok(g.info.x + g.info.w <= w - 12 + 1e-6, `${w}x${h}: ends inside the stage`);
    assert.ok(g.info.w >= g.caseW);
  }
  const p = crateGeometry(360, 600);
  assert.equal(p.info.w, p.caseW, 'portrait keeps the info block the width of the case');
});
