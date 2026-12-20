// stacks-layout.js — how the cards of a stack lie on each other: a loose, hand-dropped pile, the same every time (no randomness), the top
// card straight and the ones under it nudged and turned a little more the deeper they are. Pure.

/** Offsets for n cards, bottom first (index n-1 is the top card): { x, y } in % of the card, rot in degrees. */
export function pileOffsets(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const depth = n - 1 - i;                       // 0 = top
    const side = depth % 2 === 0 ? 1 : -1;
    out.push({ x: depth === 0 ? 0 : side * (3 + depth * 2.5), y: depth === 0 ? 0 : -depth * 3.5, rot: depth === 0 ? 0 : side * (2.5 + depth * 2) });
  }
  return out;
}
