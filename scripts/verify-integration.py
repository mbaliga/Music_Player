#!/usr/bin/env python3
"""Cross-seam integration of the three late features (phone-library scan + All Songs + one-tap tapes; owner decisions; windowed long tracks) in the real app
(Chromium, MOCKED native backend, real ffmpeg tones). Every audio claim is the dominant frequency of the engine's output (the TAP), never app state.

Scenarios (each prints ok/FAIL lines; screenshots go to <outdir>/shots at 360x780, 412x915, 915x412):
  A  queue seams: All Songs tap-to-play, Next/Prev into and out of a 40-minute windowed track inside an album queue, end-of-track hand-over,
     shuffle and repeat, gapless join between short tracks, resume after a reload, the cover-tap setting after Resume
  B  one-tap "Make a tape" from an album containing a >30 min song under Long play (nothing refused) and from the All Songs select mode; then PLAY the tape
  C  scan defaults: short clips, IS_MUSIC=0 audio, SD card, no tags, voice memo listed; ringtone / alarm / notification not; counts agree
     (toast, footer, Settings > Library, All Songs header) and every listed row plays its own tone
  D  haptics (wired, light, silent under reduced motion), device-mode lock / AOD gating of All Songs, select mode and the tape snackbar, Back stack
  E  screenshots of the screens the owner will look at, with a text-size / target-size audit

Usage: python3 scripts/verify-integration.py [outdir] [scenario letters]      CHROME=/path/to/chrome   (needs ffmpeg + numpy)
"""
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import verify_common as vc   # shared selectors (scan key, view switch)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from basics_common import ROOT, CH, TAP, serve, Checker, READY, settle_dom, near, SONGS_LIST_INIT, SONGS_LIST_GO
from playwright.sync_api import sync_playwright
import importlib.util
spec = importlib.util.spec_from_file_location('mk', os.path.join(ROOT, 'scripts/make-long-fixtures.py')); mk = importlib.util.module_from_spec(spec); spec.loader.exec_module(mk)

args = [a for a in sys.argv[1:] if '/' in a]
OUT = args[0] if args else '/tmp/verify-integration'
ONLY = ''.join(a for a in sys.argv[1:] if '/' not in a).upper()
SHOTS = os.path.join(OUT, 'shots'); os.makedirs(SHOTS, exist_ok=True)
check = Checker()
FIX = mk.main(os.environ.get('RT_LONG_DIR', '/tmp/rt-long'))
SEG = mk.SEG
LONG = 'long40v.mp3'; LONG_SEC = 2414
LONG_BYTES = os.path.getsize(os.path.join(FIX, LONG))
fake_src = open(os.path.join(ROOT, 'test/support/fake-device-native.mjs')).read().replace('export function', 'function')

# A row spec: dict(title, artist, album, track, freq | file, secs, over={MediaStore column overrides})
def lib_script(specs):
    return fake_src + r"""
;(() => {
  const SPECS = %s, LONGFILE = %s;
  const rows = [], bytes = {};
  for (const s of SPECS) {
    const r = makeRow(rows.length, Object.assign({ artist: s.artist, album: s.album, title: s.title, track: s.track || (rows.length + 1), genre: 'Rock', durationMs: (s.secs || 12) * 1000,
      relativePath: 'Music/' + (s.artist || 'x') + '/' + (s.album || 'x') + '/', name: s.name || (s.title || 'x') + (s.file ? '.mp3' : '.wav'), mime: s.file ? 'audio/mpeg' : 'audio/wav' }, s.over || {}));
    if (s.file) { r.size = s.fsize || LONGFILE; r.__file = s.file; }
    else { bytes[r.id] = makeWav(s.secs || 12, s.freq); r.size = bytes[r.id].length; }
    r.__freq = s.freq || 0; rows.push(r);
  }
  const fake = createFakeNative({ rows, bytesFor: (r) => bytes[r.id] || new Uint8Array(0), permission: 'granted' });
  const orig = fake.read;
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  fake.read = async (a) => {
    const row = rows.find((r) => r.id === a.id);
    if (!row || !row.__file) return orig(a);
    const len = Math.min(a.length, 4 * 1024 * 1024);
    const r = await fetch('/__fx/' + row.__file, { headers: { 'x-range': a.offset + '-' + (a.offset + len - 1) } });
    const u = new Uint8Array(await r.arrayBuffer());
    return { data: b64(u), bytes: u.length, size: row.size, eof: a.offset + u.length >= row.size };
  };
  window.__fake = fake;
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
""" % (json.dumps(specs), LONG_BYTES)

def boot(b, URL, specs, vp=(412, 860), settings=None, init=None, scan=True, touch=False, bypass=True, extra_ctx=None):
    kw = dict(viewport={'width': vp[0], 'height': vp[1]}, device_scale_factor=2 if touch else 1)
    if touch: kw.update(has_touch=True, is_mobile=True)
    ctx = b.new_context(bypass_csp=bypass, **kw, **(extra_ctx or {}))
    ctx.add_init_script(TAP)
    ctx.add_init_script("try { localStorage.getItem('runout.wtDone') || localStorage.setItem('runout.wtDone', '1'); } catch (e) {}")
    ctx.add_init_script(SONGS_LIST_INIT)
    if settings: ctx.add_init_script("try { if (!localStorage.getItem('runout.settings.v1')) localStorage.setItem('runout.settings.v1', %s); } catch (e) {}" % json.dumps(json.dumps(settings)))
    ctx.add_init_script(lib_script(specs))
    for s in (init or []): ctx.add_init_script(s)
    def fx(route):
        name = route.request.url.split('/__fx/')[1]
        a, e = [int(x) for x in route.request.headers['x-range'].split('-')]
        with open(os.path.join(FIX, name), 'rb') as f: f.seek(a); body = f.read(e - a + 1)
        route.fulfill(body=body, content_type='application/octet-stream')
    ctx.route('**/__fx/*', fx)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' and not vc.off_origin_load_failure(m) and 'stations/' not in m.text and '404' not in m.text else None)
    pg.goto(URL)
    if bypass: pg.wait_for_function(READY, timeout=30000)
    else:       # without bypass_csp wait_for_function (a string eval) is blocked by the policy: poll with evaluate instead
        for _ in range(120):
            try:
                if pg.evaluate('!!(' + READY + ')'): break
            except Exception: pass
            time.sleep(0.25)
    pg.wait_for_timeout(900)
    if scan:
        pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }")
        pg.wait_for_function('window.__rt.app().library && window.__rt.app().library.tracks.length >= 1', timeout=60000); pg.wait_for_timeout(1500)
        # a first scan with nothing playing lands on the Library stacks (main.js announceLibrary, R1-08); these scenarios start on Albums
        pg.evaluate("(() => { const s = window.__rt.app().shell(); if (s.current === 'library') s.go('albums'); })()"); pg.wait_for_timeout(500)
    return ctx, pg, errs

