// ─────────────────────────────────────────────────────────────────────────────
// radio-player.js — the Radio tab: the radio set (src/radio/tuner.js) and the play / stop flow every station goes through.
// Browser-only glue; logic is in radio.js (pure) and stations.js (the station-type seam).
//
// THE TAB IS ONE OBJECT (review R1-09). Its bespoke rung is the radio set: screen, TALK | MUSIC meter, dial, tuning knob, keys and
// presets. The station lists live on the zoom ladder's other rungs (the shared shelf: grid, small grid, list). What is on air shows
// in the set's own screen, never as a panel laid over a list (R1-34). Searching for stations is the app's one round search key with
// its Stations filter (R1-07): this tab has no search box of its own.
// You Radio and You City are always on the set (R1-02). Without a writer, You Radio plays the offline templated show and both offer
// "Set up a writer", which opens Settings > Radio.
//
// The radio plays through a plain HTMLAudioElement, NOT the vinyl worklet
// engine: a live stream has no duration, no spiral, nothing to scrub. While a
// station plays, main.js mutes the vinyl bus (onActive) and restores it on
// stop, so the two never talk over each other.
// ─────────────────────────────────────────────────────────────────────────────

import { discoverServers, searchStations, streamCandidates, MAX_RECONNECTS } from './radio.js';
import { registerStationType, registerAiStationTypes, registerCannedStationType, createSessionFor, listStationTypes, aiYouStation, aiYouCityStation } from './stations.js';
import { createStreamSession } from './radio-session.js';
import { isRadioAiEnabled } from './radio/flag.js';   // a developer kill switch only: default on
import { loadStationSettings, writerLabel, youCityReady, providerReady } from './radio/cloud/settings-model.js';   // pure and small: who writes You / You City
import {
  loadModel, saveModel, stationKey, stationFromEntry, isFavourite, toggleFavourite, recordPlayed,
  refreshCannedSnapshots, isMissingCanned, removeEntry,
} from './radio-store.js';
import { stationProvenance } from './radio/provenance.js';   // Hyle's provenance mark on the ON AIR lamp: radium on the phone, alien off it
import { createTuner, tileArt, KIND as TUNER_KIND } from './radio/tuner.js';   // the bespoke view: the radio set (pure part: radio/tuner-model.js)
import { formatFreq } from './radio/tuner-model.js';
import { mountShelf } from './browse/shelf.js';   // zoomed out: the shared grid / small grid / list (Shared-Libraries-asoc zoom ladder)

// ── StationType 'radio-browser': a Session is an <audio> element on a URL ────
// (alternate-URL fallback + reconnect/backoff live in radio-session.js)
registerStationType({
  id: 'radio-browser',
  label: 'Radio stations',
  createSession: (station, env = {}) => createStreamSession(station, env),
});

// You stations ('ai-you', 'ai-you-city'): always registered (only a developer's `radio.ai` kill switch removes them); the core is only
// ever pulled in by this dynamic import when one of them is actually started (see src/radio/core/README.md).
// The offline host (src/radio/offline/, templated writer + the phone's own speech, no network) is a second lazy door.
function registerAi() {
  return registerAiStationTypes({
    isEnabled: () => { let st = null; try { st = window.localStorage; } catch { /* blocked storage: still on */ } return isRadioAiEnabled(st); },
    loadCore: () => import('./radio/core/index.js'),
    loadHost: () => import('./radio/offline/index.js'),
    loadCloud: () => import('./radio/cloud/index.js'),   // You / You City written by the listener's chosen model (only when one is set up in Settings > Radio)
  });
}
registerAi();

// Pre-written (canned) stations: always available, no flag. Their code is a lazy import, fetched only when the Radio tab is shown
// (the stations index) or one of them starts (see src/radio/canned/).
registerCannedStationType({ loadCanned: () => import('./radio/canned/index.js') });

const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);
  return e;
};

const NO_LONGER = 'This station is no longer in the app';
const TOP_ON_BAND = 12;   // the directory's top internet stations placed on the dial (when online)
const PHASE_TEXT = { connecting: 'Tuning in…', buffering: 'Buffering…', reconnecting: 'Reconnecting…', playing: 'On air', error: 'Could not play' };
const isYou = (s) => !!s && (s.type === 'ai-you' || s.type === 'ai-you-city');

