#!/usr/bin/env python3
"""Long tracks (docs/WINDOWED.md): FLAC / MP3 / WAV files far beyond the 250 MB whole-decode limit play from WINDOWS of the file.

Fixtures (scripts/make-long-fixtures.py, ffmpeg): 17 s segments, segment k = a pure tone of 300 + 8 k Hz, so the dominant frequency of the OUTPUT says
which second of the file is playing. The file bytes reach the app through the mocked native DeviceLibrary.read (base64 chunks, as on a phone).
Measured, never read from app state:
  * first sound within 3 s of the tap (desktop), the track is windowed, resident PCM < 250 MB
  * playing across window boundaries: right tone at the right place, no silent block, and a sample-level continuity test (a one-sample misalignment
    of a 2 kHz tone is a ~0.2 rad phase step; the recurrence residual of the raw output catches it)
  * seek anywhere (start, middle, 99 %): the tone of the target second, how long it took
  * rapid taps (15 seeks 70 ms apart): the last one wins, no errors, no runaway decode queue
  * the end of a long track hands over to the next track of the album
  * the same without SharedArrayBuffer (postMessage path)
Usage: python3 scripts/verify-long-tracks.py [outdir]     CHROME=/path/to/chrome overrides the browser.   Needs ffmpeg + numpy."""
import json, math, os, random, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import verify_common as vc   # shared selectors (scan key, view switch)
import numpy as np
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from basics_common import ROOT, CH, TAP, serve, Checker
import importlib.util
spec = importlib.util.spec_from_file_location('mk', os.path.join(ROOT, 'scripts/make-long-fixtures.py')); mk = importlib.util.module_from_spec(spec); spec.loader.exec_module(mk)

SEG = mk.SEG
check = Checker()
FIX = mk.main(os.environ.get('RT_LONG_DIR', '/tmp/rt-long'))
_DUR = {'long90.flac': 5406, 'long60.mp3': 3604, 'long40v.mp3': 2414, 'long25.wav': 1513}
def _probe(path):
    import subprocess
    try: return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], capture_output=True, text=True, timeout=60).stdout.strip())
    except Exception: return -1.0
# the fixtures are shared between runs (make-long-fixtures.py keeps a file that exists): one cut short by an interrupted run would make the APP look
# wrong about its length, so a fixture whose own duration is off is rebuilt in a private folder (the shared one is left as it is)
_bad = [n for n, d in _DUR.items() if abs(_probe(os.path.join(FIX, n)) - d) >= 6]
if _bad:
    import tempfile
    print(f'note: shared fixtures {_bad} in {FIX} are not the length they should be (an interrupted build?): rebuilding them privately', flush=True)
    FIX = mk.main(tempfile.mkdtemp(prefix='rt-long-'))
fake_src = open(os.path.join(ROOT, 'test/support/fake-device-native.mjs')).read().replace('export function', 'function')
FILES = [('long90.flac', 'Flac 90', 'audio/flac'), ('long60.mp3', 'Mp3 60', 'audio/mpeg'), ('long40v.mp3', 'Mp3 40 vbr', 'audio/mpeg'), ('long25.wav', 'Wav 25', 'audio/wav')]
EXTRA = 'tone1500.wav'
DUR = {'long90.flac': 5406, 'long60.mp3': 3604, 'long40v.mp3': 2414, 'long25.wav': 1513}

