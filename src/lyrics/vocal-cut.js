// vocal-cut.js — karaoke's "Vocals" control. Lead vocals are almost always mixed to the centre (equal in both channels), so subtracting one
// channel from the other removes them (the classic "centre-channel cancellation"). Bass and kick drum are centred too, so the low end of
// the original mix (below LOW_KEEP_HZ) is added back. The result is mono and a little hollow; it is a karaoke switch, not a stem separator.
//
// It sits between AudioEngine.deckBus and musicBus, so ducking, the Booth's FX bus and the display's analyser (all after musicBus) are untouched.
//
//   deckBus ───┬── dry (gain 1 - a) ────────────────────────────────┐
//              └── splitter ─ L ─(+1)─┐                              ├─ destination
//                             R ─(-1)─┴─ side (L - R) ─ merger(both) ─ wet (gain a) ─┘
//              └── lowpass(LOW_KEEP_HZ) ─ wet ──────────────────────┘
// amount a: 0 = untouched (the wet path is disconnected entirely), 1 = vocals cut. Mono files (one channel) cannot be cut: the side is zero,
// so `canCut(channels)` says so and the UI greys the control.

export const LOW_KEEP_HZ = 160;
export const LEVELS = Object.freeze({ on: 0, low: 0.6, off: 1 });   // "Vocals: On / Low / Off" -> cut amount

export const canCut = (channels) => Number(channels) >= 2;

/** Pure: the gains for a cut amount (exported for tests). Equal-ish loudness: the side signal is about 3 dB quieter than the mix. */
export function gainsFor(amount) {
  const a = Math.max(0, Math.min(1, Number(amount) || 0));
  return { dry: 1 - a, wet: a * 1.25, low: a };
}

/**
 * Re-route `bus` (engine.deckBus, which feeds `out` = engine.musicBus) through the cut. Returns { set(amount), amount, destroy() }.
 * Nothing is inserted until the first set() above 0, and set(0) restores the plain bus -> out wiring. `bus` has no other outputs.
 */
export function createVocalCut(ctx, bus, out) {
  let nodes = null, amount = 0;
  const build = () => {
    const dry = ctx.createGain(), wet = ctx.createGain();
    const split = ctx.createChannelSplitter(2), inv = ctx.createGain(), side = ctx.createGain(), merge = ctx.createChannelMerger(2);
    const low = ctx.createBiquadFilter(), lowGain = ctx.createGain();
    inv.gain.value = -1;
    low.type = 'lowpass'; low.frequency.value = LOW_KEEP_HZ; low.Q.value = 0.7;
    side.channelCount = 1; side.channelCountMode = 'explicit';
    try { bus.disconnect(out); } catch { /* not connected */ }
    bus.connect(dry); dry.connect(out);
    bus.connect(split);
    split.connect(side, 0); split.connect(inv, 1); inv.connect(side);
    side.connect(merge, 0, 0); side.connect(merge, 0, 1);
    merge.connect(wet);
    bus.connect(low); low.connect(lowGain); lowGain.connect(wet);
    wet.connect(out);
    nodes = { dry, wet, split, inv, side, merge, low, lowGain };
  };
  const teardown = () => {
    if (!nodes) return;
    for (const n of Object.values(nodes)) { try { n.disconnect(); } catch { /* */ } }
    try { bus.disconnect(); } catch { /* */ }
    bus.connect(out);
    nodes = null;
  };
  const api = {
    set(a) {
      amount = Math.max(0, Math.min(1, Number(a) || 0));
      if (amount === 0) { teardown(); return; }
      if (!nodes) build();
      const g = gainsFor(amount), t = ctx.currentTime;
      for (const [k, v] of [['dry', g.dry], ['wet', g.wet], ['lowGain', g.low]]) {
        const p = nodes[k].gain;
        try { p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(v, t + 0.12); } catch { p.value = v; }   // click-free
      }
    },
    get amount() { return amount; },
    get active() { return !!nodes; },
    destroy() { teardown(); },
  };
  return api;
}
