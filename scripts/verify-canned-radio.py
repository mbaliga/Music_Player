#!/usr/bin/env python3
"""Replay the desktop-Chromium verification of the Radio tab's tuner and the canned (pre-written) stations. Prints a JSON report.

Needs: ffmpeg (libmp3lame, libopus), Playwright for Python, and the dev server:  python3 serve.py 8123
Usage:  python3 scripts/verify-canned-radio.py [outdir]
Set CHROME=/path/to/chrome when Playwright's own browser revision is not installed (e.g. /opt/pw-browsers/chromium-1243/chrome-linux64/chrome).

What it reports (it injects a FAKE window.speechSynthesis because headless Chromium has no voices; REAL SPEECH IS NEVER HEARD):
  A  Radio tab: the tuner's band marks the six pre-written stations (names from the pack JSON); You and You City are always on it
  B  tune to a show and press Play: "Works offline" label, captions with the speaking person's name, the music bus ducks while speech
     runs and returns to unity, several distinct voices, Skip (in the set's keys), the favourite star beside the frequency
  C  offline (context.set_offline): the show keeps going and a station already loaded restarts with ZERO new requests
  D  Stop signs off ("Stop now"), then stops
  E  after a reload the band is back on the last station with its star; Play before a re-scan says the library is empty, after it plays
  F  audio pack (stub manifest + generated Opus served through request interception): recordings play through <audio>, the .m4a alt
     is offered when the Opus is refused, and a recording that fails to decode is spoken by TTS instead
The AI style cards and their audition went with the old dial (review round 1: the Radio tab is one tuner); nothing checks them here.
It generates six tagged MP3s, scans them through the folder-input fallback; screenshots go to outdir.
NOT a substitute for the on-device checks (voices on the RedMagic, Opus decode in the Android WebView, ducking feel, audio focus, screen off).
"""
import json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright
import pwfix  # noqa: F401  (widens a <400 px viewport while a file chooser opens; see scripts/pwfix.py)

SP = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix='canned-radio-')
SHOTS = os.path.join(SP, 'shots'); os.makedirs(SHOTS, exist_ok=True)
URL = os.environ.get('URL', 'http://localhost:8123/index.html')
ORIGIN = URL.rsplit('/', 1)[0]
LIB = os.path.join(SP, 'lib')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SPECS = [('Harbor Lights', 'Mara Quill', 'Night Shift', 220, 'Jazz'), ('Paper Moon', 'The Velvet Lanterns', 'Night Shift', 262, 'Jazz'),
         ('Slow Window', 'Low Tide Orchestra', 'Tidal', 294, 'Ambient'), ('Copper Rain', 'June Parlor', 'Tidal', 330, 'Folk'),
         ('Static Orchard', 'Static Orchard', 'Orchard Hum', 392, 'Electronic'), ('Salt and Ember', 'Hollis Reed', 'Orchard Hum', 440, 'Rock')]
SONG_SEC = 40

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


def make_fixtures():
    os.makedirs(LIB, exist_ok=True)
    for i, (t, a, al, f, g) in enumerate(SPECS, 1):
        out = os.path.join(LIB, f"0{i} - {t.replace(' ', '_')}.mp3")
        if os.path.exists(out): continue
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', f'sine=frequency={f}:duration={SONG_SEC}:sample_rate=44100', '-f', 'lavfi', '-i', f'sine=frequency={f*2}:duration={SONG_SEC}',
                        '-filter_complex', '[0][1]amix=inputs=2:weights=1 0.3,volume=0.5[a]', '-map', '[a]', '-metadata', f'title={t}', '-metadata', f'artist={a}', '-metadata', f'album={al}',
                        '-metadata', f'genre={g}', '-metadata', f'track={i}', '-c:a', 'libmp3lame', '-b:a', '96k', out], check=True)

def make_opus(path, sec=2):
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', f'sine=frequency=180:duration={sec}:sample_rate=48000', '-c:a', 'libopus', '-b:a', '24k', path], check=True)

