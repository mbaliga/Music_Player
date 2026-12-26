// ─────────────────────────────────────────────────────────────────────────────
// audio-engine.js — the SWAPPABLE audio engine (spec §8).
//
// This is the layer the §3 latency gate may force us to replace with native
// Oboe/AAudio. It is deliberately small and behind a stable interface so that
// swap is "replace one file", not a rewrite:
//
//   await engine.load(pcmChannels, sampleRate)
//   engine.setRate(rate)        — drive playback speed (the platter output)
//   engine.seek(frames)         — hard jump (tonearm set-down)
//   engine.setPlaying(bool)     — music bus on/off (tonearm lift = silent)
//   engine.position             — current readPosition in frames (for the needle)
//   engine.latencyEstimate      — { base, output, total } seconds
//
// Gapless queue hook (additive, optional): prepareNext / joinNext / dropNext /
// hasNext — see the comment block above prepareNext. A plain load() still
// replaces the whole deck, exactly as before (and now frees the old one).
//
// Uses a SharedArrayBuffer control channel + planar PCM SAB when the page is
// cross-origin isolated; otherwise falls back to postMessage + a transferred
// buffer (degraded — the §3 gate must be measured on the SAB path). init() says
// which one, once, in the console and (in the Android app) in logcat; see
// audio-engine-path.js. In the APK the isolation comes from the RunoutIsolation
// plugin (scripts/apply-android-isolation.mjs).
// ─────────────────────────────────────────────────────────────────────────────

