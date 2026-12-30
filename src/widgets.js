// widgets.js — what the home screen widgets know (docs/WIDGETS.md). A widget is drawn by Android with this page closed, so the page leaves a
// short summary behind whenever it changes: what is on, the tape in the deck, the queue, the tapes, the saved stations.
//
//   buildWidgetSummary(now, facts)   pure: the JSON the native side draws from
//   createWidgetBridge({...})        publishes it (only when it differs) and runs what a widget press asks for
//
// On the web and in tests without a plugin every call is a no-op. Nothing leaves the phone.
export const MAX_NEXT = 8, MAX_TAPES = 8, MAX_STATIONS = 8;
const str = (v, n = 120) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const int = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
// How far along, in 8 steps: enough for a needle or a reel on a small picture, and a widget is redrawn about 8 times a song, not twice a second.
const part = (v) => (Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 8) / 8 : 0);

/** '#1f4fd8' -> a number Android can use; 0 for anything else (the pen's usual brown). */
export const inkOf = (cfg) => { const m = /^#([0-9a-f]{6})$/i.exec((cfg && cfg.slots && cfg.slots.ink) || ''); return m ? parseInt(m[1], 16) : 0; };

/**
 * facts: { now: { source, title, by, album, at, on } | null, queue: { items, index } | null, play: { mix, idx } | null, wound,
 *          tapes: [mixtape], recent: [id], stations: { favs, recents }, lastTape: id }
 */
export function buildWidgetSummary(facts = {}) {
  const out = { v: 1 };
  const n = facts.now;
  if (n && str(n.title)) out.now = { source: str(n.source, 12), title: str(n.title), by: str(n.by), album: str(n.album), at: part(n.at), on: !!n.on };
  const tapes = Array.isArray(facts.tapes) ? facts.tapes.filter((m) => m && m.id && str(m.name)) : [];
  const order = Array.isArray(facts.recent) ? facts.recent : [];
  const rank = (m) => { const i = order.indexOf(m.id); return i < 0 ? order.length : i; };
  const sorted = tapes.map((m, i) => [m, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
  const count = (m) => (m.sides ? (m.sides.A || []).length + (m.sides.B || []).length : (m.tracks || []).length);
  out.tapes = sorted.slice(0, MAX_TAPES).map((m) => ({ id: str(m.id, 80), name: str(m.name, 60), songs: count(m), mark: m.tape && /^C\d+$/.test(m.tape.length || '') ? m.tape.length : '' }));
  out.tapesInAll = sorted.length;
  const p = facts.play, deck = p && p.mix && str(p.mix.name) ? p.mix : tapes.find((m) => m.id === facts.lastTape) || null;
  if (deck) out.tape = { id: str(deck.id, 80), name: str(deck.name, 60), song: p && p.mix === deck ? int((p.idx ?? -1) + 1) : 0, songs: count(deck), wound: p && p.mix === deck ? part(facts.wound) : 0, ink: inkOf(deck.cfg) };
  const q = facts.queue, rest = q && Array.isArray(q.items) ? q.items.slice((q.index ?? -1) + 1).filter((t) => t && !t.bad && str(t.title)) : [];
  out.next = rest.slice(0, MAX_NEXT).map((t) => ({ title: str(t.title), by: str(t.artist) }));
  out.nextInAll = rest.length;
  const st = facts.stations || {}, seen = new Set(), dial = [];
  for (const [list, fav] of [[st.favs, true], [st.recents, false]]) {
    for (const e of Array.isArray(list) ? list : []) {
      const key = e && typeof e.k === 'string' ? e.k : '';
      if (!key || key.length > 400 || seen.has(key) || !e.snap || !str(e.snap.name)) continue;
      seen.add(key);
      const tags = (Array.isArray(e.snap.tags) ? e.snap.tags : []).filter((t) => typeof t === 'string').slice(0, 2).join(', ');
      dial.push({ key, name: str(e.snap.name, 60), about: str(tags, 60), fav });
    }
  }
  out.stations = dial.slice(0, MAX_STATIONS);
  out.stationsInAll = dial.length;
  return out;
}

const cache = new WeakMap();
export function getWidgetsPlugin(win = typeof window !== 'undefined' ? window : null) {
  try {
    const cap = win && win.Capacitor;
    if (!cap || (typeof cap.isNativePlatform === 'function' && !cap.isNativePlatform())) return null;
    if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable('RunoutWidgets')) return null;
    if (typeof cap.registerPlugin !== 'function') return (cap.Plugins && cap.Plugins.RunoutWidgets) || null;
    if (!cache.has(cap)) cache.set(cap, cap.registerPlugin('RunoutWidgets'));
    return cache.get(cap);
  } catch { return null; }
}

/** Splits "tape:abc" into ['tape', 'abc']; a bare word has no argument. Anything not on the list is refused. */
export const OPENS = Object.freeze(['player', 'resume', 'tapes', 'tape', 'newtape', 'songs', 'queue', 'radio', 'station', 'rightnow', 'search']);
export function parseOpen(what) {
  if (typeof what !== 'string') return null;
  const i = what.indexOf(':'), verb = i < 0 ? what : what.slice(0, i);
  return OPENS.includes(verb) ? [verb, i < 0 ? '' : what.slice(i + 1)] : null;
}

/** getFacts() -> the facts above. run(verb, arg) -> does what a widget press asked for. */
export function createWidgetBridge({ plugin = getWidgetsPlugin(), getFacts, run = () => {}, waitMs = 500, env = {} } = {}) {
  const setT = env.setTimeout || ((f, ms) => setTimeout(f, ms)), doc = env.doc !== undefined ? env.doc : (typeof document !== 'undefined' ? document : null);
  let timer = 0, last = '', lastRest = '';
  async function send() {
    timer = 0;
    if (!plugin) return;
    let s; try { s = buildWidgetSummary(getFacts() || {}); } catch { return; }
    const json = JSON.stringify(s);
    if (json === last) return;
    const { now, tape, next, nextInAll, ...rest } = s, restKey = JSON.stringify(rest);
    const playingOnly = restKey === lastRest;                 // the tapes and stations are as they were: leave those widgets alone
    last = json; lastRest = restKey;
    try { await plugin.publish({ json, playingOnly }); } catch { last = ''; }
  }
  const changed = () => { if (plugin && !timer) timer = setT(send, waitMs); };
  const press = (what) => { const o = parseOpen(what); if (o) Promise.resolve().then(() => run(o[0], o[1])).catch(() => {}); };
  if (plugin) {
    if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'hidden') send(); });
    try { Promise.resolve(plugin.addListener('open', (e) => press(e && e.what))).catch(() => {}); } catch { /* */ }
    Promise.resolve().then(() => plugin.takeOpen()).then((r) => { if (r && r.what) press(r.what); }).catch(() => {});
    changed();
  }
  return { changed, send, press };
}