def expected(t): return 300 + 8 * int(t // SEG)
def clear_of_boundary(t, m=1.2): r = t % SEG; return m < r < SEG - m

def init_script():
    rows = []
    for i, (name, album, mime) in enumerate(FILES):
        rows.append(dict(i=i, name=name, album=album, mime=mime, size=os.path.getsize(os.path.join(FIX, name)), ms=DUR[name] * 1000))
    return fake_src + r"""
;(() => {
  window.__fxbytes = {};
  const rows = [];
  const ROWS = %s;
  for (const r of ROWS) rows.push(makeRow(rows.length, { artist: 'Mix Band', album: r.album, title: r.album + ' mix', name: r.name, mime: r.mime, size: r.size, durationMs: r.ms, relativePath: 'Music/Mix/' + r.album + '/', track: 1, genre: 'Mix' }));
  rows.push(makeRow(rows.length, { artist: 'Mix Band', album: 'Wav 25', title: 'After the mix', name: 'tone1500.wav', mime: 'audio/wav', size: 1, durationMs: 30000, relativePath: 'Music/Mix/Wav 25/', track: 2, genre: 'Mix' }));
  const tone = makeWav(30, 1500);
  rows[rows.length - 1].size = tone.length;
  const bytesFor = (r) => (r.name === 'tone1500.wav' ? tone : new Uint8Array(0));
  const fake = createFakeNative({ rows, bytesFor, permission: 'granted' });
  const orig = fake.read;
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  fake.read = async (a) => {          // the phone's chunked native read: the fixture bytes arrive range by range from the test server (never the whole file in the page)
    const row = rows.find((r) => r.id === a.id);
    if (!row || row.name === 'tone1500.wav') return orig(a);
    fake.calls.read = (fake.calls.read || 0) + 1;
    const len = Math.min(a.length, 4 * 1024 * 1024);
    const r = await fetch('/__fx/' + row.name, { headers: { 'x-range': a.offset + '-' + (a.offset + len - 1) } });
    const u = new Uint8Array(await r.arrayBuffer()); fake.bytesServed += u.length;
    return { data: b64(u), bytes: u.length, size: row.size, eof: a.offset + u.length >= row.size };
  };
  window.__fake = fake;
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
""" % json.dumps([r for r in rows])

PORT_URL = None
def open_app(b, URL, sab=True):
    ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 860}, device_scale_factor=1)
    ctx.add_init_script(TAP)
    if not sab: ctx.add_init_script("Object.defineProperty(window, 'crossOriginIsolated', { value: false });")
    ctx.add_init_script("try { localStorage.getItem('runout.wtDone') || localStorage.setItem('runout.wtDone', '1'); } catch (e) {}")
    ctx.add_init_script(init_script())
    def fx(route):
        name = route.request.url.split('/__fx/')[1]
        a, b = [int(x) for x in route.request.headers['x-range'].split('-')]
        with open(os.path.join(FIX, name), 'rb') as f:
            f.seek(a); body = f.read(b - a + 1)
        route.fulfill(body=body, content_type='application/octet-stream')
    ctx.route('**/__fx/*', fx)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append('console:' + m.text) if m.type == 'error' and not vc.off_origin_load_failure(m) and 'stations/' not in m.text and '404' not in m.text else None)
    pg.goto(URL)
    pg.wait_for_function('window.__rt && window.__rt.app && window.__rt.app().state && window.__rt.app().state.engine', timeout=30000)
    pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }")
    pg.wait_for_function('window.__rt.app().shelf.length >= 4', timeout=60000)
    pg.wait_for_timeout(600)
    return ctx, pg, errs

def eng(pg, js): return pg.evaluate("() => { const e = window.__rt.app().state.engine; return (" + js + "); }")
def pos_s(pg): return eng(pg, 'e.position / e.sampleRate')
def dom(pg): return pg.evaluate('window.__dom()')
def stats(pg): return eng(pg, 'e.windowStats')

def play(pg, album):
    t0 = pg.evaluate("""async (album) => {
      const a = window.__rt.app(); const t = a.library.tracks.find((x) => x.album === album && !/After/.test(x.title));
      window.__t0 = performance.now(); await a.actions().playTrack(t.id); return window.__t0; }""", album)
    return t0

def first_sound(pg, timeout=12000):
    return pg.evaluate("""(timeout) => new Promise((res) => { const t0 = window.__t0; const tick = () => { if (window.__rms() > 0.05) return res(performance.now() - t0); if (performance.now() - t0 > timeout) return res(-1); setTimeout(tick, 15); }; tick(); })""", timeout)

def wait_tone(pg, want, tol=6, timeout=5000):
    t0 = time.time()
    while (time.time() - t0) * 1000 < timeout:
        d = dom(pg)
        if abs(d - want) <= tol: return (time.time() - t0)
        pg.wait_for_timeout(40)
    return -1

