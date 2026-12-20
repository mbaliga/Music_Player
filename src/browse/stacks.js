// stacks.js — the Library home: your music as three stacks you can pick up (the owner's design: "home is stacks — vinyls / mixtapes /
// all songs; a back button always returns to the stacks"). Records are the top few album covers in a loose pile, Mixtapes the top few tapes
// in their jackets, Songs a short fan of song cards. Tap a stack to open it. Back from Albums, Songs or Mixtapes comes here.
//
//   const home = mountStacks(host, { records: () => albums, recordArt(album) -> Node, tapes: () => [{ cfg, name }], tapeArt(tape) -> Node,
//                                    songCount: () => n, songs: () => [{ title, artist }], go(sectionId) })
//   home.refresh()
import { pileOffsets } from './stacks-layout.js';

export function mountStacks(host, deps) {
  const d = host.ownerDocument;
  const el = (tag, cls, ...kids) => { const e = d.createElement(tag); if (cls) e.className = cls; for (const k of kids) if (k != null) e.append(k); return e; };
  const root = el('div', 'stk-home'); root.setAttribute('role', 'list');
  host.append(root);

  function stack(id, title, sub, cards, section) {
    const pile = el('span', 'stk-pile stk-' + id); pile.setAttribute('aria-hidden', 'true');
    const offs = pileOffsets(cards.length);
    cards.forEach((c, i) => {
      const card = el('span', 'stk-card', c);
      const o = offs[i];
      card.style.transform = `translate(${o.x}%, ${o.y}%) rotate(${o.rot}deg)`;
      card.style.zIndex = String(10 + i);
      pile.append(card);
    });
    if (!cards.length) pile.append(el('span', 'stk-card stk-empty'));
    const b = el('button', 'stk', pile, el('span', 'stk-text', el('span', 'stk-title', title), el('span', 'stk-sub', sub)));
    b.type = 'button'; b.dataset.section = section; b.setAttribute('aria-label', `${title}, ${sub}`);
    b.addEventListener('click', () => deps.go(section));
    const li = el('div', 'stk-item', b); li.setAttribute('role', 'listitem');
    return li;
  }

  function songCard(s) {
    return el('span', 'stk-song', el('b', null, s.title || 'Untitled'), el('small', null, s.artist || ''));
  }

  function refresh() {
    const recs = (deps.records() || []).filter((a) => !a.builtin);
    const tapes = deps.tapes() || [];
    const n = deps.songCount();
    const plural = (k, one, many) => `${k.toLocaleString()} ${k === 1 ? one : many}`;
    root.replaceChildren(
      stack('records', 'Records', recs.length ? plural(recs.length, 'album', 'albums') : 'No albums yet', recs.slice(0, 4).reverse().map((a) => deps.recordArt(a)), 'albums'),
      stack('tapes', 'Mixtapes', tapes.length ? plural(tapes.length, 'tape', 'tapes') : 'Make your first tape', tapes.slice(0, 3).reverse().map((t) => deps.tapeArt(t)), 'mixtapes'),
      stack('songs', 'Songs', n ? plural(n, 'song', 'songs') : 'No songs yet', (deps.songs() || []).slice(0, 3).reverse().map(songCard), 'songs'),
    );
  }
  refresh();
  return { refresh, el: root };
}
