#!/usr/bin/env python3
"""Replay the desktop-Chromium verification of You Radio (docs/RADIO_ARCHITECTURE.md section 16, HANDOFF.md).

Needs: ffmpeg (with libmp3lame), Playwright for Python, and the dev server running:  python3 serve.py 8123
Usage:  python3 scripts/verify-you-radio.py [fake|real] [outdir]

  fake (default)  injects a fake window.speechSynthesis whose events fire like a real engine, because headless Chromium
                  reports no voices and fails every speak(). Captions, ducking, skip, stop and offline are then checked.
  real            leaves the browser's own speechSynthesis alone (expect 0 voices and 'synthesis-failed' in headless).

It generates six tagged 32 s MP3s, scans them through the app's folder-input fallback, tunes the Radio tab's tuner to You Radio (always
on the band: preset 1), presses Play and prints a JSON report; screenshots go to outdir. NOT a substitute for the on-device checks.
Set CHROME=/path/to/chrome if Playwright's own browser revision is not installed.
"""
import os, subprocess, tempfile
import json, sys, time, glob
from playwright.sync_api import sync_playwright
import pwfix  # noqa: F401  (widens a <400 px viewport while a file chooser opens; see scripts/pwfix.py)

MODE = sys.argv[1] if len(sys.argv) > 1 else 'fake'
SP = sys.argv[2] if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='you-radio-')
SHOTS = os.path.join(SP, 'shots'); os.makedirs(SHOTS, exist_ok=True)
URL = os.environ.get('URL', 'http://localhost:8123/index.html')
ORIGIN = URL.split('/index.html')[0]
LIB = os.path.join(SP, 'lib')
SPECS = [('Harbor Lights', 'Mara Quill', 'Night Shift', 220, 'Jazz'), ('Paper Moon', 'The Velvet Lanterns', 'Night Shift', 262, 'Jazz'),
         ('Slow Window', 'Low Tide Orchestra', 'Tidal', 294, 'Ambient'), ('Copper Rain', 'June Parlor', 'Tidal', 330, 'Folk'),
         ('Static Orchard', 'Static Orchard', 'Orchard Hum', 392, 'Electronic'), ('Salt and Ember', 'Hollis Reed', 'Orchard Hum', 440, 'Rock')]

def open_menu(page):
    """Open the menu with the real UI. A browse screen (Songs, Mixtapes, Radio, the records carousel) puts Back to the stacks where the
    menu key was (round 1), so from there Back goes home first and the Library page's menu key opens the drawer."""
    if not page.locator('.page:not([hidden]) > .page-head > .hamburger').is_visible():
        page.click('.page:not([hidden]) > .page-head > .page-back')
        page.wait_for_function('document.querySelector(".page:not([hidden])").dataset.section === "library"'); page.wait_for_timeout(400)
    page.click('.page:not([hidden]) > .page-head > .hamburger')

def to_section(page, sec):
    """Navigate with the real UI: hamburger -> drawer item (the library overlay and its tabs no longer exist; see docs/SHELL.md)."""
    if page.evaluate('document.querySelector(".page:not([hidden])").dataset.section') == sec: return
    open_menu(page)
    page.click(f'.drawer-item[data-section="{sec}"]')
    page.wait_for_function('s => { const p = document.querySelector(`.page[data-section="${s}"]`); return p && !p.hidden }', arg=sec)
    time.sleep(0.5)   # the card's spring settles


def scan_via_settings(page):
    """The folder-picker scan from Settings > Library > Scan now (the old #libScan button went away with the new Albums library)."""
    to_section(page, 'settings')
    page.wait_for_selector('.st-group[data-group="library"]', state='attached')   # the page mounts on its first visit
    page.evaluate("document.querySelector('.st-group[data-group=\"library\"]').open = true")
    with page.expect_file_chooser() as fc:
        page.click('.st-group[data-group="library"] .st-btn.primary')
    fc.value.set_files(LIB)
    time.sleep(3.5)

def make_fixtures():
    os.makedirs(LIB, exist_ok=True)
    for i, (t, a, al, f, g) in enumerate(SPECS, 1):
        out = os.path.join(LIB, f"0{i} - {t.replace(' ', '_')}.mp3")
        if os.path.exists(out): continue
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', f'sine=frequency={f}:duration=32:sample_rate=44100', '-f', 'lavfi', '-i', f'sine=frequency={f*2}:duration=32',
                        '-filter_complex', '[0][1]amix=inputs=2:weights=1 0.3,volume=0.5[a]', '-map', '[a]', '-metadata', f'title={t}', '-metadata', f'artist={a}', '-metadata', f'album={al}',
                        '-metadata', f'genre={g}', '-metadata', f'track={i}', '-c:a', 'libmp3lame', '-b:a', '96k', out], check=True)