def go(pg, section):
    # Songs opens on the arc; these checks are about the flat list, its LIST rung (SONGS_LIST_GO zooms out to it)
    if section == 'songs': pg.evaluate(SONGS_LIST_GO)
    else: pg.evaluate("s => window.__rt.app().shell().go(s)", section)
    pg.wait_for_timeout(500)
def dom(pg): return pg.evaluate('window.__dom()')
def eng(pg, js): return pg.evaluate("() => { const e = window.__rt.app().state.engine; return (" + js + "); }")
def pos_s(pg): return eng(pg, 'e.position / e.sampleRate')
def titles(pg): return pg.evaluate("[...document.querySelectorAll('.sg-item .sg-title')].map(e => e.textContent)")
def tap_song(pg, title):
    go(pg, 'songs'); pg.wait_for_selector('.sg-item', timeout=10000)
    vc.songs_filter(pg, ''); pg.wait_for_timeout(250)    # the filter lives in the Sort and filter panel (R2-09)
    i = titles(pg).index(title); pg.locator('.sg-item .sg-main').nth(i).click()
def tone(pg, want, timeout=9000, tol=0.03):
    d = settle_dom(pg, want, timeout); return d, bool(d) and abs(d - want) <= want * tol
def next_(pg): pg.evaluate("document.getElementById('tt-next').dispatchEvent(new MouseEvent('click', { bubbles: true }))")
def prev_(pg): pg.evaluate("document.getElementById('tt-prev').dispatchEvent(new MouseEvent('click', { bubbles: true }))")
def cur_title(pg): return pg.evaluate("(() => { const q = window.__rt.app().state.queue; return q ? q.items[q.index].title : null; })()")
def long_tone(t): return 300 + 8 * int(t // SEG)

# ═══ A: queue seams ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
MIX = [dict(title='A1 Short', artist='Mix Band', album='Mix Album', track=1, freq=700, secs=14),
       dict(title='A2 Long Song', artist='Mix Band', album='Mix Album', track=2, file=LONG, secs=LONG_SEC),
       dict(title='A3 Short', artist='Mix Band', album='Mix Album', track=3, freq=900, secs=14),
       dict(title='B1 Gap', artist='Gap Band', album='Gap Album', track=1, freq=1100, secs=8), dict(title='B2 Gap', artist='Gap Band', album='Gap Album', track=2, freq=1300, secs=8),
       dict(title='B3 Gap', artist='Gap Band', album='Gap Album', track=3, freq=1500, secs=8)]

def scenario_A(b, URL):
    print('--- A: queue seams', flush=True)
    ctx, pg, errs = boot(b, URL, MIX)
    n = pg.evaluate('window.__rt.app().library.tracks.length')
    check(n == 6, f'A: all six songs scanned ({n})')
    # All Songs tap-to-play: list order is A1, A2 (long), A3, B1..B3
    tap_song(pg, 'A1 Short'); d, ok = tone(pg, 700); check(ok, f'A: tap A1 in All Songs plays 700 Hz ({d:.0f})')
    next_(pg); d, ok = tone(pg, 300, 15000); check(ok, f'A: Next from a short song into the 40-minute windowed track plays its first tone 300 Hz ({d:.0f})')
    check(pg.evaluate('!!window.__rt.app().state.engine.windowStats'), 'A: the long track is played windowed (engine.windowStats present)')
    t0 = time.time()      # a VBR MP3 without a Xing header starts with an ESTIMATED length that the background frame scan corrects: wait for it (see verify-long-tracks.py)
    while abs(eng(pg, 'e.frames / e.sampleRate') - LONG_SEC) >= 8 and time.time() - t0 < 12: pg.wait_for_timeout(250)
    check(abs(eng(pg, 'e.frames / e.sampleRate') - LONG_SEC) < 8, f'A: its length is {eng(pg, "e.frames / e.sampleRate"):.0f} s (file is ~{LONG_SEC} s)')
    next_(pg); d, ok = tone(pg, 900, 12000); check(ok, f'A: Next out of the long track goes to A3 at 900 Hz ({d:.0f})')
    check(not pg.evaluate('!!window.__rt.app().state.engine.windowStats'), 'A: the windowed source is released after leaving the long track')
    prev_(pg); d, ok = tone(pg, 300, 15000)
    if not ok:    # a Previous within the first seconds of a track goes to the previous track; some builds restart the current one first
        prev_(pg); d, ok = tone(pg, 300, 15000)
    check(ok, f'A: Previous back into the long track plays 300 Hz ({d:.0f})')
    # seek deep into the long track; the tone of the target second plays, then the END hands over to A3
    tgt = LONG_SEC - 40; tgt = tgt - (tgt % SEG) + SEG / 2
    eng(pg, f'e.seek(Math.round({tgt} * e.sampleRate))')
    d, ok = tone(pg, long_tone(tgt), 12000, 0.025); check(ok, f'A: seek to {tgt:.0f} s plays {long_tone(tgt)} Hz ({d:.0f})')
    eng(pg, f'e.seek(Math.round(({LONG_SEC} - 5) * e.sampleRate))')
    d, ok = tone(pg, 900, 30000); check(ok, f'A: the end of the long track hands over to A3 (900 Hz) in list order ({d:.0f})')
    # tap the long song directly in All Songs while A3 plays, then tap A3 again (back out)
    tap_song(pg, 'A2 Long Song'); d, ok = tone(pg, 300, 15000); check(ok, f'A: tapping the long song in All Songs plays it from 0:00 ({d:.0f} Hz)')
    tap_song(pg, 'A3 Short'); d, ok = tone(pg, 900, 12000); check(ok, f'A: tapping a short song while the long one plays switches at once ({d:.0f} Hz)')
    # the same long track inside the ALBUM queue (Albums view tap)
    pg.evaluate("async () => { const a = window.__rt.app(); const t = a.library.tracks.find(x => x.title === 'A1 Short'); await a.actions().playTrack(t.id); }")
    d, ok = tone(pg, 700); check(ok, f'A: album route plays A1 ({d:.0f} Hz)')
    next_(pg); d, ok = tone(pg, 300, 15000); check(ok, f'A: album queue Next into the long track ({d:.0f} Hz)')
    next_(pg); d, ok = tone(pg, 900, 12000); check(ok, f'A: album queue Next out of the long track ({d:.0f} Hz)')
    # repeat ALL: from the last (A3 is last of the album) Next wraps to A1
    st = pg.evaluate("window.__rt.app().settingsStore")  # exists
    pg.evaluate("window.__rt.app().settingsStore.set('playback.repeat', 'all')"); pg.wait_for_timeout(200)
    next_(pg); d, ok = tone(pg, 700, 12000); check(ok, f'A: repeat All: Next after the last song wraps to the first ({d:.0f} Hz)')
    pg.evaluate("window.__rt.app().settingsStore.set('playback.repeat', 'one')"); pg.wait_for_timeout(200)
    check(near(settle_dom(pg, 700, 3000), 700), 'A: repeat One keeps the same song')
    pg.evaluate("window.__rt.app().settingsStore.set('playback.repeat', 'off')")
    # shuffle: play from All Songs with shuffle on: every Next lands on a real tone of the library; the long track is reachable; no errors
    tap_song(pg, 'B3 Gap'); tone(pg, 1500)      # a different song first: tapping the song that is already playing only toggles pause
    pg.evaluate("window.__rt.app().settingsStore.set('playback.shuffle', true)"); pg.wait_for_timeout(200)
    tap_song(pg, 'A1 Short'); d, ok = tone(pg, 700); check(ok, f'A: shuffle on, tapped song still plays first ({d:.0f} Hz)')
    seen = []
    valid = {700: 'A1', 900: 'A3', 1100: 'B1', 1300: 'B2', 1500: 'B3'}
    for i in range(5):
        next_(pg); pg.wait_for_timeout(1500)
        t = cur_title(pg); seen.append(t)
        if t == 'A2 Long Song': d, ok = tone(pg, 300, 15000)
        else:
            f = {'A1 Short': 700, 'A3 Short': 900, 'B1 Gap': 1100, 'B2 Gap': 1300, 'B3 Gap': 1500}[t]; d, ok = tone(pg, f, 12000)
        check(ok, f'A: shuffle step {i + 1}: "{t}" sounds its own tone ({d:.0f} Hz)')
    check(len(set(seen)) == len(seen), f'A: shuffle visits each song once before repeating ({seen}; order {pg.evaluate("window.__rt.app().state.queue.order")})')
    pg.evaluate("window.__rt.app().settingsStore.set('playback.shuffle', false)")
    check([e for e in errs if 'TooLong' not in e] == [], f'A: no page errors ({errs[:3]})')
    ctx.close()

    # gapless join between short tracks + resume + cover-tap after Resume
    ctx, pg, errs = boot(b, URL, MIX)
    pg.evaluate("async () => { const a = window.__rt.app(); const t = a.library.tracks.find(x => x.title === 'B1 Gap'); await a.actions().playTrack(t.id); }")
    d, ok = tone(pg, 1100); check(ok, f'A: Gap album first song ({d:.0f} Hz)')
    pg.wait_for_timeout(6200)
    got = []
    t0 = time.time()
    while time.time() - t0 < 6 and len(got) < 1:
        d = dom(pg)
        if near(d, 1300): got.append(d)
        pg.wait_for_timeout(100)
    check(bool(got), 'A: the 8 s song ends and the next one (1300 Hz) follows by itself (join)')
    # resume: pause mid-song 1300, reload, the Resume chip restores the record paused at its position
    pg.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))"); pg.wait_for_timeout(1500)
    p_before = pos_s(pg); cur = cur_title(pg); pg.wait_for_timeout(2500)   # let the saver flush
    pg.reload(); pg.wait_for_function(READY, timeout=30000); pg.wait_for_timeout(1500)
    pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }"); pg.wait_for_timeout(3500)
    chip = pg.evaluate("(() => { const c = document.getElementById('resumeChip'); return !!c && !c.hidden && getComputedStyle(c).display !== 'none'; })()")
    check(chip, 'A: after a reload the Resume chip is shown')
    check(cur_title(pg) == cur, f'A: the restored record is the same song ("{cur_title(pg)}" vs "{cur}")')
    p_after = pos_s(pg); check(abs(p_after - p_before) < 3, f'A: restored near its position ({p_after:.1f} s vs {p_before:.1f} s)')
    pg.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))")
    d, ok = tone(pg, 1300, 9000); check(ok, f'A: Play after Resume sounds the saved song ({d:.0f} Hz)')
    # next after resume follows the album order (1500 Hz), proving the queue came back too
    next_(pg); d, ok = tone(pg, 1500, 9000); check(ok, f'A: Next after Resume follows the queue ({d:.0f} Hz)')
    # cover tap after Resume: default "Play" on the SAME album resumes it (does not restart); on ANOTHER album starts it
    pg.evaluate("window.__rt.setZ(1)"); pg.wait_for_timeout(900)
    pg.evaluate("() => { const a = window.__rt.app(); a.tlib.focus(a.albums.findIndex(x => x.title === 'Mix Album'), { animate: false }); }"); pg.wait_for_timeout(1200)
    pg.evaluate("document.querySelector('.tl-playalb').click()")
    d, ok = tone(pg, 700, 12000); check(ok, f'A: cover tap (Play) on another album after Resume starts it at track 1 ({d:.0f} Hz)')
    check([e for e in errs if 'TooLong' not in e] == [], f'A: no page errors (2) ({errs[:3]})')
    ctx.close()

    # an All Songs session has no album record: it is not resumable, and the app must neither crash nor resume the wrong audio after a reload
    ctx, pg, errs = boot(b, URL, MIX)
    tap_song(pg, 'B1 Gap'); d, ok = tone(pg, 1100); check(ok, f'A: (All Songs session) plays ({d:.0f} Hz)')
    pg.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))"); pg.wait_for_timeout(2800)
    rec = pg.evaluate("localStorage.getItem('runout.resume.v1')")
    pg.reload(); pg.wait_for_function(READY, timeout=30000); pg.wait_for_timeout(1500)
    pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }"); pg.wait_for_timeout(3000)
    rms = pg.evaluate('window.__rms()')
    check(rms < 0.01 and not errs, f'A: after reloading an All Songs session nothing plays by itself and nothing throws (rms {rms:.4f}, errors {errs[:2]}, record {str(rec)[:60]}; known limit: All Songs sessions are not resumable)')
    ctx.close()

    # cover-tap "Open" mode after a Resume: opening only, silent
    ctx, pg, errs = boot(b, URL, MIX, settings={'v': 1, 'playback': {'coverTap': 'open'}})
    tap_song(pg, 'B2 Gap'); d, ok = tone(pg, 1300); check(ok, f'A: (Open mode) All Songs tap still plays ({d:.0f} Hz)')
    pg.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))"); pg.wait_for_timeout(2800)
    pg.reload(); pg.wait_for_function(READY, timeout=30000); pg.wait_for_timeout(1500)
    pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }"); pg.wait_for_timeout(3500)
    pg.evaluate("window.__rt.setZ(1)"); pg.wait_for_timeout(900)
    pg.evaluate("() => { const a = window.__rt.app(); a.tlib.focus(a.albums.findIndex(x => x.title === 'Mix Album'), { animate: false }); }"); pg.wait_for_timeout(1200)
    pg.evaluate("document.querySelector('.tl-playalb').click()"); pg.wait_for_timeout(3000)
    check(pg.evaluate('window.__rms()') < 0.002, 'A: cover tap in Open mode after Resume only opens the album: silent')
    check(pg.evaluate("window.__rt.app().state.albumMeta && window.__rt.app().state.albumMeta.title") == 'Mix Album', 'A: Open mode puts the tapped album on the platter')
    ctx.close()