def record_raw(pg, seconds):
    pg.evaluate("() => { window.__raw = []; window.__tapIn.port.postMessage(true); window.__p0 = window.__rt.app().state.engine.position / window.__rt.app().state.engine.sampleRate; }")
    pg.wait_for_timeout(int(seconds * 1000))
    pg.evaluate("() => { window.__tapIn.port.postMessage(false); window.__p1 = window.__rt.app().state.engine.position / window.__rt.app().state.engine.sampleRate; }")
    raw = pg.evaluate("window.__raw.map((r) => [r.f, r.raw])")
    p0, p1 = pg.evaluate("[window.__p0, window.__p1]")
    return raw, p0, p1, pg.evaluate('window.__ctxs[0].sampleRate')

def continuity(raw, p0, p1, sr):
    """-> (max recurrence residual over blocks clear of segment boundaries, silent blocks, frame jumps)"""
    frames = [r[0] for r in raw]; x = np.concatenate([np.array(r[1], dtype=np.float64) for r in raw])
    jumps = sum(1 for a, b in zip(frames, frames[1:]) if b - a != 128)
    f0, f1 = frames[0], frames[-1] + 128
    N, hop = 256, 128; worst = 0.0; silent = 0; worst_at = None
    for s in range(0, len(x) - N - 2, hop):
        seg = x[s:s + N + 2]
        a = seg[1:-1]; den = float(np.dot(a, a))
        if den < 1e-9: silent += 1; continue
        t = p0 + (p1 - p0) * ((frames[0] + s + N / 2) - f0) / (f1 - f0)
        r = (t % SEG)
        if r < 0.15 or r > SEG - 0.15: continue            # the tone changes here by design
        u = seg[2:] + seg[:-2]; c = float(np.dot(u, a)) / (2 * den)
        res = math.sqrt(float(np.sum((u - 2 * c * a) ** 2)) / max(1e-12, float(np.sum(u * u))))
        if res > worst: worst, worst_at = res, round(t, 2)
    return worst, silent, jumps, worst_at