import {
  C_TARGET_RATE, C_READ_POS, C_SEEK_POS, C_SEEK_GEN, C_PLAYING, CONTROL_SLOTS,
  C_FX_MODE, C_FX_ENGAGE, C_FX_LEN, C_FX_RATE, C_FX_GATE, C_FX_AMOUNT, C_FX_RESUME,
} from './control-layout.js';
import { plan as planWindow, seekPlan, FIRST_SEC } from './windowed/plan.js';
import { reportAudioPath } from './audio-engine-path.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.control = null;     // Float64Array view over the control SAB (or plain)
    this.usingSAB = false;
    this.frames = 0;
    this.channels = 2;
    this._deck = null;       // active deck (node + control + PCM); see _makeDeck
    this._next = null;       // queued next deck (gapless hook), or null
    this._rate = 0;          // last rate set (carried across a gapless join)
    this.onPlaybackEdge = null; // optional (type: 'near' | 'ended') — the active deck is about to end / has ended
  }

  get isSharedMemory() {
    // Require confirmed cross-origin isolation. A defined-but-false value (the
    // WebView without the isolation allowlist / file:// case) must fall back to postMessage; treating an
    // *undefined* value as "capable" risks handing the worklet a SAB it can't
    // actually share — which presents as silence, not a clean degrade.
    return typeof SharedArrayBuffer !== 'undefined' && self.crossOriginIsolated === true;
  }

  /**
   * The music bus: one unity GainNode every deck feeds, which feeds ctx.destination. Additive hook for the radio
   * host (docs/RADIO_ARCHITECTURE.md 4.4): automating this gain ducks the music under speech without touching
   * decks. At unity (the default) it changes nothing audible.
   */
  get musicBus() {
    if (!this._bus) {
      this._bus = this.ctx.createGain();
      this._bus.connect(this.ctx.destination);
    }
    return this._bus;
  }

  /**
   * The deck bus: every deck feeds this unity GainNode, which feeds musicBus. It exists so a whole-mix process that must sit BEFORE the
   * ducking / FX / analyser taps (the karaoke vocal cut, src/lyrics/vocal-cut.js) can re-route deckBus -> musicBus without touching them.
   * At unity it changes nothing audible.
   */
  get deckBus() {
    if (!this._deckBus) {
      this._deckBus = this.ctx.createGain();
      this._deckBus.connect(this.musicBus);
    }
    return this._deckBus;
  }

  async init() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({
      latencyHint: 'interactive', // lowest output latency the device offers (§3)
    });
    // Resolve the worklet URL relative to this module so it works under any path.
    const workletUrl = new URL('./worklet.js', import.meta.url);
    await this.ctx.audioWorklet.addModule(workletUrl);
    // One line naming the path (never on screen; Settings reads the same report). Not awaited: the native status must not delay sound.
    this.pathReport = reportAudioPath().catch(() => null);
  }

  /**
   * Build one playback "deck": a worklet node (+ its own PCM copy and control
   * channel) feeding a gain node. `active` decks start live; a queued next deck
   * starts silent and parked at frame 0.
   */
  _makeDeck(channels, frames, active, win = null) {
    const usingSAB = this.isSharedMemory;
    const nch = channels.length;
    // Pack planar PCM: channel c at [c*frames, (c+1)*frames).
    const total = nch * frames;
    const pcmBuf = usingSAB
      ? new SharedArrayBuffer(total * Float32Array.BYTES_PER_ELEMENT)
      : new ArrayBuffer(total * Float32Array.BYTES_PER_ELEMENT);
    const pcm = new Float32Array(pcmBuf);
    for (let c = 0; c < nch; c++) pcm.set(channels[c], c * frames);

    // Control channel (shared when SAB, local-only otherwise).
    let controlBuf = null;
    let control;
    if (usingSAB) {
      controlBuf = new SharedArrayBuffer(CONTROL_SLOTS * Float64Array.BYTES_PER_ELEMENT);
      control = new Float64Array(controlBuf);
    } else {
      control = new Float64Array(CONTROL_SLOTS);
    }
    control[C_PLAYING] = active ? 1 : 0;

    const node = new AudioWorkletNode(this.ctx, 'runout-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      processorOptions: {
        channels: nch,
        frames,
        offset: win ? win.offset : 0,         // windowed material: where this window starts in the track, and the track's whole length
        total: win ? win.total : 0,
        pcm: usingSAB ? pcmBuf : null,        // SAB shared by reference
        control: usingSAB ? controlBuf : null,
      },
    });
    const gain = this.ctx.createGain();
    node.connect(gain);
    gain.connect(this.deckBus);

    const deck = { node, gain, control, usingSAB, frames: win ? win.total : frames, channels: nch, fallbackPos: 0, win: null };
    // The worklet tells the main thread when it is about to run out / has run out ('near' / 'ended'), so a hidden page whose timers are
    // throttled still advances the queue promptly (src/background.js pokes the transport loop from onPlaybackEdge).
    node.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'pos') deck.fallbackPos = d.value;
      else if (d.type === 'winswap') this._winSwapped(deck, d);
      else if ((d.type === 'near' || d.type === 'ended') && deck === this._deck && typeof this.onPlaybackEdge === 'function') {
        try { this.onPlaybackEdge(d.type); } catch { /* a listener must never break the audio path */ }
      }
    };
    if (!usingSAB) {
      // Fallback: hand the PCM over by transfer, drive control by message.
      node.port.postMessage({ type: 'pcm', pcm: pcmBuf, frames, channels: nch, offset: win ? win.offset : 0, total: win ? win.total : 0 }, [pcmBuf]);
      if (!active) node.port.postMessage({ type: 'playing', value: false });
    }
    return deck;
  }

  /** Make `deck` the one the public interface (rate/seek/position) talks to. */
  _adopt(deck) {
    this._deck = deck;
    this.node = deck.node;
    this.control = deck.control;
    this.usingSAB = deck.usingSAB;
    this.frames = deck.frames;
    this.channels = deck.channels;
  }

  /** Silence + release a deck's node and PCM (the worklet drops its buffer). */
  _freeDeck(deck) {
    if (!deck) return;
    if (deck.win) { deck.win.closed = true; clearInterval(deck.win.timer); try { deck.win.src.close(); } catch {} deck.win = null; }
    try { deck.node.port.postMessage({ type: 'free' }); } catch {}
    try { deck.node.disconnect(); deck.gain.disconnect(); } catch {}
    deck.control = null;
  }

  // The non-SAB position report lives on the active deck.
  get _fallbackPos() { return this._deck ? this._deck.fallbackPos : 0; }
  set _fallbackPos(v) { if (this._deck) this._deck.fallbackPos = v; }

  /**
   * Load decoded PCM. `channels` is an array of Float32Array (one per channel),
   * each `frames` long, already at the context sample rate. Replaces (and frees)
   * the previous deck and any queued next deck.
   */
  async load(channels, frames) {
    const old = this._deck;
    const deck = this._makeDeck(channels, frames, true);
    this.dropNext();
    this._adopt(deck);
    this._rate = 0;
    this._freeDeck(old); // a replaced deck must not keep playing under the new one
  }

  // ── Windowed long tracks (src/windowed, docs/WINDOWED.md) ───────────────────────────────────────────────────────────────
  // A track too long to hold decoded is played from windows of itself: the worklet owns the logical timeline (see worklet.js), this class decodes
  // the next / previous window ahead (src/windowed/plan.js decides which) and answers far seeks by decoding the window around the target.
  // Public surface is unchanged: frames = the whole track, position / seek are LOGICAL frames. At most two windows are resident.
  //   await engine.loadWindowed(source)   -> { channels } the first window's PCM (for the tempo feed; the caller must not keep it)
  //   engine.isWindowed / engine.windowStats
  get isWindowed() { return !!(this._deck && this._deck.win); }
  get windowStats() { const w = this._deck && this._deck.win; return w ? { active: { ...w.active }, queued: w.queued ? { ...w.queued } : null, busy: w.busy, decodes: w.decodes, seeks: w.seekDecodes } : null; }

  async loadWindowed(src) {
    const sr = this.ctx.sampleRate;
    const first = await src.decode(0, Math.round(FIRST_SEC * sr));
    const old = this._deck;
    const deck = this._makeDeck(first.channels, first.end - first.start, true, { offset: first.start, total: src.frames });
    deck.win = { src, total: src.frames, active: { s: first.start, e: first.end }, queued: null, busy: false, want: null, seekTok: 0, seekTarget: null, closed: false, decodes: 1, seekDecodes: 0, timer: 0 };
    deck.win.timer = setInterval(() => this._winTick(deck), 200);
    this.dropNext();
    this._adopt(deck);
    this._rate = 0;
    this._freeDeck(old);
    return { channels: first.channels };
  }

  _winTick(deck) {
    const w = deck.win; if (!w || w.closed || deck !== this._deck || w.busy || w.seekTarget !== null) return;
    const pos = this.position, dir = this._rate > 0.02 ? 1 : this._rate < -0.02 ? -1 : 0;
    const req = planWindow({ total: w.total, sr: this.ctx.sampleRate, active: w.active, queued: w.queued, pos, dir });
    if (req) this._winRun(deck, { ...req, kind: 'ahead' });
  }
  _winSwapped(deck, d) {
    const w = deck.win; if (!w || w.closed) return;
    w.active = { s: d.offset, e: d.offset + d.frames }; w.queued = null;
    if (deck === this._deck) this._winTick(deck);
  }
  _winRun(deck, req) {
    const w = deck.win; if (!w || w.closed) return;
    if (w.busy) { w.want = req; return; }
    w.busy = true;
    const tok = w.seekTok;
    w.src.decode(req.s, req.e).then((win) => {
      if (w.closed || deck.win !== w) return;
      if (req.kind === 'seek') { if (tok !== w.seekTok) return; w.seekDecodes++; this._winDeliver(deck, win, { immediate: true, seekTo: req.target }); w.active = { s: win.start, e: win.end }; w.queued = null; w.seekTarget = null; }
      else { if (tok !== w.seekTok || w.queued || w.seekTarget !== null) return; this._winDeliver(deck, win, { swapFwd: req.swapFwd, swapBack: req.swapBack }); w.queued = { s: win.start, e: win.end }; }
      w.decodes++;
    }).catch((e) => { if (!w.closed) { try { console.error('window decode failed', e); } catch {} if (req.kind === 'seek') { w.seekTarget = null; try { deck.node.port.postMessage({ type: 'hold', value: 0 }); } catch {} } } })
      .finally(() => { w.busy = false; const next = w.want; w.want = null; if (next && !w.closed) this._winRun(deck, next); });
  }
  _winDeliver(deck, win, extra) {
    const nch = win.channels.length, n = win.end - win.start;
    const buf = deck.usingSAB ? new SharedArrayBuffer(nch * n * 4) : new ArrayBuffer(nch * n * 4);
    const pcm = new Float32Array(buf);
    for (let c = 0; c < nch; c++) pcm.set(win.channels[c], c * n);
    const msg = { type: 'window', pcm: buf, frames: n, channels: nch, offset: win.start, total: deck.win.total, ...extra };
    deck.node.port.postMessage(msg, deck.usingSAB ? [] : [buf]);
  }
  _winSeek(target) {
    const deck = this._deck, w = deck.win, sr = this.ctx.sampleRate;
    target = Math.max(0, Math.min(w.total - 1, Math.round(target)));
    const sp = seekPlan({ total: w.total, sr, active: w.active, queued: w.queued, target });
    w.seekTok++;                                      // any seek supersedes a pending far seek
    if (sp.kind !== 'decode') {
      w.seekTarget = null;
      try { deck.node.port.postMessage({ type: 'hold', value: 0 }); } catch {}
      this._seekRaw(target);
      return;
    }
    w.seekTarget = target;
    try { deck.node.port.postMessage({ type: 'hold', value: 1 }); } catch {}   // silence until the window around the target is in
    this._winRun(deck, { s: sp.s, e: sp.e, kind: 'seek', target });
  }

  // ── Gapless queue hook (additive; the interface above is unchanged) ─────────
  // Bounded memory: at most TWO decks hold PCM (active + queued next), and the
  // previous one is released right after the join. The queue policy (when to
  // preload, memory budget, when to join) is pure and lives in queue.js.
  //
  //   await engine.prepareNext(channels, frames)  decode-ahead: builds a silent
  //                                               parked deck; callers may drop
  //                                               their `channels` afterwards
  //   engine.hasNext / engine.nextFrames          is a next deck queued?
  //   engine.joinNext({ fadeSec })                swap to it NOW: equal-power
  //                                               crossfade over fadeSec (min
  //                                               ~5 ms, so a join never clicks),
  //                                               carries the current rate, frees
  //                                               the old deck after the fade.
  //                                               Returns true if it joined.
  //   engine.dropNext()                           discard a queued deck
  //
  // After joinNext() the public interface (setRate/seek/position) addresses the
  // NEW deck from frame 0. Vinyl scrub is untouched: with nothing queued none of
  // this code runs.
  async prepareNext(channels, frames) {
    this.dropNext();
    this._next = this._makeDeck(channels, frames, false);
    return { frames };
  }

  get hasNext() { return !!this._next; }
  get nextFrames() { return this._next ? this._next.frames : 0; }

  dropNext() {
    if (this._next) { this._freeDeck(this._next); this._next = null; }
  }

  joinNext({ fadeSec = 0.05 } = {}) {
    const nx = this._next;
    const prev = this._deck;
    if (!nx || !prev) return false;
    this._next = null;
    const fade = Math.max(0.005, Math.min(12, fadeSec));
    const now = this.ctx.currentTime;
    // Equal-power curves (sin/cos) via value curves: smooth and sample-accurate.
    const N = 64, up = new Float32Array(N), down = new Float32Array(N);
    for (let i = 0; i < N; i++) { const x = (i / (N - 1)) * Math.PI / 2; up[i] = Math.sin(x); down[i] = Math.cos(x); }
    // A value curve may not share its start time with another event (Chrome throws "overlaps"), so clear both decks' schedules and let
    // each curve's own first value (0 up, 1 down) set the level at `now`.
    nx.gain.gain.cancelScheduledValues(now);
    nx.gain.gain.setValueCurveAtTime(up, now, fade);
    prev.gain.gain.cancelScheduledValues(now);
    prev.gain.gain.setValueCurveAtTime(down, now, fade);
    // Start the new deck at the current rate; the old one keeps its own until freed.
    const rate = this._rate || 0;
    if (nx.usingSAB) { nx.control[C_TARGET_RATE] = rate; nx.control[C_PLAYING] = 1; }
    else {
      nx.node.port.postMessage({ type: 'rate', value: rate });
      nx.node.port.postMessage({ type: 'playing', value: true });
    }
    this._adopt(nx);
    setTimeout(() => this._freeDeck(prev), Math.ceil((fade + 0.3) * 1000));
    return true;
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  setRate(rate) {
    this._rate = rate;
    if (this.usingSAB) this.control[C_TARGET_RATE] = rate;
    else this.node.port.postMessage({ type: 'rate', value: rate });
  }

  setPlaying(on) {
    if (this.usingSAB) this.control[C_PLAYING] = on ? 1 : 0;
    else this.node.port.postMessage({ type: 'playing', value: !!on });
  }

  /**
   * FX section hook (src/fx/controller.js). `p` = { mode 0..3, engage, len, rate, gate, amount, resume }; all-zero / mode 0 = off,
   * and the worklet then runs its original loop. Never called unless the FX section is open, so the plain path is untouched.
   */
  setFx(p) {
    if (!this._deck) return;
    if (this.usingSAB) {
      const c = this.control;
      c[C_FX_MODE] = p.mode | 0; c[C_FX_ENGAGE] = p.engage ? 1 : 0; c[C_FX_LEN] = p.len || 0; c[C_FX_RATE] = p.rate ?? 1;
      c[C_FX_GATE] = p.gate ?? 1; c[C_FX_AMOUNT] = p.amount || 0; c[C_FX_RESUME] = p.resume ? 1 : 0;
    } else {
      this.node.port.postMessage({ type: 'fx', mode: p.mode | 0, engage: p.engage ? 1 : 0, len: p.len || 0, rate: p.rate ?? 1, gate: p.gate ?? 1, amount: p.amount || 0, resume: p.resume ? 1 : 0 });
    }
  }

  /** Hard jump (tonearm set-down). `frames` is the new readPosition. */
  seek(frames) {
    if (this._deck && this._deck.win) return this._winSeek(frames);
    this._seekRaw(frames);
  }
  _seekRaw(frames) {
    if (this.usingSAB) {
      this.control[C_SEEK_POS] = frames;
      this.control[C_SEEK_GEN] += 1;
    } else {
      this.node.port.postMessage({ type: 'seek', value: frames });
      this._fallbackPos = frames;
    }
  }

  get position() {
    const w = this._deck && this._deck.win;
    if (w && w.seekTarget !== null) return w.seekTarget;     // a far seek is decoding: the needle is already there
    return this.usingSAB ? this.control[C_READ_POS] : this._fallbackPos;
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 44100;
  }

  /** Best-effort latency estimate. True end-to-end needs a loopback mic (§3). */
  get latencyEstimate() {
    const base = this.ctx?.baseLatency || 0;
    const output = this.ctx?.outputLatency || 0;
    return { base, output, total: base + output };
  }
}