export class RadioUI {
  /** deps = { onActive(bool), onPlay?(station), libraryEmpty?(), openAlbums?(), openRadioSettings?(), aiHost, buzz?(ms) } */
  constructor(deps = {}) {
    this.d = deps;
    this.servers = null;     // resolved lazily (discovery → fallbacks)
    this.session = null;
    this.station = null;
    this.loadedOnce = false;
    this.store = loadModel(this._storage());
    this._cannedIndex = null; // the stations index once loaded (refreshes + missing-station checks)
    this._top = [];           // the directory's top stations (online only), placed on the dial after favourites and recents
    this._signing = false;    // a pre-written show is signing off: the next Stop stops at once
    this._pill = h('div', { class: 'radio-pill hidden' },
      h('span', { class: 'radio-pill-dot' }), (this._pillName = h('span', { class: 'radio-pill-name' })),
      h('button', { class: 'radio-pill-stop', type: 'button', 'aria-label': 'Stop radio', onclick: () => this.stop() }, '■'));
    document.body.append(this._pill);
  }

  _storage() { try { return window.localStorage; } catch { return null; } }
  _commit(model) { this.store = model; saveModel(this._storage(), model); }
  _cfg() { return loadStationSettings(this._storage()); }
  /** Hyle's provenance of what is on air ('native' | 'cloud', src/radio/provenance.js), for the mini bar's mark; null when nothing is. */
  provenance() { return this.station ? stationProvenance(this.station, this._cfg()) : null; }

  mount(pane) {
    this.pane = pane;
    pane.classList.add('radio-pane');
    pane.dataset.mode = 'set';
    this._seq = 0;
    this.status = h('div', { class: 'radio-status', role: 'status', 'aria-live': 'polite' });
    this.tuner = createTuner({
      play: (s) => this.toggle(s),
      stop: () => this._stopKey(),
      paintButton: () => this._paintTuned(),
      onZoomOut: () => this._openShelf(),
      buzz: (ms) => { try { this.d.buzz?.(ms); } catch { /* */ } },
      storage: this._storage(),
      kindLabel: (st) => this._kindLabel(st),
      tagline: (st) => this._tagline(st),
      canPlay: (st) => (st.kind === 'you-city' ? youCityReady(this._cfg()).ok : true),
      setup: (st) => this._setupFor(st),
      isFav: (s) => isFavourite(this.store, s),
      toggleFav: (s) => this.toggleFav(s),
      onTuned: () => { if (this._notice && !this._notice.fromSession) this._setNotice(''); else this._paintElsewhere(); },   // a "scan first" note belongs to the station it named
    });
    this.scroller = h('div', { class: 'lib-grid-wrap radio-scroll' }, this.tuner.el, this.status);
    pane.append(this.scroller);
    this._ensureShelf();   // its view switch (tuner, tiles, list) stands under the header from the start, over the set too (R2-09)
    // internet stations come back with the connection
    window.addEventListener('online', () => { if (this._lastFailureOffline) this._loadTop(); });
  }

  /** Called when the Radio tab is shown: the stations index (offline shows) and, once, the directory's top stations. */
  activate() {
    this._loadIndex();
    if (!this.loadedOnce) this._loadTop();
    this._renderTuner();
    this.tuner?.repaint();   // a writer chosen in Settings > Radio since: You / You City's lines and keys follow it
  }

  /** The Radio tab was left: a zoomed-out shelf closes with it (Back must never be spent on a layer nobody can see). */
  deactivate() { if (this._shelf && this._shelf.isOpen) this._shelf.close(); }

  // ── You / You City: what the set says about them, and the way to Settings > Radio ────────────────────────────────────
  _kindLabel(st) {
    if (!isYou(st.station)) return '';
    const cfg = this._cfg(), by = writerLabel(cfg);
    if (st.kind === 'you') return by ? `Your show · by ${by}` : 'Your show';   // with no writer it works offline: its line on the set says so in the one phrase (R8-23)
    return youCityReady(cfg).ok ? `Your city · by ${by}` : 'Your city';
  }