FAKE_SPEECH = """
(() => {
  const log = { spoken: [], cancels: 0, voicesAsked: 0 };
  window.__speech = log;
  class U { constructor(t){ this.text=t; this.rate=1; this.pitch=1; this.volume=1; } }
  let cur = null, timers = [];
  const synth = {
    speaking:false, pending:false, paused:false,
    _v:[{name:'Fake Alex',lang:'en-US',voiceURI:'fa',localService:true,default:true},{name:'Fake Fiona',lang:'en-GB',voiceURI:'ff',localService:true,default:false}],
    getVoices(){ log.voicesAsked++; return this._v; }, addEventListener(){}, removeEventListener(){}, resume(){},
    speak(u){
      log.spoken.push({text:u.text, rate:u.rate, pitch:u.pitch, voice:u.voice&&u.voice.name, t:performance.now()});
      cur=u; this.speaking=true;
      const words=(u.text.match(/\\S+/g)||[]).length, dur=Math.max(400, words/(2.6*(u.rate||1))*1000);
      const at=(f,ms)=>timers.push(setTimeout(()=>{ if(cur===u) f(); }, ms));
      at(()=>u.onstart&&u.onstart({}),60);
      for(let i=1;i<=words;i++) at(()=>u.onboundary&&u.onboundary({}), 60+dur*i/(words+1));
      at(()=>{ this.speaking=false; cur=null; u.onend&&u.onend({}); }, dur);
    },
    cancel(){ log.cancels++; const u=cur; cur=null; this.speaking=false; timers.forEach(clearTimeout); timers=[]; if(u&&u.onerror) u.onerror({error:'interrupted'}); },
  };
  Object.defineProperty(window,'speechSynthesis',{value:synth,configurable:true});
  window.SpeechSynthesisUtterance = U;
})();
"""

BUS_HOOK = """
(() => {
  const orig = AudioNode.prototype.connect;
  window.__busCandidates = 0;
  AudioNode.prototype.connect = function(dest, ...r){
    try {
      if (!window.__bus && this instanceof GainNode && dest && dest.constructor && dest.constructor.name === 'AudioDestinationNode') {
        window.__bus = this; window.__busCandidates++;
        const ctx = this.context; const an = ctx.createAnalyser(); an.fftSize = 2048; orig.call(this, an); window.__an = an;
      }
    } catch(e) {}
    return orig.call(this, dest, ...r);
  };
  window.__rms = () => { const an = window.__an; if(!an) return -1; const b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(b); let s=0; for (const x of b) s+=x*x; return Math.sqrt(s/b.length); };
})();
"""

YOU_KEY = 'ai-you|you'      # stationKey(aiYouStation())
RADIO = 'window.__rt.app().radio()'
def radio_ready(page):
    to_section(page, 'radio')
    page.wait_for_function(f'window.__rt && {RADIO} && {RADIO}.tuner && document.querySelectorAll(".tuner .tn-st").length >= 6', timeout=10000)
def you_on_band(page): return page.evaluate(f'{RADIO}.tuner.stations.some(s => s.key === "{YOU_KEY}")')
def tune_you(page):
    ok = page.evaluate(f'{RADIO}.tuner.tuneTo("{YOU_KEY}", {{ animate: false }})'); time.sleep(0.3); return ok

