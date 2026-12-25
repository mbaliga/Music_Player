// capture.js — recording a call: the microphone (getUserMedia + MediaRecorder) for the clip that goes on air, and the words, from
//   1. the CallIn plugin in the Android app: Android's speech recogniser, on the device only (createOnDeviceSpeechRecognizer)
//   2. a desktop browser's webkitSpeechRecognition, when it has one
//   3. otherwise the listener types them (the call sheet's text box)
// The microphone is asked for only here, when the listener starts talking in the call sheet. The clip is a Blob in memory: it is never
// written to a file or sent anywhere (clipFromBlob decodes it for the show and the Blob is let go).
//
//   createCallRecorder({ win, plugin, maxMs, onPartial, onTick, timers }) -> { start(), stop(), cancel(), canRecord, transcriber }
//     start() -> { ok, reason? }   reason: 'no_mic' | 'denied' | 'busy'
//     stop()  -> { blob|null, mime, durationMs, transcript, source: 'native'|'browser'|null }
import { processClip } from './clip.js';

const MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function recorderSupport(win = typeof window !== 'undefined' ? window : {}) {
  const md = win.navigator && win.navigator.mediaDevices;
  const canRecord = !!(md && typeof md.getUserMedia === 'function' && typeof win.MediaRecorder === 'function');
  const SR = win.SpeechRecognition || win.webkitSpeechRecognition || null;
  return { canRecord, browserSpeech: typeof SR === 'function' ? SR : null };
}