  _tagline(st) {
    if (!isYou(st.station)) return null;
    const cfg = this._cfg(), by = writerLabel(cfg);
    if (st.kind === 'you') return by ? `A show about you, written by ${by}, between your own songs.` : 'Hosts chat between your own songs. Works offline.';
    const r = youCityReady(cfg);
    return r.ok ? `Your city, its weather and your songs, written by ${by}.` : r.why;
  }

  /** "Set up a writer" (or "Add your city") under You / You City until they have what they need. */
  _setupFor(st) {
    if (!isYou(st.station)) return null;
    const cfg = this._cfg(), writes = providerReady(cfg).ok;
    if (st.kind === 'you') return writes ? null : { label: 'Set up a writer', run: () => this._openRadioSettings() };
    if (youCityReady(cfg).ok) return null;
    return { label: writes ? 'Add your city' : 'Set up a writer', run: () => this._openRadioSettings() };
  }

  /** Settings > Radio, opened at its group. Through main.js when it offers the hook; else the drawer's Settings entry, then the group. */
  _openRadioSettings() {
    try { if (this.d.openRadioSettings) { this.d.openRadioSettings(); return; } } catch { /* fall back below */ }
    const item = document.querySelector('.drawer-item[data-section="settings"]');
    if (!item) return;
    item.click();
    let tries = 0;
    const find = () => {
      const g = document.querySelector('#settingsHost .st-group[data-group="radio"]');
      if (g) { g.open = true; try { g.scrollIntoView({ block: 'start' }); g.querySelector('summary')?.focus({ preventScroll: true }); } catch { /* */ } return; }
      if (++tries < 20) setTimeout(find, 100);
    };
    setTimeout(find, 60);
  }

  /** Kept for main.js's settings hook: You Radio / You City no longer switch on and off, so this only redraws. */
  _aiOn() { return isRadioAiEnabled(this._storage()); }
  _setAi() { this._renderTuner(); this.tuner?.repaint(); }

  // ── the band ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  /** The set's stations: the offline shows, You Radio and You City, then favourite, recent and top internet stations at spare
   *  frequencies (radio/tuner-model.js). Cheap to call: the dial redraws only when the set changes. */
  _renderTuner() {
    if (!this.tuner || !this._tunerReady) return;
    const m = this.store, seen = new Set(), extras = [], kinds = new Map();
    const take = (list, kind, snap = true) => {
      for (const e of list) {
        const s = snap ? stationFromEntry(e) : e, k = stationKey(s);
        if (!k || seen.has(k) || s.type === 'canned' || String(s.type).startsWith('ai-')) continue;   // shows and You stations sit at their own numbers
        seen.add(k); kinds.set(k, kind); extras.push(s);
      }
    };
    take(m.favs, 'favourite'); take(m.recents, 'recent'); take(this._top.slice(0, TOP_ON_BAND), 'internet', false);
    const you = this._aiOn();
    this.tuner.setStations({ offline: this._cannedIndex || [], extras, you: you ? aiYouStation() : null, youCity: you ? aiYouCityStation() : null,
      kindOf: (s) => kinds.get(stationKey(s)) || 'recent' });
    if (this._followKey && (!this.station || stationKey(this.station) !== this._followKey)) this._followKey = null;
    if (this._followKey && this.tuner.tuneTo(this._followKey)) this._followKey = null;
    if (this._shelf) this._shelf.refresh();
    this._paintElsewhere();
  }

  /** Kept name (main.js's search actions call it after changing favourites): redraw the band and the presets. */
  _renderSaved() { this._renderTuner(); }

  /** Zoomed out from the set (fingers together, ctrl+wheel down, or "All"): every station as tiles, then a list. Picking one tunes
   *  the set to it (it does not start it); zooming back in, Back or Escape returns to the set. */
  _openShelf() {
    if (!this.tuner) return;
    const sh = this._ensureShelf();
    if (!sh.isOpen) sh.open();
  }

  /** The shared shelf over the set, mounted once; its view switch is the page's rung bar. */
  _ensureShelf() {
    if (!this._shelf) {
      this._shelf = mountShelf(this.pane, {
        id: 'radio', title: 'Radio', bespokeLabel: 'Tuner',
        items: () => {
          const on = this.station ? stationKey(this.station) : null, tuned = this.tuner.current ? this.tuner.current.key : null;
          return this.tuner.stations.map((st) => ({ key: st.key, title: st.name, sub: `${formatFreq(st.band, st.freq)} ${st.band} · ${this._kindLabel(st) || TUNER_KIND[st.kind] || ''}`, st,
            mark: st.key === (on || tuned) ? 'current' : null }));
        },
        art: (it, size) => tileArt(it.st, size),
        onPick: (it) => { this._shelf.close(); this.tuner.tuneTo(it.key, { animate: false }); this.tuner.focus(); },
        onLeave: () => this.tuner.focus(),
      });
    }
    return this._shelf;
  }