def run():
    make_fixtures()
    out = {}
    with sync_playwright() as p:
        b = p.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--autoplay-policy=no-user-gesture-required', '--no-sandbox'])
        ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 860}, device_scale_factor=2)
        ctx.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch(e) {}')
        ctx.add_init_script(BUS_HOOK)
        if MODE == 'fake':
            ctx.add_init_script(FAKE_SPEECH)
        page = ctx.new_page()
        reqs = []
        page.on('request', lambda r: reqs.append(r.url))
        bad = []
        page.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' else None)
        page.goto(URL)
        page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent)')
        time.sleep(0.5)

        # --- Phase A: You and You City are always on the band (no switch); preset 1 is You
        radio_ready(page)
        out['A_you_on_band'] = you_on_band(page)
        out['A_you_city_on_band'] = page.evaluate(f'{RADIO}.tuner.stations.some(s => s.kind === "you-city")')
        out['A_preset_1'] = page.get_attribute('.set-preset[data-n="1"]', 'aria-label')
        out['A_flag_in_storage'] = page.evaluate('localStorage.getItem("runout.flag.radio.ai")')
        page.screenshot(path=SHOTS + '/01-radio-tab.png')

        # --- Phase B: scan the generated library via the file-input fallback
        scan_via_settings(page)
        out['B_albums'] = 'scanned via Settings'
        page.screenshot(path=SHOTS + '/02-library-scanned.png')

        # --- Phase C: tune to You Radio and start it
        radio_ready(page)
        out['C_tuned'] = tune_you(page)
        out['C_tuned_valuetext'] = page.get_attribute('.tuner-glass', 'aria-valuetext')
        page.screenshot(path=SHOTS + '/03-tuned-to-you-radio.png')
        page.evaluate('''() => {
          window.__fast = []; window.__chunks = [];
          const ctx = window.__bus.context;
          const sp = ctx.createScriptProcessor(1024, 2, 1);
          let prev = 0;
          sp.onaudioprocess = (e) => { const d = e.inputBuffer.getChannelData(0); let m = 0, pk = 0; for (let i = 0; i < d.length; i++) { const dx = Math.abs(d[i] - prev); if (dx > m) m = dx; if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]); prev = d[i]; } window.__chunks.push([ctx.currentTime, m, pk, window.__bus.gain.value]); };
          window.__bus.connect(sp); sp.connect(ctx.destination);
          setInterval(() => window.__fast.push([ctx.currentTime, window.__bus.gain.value]), 5);
        }''')
        out['C_requests_before_station_click'] = len(reqs)
        t0 = time.time()
        page.click('.tuner-play')
        page.wait_for_selector('.ai-card .ai-label', state='visible')
        out['C_label'] = page.inner_text('.ai-label')
        page.wait_for_function('document.querySelector(".ai-now-title") && document.querySelector(".ai-now-title").textContent !== "Tuning in…"', timeout=15000)
        out['C_first_title_after_s'] = round(time.time() - t0, 2)
        out['C_external_requests_after_station_click'] = [u for u in reqs[out['C_requests_before_station_click']:] if not u.startswith(ORIGIN)]
        out['C_now_title'] = page.inner_text('.ai-now-title')
        out['C_now_sub'] = page.inner_text('.ai-now-sub')

        # sample gain / rms / captions for ~25 s
        samples = []
        caps_seen = []
        t1 = time.time()
        shot_taken = False
        while time.time() - t1 < 28:
            s = page.evaluate('({g: window.__bus ? window.__bus.gain.value : null, rms: window.__rms(), speaking: window.__speech ? window.__speech.spoken.length : null, sp: window.__speech ? !!window.speechSynthesis.speaking : null})')
            caps = page.locator('.ai-cap').all_inner_texts()
            if caps and caps[-1] not in caps_seen: caps_seen.append(caps[-1])
            samples.append((round(time.time() - t1, 2), s['g'], s['rms'], s['sp']))
            if s['sp'] and not shot_taken and s['g'] is not None and s['g'] < 0.4:
                page.screenshot(path=SHOTS + '/04-you-radio-speaking-ducked.png'); shot_taken = True
            time.sleep(0.1)
        out['C_captions_seen'] = caps_seen
        sp = [x for x in samples if x[3]]
        ns = [x for x in samples if not x[3] and x[0] > 3]
        out['C_gain_while_speaking_min'] = min([x[1] for x in sp]) if sp else None
        out['C_gain_while_speaking_median'] = sorted([x[1] for x in sp])[len(sp)//2] if sp else None
        out['C_gain_idle_median'] = sorted([x[1] for x in ns])[len(ns)//2] if ns else None
        out['C_rms_speaking_median'] = sorted([x[2] for x in sp])[len(sp)//2] if sp else None
        out['C_rms_idle_median'] = sorted([x[2] for x in ns])[len(ns)//2] if ns else None
        gs = [x[1] for x in samples if x[1] is not None]
        # click check: largest change of gain between consecutive 100 ms samples
        out['C_max_gain_step_per_100ms'] = round(max(abs(a - b) for a, b in zip(gs, gs[1:])), 3) if len(gs) > 1 else None
        fast = page.evaluate('window.__fast')
        # gain slope measured in AUDIO time over >= 20 ms windows (timer jitter makes tiny windows meaningless)
        slopes = []
        j = 0
        for i in range(len(fast)):
            while j < len(fast) and fast[j][0] - fast[i][0] < 0.02: j += 1
            if j < len(fast): slopes.append(abs(fast[j][1] - fast[i][1]) / (fast[j][0] - fast[i][0]))
        out['C_fast_samples'] = len(fast)
        out['C_max_gain_slope_per_s_20ms_windows'] = round(max(slopes), 2) if slopes else None
        out['C_expected_attack_slope_per_s'] = round((1-0.1995)/0.22, 2)
        chunks = [c for c in page.evaluate('window.__chunks') if c[0] > 4.0]  # skip the song-onset transient at the very start
        out['C_audio_chunks'] = len(chunks)
        steady = [c for c in chunks if c[2] > 0.02 and abs(c[3]-1) < 1e-6]   # full-level music, no ducking
        ducked = [c for c in chunks if c[2] > 0.003 and abs(c[3]-0.1995) < 1e-3]
        ramp = [c for c in chunks if 0.2 < c[3] < 0.999]
        out['C_chunks_steady_full_gain'] = len(steady); out['C_chunks_ducked'] = len(ducked); out['C_chunks_ramping'] = len(ramp)
        out['C_max_sample_step_steady'] = round(max(c[1] for c in steady), 4) if steady else None
        out['C_max_sample_step_ducked'] = round(max(c[1] for c in ducked), 4) if ducked else None
        out['C_max_sample_step_ramping'] = round(max(c[1] for c in ramp), 4) if ramp else None
        # gain transitions: contiguous runs where the gain is changing, with their duration and span
        runs = []; cur = None
        for fa, fb in zip(fast, fast[1:]):
            ch = abs(fb[1]-fa[1]) > 1e-4
            if ch and cur is None: cur = [fa[0], fa[1], fb[0], fb[1]]
            elif ch and cur is not None: cur[2], cur[3] = fb[0], fb[1]
            elif not ch and cur is not None: runs.append(cur); cur = None
        out['C_gain_transitions'] = [{'t0': round(r[0],3), 'dur_ms': round((r[2]-r[0])*1000), 'from': round(r[1],3), 'to': round(r[3],3)} for r in runs]
        def norm(cs):
            r = [c[1]/c[2] for c in cs if c[2] > 0.003]   # chunks that are near-silent (peak <= 0.003) carry no click information
            return round(max(r), 4) if r else None
        out['C_norm_step_steady'] = norm(steady); out['C_norm_step_ducked'] = norm(ducked); out['C_norm_step_ramping'] = norm(ramp)
        out['C_top5_sample_steps_overall'] = sorted([(round(c[1],3), round(c[0],2), round(c[3],3)) for c in chunks], reverse=True)[:5]
        out['C_spoken'] = page.evaluate('window.__speech ? window.__speech.spoken.map(s => ({text: s.text, voice: s.voice, rate: +s.rate.toFixed(2), pitch: +s.pitch.toFixed(2)})) : null')
        page.screenshot(path=SHOTS + '/05-you-radio-on-air.png')

        # --- Phase D: skip
        title_before = page.inner_text('.ai-now-title')
        cancels_before = page.evaluate('window.__speech ? window.__speech.cancels : 0')
        page.click('.set-keys [data-act="skip"]')
        page.wait_for_function('(t) => document.querySelector(".ai-now-title").textContent !== t', arg=title_before, timeout=8000)
        out['D_title_before'] = title_before
        out['D_title_after_skip'] = page.inner_text('.ai-now-title')
        time.sleep(0.5)
        out['D_gain_after_skip'] = page.evaluate('window.__bus.gain.value')

        # --- Phase E: offline
        ctx.set_offline(True)
        out['E_navigator_online'] = page.evaluate('navigator.onLine')
        n_reqs = len(reqs)
        title_e = page.inner_text('.ai-now-title')
        # wait for the next song to join on its own (32 s songs)
        try:
            page.wait_for_function('(t) => document.querySelector(".ai-now-title").textContent !== t', arg=title_e, timeout=45000)
            out['E_joined_next_song_offline'] = page.inner_text('.ai-now-title')
        except Exception as e:
            out['E_joined_next_song_offline'] = 'TIMEOUT'
        out['E_new_requests_while_offline'] = reqs[n_reqs:]
        out['E_state'] = page.evaluate('(() => { const l = document.querySelector(\'.tuner [data-part="on-air"]\'); return l ? l.dataset.phase + " / " + l.textContent : null; })()')
        page.screenshot(path=SHOTS + '/06-offline-still-playing.png')
        ctx.set_offline(False)

        # --- Phase F: stop mid-speech if possible
        for _ in range(300):
            if page.evaluate('window.__speech ? window.speechSynthesis.speaking : true'): break
            time.sleep(0.1)
        out['F_speaking_at_stop'] = page.evaluate('window.__speech ? window.speechSynthesis.speaking : null')
        c_before = page.evaluate('window.__speech ? window.__speech.cancels : 0')
        page.click('.radio-stop')      # You Radio stops at once (only a pre-written show signs off first)
        time.sleep(0.6)
        out['F_cancels_added'] = (page.evaluate('window.__speech ? window.__speech.cancels : 0') - c_before) if MODE == 'fake' else None
        out['F_speaking_after_stop'] = page.evaluate('window.__speech ? window.speechSynthesis.speaking : null')
        out['F_gain_after_stop'] = page.evaluate('window.__bus.gain.value')
        time.sleep(1.5)
        out['F_rms_after_stop'] = [round(page.evaluate('window.__rms()'), 5) for _ in range(5)]
        out['F_panel_hidden'] = page.evaluate('document.querySelector(".ai-panel").classList.contains("hidden")')
        spoken_n = page.evaluate('window.__speech ? window.__speech.spoken.length : 0')
        time.sleep(8)
        out['F_spoken_after_stop'] = (page.evaluate('window.__speech ? window.__speech.spoken.length : 0') - spoken_n) if MODE == 'fake' else None
        page.screenshot(path=SHOTS + '/07-stopped.png')

        # --- Phase G: reload: You is still on the band, and the band comes back on it (the tuned station is remembered)
        page.reload()
        page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent)')
        radio_ready(page)
        out['G_you_on_band_after_reload'] = you_on_band(page)
        out['G_tuned_after_reload'] = page.get_attribute('.tuner-glass', 'aria-valuetext')

        # --- Phase H: empty library (library is not restored: tracks need re-link)
        tune_you(page); page.click('.tuner-play')
        page.wait_for_function('document.querySelector(".ai-note") && document.querySelector(".ai-note").textContent.length > 0', timeout=8000)
        out['H_empty_note'] = page.inner_text('.ai-card .ai-note')
        out['H_on_air_lamp'] = page.inner_text('.tuner [data-part="on-air"]')
        page.screenshot(path=SHOTS + '/08-empty-library.png')
        if page.locator('.radio-stop:visible').count(): page.click('.radio-stop')
        # the developer kill switch (src/radio/flag.js) is the only thing that takes You off the band
        page.evaluate('localStorage.setItem("runout.flag.radio.ai", "0")'); page.reload()
        page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent)')
        radio_ready(page)
        out['H_you_on_band_with_kill_switch'] = you_on_band(page)
        page.evaluate('localStorage.removeItem("runout.flag.radio.ai")')

        ext = [u for u in reqs if not u.startswith(ORIGIN) and not u.startswith('data:') and not u.startswith('blob:')]
        out['external_requests'] = ext
        out['page_errors'] = errs[:10]
        out['http_errors'] = bad
        b.close()
    print(json.dumps(out, indent=1, default=str))
    # the measurements above were report-only; these are the assertions that make the script a gate
    fails = []
    real_errs = [e for e in out.get('page_errors', []) if 'Failed to load resource' not in e]   # the dev server has no stations/ folder: a known 404
    if real_errs: fails.append(f"page errors: {real_errs}")
    if out.get('C_external_requests_after_station_click'): fails.append('You Radio made external requests')
    if not out.get('A_you_on_band') or not out.get('G_you_on_band_after_reload'): fails.append('You Radio is not on the tuner band')
    if out.get('H_you_on_band_with_kill_switch'): fails.append('the developer kill switch did not take You off the band')
    g_sp, g_idle = out.get('C_gain_while_speaking_min'), out.get('C_gain_idle_median')
    if g_sp is not None and g_idle is not None and not (g_sp < 0.4 and g_idle > 0.9): fails.append(f'ducking: speaking min gain {g_sp}, idle median {g_idle}')
    if out.get('C_max_gain_slope_per_s_20ms_windows') and out['C_max_gain_slope_per_s_20ms_windows'] > 2 * out['C_expected_attack_slope_per_s']: fails.append('duck ramp steeper than twice the expected attack slope (click risk)')
    if fails: print('FAIL: ' + '; '.join(fails)); sys.exit(1)
    print('PASS: You Radio verification')

run()