# ═══ B: one-tap tapes ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
FLAC = 'long90.flac'
EPIC = [dict(title='E1 Intro', artist='Epic Band', album='Epic', track=1, freq=1700, secs=14),
        dict(title='E2 Ninety Minutes', artist='Epic Band', album='Epic', track=2, file=FLAC, secs=5406, fsize=os.path.getsize(os.path.join(FIX, FLAC)), over=dict(name='epic.flac', mime='audio/flac'))]

def close_player(pg):
    if pg.locator('.tp-back').count() and pg.locator('.tp-back').first.is_visible(): pg.click('.tp-back'); pg.wait_for_timeout(700)     # a tape player that is still up

def focus_album(pg, title):
    close_player(pg)
    go(pg, 'albums'); pg.wait_for_timeout(400)
    pg.evaluate('window.__rt.setZ(1)'); pg.wait_for_timeout(900)
    pg.evaluate("t => { const a = window.__rt.app(); a.tlib.focus(a.albums.findIndex(x => x.title === t), { animate: false }); }", title); pg.wait_for_timeout(1100)
def snack(pg, timeout=8000):
    pg.wait_for_selector('.rt-snack', timeout=timeout); return pg.evaluate("document.querySelector('.rt-snack .rt-snack-msg') ? document.querySelector('.rt-snack .rt-snack-msg').textContent : document.querySelector('.rt-snack').textContent")
