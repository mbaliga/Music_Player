// upnext-model.js — Up next: the record player's queue as the listener sees and edits it (R5-04). Pure: no DOM, no engine.
//
// The player's queue is { items: [slot], index, order? } (main.js queueFor): `items` are the track SLOTS (the record's bands, the CD's
// programme), `index` the slot that plays, and `order` (shuffle, src/playorder.js) the order the slots are visited in. Up next is what
// comes after the playing slot in that visiting order. Every edit keeps the playing slot playing: it is never removed or moved, and
// `index` follows it when slots shift around it.
//
//   upcoming(q)                    -> [slot, ...]  the slots still to come, in the order they will play (this pass, no wrap-round)
//   playNext(q, items)             -> q'           `items` play straight after the song that is playing (before anything queued earlier)
//   addToQueue(q, items)           -> q'           `items` play after everything else
//   removeUpcoming(q, pos)         -> q'           the song at position `pos` of upcoming(q) leaves the queue
//   moveUpcoming(q, from, to)      -> q'           the song at position `from` of upcoming(q) moves to position `to`
//
// q' = { items, index, order } (new arrays; the caller writes them back onto its live queue object, so anything that holds the queue
// keeps holding it). Without shuffle a move changes the slots themselves (the record's bands follow the playing order); with shuffle it
// changes only the visiting order, so the slots and the record stay put, as src/playorder.js promises.

const okOrder = (order, n) => Array.isArray(order) && order.length === n && new Set(order).size === n && order.every((i) => Number.isInteger(i) && i >= 0 && i < n);
const orderOf = (q) => (okOrder(q.order, q.items.length) ? q.order.slice() : null);
const snap = (q) => ({ items: (q && Array.isArray(q.items) ? q.items : []).slice(), index: q && Number.isInteger(q.index) ? q.index : 0, order: q ? orderOf(q) : null });

/** The slots still to come after the playing one, in the order they will play. */
export function upcoming(q) {
  if (!q || !Array.isArray(q.items) || !q.items.length) return [];
  const n = q.items.length, ord = orderOf(q);
  if (!ord) { const out = []; for (let i = q.index + 1; i < n; i++) out.push(i); return out; }
  const p = ord.indexOf(q.index);
  return p < 0 ? [] : ord.slice(p + 1);
}

/** Insert `items` as new slots at slot position `at`, visited right after order position `orderAt` (shuffle). */
function insertAt(q, items, at, orderAt) {
  const s = snap(q), k = items.length;
  if (!k) return s;
  s.items.splice(at, 0, ...items);
  const fresh = Array.from({ length: k }, (_, j) => at + j);
  if (s.order) {
    const shifted = s.order.map((j) => (j >= at ? j + k : j));
    shifted.splice(orderAt, 0, ...fresh);
    s.order = shifted;
  }
  if (s.index >= at) s.index += k;
  return s;
}

/** `items` play straight after the playing song. */
export function playNext(q, items) {
  const s = snap(q);
  if (!s.items.length) return { items: items.slice(), index: 0, order: null };
  const at = s.index + 1;
  const orderAt = s.order ? s.order.indexOf(s.index) + 1 : 0;
  return insertAt(s, items, at, orderAt);
}

/** `items` play after everything else in the queue. */
export function addToQueue(q, items) {
  const s = snap(q);
  if (!s.items.length) return { items: items.slice(), index: 0, order: null };
  return insertAt(s, items, s.items.length, s.order ? s.order.length : 0);
}

/** The song at position `pos` of upcoming(q) leaves the queue (the playing song never does). */
export function removeUpcoming(q, pos) {
  const s = snap(q), up = upcoming(s);
  const slot = up[pos];
  if (slot == null || slot === s.index) return s;
  s.items.splice(slot, 1);
  if (s.order) s.order = s.order.filter((j) => j !== slot).map((j) => (j > slot ? j - 1 : j));
  if (s.index > slot) s.index -= 1;
  return s;
}

/** The song at position `from` of upcoming(q) moves to position `to` of it. */
export function moveUpcoming(q, from, to) {
  const s = snap(q), up = upcoming(s);
  if (!(from >= 0 && from < up.length) || !(to >= 0 && to < up.length) || from === to) return s;
  if (s.order) {
    const p = s.order.indexOf(s.index) + 1;           // the upcoming part of the order starts here
    const part = s.order.slice(p);
    const [m] = part.splice(from, 1); part.splice(to, 0, m);
    s.order = s.order.slice(0, p).concat(part);
    return s;
  }
  const base = s.index + 1;                            // no shuffle: the upcoming slots are the slots after the playing one, in place
  const [m] = s.items.splice(base + from, 1);
  s.items.splice(base + to, 0, m);
  return s;
}

/** How Up next names the queue's length: "3 songs · 11:20" (the time when every length is known). */
export function upNextSummary(q) {
  const up = upcoming(q);
  const n = up.length;
  if (!n) return 'Nothing after this song';
  let tot = 0, known = true;
  for (const j of up) { const d = q.items[j] && q.items[j].dur; if (Number.isFinite(d) && d > 0) tot += d; else known = false; }
  const words = `${n} ${n === 1 ? 'song' : 'songs'}`;
  if (!known || !tot) return words;
  const m = Math.round(tot / 60);
  return `${words} · ${m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.max(1, m)} min`}`;
}