  /** The offline shows' index (lazy: the canned module loads with the tab, never at boot). */
  _loadIndex() {
    if (this._indexAsked) return;
    this._indexAsked = true;
    import('./radio/canned/index.js').then((m) => m.loadStationsIndex({ fetchFn: (u, o) => fetch(u, o), baseUrl: document.baseURI }))
      .then((idx) => this._onIndex(idx))
      .catch(() => { this._tunerReady = true; this._renderTuner(); });
  }

  /** The stations index loaded: refresh saved canned snapshots from it, and redraw the band. */
  _onIndex(idx) {
    this._tunerReady = true;   // the set waits for the index, so internet stations do not shift when the shows arrive
    if (Array.isArray(idx) && idx.length) {
      this._cannedIndex = idx;
      const m = refreshCannedSnapshots(this.store, idx);
      if (m !== this.store) this._commit(m);
    }
    this._renderTuner();
  }

  /** The directory's top stations, for the dial (never while offline: no request at all). */
  async _loadTop() {
    this.loadedOnce = true;
    const seq = ++this._seq;
    if (navigator.onLine === false) { this._lastFailureOffline = true; this._topStatus('offline'); return; }
    if (!this.servers) this.servers = await discoverServers((u, o) => fetch(u, o));
    if (seq !== this._seq) return;
    const r = await searchStations((u, o) => fetch(u, o), this.servers || [], { limit: TOP_ON_BAND }, { isOnline: () => navigator.onLine !== false });
    if (seq !== this._seq) return;
    this._lastFailureOffline = !r.ok && r.kind === 'offline';
    if (!r.ok) { this._topStatus(r.kind === 'offline' ? 'offline' : 'unreachable'); return; }
    this._topStatus('');
    this._top = r.stations.slice(0, TOP_ON_BAND);
    this._renderTuner();
  }

  /** One quiet line under the set when internet stations cannot be listed. The offline shows and You stations still work. */
  _topStatus(kind) {
    if (!this.status) return;
    if (!kind) { this.status.className = 'radio-status'; this.status.replaceChildren(); return; }
    this.status.className = 'radio-status note';
    this.status.replaceChildren(
      h('span', {}, kind === 'offline' ? 'Internet stations need a connection. The offline shows and You Radio work without one.' : 'The internet station directory is not reachable right now.'),
      kind === 'unreachable' ? h('button', { class: 'hy-btn text', type: 'button', onclick: () => this._loadTop() }, 'Try again') : null);
  }

  // ── play / stop, as shown on the set ───────────────────────────────────────────────────────────────────────────────────
  /** The Play key for the tuned station: Play, Retry after an error, hidden while it is the one on air (Stop is beside it). */
  _paintTuned() {
    const t = this.tuner; if (!t) return;
    const read = t.readout, play = t.playKey, st = t.current;
    const onIt = !!(st && this.station && st.key === stationKey(this.station));
    const phase = onIt ? (this.session?.state?.phase || 'connecting') : '';
    const on = !!phase && phase !== 'idle';
    const retry = phase === 'error';
    read.classList.toggle('on', on);
    const name = play.dataset.name || '';
    if (st) {
      const playable = st.kind !== 'you-city' || youCityReady(this._cfg()).ok;
      play.hidden = !playable || (on && !retry);
      play.textContent = retry ? '↻ Retry' : '▶ Play';
      play.setAttribute('aria-label', (retry ? 'Try again: ' : 'Play ') + name + (play.dataset.dial ? ', dial ' + play.dataset.dial : ''));
    }
    const now = read.querySelector('[data-now]');
    if (now) { now.textContent = on ? (PHASE_TEXT[phase] || 'On air') : ''; now.dataset.phase = phase || ''; }
    this._paintElsewhere();
  }