def snack_btn(pg, label): pg.evaluate("l => [...document.querySelectorAll('.rt-snack button')].find(b => b.textContent === l).click()", label)
def tapes(pg): return pg.evaluate("JSON.parse(localStorage.getItem('runout.mixtapes') || '{\"mixtapes\":[]}').mixtapes.map(m => ({ name: m.name, tape: m.tape && m.tape.length, A: m.sides.A.map(r => r.title), B: m.sides.B.map(r => r.title) }))")
def wait_tone_seq(pg, want, timeout=30000):
    t0 = time.time()
    while (time.time() - t0) * 1000 < timeout:
        d = dom(pg)
        if d and abs(d - want) <= want * 0.03: return d
        pg.wait_for_timeout(120)
    return 0

def scenario_B(b, URL):
    print('--- B: one-tap tapes', flush=True)
    ctx, pg, errs = boot(b, URL, MIX + EPIC)
    # 1. an album that holds a 40-minute song: one tap, nothing refused
    focus_album(pg, 'Mix Album'); pg.click('.tl-maketape'); msg = snack(pg)
    t = tapes(pg)
    check(msg.startswith('Tape made') and len(t) == 1, f'B: one tap on the album makes a tape ("{msg}")')
    allsongs = sorted(t[0]['A'] + t[0]['B']) if t else []
    check(bool(t) and t[0]['tape'] == 'LP', f'B: a one-tap tape is Long play by default ({t[0]["tape"] if t else None})')
    check(allsongs == ['A1 Short', 'A2 Long Song', 'A3 Short'] and 'left off' not in msg and 'did not fit' not in msg, f'B: the 40-minute song is on the tape, nothing refused ({t})')
    snack_btn(pg, 'Play')
    d = wait_tone_seq(pg, 700, 15000); check(bool(d), f'B: PLAY the tape: the first song sounds at 700 Hz ({d:.0f})')
    d = wait_tone_seq(pg, 299, 40000); check(bool(d), f'B: the tape runs on into the 40-minute song: 300 Hz ({d:.0f})')
    pg.wait_for_timeout(19000); d = dom(pg); check(abs(d - 307) < 8 or abs(d - 315) < 8, f'B: ... and keeps playing through it ({d:.0f} Hz at ~20 s in; segment 1 is 308 Hz)')
    check(not [e for e in errs if 'TooLong' not in e], f'B: no page errors ({errs[:2]})')
    # 2. a 90-minute FLAC (longer than any C-tape side): the tape is Long play, still nothing refused
    focus_album(pg, 'Epic'); pg.click('.tl-maketape'); pg.wait_for_timeout(600); msg = snack(pg)
    t = tapes(pg); e = [x for x in t if x['name'].startswith('Epic')]
    check(bool(e) and msg.startswith('Tape made') and e[0]['tape'] == 'LP' and sorted(e[0]['A'] + e[0]['B']) == ['E1 Intro', 'E2 Ninety Minutes'], f'B: a 90-minute song makes a Long play tape and is not refused ("{msg}", {e})')
    snack_btn(pg, 'Play')
    d = wait_tone_seq(pg, 1700, 20000); check(bool(d), f'B: PLAY the Long play tape: first song 1700 Hz ({d:.0f})')
    d = wait_tone_seq(pg, 299, 60000); check(bool(d), f'B: ... then the 90-minute FLAC from its first second: 300 Hz ({d:.0f})')
    ctx.close()

    # 3. the same from the All Songs select mode
    ctx, pg, errs = boot(b, URL, MIX + EPIC, vp=(412, 915))
    go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.click('.sg-selbtn'); pg.wait_for_timeout(300)
    for ttl in ['A1 Short', 'A2 Long Song', 'A3 Short']:
        pg.locator('.sg-item .sg-main').nth(titles(pg).index(ttl)).click(); pg.wait_for_timeout(150)
    txt = pg.evaluate("document.querySelector('.sg-act-main').textContent"); check('3 songs' in txt, f'B: select mode bar says "{txt}"')
    pg.click('.sg-act-main'); msg = snack(pg); t = tapes(pg)
    check(msg.startswith('Tape made') and len(t) == 1 and sorted(t[0]['A'] + t[0]['B']) == ['A1 Short', 'A2 Long Song', 'A3 Short'], f'B: select-mode tape holds all three, including the 40-minute song ("{msg}", {t})')
    check(pg.evaluate("document.querySelector('.sg-selbtn').getAttribute('aria-pressed')") == 'false', 'B: select mode is left after the tape is made')
    snack_btn(pg, 'Play'); d = wait_tone_seq(pg, 700, 15000); check(bool(d), f'B: PLAY the All Songs tape: 700 Hz ({d:.0f})')
    d = wait_tone_seq(pg, 299, 40000); check(bool(d), f'B: ... then the 40-minute song ({d:.0f} Hz)')
    # Undo removes a new tape again
    close_player(pg); go(pg, 'songs'); pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(0).click(); pg.click('.sg-act-main'); snack(pg); n0 = len(tapes(pg)); snack_btn(pg, 'Undo'); pg.wait_for_timeout(500)
    check(len(tapes(pg)) == n0 - 1, f'B: Undo takes the new tape away again ({n0} -> {len(tapes(pg))})')
    check(not [e for e in errs if 'TooLong' not in e], f'B: no page errors (select mode) ({errs[:2]})')
    ctx.close()