fails_before = 0
def run_fixture(b, URL, name, album, sab=True, full=True):
    tag = f'{name}{"" if sab else " (no SAB)"}'
    ctx, pg, errs = open_app(b, URL, sab)
    try:
        play(pg, album)
        dt = first_sound(pg)
        check(0 < dt < 3000, f'{tag}: first sound {dt:.0f} ms after the tap (< 3000)')
        st = stats(pg)
        check(st is not None, f'{tag}: the track is windowed (engine.windowStats present)')
        sr = eng(pg, 'e.sampleRate'); want_T = DUR[name]
        # a VBR MP3 with no Xing header starts with a length ESTIMATED from the first frame's bitrate (here 5406 s for the 2414 s file) and is corrected when the
        # one-time background frame scan finishes (src/windowed/source.js scanMp3): reading it at first sound is a race (1 failure in 4 full runs), so wait for it to settle
        t0 = time.time(); T = eng(pg, 'e.frames / e.sampleRate')
        while abs(T - want_T) >= 6 and time.time() - t0 < 12: pg.wait_for_timeout(250); T = eng(pg, 'e.frames / e.sampleRate')
        check(abs(T - want_T) < 6, f'{tag}: length {T:.1f} s (file is ~{want_T} s; settled after {time.time() - t0:.1f} s)')
        pg.wait_for_timeout(1200)
        d = dom(pg); p = pos_s(pg)
        check(abs(d - expected(p)) <= 6, f'{tag}: playing from the start: {d:.0f} Hz at {p:.1f} s (want {expected(p)})')
        # ── across window boundaries ──
        worst_all = 0; gaps = 0; hops = 0; crossings = 0
        for k in range(4 if full else 2):
            st = stats(pg); swap_t = st['active']['e'] / sr - 8.0
            if swap_t > T - 30: break
            pg.evaluate(f"() => {{ const e = window.__rt.app().state.engine; e.seek(Math.round({swap_t - 4.5} * e.sampleRate)); }}")
            pg.wait_for_timeout(500)
            raw, p0, p1, csr = record_raw(pg, 10.0)
            worst, silent, jumps, at = continuity(raw, p0, p1, csr)
            st2 = stats(pg); moved = st2['active']['s'] != st['active']['s']
            crossings += 1 if moved else 0
            worst_all = max(worst_all, worst); gaps += silent; hops += jumps
            print(f'     window {st["active"]["s"]/sr:.0f}-{st["active"]["e"]/sr:.0f} s -> {st2["active"]["s"]/sr:.0f}-{st2["active"]["e"]/sr:.0f} s: worst residual {worst:.4f} at {at} s, silent blocks {silent}, clock jumps {jumps}', flush=True)
            d = dom(pg); p = pos_s(pg)
            if clear_of_boundary(p): check(abs(d - expected(p)) <= 6, f'{tag}: after boundary {k + 1}: {d:.0f} Hz at {p:.1f} s (want {expected(p)})')
        check(crossings >= (3 if full else 1), f'{tag}: crossed {crossings} window boundaries while playing')
        thr = 0.08 if name.endswith('.mp3') else 0.03
        check(worst_all < thr, f'{tag}: sample-level continuity across boundaries: worst recurrence residual {worst_all:.4f} (< {thr})')
        check(gaps == 0 and hops == 0, f'{tag}: no silent block, no dropped audio block across boundaries ({gaps} silent, {hops} jumps)')
        if not full:
            errs_ = [e for e in errs if 'TooLong' not in e]
            check(not errs_, f'{tag}: no page errors ({errs_[:2]})'); return
        # ── seek anywhere ──
        for frac in (0.003, 0.31, 0.503, 0.77, 0.99):
            tgt = T * frac; tgt = tgt - (tgt % SEG) + SEG / 2
            t0 = time.time()
            pg.evaluate(f"() => {{ const e = window.__rt.app().state.engine; e.seek(Math.round({tgt} * e.sampleRate)); }}")
            lat = wait_tone(pg, expected(tgt), 6, 6000)
            check(lat >= 0, f'{tag}: seek to {tgt:.0f} s ({frac*100:.1f} %): tone {expected(tgt)} Hz after {lat*1000:.0f} ms')
            st = stats(pg); mb = sum((w['e'] - w['s']) for w in (st['active'], st['queued']) if w) * eng(pg, 'e.channels') * 4 / 1e6
            check(mb < 250, f'{tag}: resident window PCM {mb:.0f} MB (< 250)')
        # ── rapid taps ──
        rnd = random.Random(7); last = 0
        for i in range(15):
            last = rnd.uniform(0.02, 0.97) * T; last = last - (last % SEG) + SEG / 2
            pg.evaluate(f"() => {{ const e = window.__rt.app().state.engine; e.seek(Math.round({last} * e.sampleRate)); }}")
            pg.wait_for_timeout(70)
        lat = wait_tone(pg, expected(last), 6, 8000)
        check(lat >= 0, f'{tag}: after 15 rapid seeks the last one wins: {expected(last)} Hz at {last:.0f} s (took {lat*1000:.0f} ms)')
        pg.wait_for_timeout(1500); st = stats(pg)
        check(not st['busy'], f'{tag}: decode queue drained after the burst (decodes {st["decodes"]}, seek decodes {st["seeks"]})')
        errs_ = [e for e in errs if 'TooLong' not in e]
        check(not errs_, f'{tag}: no page errors ({errs_[:2]})')
    finally:
        ctx.close()

def run_pair(b, URL):
    ctx, pg, errs = open_app(b, URL)
    try:
        play(pg, 'Wav 25'); first_sound(pg)
        T = eng(pg, 'e.frames / e.sampleRate')
        pg.evaluate(f"() => {{ const e = window.__rt.app().state.engine; e.seek(Math.round(({T} - 4) * e.sampleRate)); }}")
        lat = wait_tone(pg, 1500, 8, 15000)
        check(lat >= 0, f'long track end hands over to the next track of the album: 1500 Hz after {lat:.1f} s')
        check(not [e for e in errs if 'TooLong' not in e], 'pair: no page errors')
    finally: ctx.close()

def main():
    proc, URL = serve()
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(executable_path=CH, args=['--autoplay-policy=no-user-gesture-required', '--no-sandbox'])
            for name, album, _ in FILES: run_fixture(b, URL, name, album, True, full=(name in ('long90.flac', 'long60.mp3')))
            run_fixture(b, URL, 'long90.flac', 'Flac 90', sab=False, full=False)
            run_pair(b, URL)
            b.close()
    finally: proc.terminate()
    print(f'\n{len(check.fails)} failure(s)' if check.fails else '\nall long-track checks passed')
    sys.exit(1 if check.fails else 0)
main()
