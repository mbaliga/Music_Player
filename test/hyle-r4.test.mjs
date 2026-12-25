// Round 4 fixes owned by the Hyle / settings / songs / search engineer: R4-07, R4-12, R4-14, R4-15, R4-16, R4-18, R4-19.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

// a tiny stand-in DOM for mountStacks (the same shape as hyle-r3's)
const mk = (tag) => {
  const e = { tagName: tag.toUpperCase(), children: [], className: '', dataset: {}, style: {}, attrs: {}, hidden: false, text: '',
    get firstChild() { return this.children[0] || null; },
    append(...k) { this.children.push(...k.map((x) => (typeof x === 'string' ? { text: x } : x))); },
    replaceChildren(...k) { this.children = []; this.append(...k); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, addEventListener() {},
    classList: { toggle() {} }, querySelector() { return null; } };
  return e;
};
const words = (n) => (n.children || []).map((k) => (k.text != null && !k.children ? k.text : words(k))).flat().join(' ');

test('R4-15: the Songs stack says "Playing" whenever the shell says its song plays (the CD view too), "Last played" only when nothing does', async () => {
  const { mountStacks, playingNow } = await import('../src/browse/stacks.js');
  const lib = [{ id: 'a', title: 'Tide Table 2', artist: 'Low Tide' }, { id: 'b', title: 'Front 1', artist: 'Cold Front' }];
  const shell = { dataset: { nowPlaying: '' }, addEventListener() {} };
  const host = mk('div'); host.ownerDocument = { createElement: mk, getElementById: (id) => (id === 'shell' ? shell : null) };
  const s = mountStacks(host, { records: () => [], tapes: () => [], songCount: () => 2, songs: () => lib, recordArt: () => mk('i'), tapeArt: () => null, go() {},
    playing: () => ({ track: lib[1], now: false }) });   // main.js's own word: false while the CD view plays (the review's case)
  const top = () => { const pile = s.el.children[0].children[2].children[0].children[0]; const c = pile.children.map((x) => x.children[0]); return words(c[c.length - 1]); };
  assert.match(top(), /Last played Front 1/);
  for (const src of ['album', 'mixtape']) { shell.dataset.nowPlaying = src; s.refresh(); assert.match(top(), /^\s*Playing Front 1/, src); }
  shell.dataset.nowPlaying = 'radio'; s.refresh();
  assert.match(top(), /Last played Front 1/, 'a radio show is not this song');
  assert.equal(playingNow(null), false);
});

test('R4-15: the shell marks what plays on #shell and announces a change once', () => {
  const nav = read('src/shell/nav.js');
  assert.match(nav, /shell\.dataset\.nowPlaying = now/);
  assert.match(nav, /new CustomEvent\('rt-nowplaying'/);
});

test('R4-07: spoke keys stay wholly inside a short landscape dial (780 x 360 gives the dial about 234 x 304, 232 with the mini bar)', async () => {
  const M = await import('../src/songs/songs-arc-model.js');
  for (const [w, h] of [[234, 304], [234, 232], [253, 334], [248, 356], [200, 228]]) {
    const g = M.arcGeometry(w, h, { landscape: true });
    M.spokeThetas(g).forEach((t, k) => {
      const ang = M.labelAngle(g, t), box = { w: 64, h: 48 }, p = M.spokeLabelPoint(g, t, ang, M.CATEGORIES[k].label.length, box), e = M.boxHalf(box.w, box.h, ang);
      const where = `${w}x${h} ${M.CATEGORIES[k].label}`;
      assert.ok(p.x - e.hx >= -0.5 && p.x + e.hx <= w + 0.5, `${where}: inside left/right (${Math.round(p.x - e.hx)}..${Math.round(p.x + e.hx)})`);
      assert.ok(p.y - e.hy >= -0.5 && p.y + e.hy <= h + 0.5, `${where}: inside top/bottom (${Math.round(p.y - e.hy)}..${Math.round(p.y + e.hy)})`);
    });
  }
});

test('R4-07: landscape Songs: no heading row, one readout band, 48 px rows, the list clear of the search key, the page gives its band back', () => {
  const css = read('src/songs/songs.css'), last = read('src/shell/last.css');
  assert.match(css, /\.sa\[data-orient="landscape"\] \.sa-head \{ display: none; \}/);
  assert.match(css, /\.sa\[data-orient="landscape"\] \.sa-play \{ grid-column: 2; grid-row: 1 \/ span 2;/);
  assert.match(css, /\.sa\[data-orient="landscape"\] \.sa-row \{ min-height: 48px; \}/);
  assert.match(css, /\.sa\[data-orient="landscape"\] \.sa-list \{ margin-right: calc\(var\(--rt-key-zone, 76px\) - 12px\); \}/);
  assert.match(last, /#pageSongs:has\(> #songsHost > \.sa\[data-orient="landscape"\]:not\(\[hidden\]\)\) \{ padding-bottom: var\(--safe-bottom, 0px\); \}/);
});

test('R4-12: search filters put the count under the name and fade the end that has more when they cannot all fit', () => {
  const css = read('src/search/search.css'), ui = read('src/search/ui.js');
  assert.match(css, /\.so-chips\.hy-cells > \.so-chip\.hy-cell \{[^}]*flex-direction: column;/);
  assert.match(css, /\.so-chips\.hy-cells\.so-over \{[^}]*mask-image/);
  assert.match(ui, /r\.classList\.toggle\('so-over', over\)/);
});

test('R4-14: on a phone, Tracks and options keeps a band for the search key that the rows scroll under', () => {
  assert.match(read('src/shell/last.css'), /#deckSheet:not\(\[hidden\]\)::after \{ content: ''; position: fixed; left: 0; right: 0; bottom: 0;[^}]*height: calc\(var\(--rt-key-zone\)/);
});