# ═══ C: scan defaults ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
EDGE_INIT = fake_src + r"""
;(() => {
  const E = edgeRows({ start: 0 }); const rows = E.rows; const bytes = {}; window.__freq = {};
  rows.forEach((r, i) => { const f = 400 + 30 * i; window.__freq[r.id] = f; if (r.expect !== 'skip') { bytes[r.id] = makeWav(2, f); r.size = bytes[r.id].length; } });
  window.__edge = rows.map((r) => ({ id: r.id, title: r.title, expect: r.expect || 'listed', name: r.name, volume: r.volume, isMusic: r.isMusic, dur: r.durationMs }));
  window.__expect = { listed: E.listed, system: E.system, skip: E.skip };
  const fake = createFakeNative({ rows, bytesFor: (r) => bytes[r.id] || new Uint8Array(0), permission: 'granted' });
  window.__fake = fake;
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
"""

def scenario_C(b, URL):
    print('--- C: scan defaults and counts', flush=True)
    ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 915})
    ctx.add_init_script(TAP); ctx.add_init_script("try { localStorage.setItem('runout.wtDone', '1'); } catch (e) {}"); ctx.add_init_script(SONGS_LIST_INIT); ctx.add_init_script(EDGE_INIT)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' and not vc.off_origin_load_failure(m) and 'stations/' not in m.text and '404' not in m.text else None)
    pg.goto(URL); pg.wait_for_function(READY, timeout=30000); pg.wait_for_timeout(1000)
    exp = pg.evaluate('window.__expect'); edge = pg.evaluate('window.__edge')
    # the user's own scan: the Scan chip on the records library (the start-up scan may have landed on the Library stacks: open Records first)
    vc.to_records(pg)
    pg.evaluate('window.__rt.setZ(1)'); pg.wait_for_timeout(900)
    vc.click_scan(pg); toast = ''
    t0 = time.time()
    while time.time() - t0 < 60:
        tx = pg.evaluate("(() => { const t = document.getElementById('rtToast'), m = t && !t.hidden && t.querySelector('.rt-toast-msg'); return m ? m.textContent : ''; })()")   # the app's one toast: its words in .rt-toast-msg while it shows
        if tx and 'song' in tx.lower(): toast = tx
        if pg.evaluate('window.__rt.app().library && window.__rt.app().library.tracks.length') >= exp['listed'] and toast: break
        pg.wait_for_timeout(200)
    pg.wait_for_timeout(1500)
    n = pg.evaluate('window.__rt.app().library.tracks.length')
    check(n == exp['listed'], f'C: every audio row except ringtone / alarm / notification is in the library ({n} of {exp["listed"]}; {exp["system"]} system sounds and {exp["skip"]} non-audio rows left out)')
    got = set(pg.evaluate("window.__rt.app().library.tracks.map(t => t.mediaId)"))
    want = {e['id'] for e in edge if e['expect'] == 'listed'}
    check(got == want, f'C: exactly the expected rows are listed (missing {sorted(want - got)[:5]}, extra {sorted(got - want)[:5]})')
    sysids = {e['id'] for e in edge if e['expect'] == 'system'}
    check(not (got & sysids), 'C: the ringtone, alarm and notification sound are not listed by default')
    kinds = {'short clip (1 s / 5 s / 0 s)': ['One Second', 'Five Second Clip', 'Zero Dur'], 'IS_MUSIC=0 song': ['Not Flagged Music'], 'voice memo': ['Voice memo 1'], 'SD card': ['On The SD Card', 'SD Card Two'], 'no-tag file': ['untagged one', 'untagged two', 'null tags']}
    names = pg.evaluate("window.__rt.app().library.tracks.map(t => [t.title, t.path])")
    for k, ts in kinds.items():
        ok = all(any(x[0] == t or (t in (x[1] or '')) for x in names) for t in ts)
        check(ok, f'C: {k} is listed')
    # counts agree everywhere
    foot = pg.evaluate("document.querySelector('.tl-foot') ? document.querySelector('.tl-foot').textContent : ''")
    check(f'{n}' in foot.replace(',', '') and 'song' in foot, f'C: Albums footer says the same count ("{foot}")')
    check(f'{n}' in toast.replace(',', ''), f'C: the scan toast says the same count ("{toast}")')
    go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.wait_for_timeout(500)
    cnt = pg.evaluate("document.querySelector('.sg-count').textContent")
    check(f'{n}' in cnt.replace(',', ''), f'C: All Songs header says the same count ("{cnt}")')
    go(pg, 'settings'); pg.wait_for_selector('.st-page'); pg.evaluate("document.querySelector('.st-group[data-group=\"library\"]').open = true"); pg.wait_for_timeout(400)
    head = pg.evaluate("document.querySelector('.st-num-head') ? document.querySelector('.st-num-head').textContent : ''")
    allnum = pg.evaluate("[...document.querySelectorAll('.st-numbers > div')].map(e => e.textContent)")
    check(f'{n}' in head.replace(',', ''), f'C: Settings > Library says the same count ("{head}"; {allnum[:5]})')
    check(any('SD' in x or 'card' in x.lower() or 'storage' in x.lower() or '1A2B' in x for x in allnum), f'C: Settings > Library shows the SD card ({allnum})')
    check(any('skipped' in x.lower() or 'not music' in x.lower() or 'empty' in x.lower() for x in allnum), f'C: Settings > Library says what was skipped ({allnum})')
    # every listed row is tappable and plays ITS OWN tone (unsupported formats say so instead)
    go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.wait_for_timeout(300)
    bad = []; played = 0; unsup = 0
    for i in range(n):
        pg.evaluate("i => { const sc = document.querySelector('.sg-scroll'); sc.scrollTop = Math.max(0, i * 56 - 120); }", i); pg.wait_for_timeout(120)
        row = pg.locator(f'.sg-item[aria-posinset="{i + 1}"] .sg-main')
        if row.count() == 0: bad.append((i, 'row not drawn')); continue
        is_un = pg.evaluate("i => document.querySelector(`.sg-item[aria-posinset=\"${i + 1}\"]`).classList.contains('unsup')", i)
        row.click(force=True)
        if is_un:
            unsup += 1; pg.wait_for_timeout(500); continue
        pg.wait_for_timeout(500)
        mid = pg.evaluate("(() => { const q = window.__rt.app().state.queue; const it = q && q.items[q.index]; const t = it && window.__rt.app().library.tracks.find(x => x.id === it.id); return t ? t.mediaId : null; })()")
        want_f = pg.evaluate("m => window.__freq[m]", mid)
        d = settle_dom(pg, want_f, 5000) if want_f else 0
        if want_f and abs(d - want_f) <= want_f * 0.04: played += 1
        else: bad.append((i, mid, want_f, round(d or 0)))
    check(not bad, f'C: every listed, supported row plays its own audio: {played} played, {unsup} unsupported-format rows say so; wrong: {bad[:6]}')
    check(not [e for e in errs if 'TooLong' not in e], f'C: no page errors ({errs[:2]})')
    ctx.close()

