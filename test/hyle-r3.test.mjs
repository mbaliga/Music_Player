// Round 3 (Hyle, settings, search, songs, Library home): the drawn action keys (R3-05), the search filters as one choice capsule (R3-14),
// the light/dark glyph in its own slot (R3-19), Songs tiles in their albums' art (R3-10), the Songs stack naming what plays (R3-11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { act, actMarkup, ACTS, DRAWN } from '../src/hyle/acts.js';
import { albumKeyOf, albumArtMap, tileArtCss } from '../src/songs/songs-model.js';
import { hashSeed, coverSpec } from '../src/turntable/covers.js';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const css = read('src/hyle/hyle.css');

test('R3-05: every act is drawn; each drawn act has a body and only the parts its sheet names', () => {
  const kinds = (v) => act(v, 160, 48).map((p) => p.kind);
  assert.deepEqual(kinds('copy'), ['twin', 'body']);
  assert.deepEqual(kinds('join'), ['part', 'body']);
  assert.deepEqual(kinds('reduce'), ['body']);
  assert.deepEqual(kinds('find'), ['body', 'glass', 'glint']);
  assert.deepEqual(kinds('keep'), ['body', 'seat', 'held', 'hole'], 'the held disc is a record in its seat, never a plain toggle disc');
  assert.deepEqual(kinds('remove'), ['body', 'loose']);
  for (const v of ACTS) for (const p of act(v, 200, 44, 0.4)) assert.match(p.d, /^M[-\d. ]+[LAQZ]/, `${v}: a path`);
  for (const v of DRAWN) assert.ok(!/NaN|Infinity/.test(actMarkup(v, 120, 48, 0.5)), v);
});

test('R3-05: join is one key: the part hugs the round end across a hairline seam, not a detached blank square', () => {
  const h = 48, w = 180, [part, body] = act('join', w, h);
  const xb = w - h * 0.86;                                   // where the body starts to round off
  const xp = Number(part.d.match(/^M([\d.]+) 0/)[1]);        // where the part's hollow starts
  assert.ok(xp - xb > 0 && xp - xb <= 2, `seam ${xp - xb}px`);
  assert.match(part.d, new RegExp(`A${h / 2} ${h / 2} 0 0 0 `), 'the hollow is cut to the round end (its radius)');
  assert.match(body.d, new RegExp(`A${h / 2} ${h / 2} 0 0 1 ${xb.toFixed(2).replace(/\.?0+$/, '')} ${h}`), 'the body ends round');
});

test('R3-05: the drawing ignores the pointer and sits under the words; keys pick the act their word names', () => {
  assert.match(css, /\.hy-actsvg \{[^}]*pointer-events: none/);
  assert.match(css, /\.hy-actsvg \{[^}]*z-index: -1/);
  assert.match(css, /\[data-hy-act\]\[data-hy-drawn\] \{[^}]*content-box/, 'the words stand on the key colour inside its padding');
  assert.match(css, /\.hy-actsvg path\.glass \{[^}]*color-mix\(in srgb, var\(--act-fill/, 'the lens is lighter than the key, never the ground (a hole)');
  const html = read('index.html');
  assert.match(html, /id="mtNew" type="button" data-hy-act="keep">\+ New</, '+ New adds a tape: keep, not copy');
  assert.match(html, /id="mtImport" type="button" data-hy-act="back">Import</);
  assert.match(read('src/theme.js'), /mountActs\(document\)/, 'the drawing starts with the page');
});

test('R3-14: the search filters are one choice capsule on one row (scrolling, never wrapping)', () => {
  const ui = read('src/search/ui.js'), sc = read('src/search/search.css');
  assert.match(ui, /class: 'so-chips hy-cells dense', role: 'radiogroup'/);
  assert.match(ui, /class: 'so-chip hy-cell', role: 'radio'/);
  assert.match(sc, /\.so-chips\.hy-cells \{[^}]*overflow-x: auto/);
  assert.doesNotMatch(sc, /\.so-chips[^{]*\{[^}]*flex-wrap: wrap/);
  assert.doesNotMatch(css, /\.so-chip \{ border: 1px solid/, 'no loose pill outline over the capsule');
});

test('R3-19: the sun and moon turn inside their own clipped slot, left of the word', () => {
  assert.match(css, /\.hy-theme-slot \{[^}]*width: 36px;[^}]*overflow: hidden/);
  assert.match(css, /\.hy-theme-sky \{[^}]*padding-left: 46px/, 'the word starts past the slot (4 + 36 = 40 px)');
  assert.match(read('src/settings/controls.js'), /h\('span', \{ class: 'hy-theme-slot', 'aria-hidden': 'true' \}, wheel\)/);
});

test('R3-10: a song tile wears its album art: the cover, else the album label colours; the letter only with no album', () => {
  const a = { id: 1, title: 'One', artist: 'A', album: 'Set CD 1' }, b = { id: 2, title: 'Two', artist: 'A', album: 'Set (Disc 2)', coverUrl: 'blob:x' };
  assert.equal(albumKeyOf(a), albumKeyOf(b), 'the discs of one set share their art, as on the Records shelf');
  assert.equal(albumKeyOf({ title: 'Memo' }), '');
  const m = albumArtMap([a, b]), art = m.get(albumKeyOf(a));
  assert.equal(art.url, 'blob:x');
  assert.deepEqual(art.hue, coverSpec(hashSeed('A\u0000Set')).hue, 'the same seed as the record label');
  assert.match(tileArtCss(art), /url\("blob:x"\)/);
  assert.match(tileArtCss({ url: null, hue: [10, 200] }), /hsl\(10 62% 52%\), hsl\(200 66% 30%\)/);
  assert.equal(tileArtCss(null), '');
});

test('R3-11: the Songs stack puts the playing song on top, with its album art, and says so', async () => {
  const { mountStacks } = await import('../src/browse/stacks.js');
  const mk = (tag) => {
    const e = { tagName: tag.toUpperCase(), children: [], className: '', dataset: {}, style: {}, attrs: {}, hidden: false, text: '',
      get firstChild() { return this.children[0] || null; },
      append(...k) { this.children.push(...k.map((x) => (typeof x === 'string' ? { text: x } : x))); },
      replaceChildren(...k) { this.children = []; this.append(...k); },
      setAttribute(k, v) { this.attrs[k] = String(v); }, addEventListener() {},
      classList: { toggle() {} }, querySelector() { return null; } };
    return e;
  };
  const host = mk('div'); host.ownerDocument = { createElement: mk };
  const lib = [{ id: 'a', title: 'Tide Table 2', artist: 'Low Tide', album: 'Tidal' }, { id: 'b', title: 'Front 1', artist: 'Cold Front', album: 'Double Set' }];
  const s = mountStacks(host, { records: () => [], tapes: () => [], songCount: () => 2, songs: () => lib, recordArt: () => mk('i'), tapeArt: () => null, go() {},
    playing: () => ({ track: lib[1], now: true }) });
  const songs = s.el.children[0].children[2].children[0].children[0];   // item > button > pile
  const cards = songs.children.map((c) => c.children[0]);
  const top = cards[cards.length - 1];
  const words = (n) => (n.children || []).map((k) => (k.text != null && !k.children ? k.text : words(k))).flat().join(' ');
  assert.match(words(top), /Playing Front 1 Cold Front/);
  assert.equal(cards.filter((c) => /Front 1/.test(words(c))).length, 1, 'never the same song twice');
  const art = top.children[0].children[0];
  assert.match(art.className, /stk-song-art/); assert.match(art.style.background, /linear-gradient/);
});