FAKE_SPEECH = """
(() => {
  const log = { spoken: [], cancels: 0 };
  window.__speech = log;
  class U { constructor(t){ this.text=t; this.rate=1; this.pitch=1; this.volume=1; } }
  let cur = null, timers = [];
  const V = [['Fake Samantha','en-US'],['Fake Daniel','en-GB'],['Fake Karen','en-AU'],['Fake Moira','en-IE'],['Fake Alex','en-US']].map(([n,l],i)=>({name:n,lang:l,voiceURI:'fv'+i,localService:true,default:i===0}));
  const synth = {
    speaking:false, pending:false, paused:false, _v:V,
    getVoices(){ return this._v; }, addEventListener(){}, removeEventListener(){}, resume(){},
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
  AudioNode.prototype.connect = function(dest, ...r){
    try {
      if (!window.__bus && this instanceof GainNode && dest && dest.constructor && dest.constructor.name === 'AudioDestinationNode') {
        window.__bus = this;
        const ctx = this.context; const an = ctx.createAnalyser(); an.fftSize = 2048; orig.call(this, an); window.__an = an;
      }
    } catch(e) {}
    return orig.call(this, dest, ...r);
  };
  window.__rms = () => { const an = window.__an; if(!an) return -1; const b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(b); let s=0; for (const x of b) s+=x*x; return Math.sqrt(s/b.length); };
})();
"""

def local(u): return u.startswith(ORIGIN) or u.startswith('data:') or u.startswith('blob:')

RADIO = 'window.__rt.app().radio()'
OFFLINE_READY = 'window.__rt && window.__rt.app().radio() && window.__rt.app().radio().tuner && document.querySelectorAll(\'.tuner .tn-st[data-kind="offline"]\').length >= 6'

def open_radio(page):
    page.goto(URL)
    page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent)')
    time.sleep(0.4)
    to_section(page, 'radio')
    page.wait_for_function(OFFLINE_READY, timeout=10000)

def scan_via_settings(page):
    """The folder-picker scan, started from Settings > Library > Scan now (the old #libScan button went away with the new Albums library)."""
    to_section(page, 'settings')
    page.wait_for_selector('.st-group[data-group="library"]', state='attached')   # the page mounts on its first visit
    page.evaluate("document.querySelector('.st-group[data-group=\"library\"]').open = true")
    with page.expect_file_chooser() as fc:
        page.click('.st-group[data-group="library"] .st-btn.primary')
    fc.value.set_files(LIB)
    time.sleep(3.5)   # tags are read and the library is persisted; there is no shelf element to wait on any more

def scan(page):
    scan_via_settings(page)
    to_section(page, 'radio')
    page.wait_for_function(OFFLINE_READY, timeout=10000)

# The Radio tab is one tuner (src/radio/tuner.js): the band carries the pre-written shows (data-kind="offline"), You and You City, favourites,
# recents and a few internet stations; one Play key (.tuner-play) under the needle plays what is tuned; Stop (.radio-stop) shows while a
# show is on air (a pre-written show signs off at the first press, stops at the second); the session's own keys (Skip, Call in) sit in
# .set-keys; the show's card is mounted in .ai-panel. A station is tuned through the tuner itself here (the drag and the knob are the
# tour's business), by its key 'canned|<id>'.
def tune(page, key):
    return page.evaluate(f"(k) => {RADIO}.tuner.tuneTo(k, {{ animate: false }})", key)

def play_tuned(page):
    page.click('.tuner-play')
    page.wait_for_function('document.querySelector(".ai-now-title") && !/^(Tuning in…|Nothing to play yet)$/.test(document.querySelector(".ai-now-title").textContent)', timeout=20000)

def panel_hidden(page): return page.evaluate('document.querySelector(".ai-panel").classList.contains("hidden")')