export function createCallRecorder({ win = typeof window !== 'undefined' ? window : {}, plugin = null, maxMs = 20000, onPartial = () => {}, onTick = () => {}, timers = { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (t) => clearTimeout(t), setInterval: (f, ms) => setInterval(f, ms), clearInterval: (t) => clearInterval(t) }, now = () => Date.now() } = {}) {
  const sup = recorderSupport(win);
  let stream = null, rec = null, chunks = [], mime = '', startedAt = 0, tick = null, cap = null, words = '', heard = '', source = null;
  let native = null;     // Promise of the plugin's listen() result
  let partialSub = null;
  let browser = null;    // a SpeechRecognition instance
  let browserDone = null;
  let auto = null;
  let running = false;

  const transcriber = plugin && typeof plugin.listen === 'function' ? 'native' : sup.browserSpeech ? 'browser' : null;

  function stopTracks() { try { stream && stream.getTracks().forEach((t) => t.stop()); } catch { /* */ } stream = null; }
  function clearTimers() { if (tick) timers.clearInterval(tick); tick = null; if (auto) timers.clearTimeout(auto); auto = null; }

  async function startWords() {
    if (transcriber === 'native') {
      try {
        if (typeof plugin.addListener === 'function') partialSub = await plugin.addListener('partial', (e) => { if (e && typeof e.text === 'string') { heard = e.text; onPartial(heard); } });
      } catch { partialSub = null; }
      native = Promise.resolve().then(() => plugin.listen({ maxMs, onDeviceOnly: true })).then((r) => r || {}, (e) => ({ error: (e && (e.code || e.message)) || 'failed' }));
      source = 'native';
      return;
    }
    if (transcriber === 'browser') {
      try {
        browser = new sup.browserSpeech();
        browser.continuous = true; browser.interimResults = true;
        try { browser.lang = (win.navigator && win.navigator.language) || 'en-US'; } catch { /* */ }
        let finals = '';
        browserDone = new Promise((res) => {
          browser.onresult = (ev) => {
            let interim = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) { const r = ev.results[i]; if (r.isFinal) finals += `${r[0].transcript} `; else interim += r[0].transcript; }
            heard = `${finals}${interim}`.trim(); words = finals.trim() || heard; onPartial(heard);
          };
          browser.onerror = () => res();
          browser.onend = () => res();
        });
        browser.start();
        source = 'browser';
      } catch { browser = null; source = null; }
    }
  }

  return {
    get canRecord() { return sup.canRecord; },
    transcriber,
    get heard() { return heard; },
    get running() { return running; },
    async start() {
      if (running) return { ok: false, reason: 'busy' };
      if (!sup.canRecord) return { ok: false, reason: 'no_mic' };
      try {
        stream = await win.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      } catch (e) {
        return { ok: false, reason: e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'no_mic' };
      }
      mime = MIMES.find((m) => { try { return win.MediaRecorder.isTypeSupported && win.MediaRecorder.isTypeSupported(m); } catch { return false; } }) || '';
      try { rec = new win.MediaRecorder(stream, mime ? { mimeType: mime } : undefined); } catch { stopTracks(); return { ok: false, reason: 'no_mic' }; }
      chunks = []; heard = ''; words = '';
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.start(250);
      startedAt = now(); running = true;
      tick = timers.setInterval(() => onTick(now() - startedAt), 250);
      auto = timers.setTimeout(() => { onTick(maxMs); }, maxMs);
      await startWords();
      return { ok: true };
    },
    async stop() {
      if (!running) return { blob: null, mime, durationMs: 0, transcript: '', source: null };
      running = false;
      clearTimers();
      const durationMs = now() - startedAt;
      const stopped = new Promise((res) => { try { rec.onstop = () => res(); rec.stop(); } catch { res(); } });
      if (transcriber === 'native') { try { await plugin.stop(); } catch { /* */ } }
      if (browser) { try { browser.stop(); } catch { /* */ } }
      await Promise.race([stopped, new Promise((r) => timers.setTimeout(r, 1500))]);
      stopTracks();
      let transcript = '';
      if (native) {
        const r = await Promise.race([native, new Promise((res) => timers.setTimeout(() => res({ error: 'timeout' }), 3000))]);
        transcript = (r && typeof r.text === 'string' && r.text.trim()) || heard;
      } else if (browser) {
        await Promise.race([browserDone, new Promise((r) => timers.setTimeout(r, 1500))]);
        transcript = words || heard;
      }
      try { partialSub && partialSub.remove && partialSub.remove(); } catch { /* */ }
      const blob = chunks.length && typeof win.Blob === 'function' ? new win.Blob(chunks, { type: mime || 'audio/webm' }) : null;
      chunks = [];
      return { blob, mime, durationMs, transcript: transcript.replace(/\s+/g, ' ').trim().slice(0, 600), source: transcript ? source : null };
    },
    cancel() {
      running = false; clearTimers();
      try { rec && rec.state !== 'inactive' && rec.stop(); } catch { /* */ }
      try { plugin && plugin.cancel && plugin.cancel(); } catch { /* */ }
      try { browser && browser.abort && browser.abort(); } catch { /* */ }
      try { partialSub && partialSub.remove && partialSub.remove(); } catch { /* */ }
      stopTracks(); chunks = []; heard = ''; words = '';
    },
  };
}

/**
 * The recorded Blob -> a clip the show can play: decoded with the app's AudioContext, trimmed, level-matched and capped (clip.js), played
 * straight to the output (not through the music bus, which the show ducks under it). null when it cannot be decoded or holds nothing.
 * dispose() lets go of the audio: nothing of the call is kept.
 */
export async function clipFromBlob(blob, ctx) {
  if (!blob || !ctx || typeof ctx.decodeAudioData !== 'function') return null;
  let buf;
  try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); } catch { return null; }
  const channels = [];
  for (let i = 0; i < buf.numberOfChannels; i++) channels.push(buf.getChannelData(i));
  const p = processClip({ channels, sampleRate: buf.sampleRate });
  buf = null;
  if (p.silent) return null;
  let out = ctx.createBuffer(1, p.samples.length, p.sampleRate);
  out.copyToChannel(p.samples, 0);
  let src = null;
  return {
    durationSec: p.durationSec,
    play() {
      return new Promise((resolve) => {
        if (!out) return resolve(false);
        try {
          src = ctx.createBufferSource(); src.buffer = out; src.connect(ctx.destination);
          src.onended = () => resolve(true);
          if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(() => {});
          src.start();
        } catch { resolve(false); }
      });
    },
    stop() { try { src && src.stop(); } catch { /* */ } try { src && src.disconnect(); } catch { /* */ } src = null; },
    dispose() { this.stop(); out = null; },
  };
}