  /** Tuned away from what is on air: say what is still playing, with a key back to it. */
  _paintElsewhere() {
    const t = this.tuner; if (!t) return;
    const ph = this.session?.state?.phase;
    const on = !!(this.station && ph && ph !== 'idle' && ph !== 'error');
    const k = on ? stationKey(this.station) : null;
    const tuned = t.current ? t.current.key : null;
    t.el.dataset.onair = !on ? 'off' : k === tuned ? 'tuned' : 'other';
    if (this._notice) return;   // an error or a "scan first" note is more important
    if (on && k !== tuned) t.setNotice(`Still on air: ${this.station.name}`, { label: 'Back to it', run: () => { this._followKey = null; t.tuneTo(k); } });
    else t.setNotice('');
  }

  _setNotice(text, action) { this._notice = text ? { text, action } : null; this.tuner?.setNotice(text || '', action); if (!text) this._paintElsewhere(); }

  /** Play, or Stop when this is the station that is on. A session that is idle (a sign-off finished) or in error restarts instead. */
  toggle(station) {
    const ph = this.session && this.session.state ? this.session.state.phase : 'idle';
    if (this._isCurrent(station) && this.session && ph !== 'idle' && ph !== 'error') this.stop(); else this.play(station);
  }

  /** The set's Stop key: a pre-written show signs off first (a second press stops at once); everything else stops now. */
  _stopKey() {
    const s = this.session;
    if (!s) return;
    if (s.isCanned && !this._signing && s.state && s.state.phase === 'playing' && typeof s.signOff === 'function') {
      this._signing = true;
      s.signOff();
      const k = this.tuner?.stopKey; if (k) { k.textContent = '■ Stop now'; k.setAttribute('aria-label', `Stop ${this.station ? this.station.name : 'the show'} now`); }
      return;
    }
    this.stop();
  }

  _missing(s) { return isMissingCanned(s, this._cannedIndex); }

  _removeSaved(s) { this._commit(removeEntry(this.store, stationKey(s))); this._renderTuner(); }

  _isCurrent(s) { return !!this.station && stationKey(this.station) === stationKey(s); }

  toggleFav(s) {
    this._commit(toggleFavourite(this.store, s));
    this._renderTuner();
    this.tuner?.repaint();
  }

  /** Offline shows and You Radio play the user's own songs between the talk: with none in the library there is nothing to start. */
  _needsSongs(s) { return !!s && (s.type === 'canned' || String(s.type || '').startsWith('ai-')) && !!this.d.libraryEmpty && this.d.libraryEmpty(); }

  play(station) {
    if (this._needsSongs(station)) {   // say so on the set's screen: no session, no engine, no error state
      if (this.session) this.stop();
      this._setNotice(`${station.name} plays your own songs between the talk. Scan your music first, then tune in.`,
        this.d.openAlbums ? { label: 'Open Records', run: () => { this._setNotice(''); this.d.openAlbums(); } } : null);
      return;
    }
    if (this._missing(station)) { // a renamed / removed pack: say what happened instead of a generic start failure
      if (this.session) this.stop();
      this._setNotice(NO_LONGER, { label: 'Remove', run: () => { this._removeSaved(station); this._setNotice(''); } });
      return;
    }
    this._setNotice('');
    try { this.d.onPlay?.(station); } catch { /* */ }   // the tap itself is the user's latest intent: a tape / album decode that began earlier is superseded, one that begins later wins
    const prevEngine = !!(this.session && this.session.usesEngine);
    this.session?.stop();
    this._signing = false; this._resetStopKey();
    const session = createSessionFor(station, { aiHost: this.d.aiHost });
    if (!session) { this.session = null; this.station = null; this._setNotice('This station cannot play here.'); return; }
    this.session = session; this.station = station;
    // A streamed station mutes the vinyl bus; an engine-backed one (You Radio, the offline shows) plays THROUGH the engine, so it must not.
    if (session.usesEngine) { if (this.d.onActive && !prevEngine && this._muted) { this.d.onActive(false); this._muted = false; } }
    else { this.d.onActive?.(true); this._muted = true; }
    if (session.attachPanel && this.tuner) session.attachPanel(this.tuner.slots.panel, { keys: this.tuner.slots.keys, foot: this.tuner.slots.foot, onMode: (m) => this.tuner.setMeter(m) });
    session.onChange((st) => {
      if (this.session !== session) return;
      if (st.phase === 'playing' && !this._recorded) { this._recorded = true; // remember the URL that actually worked as the preferred one
        const urls = streamCandidates(station), i = session.urlIndex | 0;
        const worked = urls.length ? { ...station, streamUrl: urls[i], streamUrls: [urls[i], ...urls.filter((_, j) => j !== i)] } : station;
        this._commit(recordPlayed(this.store, worked, Date.now(), this._cannedIndex)); this._renderTuner(); }
      if (st.phase === 'idle' && session.isCanned && this._recorded && !this._stopping) { this.stop(); return; } // a graceful sign-off finished
      // A station that failed gives the app back: a streamed one had muted the record player and held Booth; keep its Retry but
      // unmute, so albums and tapes play again (Retry mutes again through play()).
      if (st.phase === 'error' && this._muted) { this.d.onActive?.(false); this._muted = false; }
      this._showNow(station, st);
    });
    this._recorded = false;
    this._showNow(station, { phase: 'connecting', error: null });
    session.start();
  }

