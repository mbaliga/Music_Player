// Round 3 tape fixes: the tape packs show through every look's reel window (R3-03), spines shorten by words (R3-09),
// and a note never cuts a name (R3-21).
import test from 'node:test';
import assert from 'node:assert/strict';

const hex = (c) => { const m = /^#([0-9a-f]{6})$/i.exec(c); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const lum = (c) => { const [r, g, b] = hex(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

test('R3-03: the tape packs are brown with a dark rim and a lit edge, in every look', async () => {
  const { Cassette } = await import('../src/cassette/index.js');
  const { TAPE_FILL, TAPE_RIM, TAPE_LIT, packR, famFor } = await import('../src/cassette/reels-physics.js');
  const [r, g, b] = hex(TAPE_FILL);
  assert.ok(r > g && g > b && lum(TAPE_FILL) > 0.03, `the tape is a brown, not near-black (${TAPE_FILL})`);
  const styles = Cassette.styles();
  assert.ok(styles.length >= 37);
  for (const st of styles) {
    const svg = Cassette.render({ style: st.id, static: true, reelStandIns: true, progress: 0 });
    const packs = svg.match(/<circle data-pack [^>]*>/g) || [];
    assert.equal(packs.length, 2, st.id);
    for (const p of packs) assert.match(p, /fill="url\(#[^)]+-tape\)"/, `${st.id}: the pack wears the wound-tape gradient`);
    assert.match(svg, /<circle data-edge [^>]*stroke="url\(#[^)]+-tlit\)"/, `${st.id}: the pack has a lit edge`);
    // whatever the window colour, either the dark rim or the lit edge stands out from it
    const win = (st.slots && st.slots.window) || '#312E27';
    if (hex(win)) assert.ok(Math.max(contrast(TAPE_RIM, win), contrast(TAPE_LIT, win)) >= 3, `${st.id}: the pack's outline reads on its ${win} window`);
    // a side's start: the supply reel full, the take-up empty (just the core)
    const f = famFor(st);
    assert.ok(packR(f, 'left', 0) > packR(f, 'right', 0) * 1.8, `${st.id}: full supply, empty take-up at the start`);
  }
});

test('R3-09: a spine name shortens by whole words, never mid-word', async () => {
  const { spineForms } = await import('../src/cassette/jacket.js');
  assert.deepEqual(spineForms('Short Cuts / Tiny Tapes'), ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']);
  assert.deepEqual(spineForms('Double Set · CD 1 / Cold Front'), ['Double Set · CD 1 / Cold Front', 'Double Set · CD 1', 'Double Set · CD', 'Double Set', 'Double']);
  assert.deepEqual(spineForms('Blips'), ['Blips']);
  for (const f of spineForms('Various Voices / Various Artists')) assert.ok(!/[·/\s]$/.test(f) && !f.includes('…'), f);
});

test('R3-09: fitSpine writes the longest form that fits, and re-measures', async () => {
  const { fitSpine } = await import('../src/cassette/jacket.js');
  const el = { textContent: '', clientWidth: 100, get scrollWidth() { return this.textContent.length * 9; } };
  assert.equal(fitSpine(el, ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']), 'Short Cuts');
  el.clientWidth = 300; assert.equal(fitSpine(el, ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']), 'Short Cuts / Tiny Tapes');
  el.clientWidth = 40; assert.equal(fitSpine(el, ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']), 'Short');
});

test('R7: a spine form that overflows by a fraction of a pixel is not taken (it would show an ellipsis); with no room even for the last form it is written smaller', async () => {
  const { fitSpine } = await import('../src/cassette/jacket.js');
  // the page measures to the fraction: each letter is 9.02 px, the box 207.2 px wide; whole-pixel scrollWidth / clientWidth cannot tell 207.46 from 207.2
  const doc = { createRange: () => ({ selectNodeContents(n) { this.n = n; }, getBoundingClientRect() { return { width: this.n.textContent.length * 9.02 }; } }), defaultView: { getComputedStyle: () => ({ paddingLeft: '0px', paddingRight: '0px', fontSize: '15px' }) } };
  const el = { textContent: '', style: { transform: 'rotate(-0.3deg)', fontSize: '' }, dataset: {}, ownerDocument: doc, box: 207.2,
    get clientWidth() { return Math.round(this.box); }, get scrollWidth() { return Math.max(this.clientWidth, Math.round(this.textContent.length * 9.02)); },
    getBoundingClientRect() { return { width: this.box }; } };
  assert.equal(fitSpine(el, ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']), 'Short Cuts', '207.46 px of text in a 207.2 px box overflows');
  assert.equal(el.style.transform, 'rotate(-0.3deg)', 'the tilt is put back after the measure');
  el.box = 207.5; assert.equal(fitSpine(el, ['Short Cuts / Tiny Tapes', 'Short Cuts', 'Short']), 'Short Cuts / Tiny Tapes', 'an exact fit is taken (scrollWidth never reads under clientWidth)');
  // the last form at a smaller size: the width follows the font size here
  const sized = { textContent: '', clientWidth: 40, style: { fontSize: '' }, dataset: {}, ownerDocument: { defaultView: { getComputedStyle: () => ({ fontSize: '15px' }) } },
    get scrollWidth() { const px = parseFloat(this.style.fontSize) || 15; return Math.max(this.clientWidth, Math.ceil(this.textContent.length * px * 0.6)); } };
  assert.equal(fitSpine(sized, ['Short Cuts', 'Short']), 'Short');
  assert.ok(Math.ceil(5 * parseFloat(sized.style.fontSize) * 0.6) <= 40, `fits at ${sized.style.fontSize}`);
  assert.ok(parseFloat(sized.style.fontSize) >= 8 && parseFloat(sized.style.fontSize) < 15);
  sized.clientWidth = 400; assert.equal(fitSpine(sized, ['Short Cuts', 'Short']), 'Short Cuts', 'room again: the full size and the longer form come back');
  assert.equal(sized.style.fontSize, '');
});

test('R3-09: the jacket re-fits its spine when a web font loads', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/cassette/jacket.js', import.meta.url), 'utf8');
  assert.match(src, /fonts\.addEventListener\('loadingdone'/);
  assert.match(src, /fonts\.load\(/);
});

test('R3-21: a note writes a name whole, or shortened by words', async () => {
  const { noteName, NAME_MAX } = await import('../src/ui/toast.js');
  assert.equal(noteName('Double Set · CD 1 / Cold Front'), 'Double Set · CD 1 / Cold Front');
  const long = 'The Very Long Anthology of Rainy Tuesday Afternoons / The Orchestra of Everything';
  assert.equal(noteName(long), 'The Very Long Anthology of Rainy Tuesday');   // R8-18: whole words, no ellipsis
  assert.ok(noteName(long).length <= NAME_MAX);
  assert.equal(noteName('Morning Walk / Bright Eyes Ensemble And Friends Of The Band', 20), 'Morning Walk');
  assert.equal(noteName('Supercalifragilisticexpialidocious', 10), 'Supercalifragilisticexpialidocious');   // one word: whole, the note wraps it
  for (const n of [long, 'A B C D E F G H I J K L M N O P Q R S T U V W X Y Z a b c d e f']) {
    const out = noteName(n, 20).replace(/…$/, '');
    assert.ok(n.startsWith(out) && (n.length === out.length || /[\s·/]/.test(n[out.length]) || n[out.length] === undefined), `cut at a word: "${out}"`);
  }
});