# ═══ D: haptics, lock / AOD gating, Back stack ════════════════════════════════════════════════════════════════════════════════════════════════
SHORT = MIX[:1] + MIX[2:]          # every song short: no long fixture needed
VIB = "window.__vib = []; navigator.vibrate = (p) => { window.__vib.push(p); return true; };"

def make_tape_from_songs(pg, count=3):
    go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.click('.sg-selbtn'); pg.wait_for_timeout(250)
    for i in range(count): pg.locator('.sg-item .sg-main').nth(i).click(); pg.wait_for_timeout(120)
    pg.click('.sg-act-main'); return snack(pg)

def scenario_D(b, URL):
    print('--- D: haptics, lock / AOD, Back', flush=True)
    # haptics: wired, light (<= 12 ms pulses), silent under both kinds of reduced motion and when switched off
    for name, kw, setting in [('default', {}, None), ('system reduced motion', {'reduced_motion': 'reduce'}, None), ('Settings > Reduce motion', {}, ('appearance.reduceMotion', 'reduce')), ('haptics switched off', {}, ('haptics', False))]:
        ctx, pg, errs = boot(b, URL, SHORT, init=[VIB], extra_ctx=kw)
        if setting: pg.evaluate("(a) => window.__rt.app().settingsStore.set(a[0], a[1])", list(setting)); pg.wait_for_timeout(300)
        make_tape_from_songs(pg); snack_btn(pg, 'Play'); pg.wait_for_selector('.tp [data-key=auto]', timeout=8000); pg.wait_for_timeout(800)   # the deck's own AUTO key (the Pocket look's [data-key=auto]; the old .tp-auto chip is gone)
        pg.evaluate('window.__vib.length = 0'); pg.click('.tp [data-key=auto]'); pg.wait_for_timeout(300); pg.click('.tp [data-key=auto]'); pg.wait_for_timeout(300)
        v = pg.evaluate('window.__vib'); flat = [x for p in v for x in (p if isinstance(p, list) else [p])]
        if name == 'default': check(len(v) >= 2 and max(flat) <= 12, f'D: haptics are on by default and light: {v}')
        else: check(len(v) == 0, f'D: haptics are silent under "{name}": {v}')
        check(pg.evaluate("window.__rt.app().settingsStore.get('haptics')") == (setting is None or setting[0] != 'haptics'), f'D: ({name}) the haptics setting reads as expected')
        ctx.close()
    # lock / AOD gating
    ctx, pg, errs = boot(b, URL, SHORT)
    tap_song(pg, 'B1 Gap'); d, ok = tone(pg, 1100); check(ok, f'D: a song plays before locking ({d:.0f} Hz)')
    go(pg, 'songs'); pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(1).click(); pg.wait_for_timeout(250)
    sel0 = pg.evaluate("document.querySelector('.sg-act-main').textContent")
    pg.evaluate('runoutDeviceMode.machine.lock()'); pg.wait_for_timeout(500)
    pe = lambda sel: pg.evaluate("s => { const e = document.querySelector(s); return e ? getComputedStyle(e).pointerEvents : 'missing'; }", sel)
    res = {s: pe(s) for s in ['.sg-main', '.sg-add', '.sg-selbtn', '.sg-act-main', '.sg-search', '.sg-chip', '.sg-toolkey', '.sg-sort', '#pageSongs .vswitch-rung', '.sg-scroll']}
    check(all(v == 'none' for v in res.values()), f'D: while locked nothing in All Songs takes touches, select mode and its Make tape bar included ({res})')
    check(pe('.dm-key') == 'auto', 'D: the lock key stays live')
    r = pg.evaluate("(() => { const e = document.querySelectorAll('.sg-item .sg-main')[3].getBoundingClientRect(); return [e.x + e.width / 2, e.y + e.height / 2]; })()")
    before = cur_title(pg); pg.mouse.click(r[0], r[1]); pg.wait_for_timeout(700)
    check(cur_title(pg) == before and pg.evaluate("document.querySelector('.sg-act-main').textContent") == sel0, f'D: a tap on a row while locked starts nothing and selects nothing ("{before}")')
    mb = pg.evaluate("(() => { const e = document.querySelector('.minibar-toggle'); return e ? getComputedStyle(e).pointerEvents : 'missing'; })()"); check(mb in ('auto', 'missing'), f'D: the mini bar controls stay live when present ({mb})')
    # AOD: the same, and no list drawn lit
    pg.evaluate("() => { const real = Date.now.bind(Date); window.__off = 0; Date.now = () => real() + window.__off; }")
    pg.evaluate("() => { window.__off += 61000; runoutDeviceMode.machine.tick(Date.now()); }"); pg.wait_for_timeout(600)
    aod = pg.evaluate('runoutDeviceMode.state.aod')
    check(aod, 'D: the locked device goes to the always-on display after a minute idle')
    res2 = {s: pe(s) for s in ['.sg-main', '.sg-add', '.sg-selbtn', '.sg-act-main']}
    check(all(v == 'none' for v in res2.values()), f'D: in the always-on display All Songs is still frozen ({res2})')
    lit = pg.evaluate("[...document.querySelectorAll('.sg-main, .sg-add, .sg-chip, .sg-act')].filter(e => getComputedStyle(e).outlineStyle !== 'none' && getComputedStyle(e).outlineWidth !== '0px').length")
    check(lit == 0, f'D: no All Songs control is drawn lit in the always-on display ({lit})')
    pg.evaluate('runoutDeviceMode.machine.unlock()'); pg.wait_for_timeout(500)
    pg.click('.sg-act-main'); snack(pg); n0 = len(tapes(pg))
    pg.evaluate('runoutDeviceMode.machine.lock()'); pg.wait_for_timeout(400)
    check(pg.evaluate("getComputedStyle(document.querySelector('.rt-snack-btn')).pointerEvents") == 'none', 'D: the tape-made snackbar buttons (Play / Edit / Undo) are frozen while locked')
    r = pg.evaluate("(() => { const e = [...document.querySelectorAll('.rt-snack-btn')].find(b => b.textContent === 'Undo').getBoundingClientRect(); return [e.x + e.width / 2, e.y + e.height / 2]; })()")
    pg.mouse.click(r[0], r[1]); pg.wait_for_timeout(500); check(len(tapes(pg)) == n0, 'D: tapping Undo while locked does nothing')
    pg.evaluate('runoutDeviceMode.machine.unlock()'); pg.wait_for_timeout(300)
    check(not [e for e in errs if 'TooLong' not in e], f'D: no page errors ({errs[:2]})')
    ctx.close()
    # Back stack
    ctx, pg, errs = boot(b, URL, SHORT)
    cur = lambda: pg.evaluate("window.__rt.app().shell().current")
    back = lambda: (pg.evaluate('window.__runoutBack()'), pg.wait_for_timeout(500))
    go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(0).click(); pg.wait_for_timeout(200)
    back(); sel = pg.evaluate("document.querySelector('.sg-selbtn').getAttribute('aria-pressed')")
    check(sel == 'false' and cur() == 'songs', f'D: Back 1: leaves select mode, stays in All Songs (select={sel}, section={cur()})')
    # a snackbar on screen does not trap or swallow Back: Back goes on to the section
    pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(0).click(); pg.click('.sg-act-main'); snack(pg)
    # Back walks the zoom ladder in a rung at a time (list -> grid -> arc, R2-09), staying on Songs; the snackbar swallows none of the steps
    walked = []
    for _ in range(3):
        back(); walked.append((cur(), pg.evaluate("window.__rt.app().songs().layout")))
        if walked[-1][1] == 'arc' or walked[-1][0] != 'songs': break
    check(all(c == 'songs' for c, _ in walked) and walked[-1][1] == 'arc' and [l for _, l in walked] in (['arc'], ['grid', 'arc']), f'D: Back with the tape-made snackbar still up zooms the list back in to the arc, a rung at a time (select mode already ended with the tape); the snackbar neither blocks nor swallows it ({walked})')
    back(); check(cur() == 'library', f'D: the next Back leaves Songs for the Library stacks ({cur()})')
    # the editor opened from the snackbar's Edit is the top layer
    go(pg, 'songs'); pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(1).click(); pg.click('.sg-act-main'); snack(pg); snack_btn(pg, 'Edit'); pg.wait_for_selector('.ed', timeout=8000); pg.wait_for_timeout(500)
    back(); check(pg.locator('.ed').count() == 0 and cur() == 'mixtapes', f'D: Back closes the tape editor first and stays in Mixtapes ({cur()}, editors {pg.locator(".ed").count()})')
    back(); check(cur() == 'library', f'D: next Back leaves Mixtapes for the Library stacks ({cur()})')
    # a stage sheet is above the section
    pg.evaluate("() => { const b = document.querySelector('#ttSleepHost [data-v=\"5\"]'); }")
    drawer_open = pg.evaluate("window.__rt.app().shell().isOpen"); pg.evaluate("window.__rt.app().shell().open && window.__rt.app().shell().open()"); pg.wait_for_timeout(500)
    check(pg.evaluate("window.__rt.app().shell().isOpen"), 'D: the drawer opens')
    back(); check(not pg.evaluate("window.__rt.app().shell().isOpen") and cur() == 'library', 'D: Back closes the drawer first')
    check(not [e for e in errs if 'TooLong' not in e], f'D: no page errors (Back) ({errs[:2]})')
    ctx.close()