  stop() {
    if (this._stopping) return;
    this._stopping = true;
    try { this._stop(); } finally { this._stopping = false; }
  }

  /** The user started their own record / tape on the shared engine: end an engine-backed station at once (no sign-off) and leave
   *  the deck, the next deck and the music bus alone. A streamed station has its own <audio> and keeps the existing mute logic. */
  foreignPlayback() {
    const s = this.session;
    if (!s || !s.usesEngine || this._stopping) return;
    this._stopping = true;
    try { this._stop(true); } finally { this._stopping = false; }
  }

  _stop(abandon = false) {
    const engineBacked = !!(this.session && this.session.usesEngine);
    if (abandon && typeof this.session?.abandon === 'function') this.session.abandon(); else this.session?.stop();
    this.session = null; this.station = null; this._shownKey = null;
    this._signing = false; this._resetStopKey();
    this._pill.classList.add('hidden');
    if (!engineBacked) { this.d.onActive?.(false); this._muted = false; }
    if (this._notice && this._notice.fromSession) this._setNotice('');
    this.tuner?.setOnAir(null);
    this.pane?.removeAttribute('data-playing');
    this._paintTuned();
    this._renderTuner();
  }

  _resetStopKey() { const k = this.tuner?.stopKey; if (k) { k.textContent = '■ Stop'; k.removeAttribute('aria-label'); } }

  /** What is on air, in the set itself: the lamp, Stop, the meter for a live stream, the error line; the band follows the station. */
  _showNow(station, st) {
    const key = stationKey(station);
    this.tuner?.setOnAir({ key, name: station.name, phase: st.phase, provenance: stationProvenance(station, this._cfg()) });
    if (this.session && !this.session.usesEngine) this.tuner?.setMeter(st.phase === 'playing' ? 'music' : 'idle');   // a live stream: always music
    if (st.phase === 'error') {
      const e = st.error || {};
      const action = e.kind === 'missing' ? { label: 'Remove', run: () => { this._removeSaved(station); this.stop(); } }
        : e.kind === 'empty_library' && this.d.openAlbums ? { label: 'Open Records', run: () => { this.stop(); this.d.openAlbums(); } }
          : e.kind === 'setup' ? { label: 'Set up a writer', run: () => this._openRadioSettings() } : null;
      this._setNotice(`${station.name}: ${e.message || 'this station could not play.'}`, action);
      if (this._notice) this._notice.fromSession = true;
    } else if (st.phase === 'reconnecting') {
      this._setNotice(`Connection lost. Reconnecting (${st.attempt || 1}/${MAX_RECONNECTS})…`); if (this._notice) this._notice.fromSession = true;
    } else if (this._notice && this._notice.fromSession) this._setNotice('');
    this._pillName.textContent = station.name;
    this._pill.className = 'radio-pill ' + st.phase;
    const was = this._shownKey; this._shownKey = key;
    this._paintTuned();
    this.pane.toggleAttribute('data-playing', true);
    if (was !== this._shownKey) {   // the set follows whatever goes on air (a station not on the dial yet is tuned once it lands there)
      this._followKey = this.tuner && this.tuner.tuneTo(this._shownKey) ? null : this._shownKey;
    }
  }
}

export { listStationTypes };