def launch(p):
    kw = {'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}
    return p.chromium.launch(**kw, args=['--autoplay-policy=no-user-gesture-required', '--no-sandbox'])

def run():
    make_fixtures()
    out = {}
    pack_names = {}
    idx = json.load(open(os.path.join(ROOT, 'content/stations/index.json')))
    for s in idx['stations']: pack_names[s['id']] = (s['name'], s['dial'])
    with sync_playwright() as p:
        b = launch(p)
        ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 860}, device_scale_factor=2)
        ctx.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch(e) {}')
        ctx.add_init_script(BUS_HOOK); ctx.add_init_script(FAKE_SPEECH)
        page = ctx.new_page()
        reqs = []; errs = []; bad = []
        page.on('request', lambda r: reqs.append(r.url))
        page.on('response', lambda r: bad.append((r.status, r.url)) if r.status >= 400 else None)
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' else None)

        # ---- A: the band: six pre-written shows (names from the pack JSON); You and You City are always on it too
        open_radio(page)
        band = page.evaluate(f'{RADIO}.tuner.stations.map(s => ({{ key: s.key, kind: s.kind, name: s.name, short: s.short }}))')
        offline = [x for x in band if x['kind'] == 'offline']
        out['A_offline_marks'] = len(offline)
        out['A_offline_names'] = [x['name'] for x in offline]
        out['A_names_match_pack_json'] = sorted(out['A_offline_names']) == sorted(v[0] for v in pack_names.values())
        out['A_kinds_on_band'] = sorted({x['kind'] for x in band})
        out['A_you_on_band'] = any(x['kind'] == 'you' for x in band)
        out['A_you_city_on_band'] = any(x['kind'] == 'you-city' for x in band)
        out['A_tuned_valuetext'] = page.get_attribute('.tuner-glass', 'aria-valuetext')
        out['A_hour'] = page.evaluate('new Date().getHours()')
        out['A_order'] = [x['key'] for x in offline]
        page.screenshot(path=SHOTS + '/01-tuner.png')
        scan(page)

        # ---- B: start a canned station
        reqs_before = len(reqs)
        out['B_tuned'] = tune(page, 'canned|meridian-91-5')
        time.sleep(0.3)
        page.click('.tuner-play')
        page.wait_for_selector('.pw-label', state='visible', timeout=10000)
        out['B_label'] = page.inner_text('.pw-label')
        page.wait_for_function('document.querySelector(".ai-now-title") && document.querySelector(".ai-now-title").textContent !== "Tuning in…"', timeout=20000)
        out['B_now_title'] = page.inner_text('.ai-now-title')
        out['B_tuner_read'] = page.inner_text('.tuner-read')
        out['B_on_air_lamp'] = page.inner_text('.tuner [data-part="on-air"]')
        out['B_requests_for_start'] = [u.replace(ORIGIN, '') for u in reqs[reqs_before:] if not u.startswith('data:') and not u.startswith('blob:')]
        samples = []; caps_seen = []; shot = False; t1 = time.time()
        page.evaluate('''() => { window.__fast = []; const ctx = window.__bus.context; setInterval(() => window.__fast.push([ctx.currentTime, window.__bus.gain.value]), 5); }''')
        while time.time() - t1 < 40:
            s = page.evaluate('({g: window.__bus ? window.__bus.gain.value : null, sp: !!window.speechSynthesis.speaking})')
            caps = page.locator('.ai-cap').all_inner_texts()
            if caps and caps[-1] not in caps_seen: caps_seen.append(caps[-1])
            samples.append((round(time.time() - t1, 2), s['g'], s['sp']))
            if s['sp'] and not shot and s['g'] is not None and s['g'] < 0.4:
                page.screenshot(path=SHOTS + '/03-canned-on-air-ducked.png'); shot = True
            time.sleep(0.1)
        out['B_captions_seen'] = caps_seen
        sp = [x for x in samples if x[2]]; idle = [x for x in samples if not x[2] and x[0] > 2]
        out['B_gain_while_speaking_min'] = min([x[1] for x in sp]) if sp else None
        out['B_gain_idle_median'] = sorted([x[1] for x in idle])[len(idle)//2] if idle else None
        out['B_duck_down_and_back'] = bool(sp) and min(x[1] for x in sp) < 0.3 and bool(idle) and sorted([x[1] for x in idle])[len(idle)//2] > 0.95
        fast = page.evaluate('window.__fast')
        slopes = []; j = 0
        for i in range(len(fast)):
            while j < len(fast) and fast[j][0] - fast[i][0] < 0.02: j += 1
            if j < len(fast): slopes.append(abs(fast[j][1] - fast[i][1]) / (fast[j][0] - fast[i][0]))
        out['B_max_gain_slope_per_s'] = round(max(slopes), 2) if slopes else None
        out['B_expected_slope_per_s'] = round((1 - 0.1995) / 0.22, 2)
        spoken = page.evaluate('window.__speech.spoken.map(s => ({voice: s.voice, rate: +s.rate.toFixed(2), pitch: +s.pitch.toFixed(2), text: s.text.slice(0, 50)}))')
        out['B_distinct_voice_rate_pitch'] = len({(s['voice'], s['rate'], s['pitch']) for s in spoken})
        out['B_voices_used'] = sorted({s['voice'] for s in spoken if s['voice']})
        out['B_spoken_sample'] = spoken[:8]
        out['B_speaker_names_in_captions'] = [c.split(':')[0] for c in caps_seen]
        page.screenshot(path=SHOTS + '/04-canned-playing.png')
        # the cast and voices: in the set's foot (or the card)
        page.click('.ai-voices summary'); time.sleep(0.3)
        out['B_voice_rows'] = page.locator('.pw-voice-row').count()
        page.screenshot(path=SHOTS + '/05-canned-cast-and-voices.png')
        page.click('.ai-voices summary')
        # skip: the session's key in the set
        t_before = page.inner_text('.ai-now-title')
        page.click('.set-keys [data-act="skip"]')
        page.wait_for_function('(t) => document.querySelector(".ai-now-title").textContent !== t', arg=t_before, timeout=10000)
        out['B_skip_title_before_after'] = [t_before, page.inner_text('.ai-now-title')]
        time.sleep(1.0)
        out['B_gain_after_skip'] = page.evaluate('window.__bus.gain.value')
        # favourite: the star beside the frequency, for the tuned station
        page.click('.tuner-read .set-star')
        time.sleep(0.2)
        out['B_fav_pressed'] = page.get_attribute('.tuner-read .set-star', 'aria-pressed')
        store = json.loads(page.evaluate('localStorage.getItem("runout.radio.v1")'))
        out['B_store_keys'] = {'favs': [e['k'] for e in store['favs']], 'recents': [e['k'] for e in store['recents']], 'last': (store.get('last') or {}).get('k')}
        out['B_kind_after_fav'] = page.evaluate(f"{RADIO}.tuner.stations.filter(s => s.key === 'canned|meridian-91-5').map(s => s.kind)")

        # ---- C: offline mid-show, then restart while offline
        ctx.set_offline(True)
        out['C_navigator_online'] = page.evaluate('navigator.onLine')
        n = len(reqs); title_c = page.inner_text('.ai-now-title')
        try:
            page.wait_for_function('(t) => document.querySelector(".ai-now-title").textContent !== t', arg=title_c, timeout=100000)
            out['C_joined_next_song_offline'] = True
        except Exception:
            out['C_joined_next_song_offline'] = 'TIMEOUT'
        caps_before = len(page.evaluate('window.__speech.spoken'))
        time.sleep(30)
        out['C_spoke_more_while_offline'] = len(page.evaluate('window.__speech.spoken')) > caps_before
        out['C_new_requests_mid_show'] = [u for u in reqs[n:] if not u.startswith('data:') and not u.startswith('blob:')]
        page.screenshot(path=SHOTS + '/06-offline-still-playing.png')
        # Stop twice (the first press signs off and reads "Stop now", the second ends it at once), then Play the same station, still offline
        page.click('.radio-stop'); time.sleep(0.4)
        out['C_stop_label_during_signoff'] = page.inner_text('.radio-stop')
        page.click('.radio-stop'); time.sleep(0.8)
        out['C_stopped_phase_hidden'] = panel_hidden(page)
        n2 = len(reqs)
        play_tuned(page)
        time.sleep(3)
        out['C_restart_offline_title'] = page.inner_text('.ai-now-title')
        out['C_restart_offline_new_requests'] = [u for u in reqs[n2:] if not u.startswith('data:') and not u.startswith('blob:')]
        ctx.set_offline(False)

        # ---- D: Stop signs off then stops
        page.click('.radio-stop')
        time.sleep(0.6)
        out['D_stop_label_while_signing_off'] = page.inner_text('.radio-stop')
        out['D_note'] = page.inner_text('.ai-card .ai-note')
        try:
            page.wait_for_function('document.querySelector(".ai-panel").classList.contains("hidden")', timeout=60000)
            out['D_stopped_after_sign_off'] = True
        except Exception:
            out['D_stopped_after_sign_off'] = 'TIMEOUT'
        out['D_gain_after'] = page.evaluate('window.__bus.gain.value')

        # ---- E: persistence across a reload (the band comes back on the last station, the star still on), Play with no re-scan, then re-scan
        page.reload()
        page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent)')
        time.sleep(0.4); to_section(page, 'radio'); page.wait_for_function(OFFLINE_READY, timeout=10000); time.sleep(0.4)
        out['E0_tuned_after_reload'] = page.get_attribute('.tuner-glass', 'aria-valuetext')
        out['E0_fav_after_reload'] = page.get_attribute('.tuner-read .set-star', 'aria-pressed')
        out['E0_play_label'] = page.inner_text('.tuner-play')
        page.click('.tuner-play')  # library not re-scanned yet: friendly empty message
        page.wait_for_function('document.querySelector(".ai-note") && document.querySelector(".ai-note").textContent.length > 0', timeout=10000)
        out['E0_empty_library_note'] = page.inner_text('.ai-card .ai-note')
        page.screenshot(path=SHOTS + '/07-empty-library.png')
        for _ in range(2):
            if page.locator('.radio-stop:visible').count(): page.click('.radio-stop'); time.sleep(0.5)
        scan(page)
        play_tuned(page)
        out['E0_play_after_rescan'] = page.inner_text('.ai-now-title')
        for _ in range(2):
            if page.locator('.radio-stop:visible').count(): page.click('.radio-stop'); time.sleep(0.5)

        ext = [u for u in reqs if not local(u)]
        out['external_requests'] = ext
        out['http_errors_main'] = [x for x in bad if '/audio/' not in x[1]]
        out['page_errors'] = errs[:10]
        ctx.close()

        # ---- F: audio pack (stub manifest + generated Opus through request interception)
        opus_path = os.path.join(SP, 'seg.opus'); make_opus(opus_path, 2)
        opus = open(opus_path, 'rb').read()
        pack = json.load(open(os.path.join(ROOT, 'content/stations/tape-hiss-fm.json')))
        plain = [s for s in pack['segments'] if not s['usesSlots']]
        bad_ids = {s['id'] for s in plain if s['kind'] in ('banter', 'callin')}          # served as garbage: decode error -> TTS
        segs = [{'id': s['id'], 'kind': s['kind'], 'file': s['id'] + '.opus', 'durationSec': 2.0 if s['id'] not in bad_ids else 4.0, 'sha256': 'x', 'bytes': len(opus), 'lufs': -19,
                 'alt': [{'file': s['id'] + '.m4a'}]} for s in plain]
        manifest = {'v': 1, 'station': 'tape-hiss-fm', 'codec': 'opus', 'bitrateKbps': 24, 'targetLufs': -19, 'segments': segs}
        idx2 = json.loads(json.dumps(idx))
        for s in idx2['stations']:
            if s['id'] == 'tape-hiss-fm': s['audio'] = True
        ctx2 = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 860}, device_scale_factor=2)
        ctx2.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch(e) {}')
        ctx2.add_init_script(BUS_HOOK); ctx2.add_init_script(FAKE_SPEECH)
        audio_reqs = []
        def route(r):
            u = r.request.url
            if u.endswith('/content/stations/index.json'): return r.fulfill(status=200, content_type='application/json', body=json.dumps(idx2))
            if u.endswith('/content/audio/tape-hiss-fm/manifest.json'): return r.fulfill(status=200, content_type='application/json', body=json.dumps(manifest))
            if '/content/audio/tape-hiss-fm/' in u:
                f = u.rsplit('/', 1)[1]; audio_reqs.append(f)
                sid = f.rsplit('.', 1)[0]
                if f.endswith('.m4a'): return r.fulfill(status=200, content_type='audio/mp4', body=b'not really an m4a')
                if sid in bad_ids: return r.fulfill(status=200, content_type='audio/ogg', body=b'garbage that is not ogg opus at all' * 40)
                return r.fulfill(status=200, content_type='audio/ogg', body=opus)
            if '/audio/tape-hiss-fm/' in u or u.endswith('/stations/index.json') and '/content/' not in u: return r.fulfill(status=404, body='')
            r.continue_()
        ctx2.route('**/*', route)
        pg = ctx2.new_page()
        e2 = []
        pg.on('pageerror', lambda e: e2.append(str(e)))
        pg.on('console', lambda m: e2.append('console:' + m.text) if m.type == 'error' else None)
        open_radio(pg); scan(pg)
        pg.evaluate('''() => { window.__can = {}; const a = document.createElement('audio'); window.__can.opus = a.canPlayType('audio/ogg; codecs="opus"'); window.__can.m4a = a.canPlayType('audio/mp4; codecs="mp4a.40.2"'); }''')
        out['G_canPlayType'] = pg.evaluate('window.__can')
        tune(pg, 'canned|tape-hiss-fm'); time.sleep(0.3); play_tuned(pg)
        t0 = time.time(); caps2 = []
        while time.time() - t0 < 150:
            caps = pg.locator('.ai-cap').all_inner_texts()
            if caps and caps[-1] not in caps2: caps2.append(caps[-1])
            time.sleep(0.15)
        out['G_audio_files_requested'] = sorted(set(audio_reqs))[:12]
        out['G_opus_requests'] = len([f for f in audio_reqs if f.endswith('.opus')])
        out['G_m4a_requests'] = len([f for f in audio_reqs if f.endswith('.m4a')])
        out['G_tts_lines_spoken'] = pg.evaluate('window.__speech.spoken.length')
        out['G_tts_sample'] = pg.evaluate('window.__speech.spoken.slice(0, 4).map(s => s.text.slice(0, 50))')
        out['G_captions'] = caps2[:10]
        out['G_recordings_note'] = pg.evaluate('document.querySelector(".ai-card .ai-note").textContent')
        pg.click('.ai-voices summary'); time.sleep(0.2)
        out['G_voices_text'] = pg.inner_text('[data-voices] .ai-note')[:200]
        pg.screenshot(path=SHOTS + '/09-audio-pack-mode.png')
        out['G_page_errors'] = e2[:10]
        ctx2.close(); b.close()
    print(json.dumps(out, indent=1, default=str))

run()