# ═══ E: screenshots + size audit ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
BIG = []
for i, (art, alb, n) in enumerate([('Mara Quill', 'Night Shift', 5), ('Low Tide Orchestra', 'Tidal', 4), ('June Parlor', 'Copper Rain', 6), ('The Velvet Lanterns', 'Paper Moon', 3), ('Glass Hours', 'Slow Window', 4), ('Dub Orchard', 'Static Orchard', 5)]):
    for k in range(n): BIG.append(dict(title=f'{alb} {k + 1}', artist=art, album=alb, track=k + 1, freq=500 + 40 * (i * 6 + k), secs=20 + 7 * k))
BIG.append(dict(title='A Very Long Song Title That Keeps Going To Test The Ellipsis On A Narrow Phone Screen', artist='Someone With A Very Long Artist Name Indeed', album='Long Names', track=1, freq=620, secs=240))

AUDIT = """() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && !e.closest('[hidden], [inert], .hidden'); };
  const small = [], tiny = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!vis(e)) continue;
    const cs = getComputedStyle(e);
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
    if (own && !e.closest('svg') && parseFloat(cs.fontSize) < 12 && cs.opacity !== '0')   // SVG text is a scaled drawing (the cassette label), not UI copy
      tiny.push((e.className && e.className.baseVal === undefined ? '.' + String(e.className).split(' ')[0] : e.tagName.toLowerCase()) + ' ' + cs.fontSize + ' "' + e.textContent.trim().slice(0, 24) + '"');
    if (e.matches('button, [role=button], a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=switch], [role=radio]') && !e.closest('svg') ) {
      const r = e.getBoundingClientRect();
      if ((r.width < 48 || r.height < 48) && !(e.disabled) && cs.pointerEvents !== 'none') small.push((e.id ? '#' + e.id : e.className ? '.' + String(e.className).split(' ')[0] : e.tagName.toLowerCase()) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' "' + (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 16) + '"');
    }
  }
  return { tiny: [...new Set(tiny)], small: [...new Set(small)] };
}"""
AUDITS = {}
def audit(pg, tag):
    r = pg.evaluate(AUDIT); AUDITS[tag] = r
    print(f'     audit {tag}: {len(r["tiny"])} text < 12 px {r["tiny"][:6]}; {len(r["small"])} targets < 48 px {r["small"][:8]}', flush=True)
    return r

def scenario_E(b, URL):
    print('--- E: screenshots and size audit', flush=True)
    for (W, H) in [(360, 780), (412, 915), (915, 412)]:
        tag = f'{W}x{H}'
        ctx, pg, errs = boot(b, URL, BIG, vp=(W, H), touch=True)
        shot = lambda name: pg.screenshot(path=f'{SHOTS}/{tag}-{name}.png')
        # Albums library with the footer count
        pg.evaluate('window.__rt.setZ(1)'); pg.wait_for_timeout(1200)
        pg.evaluate("() => { const a = window.__rt.app(); a.tlib.focus(1, { animate: false }); }"); pg.wait_for_timeout(900)
        shot('albums-library'); audit(pg, tag + ' albums-library')
        foot = pg.evaluate("document.querySelector('.tl-foot') ? document.querySelector('.tl-foot').textContent : ''"); print('     footer:', foot)
        # All Songs, then select mode
        go(pg, 'songs'); pg.wait_for_selector('.sg-item'); pg.wait_for_timeout(600); shot('songs'); audit(pg, tag + ' songs')
        pg.click('.sg-selbtn'); pg.locator('.sg-item .sg-main').nth(0).click(); pg.locator('.sg-item .sg-main').nth(2).click(); pg.wait_for_timeout(400)
        shot('songs-select'); audit(pg, tag + ' songs-select')
        pg.click('.sg-act-main'); snack(pg); pg.wait_for_timeout(700); shot('tape-made'); audit(pg, tag + ' tape-made')
        # Mixtapes shelf with Quick mix
        go(pg, 'mixtapes'); pg.wait_for_timeout(1000); shot('mixtapes'); audit(pg, tag + ' mixtapes')
        # Settings: Playback (cover tap), Library numbers, Radio
        go(pg, 'settings'); pg.wait_for_selector('.st-page'); pg.wait_for_timeout(500)
        for g in ['playback', 'library']:
            pg.evaluate("g => { const d = document.querySelector(`.st-group[data-group=\"${g}\"]`); if (d) d.open = true; }", g)
        pg.wait_for_timeout(400)
        pg.evaluate("() => { const d = document.querySelector('.st-group[data-group=\"playback\"]'); d && d.scrollIntoView(); }"); pg.wait_for_timeout(300); shot('settings-playback'); audit(pg, tag + ' settings-playback')
        pg.evaluate("() => { const d = document.querySelector('.st-group[data-group=\"library\"]'); d && d.scrollIntoView(); }"); pg.wait_for_timeout(300); shot('settings-library'); audit(pg, tag + ' settings-library')
        go(pg, 'radio'); pg.wait_for_timeout(2000); shot('radio-tuner'); audit(pg, tag + ' radio-tuner')
        names = pg.evaluate("(() => { const r = window.__rt.app().radio(); return r && r.tuner ? r.tuner.stations.map(s => s.name).slice(0, 12) : []; })()"); print('     band:', names)
        check(not [e for e in errs if 'TooLong' not in e], f'E: {tag} no page errors ({errs[:2]})')
        ctx.close()
    tiny = {k: v['tiny'] for k, v in AUDITS.items() if v['tiny']}
    check(not tiny, f'E: no visible text under 12 px on any audited screen ({tiny})')

# ═══ main ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
def main():
    proc, URL = serve()
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=CH, args=['--autoplay-policy=no-user-gesture-required', '--no-sandbox'])
            for letter, fn in [('A', 'scenario_A'), ('B', 'scenario_B'), ('C', 'scenario_C'), ('D', 'scenario_D'), ('E', 'scenario_E')]:
                if (not ONLY or letter in ONLY) and fn in globals(): globals()[fn](b, URL)
            b.close()
    finally: proc.terminate()
    print('\nFAILED: ' + '; '.join(check.fails) if check.fails else '\nALL OK')
    sys.exit(1 if check.fails else 0)
if __name__ == '__main__': main()      # verify-csp.py imports the helpers above
