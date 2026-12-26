#!/usr/bin/env python3
"""END-TO-END TOUR: the whole app, in one script, the way a person would use it (Chromium, real touch events through CDP, real audio).

Needs: ffmpeg, Playwright for Python, node (for build:web size), the dev server (URL=http://localhost:PORT/index.html, CHROME=/path/to/chrome).
Usage:  python3 scripts/verify-tour.py [outdir]        TOUR_PUBLISH=1 also copies the 1x screenshots to docs/screenshots/tour/
Exit code non-zero when an assertion fails or the console / network log has anything beyond the known stations/ 404 noise.

Tour (portrait 360x780 and 412x915, touch, DSF 2; then one landscape pass 915x412, and Records at 780x360 / 846x390 / 896x405 with a
75-character album title):
  first run -> walkthrough -> Albums: play, stop / resume, speed, scratch, dimple seek, pinch to the library, scan, coverflow swipe, pick a
  track from another album, a CD album opens the CD view -> Search overlay (song / album / artist / station) -> Mixtapes: a tape from 3 albums
  through search, hit the 20-song cap, side B, style, save, search finds the tape, a short tape plays with AUTO on (flips to B) and off
  (FLIP TAPE) -> Radio: a canned station plays and ducks the music; the tuner steps by arrow key and zooms out to its tiles; You Radio takes a typed call -> Songs: the arc
  (a dial on the bottom edge, left in landscape) spins by arrow key, a spoke picks Genre, a song plays, ctrl+wheel down shows the list, Back returns -> Booth: beat repeat engages -> Settings: theme + accent live, custom theme
  import preview -> lock (frozen / live) -> AOD -> wake -> unlock -> reload and persistence.
Extra phases: a mocked native Android device library ("Scan phone", device tracks in search / picker / coverflow) and a 5,000-track library
(search + picker speed). Measured: time to first interactive, JS heap after the tour, per-frame cost of the Albums stage, bytes shipped.
Headless Chromium on a CPU renderer: the numbers are indicative, NOT phone numbers. Real speech is never heard (a fake speechSynthesis is injected).
Every screenshot also runs the SCREEN AUDIT (AUDIT_JS below): text overflow, toasts over controls, contrast, hue-only selection, 44 px touch
targets and the round search key bottom-right; and a screenshot named for a new state must differ from the one before it. Any failure fails
the run, with a summary per check at the end (and in the GitHub step summary). LRCLIB and the radio-browser directory are stood in for.
"""
import json, os, re, shutil, subprocess, sys, time, math
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(ROOT, 'scripts/verify-canned-radio.py')).read()
src = src[:src.index('def run():')]
OUTDIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/tour-verify'
sys.argv = ['x', OUTDIR]
os.environ.setdefault('URL', 'http://localhost:8123/index.html')
exec(src)    # FAKE_SPEECH, BUS_HOOK, launch, to_section, SHOTS, URL, ORIGIN
TLIB = os.path.join(OUTDIR, 'tour-lib')
PUBLISH = os.environ.get('TOUR_PUBLISH') == '1'
DOCSHOTS = os.path.join(ROOT, 'docs/screenshots/tour')
if PUBLISH: os.makedirs(DOCSHOTS, exist_ok=True)

fails = []
def check(ok, msg):
    if not ok: fails.append(msg)
    print(('ok   ' if ok else 'FAIL ') + msg, flush=True)

# ── fixtures ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALBUMS = [  # folder, album, artist, albumartist, genre, year, disc, [(title, seconds, hz, artist?)]
    ('Night Shift', 'Night Shift', 'Mara Quill', '', 'Jazz', 1994, 0, [(f'Harbor Light {i}', 9, 200 + 25 * i, None) for i in range(1, 8)]),
    ('Tidal', 'Tidal', 'Low Tide Orchestra', '', 'Jazz', 1995, 0, [(f'Tide Table {i}', 9, 300 + 22 * i, None) for i in range(1, 8)]),
    ('Orchard Hum', 'Orchard Hum', 'Sigur Ros', '', 'Electronic', 2011, 0, [(f'Orchard Song {i}', 9, 400 + 19 * i, None) for i in range(1, 8)]),
    ('Short Cuts', 'Short Cuts', 'Tiny Tapes', '', 'Rock', 1988, 0, [('Blip One', 7, 300, None), ('Blip Two', 7, 340, None), ('Blip Three', 7, 380, None), ('Blip Four', 7, 420, None)]),
    ('Double Set/CD1', 'Double Set', 'Cold Front', '', 'Rock', 1999, 1, [(f'Front {i}', 10, 250 + 30 * i, None) for i in range(1, 4)]),
    ('Double Set/CD2', 'Double Set', 'Cold Front', '', 'Rock', 1999, 2, [(f'Back {i}', 10, 500 + 30 * i, None) for i in range(1, 4)]),
    ('Various Voices', 'Various Voices', 'Various', 'Various Artists', 'Pop', 2005, 0, [('Anthem', 8, 330, 'Ada North'), ('Ballad', 8, 360, 'Bo South'), ('Chorus', 8, 390, 'Cy East'), ('Dirge', 8, 420, 'Di West'), ('Encore', 8, 450, 'Ada North')]),
]
# R4-06: real-world tags at their longest: a 75-character album title and long track titles (the small-landscape pass scans this library)
TLIB_LONG = os.path.join(OUTDIR, 'tour-lib-long')
LONG_TITLE = 'Lift Your Skinny Fists Like Antennas to Heaven! (Deluxe Remastered Edition)'
LONG_ALBUMS = [
    ('Long', LONG_TITLE, 'Godspeed You! Black Emperor', '', 'Rock', 2000, 0, [('Storm: Lift Yr. Skinny Fists, Like Antennas to Heaven', 4, 220, None), ('Static', 4, 260, None), ('Sleep', 4, 300, None), ('Antennas to Heaven', 4, 340, None)]),
    ('Short', 'Tidal', 'Low Tide Orchestra', '', 'Jazz', 1995, 0, [('Tide Table 1', 4, 320, None), ('Tide Table 2', 4, 360, None)]),
    ('Other', 'Orchard Hum', 'Sigur Ros', '', 'Electronic', 2011, 0, [('Orchard Song 1', 4, 420, None), ('Orchard Song 2', 4, 460, None)]),
]
def make_tour_fixtures(root=None, albums=None):
    for (folder, album, artist, aa, genre, year, disc, tracks) in (albums or ALBUMS):
        d = os.path.join(root or TLIB, folder); os.makedirs(d, exist_ok=True)
        for i, (title, sec, hz, tartist) in enumerate(tracks, 1):
            out = os.path.join(d, f'{i:02d} - {title.replace(" ", "_")}.mp3')
            if os.path.exists(out): continue
            md = ['-metadata', f'title={title}', '-metadata', f'artist={tartist or artist}', '-metadata', f'album={album}', '-metadata', f'genre={genre}', '-metadata', f'date={year}', '-metadata', f'track={i}']
            if aa: md += ['-metadata', f'album_artist={aa}']
            if disc: md += ['-metadata', f'disc={disc}']
            # real dynamics, not a steady tone: swells at a per-track rate, a beat, and one short near-silent dip at 5 s, so the disc's groove
            # has loud and quiet passages to show (a steady tone draws an even line and would hide a broken waveform). Each track starts
            # loud and never drops below a third of its level except in the dip, so the tour's "which tone is playing" reads stay clear.
            dyn = f"volume='0.4*(0.35+0.65*pow(cos(PI*t*{0.25 + (hz % 7) * 0.05:.2f}),2))*(0.45+0.55*pow(abs(cos(PI*t*2)),4))*if(between(t,5,5.3),0.05,1)':eval=frame"
            subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', f'sine=frequency={hz}:duration={sec}:sample_rate=44100', '-af', dyn, '-ac', '2', *md, '-id3v2_version', '3', '-c:a', 'libmp3lame', '-b:a', '96k', out], check=True)

# ── touch ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Touch:
    def __init__(self, page): self.cdp = page.context.new_cdp_session(page)
    def _send(self, kind, pts): self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i + 1} for i, (x, y) in enumerate(pts)]})
    def down(self, *pts): self._send('touchStart', pts)
    def move(self, *pts): self._send('touchMove', pts)
    def up(self): self._send('touchEnd', [])
    def drag(self, pts, step=0.016):
        self.down(pts[0])
        for p in pts[1:]: self.move(p); time.sleep(step)
        self.up()
    def line(self, x0, y0, x1, y1, n=12): return [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n + 1)]
    def tap(self, x, y, hold=0.06): self.down((x, y)); time.sleep(hold); self.up()
    def pinch(self, cx, cy, r0, r1, n=10):
        self.down((cx - r0, cy), (cx + r0, cy))
        for i in range(1, n + 1):
            r = r0 + (r1 - r0) * i / n; self.move((cx - r, cy), (cx + r, cy)); time.sleep(0.016)
        self.up()

APP = 'window.__rt.app()'
def center(page, sel):
    return page.evaluate("s => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; }", sel)
def stage_pt(page, x, y):
    return page.evaluate(f"""(() => {{ const t = document.querySelector('.tt-top'), g = document.getElementById('tt-topRot'); const p = t.createSVGPoint(); p.x = {x}; p.y = {y};
      const q = p.matrixTransform(g.getScreenCTM()); return [q.x, q.y]; }})()""")
def rms(page, n=6):
    v = []
    for _ in range(n): v.append(page.evaluate('window.__rms ? window.__rms() : -1')); time.sleep(0.04)
    return max(v)
def pos(page): return page.evaluate(f'(() => {{ const e = {APP}.state.engine; return e.position / e.sampleRate; }})()')
def pstate(page): return page.evaluate(f'(() => {{ const a = {APP}, p = a.stage.player; return {{ playing: p.playing, starting: p.starting, dragging: p.dragging, z: p.z, armS: p.armS, rpm: a.state.rpm, rate: a.state.engine._rate, view: a.state.view, album: a.state.albumId, T: a.state.T, fo: a.state.fingerOmega, braking: a.state.braking }}; }})()')

# ── console / network watch (the WHOLE tour) ───────────────────────────────────────────────────────────────────────────────────────────────
NOISE = ('stations/index.json', '/stations/')      # the dev server has no stations/ folder (the packs live in content/stations; the app falls back): known 404 noise
CONSOLE, NETFAIL, PAGEERR = [], [], []
def watch(page, tag):
    page.on('console', lambda m: CONSOLE.append((tag, m.type, m.text)) if m.type in ('error', 'warning') else None)
    page.on('pageerror', lambda e: PAGEERR.append((tag, str(e))))
    page.on('requestfailed', lambda r: NETFAIL.append((tag, r.url, str(r.failure))))
    page.on('response', lambda r: NETFAIL.append((tag, r.url, f'HTTP {r.status}')) if r.status >= 400 else None)

def boot(b, w, h, tag, wt_done=True, init='', dsf=2, library=False):
    ctx = b.new_context(bypass_csp=True, viewport={'width': w, 'height': h}, device_scale_factor=dsf, has_touch=True, is_mobile=True)
    i = 'window.showDirectoryPicker = undefined; try { ' + ('localStorage.setItem("runout.wtDone", "1");' if wt_done else '') + ' } catch (e) {}'
    ctx.add_init_script(i + init); ctx.add_init_script(BUS_HOOK); ctx.add_init_script(FAKE_SPEECH)
    page = ctx.new_page(); watch(page, tag); stub_lrclib(page); stub_radio_browser(page); LAST_PAGE[:] = [page]
    t0 = time.time(); page.goto(URL)
    page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent) && window.__rt && window.runoutDeviceMode')
    return ctx, page, time.time() - t0


# LRCLIB (the online lyrics lookup) is stood in for: the tour never depends on the internet, and every song gets the same short synced lyric,
# so the Lyrics sheet and Karaoke have something to show. /api/search answers empty, /api/get answers one hit.
LRC_DEMO = '[00:00.00] Turn the record over\n[00:02.00] Let the needle find the groove\n[00:04.00] Every line a little louder\n[00:06.00] Every turn a little true\n[00:08.00] '
def stub_lrclib(page):
    def handle(route):
        url = route.request.url
        if '/api/search' in url: return route.fulfill(status=200, content_type='application/json', body='[]')
        return route.fulfill(status=200, content_type='application/json', body=json.dumps({ 'id': 1, 'trackName': 'demo', 'artistName': 'demo', 'albumName': 'demo', 'duration': 9, 'instrumental': False, 'plainLyrics': '', 'syncedLyrics': LRC_DEMO }))
    page.route('https://lrclib.net/**', handle)

# the station directory (radio-browser.info) is stood in for too: the tour never depends on the internet, and the results are the same each run
RB_STATIONS = [{'stationuuid': f'tour-{i}', 'name': n, 'url_resolved': f'https://example.invalid/stream{i}', 'url': f'https://example.invalid/stream{i}', 'country': c,
                'countrycode': cc, 'codec': 'MP3', 'bitrate': 128, 'tags': t, 'votes': 100 - i, 'lastcheckok': 1, 'favicon': '', 'homepage': ''}
               for i, (n, c, cc, t) in enumerate([('KJAZZ 88.1', 'United States', 'US', 'jazz,bebop'), ('Radio Swiss Jazz', 'Switzerland', 'CH', 'jazz,swing'),
                                                  ('Jazz Lounge', 'France', 'FR', 'jazz,lounge,smooth jazz')])]
def stub_radio_browser(page):
    from urllib.parse import urlparse, parse_qs
    def handle(route):
        u = route.request.url
        if '/json/servers' in u: body = [{'name': 'de1.api.radio-browser.info'}]
        elif '/json/stations/search' in u:
            q = parse_qs(urlparse(u).query); terms = ' '.join(q.get('name', []) + q.get('tag', [])).lower().split()
            body = [x for x in RB_STATIONS if terms and all(t in (x['name'] + ' ' + x['tags']).lower() for t in terms)]
        else: body = []
        return route.fulfill(status=200, content_type='application/json', body=json.dumps(body), headers={'access-control-allow-origin': '*'})
    page.route(re.compile(r'^https://[^/]*\.radio-browser\.info/'), handle)

# every station result's own Play key (`.rr-play`, or a control named Play / Stop in the row, or the row itself when the row is the button):
# visible and at least 44 x 44 px. Not the first button in the row (that was the favourite star).
PLAY_KEYS_JS = r"""(sel) => {
  const rows = [...document.querySelectorAll(sel)].filter((r) => r.getClientRects().length);
  const name = (b) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
  const out = { rows: rows.length, bad: [], sample: null };
  for (const r of rows) {
    let b = r.querySelector('.rr-play, [data-part="play"], [data-act="play"]')
      || [...r.querySelectorAll('button, [role=button]')].find((x) => /^(play|stop|pause|listen)\b/i.test(name(x)));
    if (!b && r.matches('button, [role=button], [role=option]')) b = r;
    if (!b) { out.bad.push([name(r).slice(0, 30), 'no Play key']); continue; }
    const q = b.getBoundingClientRect(), s = getComputedStyle(b);
    const info = [Math.round(q.width), Math.round(q.height), name(b).slice(0, 24), (b.getAttribute('class') || '').split(' ')[0]];
    if (!out.sample) out.sample = info;
    if (!(q.width >= 43.5 && q.height >= 43.5 && s.visibility === 'visible' && s.display !== 'none' && +s.opacity > 0.1)) out.bad.push(info);
  }
  return out;
}"""

# R7-03: the card file's index tabs. Each tab is checked against the art of every card behind it (a card in front covers the tab, so it
# cannot be covered by it), inset 4 px for the 3D boxes' slant; the deepest card's art stands inside the file, under the view switch.
CARD_TABS_JS = r"""() => {
  const f = document.querySelector('#pageAlbums .rbin-file'); if (!f) return null;
  const R = (e) => e.getBoundingClientRect(), cut = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const cards = [...f.querySelectorAll('.rbin-sl')].filter((c) => c.style.display !== 'none' && c.style.visibility !== 'hidden' && !(c.style.opacity !== '' && +c.style.opacity < 0.05) && c.style.pointerEvents !== 'none');
  const name = (c) => (c.getAttribute('aria-label') || '').slice(0, 16), bad = [], fr = R(f);
  const head = Math.max(0, ...[...document.querySelectorAll('#pageAlbums > .page-head, #pageAlbums > .vswitch-row')].filter((e) => e.getClientRects().length).map((e) => R(e).bottom));
  for (const a of cards) {
    const t = a.querySelector('.rbin-tab'); if (!t) { if (!/^(same-letter|none)$/.test(a.dataset.tab || '')) bad.push([name(a), 'no tab']); continue; }
    const tr = R(t);
    if (tr.left < 0 || tr.right > innerWidth || tr.top < head - 1) bad.push([name(a), 'tab off the file', Math.round(tr.left), Math.round(tr.right), Math.round(tr.top)]);
    for (const b of cards) {
      if (b === a || +b.style.zIndex > +a.style.zIndex) continue;
      const a0 = R(b.querySelector('.rbin-art')), ar = { left: a0.left + 4, right: a0.right - 4, top: a0.top + 4, bottom: a0.bottom - 4 };
      if (cut(tr, ar) > 0) bad.push([name(a) + ' tab', 'on', name(b), Math.round(cut(tr, ar))]);
    }
    const ar = R(a.querySelector('.rbin-art'));
    if (ar.top < Math.max(fr.top, head) - 1) bad.push([name(a), 'stands under the view switch', Math.round(ar.top), Math.round(head)]);
  }
  return { n: cards.length, bad, cap: (document.querySelector('.rbin-cap-t') || {}).textContent };
}"""

def open_menu(page):
    """Open the menu with the real UI. A browse screen (Songs, Mixtapes, Radio, the records carousel) puts Back to the stacks where the
    menu key was (round 1), so from there Back goes home first and the Library page's menu key opens the drawer."""
    if not page.locator('.page:not([hidden]) > .page-head > .hamburger').is_visible():
        page.click('.page:not([hidden]) > .page-head > .page-back')
        page.wait_for_function('document.querySelector(".page:not([hidden])").dataset.section === "library"'); page.wait_for_timeout(400)
    page.click('.page:not([hidden]) > .page-head > .hamburger')

def drawer_to(page, sec):
    if page.evaluate('document.querySelector(".page:not([hidden])").dataset.section') == sec: return
    open_menu(page); page.click(f'.drawer-item[data-section="{sec}"]')
    page.wait_for_function('s => { const p = document.querySelector(`.page[data-section="${s}"]`); return p && !p.hidden }', arg=sec)
    time.sleep(0.6)

def scan_chip(page):
    """Scan the generated folder through the library's one Scan key: the empty state's "Scan my music" while the library is empty (R2-14),
    else the toolbar's Scan chip (the folder-input fallback: no File System Access here)."""
    key = '#emptyRecords .er-scan' if page.evaluate("(() => { const e = document.getElementById('emptyRecords'); return !!e && !e.hidden; })()") else '.tl-scan'
    if key != '.tl-scan': page.locator(key).scroll_into_view_if_needed()
    with page.expect_file_chooser() as fc: page.click(key)
    fc.value.set_files(TLIB)
    page.wait_for_function(f'{APP}.albums.length >= 7 && {APP}.albums.every(a => !a.builtin)', timeout=40000)
    page.wait_for_timeout(1500)
    # a scan started inside Records ends in Records (R4-20); one started elsewhere with nothing playing lands on the stacks (the Library home,
    # main.js announceLibrary), where the Records stack opens the carousel
    landed = page.evaluate(f'(() => ({{ section: {APP}.shell().current, z: {APP}.stage.player.z, focus: {APP}.tlib.getFocus(), playing: {APP}.stage.player.playing }}))()')
    if landed['section'] == 'library': open_records(page)
    return landed

# R2-14: the empty Records library offers ONE way to scan and the demo second, and nothing in it is cut off by the screen's edge
EMPTY_JS = """() => { const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]');
  const scans = ['.tl-scan', '.tl-hint', '#emptyRecords .er-scan'].map((q) => document.querySelector('#pageAlbums ' + q)).filter(vis);
  const box = document.getElementById('emptyRecords');
  const keys = [...document.querySelectorAll('#pageAlbums .tl-lib button')].filter(vis);
  const sc = document.querySelector('#pageAlbums .tl-scroll');
  const clipped = keys.filter((b) => { const r = b.getBoundingClientRect(); return r.bottom > innerHeight + 1 && !(sc && sc.scrollHeight > sc.clientHeight + 1); }).map((b) => b.className);
  return { scans: scans.map((e) => e.className || e.id), card: vis(box), primary: !!box && vis(box.querySelector('.er-scan')) && box.querySelector('.er-scan').classList.contains('primary'),
    demo: !!box && vis(box.querySelector('.er-demo')) ? box.querySelector('.er-demo').textContent : '', words: box ? box.querySelector('.er-body').textContent : '', clipped }; }"""
def check_empty_records(page, tag):
    e = page.evaluate(EMPTY_JS)
    check(e['card'] and len(e['scans']) == 1 and e['primary'], f'{tag}: the empty Records library has one primary Scan key and no second scan link or chip ({e["scans"]})')
    check(e['demo'] == 'Try the demo record' and 'records' in e['words'], f'{tag}: it says what Runout does with your music and offers the demo second ({e["demo"]!r})')
    check(not e['clipped'], f'{tag}: no key of the empty library is cut off by the bottom edge without a way to scroll to it ({e["clipped"]})')
    for k in ('#emptyRecords .er-scan', '#emptyRecords .er-demo'):
        page.locator(k).scroll_into_view_if_needed(); page.wait_for_timeout(150)
        r = page.evaluate("k => { const r = document.querySelector(k).getBoundingClientRect(); return [r.top, r.bottom]; }", k)
        check(r[0] >= 0 and r[1] <= page.viewport_size['height'] + 1, f'{tag}: {k.split()[-1]} can be brought fully on screen ({r[0]:.0f}-{r[1]:.0f})')
    page.evaluate("document.querySelector('#pageAlbums .tl-scroll') && (document.querySelector('#pageAlbums .tl-scroll').scrollTop = 0)")

# R2-05: what of the turntable a screen reader or the Tab key can reach while the records library covers it
STAGE_EXPOSED_JS = """() => { const host = document.getElementById('ttStage'); const lib = host && host.querySelector('.tt-lib');
  const F = 'button, [tabindex]:not([tabindex="-1"]), [role="slider"], [role="button"], a[href], input, select, textarea';
  const out = [];
  for (const e of host ? host.querySelectorAll(F) : []) {
    if (lib && lib.contains(e)) continue;
    if (e.closest('[inert], [aria-hidden="true"]')) continue;
    if (!e.getClientRects().length && !e.classList.contains('tt-sr')) continue;
    out.push(e.getAttribute('aria-label') || e.id || e.className.baseVal || e.className || e.tagName);
  }
  const cd = document.getElementById('cdView');
  if (cd && !cd.closest('[inert]') && !cd.inert && getComputedStyle(cd).display !== 'none') for (const e of cd.querySelectorAll('button')) if (e.getClientRects().length) out.push('cd:' + (e.getAttribute('aria-label') || e.textContent));
  return out; }"""
def tab_walk_stage(page, n=40):
    """Tab from the top of the page; the focus stops that land on the turntable's own keys while the library covers it (R2-05)."""
    page.evaluate("document.activeElement && document.activeElement.blur && document.activeElement.blur()")
    bad = []
    for _ in range(n):
        page.keyboard.press('Tab')
        d = page.evaluate("""() => { const a = document.activeElement, host = document.getElementById('ttStage'); if (!a || !host) return null;
          const lib = host.querySelector('.tt-lib'); const inStage = host.contains(a) && !(lib && lib.contains(a)); const cd = document.getElementById('cdView');
          return (inStage || (cd && cd.contains(a))) ? (a.getAttribute('aria-label') || a.id || 'stage control') : null; }""")
        if d: bad.append(d)
    return bad

def open_records(page):
    """From the Library home (the stacks): the Records stack opens the records carousel."""
    page.click('#pageLibrary .stk[data-section="albums"]')
    page.wait_for_function(f"{APP}.shell().current === 'albums' && {APP}.stage.zoom > 0.5", timeout=5000); page.wait_for_timeout(900)

# the app's one pop-up note (src/ui/toast.js): #rtToast, its text in .rt-toast-msg. Notes queue one at a time, so a caller that wants a
# particular note passes a pattern and waits for it to come round; with none, the first note that shows is returned.
NOTE_JS = """(re) => { const e = document.getElementById('rtToast'); const m = e && !e.hidden && e.querySelector('.rt-toast-msg');
  const ed = [...document.querySelectorAll('.ed .pk-status.note, .ed .tk-note.note')].map((n) => n.textContent.trim()).filter(Boolean);
  const all = [m ? m.textContent.trim() : '', ...ed].filter(Boolean);   // the mixtape editor shows its notes in its own status line
  return all.find((t) => !re || new RegExp(re, 'i').test(t)) || ''; }"""
def open_sleeve(page):
    """Turn the centre album's sleeve over to its printed back (the tracklist) with its named key, unless it already is."""
    if not page.evaluate(f'{APP}.tlib.isSleeveOpen()'):
        page.locator('.tl-flip').tap(); page.wait_for_timeout(600)
    return page.locator('.tl-back .tl-trk')

def note_text(page, pattern=None, timeout=12000):
    try: return page.wait_for_function(NOTE_JS, arg=pattern, timeout=timeout).json_value()
    except Exception: return page.evaluate(NOTE_JS, None) or ''

# the light / dark capsule (Settings > Appearance, src/settings/controls.js themeSwitch): its data-v names the theme on show, so a press
# on it turns to the other one. 'light' or 'dark' (Dark gives the Dark ground setting: Soft or OLED black).
def set_theme(page, want):
    other = 'dark' if want == 'light' else 'light'
    sel = f'[data-part="theme-sky"][data-v="{other}"]'
    if page.locator(sel).count(): page.click(sel)

# R7: no tape spine shows an ellipsis ("Short Cuts / Tiny Ta…"). The spine's text is measured with its tilt taken off, to the fraction of a
# pixel (scrollWidth / clientWidth are whole pixels, and a fraction of a pixel over is enough for the ellipsis to show)
SPINES_JS = """() => [...document.querySelectorAll('.page:not([hidden]) .cj-name')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map((e) => {
  const tr = e.style.transform; e.style.transform = 'none'; const cs = getComputedStyle(e);
  const avail = e.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const rg = document.createRange(); rg.selectNodeContents(e); const tw = rg.getBoundingClientRect().width;
  e.style.transform = tr; return { t: e.textContent, over: Math.round((tw - avail) * 100) / 100, fs: cs.fontSize }; }).filter((x) => x.over > 0.01)"""
def check_spines(page, tag, where):
    bad = page.evaluate(SPINES_JS)
    check(not bad, f'{tag}: {where}: every tape spine is written whole or shortened by words, never cut with an ellipsis ({bad[:3]}) (R7)')

def open_tape(page, name):
    """The Mixtapes Stack is a crate: a tap on the popped tape plays it, a tap on another brings it up first (tapped where no other case covers it)."""
    sel = f'#pageMixtapes .tc-case[aria-label^="Mixtape: {name}"]'
    for _ in range(3):
        if page.locator('.tp:not(.hidden)').count(): break
        if page.locator(sel + '.popped').count(): page.locator(sel + '.popped').first.tap()
        else:
            xy = page.evaluate("""(s) => { const c = document.querySelector(s); if (!c) return null; const r = c.getBoundingClientRect();
              for (let y = r.top + 4; y < r.bottom; y += 6) for (let x = r.left + 4; x < r.right; x += 6) { const e = document.elementFromPoint(x, y); if (e && c.contains(e)) return [x, y]; } return null; }""", sel)
            if xy: page.touchscreen.tap(xy[0], xy[1])
        page.wait_for_timeout(700)
    page.wait_for_selector('.tp:not(.hidden)')

def zoom_to_library(page, T, w, h):
    T.pinch(w / 2, h / 2, 90, 20); page.wait_for_timeout(1300)
    return pstate(page)['z']

# the Radio tab is a tuner (src/radio/tuner.js): one band of stations, one Play key under the needle, Stop beside it while a show is on air.
# A station is tuned by its key ('canned|<id>', 'ai|you', ...) through the tuner itself, or by a preset key, then Play starts it.
def radio_ready(page):
    drawer_to(page, 'radio')
    page.wait_for_function(f'{APP}.radio() && {APP}.radio().tuner && document.querySelectorAll(".tuner .tn-st").length >= 6', timeout=10000)
def radio_tune(page, key):
    ok = page.evaluate(f"(k) => {APP}.radio().tuner.tuneTo(k, {{ animate: false }})", key); page.wait_for_timeout(300)
    return ok
def radio_stop(page):
    """Stop whatever is on air with the set's Stop key: a pre-written show signs off at the first press and stops at the second."""
    for _ in range(2):
        if page.evaluate(f'!{APP}.radio() || !{APP}.radio().station') or page.locator('.radio-stop:visible').count() == 0: break
        page.click('.radio-stop'); page.wait_for_timeout(600)

LAST_PAGE = []      # the page of the phase that is running (boot sets it): a failed step leaves it on a clean screen for the next one
def step(name, fn):
    try: fn()
    except Exception as e:
        msg = f'STEP "{name}" raised {type(e).__name__}: {str(e)[:700]}'
        check(False, msg)
        # one failure must not fail every later step too: close whatever the failed step left open (search, a sheet, an editor)
        if LAST_PAGE:
            try:
                for _ in range(3): LAST_PAGE[-1].keyboard.press('Escape'); LAST_PAGE[-1].wait_for_timeout(250)
            except Exception: pass

METRICS = {}

# ── the screen audit: run on EVERY screenshot, at every size ─────────────────────────────────────────────────────────────────────────────
# A green tour has to mean "presentation-ready", so each screenshot is also checked for the kinds of problem a strict review finds by eye:
#   overflow  a button, tab, chip, label or heading whose text is clipped, ellipsised, runs out of its box, or breaks inside a word
#   toast     a pop-up note (#rtToast, any *toast* / *snack*, a floating role=status / alert) over a control, or over another note
#   contrast  visible text below 4.5:1 (3:1 for 24 px, or 18.66 px bold) against the first opaque backdrop under it (text over a picture,
#             canvas or svg is not judged: counted as "unknown backdrop")
#   hue       an aria-checked / aria-pressed / selected-tab group whose chosen and unchosen options differ only in colour (no background
#             luminance step of 3:1, border, weight step of 300, underline, ring or marker): it must survive greyscale
#   target    a visible control smaller than 44 x 44 CSS px (a hit area that reaches past the drawn control counts; inline text links are exempt)
#   search    on every section (no dialog, walkthrough, lock or always-on display up; the lyrics sheet and the cassette player count as sections)
#             the round search key is visible bottom-right, at least 44 px, and not covered
# Every failure names the element and its text. The run fails on any of them (summary per check at the end).
AUDIT_JS = r'''(opts) => {
  // ── pure helpers (no DOM): colour, contrast, words, cues. {selftest: true} returns them for the node unit test ──
  opts = opts || {};
  const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;
  const SRGB = /^color\(\s*srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i;
  const HEX = /^#([0-9a-f]{3,8})$/i;
  const colorCache = new Map();
  let canvasCtx = null;
  const alphaOf = (s) => (s == null ? 1 : String(s).endsWith('%') ? parseFloat(s) / 100 : parseFloat(s));
  function parseColor(str) {
    if (!str) return null;
    str = String(str).trim();
    if (colorCache.has(str)) return colorCache.get(str);
    let v = null, m;
    if (/^transparent$/i.test(str)) v = [0, 0, 0, 0];
    else if ((m = RGB.exec(str))) v = [+m[1], +m[2], +m[3], alphaOf(m[4])];
    else if ((m = SRGB.exec(str))) v = [m[1] * 255, m[2] * 255, m[3] * 255, alphaOf(m[4])];
    else if ((m = HEX.exec(str)) && [3, 4, 6, 8].includes(m[1].length)) {
      let h = m[1]; if (h.length <= 4) h = [...h].map((c) => c + c).join('');
      v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    } else if (typeof document !== 'undefined') {           // oklch(), lab(), color-mix() results ...: let the browser resolve it
      if (!canvasCtx) { const c = document.createElement('canvas'); c.width = c.height = 1; canvasCtx = c.getContext('2d', { willReadFrequently: true }); }
      const x = canvasCtx; x.clearRect(0, 0, 1, 1); x.fillStyle = 'rgba(0, 0, 0, 0)'; x.fillStyle = str; x.fillRect(0, 0, 1, 1);
      const d = x.getImageData(0, 0, 1, 1).data; v = [d[0], d[1], d[2], d[3] / 255];
    }
    if (v) v = v.map((n, i) => (i < 3 ? Math.max(0, Math.min(255, n)) : Math.max(0, Math.min(1, isNaN(n) ? 1 : n))));
    colorCache.set(str, v);
    return v;
  }
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const over = (t, b) => { const a = t[3]; return [t[0] * a + b[0] * (1 - a), t[1] * a + b[1] * (1 - a), t[2] * a + b[2] * (1 - a), 1]; };
  const hex = (c) => '#' + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  function extremes(list) {                                // worst-case contrast only needs the darkest and the lightest backdrop
    if (list.length <= 1) return list;
    let lo = list[0], hi = list[0];
    for (const c of list) { if (lum(c) < lum(lo)) lo = c; if (lum(c) > lum(hi)) hi = c; }
    return lo === hi ? [lo] : [lo, hi];
  }
  const gradientStops = (img) => String(img).match(/(rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|lab\([^)]*\)|lch\([^)]*\)|hsla?\([^)]*\)|#[0-9a-f]{3,8}\b|\btransparent\b)/gi) || [];
  // layers: top first, each a list of candidate colours (a gradient is its stops); base: what shows under the last layer
  function composite(layers, base) {
    let cands = [base || [255, 255, 255, 1]];
    for (let i = layers.length - 1; i >= 0; i--) { const next = []; for (const c of layers[i]) for (const b of cands) next.push(over(c, b)); cands = extremes(next); }
    return cands;
  }
  function worstContrast(text, cands) {
    let worst = Infinity, at = null;
    for (const b of cands) { const r = ratio(over(text, b), b); if (r < worst) { worst = r; at = b; } }
    return { ratio: worst, bg: at };
  }
  const isLarge = (px, weight) => px >= 23.99 || (px >= 18.66 && weight >= 700);     // WCAG: 18 pt, or 14 pt bold
  const needs = (px, weight) => (isLarge(px, weight) ? 3 : 4.5);
  function tokens(text) {                                   // words; hyphens, slashes and dots between words are legal break points
    const out = [], r = /[^\s\-\u00AD\u2010-\u2015\/·|]+/g; let m;
    while ((m = r.exec(text))) if (m[0].length >= 2) out.push([m.index, m.index + m[0].length, m[0]]);
    return out;
  }
  function lineCount(tops, fontPx) { const ls = []; for (const t of tops) if (!ls.some((x) => Math.abs(x - t) < fontPx * 0.5)) ls.push(t); return ls.length; }
  // chosen vs unchosen: a cue that survives greyscale. a, b: { bg, border: {visible, width, color}, weight, italic, deco, ring, marks }
  function cueDiff(a, b) {
    const cues = [];
    if (a.bg && b.bg && ratio(a.bg, b.bg) >= 3) cues.push('background');
    if (a.border.visible !== b.border.visible || Math.abs(a.border.width - b.border.width) >= 1
        || (a.border.visible && b.border.visible && a.border.color && b.border.color && ratio(a.border.color, b.border.color) >= 3)) cues.push('border');
    if (Math.abs(a.weight - b.weight) >= 300) cues.push('weight');
    if (a.italic !== b.italic) cues.push('italic');
    if (a.deco !== b.deco) cues.push('underline');
    if (a.ring !== b.ring) cues.push('ring');
    if (a.marks !== b.marks) cues.push('marker');
    if (a.shapes && b.shapes) {                              // svg keys: their shapes' fills and strokes, in order
      for (let i = 0; i < Math.min(a.shapes.length, b.shapes.length); i++) {
        const [fa, sa] = a.shapes[i], [fb, sb] = b.shapes[i];
        if (fa && fb && ratio(fa, fb) >= 3 && !cues.includes('background')) cues.push('background');
        if (Math.abs(sa - sb) >= 1 && !cues.includes('border')) cues.push('border');
      }
    }
    return cues;
  }
  function roundKey(w, h, radiusCss) {
    if (Math.abs(w - h) > 2) return false;
    const rad = String(radiusCss || '0').split(' ')[0];
    const v = rad.endsWith('%') ? parseFloat(rad) / 100 * w : parseFloat(rad);
    return v >= w / 2 - 1.5;
  }
  const PURE = { parseColor, lum, ratio, over, hex, extremes, gradientStops, composite, worstContrast, isLarge, needs, tokens, lineCount, cueDiff, roundKey };
  if (opts.selftest) return PURE;

  // ── the page ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const W = innerWidth, H = innerHeight, MIN = 44, TOL = 0.5;
  const csCache = new Map(), opCache = new Map();
  const cs = (e) => { let s = csCache.get(e); if (!s) { s = getComputedStyle(e); csCache.set(e, s); } return s; };
  const cls = (e) => (e.getAttribute && e.getAttribute('class')) || '';
  const MEDIA = (e) => /^(IMG|CANVAS|VIDEO|PICTURE|IFRAME|OBJECT|EMBED)$/.test(e.tagName) || (typeof SVGElement !== 'undefined' && e instanceof SVGElement);
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  function accName(e) {
    const l = e.getAttribute('aria-label'); if (l) return l.trim();
    const lb = e.getAttribute('aria-labelledby');
    if (lb) { const t = lb.split(/\s+/).map((id) => (document.getElementById(id) || {}).textContent || '').join(' ').trim(); if (t) return t; }
    return (e.textContent || '').trim() || e.getAttribute('title') || e.getAttribute('alt') || '';
  }
  function desc(e) {
    const c = cls(e).split(/\s+/).filter(Boolean).slice(0, 2).map((x) => '.' + x).join('');
    const dp = e.getAttribute('data-part'), role = e.getAttribute('role');
    return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + c + (dp ? `[data-part=${dp}]` : '') + (role && !/^(presentation|none)$/.test(role) ? `[role=${role}]` : '');
  }
  const effOpacity = (e) => {
    if (!e || e.nodeType !== 1) return 1;
    if (opCache.has(e)) return opCache.get(e);
    const v = (parseFloat(cs(e).opacity) || 0) * effOpacity(e.parentElement); opCache.set(e, v); return v;
  };
  // the part of rect r that is on screen and not cut away by an ancestor that clips (from `start` up)
  function vclip(start, r) {
    if (!r || r.width < 1 || r.height < 1) return null;
    let x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(W, r.right), y1 = Math.min(H, r.bottom);
    for (let p = start; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = cs(p);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
        const q = p.getBoundingClientRect();
        if (s.overflowX !== 'visible') { x0 = Math.max(x0, q.left); x1 = Math.min(x1, q.right); }
        if (s.overflowY !== 'visible') { y0 = Math.max(y0, q.top); y1 = Math.min(y1, q.bottom); }
      }
      if (s.position === 'fixed') break;
    }
    return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 } : null;
  }
  const vrect = (e) => vclip(cs(e).position === 'fixed' ? null : e.parentElement, e.getBoundingClientRect());
  function shown(e) {
    if (!e || !e.isConnected) return false;
    if (e.checkVisibility && !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const s = cs(e);
    if (s.visibility !== 'visible' || s.display === 'none' || effOpacity(e) < 0.1) return false;
    return !!vrect(e);
  }
  const hitAnc = (e) => { for (let p = e; p; p = p.parentElement) if (cs(p).pointerEvents !== 'none') return p; return document.documentElement; };
  // something unrelated and opaque (or a picture) is painted over point (x, y) of e
  function occluded(e, x, y, ignore) {
    if (x < 0 || y < 0 || x >= W || y >= H) return true;
    const A = hitAnc(e);
    let st = []; try { st = document.elementsFromPoint(x, y); } catch (err) { return false; }
    for (const s of st) {
      if (s === A || A.contains(s) || s.contains(A)) return false;
      if (ignore && ignore.some((t) => t === s || t.contains(s))) continue;
      if (MEDIA(s)) return true;
      const ss = cs(s), bg = parseColor(ss.backgroundColor);
      if ((bg && bg[3] >= 0.4) || /url\(|gradient/.test(ss.backgroundImage)) return true;
    }
    return false;
  }
  function hitsSelf(e, x, y) {
    x = Math.min(W - 1, Math.max(0, x)); y = Math.min(H - 1, Math.max(0, y));
    const h = document.elementFromPoint(x, y); return !!h && (h === e || e.contains(h));
  }
  // a picture the browser's hit test cannot see: an svg, canvas or image drawn with pointer-events: none (a dial's face, a disc) is left out
  // of elementsFromPoint, so text drawn over it would be judged against the page under it (R5-19: the Songs dial's spoke names in
  // landscape). One that holds the point, is not the text's own and has no opaque box between it and the text makes the backdrop unknown.
  let passiveMedia = null;
  function passiveMediaUnder(el, x, y, chain) {
    if (!passiveMedia) passiveMedia = [...document.querySelectorAll('svg, canvas, img, video')].filter((m) => !(m.parentElement && m.parentElement.closest('svg'))
      && cs(m).pointerEvents === 'none' && cs(m).visibility === 'visible' && effOpacity(m) > 0.1 && m.getClientRects().length);
    for (const m of passiveMedia) {
      if (m.contains(el) || el.contains(m)) continue;
      const q = m.getBoundingClientRect(); if (x < q.left || x > q.right || y < q.top || y > q.bottom || q.width * q.height < 400) continue;
      let opaque = false;
      for (const e of chain) { if (e.contains(m)) break; const bg = parseColor(cs(e).backgroundColor); if ((bg && bg[3] >= 0.99) || /url\(|gradient/.test(cs(e).backgroundImage)) { opaque = true; break; } }
      if (!opaque) return m.tagName.toLowerCase() + ' (not hit-tested)';
    }
    return null;
  }
  // the backdrop under point (x, y) of element el: its own background, its ancestors' and whatever else the browser paints under it there,
  // down to the first opaque one. { cands } (darkest / lightest possibility) or { unknown } (a picture, canvas or svg is under the text)
  function backdrop(el, x, y, useStack) {
    const chain = []; for (let e = el; e; e = e.parentElement) chain.push(e);
    const chainSet = new Set(chain), L = [];
    let ai = 0, passed = false;
    if (useStack) {
      let st = []; try { st = document.elementsFromPoint(x, y); } catch (err) { st = []; }
      for (const s of st) {
        if (chainSet.has(s)) { const j = chain.indexOf(s); if (j >= ai) { for (let k = ai; k <= j; k++) L.push([chain[k], true]); ai = j + 1; } passed = true; continue; }
        if (el.contains(s) || !passed) continue;     // the text's own children; or above it (occlusion is checked on its own)
        L.push([s, false]);
      }
    }
    for (let k = ai; k < chain.length; k++) L.push([chain[k], true]);
    if (useStack) { const pm = passiveMediaUnder(el, x, y, chain); if (pm) return { unknown: pm }; }
    const layers = [];
    for (const [e, anc] of L) {
      if (MEDIA(e)) return { unknown: e.tagName.toLowerCase() };
      const root = e === document.documentElement || e === document.body;
      if (anc && !root) { const q = e.getBoundingClientRect(); if (x < q.left - 0.5 || x > q.right + 0.5 || y < q.top - 0.5 || y > q.bottom + 0.5) continue; }
      const s = cs(e), img = s.backgroundImage, here = [];
      if (img && img !== 'none') {
        if (/url\(/.test(img)) return { unknown: 'background image' };
        const stops = gradientStops(img).map(parseColor);
        if (!stops.length || stops.some((c) => !c)) return { unknown: 'gradient' };
        here.push(stops);
      }
      const bg = parseColor(s.backgroundColor);
      if (bg && bg[3] > 0.004) here.push([bg]);
      const op = anc ? 1 : effOpacity(e);
      for (const l of here) layers.push(op < 0.999 ? l.map((c) => [c[0], c[1], c[2], c[3] * op]) : l);
      if (here.some((l) => l.every((c) => c[3] * op >= 0.99))) break;
    }
    return { cands: composite(layers, CANVAS) };
  }

  const CANVAS = /^\s*dark\s*$/.test(cs(document.documentElement).colorScheme || '') ? [18, 18, 18, 1] : [255, 255, 255, 1];
  const issues = { overflow: [], toast: [], contrast: [], hue: [], target: [], search: [] };
  const stats = { text: 0, unknownBackdrop: 0, controls: 0 };
  const CTRL = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=slider], [role=spinbutton], [role=combobox], [role=searchbox], [tabindex]:not([tabindex="-1"])';
  const PLAYER_SHEETS = '.ly-ov, .tp, [data-part~="player"]';       // players count as sections even though they are dialogs: they get the search key too

  // the search key: a visible control named "Search"; which one counts as THE round key bottom-right
  function searchKeys() {
    return [...document.querySelectorAll('button, [role=button], a[href]')].filter((e) => /\bsearch\b/i.test(accName(e)) && shown(e)).map((e) => {
      const r = e.getBoundingClientRect(), first = e.firstElementChild;
      const round = roundKey(r.width, r.height, cs(e).borderTopLeftRadius) || (!!first && (() => { const q = first.getBoundingClientRect(); return q.width >= r.width - 4 && roundKey(q.width, q.height, cs(first).borderTopLeftRadius); })());
      const corner = W - r.right <= 32 && r.right <= W + 0.5 && r.bottom <= H + 0.5 && r.top >= H * 0.5;
      const big = r.width >= MIN - TOL && r.height >= MIN - TOL;
      const clear = hitsSelf(e, r.left + r.width / 2, r.top + r.height / 2);
      return { e, ok: round && corner && big && clear, info: `${desc(e)} ${Math.round(r.width)}x${Math.round(r.height)} at (${Math.round(r.left)},${Math.round(r.top)})${round ? '' : ' not round'}${corner ? '' : ' not bottom-right'}${big ? '' : ' < 44 px'}${clear ? '' : ' covered'}` };
    });
  }
  if (opts.find === 'searchKey') { const k = searchKeys(); const g = k.find((x) => x.ok); return { ok: !!g, keys: k.map((x) => x.info) }; }
  if (opts.find === 'openSearch') {
    const k = searchKeys(); const g = (k.find((x) => x.ok) || k.find((x) => x.e.closest('.page:not([hidden])')) || k[0]);
    if (!g) return null; const r = g.e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];
  }

  // scope: the topmost open modal (and any toast), else the whole page
  const modals = [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].filter(shown);
  let modal = null;
  for (const m of modals) { const v = vrect(m); if (v && hitsSelf(m, v.cx, v.cy)) modal = m; }
  if (!modal && modals.length) modal = modals[modals.length - 1];
  const TOAST = '#rtToast, [class*="toast"], [class*="snack"], [role=status], [role=alert]';
  let toasts = [...document.querySelectorAll(TOAST)].filter((t) => shown(t) && /\S/.test(t.textContent || '')
    && (t.id === 'rtToast' || /toast|snack/i.test(cls(t)) || ['fixed', 'absolute', 'sticky'].includes(cs(t).position)))
    .filter((t) => { const r = t.getBoundingClientRect(); return r.width >= 8 && r.height >= 8; });
  const painted = (t) => { const s = cs(t), bg = parseColor(s.backgroundColor); return (bg && bg[3] > 0.1) || (s.backgroundImage && s.backgroundImage !== 'none') || parseFloat(s.borderTopWidth) > 0 || (s.boxShadow && s.boxShadow !== 'none'); };
  toasts = toasts.filter((t) => !toasts.some((o) => o !== t && t.contains(o) && painted(o)) && !(!painted(t) && toasts.some((o) => o !== t && o.contains(t))));
  const roots = modal ? [modal, ...toasts.filter((t) => !modal.contains(t))] : [document.body];
  const inScope = (e) => roots.some((r) => r === e || r.contains(e));
  const all = (sel) => { const s = new Set(); for (const r of roots) { if (r.matches && r.matches(sel)) s.add(r); r.querySelectorAll(sel).forEach((e) => s.add(e)); } return [...s]; };

  // 1. text overflow: a control, tab, chip, label or heading whose words are clipped, ellipsised, run out of it, or broken inside a word
  const OVF = 'button, a[href], label, legend, summary, h1, h2, h3, h4, h5, h6, th, [role=button], [role=tab], [role=radio], [role=checkbox], [role=switch], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=link], [role=heading], [class*="chip"], [class*="pill"], [data-part*="chip"], [data-part*="label"]';
  const ownText = (e) => [...e.childNodes].filter((n) => n.nodeType === 3 && /\S/.test(n.data));
  const seenH = new Set();
  for (const c of all(OVF)) {
    if (MEDIA(c) || c.closest('svg') || !shown(c)) continue;
    const v = vrect(c); if (!v || occluded(c, v.cx, v.cy)) continue;
    const box = c.getBoundingClientRect();
    for (const h of [c, ...c.querySelectorAll('*')]) {
      if (seenH.has(h) || MEDIA(h) || h.closest('svg') || (h !== c && h.closest(OVF) !== c)) continue;
      const tn = ownText(h); if (!tn.length) continue;
      seenH.add(h);
      if (h !== c && !shown(h)) continue;
      const s = cs(h), px = parseFloat(s.fontSize) || 14, label = clip(h.textContent, 40), where = `"${label}" ${desc(h)}` + (h === c ? '' : ` in ${desc(c)}`);
      if (s.display !== 'inline' && s.display !== 'contents') {
        if ((/hidden|clip/.test(s.overflowX) || s.textOverflow === 'ellipsis') && h.clientWidth > 2 && h.scrollWidth > h.clientWidth + 1) {
          issues.overflow.push(`${where}: text clipped${s.textOverflow === 'ellipsis' ? ' with an ellipsis' : ''} (needs ${h.scrollWidth} px, has ${h.clientWidth} px)`); continue;
        }
        if (/hidden|clip/.test(s.overflowY) && h.clientHeight > 2 && h.scrollHeight > h.clientHeight + 2) {
          issues.overflow.push(`${where}: text cut off at the bottom (needs ${h.scrollHeight} px, has ${h.clientHeight} px)`); continue;
        }
      }
      let broke = false;
      for (const n of tn) {
        const rg = document.createRange(); rg.selectNodeContents(n);
        const rs = [...rg.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1);
        if (!rs.length) continue;
        const u = rs.reduce((a, r) => ({ l: Math.min(a.l, r.left), r: Math.max(a.r, r.right), t: Math.min(a.t, r.top), b: Math.max(a.b, r.bottom) }), { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity });
        if (box.width >= 8 && (u.l < box.left - 1 || u.r > box.right + 1)) {
          issues.overflow.push(`${where}: text runs past the edge of ${desc(c)} (text ${Math.round(u.l)}–${Math.round(u.r)}, box ${Math.round(box.left)}–${Math.round(box.right)})`); broke = true; break;
        }
        if (lineCount(rs.map((r) => r.top), px) < 2) continue;
        for (const [a, b, word] of tokens(n.data)) {
          const wr = document.createRange(); wr.setStart(n, a); wr.setEnd(n, b);
          const tops = [...wr.getClientRects()].filter((r) => r.width >= 0.5).map((r) => r.top);
          if (lineCount(tops, px) < 2) continue;
          let cut = a + 1;
          const top0 = (() => { const cr = document.createRange(); cr.setStart(n, a); cr.setEnd(n, a + 1); const q = cr.getClientRects()[0]; return q ? q.top : 0; })();
          for (let i = a + 1; i < b; i++) { const cr = document.createRange(); cr.setStart(n, i); cr.setEnd(n, i + 1); const q = cr.getClientRects()[0]; if (q && Math.abs(q.top - top0) >= px * 0.5) { cut = i; break; } }
          issues.overflow.push(`${where}: "${word}" breaks inside the word ("${n.data.slice(a, cut)} / ${n.data.slice(cut, b)}")`); broke = true; break;
        }
        if (broke) break;
      }
    }
  }

  // 1c. R7-09: ANY visible text that CSS cuts with an ellipsis (text-overflow: ellipsis, or a -webkit-line-clamp), not only a control's:
  // a title, a caption, a toast. It counts when the words really are cut: the laid-out text is wider than the box it shows in, measured to
  // the fraction of a pixel (scrollWidth and clientWidth are whole pixels). An element may opt out only with data-clip-ok="<why>", a
  // reason a reader can check (none do today).
  { const seenTxt = new Set(issues.overflow);
    for (const h of all('*')) {
      if (MEDIA(h) || h.closest('svg') || h.closest('[data-clip-ok]')) continue;
      const s = cs(h); const clampN = s.webkitLineClamp && s.webkitLineClamp !== 'none';
      if (s.textOverflow !== 'ellipsis' && !clampN) continue;
      if (!/\S/.test(h.textContent || '') || !shown(h)) continue;
      const v = vrect(h); if (!v || occluded(h, v.cx, v.cy)) continue;
      const label = clip(h.textContent, 40), where = `"${label}" ${desc(h)}`;
      if ([...seenTxt].some((m) => m.startsWith(where))) continue;
      let cutW = 0, cutH = 0;
      if (clampN) { if (h.scrollHeight > h.clientHeight + 1) cutH = h.scrollHeight - h.clientHeight; }
      else if (/hidden|clip/.test(s.overflowX)) {
        const b = h.getBoundingClientRect(), inner = b.width - (parseFloat(s.paddingLeft) || 0) - (parseFloat(s.paddingRight) || 0) - (parseFloat(s.borderLeftWidth) || 0) - (parseFloat(s.borderRightWidth) || 0);
        const rg = document.createRange(); rg.selectNodeContents(h);
        const rs = [...rg.getClientRects()].filter((r) => r.width >= 0.5 && r.height >= 1);
        const left = rs.length ? Math.min(...rs.map((r) => r.left)) : 0, right = rs.length ? Math.max(...rs.map((r) => r.right)) : 0;
        if (rs.length && right - left > inner + 0.5) cutW = right - left - inner;
        else if (h.scrollWidth > h.clientWidth + 0.5) cutW = h.scrollWidth - h.clientWidth;
      }
      if (cutW > 0 || cutH > 0) issues.overflow.push(`${where}: text cut with an ellipsis (${cutW ? `${Math.ceil(cutW)} px too wide` : `${Math.ceil(cutH)} px of lines hidden`})`);
    }
  }

  // 1b. a field's placeholder (the hint a person reads before typing) cut off by the field
  { const cv = document.createElement('canvas').getContext('2d');
    for (const f of all('input[placeholder], textarea[placeholder]')) {
      if (f.value || !f.placeholder || !shown(f)) continue;
      const v = vrect(f); if (!v || occluded(f, v.cx, v.cy)) continue;
      const s = cs(f); cv.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const room = f.getBoundingClientRect().width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((a, k) => a + (parseFloat(s[k]) || 0), 0);   // the box as drawn (clientWidth of an input differs between Chromium versions)
      const need = cv.measureText(f.placeholder).width + (parseFloat(s.letterSpacing) || 0) * f.placeholder.length;
      if (f.tagName === 'INPUT' && room > 4 && need > room + 1) issues.overflow.push(`"${clip(f.placeholder, 40)}" placeholder of ${desc(f)}: cut off (needs ${Math.ceil(need)} px, has ${Math.floor(room)} px)`);
    } }
  // 2. toasts over controls, and over each other
  const controls = [...document.querySelectorAll(CTRL)].filter((c) => shown(c) && !c.closest('[inert]'));
  const meets = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  toasts.forEach((t, i) => {
    const tr = t.getBoundingClientRect(), tl = `"${clip(t.textContent, 40)}" ${desc(t)}`;
    for (const c of controls) {
      if (t.contains(c) || c.contains(t)) continue;
      const cr = c.getBoundingClientRect(); if (cr.width < 2 || cr.height < 2 || !meets(tr, cr)) continue;
      const v = vrect(c); if (!v || occluded(c, v.cx, v.cy, toasts)) continue;
      issues.toast.push(`${tl} covers ${desc(c)} "${clip(accName(c), 30)}"`);
    }
    for (const o of toasts.slice(i + 1)) if (meets(tr, o.getBoundingClientRect())) issues.toast.push(`${tl} overlaps another note "${clip(o.textContent, 40)}" ${desc(o)}`);
  });

  // 3. contrast of every visible text node in scope
  const SKIP = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|OPTION|SELECT|TITLE)$/;
  const seenP = new Set();
  for (const r of roots) {
    const tw = document.createTreeWalker(r, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/\S/.test(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const p = n.parentElement;
      if (!p || seenP.has(p) || SKIP.test(p.tagName) || p.closest('svg')) continue;
      seenP.add(p);
      const rg = document.createRange(); rg.selectNodeContents(n);
      const r0 = [...rg.getClientRects()].find((q) => q.width >= 1 && q.height >= 1);
      const v = r0 && vclip(p, r0);
      if (!v || cs(p).visibility !== 'visible' || effOpacity(p) < 0.1 || occluded(p, v.cx, v.cy)) continue;
      const s = cs(p);
      if (/text/.test(s.backgroundClip || '') || /text/.test(s.webkitBackgroundClip || '')) continue;
      const fill = s.webkitTextFillColor && s.webkitTextFillColor !== s.color ? s.webkitTextFillColor : s.color;
      const col = parseColor(fill); if (!col) continue;
      const a = col[3] * effOpacity(p); if (a < 0.08) continue;
      stats.text++;
      const bd = backdrop(p, v.cx, v.cy, true);
      if (bd.unknown) { stats.unknownBackdrop++; continue; }
      const px = parseFloat(s.fontSize) || 14, wt = parseInt(s.fontWeight, 10) || 400, need = needs(px, wt);
      const wc = worstContrast([col[0], col[1], col[2], a], bd.cands);
      if (wc.ratio < need - 0.02) issues.contrast.push(`"${clip(n.data, 36)}" ${desc(p)}: ${wc.ratio.toFixed(2)}:1, needs ${need}:1 (${hex(over([col[0], col[1], col[2], a], wc.bg))} on ${hex(wc.bg)}, ${Math.round(px)} px ${wt})`);
    }
  }

  // 4. hue-only selection: chosen vs unchosen siblings must differ in background luminance, border, weight or a marker
  function pseudoSig(e) {
    const out = [];
    for (const which of ['::before', '::after']) {
      const s = getComputedStyle(e, which);
      if (!s || s.content === 'none' || s.content === 'normal' || s.display === 'none' || s.visibility !== 'visible' || parseFloat(s.opacity) < 0.05) continue;
      const m = /matrix\(([^)]+)\)/.exec(s.transform || ''); if (m) { const k = m[1].split(',').map(parseFloat); if (Math.abs(k[0]) < 0.05 || Math.abs(k[3]) < 0.05) continue; }
      const w = parseFloat(s.width), h = parseFloat(s.height);
      if ((w === 0 || h === 0) && !/\S/.test(s.content.replace(/["']/g, ''))) continue;
      const bg = parseColor(s.backgroundColor), bw = parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) + parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth);
      const painted = /\S/.test(s.content.replace(/["']/g, '')) || (bg && bg[3] > 0.1) || bw > 0 || (s.backgroundImage && s.backgroundImage !== 'none');
      if (!painted) continue;
      const host = cs(e);                                    // an underline hung outside a box that clips it is never seen (R1-17)
      if (host.overflowX !== 'visible' || host.overflowY !== 'visible') {
        const off = ['top', 'bottom', 'left', 'right'].map((k) => parseFloat(s[k])).filter((n) => !isNaN(n));
        if (s.position === 'absolute' && off.some((n) => n < 0 && Math.abs(n) >= Math.min(w || 1, h || 1))) continue;
      }
      out.push([which, s.content, s.position, s.top, s.left, s.right, s.bottom, s.transform, bg && bg[3] > 0.1 ? 'fill' : '', bw > 0 ? 'border' : ''].join(':'));   // not its size: that follows each label's length
    }
    return out.join(',');
  }
  function features(e) {
    const s = cs(e);
    const lbl = [e, ...e.querySelectorAll('*')].find((x) => ownText(x).length) || e, ls = cs(lbl);
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((k) => ({ w: parseFloat(s['border' + k + 'Width']) || 0, st: s['border' + k + 'Style'], c: parseColor(s['border' + k + 'Color']) }));
    const vis = sides.filter((x) => x.w >= 1 && x.st !== 'none' && x.st !== 'hidden' && x.c && x.c[3] > 0.25);
    const v = vrect(e), bd = v ? backdrop(e, v.cx, v.cy, false) : { unknown: 'off screen' };
    const er = e.getBoundingClientRect(), q4 = (n) => Math.round(n / 4) * 4;
    const kids = [...e.querySelectorAll('*')].filter((d) => { const q = d.getBoundingClientRect(); return q.width >= 1 && q.height >= 1 && cs(d).visibility === 'visible' && effOpacity(d) / Math.max(0.001, effOpacity(e)) > 0.1; })
      .map((d) => { if (/\S/.test(d.textContent || '')) return d.tagName; const q = d.getBoundingClientRect(); return `${d.tagName}@${q4(q.left - er.left)},${q4(q.top - er.top)}`; }).join(',');   // a mark or a knob that moves counts; text spans only by kind
    const shadow = (x) => { if (!x || x === 'none') return 'none'; const c = parseColor((x.match(/(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8})/i) || [])[0]); return c && c[3] < 0.2 ? 'none' : x.replace(/(rgba?\([^)]*\)|color\([^)]*\)|#[0-9a-f]{3,8})/gi, '').trim(); };
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 ? 'outline ' + s.outlineWidth : 'none';
    let shapes = null;
    if (typeof SVGElement !== 'undefined' && e instanceof SVGElement) {      // an svg key: no CSS box, its drawn shapes are what show the state
      const host = e.ownerSVGElement && e.ownerSVGElement.parentElement, under = (host && v && backdrop(host, v.cx, v.cy, false).cands || [CANVAS])[0];
      shapes = [...e.querySelectorAll('rect, circle, ellipse, path, polygon, line')].filter((d) => cs(d).display !== 'none' && cs(d).visibility === 'visible').map((d) => {
        const ds = cs(d), f = parseColor(ds.fill), k = (parseFloat(ds.fillOpacity) || 0) * (parseFloat(ds.opacity) || 0), sc = parseColor(ds.stroke);
        const sw = ds.stroke && ds.stroke !== 'none' && sc && sc[3] > 0.25 ? parseFloat(ds.strokeWidth) || 0 : 0;
        return [f && f[3] * k > 0.02 ? over([f[0], f[1], f[2], f[3] * k], under) : null, sw];
      });
    }
    return {
      shapes,
      bg: bd.cands ? bd.cands[0] : null,
      border: { visible: vis.length > 0, width: vis.reduce((n, x) => n + x.w, 0), color: vis.length ? vis[0].c : null },
      weight: parseInt(ls.fontWeight, 10) || 400, italic: ls.fontStyle !== 'normal',
      deco: [s.textDecorationLine, ls.textDecorationLine].join('|'),
      ring: shadow(s.boxShadow) + '|' + outline,
      marks: pseudoSig(e) + '|' + (lbl !== e ? pseudoSig(lbl) : '') + '|' + kids,
      text: clip(accName(e), 24),
    };
  }
  const groups = new Map();
  for (const e of all('[aria-checked], [aria-pressed], [role=tab][aria-selected]')) {
    if (!shown(e)) continue;
    const v = vrect(e); if (!v || occluded(e, v.cx, v.cy)) continue;
    const g = e.closest('[role=radiogroup], [role=group], [role=tablist], [role=toolbar], [role=listbox], [role=menu], [role=menubar]') || e.parentElement;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(e);
  }
  const on = (e) => (e.getAttribute('aria-checked') || e.getAttribute('aria-pressed') || e.getAttribute('aria-selected')) === 'true';
  for (const [g, items] of groups) {
    const yes = items.filter(on), no = items.filter((e) => !on(e));
    if (!yes.length || !no.length) continue;
    const a = yes[0], b = no.find((x) => x.tagName === a.tagName && x.getAttribute('role') === a.getAttribute('role')) || no[0];
    const fa = features(a), fb = features(b);
    const cues = cueDiff(fa, fb);
    if (!cues.length) {
      const gl = (g && g.getAttribute && (g.getAttribute('aria-label') || '')) || '';
      issues.hue.push(`${gl ? '"' + clip(gl, 24) + '" ' : ''}${desc(g)}: chosen "${fa.text}" and "${fb.text}" differ only in colour (background ${fa.bg && fb.bg ? ratio(fa.bg, fb.bg).toFixed(2) + ':1' : 'unknown'}, weight ${fa.weight} vs ${fb.weight}, no border, ring or marker)`);
    }
  }

  // 5. touch targets: 44 x 44 CSS px, counting a hit area that reaches past the drawn control; inline text links are exempt
  for (const c of controls) {
    if (!inScope(c) || c.disabled || c.getAttribute('aria-disabled') === 'true') continue;
    const r = c.getBoundingClientRect(); if (r.width <= 2 || r.height <= 2) continue;    // visually hidden (screen-reader only)
    const v = vrect(c); if (!v || occluded(c, v.cx, v.cy)) continue;
    stats.controls++;
    if (r.width >= MIN - TOL && r.height >= MIN - TOL) continue;
    const s = cs(c);
    if ((c.tagName === 'A' || c.getAttribute('role') === 'link') && s.display === 'inline' && c.parentElement && (c.parentElement.textContent || '').trim().length > (c.textContent || '').trim().length + 3) continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2, d = MIN / 2 - 1;
    if ([[0, 0], [-d, 0], [d, 0], [0, -d], [0, d]].every(([dx, dy]) => hitsSelf(c, cx + dx, cy + dy))) continue;
    issues.target.push(`${desc(c)} "${clip(accName(c), 30)}" is ${Math.round(r.width)}x${Math.round(r.height)} px`);
  }

  // 6. the round search key, bottom-right, on every section (not under a dialog, the walkthrough, the lock or the always-on display)
  let dm = null; try { dm = window.runoutDeviceMode && window.runoutDeviceMode.state; } catch (err) { dm = null; }
  const wt = [...document.querySelectorAll('.wt-overlay')].some((e) => !e.classList.contains('hidden') && shown(e));
  const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog], [aria-modal="true"], dialog[open]')].filter((d) => shown(d) && !d.closest(PLAYER_SHEETS));
  const section = opts.section !== false && !wt && !(dm && (dm.locked || dm.aod)) && !dialogs.length;
  if (section) {
    const k = searchKeys();
    if (!k.some((x) => x.ok)) issues.search.push(`no round search key bottom-right (${k.length ? 'search controls seen: ' + k.map((x) => x.info).join('; ') : 'no control named Search is visible'})`);
  }
  return { issues, stats, section, modal: modal ? desc(modal) : null };
}'''
AUDIT_LABEL = {'overflow': 'text overflow (clipped, ellipsis, out of its box or broken inside a word)', 'toast': 'a toast covers a control or another toast',
               'contrast': 'text contrast below 4.5:1 (3:1 large)', 'hue': 'chosen option shown by colour alone', 'target': 'touch target under 44 x 44 px',
               'search': 'no round search key bottom-right on a section'}
AUDIT = {k: [] for k in AUDIT_LABEL}          # check -> [(screenshot, message)]
AUDIT_STATS = {'screens': 0, 'sections': 0, 'text': 0, 'unknown_backdrop': 0, 'controls': 0, 'changed': 0}

def audit(page, where, section=None):
    try: r = page.evaluate(AUDIT_JS, {'section': section})
    except Exception as e:
        check(False, f'{where}: the screen audit could not run ({type(e).__name__}: {str(e)[:200]})'); return
    AUDIT_STATS['screens'] += 1; AUDIT_STATS['sections'] += 1 if r['section'] else 0
    AUDIT_STATS['text'] += r['stats']['text']; AUDIT_STATS['unknown_backdrop'] += r['stats']['unknownBackdrop']; AUDIT_STATS['controls'] += r['stats']['controls']
    bad = {k: v for k, v in r['issues'].items() if v}
    for k, v in bad.items():
        for m in v: AUDIT[k].append((where, m))
    if bad:
        print(f'FAIL audit {where}: ' + ', '.join(f'{k} {len(v)}' for k, v in bad.items()), flush=True)
        for k, v in bad.items():
            for m in v[:4]: print(f'       {k}: {m}', flush=True)
            if len(v) > 4: print(f'       {k}: ... and {len(v) - 4} more', flush=True)

def same_png(a, b):
    """True when two screenshots are the same picture (Chromium's PNG encoding is deterministic, so equal pixels give equal bytes)."""
    try:
        with open(a, 'rb') as fa, open(b, 'rb') as fb: return fa.read() == fb.read()
    except OSError: return False

def capture(page, path, where, ref=None, section=None, settle=3.0):
    """Screenshot, then: if `ref` (an earlier screenshot) is given this step claims a new state, so the screen must differ from it (it is
    retaken for up to `settle` s while an animation lands); then the screen audit."""
    page.screenshot(path=path, scale='css')
    if ref:
        t0 = time.time()
        while same_png(path, ref) and time.time() - t0 < settle:
            page.wait_for_timeout(300); page.screenshot(path=path, scale='css')
        if same_png(path, ref): check(False, f'{where}: the screen did not change from {os.path.basename(ref)[:-4]}: this screenshot does not show the state it is named for')
        else: AUDIT_STATS['changed'] += 1
    audit(page, where, section)

def shooter(tag, publish):
    """shot(page, name, vs='prev' | <earlier shot name> | None, section=None): a numbered screenshot of this pass. By default a shot is a
    new state and must differ from the shot before it; vs=None for a shot that repeats the screen on purpose (another moment of the same state)."""
    st = {'i': 0, 'last': None, 'by': {}}
    def shot(page, name, vs='prev', section=None):
        st['i'] += 1; fn = f'{tag}-{st["i"]:02d}-{name}.png'; path = os.path.join(SHOTS, fn)
        ref = st['last'] if vs == 'prev' else (st['by'].get(vs) if vs else None)
        capture(page, path, fn[:-4], ref=ref, section=section)
        # R5-19: never the same picture twice in a row under two names, whatever vs says (a pair of identical shots proves nothing about the
        # second name): a shot that repeats the screen on purpose must still show another moment of it
        if st['last'] and ref != st['last'] and same_png(path, st['last']):
            check(False, f'{fn[:-4]}: the same picture as {os.path.basename(st["last"])[:-4]}: a second name for one screen shows nothing new')
        st['last'] = path; st['by'][name] = path
        if publish(fn): shutil.copy(path, os.path.join(DOCSHOTS, fn))
    return shot

def open_search(page):
    """Open the search overlay with the round search key (whatever its hook is now: a visible control named Search, the round one
    bottom-right first); Ctrl+K when there is none or it did not open the overlay."""
    xy = page.evaluate(AUDIT_JS, {'find': 'openSearch'})
    if xy:
        page.mouse.click(xy[0], xy[1])
        try: page.wait_for_selector('.search-ov:not(.hidden)', timeout=2500); return
        except Exception: pass
    page.keyboard.press('Control+k'); page.wait_for_selector('.search-ov:not(.hidden)', timeout=5000)

def audit_summary():
    print(f"\nSCREEN AUDIT: {AUDIT_STATS['screens']} screenshots ({AUDIT_STATS['sections']} sections), {AUDIT_STATS['text']} text nodes judged for contrast "
          f"({AUDIT_STATS['unknown_backdrop']} over a picture, not judged), {AUDIT_STATS['controls']} controls measured; "
          f"{AUDIT_STATS['changed']} state-change screenshots differ from the one before", flush=True)
    for k, label in AUDIT_LABEL.items():
        items = AUDIT[k]; uniq = {}
        for where, m in items: uniq.setdefault(m, []).append(where)
        check(not items, f'screen audit, {k}: {label}: {len(items)} failures in {len({w for w, _ in items})} screenshots ({len(uniq)} distinct)')
        for m, ws in list(uniq.items())[:30]: print(f'   {k}: {m}  [{len(ws)}x, first in {ws[0]}]', flush=True)
        if len(uniq) > 30: print(f'   {k}: ... and {len(uniq) - 30} more distinct (all in tour-report.json)', flush=True)
    summ = os.environ.get('GITHUB_STEP_SUMMARY')
    if summ:
        try:
            with open(summ, 'a') as f:
                f.write('### Screen audit\n\n| check | failures | screenshots |\n|---|---|---|\n')
                for k, label in AUDIT_LABEL.items(): f.write(f"| {label} | {len(AUDIT[k])} | {len({w for w, _ in AUDIT[k]})} |\n")
                f.write('\n')
        except OSError: pass

# ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
def tour(b, w, h, tag, landscape=False):
    print(f'\n=== tour {tag} ===', flush=True)
    shot = shooter(tag, lambda fn: PUBLISH and not tag.startswith('360'))     # 360x780 shots stay in the outdir (repo size)
    ctx, page, t_load = boot(b, w, h, tag, wt_done=False)
    T = Touch(page)
    state = {}

    # ── 1. first run + walkthrough ─────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_walk():
        page.wait_for_selector('.wt-overlay:not(.hidden)', timeout=6000)
        n_steps = page.evaluate('document.querySelectorAll(".wt-dot").length')
        check(n_steps >= 5, f'{tag}: first run shows the walkthrough ({n_steps} steps)')
        shot(page, 'walkthrough-1')
        titles = []
        for i in range(n_steps):
            titles.append(page.inner_text('.wt-title'))
            if i == 2: shot(page, 'walkthrough-3')
            page.tap('.wt-next'); page.wait_for_timeout(120)
        check(page.evaluate('document.querySelector(".wt-overlay").classList.contains("hidden")') and page.evaluate('localStorage.getItem("runout.wtDone")') == '1', f'{tag}: the last step closes it and remembers ({titles[0]} ... {titles[-1]})')
    step('walkthrough', s_walk)

    # ── 2. Albums: the vinyl player ────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_albums():
        shot(page, 'albums-idle')
        px, py, _, _ = center(page, '#tt-playBtn'); T.tap(px, py); time.sleep(2.5)
        S = pstate(page)
        check(S['playing'] and rms(page) > 0.005, f'{tag}: Play starts the built-in demo record and it is audible (rms {rms(page):.3f})')
        shot(page, 'albums-playing')
        p0 = pos(page); T.tap(px, py); time.sleep(1.0)
        S = pstate(page); p1 = pos(page); time.sleep(0.8); p2 = pos(page)
        check(not S['playing'] and abs(p2 - p1) < 0.05, f'{tag}: Stop freezes the record exactly (pos {p1:.2f} -> {p2:.2f})')
        T.tap(px, py); time.sleep(2.0)
        p3 = pos(page)
        check(pstate(page)['playing'] and p3 > p2 and p3 - p2 < 3.5, f'{tag}: resume continues from the same place (pos {p2:.2f} -> {p3:.2f})')
        for sid, rpm in [('b45', 45), ('b78', 78), ('b33', 33)]:
            x, y, _, _ = center(page, '#tt-' + sid); T.tap(x, y); time.sleep(0.5)
            S = pstate(page); check(round(S['rpm']) == rpm, f'{tag}: the {rpm} key sets {rpm} rpm (state {S["rpm"]:.1f}, engine rate {S["rate"]:.2f})')
        x, y, _, _ = center(page, '#tt-bp'); T.tap(x, y); time.sleep(0.4)
        check(pstate(page)['rpm'] > 33.5, f'{tag}: the + key nudges the speed up ({pstate(page)["rpm"]:.2f})')
        x, y, _, _ = center(page, '#tt-b33'); T.tap(x, y); time.sleep(0.4)
        # scratch: drag the disc, the rate follows the finger
        cx0, cy0 = stage_pt(page, 700, 300)
        rates = []
        T.down((cx0, cy0)); time.sleep(0.05)
        for i in range(1, 14):
            T.move((cx0 + 5 * i, cy0 + 12 * i)); time.sleep(0.03); rates.append(pstate(page)['rate'])
        shot(page, 'albums-scratch')
        T.up(); time.sleep(0.8)
        check(max(abs(r - 1) for r in rates) > 0.3, f'{tag}: scratching moves the audio rate with the finger (rates {min(rates):.2f}..{max(rates):.2f})')
        check(abs(pstate(page)['rate'] - 1) < 0.2, f'{tag}: ... and the motor winds it back after release ({pstate(page)["rate"]:.2f})')
        # dimple seek: drag the tonearm along its rail, release = set down there
        pa = pos(page); gx, gy, _, _ = center(page, '#tt-grab')
        sx0, sy0 = stage_pt(page, 800, 80); sx1, sy1 = stage_pt(page, 600, 80)
        dx, dy = sx1 - sx0, sy1 - sy0
        T.down((gx, gy)); time.sleep(0.05)
        for i in range(1, 11): T.move((gx + dx * i / 10, gy + dy * i / 10)); time.sleep(0.03)
        dragging = pstate(page)['dragging']; shot(page, 'albums-dimple-seek')
        T.up(); time.sleep(1.5)
        pb = pos(page)
        check(dragging and abs(pb - pa) > 2, f'{tag}: the dimple drag seeks (dragging {dragging}; pos {pa:.1f} -> {pb:.1f} s)')
    step('albums', s_albums)

    # ── 3. pinch to the library, scan, coverflow, pick a track, CD view ─────────────────────────────────────────────────────────────────────
    def s_library():
        z = zoom_to_library(page, T, w, h)
        check(z == 1 and page.evaluate("getComputedStyle(document.querySelector('.tl-lib')).pointerEvents") != 'none', f'{tag}: pinch in zooms out to the library (z {z})')
        shot(page, 'library-empty')
        check_empty_records(page, tag)
        ex = page.evaluate(STAGE_EXPOSED_JS)
        check(not ex, f'{tag}: with the records library open no turntable key is left for TalkBack or Tab under it ({ex})')
        landed = scan_chip(page)
        check(landed['section'] == 'albums' and landed['z'] == 1 and landed['focus'] == 0 and not landed['playing'],
              f'{tag}: a scan started in Records ends in Records, on the first album, with nothing playing (R4-20: {landed})')
        A = page.evaluate(f'{APP}.albums.map(a => [a.title, a.kind, a.tracks.length])')
        names = [a[0] for a in A]
        check(len(A) == 7 and sum(1 for a in A if a[1] == 'cd') == 2, f'{tag}: the scan fills the library: {len(A)} albums, {sum(1 for a in A if a[1] == "cd")} CD cases ({names})')
        shot(page, 'library-scanned')
        ov = page.evaluate("""() => { const R = (e) => e.getBoundingClientRect(); const head = [...document.querySelectorAll('.page:not([hidden]) .page-head button, .page:not([hidden]) .page-head .dm-key')].map(R).filter(r => r.width > 0);
          const bar = [...document.querySelectorAll('.tl-bar button')].map(R).filter(r => r.width > 0); let n = 0;
          for (const a of head) for (const b of bar) if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) n++; return n; }""")
        check(ov == 0, f'{tag}: the library toolbar chips do not run under the header chips ({ov} overlaps)')
        t0 = page.inner_text('.tl-title')
        fy = center(page, '.tl-slot')[1]       # across the centre cover (the toolbar chips sit above it)
        T.drag(T.line(w * 0.75, fy, w * 0.2, fy, 8))
        # the carousel settling on another album puts that record onto the mat (state.js 'changeRecord'): the old record lifts off and slides away,
        # the new one is lowered onto the mat, then the arm swings across
        # (the change runs behind the library, so it is screenshotted further on, from the player, where it can be seen)
        seen = []
        for _ in range(80):
            ph = page.evaluate(f'(() => {{ const w = {APP}.stage.swap; return w ? w.ph : null; }})()')
            if ph and (not seen or seen[-1] != ph): seen.append(ph)
            if ph is None and seen: break
            page.wait_for_timeout(40)
        check(any(p in seen for p in ('off', 'on')), f'{tag}: another album is placed onto the mat, not swapped in place (phases {seen})')
        page.wait_for_timeout(600)
        t1 = page.inner_text('.tl-title'); shot(page, 'coverflow-swiped', vs='library-scanned')
        check(t1 != t0, f'{tag}: a coverflow swipe moves to another album ("{t0}" -> "{t1}")')
        # zoom past the carousel (ctrl+wheel = the desktop pinch): the shared ladder's grid, then its list, then back in
        page.mouse.move(w * 0.5, h * 0.55); page.keyboard.down('Control'); page.mouse.wheel(0, 120); page.keyboard.up('Control'); page.wait_for_timeout(600)
        # the first rung past the carousel: in portrait the card file (sleeves stacked into depth, each with its letter tab)
        cf = page.evaluate("(() => { const s = document.querySelector('#pageAlbums .shelf'); const f = s && s.querySelector('.rbin-file'); return s && !s.hidden && f ? { rung: s.dataset.rung, cards: f.querySelectorAll('.rbin-sl').length, cap: f.querySelector('.rbin-cap-t').textContent } : null; })()")
        check(cf and cf['rung'] == 'bin' and cf['cards'] >= 5, f'{tag}: pinching out past the carousel opens the card file ({cf})')
        hid = page.evaluate("(() => { const l = document.querySelector('#ttStage .tt-lib'); return !!l && !!l.closest('[inert]'); })()")
        check(hid and not page.evaluate(STAGE_EXPOSED_JS), f'{tag}: under the card file the carousel and the turntable are both out of TalkBack and Tab (R2-05)')
        shot(page, 'card-file')
        # R7-03: no card's index tab sits on the art (the printed name) of a card behind it, the deepest card stands below the view switch, and
        # every tab is on screen: from the first record and from two further on (fewer cards behind, each band wider)
        tab_bad = []
        page.focus('.rbin [role=listbox]')
        for step in range(3):
            r = page.evaluate(CARD_TABS_JS)
            if not r or r['n'] < 1 or r['bad']: tab_bad.append(r)
            page.keyboard.press('ArrowDown'); page.keyboard.press('ArrowDown'); page.wait_for_timeout(900)
        page.keyboard.press('Home'); page.wait_for_timeout(900)
        check(not tab_bad, f'{tag}: card file: no index tab covers the name of a record behind it, and the top card stands clear of the view switch ({tab_bad[:2]})')
        bx, by = center(page, '#pageAlbums .rbin')[:2]
        c0 = page.evaluate("document.querySelector('.rbin [role=listbox]').getAttribute('aria-activedescendant')")
        T.drag(T.line(bx, by + 60, bx, by - 40, 8)); page.wait_for_timeout(700)
        c1 = page.evaluate("document.querySelector('.rbin [role=listbox]').getAttribute('aria-activedescendant')")
        cap1 = page.evaluate("document.querySelector('.rbin-cap-t').textContent")
        check(c1 != c0 and cap1 != cf['cap'], f'{tag}: a swipe up flips the card file on to the next record ("{cf["cap"]}" -> "{cap1}")')
        shot(page, 'card-file-flipped', vs='card-file')
        page.click('#pageAlbums .shelf-rungs [data-rung="grid"]'); page.wait_for_timeout(400)
        check(page.evaluate("(() => { const s = document.querySelector('#pageAlbums .shelf'); return !!s && !s.hidden && s.querySelectorAll('.shelf-tile').length; })()") == 7, f'{tag}: one rung further out, the albums grid')
        shot(page, 'shelf-grid')
        page.click('#pageAlbums .shelf-rungs [data-rung="list"]'); page.wait_for_timeout(400)
        check(page.evaluate("document.querySelectorAll('#pageAlbums .shelf-row').length") == 7, f'{tag}: the list rung lists every album')
        shot(page, 'shelf-list')
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
        check(page.evaluate("document.querySelector('#pageAlbums .shelf').hidden") and pstate(page)['z'] == 1, f'{tag}: Back zooms in again to the carousel')
        # the tracklist is on the BACK of the sleeve: a swipe up on the centre cover turns it over, a swipe down on the back's header turns it back
        cx, cy = center(page, '.tl-slot')[:2]
        # R5-19: every visible list of tracks on the carousel (the old floating .tl-tracks, the .tl-peek under the cover, any other) is measured:
        # none may stand beside the centre cover; in portrait the peek is under it
        fl = page.evaluate("""(() => { const c = document.querySelector('#pageAlbums .tl-slot').getBoundingClientRect(); const vis = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden], .tl-back, .shelf');
            return [...document.querySelectorAll('#pageAlbums .tl-lib :is(ol, ul, .tl-tracks, .tl-peek)')].filter((e) => vis(e) && e.querySelector('li, .tl-trk, button')).map((e) => { const r = e.getBoundingClientRect();
              return { cls: (e.className || e.tagName).toString().slice(0, 30), beside: r.top < c.bottom - 1 && r.bottom > c.top + 1, under: r.top >= c.bottom - 1 }; }); })()""")
        check(bool(fl) and not any(x['beside'] for x in fl) and (landscape or any(x['under'] and 'peek' in x['cls'] for x in fl)),
              f'{tag}: no tracklist floats beside the cover: the tracks show under it and in full on the sleeve\'s back ({fl})')
        T.drag(T.line(cx, cy + 40, cx, cy - 60, 8)); page.wait_for_timeout(700)
        sl = page.evaluate("""(() => { const b = document.querySelector('.tl-back'), c = document.querySelector('.tl-card'); if (!b || !c) return null; const r = c.getBoundingClientRect();
            return { open: !document.querySelector('.tl-sleeve').hidden, rows: b.querySelectorAll('.tl-trk').length, title: b.querySelector('.tl-btitle').textContent, w: r.width, h: r.height,
                     sides: [...b.querySelectorAll('.tl-trk[data-side]')].map(e => e.dataset.side), lifted: !!document.querySelector('.tl-cv[data-lifted]') }; })()""")
        check(sl and sl['open'] and sl['rows'] >= 3 and sl['title'].strip().lower() == t1.strip().lower() and sl['lifted'],
              f'{tag}: a swipe up on the centre cover turns the sleeve over to its tracklist ({sl})')
        check(sl and abs(sl['w'] - sl['h']) < 2 and sl['w'] >= min(w, h) * 0.6, f'{tag}: the back is the square sleeve, larger than the cover ({sl and round(sl["w"])} px)')
        shot(page, 'sleeve-back', vs='coverflow-swiped')
        hx, hy = center(page, '.tl-btitle')[:2]
        T.drag(T.line(hx, hy, hx, hy + 90, 8)); page.wait_for_timeout(800)
        check(not page.evaluate(f'{APP}.tlib.isSleeveOpen()') and page.evaluate("document.querySelector('.tl-sleeve').hidden"), f'{tag}: a swipe down on the back\'s header turns it back to the cover')
        # pick a track from this other (vinyl) album, off the sleeve's back (turned over with its named key this time)
        before = pstate(page)['album']
        open_sleeve(page).nth(2).tap()
        page.wait_for_timeout(1500)
        S = pstate(page)
        check(t1.strip().lower() in str(S['album']).lower() and S['view'] == 'vinyl' and ((S['playing'] and rms(page) > 0.005) or S['starting']),
              f'{tag}: a track from the swiped-to album "{t1}" loads and plays (album {S["album"]} (was {before}), playing {S["playing"]}, rms {rms(page):.3f})')
        shot(page, 'library-track-picked')
        # the groove shows the music: the playing band (and every other band with a real profile) spreads widely in thickness
        page.wait_for_timeout(1500)
        gs = page.evaluate(f'{APP}.stage.grooveSpread ? {APP}.stage.grooveSpread() : []')
        real = [g for g in gs if g['p90'] - g['p10'] > 0.5]
        check(len(real) >= 1, f'{tag}: the disc groove varies in thickness with the music (bands with a wide spread: {len(real)} of {len(gs)}; ' + ', '.join(f"{g['index']}:{g['p10']:.2f}-{g['p90']:.2f}" for g in gs[:8]) + ')')
        shot(page, 'disc-dynamics', vs=None)
        # the record change seen on the player: search for a song on another vinyl album; the arm parks, the record on the mat lifts off and
        # slides away, the new one is lowered on. The screenshot is taken mid-change, with the player in view.
        # (the song must be on ANOTHER vinyl album than the one on the mat, or there is no record to change: the swipe above may land on
        # Night Shift, so the target follows what is playing)
        cur_album = str(pstate(page)['album']).lower()
        to_q, to_album = ('orchard song 2', 'orchard hum') if 'night shift' in cur_album else ('harbor light 2', 'night shift')
        open_search(page); page.fill('.so-input', to_q); page.wait_for_timeout(500)
        page.locator('.so-row[data-type="song"]').first.click()
        seen, snapped, z_at = [], False, None
        for _ in range(150):
            ph = page.evaluate(f'(() => {{ const w = {APP}.stage.swap; return w ? w.ph : null; }})()')
            if ph and (not seen or seen[-1] != ph): seen.append(ph)
            if ph in ('off', 'wait', 'on') and not snapped: z_at = pstate(page)['z']; shot(page, 'record-change', vs='disc-dynamics'); snapped = True
            if ph is None and seen: break
            page.wait_for_timeout(30)
        check(snapped and z_at == 0, f'{tag}: a record change is screenshotted on the player, mid-change (phases {seen}, z {z_at})')
        page.wait_for_timeout(1500)
        check(pstate(page)['album'] and to_album in str(pstate(page)['album']).lower(), f'{tag}: ... and the new record ({to_album}) is on the mat (album {pstate(page)["album"]})')
        # the portrait turntable with a scanned record playing: the arm down on the record and tracking it (never parked), the disc turning
        # and the music audible; the screenshot is taken a moment into the song, so the groove under the stylus is the music's own
        arm = f'(() => {{ const p = {APP}.stage.player; return {{ playing: p.playing, dep: p.dep, armS: p.armS, z: p.z }}; }})()'
        for _ in range(60):
            A = page.evaluate(arm)
            if A['playing'] and A['dep'] >= 0.99 and A['z'] == 0: break
            page.wait_for_timeout(100)
        page.wait_for_timeout(1200)
        A0 = page.evaluate(arm); page.wait_for_timeout(600); A1 = page.evaluate(arm)
        check(A1['playing'] and A1['dep'] >= 0.99 and A1['z'] == 0 and A1['armS'] > A0['armS'] > 0.001 and rms(page) > 0.005,
              f'{tag}: the turntable plays the record with the arm down on it, tracking inward (dep {A1["dep"]:.2f}, arm {A0["armS"]:.3f} -> {A1["armS"]:.3f}, rms {rms(page):.3f})')
        shot(page, 'turntable-playing', vs='record-change')
        # a CD album opens the CD view (picking a track brought the player back: pinch out to the library again)
        zoom_to_library(page, T, w, h)
        ci = page.evaluate(f"{APP}.albums.findIndex(a => a.kind === 'cd')")
        page.evaluate(f'{APP}.tlib.focus({ci}, {{ animate: false }})'); page.wait_for_timeout(900)
        open_sleeve(page).nth(0).tap(); page.wait_for_timeout(2200)
        check(pstate(page)['view'] == 'cd' and page.evaluate("!document.getElementById('cdView').classList.contains('hidden')"), f'{tag}: a CD track opens the CD view')
        shot(page, 'cd-view')
        page.tap('#btnLibrary')      # the header's Records key (the CD keys no longer carry a second one)
        try: page.wait_for_function(f"document.getElementById('pageAlbums').dataset.lib === '1' && {APP}.stage.player.z === 1", timeout=4000)   # the zoom animates: a slow runner needs more than a fixed 900 ms
        except Exception: pass
        check(page.evaluate("document.getElementById('pageAlbums').dataset.lib") == '1' and pstate(page)['z'] == 1, f'{tag}: its Library button shows the library over the CD view')
        # spread back to the player
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1300)
        check(pstate(page)['z'] == 0, f'{tag}: spreading brings the player back (z {pstate(page)["z"]})')
    step('library', s_library)

    # ── 3b. Library home: the three stacks; tapping one opens it, Back comes home again ─────────────────────────────────────────────────────
    def s_stacks():
        page.evaluate(f"{APP}.shell().go('library')"); page.wait_for_timeout(900)
        n = page.evaluate("document.querySelectorAll('#pageLibrary .stk').length")
        check(n == 3, f'{tag}: the Library home shows three stacks ({n})')
        sk = page.evaluate(AUDIT_JS, {'find': 'searchKey'})
        check(sk['ok'], f'{tag}: search is a round key of >= 44 px in the bottom-right corner ({sk["keys"]})')
        shot(page, 'library-stacks')
        page.click('#pageLibrary .stk[data-section="mixtapes"]'); page.wait_for_timeout(900)
        check(page.evaluate(f"{APP}.shell().current") == 'mixtapes', f'{tag}: tapping the Mixtapes stack opens Mixtapes')
        page.evaluate('window.__runoutBack && window.__runoutBack()'); page.wait_for_timeout(600)
        check(page.evaluate(f"{APP}.shell().current") == 'library', f'{tag}: Back returns to the stacks')
        page.evaluate(f"{APP}.shell().go('albums')"); page.wait_for_timeout(900)
    step('stacks', s_stacks)

    # ── 4. Search ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_search():
        open_search(page); page.wait_for_timeout(500)
        def q(text, kind):
            page.fill('.so-input', text); page.wait_for_timeout(500)
            rows = page.locator(f'.so-row[data-type="{kind}"]').count()
            return rows
        check(q('tide table 3', 'song') >= 1, f'{tag}: search finds a song ("tide table 3")')
        shot(page, 'search-song')
        check(q('orchard hum', 'album') >= 1, f'{tag}: search finds an album ("orchard hum")')
        check(q('mara quill', 'artist') >= 1, f'{tag}: search finds an artist ("mara quill")')
        shot(page, 'search-artist')
        check(q('cold front', 'artist') >= 1 and q('double set', 'album') >= 1, f'{tag}: the two-disc set is found as an album and its artist')
        check(q('ada north', 'artist') >= 1, f'{tag}: a track artist from the multi-artist set is found')
        page.fill('.so-input', 'lamplight'); page.wait_for_timeout(900)
        st = page.locator('.so-row[data-type="station"]').count()
        check(st >= 1, f'{tag}: search finds a radio station ("lamplight", {st} rows)')
        shot(page, 'search-station')
        page.fill('.so-input', 'tide table 3'); page.wait_for_timeout(500)
        page.locator('.so-row[data-type="song"]').first.click(); page.wait_for_timeout(2500)
        check(not page.evaluate("document.querySelector('.search-ov') && !document.querySelector('.search-ov').classList.contains('hidden')"), f'{tag}: choosing a result closes the overlay')
        check(pstate(page)['playing'] or pstate(page)['starting'], f'{tag}: ... and plays the song')
        # Esc closes
        page.keyboard.press('Control+k'); page.wait_for_timeout(400)
        check(page.evaluate("!document.querySelector('.search-ov').classList.contains('hidden')"), f'{tag}: Ctrl+K opens the overlay')
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
    step('search', s_search)

    # ── 5. Mixtapes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def toast(): return note_text(page, '^Added')      # the editor's notes go to the app's one toast (#rtToast)
    def gauges(): return page.eval_on_selector_all('.ed-gauge', 'els => els.map(e => e.innerText.replace(/\\n+/g, " | "))')
    def stored(): return json.loads(page.evaluate('localStorage.getItem("runout.mixtapes")') or 'null')
    def s_mix_build():
        drawer_to(page, 'mixtapes'); page.wait_for_timeout(500)
        page.tap('#mtNew'); page.wait_for_selector('.ed'); page.wait_for_timeout(300)
        page.fill('.ed-tape-tab input[aria-label="Title"]', 'Three Albums'); page.locator('.ed-len', has_text='C30').tap()
        page.tap('#edtab-add'); page.wait_for_timeout(300)
        for q in ['night shift', 'tidal', 'orchard hum']:
            page.fill('.pk-q', q); page.wait_for_timeout(450)
            page.locator('.pk-addall').first.tap(); page.wait_for_timeout(350)
        t = toast()
        check(t.startswith('Added'), f'{tag}: three albums via search are added to side A (C-tape cap is 40 songs a side, 15 min on a C30): "{t}"')
        g = gauges(); check('21 songs' in g[0] and '19 left' in g[0], f'{tag}: side A holds the 21 short songs, 19 of the 40 left ({g[0]})')
        shot(page, 'mixtape-cap')
        page.locator('.pk-sidebtn').nth(1).tap()
        page.fill('.pk-q', 'short cuts'); page.wait_for_timeout(450); page.locator('.pk-addall').first.tap(); page.wait_for_timeout(350)
        g = gauges(); check('B' in ' '.join(g) or len(g) >= 2, f'{tag}: side B takes songs ({g})')
        page.tap('#edtab-style'); page.wait_for_timeout(600)
        page.locator('.ed-sty').nth(6).tap(); page.locator('.ed-pens button').nth(1).tap(); page.wait_for_timeout(300)
        shot(page, 'mixtape-style')
        page.tap('.ed-bar .sv'); page.wait_for_selector('.ed', state='detached'); page.wait_for_timeout(800)
        m = [x for x in stored()['mixtapes'] if x['name'] == 'Three Albums'][0]
        check(len(m['sides']['A']) == 21 and len(m['sides']['B']) == 4, f'{tag}: saved: side A {len(m["sides"]["A"])} songs, side B {len(m["sides"]["B"])} songs')
        shot(page, 'mixtape-shelf')
    step('mixtape build', s_mix_build)
    def s_mix_crate():
        # the Stack view is a crate of jackets: the saved tape is the popped case, its name and song count beside it, "Edit look" opens Style
        crate = page.evaluate("""(() => { const t = document.querySelector('#pageMixtapes .tc'); if (!t) return null;
          const p = t.querySelector('.tc-case.popped'); return { cases: t.querySelectorAll('.tc-case .cj .cj-tape svg[data-cassette]').length,
          popped: p ? p.getAttribute('aria-label') : '', name: t.querySelector('.tc-name').textContent, meta: t.querySelector('.tc-meta').textContent,
          spine: p ? p.querySelector('.cj-name').textContent : '' }; })()""")
        check(bool(crate) and crate['cases'] >= 1 and crate['popped'].startswith('Mixtape: Three Albums'), f'{tag}: the crate pops out the saved tape in its jacket ({crate})')
        check(bool(crate) and crate['name'] == 'Three Albums' and '25 songs' in crate['meta'] and 'three albums' in crate['spine'].lower(), f'{tag}: the popped tape names itself, its songs and its spine')
        # (no shot here: the crate is the screen the saved shelf shot just showed; R5-19 stopped the identical pair)
        page.tap('#pageMixtapes .tc-pill'); page.wait_for_selector('.ed'); page.wait_for_timeout(500)
        check(page.evaluate("document.getElementById('edtab-style').getAttribute('aria-selected')") == 'true' and page.locator('.ed-sty').count() >= 30, f'{tag}: Edit look opens the editor on its Style tab')
        page.keyboard.press('Escape'); page.wait_for_selector('.ed', state='detached'); page.wait_for_timeout(400)
        # pinch out (Ctrl + wheel down = the desktop pinch) over the crate: the shared shelf's grid of jackets
        x, y, _, _ = center(page, '#pageMixtapes .tc-case.popped')
        page.mouse.move(x, y); page.keyboard.down('Control'); page.mouse.wheel(0, 120); page.keyboard.up('Control'); page.wait_for_timeout(600)
        n_tapes = len(stored()['mixtapes'])
        g = page.evaluate("(() => { const s = document.querySelector('#pageMixtapes .shelf'); return s && !s.hidden ? [s.dataset.rung, s.querySelectorAll('.shelf-tile .cj').length] : null; })()")
        check(g is not None and g[0] == 'grid' and g[1] == n_tapes, f'{tag}: pinching out of the crate opens the mixtapes grid ({g}, {n_tapes} tapes)')
        shot(page, 'mixtape-grid')
        check_spines(page, tag, 'the mixtapes grid')
        page.locator('#pageMixtapes .shelf-tile', has_text='Three Albums').first.click(); page.wait_for_timeout(500)
        check(page.evaluate("document.querySelector('#pageMixtapes .shelf').hidden") and (page.get_attribute('#pageMixtapes .tc-case.popped', 'aria-label') or '').startswith('Mixtape: Three Albums'), f'{tag}: picking a tape in the grid brings the crate back on it')
    step('mixtape crate', s_mix_crate)
    def s_mix_stack():
        # the owner's stack of cassette jackets: with more tapes saved, each one behind the chosen tape shows its spine strip above it.
        # Tapes are made from the scanned albums (Make a tape), screenshotted at 5+ and 20+ tapes, then the saved list is put back as it was.
        page.evaluate(f"(() => {{ const m = {APP}.state.mixtapes; window.__tapesBefore = [m.list.slice(), localStorage.getItem('runout.mixtapes'), m.sel]; }})()")
        def make_until(k):
            page.evaluate(f"""(() => {{ const a = {APP}, m = a.state.mixtapes; let guard = 0;
              while (m.list.length < {k} && guard++ < 60) {{ const it = a.shelf[guard % a.shelf.length]; if (it) m.makeAlbumTape(it); }} }})()""")   # the "Tape made" note stays up: the audit judges it where it lands (R5-19)
            page.wait_for_timeout(900)
            return page.evaluate("""(() => { const t = document.querySelector('#pageMixtapes .tc'); if (!t) return null; const R = (e) => e.getBoundingClientRect();
              const cs = [...t.querySelectorAll('.tc-case')].filter(e => e.style.visibility !== 'hidden' && +getComputedStyle(e).opacity > 0.05).map(R).sort((a, b) => a.top - b.top);
              const p = t.querySelector('.tc-case.popped'); const pr = p && R(p);
              return { cases: cs.length, gaps: cs.slice(1).map((r, i) => Math.round(r.top - cs[i].top)), lefts: [...new Set(cs.map(r => Math.round(r.left)))].length, poppedBottom: !!pr && Math.abs(pr.bottom - Math.max(...cs.map(r => r.bottom))) < 2 }; })()""")
        st5 = make_until(6)
        check(st5 and st5['cases'] >= 5 and st5['poppedBottom'] and all(8 <= g <= 60 for g in st5['gaps'][:-1]), f'{tag}: with 6 tapes the jackets read as a stack: the chosen one whole at the front, the others a spine apart above it ({st5})')
        shot(page, 'mixtape-stack-6', vs='mixtape-shelf')
        check_spines(page, tag, 'the stack of 6 tapes')
        st20 = make_until(20)
        check(st20 and st20['cases'] >= 7 and st20['poppedBottom'], f'{tag}: with 20 tapes the stack shows as many spines as fit ({st20})')
        shot(page, 'mixtape-stack-20', vs='mixtape-stack-6')
        check_spines(page, tag, 'the stack of 20 tapes')
        # a swipe down pulls the next tape off the stack
        x, y, _, _ = center(page, '#pageMixtapes .tc-case.popped')
        # compare the chosen tape itself, not its name: twenty tapes made from seven albums share names, so two neighbours can read alike
        sel_js = f"(() => {{ const m = {APP}.state.mixtapes, s = m.sel; return [typeof s === 'object' && s ? (s.id || JSON.stringify(s)) : String(s), document.querySelector('#pageMixtapes .tc-name').textContent]; }})()"
        s0, n0 = page.evaluate(sel_js)
        T.drag(T.line(x, y - 60, x, y + 40, 8)); page.wait_for_timeout(900)
        s1, n1 = page.evaluate(sel_js)
        check(s1 != s0, f'{tag}: a swipe down on the stack brings the next tape to the front ("{n0}" {s0} -> "{n1}" {s1})')
        page.evaluate(f"""(() => {{ const m = {APP}.state.mixtapes, [l, raw, sel] = window.__tapesBefore; m.list = l; if (raw == null) localStorage.removeItem('runout.mixtapes'); else localStorage.setItem('runout.mixtapes', raw);
          m.sel = sel; m.render(); }})()""")
        page.wait_for_timeout(600)
    step('mixtape stack', s_mix_stack)
    def s_mix_search():
        open_search(page); page.wait_for_timeout(400)
        page.fill('.so-input', 'three albums'); page.wait_for_timeout(600)
        check(page.locator('.so-row[data-type="mixtape"]').count() >= 1, f'{tag}: search finds the new mixtape')
        shot(page, 'search-mixtape')
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
    step('mixtape search', s_mix_search)
    def s_mix_play():
        page.tap('#mtNew'); page.wait_for_selector('.ed'); page.wait_for_timeout(300)
        page.fill('.ed-tape-tab input[aria-label="Title"]', 'Blips'); page.locator('.ed-len', has_text='C30').tap()
        page.tap('#edtab-add'); page.wait_for_timeout(300)
        def add(title):
            page.fill('.pk-q', title); page.wait_for_timeout(400); page.locator('.pk-rowbtn', has_text=title).first.tap(); page.wait_for_timeout(250)
        add('Blip One'); add('Blip Two'); page.locator('.pk-sidebtn').nth(1).tap(); add('Blip Three'); add('Blip Four')
        page.tap('.ed-bar .sv'); page.wait_for_selector('.ed', state='detached'); page.wait_for_timeout(700)
        # stop the vinyl so the tape has the sound
        open_tape(page, 'Blips'); page.wait_for_timeout(1800)
        # the player's look is Pocket by default (.sk-walkman); every look marks the side in the deck with [data-side][data-on="true"] and its
        # keys with [data-key] (.down while pressed / latched), and spells FLIP TAPE in [data-part=side-msg]
        side = lambda: page.evaluate("""() => { const l = document.querySelector('.tp [data-side][data-on="true"]'); return l ? l.getAttribute('data-side') : ''; }""")
        auto = lambda: page.evaluate("document.querySelector('.tp [data-key=auto]').classList.contains('down')")
        playing = lambda: page.evaluate("document.querySelector('.tp [data-key=play]').classList.contains('down')")
        check(playing() and rms(page) > 0.005 and side() == 'A' and auto(), f'{tag}: the tape plays side A with AUTO on (rms {rms(page):.3f})')
        shot(page, 'cassette-side-a')
        # the Albums Play/Stop key must act on the tape that owns the engine, never show a stale platter (UX review item 1)
        lbl = lambda: page.evaluate("document.getElementById('tt-playLbl').textContent")
        tt_click = lambda: page.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', {bubbles: true}))")
        check(lbl() == 'Stop' and 'Blips' in page.evaluate("document.querySelector('.tt-now-title').textContent"), f'{tag}: while a tape plays the Albums key says Stop and the stage names the tape ({lbl()!r})')
        tt_click(); page.wait_for_timeout(900)
        paused = page.evaluate('(() => { const p = window.__rt.app().state.mixtapes.play; return !!(p && p.paused); })()')
        check(not playing() and lbl() == 'Play' and paused, f'{tag}: Stop on the stage pauses the tape (paused {paused}, label {lbl()!r})')
        tt_click(); page.wait_for_timeout(900)
        check(playing() and lbl() == 'Stop' and rms(page) > 0.005, f'{tag}: Play on the stage resumes the tape')
        page.wait_for_function('() => { const l = document.querySelector(\'.tp [data-side][data-on="true"]\'); return !!l && l.getAttribute("data-side") === "B"; }', timeout=30000)
        page.wait_for_timeout(500)
        check(side() == 'B' and playing(), f'{tag}: AUTO on: the end of side A flips to side B and keeps playing')
        shot(page, 'cassette-auto-flipped')
        page.wait_for_function("() => !document.querySelector('.tp [data-key=play]').classList.contains('down')", timeout=30000)
        check(not playing(), f'{tag}: the end of side B stops')
        page.locator('.tp [data-key=auto]').click(); page.wait_for_timeout(400)
        check(not auto(), f'{tag}: AUTO releases')
        page.locator('.tp [data-key=flip]').click(); page.wait_for_timeout(1500)
        check(side() == 'A', f'{tag}: FLIP turns the tape (now side {side()})')
        page.locator('.tp [data-key=play]').click(); page.wait_for_timeout(1500)
        page.wait_for_function('() => { const t = document.querySelector(".tp [data-part=side-msg]"); return !!t && t.textContent === "FLIP TAPE"; }', timeout=30000)   # it blinks: polled
        shot(page, 'cassette-flip-tape')
        check(not playing() and side() == 'A', f'{tag}: AUTO off: side A ends and waits with "FLIP TAPE"')
        page.evaluate("document.querySelector('.tp .btn-close').click()"); page.wait_for_timeout(600)
    step('mixtape play', s_mix_play)

    # ── 6. Radio ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_radio():
        radio_ready(page)
        shot(page, 'radio-dial')
        check(radio_tune(page, 'canned|meridian-91-5'), f'{tag}: the tuner tunes to the pre-written show Lamplight (canned|meridian-91-5)')
        page.click('.tuner-play')
        page.wait_for_selector('.pw-label', state='visible', timeout=10000)
        page.wait_for_function('document.querySelector(".ai-now-title") && document.querySelector(".ai-now-title").textContent !== "Tuning in…"', timeout=25000)
        page.evaluate('''() => { window.__fast = []; const ctx = window.__bus.context; setInterval(() => window.__fast.push(window.__bus.gain.value), 40); }''')
        ducked = False; t1 = time.time()
        bus = '({g: window.__bus ? window.__bus.gain.value : null, sp: !!window.speechSynthesis.speaking})'
        while time.time() - t1 < 40 and not ducked:
            s = page.evaluate(bus)
            if s['sp'] and s['g'] is not None and s['g'] < 0.4: ducked = True; shot(page, 'radio-ducked')
            time.sleep(0.1)
        check(page.inner_text('.pw-label') != '' and rms(page) >= 0, f'{tag}: a canned station plays ("{page.inner_text(".pw-label")}")')
        check(ducked, f'{tag}: the music ducks while a host speaks (fake speech)')
        # the "playing" screenshot is a later moment: the host has finished and the music is back up (not the ducked moment again)
        back, t2, s = False, time.time(), {}
        while time.time() - t2 < 45 and not back:
            s = page.evaluate(bus)
            back = not s['sp'] and s['g'] is not None and s['g'] > 0.9
            if not back: time.sleep(0.1)
        check(back, f'{tag}: after the host speaks the music comes back up (gain {s.get("g")}, speaking {s.get("sp")})')
        page.wait_for_timeout(800)
        shot(page, 'radio-playing', vs='radio-ducked')
        radio_stop(page)
        check(page.evaluate(f'!{APP}.radio().station'), f'{tag}: the set\'s Stop key takes the station off air (sign-off, then stop)')
    step('radio', s_radio)

    # ── 6b. Radio tuner: the tab's own view, a drag-to-tune band; ctrl+wheel down over it zooms out to the shared shelf of tiles ────────
    def s_radio_tuner():
        drawer_to(page, 'radio'); page.wait_for_selector('.tuner-glass[role=slider]', timeout=10000)
        page.wait_for_function('document.querySelectorAll(".tuner .tn-st").length >= 6', timeout=10000)
        page.evaluate("document.querySelector('.lib-grid-wrap').scrollTop = 0"); page.wait_for_timeout(300)
        g = page.evaluate('''() => { const g = document.querySelector('.tuner-glass'), r = g.getBoundingClientRect(), p = document.querySelector('.tuner-play'), pr = p.getBoundingClientRect();
            return { vt: g.getAttribute('aria-valuetext'), w: r.width, h: r.height, marks: document.querySelectorAll('.tuner .tn-st').length, play: [Math.round(pr.width), Math.round(pr.height), p.textContent.trim(), !p.hidden],
                     mono: getComputedStyle(document.querySelector('.tuner-freq')).fontFamily, needle: getComputedStyle(document.querySelector('.tuner-needle')).backgroundImage } }''')
        check(bool(g['vt']) and (' FM, ' in g['vt'] or ' AM, ' in g['vt']), f'{tag}: the tuner is a slider naming frequency and station ("{g["vt"]}")')
        check(g['marks'] >= 6 and g['w'] > 200 and g['h'] >= 96, f'{tag}: the glass is laid out ({g["w"]:.0f}x{g["h"]:.0f}) with every offline show marked ({g["marks"]})')
        check(g['play'][3] and g['play'][1] >= 44 and 'Play' in g['play'][2], f'{tag}: one Play pill under the needle ({g["play"]})')
        check('mono' in g['mono'].lower(), f'{tag}: the frequency is in the mono face ({g["mono"][:40]})')
        page.focus('.tuner-glass'); page.keyboard.press('ArrowRight'); page.wait_for_timeout(700)
        vt2 = page.get_attribute('.tuner-glass', 'aria-valuetext')
        check(vt2 != g['vt'] and 'no station' not in vt2, f'{tag}: the right arrow steps to the next station ("{vt2}")')
        on_air = page.evaluate("(() => { const n = document.querySelector('.tuner [data-part=\"on-air\"]'); return !!n && n.dataset.on === 'true'; })()")
        check(not on_air and page.evaluate(f'!{APP}.radio() || !{APP}.radio().station'), f'{tag}: settling on a station does not start it')
        shot(page, 'radio-tuner')
        page.evaluate('''() => { const g = document.querySelector('.tuner-glass'), r = g.getBoundingClientRect();
            g.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, ctrlKey: true, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }''')
        page.wait_for_selector('#paneRadio .shelf:not([hidden])', timeout=3000); page.wait_for_timeout(400)
        tiles = page.locator('#paneRadio .shelf .shelf-tile, #paneRadio .shelf .shelf-row').count()
        check(tiles >= 6, f'{tag}: ctrl+wheel down over the tuner zooms out to the radio shelf ({tiles} stations)')
        shot(page, 'radio-shelf')
        pick = page.evaluate("(() => { const b = document.querySelectorAll('#paneRadio .shelf .shelf-tile, #paneRadio .shelf .shelf-row')[1]; const t = b.querySelector('.shelf-name').textContent; b.click(); return t; })()")
        page.wait_for_timeout(500)
        vt3 = page.get_attribute('.tuner-glass', 'aria-valuetext')
        check(page.locator('#paneRadio .shelf:not([hidden])').count() == 0 and vt3.endswith(', ' + pick), f'{tag}: picking a tile closes the shelf and tunes the band to it ("{vt3}")')
        check(page.evaluate(f'!{APP}.radio() || !{APP}.radio().station'), f'{tag}: ...without starting it')
    step('radio tuner', s_radio_tuner)

    # ── 6c. Calling in to You Radio, typed (the harness has no microphone, so the sheet's typed fallback is used): the playing station's
    #       Call in key opens the Hyle sheet ("Say something for the hosts"), a typed request that names a song in the library is matched and
    #       shown as next up, and the call waits for the next break. The station is stopped and the flag put back afterwards. ────────────
    def s_radio_call():
        radio_ready(page)      # You and You City are always on the dial; preset 1 is You
        page.wait_for_function('(() => { const b = document.querySelector(\'.set-preset[data-n="1"]\'); return !!b && !b.disabled && /You/.test(b.getAttribute("aria-label") || ""); })()', timeout=10000)
        page.click('.set-preset[data-n="1"]'); page.wait_for_timeout(400)
        check('You' in (page.get_attribute('.tuner-glass', 'aria-valuetext') or ''), f'{tag}: preset 1 tunes to You ("{page.get_attribute(".tuner-glass", "aria-valuetext")}")')
        page.click('.tuner-play')
        page.wait_for_selector('.set-keys [data-act="call-in"]', timeout=15000)
        page.wait_for_function('document.querySelector(".ai-now-title") && document.querySelector(".ai-now-title").textContent !== "Tuning in…"', timeout=25000)
        title = page.evaluate(f'(() => {{ const t = ({APP}).library.tracks.find((x) => x && x.file && !x.relink && /^[A-Za-z0-9 ]+$/.test(x.title || "")); return t ? t.title : null; }})()')
        page.click('.set-keys [data-act="call-in"]')
        page.wait_for_selector('.call-sheet[role=dialog]', timeout=5000)
        st = page.inner_text('.call-sheet [data-part="call-status"]')
        check((st.startswith('Say something for the hosts') or 'type' in st.lower()) and not st.startswith('On air'), f'{tag}: the call sheet opens, and says nothing is on air before it is sent ("{st}") (R9-17)')
        check(page.locator('.call-sheet .hy-info[data-part="call-privacy"]').count() == 1, f'{tag}: the privacy note is behind a Hyle info key')
        shot(page, 'radio-call-sheet')
        if page.get_attribute('.call-sheet', 'data-state') == 'ready': page.click('.call-sheet [data-act="alt"]')   # Type instead (no microphone here)
        page.wait_for_selector('.call-sheet textarea:not([hidden])', timeout=3000)
        page.fill('.call-sheet textarea', f'Hello! Could you play {title} please' if title else 'Hello from the tour')
        page.click('.call-sheet [data-act="main"]')
        page.wait_for_function('document.querySelector(".call-sheet") && document.querySelector(".call-sheet").dataset.state === "sent"', timeout=5000)
        st2 = page.inner_text('.call-sheet [data-part="call-status"]')
        check('On air in the next break' in st2, f'{tag}: a typed call is sent and waits for the next break ("{st2}")')
        if title:
            req = page.inner_text('.call-sheet [data-part="call-request"]')
            check(title in req, f'{tag}: the typed request is matched in the library and shown as next up ("{req}")')
        shot(page, 'radio-call-sent')
        page.click('.call-sheet [data-act="main"]')   # Done
        page.wait_for_function('!document.querySelector(".call-sheet")', timeout=3000)
        note = page.inner_text('.ai-panel [data-part="call-row-note"]')
        check('next break' in note, f'{tag}: the station card says the call is on air in the next break ("{note}")')
        radio_stop(page)
    step('radio call', s_radio_call)

    # ── 6c. Songs: the arc, the section's bespoke view. A rotary dial hugging the bottom edge, spokes All / Genre / Artist / Year on its inner ring,
    #        the songs under its pointer listed above it; ctrl+wheel down (fingers together) zooms out to the full list, Back zooms back in ────────
    def s_songs_arc():
        drawer_to(page, 'songs'); page.wait_for_function(f'{APP}.songs && {APP}.songs()', timeout=10000)
        page.evaluate(f"{APP}.songs().setLayout('arc')"); page.wait_for_selector('.sa-knob[role=slider]', timeout=10000)
        page.wait_for_function('document.querySelectorAll(".sa .sa-tk").length >= 3 && document.querySelectorAll(".sa .sa-row").length >= 1', timeout=10000)
        page.wait_for_timeout(300)
        g = page.evaluate('''() => { const p = document.querySelector('#pageSongs').getBoundingClientRect(), a = document.querySelector('.sa'), d = document.querySelector('.sa-dial').getBoundingClientRect(),
              k = document.querySelector('.sa-knob'), sp = [...document.querySelectorAll('.sa-spoke')], pl = document.querySelector('.sa-play').getBoundingClientRect(), small = [];
            for (const e of document.querySelectorAll('.sa-spoke, .sa-play, .sa-row, .sa-views .hy-cell')) { const r = e.getBoundingClientRect(); if (r.width && (r.width < 44 || r.height < 44)) small.push(e.className + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); }
            return { orient: a.dataset.orient, page: [p.left, p.top, p.right, p.bottom], dial: [d.left, d.top, d.right, d.bottom, d.width, d.height], vt: k.getAttribute('aria-valuetext'),
                     spokes: sp.map((b) => [b.textContent, b.getAttribute('aria-checked')]), group: document.querySelector('.sa-spk').getAttribute('role'), rows: document.querySelectorAll('.sa-row').length,
                     ticks: document.querySelectorAll('.sa-tk').length, on: document.querySelectorAll('.sa-tk.on').length, play: [Math.round(pl.width), Math.round(pl.height)], small,
                     listHidden: document.querySelector('.sg').hidden, pointer: getComputedStyle(document.querySelector('.sa-pointer')).fill,
                     mono: getComputedStyle(document.querySelector('.sa-tk text') || document.querySelector('.sa-meta')).fontFamily } }''')
        check(g['orient'] == 'portrait' and g['listHidden'], f'{tag}: Songs opens on the arc, portrait ({g["orient"]})')
        check(abs(g['dial'][3] - g['page'][3]) < 90 and g['dial'][4] > w * 0.9 and 150 <= g['dial'][5] <= 260, f'{tag}: the dial hugs the bottom edge, full width ({[round(x) for x in g["dial"]]} in page {[round(x) for x in g["page"]]})')
        check(g['group'] == 'radiogroup' and [x[0] for x in g['spokes']] == ['All', 'Genre', 'Artist', 'Year'] and sum(1 for x in g['spokes'] if x[1] == 'true') == 1, f'{tag}: four category spokes, one chosen ({g["spokes"]})')
        check(bool(g['vt']) and g['ticks'] >= 3 and g['on'] == 1 and g['rows'] >= 1, f'{tag}: the slider names its value ("{g["vt"]}"), {g["ticks"]} ticks, {g["rows"]} songs under the pointer')
        check(not g['small'], f'{tag}: the arc\'s controls are >= 44 px ({g["small"][:4]})')
        check('mono' in g['mono'].lower(), f'{tag}: the scale is in the mono face ({g["mono"][:40]})')
        shot(page, 'songs-arc')
        page.focus('.sa-knob'); page.keyboard.press('ArrowRight'); page.wait_for_timeout(600)
        vt2 = page.get_attribute('.sa-knob', 'aria-valuetext')
        check(vt2 != g['vt'] or g['ticks'] <= 1, f'{tag}: the right arrow spins to the next value ("{g["vt"]}" -> "{vt2}")')
        page.click('.sa-spoke[data-cat="genre"]'); page.wait_for_timeout(600)
        vt3 = page.get_attribute('.sa-knob', 'aria-valuetext')
        check(vt3.startswith('Genre ') and page.get_attribute('.sa-spoke[data-cat="genre"]', 'aria-checked') == 'true', f'{tag}: the Genre spoke shows genres ("{vt3}")')
        shot(page, 'songs-arc-genre')
        first = page.evaluate("document.querySelector('.sa-row .sa-t').textContent")
        page.click('.sa-row'); page.wait_for_timeout(2500)
        check(pstate(page)['playing'] or pstate(page)['starting'], f'{tag}: a tap on a song under the pointer plays it ("{first}")')
        # the zoom ladder (shared with Fylz and Fotoz): arc -> grid -> list, one ctrl+wheel notch (fingers together) a rung; Back walks it in again
        notch = '''(s) => { const a = document.querySelector(s), r = a.getBoundingClientRect();
            a.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, ctrlKey: true, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }'''
        page.evaluate(notch, '.sa-main')
        page.wait_for_selector('.sg:not([hidden]) .sg-item', timeout=4000); page.wait_for_timeout(400)
        check(page.evaluate(f"{APP}.songs().layout") == 'grid' and page.evaluate("document.querySelector('.sa').hidden"), f'{tag}: ctrl+wheel down over the arc zooms out one rung, to the grid of songs')
        shot(page, 'songs-grid')
        page.wait_for_timeout(350)      # the wheel gesture settles (250 ms) before the next notch
        page.evaluate(notch, '.sg')
        page.wait_for_function(f"{APP}.songs().layout === 'list'", timeout=4000); page.wait_for_timeout(400)
        check(page.evaluate(f"{APP}.songs().layout") == 'list', f'{tag}: a second notch zooms out to the full list')
        shot(page, 'songs-list')
        page.evaluate('window.__runoutBack()'); page.wait_for_timeout(500)
        check(page.evaluate(f"{APP}.songs().layout") == 'grid' and page.evaluate(f"{APP}.shell().current") == 'songs', f'{tag}: Back from the list zooms in one rung, to the grid ({page.evaluate(f"{APP}.songs().layout")})')
        page.evaluate('window.__runoutBack()'); page.wait_for_timeout(500)
        check(page.evaluate(f"{APP}.songs().layout") == 'arc' and page.evaluate(f"{APP}.shell().current") == 'songs', f'{tag}: Back from the grid zooms back in to the arc, still on Songs ({page.evaluate(f"{APP}.songs().layout")}, {page.evaluate(f"{APP}.shell().current")})')
    step('songs arc', s_songs_arc)

    # ── 6b. Lyrics, karaoke, Right now and the newer Settings groups ─────────────────────────────────────────────────────────────────────
    def s_lyrics_rightnow():
        page.click('.page:not([hidden]) .ly-key'); page.wait_for_selector('.ly-ov:not([hidden])', timeout=8000); page.wait_for_timeout(1500)
        check(page.evaluate("!document.querySelector('.ly-ov').hidden"), f'{tag}: the lyrics key opens the lyrics sheet')
        shot(page, 'lyrics')
        LYK = """(() => { const ks = [...document.querySelectorAll('.ly-ov .ly-trans .ly-tk')]; return ks.map(b => { const r = b.getBoundingClientRect();
          return { label: b.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), on: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.ly-tk') === b, dis: b.disabled }; }); })()"""
        PLAYING = f"(() => {{ const a = {APP}, p = a.state.mixtapes && a.state.mixtapes.play; return p && !p.ended ? !p.paused : a.state.view === 'cd' ? !!a.state.cdPlaying : !!(a.stage.player.playing || a.stage.player.starting); }})()"
        def lyrics_keys(view):
            ks = page.evaluate(LYK)
            check([k['label'] for k in ks] in (['Previous song', 'Pause', 'Next song'], ['Previous song', 'Play', 'Next song']) and all(k['w'] >= 44 and k['h'] >= 44 and k['on'] and not k['dis'] for k in ks),
                  f'{tag}: the {view} sheet has Previous, Play/Pause and Next, each at least 44 px and on screen ({ks}) (R6-08)')
            # R7: the round search key shares the play keys' row, centre on centre, and none of them runs into it
            al = page.evaluate("""(() => { const k = document.querySelector('.rt-search-float'); const ks = [...document.querySelectorAll('.ly-ov .ly-trans .ly-tk')];
              if (!k || !ks.length || getComputedStyle(k).display === 'none') return null; const r = k.getBoundingClientRect(), c = (b) => (b.top + b.bottom) / 2;
              const rs = ks.map((e) => e.getBoundingClientRect()); return { dy: Math.round(Math.max(...rs.map((b) => Math.abs(c(b) - c(r)))) * 10) / 10,
                gap: Math.round(Math.min(...rs.map((b) => r.left - b.right))) }; })()""")
            check(al is not None and al['dy'] <= 3 and al['gap'] >= 8, f'{tag}: the {view} sheet\'s play keys sit on the search key\'s row, centre on centre, clear of it ({al}) (R7)')
            was = page.evaluate(PLAYING)
            page.click('.ly-ov .ly-play'); page.wait_for_timeout(900)
            now = page.evaluate(PLAYING); lbl = page.evaluate("document.querySelector('.ly-ov .ly-play').getAttribute('aria-label')")
            check(now != was and lbl == ('Pause' if now else 'Play'), f'{tag}: the {view} sheet\'s Play/Pause key {"starts" if not was else "pauses"} the song and says what it will do next ({was} -> {now}, key "{lbl}")')
            page.click('.ly-ov .ly-play'); page.wait_for_timeout(900)
        lyrics_keys('lyrics')
        page.click('.ly-ov .ly-kbtn'); page.wait_for_timeout(800)
        check(page.evaluate("document.querySelector('.ly-ov').classList.contains('karaoke')"), f'{tag}: Karaoke switches the sheet to the karaoke view')
        lyrics_keys('karaoke')
        nq0 = page.evaluate(f"(() => {{ const q = {APP}.state.queue; return q ? [q.index, q.items.length] : null; }})()")
        if nq0 and nq0[0] + 1 < nq0[1] and not page.evaluate(f'!!({APP}.state.mixtapes.play && !{APP}.state.mixtapes.play.ended)'):
            page.click('.ly-ov .ly-next'); page.wait_for_timeout(2500)
            nq1 = page.evaluate(f"(() => {{ const q = {APP}.state.queue; return q ? [q.index, q.items.length] : null; }})()")
            check(nq1 and nq1[0] == nq0[0] + 1, f'{tag}: the karaoke sheet\'s Next moves to the next song ({nq0} -> {nq1}) (R6-08)')
        shot(page, 'karaoke')
        page.click('.ly-ov .ly-close'); page.wait_for_timeout(500)
        check(page.evaluate("document.querySelector('.ly-ov').hidden"), f'{tag}: the lyrics sheet closes')
        page.evaluate(f"{APP}.songs().setLayout('list')"); page.wait_for_selector('.sg:not([hidden]) .sg-item', timeout=4000)
        if page.locator('.sg-rightnow').count():
            page.click('.sg-rightnow'); page.wait_for_timeout(2500)
            shot(page, 'right-now')
            # R2-03: the record wears the playing song's own album and the display shows its number on that album, never the demo label / queue place
            rec = page.evaluate(f"{APP}.record()"); title = page.evaluate(f"(() => {{ const q = {APP}.state.queue; return q ? q.items[q.index].title : null; }})()")
            want = next(((al[1], i) for al in ALBUMS for i, t in enumerate(al[7]) if t[0] == title), None)
            check(bool(rec) and rec['rightNow'] and want is not None and rec['label'] and want[0] in rec['label']['title'] and rec['trackIndex'] == want[1] and rec['painted'],
                  f'{tag}: a Right now song plays on its own album\'s label with its own track number ("{title}" -> {want}; record {rec})')
            rn = page.evaluate("(() => { const m = document.getElementById('rightNowMark'); return m && !m.hidden ? m.textContent : null; })()")
            check(bool(rn) and rn.startswith('Right now'), f'{tag}: the Right now mark stays on the player while its queue plays ({rn!r}) (R2-25)')
            if rn:
                page.click('#rightNowMark'); page.wait_for_selector('#rightNowCard:not([hidden])', timeout=3000)
                rs = page.evaluate("[...document.querySelectorAll('#rightNowCard .rn-reasons li')].map((e) => e.textContent)")
                check(len(rs) >= 1 and page.locator('#rightNowCard .rn-calmer').is_visible() and page.locator('#rightNowCard .rn-more').is_visible(), f'{tag}: a tap on the mark shows why ({rs}) and offers Calmer / More energy')
                shot(page, 'right-now-card')
                page.click('#rightNowCard .rn-calmer'); page.wait_for_timeout(1200)
                check('calmer' in page.evaluate("document.getElementById('rightNowMark').textContent").lower(), f'{tag}: Calmer re-picks and the mark says so')
                page.click('#rightNowCard .rn-close'); page.wait_for_timeout(300)
            sn = page.evaluate("(() => { const s = [...document.querySelectorAll('.rt-snack, #rtToast')].find((e) => e.offsetParent !== null || getComputedStyle(e).display !== 'none'); const a = document.getElementById('pageAlbums'); if (!s || !a || a.hidden || a.dataset.lib === '1') return null; return s.getBoundingClientRect().bottom; })()")
            check(sn is None or sn < h * 0.4, f'{tag}: on the turntable a pop-up note sits under the header, clear of the deck keys (bottom {sn})')
        page.evaluate(f"{APP}.songs().setLayout('arc')"); page.wait_for_timeout(300)
        drawer_to(page, 'settings'); page.wait_for_timeout(800)
        for name, fn in (('Sources', 'settings-sources'), ('Right now', 'settings-right-now'), ('Radio', 'settings-radio')):
            ok = page.evaluate("""(n) => { const d = [...document.querySelectorAll('.st-page details')].find((x) => (x.querySelector('summary') || {}).textContent?.trim().toLowerCase().startsWith(n.toLowerCase()));
                if (!d) return false; d.open = true; d.scrollIntoView({ block: 'start' }); return true; }""", name)
            page.wait_for_timeout(400)
            if ok: shot(page, fn)
            check(ok, f'{tag}: Settings has a {name} group')
    step('lyrics and right now', s_lyrics_rightnow)

    # ── 7. Booth ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_booth():
        drawer_to(page, 'albums'); page.wait_for_timeout(500)
        x, y, _, _ = center(page, '#tt-playBtn')
        if not pstate(page)['playing']: T.tap(x, y); page.wait_for_timeout(2000)
        drawer_to(page, 'booth'); page.wait_for_selector('.fx-row', timeout=10000)
        shot(page, 'booth-menu')
        page.click('.fx-row[data-id="repeat"]'); page.wait_for_timeout(1200)
        page.wait_for_selector('.fx-pad', timeout=5000)
        px, py, pw, ph = center(page, '.fx-pad')
        T.down((px, py - pw * 0.25)); page.wait_for_timeout(700)
        eng = page.evaluate('(() => { const c = window.__runoutFx.controller; return { engaged: c.engaged, mode: c.mode, div: c.hold && c.hold.div }; })()')
        shot(page, 'booth-beat-repeat')
        T.up(); page.wait_for_timeout(500)
        check(eng['engaged'] is True and eng['mode'] == 'repeat', f'{tag}: beat repeat engages from a real pad touch ({eng})')
        check(page.evaluate('window.__runoutFx.controller.engaged') is False, f'{tag}: ... and releases')
    step('booth', s_booth)

    # ── 8. Settings ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_settings():
        drawer_to(page, 'settings'); page.wait_for_selector('.st-page'); page.wait_for_timeout(400)
        shot(page, 'settings')
        # Privacy says where the keys and the server password are kept (a browser: its storage, not encrypted; the phone app: the Keystore)
        page.evaluate("(() => { for (const d of document.querySelectorAll('.st-group')) if (d.dataset.group === 'privacy-about') d.open = true; document.querySelector('[data-part=\"secrets-line\"]').scrollIntoView({ block: 'center' }); })()"); page.wait_for_timeout(500)
        sl = page.inner_text('[data-part="secrets-line"]')
        check('not encrypted' in sl and 'phone app encrypts' in sl, f'{tag}: Settings > Privacy says where keys and passwords are kept ({sl!r})')
        shot(page, 'settings-privacy', vs=None)
        page.evaluate("(() => { document.querySelector('.st-group[data-group=\"privacy-about\"]').open = false; document.querySelector('.st-page').scrollIntoView(); window.scrollTo(0, 0); })()"); page.wait_for_timeout(300)
        set_theme(page, 'light'); page.wait_for_timeout(400)
        check(page.evaluate('document.documentElement.dataset.theme') == 'light', f'{tag}: Light applies live')
        shot(page, 'settings-light')
        page.click('.st-sw[data-id="orange"]'); page.wait_for_timeout(400)
        check(page.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--violet").trim().toUpperCase()') == '#FE5031', f'{tag}: accent orange applies live')
        shot(page, 'settings-accent')
        page.click('.st-btn:has-text("Import JSON")'); page.wait_for_selector('#themeOverlay:not(.hidden)')
        theme = json.dumps({'version': 1, 'name': 'Tour Blue', 'colors': {m: {'primary': '#3366FF', 'secondary': '#33AAFF', 'tertiary': '#33FFAA', 'background': '#101828' if m == 'dark' else '#EEF2FF', 'surface': '#182236' if m == 'dark' else '#FFFFFF', 'surfaceVariant': '#22304A' if m == 'dark' else '#DDE5FF', 'onBackground': '#F0F4FF' if m == 'dark' else '#101828', 'onSurface': '#F0F4FF' if m == 'dark' else '#101828', 'onSurfaceVariant': '#AAB4CC' if m == 'dark' else '#44506A', 'outline': '#44506A' if m == 'dark' else '#AAB4CC', 'error': '#FF5566'} for m in ('dark', 'light')}})
        page.fill('#themeInput', theme); page.click('#themePreviewBtn'); page.wait_for_timeout(300)
        check(page.inner_text('#themePreviewText') == theme and page.locator('#themeApplyBtn').is_enabled(), f'{tag}: custom theme import shows the exact text as a preview')
        shot(page, 'settings-theme-preview')
        page.click('#themeApplyBtn'); page.wait_for_timeout(500)
        check('Tour Blue' in page.inner_text('.st-group[data-group="appearance"]'), f'{tag}: the custom theme is applied')
        page.click('.st-sw[data-id="orange"]')
        set_theme(page, 'dark'); page.wait_for_timeout(300)
    step('settings', s_settings)

    # ── 9. lock, AOD, wake, unlock ────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_lock():
        drawer_to(page, 'albums'); page.wait_for_timeout(700)
        # The Booth step's Play on a platter left holding a station's song loads the FOCUSED album (here the Cold Front CD set: by design, a stopped
        # station's leftover is not a record), so the stage is the CD player and has no platter keys. This step locks the PLATTER: put a vinyl album on it.
        if pstate(page)['view'] != 'vinyl':
            open_search(page); page.fill('.so-input', 'tide table 3'); page.wait_for_timeout(500)
            page.locator('.so-row[data-type="song"]').first.click(); page.wait_for_timeout(2500)
        check(pstate(page)['view'] == 'vinyl', f'{tag}: lock step starts on the vinyl platter (view {pstate(page)["view"]})')
        page.evaluate("() => { const real = Date.now.bind(Date); window.__off = 0; Date.now = () => real() + window.__off; }")
        kx, ky, _, _ = center(page, '.page:not([hidden]) .dm-key'); T.tap(kx, ky); time.sleep(0.4)
        check(page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: the lock key locks')
        shot(page, 'locked-albums')
        cx0, cy0 = stage_pt(page, 700, 300)
        T.down((cx0, cy0)); time.sleep(0.05); T.move((cx0 + 8, cy0 + 20)); time.sleep(0.05); T.move((cx0 + 12, cy0 + 40)); time.sleep(0.05)
        scr = page.evaluate(f'{APP}.stage.isScratching()'); T.up(); time.sleep(0.2)
        T.pinch(w / 2, h / 2, 90, 20); time.sleep(0.9)
        check(not scr and pstate(page)['z'] == 0, f'{tag}: locked: the disc and pinch are frozen')
        x, y, _, _ = center(page, '#tt-playBtn'); was = pstate(page)['playing']; T.tap(x, y); time.sleep(1.2)
        check(pstate(page)['playing'] != was or pstate(page)['starting'], f'{tag}: locked: Play / Stop still works')
        x, y, _, _ = center(page, '#tt-b45'); T.tap(x, y); time.sleep(0.4)
        check(round(pstate(page)['rpm']) == 45, f'{tag}: locked: the speed keys work')
        x, y, _, _ = center(page, '#tt-b33'); T.tap(x, y); time.sleep(0.3)
        page.evaluate("() => { window.__off += 61000; runoutDeviceMode.machine.tick(Date.now()); }"); time.sleep(1.0)
        check(page.evaluate('runoutDeviceMode.state.aod'), f'{tag}: the always-on display starts after the idle time')
        shot(page, 'aod-albums')
        sx, sy = page.evaluate("""([w, h]) => { for (let y = h * 0.3; y < h * 0.9; y += 17) for (let x = w * 0.2; x < w * 0.8; x += 19) { const e = document.elementFromPoint(x, y); if (e && !runoutDeviceMode.isAllowed(e)) return [x, y]; } return [w / 2, h / 2]; }""", [w, h])
        T.tap(sx, sy); time.sleep(0.12); T.tap(sx, sy + 2); time.sleep(0.7)
        check(not page.evaluate('runoutDeviceMode.state.aod') and page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: a double tap wakes it (still locked)')
        kx, ky, _, _ = center(page, '.page:not([hidden]) .dm-key'); T.down((kx, ky)); time.sleep(1.0); T.up(); time.sleep(0.4)
        check(not page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: hold the key to unlock')
        # scratching still works afterwards
        cx0, cy0 = stage_pt(page, 700, 300)
        T.down((cx0, cy0)); time.sleep(0.05); T.move((cx0 + 8, cy0 + 20)); time.sleep(0.05); T.move((cx0 + 12, cy0 + 40)); time.sleep(0.05)
        check(page.evaluate(f'{APP}.stage.isScratching()'), f'{tag}: after unlock the disc scratches again'); T.up(); time.sleep(0.3)
    step('lock', s_lock)

    # ── 10. reload: persistence ────────────────────────────────────────────────────────────────────────────────────────────────────────────
    def s_persist():
        if tag.startswith('412'):           # the heap at the END of the interactive tour (before the reload below throws the page's heap away)
            cdp0 = page.context.new_cdp_session(page); cdp0.send('HeapProfiler.enable'); cdp0.send('HeapProfiler.collectGarbage'); time.sleep(0.4)
            h0 = cdp0.send('Runtime.getHeapUsage'); METRICS['js_heap_used_mb_end_of_tour_before_reload'] = round(h0['usedSize'] / 1048576, 1); METRICS['js_heap_total_mb_end_of_tour'] = round(h0['totalSize'] / 1048576, 1)
            print(f"     JS heap at the end of the tour, before the reload (after GC): {METRICS['js_heap_used_mb_end_of_tour_before_reload']} MB used / {METRICS['js_heap_total_mb_end_of_tour']} MB total", flush=True)
            check(METRICS['js_heap_used_mb_end_of_tour_before_reload'] < 250, f'{tag}: JS heap at the end of the tour {METRICS["js_heap_used_mb_end_of_tour_before_reload"]} MB (< 250)')
        before = {'albums': page.evaluate(f'{APP}.albums.length'), 'speed': page.evaluate('localStorage.getItem("runout.tt.speed")'),
                  'theme': page.evaluate('document.documentElement.dataset.theme'), 'tapes': [m['name'] for m in json.loads(page.evaluate('localStorage.getItem("runout.mixtapes")'))['mixtapes']]}
        page.reload(); page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent) && window.__rt'); page.wait_for_timeout(2500)
        after = {'albums': page.evaluate(f'{APP}.albums.length'), 'speed': page.evaluate('localStorage.getItem("runout.tt.speed")'),
                 'theme': page.evaluate('document.documentElement.dataset.theme'), 'tapes': [m['name'] for m in json.loads(page.evaluate('localStorage.getItem("runout.mixtapes")'))['mixtapes']]}
        check(after['albums'] >= 7 and after['albums'] == before['albums'], f'{tag}: the library comes back after a reload ({before["albums"]} -> {after["albums"]} albums, tracks "need re-link")')
        check(after['tapes'] == before['tapes'] and 'Three Albums' in after['tapes'] and 'Blips' in after['tapes'], f'{tag}: the mixtapes persist ({after["tapes"]})')
        check(after['theme'] == before['theme'] and after['speed'] == before['speed'], f'{tag}: theme and speed persist ({after["theme"]}, {after["speed"]})')
        check(not page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: a fresh launch starts unlocked')
        drawer_to(page, 'settings'); page.wait_for_timeout(300)
        check('Tour Blue' in page.inner_text('.st-group[data-group="appearance"]'), f'{tag}: the custom theme persists')
        drawer_to(page, 'albums'); page.wait_for_timeout(400)
        shot(page, 'after-reload')
    step('persistence', s_persist)

    # ── measurements (portrait 412x915 only) ───────────────────────────────────────────────────────────────────────────────────────────────
    if tag.startswith('412') :
        def s_measure():
            cdp = page.context.new_cdp_session(page)
            x, y, _, _ = center(page, '#tt-playBtn')
            if not pstate(page)['playing']: T.tap(x, y); time.sleep(2.0)
            page.evaluate("""() => { const s = window.__rt.app().stage; const o = s.update; window.__upd = { n: 0, sum: 0, max: 0 }; s.update = function(...a) { const t = performance.now(); const r = o.apply(this, a); const d = performance.now() - t; window.__upd.n++; window.__upd.sum += d; if (d > window.__upd.max) window.__upd.max = d; return r; };
              window.__fr = { n: 0, long: 0 }; let last = performance.now(); const loop = (t) => { window.__fr.n++; if (t - last > 50) window.__fr.long++; last = t; window.__fr.on && requestAnimationFrame(loop); }; window.__fr.on = true; requestAnimationFrame(loop); }""")
            time.sleep(6)
            u = page.evaluate('({ ...window.__upd, fr: window.__fr.n, long: window.__fr.long })'); page.evaluate('window.__fr.on = false')
            METRICS['stage_update_ms_avg'] = round(u['sum'] / max(1, u['n']), 3); METRICS['stage_update_ms_max'] = round(u['max'], 2)
            METRICS['frames_per_s_playing'] = round(u['fr'] / 6, 1); METRICS['frames_over_50ms'] = u['long']
            print(f"     rAF cost on the Albums stage while playing: avg {METRICS['stage_update_ms_avg']} ms/frame, max {METRICS['stage_update_ms_max']} ms, {METRICS['frames_per_s_playing']} frames/s, {u['long']} frames > 50 ms (headless CPU renderer; the frame rate here is the machine's, not a phone's)", flush=True)
            check(METRICS['stage_update_ms_avg'] < 8, f'{tag}: the Albums stage costs {METRICS["stage_update_ms_avg"]} ms per frame on average (< 8 ms budget on this machine)')
            cdp.send('HeapProfiler.enable'); cdp.send('HeapProfiler.collectGarbage'); time.sleep(0.5)
            h_ = cdp.send('Runtime.getHeapUsage'); METRICS['js_heap_used_mb_after_reload'] = round(h_['usedSize'] / 1048576, 1); METRICS['js_heap_total_mb'] = round(h_['totalSize'] / 1048576, 1)
            print(f"     JS heap after reload + playing (after GC): {METRICS['js_heap_used_mb_after_reload']} MB used / {METRICS['js_heap_total_mb']} MB total", flush=True)
            check(METRICS['js_heap_used_mb_after_reload'] < 200, f'{tag}: JS heap after the tour {METRICS["js_heap_used_mb_after_reload"]} MB (< 200)')
        step('measure', s_measure)
    ctx.close()

def tour_landscape(b):
    w, h, tag = 915, 412, 'landscape-915x412'
    print(f'\n=== tour {tag} ===', flush=True)
    shot = shooter(tag, lambda fn: PUBLISH)
    ctx, page, _ = boot(b, w, h, tag, wt_done=True); T = Touch(page)
    def s():
        shot(page, 'albums')
        check(page.evaluate(f'{APP}.stage.portrait') is False, f'{tag}: the stage is landscape')
        sw = page.evaluate("document.querySelector('.tt-wrap').getBoundingClientRect().width")
        check(sw > w * 0.9, f'{tag}: Albums takes the full width ({sw:.0f} of {w})')
        x, y, _, _ = center(page, '#tt-playBtn'); T.tap(x, y); time.sleep(2.0)
        check(pstate(page)['playing'] and rms(page) > 0.005, f'{tag}: Play works and is audible')
        shot(page, 'playing')
        # R6-08: the lyrics sheet's Previous / Play-Pause / Next are on screen and at least 44 px at every landscape size, in both views
        page.click('.page:not([hidden]) .ly-key'); page.wait_for_selector('.ly-ov:not([hidden])', timeout=8000); page.wait_for_timeout(800)
        # R7-07: the demo record plays, so the sheet names it and says why there are no lyrics, never "Nothing playing"
        lyt = page.evaluate("[document.querySelector('.ly-ov .ly-title').textContent, (document.querySelector('.ly-ov .ly-msg:not([hidden])') || {}).textContent || '']")
        check(lyt[0] == 'Demo record' and 'demo record' in lyt[1].lower(), f'{tag}: with the demo record playing, the lyrics sheet names it and says it has no lyrics ({lyt})')
        LYK = """(() => [...document.querySelectorAll('.ly-ov .ly-trans .ly-tk')].map(b => { const r = b.getBoundingClientRect();
          return { label: b.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), dis: b.disabled,
            on: r.left >= 0 && r.right <= innerWidth + 0.5 && r.top >= 0 && r.bottom <= innerHeight + 0.5 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.ly-tk') === b }; }))()"""
        for (vw, vh) in ((915, 412), (896, 405), (846, 390), (780, 360)):
            page.set_viewport_size({'width': vw, 'height': vh}); page.wait_for_timeout(500)
            for view in ('lyrics', 'karaoke'):
                if (view == 'karaoke') != page.evaluate("document.querySelector('.ly-ov').classList.contains('karaoke')"): page.click('.ly-ov .ly-kbtn'); page.wait_for_timeout(400)
                ks = page.evaluate(LYK)
                check(len(ks) == 3 and all(k['w'] >= 44 and k['h'] >= 44 and k['on'] and not k['dis'] for k in ks), f'{tag}: at {vw}x{vh} the {view} sheet shows Previous, Play/Pause and Next, on screen and at least 44 px ({ks}) (R6-08)')
            if (vw, vh) == (780, 360): shot(page, 'karaoke-780x360')
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(400)
        page.click('.ly-ov .ly-play'); page.wait_for_timeout(900)
        check(not pstate(page)['playing'] and page.evaluate("document.querySelector('.ly-ov .ly-play').getAttribute('aria-label')") == 'Play', f'{tag}: the sheet\'s Pause stops the record (R6-08)')
        page.click('.ly-ov .ly-play'); page.wait_for_timeout(1500)
        check(pstate(page)['playing'], f'{tag}: ... and its Play starts it again')
        if page.evaluate("document.querySelector('.ly-ov').classList.contains('karaoke')"): page.click('.ly-ov .ly-kbtn'); page.wait_for_timeout(300)
        page.click('.ly-ov .ly-close'); page.wait_for_timeout(500)
        cx0, cy0 = stage_pt(page, 700, 300)
        inside = 0 <= cx0 <= w and 0 <= cy0 <= h
        if inside:
            T.down((cx0, cy0)); time.sleep(0.05)
            for i in range(1, 10): T.move((cx0 + 6 * i, cy0 + 10 * i)); time.sleep(0.03)
            check(page.evaluate(f'{APP}.stage.isScratching()'), f'{tag}: the disc scratches'); T.up(); time.sleep(0.4)
        T.pinch(w / 2, h / 2, 120, 25); page.wait_for_timeout(1400)
        check(pstate(page)['z'] == 1, f'{tag}: pinch to the library')
        shot(page, 'library')
        check_empty_records(page, tag)
        # the record bin: scan the test library, pinch out past the carousel, run a finger along the bin, take a record out
        scan_chip(page); page.wait_for_timeout(800)
        page.mouse.move(w * 0.5, h * 0.55); page.keyboard.down('Control'); page.mouse.wheel(0, 120); page.keyboard.up('Control'); page.wait_for_timeout(700)
        rb = page.evaluate("(() => { const s = document.querySelector('#pageAlbums .shelf'); const f = s && s.querySelector('.rbin-bin'); return s && !s.hidden && f ? { rung: s.dataset.rung, n: f.querySelectorAll('.rbin-sl').length } : null; })()")
        check(rb and rb['rung'] == 'bin' and rb['n'] >= 5, f'{tag}: pinching out past the carousel opens the record bin ({rb})')
        # R5-15: the scan's "Found N songs" is still up: it stands clear of the header (under the bin, over its caption), never in the header row
        nt = page.evaluate("""(() => { const t = document.getElementById('rtToast'); if (!t || t.hidden || !t.textContent) return null;
          const r = t.getBoundingClientRect(), hd = document.querySelector('.page:not([hidden]) > .page-head').getBoundingClientRect();
          return { text: t.textContent, zone: t.dataset.zone, top: Math.round(r.top), headBottom: Math.round(hd.bottom) }; })()""")
        check(nt is not None and nt['zone'] != 'header' and nt['top'] >= nt['headBottom'], f'{tag}: the scan note in the record bin stands clear of the header ({nt})')
        shot(page, 'record-bin')
        r = page.evaluate("(() => { const r = document.querySelector('.rbin').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()")
        y = r[1] + r[3] * 0.35
        T.down((r[0] + r[2] * 0.15, y)); time.sleep(0.05)
        for i in range(1, 13): T.move((r[0] + r[2] * (0.15 + 0.05 * i), y)); time.sleep(0.03)
        time.sleep(0.5)
        fan = page.evaluate("(() => { const els = [...document.querySelectorAll('.rbin-sl')].filter(e => e.style.display !== 'none'); const sel = document.querySelector('.rbin-sl[aria-selected=true]');"
                            " const R = (e) => e.getBoundingClientRect(); const xs = els.map(e => R(e).left).sort((a, b) => a - b); const gaps = xs.slice(1).map((x, i) => x - xs[i]);"
                            " return { cur: sel && sel.getAttribute('aria-label'), maxGap: Math.max(...gaps), minGap: Math.min(...gaps), w: sel && R(sel).width }; })()")
        shot(page, 'record-bin-fanned', vs='record-bin')
        T.up(); time.sleep(0.6)
        check(fan['cur'] and fan['maxGap'] > fan['minGap'] * 3, f'{tag}: the bin fans open around the finger (gaps {fan["minGap"]:.0f}..{fan["maxGap"]:.0f} px, on "{fan["cur"]}")')
        title = page.evaluate("document.querySelector('.rbin-cap-t').textContent")
        sx, sy = center(page, '.rbin-sl[aria-selected=true]')[:2]
        T.tap(sx, sy - 10); page.wait_for_timeout(2500)
        S = pstate(page)
        check(S['z'] == 0 and title.strip().lower() in str(S['album']).lower(), f'{tag}: a tap takes "{title}" out of the bin and puts it on the player (z {S["z"]}, album {S["album"]})')
        shot(page, 'record-from-bin')
        T.pinch(w / 2, h / 2, 25, 160); page.wait_for_timeout(1400)
        open_search(page); page.wait_for_timeout(400)
        page.fill('.so-input', 'lamplight'); page.wait_for_timeout(700); shot(page, 'search')
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
        page.evaluate("() => { const real = Date.now.bind(Date); window.__off = 0; Date.now = () => real() + window.__off; }")
        kx, ky, _, _ = center(page, '.page:not([hidden]) .dm-key'); T.tap(kx, ky); time.sleep(0.4)
        page.evaluate("() => { window.__off += 61000; runoutDeviceMode.machine.tick(Date.now()); }"); time.sleep(1.0)
        shot(page, 'aod')
        check(page.evaluate('runoutDeviceMode.state.aod'), f'{tag}: AOD in landscape')
        page.evaluate('runoutDeviceMode.unlock()'); time.sleep(0.5)
        check(not page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: unlocked')
    step('landscape', s)
    def s_arc():   # Songs in landscape: the arc hugs the LEFT edge, the songs to its right
        drawer_to(page, 'songs'); page.wait_for_function(f'{APP}.songs && {APP}.songs()', timeout=10000)
        page.evaluate(f"{APP}.songs().setLayout('arc')"); page.wait_for_selector('.sa-knob[role=slider]', timeout=10000); page.wait_for_timeout(600)
        g = page.evaluate('''() => { const p = document.querySelector('#pageSongs').getBoundingClientRect(), d = document.querySelector('.sa-dial').getBoundingClientRect(), m = document.querySelector('.sa-main').getBoundingClientRect();
            return { orient: document.querySelector('.sa').dataset.orient, page: [p.left, p.top, p.right, p.bottom], dial: [d.left, d.top, d.right, d.bottom, d.width, d.height], main: [m.left, m.right] } }''')
        check(g['orient'] == 'landscape' and abs(g['dial'][0] - g['page'][0]) < 4 and g['dial'][5] > (g['page'][3] - g['page'][1]) * 0.5 and g['main'][0] >= g['dial'][2] - 1,
              f'{tag}: the arc hugs the left edge, the songs to its right ({g})')
        shot(page, 'songs-arc')
        drawer_to(page, 'albums')
    step('landscape songs arc', s_arc)
    ctx.close()

# R4-06: what stands on a landscape Records screen, as boxes: nothing off the screen, no two of them overlapping (a title under a key, a chip cut
# by the edge, the caption under the round search key). `sels` names what to measure on this screen (only what is visible counts).
# R8-04: in landscape the view switch lives in the header band. Its box (the row, which takes taps, and the switch in it) must never reach a
# header key's box, and a tap at the middle of every header key must land on that key, not on the switch.
BAND_JS = """() => { const R = (e) => e.getBoundingClientRect(); const p = document.querySelector('#shell .page:not([hidden])'); if (!p) return null;
  const row = p.querySelector(':scope > .vswitch-row:not([hidden])'); if (!row || !row.getClientRects().length || getComputedStyle(row).display === 'none') return { band: false };
  const boxes = [row, row.querySelector('.vswitch')].filter(Boolean).map(R).filter((r) => r.width > 0);
  const keys = [...p.querySelectorAll(':scope > .page-head button, :scope > .page-head .dm-key')].filter((k) => k.getClientRects().length && R(k).width > 0 && getComputedStyle(k).visibility !== 'hidden');
  const name = (k) => (k.getAttribute('aria-label') || k.textContent.trim() || k.className).slice(0, 24);
  const over = [], stolen = [];
  for (const k of keys) { const a = R(k);
    if (boxes.some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5)) over.push(`${name(k)} ${Math.round(a.left)}-${Math.round(a.right)}`);
    const x = (a.left + a.right) / 2, y = (a.top + a.bottom) / 2, hit = document.elementFromPoint(x, y);
    if (hit && row.contains(hit)) stolen.push(name(k)); }
  const r = R(row); return { band: true, row: [Math.round(r.left), Math.round(r.right)], keys: keys.length, over, stolen }; }"""

def check_band(page, where):
    """R8-04: the view switch's band never lies over a header key (landscape)."""
    g = page.evaluate(BAND_JS)
    if not g or not g.get('band'): return g
    check(not g['over'] and not g['stolen'], f'{where}: the view switch (x {g["row"][0]}-{g["row"][1]}) stays clear of all {g["keys"]} header keys (over {g["over"]}; taps taken {g["stolen"]})')
    return g

LAND_GEOM_JS = """(sels) => { const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden], [inert]');
  const items = [];
  for (const s of sels) for (const e of document.querySelectorAll(s)) if (vis(e)) { const r = e.getBoundingClientRect(); if (r.width && r.height) items.push({ n: s.split(' ').pop(), l: r.left, t: r.top, r: r.right, b: r.bottom }); }
  const off = items.filter((a) => a.l < -0.5 || a.t < -0.5 || a.r > innerWidth + 0.5 || a.b > innerHeight + 0.5).map((a) => `${a.n} ${Math.round(a.l)},${Math.round(a.t)}-${Math.round(a.r)},${Math.round(a.b)}`);
  const hit = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) { const a = items[i], b = items[j];
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1) hit.push(a.n + ' / ' + b.n); }
  return { n: items.length, off, hit, names: items.map((a) => a.n) }; }"""
KEY = '.page:not([hidden]) .rt-search-key'
CAROUSEL_SELS = ['#pageAlbums .tl-title', '#pageAlbums .tl-sub', '#pageAlbums .tl-playalb', '#pageAlbums .tl-maketape', '#pageAlbums .tl-flip', '#pageAlbums .tl-scan',
                 '#pageAlbums .tl-toolkey', '#pageAlbums .tl-foot', '#pageAlbums .tl-cv[aria-selected="true"]', KEY]
BIN_SELS = ['#pageAlbums .rbin-cap-t', '#pageAlbums .rbin-cap-s', '#pageAlbums .rbin-sl[aria-selected="true"]', KEY]
EMPTY_SELS = ['#pageAlbums .tl-cv[aria-selected="true"]', '#emptyRecords .er-title', '#emptyRecords .er-body', '#emptyRecords .er-scan', '#emptyRecords .er-demo', KEY]

def tour_small_landscape(b):
    """R4-06: Records on smaller landscape phones (a 360-wide phone turned sideways, then RedMagic-like sizes) and with a 75-character album
    title: the empty library, the carousel and the record bin, nothing cut by the screen's edge and no text under a control."""
    w, h, tag = 780, 360, 'landscape-780x360'
    print(f'\n=== tour {tag} (long titles) ===', flush=True)
    make_tour_fixtures(TLIB_LONG, LONG_ALBUMS)
    shot = shooter(tag, lambda fn: False)
    ctx, page, _ = boot(b, w, h, tag, wt_done=True, dsf=1)
    def geom(sels, what):
        g = page.evaluate(LAND_GEOM_JS, sels)
        vw = page.viewport_size
        check(g['n'] >= len(sels) - 1 and not g['off'] and not g['hit'], f'{tag} {vw["width"]}x{vw["height"]}: {what}: nothing off the screen, nothing overlapping ({g["n"]} boxes; off {g["off"]}; overlaps {g["hit"]})')
        return g
    def s():
        page.click('#btnLibrary'); page.wait_for_function(f'{APP}.stage.player.z === 1', timeout=5000); page.wait_for_timeout(900)
        geom(EMPTY_SELS, 'the empty Records library (the demo cover in its tray, the card)')
        fl = page.evaluate("document.querySelector('#pageAlbums .tl-flow').getBoundingClientRect().left")
        check(fl >= 4, f'{tag}: the empty library\'s tray stands clear of the left edge ({fl:.0f} px)')
        shot(page, 'records-empty')
        with page.expect_file_chooser() as fc: page.click('#emptyRecords .er-scan')
        fc.value.set_files(TLIB_LONG)
        page.wait_for_function(f'{APP}.albums.length >= 3 && {APP}.albums.every(a => !a.builtin)', timeout=40000); page.wait_for_timeout(1500)
        landed = page.evaluate(f'(() => ({{ section: {APP}.shell().current, z: {APP}.stage.player.z, focus: {APP}.tlib.getFocus() }}))()')
        check(landed['section'] == 'albums' and landed['z'] == 1 and landed['focus'] == 0, f'{tag}: a scan from Records ends in Records, on the first album (R4-20: {landed})')
        if landed['section'] == 'library': open_records(page)
        li = page.evaluate(f'{APP}.albums.findIndex(a => a.title === {json.dumps(LONG_TITLE)})')
        page.evaluate(f'{APP}.tlib.focus({li}, {{ animate: false }})'); page.wait_for_timeout(700)
        for (W, H) in [(780, 360), (846, 390), (915, 412)]:
            page.set_viewport_size({'width': W, 'height': H}); page.wait_for_timeout(900)
            geom(CAROUSEL_SELS, 'the carousel with a 75-character title (title, keys, toolbar, library line, search key)')
            check_band(page, f'{tag} {W}x{H} carousel')
            row = page.evaluate("['.tl-playalb', '.tl-maketape', '.tl-flip'].map(s => Math.round(document.querySelector('#pageAlbums ' + s).getBoundingClientRect().top))")
            check(max(row) - min(row) <= 2, f'{tag} {W}x{H}: Play album, Make tape and the Tracklist key stand in one row (tops {row})')
            if W == 780: shot(page, 'carousel-long-title')
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(700)
        page.click('#pageAlbums .shelf-rungs [data-rung="bin"]'); page.wait_for_timeout(900)
        cap = page.evaluate("(document.querySelector('#pageAlbums .rbin-cap-t') || {}).textContent || ''")
        check(cap.startswith('Lift Your'), f'{tag}: the record bin opens on the record in front ({cap[:30]!r})')
        for (W, H) in [(780, 360), (846, 390), (896, 405), (915, 412)]:
            page.set_viewport_size({'width': W, 'height': H}); page.wait_for_timeout(700)
            geom(BIN_SELS, 'the record bin (the sleeve in front, its caption, the search key)')
            check_band(page, f'{tag} {W}x{H} record bin')
            if W == 780: shot(page, 'bin-long-title')
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
        # a short page: with the mini player up, the "Tape made" card makes the page room and the records library stands far shorter; the
        # column beside the tray steps down (library.js fitMeta) so the title, the keys and the library line never run over each other
        page.set_viewport_size({'width': w, 'height': h}); page.wait_for_timeout(700)
        if page.evaluate(f'{APP}.stage.player.z') < 0.5: page.click('#btnLibrary'); page.wait_for_timeout(1200)
        page.evaluate(f'{APP}.tlib.focus({li}, {{ animate: false }})'); page.wait_for_timeout(700)
        page.locator('#pageAlbums .tl-playalb').tap(); page.wait_for_timeout(2200)
        page.click('#btnLibrary'); page.wait_for_timeout(1200)
        page.evaluate(f'{APP}.tlib.focus({li}, {{ animate: false }})'); page.wait_for_timeout(700)
        page.locator('#pageAlbums .tl-maketape').tap(); page.wait_for_timeout(1000)
        lib_h = page.evaluate("Math.round(document.querySelector('#pageAlbums .tl-lib').getBoundingClientRect().height)")
        g = page.evaluate(LAND_GEOM_JS, CAROUSEL_SELS)
        keys = page.evaluate("['.tl-playalb', '.tl-maketape', '.tl-flip', '.tl-title'].every(s => { const e = document.querySelector('#pageAlbums ' + s); return e && e.getClientRects().length; })")
        check(keys and not g['off'] and not g['hit'], f'{tag}: with the mini player and the "Tape made" card up the records library is {lib_h} px tall, and its title, keys and library line still stand clear of each other (off {g["off"]}; overlaps {g["hit"]})')
        shot(page, 'carousel-short-page')
    step('small landscape records', s)
    ctx.close()

# ═══ R5-19: the sweeps: every section in the light theme (360 and 412) and in landscape (915 x 412 dark, 780 x 360 light) ═══════════════════
# Each screen is audited like every other shot (overflow, notes over controls, contrast, colour-only choices, targets, the search key), and
# the theme is measured from the picture itself: in Light every browse screen (the Library, Records' five rungs and the sleeve's back,
# Mixtapes, Songs, Radio, Booth, Settings, Search) is light; the players (the turntable, the tape deck) stay dark. A real "Make tape" puts
# the "Tape made" note up, and the next screens are shot while it may still be there, so the audit judges the note where it lands.
def shade(path, box=None):
    """The mean grey of a screenshot (0 black .. 1 white), over `box` (x0, y0, x1, y1 in CSS px) or the whole picture."""
    from PIL import Image
    im = Image.open(path).convert('L')
    if box: im = im.crop(tuple(int(v) for v in box))
    px = list(im.getdata())
    return sum(px) / (255.0 * max(1, len(px)))

# the action card (src/ui/snackbar.js, pinned by src/ui/toast.js pinCard) and the room the page made for it
SNACK_JS = """(() => { const s = [...document.querySelectorAll('.rt-snack')].find((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden');
  return { snack: !!s, text: s ? s.textContent.trim().slice(0, 80) : '', lift: !!document.querySelector('[data-card-lift]') }; })()"""

def phase_sweep(b, w, h, theme):
    tag = f'sweep-{theme}-{w}x{h}'
    print(f'\n=== {tag} ===', flush=True)
    shot0 = shooter(tag, lambda fn: False)
    ctx, page, _ = boot(b, w, h, tag, wt_done=True)
    T = Touch(page)
    last = {}
    def shot(name, vs='prev', want=None):
        shot0(page, name, vs=vs)
        if w > h: check_band(page, f'{tag} {name}')      # R8-04: every landscape screen with a view switch
        path = sorted(f for f in os.listdir(SHOTS) if f.startswith(tag + '-') and f.endswith(f'-{name}.png'))[-1]
        top = 112 if h > w else 56     # below the header (and the view-switch bar): the screen's own ground
        g = shade(os.path.join(SHOTS, path), (0, top, w, h))
        last[name] = g
        if want == 'light': check(g > 0.45, f'{tag}: {name} follows the light theme (mean grey {g:.2f} under the header; the dark records library read 0.2)')
        if want == 'dark': check(g < 0.35, f'{tag}: {name} stays dark in every theme (mean grey {g:.2f})')
        return g
    br = 'light' if theme == 'light' else None
    def s():
        zoom_to_library(page, T, w, h); scan_chip(page)
        if theme == 'light':
            drawer_to(page, 'settings'); set_theme(page, 'light'); page.wait_for_timeout(600)
            check(page.evaluate('document.documentElement.dataset.theme') == 'light', f'{tag}: Light applies')
        drawer_to(page, 'library'); page.wait_for_timeout(500); shot('library', want=br)
        open_records(page)
        for r in ['bespoke', 'bin', 'grid', 'grid-small', 'list']:
            page.click(f'#pageAlbums .vswitch-rung[data-rung="{r}"]'); page.wait_for_timeout(900)
            shot(f'records-{r}', want=br)
        page.click('#pageAlbums .vswitch-rung[data-rung="bespoke"]'); page.wait_for_timeout(900)
        page.click('#pageAlbums .tl-toolkey'); page.wait_for_timeout(500); shot('records-sort-filter', want=br)
        page.click('#pageAlbums .tl-toolkey'); page.wait_for_timeout(400)
        open_sleeve(page); page.wait_for_timeout(400); shot('records-sleeve-back')      # a printed object over the dimmed screen: the audit judges it
        hx, hy = center(page, '.tl-btitle')[:2]
        T.drag(T.line(hx, hy, hx, hy + 90, 8)); page.wait_for_timeout(800)
        # a real Make tape: the note comes up here, and the next screens are shot while it may still be up
        page.locator('#pageAlbums .tl-maketape').tap(); page.wait_for_timeout(700)
        card = page.evaluate(SNACK_JS)
        check(card['snack'] and 'tape made' in card['text'].lower(), f'{tag}: Make tape in Records puts up the "Tape made" card ({card})')
        shot('records-tape-made', vs=None)      # audited with the card up: it covers no control and its words fit
        drawer_to(page, 'mixtapes'); page.wait_for_timeout(900)
        gone = page.evaluate(SNACK_JS)
        check(not gone['snack'] and not gone['lift'], f'{tag}: another section ends the card and gives the page its height back (no .rt-snack, no [data-card-lift]: {gone})')
        shot('mixtapes', want=br)
        drawer_to(page, 'songs'); page.wait_for_function(f'{APP}.songs && {APP}.songs()', timeout=10000)
        for lay in ['arc', 'grid', 'list']:
            page.evaluate(f"{APP}.songs().setLayout('{lay}')"); page.wait_for_timeout(700); shot(f'songs-{lay}', want=br if lay != 'arc' else None)
        radio_ready(page); page.wait_for_timeout(600); shot('radio')
        # R7-08: the radio set fits whole in its scroller (both preset rows, the dial glass), at every landscape size the sweep runs
        rs = page.evaluate("(() => { const s = document.querySelector('#paneRadio .radio-scroll'); return [s.scrollHeight, s.clientHeight]; })()")
        check(rs[0] <= rs[1] + 1, f'{tag}: the radio set fits its screen without a scroll, both preset rows whole (content {rs[0]} px in {rs[1]} px)')
        drawer_to(page, 'booth'); page.wait_for_selector('.fx-row', timeout=10000); page.wait_for_timeout(400)
        idle = page.locator('.fx-idle button')      # nothing plays yet: the pad's own card offers Play (the Booth plays on a spinning record)
        if idle.count() and idle.first.is_visible(): idle.first.click(); page.wait_for_timeout(1200)
        shot('booth')      # the Booth's faceplates are an instrument, dark in every theme; the page around them follows the theme
        drawer_to(page, 'settings'); page.wait_for_timeout(500); shot('settings', want=br)
        open_search(page); page.wait_for_timeout(400); page.fill('.so-input', 'front'); page.wait_for_timeout(600); shot('search', want=br)
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
        # the players stay dark in every theme
        drawer_to(page, 'albums'); page.wait_for_timeout(500)
        if pstate(page)['z'] > 0.5: T.pinch(w / 2, h / 2, 25, 160); page.wait_for_timeout(1400)
        check(pstate(page)['z'] < 0.5, f'{tag}: back on the turntable (z {pstate(page)["z"]})')
        shot('turntable', want='dark' if theme == 'light' else None)
        name = page.evaluate(f"{APP}.state.mixtapes.list.length ? {APP}.state.mixtapes.list[0].name : ''")
        check(bool(name), f'{tag}: the tape made in Records is on the Mixtapes shelf, so the open cassette player is shot too ({name!r})')
        if name:
            drawer_to(page, 'mixtapes'); page.wait_for_timeout(700)
            open_tape(page, name); page.wait_for_timeout(1500)
            shot('tape-deck', want='dark' if theme == 'light' else None)
            page.keyboard.press('Escape'); page.wait_for_timeout(500)
    step(tag, s)
    ctx.close()

# ═══ extra phases ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
def phase_5k(b):
    print('\n=== 5,000-track library ===', flush=True)
    ctx, page, _ = boot(b, 360, 780, '5k')
    n = 5000
    page.evaluate("""async (n) => {
      const tracks = [];
      for (let i = 0; i < n; i++) tracks.push({ id: 'k5-' + i, title: 'Song ' + i + (i % 7 ? ' Night' : ' Dáy'), artist: 'Artist ' + (i % 25), albumArtist: '', album: 'Album ' + (i % 400), path: 'x/Album ' + (i % 400) + '/' + i + '.mp3', genre: ['Rock', 'Jazz', 'Folk'][i % 3], size: 1000 + i, hue: 10, color: '#222233', durationSec: 90 + (i % 20), trackNo: (i % 12) + 1, year: 1980 + (i % 40), added: 1700000000000 + i * 1000 });
      await new Promise((res) => { const r = indexedDB.open('runout-library', 1); r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('handles', { autoIncrement: true }); };
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put({ version: 1, savedAt: 0, tracks }, 'index'); t.oncomplete = () => { r.result.close(); res(); }; }; });
    }""", n)
    t0 = time.time(); page.reload()
    page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent) && window.__rt')
    page.wait_for_function(f'{APP}.albums.length >= 300', timeout=30000); METRICS['boot_with_5k_tracks_s'] = round(time.time() - t0, 2)
    print(f"     boot + restore of 5,000 tracks: {METRICS['boot_with_5k_tracks_s']} s", flush=True)
    T = Touch(page)
    check(page.evaluate(f'{APP}.albums.length') >= 300, f'5k: the coverflow has {page.evaluate(f"{APP}.albums.length")} albums')
    open_search(page); page.wait_for_timeout(1500)
    t0 = time.time(); page.fill('.so-input', 'night artist 4'); page.wait_for_selector('.so-row[data-type="song"]', timeout=8000); dt = time.time() - t0
    METRICS['search_5k_first_results_ms'] = round(dt * 1000)
    t0 = time.time(); page.fill('.so-input', 'song 4999'); page.wait_for_function('() => [...document.querySelectorAll(".so-row")].some(r => /4999/.test(r.textContent))', timeout=8000); dt2 = time.time() - t0
    METRICS['search_5k_second_query_ms'] = round(dt2 * 1000)
    print(f"     search over 5,000 songs: first results {METRICS['search_5k_first_results_ms']} ms, a later query {METRICS['search_5k_second_query_ms']} ms (incl. 120-ish ms debounce and Playwright overhead)", flush=True)
    check(dt < 2.5 and dt2 < 1.5, f'5k: search answers in {dt * 1000:.0f} ms / {dt2 * 1000:.0f} ms')
    capture(page, os.path.join(SHOTS, '5k-search.png'), '5k-search')
    if PUBLISH: shutil.copy(os.path.join(SHOTS, '5k-search.png'), os.path.join(DOCSHOTS, '5k-search.png'))
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    drawer_to(page, 'mixtapes'); page.tap('#mtNew'); page.wait_for_selector('.ed'); page.wait_for_timeout(400)
    page.tap('#edtab-add'); page.wait_for_timeout(1200)
    st = page.eval_on_selector('.pk-status', 'e => e.textContent'); check('5000 songs' in st, f'5k: the picker sees all 5000 songs ({st})')
    t0 = time.time(); page.fill('.pk-q', 'night artist 4'); page.wait_for_function('document.querySelector(".pk-status").textContent.includes("song")'); dt = time.time() - t0
    METRICS['picker_5k_query_ms'] = round(dt * 1000); check(dt < 1.5, f'5k: the picker answers in {dt * 1000:.0f} ms')
    page.locator('.pk-addall').first.tap(); page.wait_for_timeout(300)
    page.tap('#edtab-tape'); page.locator('.ed-len', has_text='C90').tap(); page.tap('#edtab-add'); page.wait_for_timeout(300)
    page.fill('.pk-q', ''); page.wait_for_timeout(400)
    for i in range(3): page.locator('.pk-addall:not([disabled])').first.tap(); page.wait_for_timeout(250)
    t = note_text(page, '40 songs|did not fit', timeout=20000)      # the add notes queue in the app's one toast: wait for the cap's
    check('40 songs' in t or 'did not fit' in t, f'5k: a C90 side cap (time, or 40 songs) holds on a big library ("{t}")')
    ctx.close()

NATIVE_ROWS = r"""
;(() => {
  try { localStorage.setItem('runout.wtDone', '1'); } catch (e) {}
  const wavCache = {}; const rows = []; let n = 0;
  const album = (artist, name, folder, count, over = {}) => { for (let i = 0; i < count; i++, n++) rows.push(makeRow(n, { artist, album: name, title: `${name} ${i + 1}`, name: `0${i + 1} ${name} ${i + 1}.wav`, mime: 'audio/wav', relativePath: folder, track: i + 1, durationMs: 120000, genre: over.genre || 'Rock', year: over.year || 1991, ...over })); };
  album('The Dials', 'Heat Wave', 'Music/The Dials/Heat Wave/', 8, { year: 1993 });
  album('Mara Quill', 'Night Shift', 'Music/Mara Quill/Night Shift/', 6, { genre: 'Jazz', year: 1994 });
  album('Okonkwo', 'Savanna', 'Music/Okonkwo/Savanna/', 5, { genre: 'World', year: 1997 });
  const wav = (row) => { if (!wavCache[row.id]) { const b = makeWav(2, 220 + (row.id % 12) * 40); wavCache[row.id] = b; row.size = b.length; } return wavCache[row.id]; };
  for (const r of rows) wav(r);
  const fake = createFakeNative({ rows, bytesFor: (r) => wav(r), permission: 'prompt', afterRequest: 'granted' });
  window.__fake = fake;
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
"""
def phase_native(b):
    print('\n=== mocked native Android device library ===', flush=True)
    fake_src = open(os.path.join(ROOT, 'test/support/fake-device-native.mjs')).read().replace('export function', 'function')
    ctx, page, _ = boot(b, 412, 860, 'native', init=fake_src + NATIVE_ROWS)
    T = Touch(page)
    page.wait_for_selector('.dv-card', timeout=8000)
    check('Allow access' in page.inner_text('.dv-card'), 'native: the permission card explains first')
    page.locator('.dv-card button').click()
    page.wait_for_function("document.querySelector('.dv-card') === null || document.querySelector('.dv-card').hidden", timeout=30000); page.wait_for_timeout(1500)
    nalb = page.evaluate(f'{APP}.albums.length'); check(nalb == 3, f'native: three device albums reach the coverflow ({nalb})')
    # the first scan lands on the Library stacks (R1-08): the Records stack opens the carousel; otherwise pinch out to it
    if page.evaluate(f'{APP}.shell().current') == 'library': open_records(page)
    else: zoom_to_library(page, T, 412, 860)
    lab = page.inner_text('.tl-scan')
    check('scan phone' in lab.lower(), f'native: the library toolbar button says "{lab.strip()}"')
    check('phone' in page.inner_text('.tl-hint').lower() or page.evaluate("document.querySelector('.tl-hint').hidden || getComputedStyle(document.querySelector('.tl-hint')).display === 'none'"), 'native: the empty-shelf hint (if shown) talks about the phone, not a folder')
    capture(page, os.path.join(SHOTS, 'native-library.png'), 'native-library')
    if PUBLISH: shutil.copy(os.path.join(SHOTS, 'native-library.png'), os.path.join(DOCSHOTS, 'native-library.png'))
    T.pinch(206, 430, 20, 150); page.wait_for_timeout(1200)
    open_search(page); page.wait_for_timeout(500)
    page.fill('.so-input', 'savanna 3'); page.wait_for_timeout(600)
    check(page.locator('.so-row[data-type="song"]').count() >= 1, 'native: device songs are searchable')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    drawer_to(page, 'mixtapes'); page.tap('#mtNew'); page.wait_for_selector('.ed'); page.wait_for_timeout(300)
    page.tap('#edtab-add'); page.wait_for_timeout(500); page.fill('.pk-q', 'heat wave'); page.wait_for_timeout(500)
    check(page.locator('.pk-addall').count() >= 1, 'native: device songs are in the mixtape picker')
    page.locator('.pk-addall').first.tap(); page.wait_for_timeout(300)
    page.tap('.ed-bar .sv'); page.wait_for_selector('.ed', state='detached'); page.wait_for_timeout(700)
    # suggested tapes read year / added / genre from the device rows (the same fields a folder scan produces)
    sug = page.evaluate("() => [...document.querySelectorAll('.mt-sug-chip .mt-sug-open b')].map(e => e.textContent)")
    print('     suggested tapes from device rows:', sug, flush=True)
    check('Fresh Finds' in sug and any(x.startswith('The 199') for x in sug), f'native: device rows feed Fresh Finds and the decade tape ({sug})')
    ctx.close()

def measure_ttI(b):
    ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 915}, device_scale_factor=2, has_touch=True, is_mobile=True)
    ctx.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch (e) {}'); ctx.add_init_script(BUS_HOOK)
    page = ctx.new_page(); watch(page, 'tti'); stub_lrclib(page); stub_radio_browser(page); T = Touch(page)
    t0 = time.time(); page.goto(URL, wait_until='commit')
    page.wait_for_function('window.__rt && window.__rt.app && window.__rt.app().state && window.__rt.app().state.engine', timeout=30000); t_ready = time.time() - t0
    page.wait_for_selector('#tt-playBtn'); x, y, _, _ = center(page, '#tt-playBtn'); T.tap(x, y)
    page.wait_for_function(f'{APP}.stage.player.starting || {APP}.stage.player.playing', timeout=10000); t_inter = time.time() - t0
    nav = page.evaluate("(() => { const n = performance.getEntriesByType('navigation')[0]; const p = Object.fromEntries(performance.getEntriesByType('paint').map(e => [e.name, e.startTime])); return { dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, fcp: p['first-contentful-paint'] || null, requests: performance.getEntriesByType('resource').length, transfer: performance.getEntriesByType('resource').reduce((a, r) => a + (r.transferSize || r.encodedBodySize || 0), 0) }; })()")
    METRICS['first_contentful_paint_ms'] = round(nav['fcp']) if nav['fcp'] else None; METRICS['dom_content_loaded_ms'] = round(nav['dcl']); METRICS['app_ready_s'] = round(t_ready, 2)
    METRICS['time_to_first_interactive_s'] = round(t_inter, 2); METRICS['boot_requests'] = nav['requests']; METRICS['boot_bytes_kb'] = round(nav['transfer'] / 1024)
    print(f"     time to first interactive (Play tapped and acting): {METRICS['time_to_first_interactive_s']} s; app ready {METRICS['app_ready_s']} s; FCP {METRICS['first_contentful_paint_ms']} ms; DCL {METRICS['dom_content_loaded_ms']} ms; {nav['requests']} requests, {METRICS['boot_bytes_kb']} KB at boot", flush=True)
    check(t_inter < 6, f'first interactive in {t_inter:.2f} s (local dev server, headless CPU)')
    ctx.close()

def bytes_shipped():
    r = subprocess.run(['node', os.path.join(ROOT, 'scripts/build-web.mjs')], cwd=ROOT, capture_output=True, text=True)
    www = os.path.join(ROOT, 'www'); tot = 0; files = []
    for d, _, fs in os.walk(www):
        for f in fs:
            p = os.path.join(d, f); s = os.path.getsize(p); tot += s; files.append((s, os.path.relpath(p, www)))
    files.sort(reverse=True)
    js = sum(s for s, p in files if p.endswith('.js'));
    METRICS['www_total_kb'] = round(tot / 1024); METRICS['www_js_kb'] = round(js / 1024); METRICS['www_files'] = len(files); METRICS['www_largest'] = [(p, round(s / 1024)) for s, p in files[:6]]
    print(f"     bytes shipped: www/ {METRICS['www_total_kb']} KB in {len(files)} files (JS {METRICS['www_js_kb']} KB); largest: {METRICS['www_largest']}", flush=True)
    check(r.returncode == 0 and tot > 0, 'build:web stages www/')

# ══ the user journey with a real multi-album library: the audio that plays must be the CHOSEN real track (measured), never the demo record ══
DOM_JS = """
(() => {
  window.__dom = () => {                                   // dominant frequency (Hz) of the engine output right now; 0 when silent
    const a = window.__an; if (!a) return -1;
    if (a.fftSize !== 16384) a.fftSize = 16384;
    // no smoothing across calls: with the default (0.8) each read is blended with the LAST read, however long ago that was, so the first reads of
    // a check heard the tone of the previous check (a tape measured minutes after a record read as that record's tone while its own song was quiet)
    a.smoothingTimeConstant = 0;
    const buf = new Float32Array(a.frequencyBinCount); a.getFloatFrequencyData(buf);
    let bi = 2; for (let i = 3; i < buf.length; i++) if (buf[i] > buf[bi]) bi = i;
    if (!(buf[bi] > -70)) return 0;
    return bi * a.context.sampleRate / a.fftSize;
  };
})();
"""
def tone_of(album, title):
    for (_, al, _, _, _, _, _, tracks) in ALBUMS:
        if al == album:
            for (t, _, hz, _) in tracks:
                if t == title: return hz
    raise KeyError((album, title))
def dom(page, n=8):
    """the most common dominant frequency over n quick reads (0 = silent)"""
    v = []
    for _ in range(n): v.append(round(page.evaluate('window.__dom()'))); time.sleep(0.08)
    return max(set(v), key=v.count)
def is_tone(hz, want, tol=10): return abs(hz - want) <= tol

def phase_journey(b, w=412, h=915):
    tag = f'journey-{w}x{h}'
    print(f'\n=== {tag}: the real-library user journey ===', flush=True)
    shot = shooter(tag, lambda fn: False)
    ctx, page, _ = boot(b, w, h, tag, wt_done=True, init=DOM_JS)
    T = Touch(page)
    DEMO_HZ = None
    chosen = {}

    def s_first_run():
        txt = page.inner_text('.page:not([hidden])')
        check(page.evaluate("!document.getElementById('btnLibrary') || document.getElementById('btnLibrary').offsetWidth > 0"), f'{tag}: the Records button is visible on first run')
        card = page.locator('.tt-empty:not([hidden])')
        check(card.count() == 1 and 'demo record' in card.inner_text().lower(), f'{tag}: with nothing scanned the stage offers the Demo record and a Scan card ({card.inner_text()[:80]!r})')
        off = page.evaluate("[...document.querySelectorAll('#pageAlbums .page-head button')].filter(b => b.offsetWidth > 0).map(b => b.getBoundingClientRect()).filter(r => r.left < 0 || r.right > innerWidth).length")
        check(off == 0, f'{tag}: every Albums header button (Records, lyrics, options, lock) is on screen ({off} off the edge)')
        shot(page, 'first-run')
    step('first run', s_first_run)

    def s_scan():
        with page.expect_file_chooser() as fc: page.click('.tt-empty-btn')
        fc.value.set_files(TLIB)
        page.wait_for_function(f'{APP}.albums.length >= 7 && {APP}.albums.every(a => !a.builtin)', timeout=40000); page.wait_for_timeout(1800)
        # the first scan lands on the Library home, the three stacks (R1-08); the Records stack opens the carousel, on the first album
        cur = page.evaluate(f'{APP}.shell().current'); nst = page.evaluate("document.querySelectorAll('#pageLibrary .stk').length")
        check(cur == 'library' and nst == 3, f'{tag}: after the scan the app lands on the Library stacks (section {cur}, {nst} stacks)')
        check(not pstate(page)['playing'] and dom(page) < 30, f'{tag}: scanning does not start any sound (playing {pstate(page)["playing"]}, dominant {dom(page)} Hz)')
        shot(page, 'library-after-scan')
        if cur == 'library': open_records(page)
        check(page.evaluate("document.getElementById('btnLibrary').dataset.open") == 'true' and pstate(page)['z'] == 1, f'{tag}: the Records stack opens the records carousel')
    step('scan', s_scan)

    # R5-01: the carousel centres a CD (the scan lands on the first album, Double Set CD 1): spreading the fingers back puts THAT CD in the CD player,
    # and its Play is audible and is that CD's song. Then swipe round to CD 2 and spread back at once (inside the swipe's debounce): CD 2 is on.
    CDV_JS = """(() => { const c = document.getElementById('cdView'), p = document.getElementById('pageAlbums');
      return { shown: !!c && !c.classList.contains('hidden') && getComputedStyle(c).display !== 'none' && !c.inert, lib: p.dataset.lib || null,
               title: (document.getElementById('cdTitle') || {}).textContent || '' }; })()"""
    def cd_play_check(label, album, title):
        page.tap('#cdPlay'); page.wait_for_timeout(2400)
        hz = dom(page); want = tone_of(album, title); p = pos(page)
        check(is_tone(hz, want) and p > 0.8, f'{tag}: {label}: Play in the CD player is audible and is "{title}" ({hz} Hz == {want} Hz, at {p:.1f} s)')
        page.tap('#cdPlay'); page.wait_for_timeout(400)
    def s_cd_spread():
        f = page.evaluate(f"(() => {{ const a = {APP}.albums[{APP}.tlib.getFocus()]; return a ? [a.title, a.kind] : null; }})()")
        check(bool(f) and f[1] == 'cd', f'{tag}: after the scan the carousel centres a CD ({f})')
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1500)
        cdv = page.evaluate(CDV_JS)
        check(pstate(page)['z'] == 0 and pstate(page)['view'] == 'cd' and cdv['shown'] and not cdv['lib'], f'{tag}: spreading back from a CD in the carousel opens the CD player, not a vinyl platter ({cdv}, view {pstate(page)["view"]})')
        shot(page, 'cd-from-carousel')
        cd_play_check('the centred CD 1', 'Double Set', 'Front 1')
        zoom_to_library(page, T, w, h)
        fy = center(page, '.tl-slot')[1]
        for _ in range(8):
            if 'cd 2' in page.inner_text('.tl-title').lower(): break
            T.drag(T.line(w * 0.70, fy, w * 0.50, fy, 8)); page.wait_for_timeout(900)
        landed = page.inner_text('.tl-title')
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(2200)
        cdv = page.evaluate(CDV_JS); alb = page.evaluate(f'{APP}.state.albumId') or ''
        check('cd 2' in landed.lower() and alb.endswith('cd2') and cdv['shown'] and 'Back 1' in cdv['title'], f'{tag}: after swiping round to "{landed}", spreading back puts THAT CD on ({alb.replace(chr(0), "/")}, {cdv})')
        cd_play_check('the swiped-to CD 2', 'Double Set', 'Back 1')
        # R9-05: a CD set plays on through its discs. Previous on CD 2's first song puts CD 1 in at its last song, and Next on that last song
        # puts CD 2 back in and plays its first song (the end of a disc runs on the same way; the unit test covers which disc is next).
        page.tap('#cdPlay'); page.wait_for_timeout(500)
        for _ in range(2):
            if (page.evaluate(f'{APP}.state.albumId') or '').endswith('cd1'): break
            page.tap('#cdPrev'); page.wait_for_timeout(1500)
        alb = page.evaluate(f'{APP}.state.albumId') or ''; ttl = page.inner_text('#cdTitle'); hz = dom(page); want = tone_of('Double Set', 'Front 3')
        check(alb.endswith('cd1') and 'Front 3' in ttl and is_tone(hz, want), f'{tag}: Previous on the first song of CD 2 plays the last song of CD 1 ({alb.replace(chr(0), "/")}, "{ttl}", {hz} Hz == {want} Hz) (R9-05)')
        page.tap('#cdNext'); page.wait_for_timeout(2200)
        alb = page.evaluate(f'{APP}.state.albumId') or ''; ttl = page.inner_text('#cdTitle'); hz = dom(page); want = tone_of('Double Set', 'Back 1')
        check(alb.endswith('cd2') and 'Back 1' in ttl and is_tone(hz, want), f'{tag}: Next on the last song of CD 1 puts CD 2 in and plays its first song ({alb.replace(chr(0), "/")}, "{ttl}", {hz} Hz == {want} Hz) (R9-05)')
        page.tap('#cdPlay'); page.wait_for_timeout(400)
        zoom_to_library(page, T, w, h)
    step('carousel CD spread back (R5-01)', s_cd_spread)

    # R5-01, every kind: from each kind of record in the carousel (a vinyl LP, a compilation LP, the CDs above, and any other kind the library
    # holds), swipe it to the centre with the finger, spread back to the player, press its Play: the player is the right one (the platter for a
    # record, the CD player for a CD) and the tone is that record's first song (each fixture song is its own pure tone).
    KINDS_JS = f"[...new Set({APP}.albums.map(a => a.kind))]"
    def swipe_to(title):
        fy = center(page, '.tl-slot')[1]
        for dx in (-0.2, 0.2):      # one way round the shelf, then back the other
            for _ in range(10):
                if page.inner_text('.tl-title').strip().lower() == title.lower(): return True
                T.drag(T.line(w * 0.5 - dx * w, fy, w * 0.5, fy, 8)); page.wait_for_timeout(800)
        return page.inner_text('.tl-title').strip().lower() == title.lower()
    def s_every_kind():
        kinds = page.evaluate(KINDS_JS); done = {'cd'}      # the CDs: R5-01 above
        picks = [('Tidal', 'vinyl', 'Tide Table 1'), ('Various Voices', 'vinyl', 'Anthem')]
        for a in page.evaluate(f"{APP}.albums.map(a => [a.title, a.kind])"):     # any other kind the library has: its first record
            if a[1] not in kinds or a[1] in done or any(k == a[1] for _, k, _ in picks): continue
            picks.append((a[0], a[1], None))
        for (title, kind, first) in picks:
            if pstate(page)['z'] < 0.5: zoom_to_library(page, T, w, h)
            ok = swipe_to(title)
            check(ok, f'{tag}: a swipe brings "{title}" ({kind}) to the centre of the carousel ({page.inner_text(".tl-title")!r})')
            if not ok: continue
            T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(2000)
            st = pstate(page); alb = page.evaluate(f"(() => {{ const a = {APP}.albums.find(x => x.id === {APP}.state.albumId); return a ? a.title : null; }})()")
            want_view = 'cd' if kind == 'cd' else 'vinyl'
            check(st['z'] == 0 and st['view'] == want_view and alb == title, f'{tag}: spreading back from "{title}" puts THAT {kind} on the {"CD player" if kind == "cd" else "platter"} (album {alb!r}, view {st["view"]}, z {st["z"]})')
            shot(page, f'kind-{title.lower().replace(" ", "-")}-on')
            if kind == 'cd': page.tap('#cdPlay')
            else: page.tap('#tt-playBtn')
            page.wait_for_timeout(3000)
            if first is None: first = page.evaluate(f"(() => {{ const q = {APP}.state.queue; return q ? q.items[q.index].title : null; }})()")
            hz = dom(page); want = tone_of(title, first)
            check(is_tone(hz, want), f'{tag}: Play on "{title}" ({kind}) sounds its first song "{first}" ({hz} Hz == {want} Hz)')
            if kind == 'cd': page.tap('#cdPlay')
            else: page.tap('#tt-playBtn')
            page.wait_for_timeout(600)
            done.add(kind)
        check(set(kinds) <= done, f'{tag}: every kind of record in the library went from the carousel to its player and sounded ({sorted(kinds)}; checked {sorted(done)})')
        zoom_to_library(page, T, w, h)
    step('carousel to the player, every kind of record (R5-01)', s_every_kind)

    def s_pick():
        # focus Tidal (vinyl) through the coverflow, then tap its third track
        ti = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Tidal')")
        page.evaluate(f'{APP}.tlib.focus({ti}, {{ animate: false }})'); page.wait_for_timeout(1000)
        check(page.inner_text('.tl-title').strip().lower() == 'tidal', f'{tag}: the coverflow centres "Tidal" ({page.inner_text(".tl-title")!r})')
        shot(page, 'album-picked')
        rows = open_sleeve(page)
        names = rows.all_inner_texts()
        i3 = next(i for i, t in enumerate(names) if 'tide table 3' in t.lower())
        rows.nth(i3).tap(); page.wait_for_timeout(3000)
        hz = dom(page); want = tone_of('Tidal', 'Tide Table 3'); chosen['hz'] = want
        check(is_tone(hz, want), f'{tag}: tapping the track plays THAT real track: dominant {hz} Hz == {want} Hz (not the demo)')
        nl = page.evaluate("(() => { const e = document.querySelector('.tt-now'); return e && !e.hidden ? [document.querySelector('.tt-now-title').textContent, document.querySelector('.tt-now-sub').textContent, document.querySelector('.tt-now-time').textContent] : null; })()")
        check(nl and nl[0] == 'Tide Table 3' and 'Low Tide Orchestra' in nl[1] and 'Tidal' in nl[1], f'{tag}: the now-playing line names the real track and album ({nl})')
        check(not re.search(r'demo record|test pressing', page.inner_text('.page:not([hidden])'), re.I), f'{tag}: no Demo record / test pressing wording on the player')
        check(pstate(page)['z'] == 0, f'{tag}: picking a track brings the player back')
        shot(page, 'playing-real-track')
    step('pick + play', s_pick)

    MINI_JS = """() => { const m = document.querySelector('#shell .minibar'); if (!m || m.hidden || !m.getClientRects().length) return null;
      const r = m.getBoundingClientRect(); return { title: m.querySelector('.minibar-title').textContent, sub: m.querySelector('.minibar-sub').textContent,
      pause: !!m.querySelector('.minibar-toggle:not([hidden])'), next: !!m.querySelector('.minibar-next:not([hidden])'), bottom: r.bottom, top: r.top }; }"""
    def s_toggle():
        pr0 = page.evaluate("document.getElementById('btnLibrary').dataset.open")
        page.tap('#btnLibrary'); page.wait_for_timeout(1300)
        lab1 = page.inner_text('#btnLibrary'); on = pstate(page)['z'] == 1
        pressed = page.evaluate("document.getElementById('btnLibrary').getAttribute('aria-pressed')")
        check(pr0 == 'false' and on and lab1.strip() == 'Records' and pressed == 'true', f'{tag}: Records opens the records library and keeps its one name, shown pressed ("{lab1.strip()}", pressed {pressed}) (R2-11)')
        check(is_tone(dom(page), chosen['hz']), f'{tag}: the same real track keeps playing while the library is open')
        playing_title = lambda: page.evaluate(f"(() => {{ const q = {APP}.state.queue; return q ? q.items[q.index].title : null; }})()")   # the 9 s fixtures move on to the next song
        mb = page.evaluate(MINI_JS)
        check(bool(mb) and mb['title'] == playing_title() and mb['title'].startswith('Tide Table') and mb['pause'] and mb['next'] and mb['bottom'] <= h + 1, f'{tag}: over the records carousel the mini bar says what plays, with pause and next ({mb}) (R2-04)')
        ex = page.evaluate(STAGE_EXPOSED_JS)
        check(not ex, f'{tag}: the turntable under the carousel is out of the screen-reader tree ({ex}) (R2-05)')
        tw = tab_walk_stage(page)
        check(not tw, f'{tag}: Tab never lands on a hidden turntable key while the carousel is up ({tw}) (R2-05)')
        shot(page, 'library-while-playing')
        page.mouse.move(w * 0.5, h * 0.45); page.keyboard.down('Control'); page.mouse.wheel(0, 120); page.keyboard.up('Control'); page.wait_for_timeout(700)
        rung = page.evaluate("(() => { const s = document.querySelector('#pageAlbums .shelf'); return s && !s.hidden ? s.dataset.rung : null; })()")
        mb2 = page.evaluate(MINI_JS)
        check(rung is not None and bool(mb2) and mb2['title'] == playing_title(), f'{tag}: one rung further out ({rung}) the mini bar still shows ({mb2}) (R2-04)')
        page.keyboard.press('Escape'); page.wait_for_timeout(600)
        page.click('#shell .minibar .minibar-main'); page.wait_for_timeout(1300)
        check(pstate(page)['z'] == 0 and page.evaluate(MINI_JS) is None, f'{tag}: a tap on the mini bar over the records goes back to the player, where the bar steps aside (R2-04)')
        lab2 = page.inner_text('#btnLibrary'); off = pstate(page)['z'] == 0
        check(off and lab2.strip() == 'Records' and page.evaluate("document.getElementById('btnLibrary').getAttribute('aria-pressed')") == 'false', f'{tag}: back on the turntable the Records key reads "{lab2.strip()}", not pressed')
        lib_out = page.evaluate("(() => { const l = document.querySelector('#ttStage .tt-lib'); return !!l && !!l.closest('[inert]'); })()")
        check(lib_out and page.evaluate("!document.querySelector('#tt-playBtn').closest('[inert]')"), f'{tag}: with the player showing, the library is the part out of the Tab order (R2-05)')
    step('library/player toggle', s_toggle)

    def s_settings_sheet():
        page.tap('#btnDeck'); page.wait_for_timeout(500)
        r = page.evaluate("(() => { const r = document.getElementById('deckSheet').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")
        check(r[2] >= w - 2 and r[3] >= h - 4, f'{tag}: Tracks and options is a full page ({r})')
        t = page.inner_text('#deckSheet')
        check('Tracks and options' in (page.get_attribute('#deckSheet', 'aria-label') or '') and 'tide table 3' in t.lower() and 'tidal' in t.lower(), f'{tag}: it shows the album on the platter and its tracks')
        check(not re.search(r'deck details|feel knob|latency', t.split('Advanced')[0], re.I), f'{tag}: no developer wording above the Advanced fold')
        shot(page, 'turntable-settings')
        # R2-18: every heading in the sheet is one micro-label style, and scrolled to its end no control sits under the round search key
        hs = page.evaluate("[...document.querySelectorAll('#deckSheet .section-title, #deckSheet #ttPlayModeHost .st-row > .st-label')].filter(e => e.getClientRects().length).map(e => { const c = getComputedStyle(e); return [e.textContent.trim(), c.textTransform, c.fontSize, c.fontWeight]; })")
        styles = {tuple(x[1:]) for x in hs}
        check(len(hs) >= 3 and len(styles) == 1, f'{tag}: the sheet\'s headings share one style ({hs})')
        page.evaluate("document.getElementById('deckSheet').scrollTop = 1e6"); page.wait_for_timeout(300)
        under = page.evaluate("""() => { const k = [...document.querySelectorAll('.page:not([hidden]) .page-search')].find(e => e.getClientRects().length); if (!k) return null; const K = k.getBoundingClientRect();
          return [...document.querySelectorAll('#deckSheet button, #deckSheet [role=button], #deckSheet [role=radio], #deckSheet summary, #deckSheet input, #deckSheet label')].filter(e => e.getClientRects().length).filter(e => { const r = e.getBoundingClientRect();
            return Math.min(r.right, K.right) - Math.max(r.left, K.left) > 2 && Math.min(r.bottom, K.bottom) - Math.max(r.top, K.top) > 2; }).map(e => e.textContent.trim().slice(0, 20) || e.getAttribute('aria-label')); }""")
        check(under == [], f'{tag}: scrolled to its end, nothing in Tracks and options sits under the search key ({under})')
        page.evaluate("document.getElementById('deckSheet').scrollTop = 0")
        page.tap('.tt-sheet-close'); page.wait_for_timeout(400)
        check(page.evaluate("document.getElementById('deckSheet').hidden"), f'{tag}: Close returns to the player')
    step('turntable settings', s_settings_sheet)

    def s_mixtape():
        drawer_to(page, 'mixtapes'); page.wait_for_timeout(500)
        page.tap('#mtNew'); page.wait_for_selector('.ed'); page.wait_for_timeout(400)
        r = page.evaluate("(() => { const r = document.querySelector('.ed').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()")
        check(r[2] >= w - 2 and r[3] >= h - 4, f'{tag}: the mixtape editor is full screen ({r})')
        page.fill('.ed-tape-tab input[aria-label="Title"]', 'Journey Mix'); page.locator('.ed-len', has_text='C30').tap()
        page.tap('#edtab-add'); page.wait_for_timeout(300)
        for q in ['Orchard Song 2', 'Harbor Light 4']:
            page.fill('.pk-q', q); page.wait_for_timeout(450); page.locator('.pk-rowbtn', has_text=q).first.tap(); page.wait_for_timeout(300)
        shot(page, 'mixtape-editor')
        page.tap('.ed-bar .sv'); page.wait_for_selector('.ed', state='detached'); page.wait_for_timeout(800)
        m = [x for x in json.loads(page.evaluate('localStorage.getItem("runout.mixtapes")'))['mixtapes'] if x['name'] == 'Journey Mix']
        check(len(m) == 1 and len(m[0]['sides']['A']) == 2, f'{tag}: the tape is saved with its two songs')
        shot(page, 'mixtape-shelf')
        open_tape(page, 'Journey Mix'); page.wait_for_timeout(2500)
        want = tone_of('Orchard Hum', 'Orchard Song 2')
        hz = dom(page)
        check(is_tone(hz, want), f'{tag}: the tape plays its first real song: dominant {hz} Hz == {want} Hz')
        np_ = page.inner_text('.tp-np'); song = page.evaluate("document.querySelector('.tp-np-song').textContent")      # the song is said to a screen reader, not printed
        check('journey mix' in np_.lower() and 'Orchard Song 2' in song, f'{tag}: the upright now-playing block names the tape, and says its song to a screen reader ({np_!r}, {song!r})')
        check(page.evaluate("[...document.querySelectorAll('.tp-np, .tp-np *')].every((e) => getComputedStyle(e).writingMode === 'horizontal-tb' && getComputedStyle(e).transform === 'none')"), f'{tag}: ... and is not rotated')
        shot(page, 'cassette-playing')
        page.evaluate("document.querySelector('.tp .btn-close').click()"); page.wait_for_timeout(600)
    step('mixtape', s_mixtape)

    def s_radio():
        drawer_to(page, 'radio'); page.wait_for_timeout(600)
        # the station search is the search overlay (opened from the Radio tab's search key, it starts on its Radio filter)
        open_search(page); page.fill('.so-input', 'jazz'); rows_sel = '.so-row[data-type="station"]'
        chip_on = page.evaluate('(document.querySelector(\'.so-chip[aria-checked="true"]\') || {}).dataset || {}')
        check(chip_on.get('chip') == 'stations', f"{tag}: the Radio tab's search key opens search on its Radio filter ({chip_on.get('chip')})")
        # the internet directory is searched only when the user asks (the app never goes to the network by itself): tap its button
        if not page.locator(rows_sel).count():
            page.wait_for_selector('.so-dirbtn', timeout=5000); page.click('.so-dirbtn')
        page.wait_for_selector(rows_sel, timeout=8000); page.wait_for_timeout(500)
        res = page.evaluate(PLAY_KEYS_JS, rows_sel)
        check(res['rows'] >= 1, f'{tag}: a station search shows results first ({res["rows"]} rows)')
        check(res['rows'] >= 1 and not res['bad'], f'{tag}: every result has a visible Play button of >= 44 x 44 px (first {res["sample"]}; failing {res["bad"][:4]})')
        nm = page.evaluate("[...document.querySelectorAll('.so-empty')].filter(e => e.getClientRects().length).map(e => e.textContent)")
        check(not nm, f'{tag}: with stations found, nothing says "nothing matches" above them ({nm}) (R2-16)')
        shot(page, 'radio-search')
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
    step('radio search', s_radio)

    def s_booth():
        drawer_to(page, 'albums'); page.wait_for_timeout(500)
        if not (is_tone(dom(page), chosen['hz'])):            # the tape / radio took the engine: put the chosen real track back
            ti = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Tidal')")
            page.tap('#btnLibrary'); page.wait_for_timeout(1000); page.evaluate(f'{APP}.tlib.focus({ti}, {{ animate: false }})'); page.wait_for_timeout(900)
            rows = open_sleeve(page); i3 = next(i for i, t in enumerate(rows.all_inner_texts()) if 'tide table 3' in t.lower()); rows.nth(i3).tap(); page.wait_for_timeout(600)
            # another record goes on the mat first (the arm parks, the tape's record lifts off, Tidal is lowered on): wait for that change to end
            try: page.wait_for_function(f'!{APP}.stage.swap', timeout=10000)
            except Exception: pass
            page.wait_for_timeout(1500)
        # the fixture songs dip to near silence for 0.3 s at 5 s, where no tone can be read: read a few times, keep every reading in the line
        # (only an unclear reading is read again: another song's tone, e.g. the tape still playing, fails at once)
        others = {hz for (_f, _a, _ar, _aa, _g, _y, _d, trs) in ALBUMS for (_t, _s, hz, _x) in trs if not is_tone(hz, chosen['hz'])}
        reads = []
        for _ in range(4):
            reads.append(dom(page))
            if is_tone(reads[-1], chosen['hz']) or any(is_tone(reads[-1], o, 4) for o in others): break
            page.wait_for_timeout(400)
        check(is_tone(reads[-1], chosen['hz']), f'{tag}: picking a real track after a tape plays THAT track (dominant {reads} Hz == {chosen["hz"]} Hz) and the tape no longer claims the engine')
        drawer_to(page, 'booth'); page.wait_for_selector('.fx-row', timeout=10000)
        page.click('.fx-row[data-id="repeat"]'); page.wait_for_selector('.fx-pad', timeout=5000); page.wait_for_timeout(800)
        px, py, pw, ph = center(page, '.fx-pad')
        T.down((px, py - pw * 0.25)); page.wait_for_timeout(800)
        eng = page.evaluate('(() => { const c = window.__runoutFx.controller; return { engaged: c.engaged, mode: c.mode }; })()')
        shot(page, 'booth-held')
        T.up(); page.wait_for_timeout(500)
        check(eng['engaged'] is True and eng['mode'] == 'repeat', f'{tag}: holding the Booth pad engages beat repeat ({eng})')
        check(page.evaluate('window.__runoutFx.controller.engaged') is False, f'{tag}: ... and releasing lets go')
    step('booth', s_booth)

    def s_settings():
        drawer_to(page, 'settings'); page.wait_for_selector('.st-page'); page.wait_for_timeout(400)
        t = page.evaluate("document.querySelector('.st-page').textContent")
        check('Tracks and options' in t and not re.search(r'deck details', t, re.I), f'{tag}: Settings points at "Tracks and options" and never "Deck details" ({t[:60]!r})')
        shot(page, 'settings')
    step('settings', s_settings)

    def s_lock():
        drawer_to(page, 'albums'); page.wait_for_timeout(1200)
        ov = page.evaluate("""(() => { const R = (s) => document.querySelector(s).getBoundingClientRect(), n = R('.tt-now'); let c = 0;
          for (const id of ['#tt-b33', '#tt-b45', '#tt-b78', '#tt-bm', '#tt-bp', '#tt-playBtn']) { const k = R(id); if (Math.min(n.right, k.right) - Math.max(n.left, k.left) > 2 && Math.min(n.bottom, k.bottom) - Math.max(n.top, k.top) > 2) c++; } return c; })()""")
        check(ov == 0, f'{tag}: after leaving and returning to Albums the now-playing line does not sit on the keys ({ov} overlaps)')
        page.evaluate("() => { const real = Date.now.bind(Date); window.__off = 0; Date.now = () => real() + window.__off; }")
        kx, ky, _, _ = center(page, '.page:not([hidden]) .dm-key'); T.tap(kx, ky); time.sleep(0.4)
        check(page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: the lock key locks')
        page.evaluate("() => { window.__off += 61000; runoutDeviceMode.machine.tick(Date.now()); }"); time.sleep(1.0)
        check(page.evaluate('runoutDeviceMode.state.aod'), f'{tag}: the always-on display starts after the idle time')
        clock = page.inner_text('.dm-clock')
        check(re.search(r'\d{1,2}:\d{2}', clock or ''), f'{tag}: the always-on clock reads a time ({clock!r})')
        npt = page.evaluate("(document.querySelector('.dm-np') || {}).textContent || ''")
        check('Tide Table' in npt, f'{tag}: the always-on title names the real album track that is playing, not the earlier tape ({npt!r})')
        shot(page, 'aod-clock')
        sx, sy = page.evaluate("""([w, h]) => { for (let y = h * 0.3; y < h * 0.9; y += 17) for (let x = w * 0.2; x < w * 0.8; x += 19) { const e = document.elementFromPoint(x, y); if (e && !runoutDeviceMode.isAllowed(e)) return [x, y]; } return [w / 2, h / 2]; }""", [w, h])
        T.tap(sx, sy); time.sleep(0.12); T.tap(sx, sy + 2); time.sleep(0.7)
        kx, ky, _, _ = center(page, '.page:not([hidden]) .dm-key'); T.down((kx, ky)); time.sleep(1.0); T.up(); time.sleep(0.4)
        check(not page.evaluate('runoutDeviceMode.state.locked'), f'{tag}: wake and unlock')
    step('lock + AOD', s_lock)

    # R5-04: Up next on an album queue, then Play next / Add to queue from a sleeve's track, Songs and search, and the sheet from the mini bar
    UPQ = f"""(() => {{ const q = {APP}.state.queue; if (!q) return null; const o = q.order, up = [];
      if (o) {{ const p = o.indexOf(q.index); for (const j of o.slice(p + 1)) up.push(q.items[j].title); }} else for (let j = q.index + 1; j < q.items.length; j++) up.push(q.items[j].title);
      return {{ now: q.items[q.index].title, up }}; }})()"""
    SHEET = """(() => { const d = document.querySelector('.un-sheet'); if (!d || !d.open) return null;
      return { now: d.querySelector('.un-now-t').textContent, rows: [...d.querySelectorAll('.un-t')].map(e => e.textContent),
               small: [...d.querySelectorAll('button')].filter(b => b.getClientRects().length).map(b => b.getBoundingClientRect()).filter(r => r.width < 43.5 || r.height < 43.5).length }; })()"""
    def s_upnext():
        drawer_to(page, 'albums'); page.wait_for_timeout(600)
        hd = page.evaluate("""(() => { const R = (s) => document.querySelector(s).getBoundingClientRect(); const lb = R('#btnLibrary'), hb = R('#pageAlbums .page-head .hamburger'), lab = R('#btnLibrary .tt-lib-lbl'), un = R('#btnUpNext');
          return { gap: Math.round(lb.left - hb.right), label: lab.width > 0 && lab.top >= lb.top && lab.bottom <= lb.bottom + 1 && lab.right <= lb.right + 1, un: [Math.round(un.width), Math.round(un.height)], right: Math.round(R('#pageAlbums .page-head .dm-key').right) }; })()""")
        check(hd['gap'] >= 0 and hd['label'] and hd['un'][0] >= 44 and hd['un'][1] >= 44 and hd['right'] <= w, f'{tag}: the player header holds Up next beside Records, the word Records shown, nothing over the menu key or off the edge ({hd})')
        zoom_to_library(page, T, w, h)
        ti = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Tidal')")
        page.evaluate(f'{APP}.tlib.focus({ti}, {{ animate: false }})'); page.wait_for_timeout(900)
        open_sleeve(page).nth(0).tap(); page.wait_for_timeout(1800)
        page.tap('#btnUpNext'); page.wait_for_timeout(500)
        s0, q0 = page.evaluate(SHEET), page.evaluate(UPQ)
        check(s0 and s0['now'] == q0['now'] and s0['rows'] == q0['up'] and len(s0['rows']) >= 4 and s0['small'] == 0, f'{tag}: Up next from the player lists the album after the playing song, in play order, every key at least 44 px ({s0}, queue {q0})')
        sk = page.evaluate("""(() => { const k = document.querySelector('.un-sheet[open] .un-search'), d = document.querySelector('.un-sheet[open]'); if (!k || !d) return null;
          const r = k.getBoundingClientRect(), dr = d.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { w: Math.round(r.width), right: Math.round(dr.right - r.right), bottom: Math.round(dr.bottom - r.bottom), top: !!at && k.contains(at) }; })()""")
        check(bool(sk) and sk['w'] >= 48 and sk['right'] <= 24 and sk['bottom'] <= 30 and sk['top'], f'{tag}: the round search key sits at the bottom right over Up next too ({sk}) (R9-16)')
        shot(page, 'upnext-album')
        gone = s0['rows'][0]
        page.locator('.un-sheet .un-rm').nth(0).tap(); page.wait_for_timeout(300)
        q1 = page.evaluate(UPQ)
        check(gone not in q1['up'] and page.evaluate(SHEET)['rows'] == q1['up'], f'{tag}: the x takes "{gone}" out of Up next ({q1["up"]})')
        a, bb = q1['up'][0], q1['up'][1]
        page.locator('.un-sheet .un-grip').nth(0).focus(); page.keyboard.press('ArrowDown'); page.wait_for_timeout(300)
        q2 = page.evaluate(UPQ)
        check(q2['up'][:2] == [bb, a], f'{tag}: the grip moves a song down the queue ({q2["up"][:3]})')
        page.locator('.un-sheet .un-close').tap(); page.wait_for_timeout(300)
        # hold a track under the carousel: its menu; Play next
        zoom_to_library(page, T, w, h)
        vi = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Short Cuts')")
        page.evaluate(f'{APP}.tlib.focus({vi}, {{ animate: false }})'); page.wait_for_timeout(900)
        x, y = page.evaluate("(() => { const r = document.querySelectorAll('.tl-peek .tl-trk')[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
        T.tap(x, y, hold=0.7); page.wait_for_timeout(500)
        mt = page.locator('.sm-sheet .sm-title').all_inner_texts()
        check(mt == ['Blip Two'] and page.locator('.sm-sheet').count() == 1, f'{tag}: holding a track under the carousel opens its menu ({mt})')
        page.locator('.sm-sheet .sm-act[data-act=next]').tap(); page.wait_for_timeout(500)
        q3 = page.evaluate(UPQ)
        check((q3['up'][:1] == ['Blip Two'] or q3['now'] == 'Blip Two') and pstate(page)['z'] == 1, f'{tag}: Play next puts it straight after the playing song and the carousel stays open ({q3["up"][:3]})')
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1200)
        # Songs: the More key, Add to queue
        drawer_to(page, 'songs'); page.wait_for_timeout(600)
        page.evaluate("(() => { const k = [...document.querySelectorAll('#pageSongs .vswitch-rung')].pop(); k && k.click(); })()"); page.wait_for_timeout(700)
        row = page.locator('.sg-item', has_text='Anthem').first
        row.locator('.sg-add').tap(); page.wait_for_timeout(400)
        acts = page.locator('.sm-sheet .sm-act').all_inner_texts()
        check(acts == ['Play next', 'Add to queue', 'Add to a tape'], f"{tag}: a song's More key in Songs offers Play next, Add to queue, Add to a tape ({acts})")
        shot(page, 'song-menu')
        page.locator('.sm-sheet .sm-act[data-act=queue]').tap(); page.wait_for_timeout(500)
        q4 = page.evaluate(UPQ)
        check(q4['up'][-1] == 'Anthem', f'{tag}: Add to queue puts it at the end ({q4["up"][-3:]})')
        # search: the More key, Play next
        open_search(page); page.fill('.so-input', 'ballad'); page.wait_for_timeout(700)
        page.locator('.so-row[data-type=song] .so-more-key').first.click(); page.wait_for_timeout(400)
        page.locator('.sm-sheet .sm-act[data-act=next]').tap(); page.wait_for_timeout(500)
        q5 = page.evaluate(UPQ)
        check((q5['up'][:1] == ['Ballad'] or q5['now'] == 'Ballad') and page.evaluate("!!document.querySelector('.search-ov:not(.hidden)')"), f'{tag}: Play next from a search result, and search stays open for the next one (playing {q5["now"]}, then {q5["up"][:3]})')
        page.keyboard.press('Escape'); page.wait_for_timeout(500)
        # the mini bar's Up next key opens the same sheet; a tap on a row plays it now
        mk = page.evaluate("(() => { const k = document.querySelector('#shell .minibar-queue'); if (!k || k.hidden || !k.getClientRects().length) return null; const r = k.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })()")
        check(mk and mk[0] >= 44 and mk[1] >= 44, f'{tag}: the mini bar has an Up next key ({mk})')
        page.click('#shell .minibar-queue'); page.wait_for_timeout(500)
        s6, q6 = page.evaluate(SHEET), page.evaluate(UPQ)
        # (the 9 s test songs move on while the tour works: Ballad may be playing already, so the sheet is compared with the queue as it is now)
        check(s6 and s6['rows'] == q6['up'] and 'Ballad' in [q6['now']] + q6['up'] and s6['rows'][-1] == 'Anthem', f'{tag}: the mini bar opens Up next with the songs just queued ({s6 and s6["rows"]}, playing {q6["now"]})')
        shot(page, 'upnext-minibar')
        page.locator('.un-sheet .un-main').last.tap(); page.wait_for_timeout(2600)
        hz = dom(page); want = tone_of('Various Voices', 'Anthem')
        check(page.evaluate(UPQ)['now'] == 'Anthem' and is_tone(hz, want), f'{tag}: a tap on a row in Up next plays it now ({hz} Hz == {want} Hz)')
        page.locator('.un-sheet .un-close').tap(); page.wait_for_timeout(300)
        check(not page.evaluate("!!(document.querySelector('.un-sheet') || {}).open"), f'{tag}: Close puts Up next away')
    step('up next (R5-04)', s_upnext)
    ctx.close()

# ══ R6-03: a long file of every format the browser decodes plays (from windows of the file, so memory stays small), and a song that cannot ══
# play says so and starts nothing else. Each file is 12.5 minutes of 17 s tone segments (segment k = 300 + 8 k Hz), so the dominant frequency
# says which second is playing; at 48 kHz stereo that is ~290 MB decoded, past the 250 MB whole-decode limit (track.js DECODE_LIMITS).
TLIB_LONGFMT = os.path.join(OUTDIR, 'tour-long-formats')
LONG_SEC, LONG_SEG = 750, 17
LONG_FMTS = [  # file, ffmpeg codec args, title
    ('01 - Long_AAC.m4a', ['-c:a', 'aac', '-b:a', '96k'], 'Long AAC'),
    ('02 - Long_ADTS.aac', ['-c:a', 'aac', '-b:a', '96k', '-f', 'adts', '-write_id3v2', '1'], 'Long ADTS'),
    ('03 - Long_Vorbis.ogg', ['-c:a', 'libvorbis', '-q:a', '1'], 'Long Vorbis'),
    ('04 - Long_Opus.opus', ['-c:a', 'libopus', '-b:a', '48k'], 'Long Opus'),
    ('05 - Long_MP3.mp3', ['-c:a', 'libmp3lame', '-b:a', '64k'], 'Long MP3'),
]   # FLAC in Ogg windows too (test/windowed-containers.test.mjs), but tags.js reads no tags from it, so it would file as an album of its own
BROKEN = ('06 - Broken.mp3', 'Broken Song')
def long_tone(t): return 300 + 8 * int(t // LONG_SEG)
def make_long_formats():
    d = os.path.join(TLIB_LONGFMT, 'Long Formats'); os.makedirs(d, exist_ok=True)
    src = f"aevalsrc=exprs='0.35*sin(2*PI*(300+8*floor(t/{LONG_SEG}))*t)|0.35*sin(2*PI*(300+8*floor(t/{LONG_SEG}))*t)':s=44100:d={LONG_SEC}"
    for i, (name, codec, title) in enumerate(LONG_FMTS, 1):
        out = os.path.join(d, name)
        if os.path.exists(out): continue
        md = ['-metadata', f'title={title}', '-metadata', 'artist=Window Test', '-metadata', 'album=Long Formats', '-metadata', f'track={i}']
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', src, *md, *codec, out], check=True)
    out = os.path.join(d, BROKEN[0])
    if not os.path.exists(out):   # real tags (so it files under the album, as track 7), then bytes that are not audio
        tmp = out + '.tmp.mp3'
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-metadata', f'title={BROKEN[1]}', '-metadata', 'artist=Window Test',
                        '-metadata', 'album=Long Formats', '-metadata', f'track={len(LONG_FMTS) + 1}', '-id3v2_version', '3', tmp], check=True)
        raw = open(tmp, 'rb').read(); os.remove(tmp)
        n = 10 + ((raw[6] & 0x7F) << 21 | (raw[7] & 0x7F) << 14 | (raw[8] & 0x7F) << 7 | (raw[9] & 0x7F))
        junk = bytes((i * 7919 + 13) & 0x7F for i in range(90000))   # never an MP3 frame sync (no 0xFF byte)
        open(out, 'wb').write(raw[:n] + junk)

def phase_long(b, w=412, h=915):
    tag = 'long-formats'
    print(f'\n=== {tag}: long M4A / AAC / Ogg Vorbis / Opus / MP3 play; a song that cannot play starts nothing else (R6-03) ===', flush=True)
    make_long_formats()
    shot = shooter(tag, lambda fn: False)
    ctx, page, _ = boot(b, w, h, tag, wt_done=True, init=DOM_JS)
    T = Touch(page)
    zoom_to_library(page, T, w, h); page.wait_for_timeout(600)
    with page.expect_file_chooser() as fc: page.click('#emptyRecords .er-scan')
    fc.value.set_files(TLIB_LONGFMT)
    page.wait_for_function(f'{APP}.albums.some(a => a.title === "Long Formats" && a.tracks && a.tracks.length === {len(LONG_FMTS) + 1})', timeout=60000); page.wait_for_timeout(1500)
    if page.evaluate(f'{APP}.shell().current') == 'library': open_records(page)
    page.evaluate("""() => { window.__notes = []; new MutationObserver(() => { const e = document.getElementById('rtToast'); const m = e && !e.hidden && e.textContent.trim();
      if (m && window.__notes[window.__notes.length - 1] !== m) window.__notes.push(m); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); }""")
    ai = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Long Formats')")
    NOWQ = f"(() => {{ const q = {APP}.state.queue; return q && q.items[q.index] ? [q.index, q.items[q.index].title, +({APP}.state.engine.position / {APP}.state.engine.sampleRate).toFixed(1), +{APP}.state.T.toFixed(0)] : null; }})()"
    def row(k):
        if pstate(page)['z'] < 0.5: zoom_to_library(page, T, w, h)
        page.evaluate(f'{APP}.tlib.focus({ai}, {{ animate: false }})'); page.wait_for_timeout(700)
        return open_sleeve(page).nth(k)
    def tone_at_pos():
        """wait for a moment well inside a segment, then (dominant Hz, wanted Hz, position)"""
        for _ in range(30):
            p_ = pos(page)
            if 2.5 < p_ % LONG_SEG < LONG_SEG - 3: break
            time.sleep(0.5)
        p_ = pos(page); hz = dom(page); return hz, long_tone(p_), p_
    def s_formats():
        for k, (name, _, title) in enumerate(LONG_FMTS):
            page.evaluate('window.__notes = []')
            row(k).tap()
            try: page.wait_for_function(f"(() => {{ const q = {APP}.state.queue; return q && q.index === {k} && !{APP}.state.jumping && window.__rms() > 0.01; }})()", timeout=20000)
            except Exception: pass
            page.wait_for_timeout(1500)
            nq, notes = page.evaluate(NOWQ), page.evaluate('window.__notes')
            hz, want, p_ = tone_at_pos()
            check(nq and nq[0] == k and nq[1] == title and abs(nq[3] - LONG_SEC) < 3 and not any('Cannot play' in n for n in notes) and is_tone(hz, want),
                  f'{tag}: a 12.5-minute {name.split(".")[-1].upper()} file ("{title}") plays when its row is tapped, the right song at the right place ({nq}, {hz} Hz == {want} Hz at {p_:.1f} s, notes {notes})')
            win = page.evaluate(f'!!({APP}.state.track && {APP}.state.track.windowed)')
            check(win, f'{tag}: "{title}" plays from windows of the file, not one 290 MB decode')
            page.evaluate(f'window.__rt.goTo({{ index: {k}, time: 690 }}, false)')
            try: page.wait_for_function(f'{APP}.state.engine.position / {APP}.state.engine.sampleRate > 690.5 && window.__rms() > 0.01', timeout=20000)
            except Exception: pass
            hz, want, p_ = tone_at_pos()
            check(is_tone(hz, want) and p_ > 690, f'{tag}: a far seek in "{title}" to 11:30 plays that part of the file ({hz} Hz == {want} Hz at {p_:.1f} s)')
            if k == 0: shot(page, 'long-aac-playing')
    step('long formats play (R6-03)', s_formats)
    def s_broken():
        # playing: a tap on a song that cannot play says so, and the song that plays goes on (it never jumps to another)
        before = page.evaluate(NOWQ); page.evaluate('window.__notes = []')
        row(len(LONG_FMTS)).tap(); page.wait_for_timeout(2500)
        after, notes = page.evaluate(NOWQ), page.evaluate('window.__notes')
        check(any(f'Cannot play "{BROKEN[1]}"' in n for n in notes), f'{tag}: a tap on a song that cannot play says which song ({notes})')
        bn = [n for n in notes if 'Cannot play' in n]
        check(bn and all("can't read" in n and not re.search(r'decod|encodingerror|audio data', n, re.I) for n in bn), f'{tag}: ... in plain words, never the decoder\'s own message ({bn}) (R7-11)')
        check(after and before and after[0] == before[0] and after[1] == before[1] and pstate(page)['playing'] and rms(page) > 0.01,
              f'{tag}: ... and the song that was playing goes on, nothing else starts ({before} -> {after})')
        shot(page, 'broken-song-note')
        # paused: the same tap leaves the record paused where it was
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1200)
        x, y, _, _ = center(page, '#tt-playBtn'); T.tap(x, y); page.wait_for_timeout(1500)
        held = page.evaluate(NOWQ); page.evaluate('window.__notes = []')
        row(len(LONG_FMTS)).tap(); page.wait_for_timeout(2500)
        after, notes = page.evaluate(NOWQ), page.evaluate('window.__notes')
        check(any('Cannot play' in n for n in notes) and after and held and after[:2] == held[:2] and abs(after[2] - held[2]) < 1 and not pstate(page)['playing'],
              f'{tag}: paused, a tap on a song that cannot play says so and the record stays paused where it was ({held} -> {after}, playing {pstate(page)["playing"]}, {notes})')
    step('a song that cannot play (R6-03)', s_broken)
    heap = page.context.new_cdp_session(page); heap.send('HeapProfiler.collectGarbage'); hu = heap.send('Runtime.getHeapUsage')
    mb = round(hu['usedSize'] / 1048576, 1); METRICS['js_heap_mb_after_long_formats'] = mb
    check(mb < 200, f'{tag}: the JS heap stays small after five 12.5-minute files ({mb} MB)')
    # the broken file is meant to fail: its decode error in the console is the test, not noise
    CONSOLE[:] = [c for c in CONSOLE if not (c[0] == tag and ('track jump failed' in c[2] or 'album load failed' in c[2] or 'play failed' in c[2]))]
    ctx.close()

# ══ R6-07: a relaunch brings back what was playing, wherever it came from, paused at its place: a Play all queue, a tape, a station, Right ══
# now and an album changed in Up next. The phone's library is a mocked native one (files stay reachable after a reload, as on Android).
RESUME_ROWS = r"""
;(() => {
  try { localStorage.setItem('runout.wtDone', '1'); } catch (e) {}
  const rows = []; let n = 0;
  const album = (artist, name, count, f0) => { for (let i = 0; i < count; i++, n++) rows.push(makeRow(n, { artist, album: name, title: `${name} ${i + 1}`, name: `0${i + 1} ${name} ${i + 1}.wav`, mime: 'audio/wav', relativePath: `Music/${artist}/${name}/`, track: i + 1, durationMs: 40000, genre: 'Rock', year: 1990, hz: f0 + 40 * i })); };
  album('The Dials', 'Heat Wave', 4, 300); album('Mara Quill', 'Night Shift', 4, 520);
  const cache = {}; const wav = (r) => (cache[r.id] = cache[r.id] || makeWav(40, r.hz, 8000));
  for (const r of rows) r.size = wav(r).length;
  const fake = createFakeNative({ rows, bytesFor: (r) => wav(r), permission: 'granted' });
  window.__fake = fake;
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
"""
def resume_hz(title):
    name, i = title.rsplit(' ', 1)
    return (300 if name == 'Heat Wave' else 520) + 40 * (int(i) - 1)
def phase_resume(b, w=412, h=915):
    tag = 'resume'
    print(f'\n=== {tag}: a relaunch brings back a queue, a tape, a station, Right now and an Up next edit, paused at their place (R6-07) ===', flush=True)
    fake_src = open(os.path.join(ROOT, 'test/support/fake-device-native.mjs')).read().replace('export function', 'function')
    shot = shooter(tag, lambda fn: False)
    ctx, page, _ = boot(b, w, h, tag, init=fake_src + RESUME_ROWS + DOM_JS)
    T = Touch(page)
    page.wait_for_function(f'{APP}.albums.length >= 2', timeout=30000); page.wait_for_timeout(2000)
    NOW = f"""(() => {{ const a = {APP}, q = a.state.queue, p = a.state.mixtapes && a.state.mixtapes.play, r = a.radio && a.radio();
      return {{ q: q && q.items[q.index] ? {{ n: q.items.length, i: q.index, title: q.items[q.index].title, ids: q.items.map(x => x.title) }} : null, t: +(a.state.engine.position / a.state.engine.sampleRate).toFixed(1),
        playing: !!(a.stage.player.playing || a.stage.player.starting), tape: p && !p.ended ? {{ id: p.mix.id, idx: p.idx, paused: !!p.paused }} : null,
        chip: (() => {{ const c = document.getElementById('resumeChip'); return c && !c.hidden ? c.getAttribute('aria-label') : null; }})(),
        tuned: r && r.tuner && r.tuner.current ? r.tuner.current.key : null, onAir: !!(r && r.station), rightNow: a.record().rightNow, rms: window.__rms() }}; }})()"""
    def relaunch():
        page.evaluate('dispatchEvent(new Event("pagehide"))'); page.wait_for_timeout(300)
        page.reload(); page.wait_for_function('document.getElementById("latency") && !/boot error/.test(document.getElementById("latency").textContent) && window.__rt')
        page.wait_for_function(f'{APP}.albums.length >= 2', timeout=30000); page.wait_for_timeout(3500)
        return page.evaluate(NOW)
    def play_key_resumes(label, want_title, want_t):
        """the player's Play key starts the restored queue at its song and second, audibly"""
        drawer_to(page, 'albums'); page.wait_for_timeout(400)
        if pstate(page)['z'] > 0.5: T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1200)
        x, y, _, _ = center(page, '#tt-playBtn'); T.tap(x, y); page.wait_for_timeout(2500)
        n = page.evaluate(NOW); hz = dom(page)
        check(n['playing'] and n['q'] and n['q']['title'] == want_title and want_t - 1 <= n['t'] <= want_t + 6 and is_tone(hz, resume_hz(want_title)),
              f'{tag}: {label}: Play starts "{want_title}" at {want_t:.0f} s, audibly ({n["q"] and n["q"]["title"]} at {n["t"]} s, {hz} Hz)')
        x, y, _, _ = center(page, '#tt-playBtn'); T.tap(x, y); page.wait_for_timeout(800)
    def s_queue():
        ids = page.evaluate(f"{APP}.library.tracks.filter(t => /Heat Wave [12]|Night Shift [34]/.test(t.title)).map(t => t.id)")
        page.evaluate(f"{APP}.actions().playTracks({json.dumps(ids)})"); page.wait_for_timeout(2500)
        page.evaluate("window.__rt.goTo({ index: 2, time: 12 }, false)"); page.wait_for_timeout(2500)
        was = page.evaluate(NOW); now = relaunch()
        check(now['q'] and was['q'] and now['q']['ids'] == was['q']['ids'] and now['q']['i'] == was['q']['i'] and abs(now['t'] - was['t']) < 4.5 and not now['playing'] and now['rms'] < 0.005 and now['chip'],
              f'{tag}: a Play all queue across two albums comes back after a relaunch: the same songs, its song and second, paused, with the Resume chip ({was["q"]["title"]} {was["t"]} s -> {now["q"] and now["q"]["title"]} {now["t"]} s, {now["chip"]})')
        disp = page.evaluate('window.__rt.dotDisplay ? window.__rt.dotDisplay() : null')
        check(bool(disp) and disp['lit'] and not disp['msg'] and disp['trackIndex'] == 2, f'{tag}: the resumed record\'s dot display is lit and shows its track number, 03 ({disp}) (R9-07)')
        shot(page, 'queue-resumed')
        play_key_resumes('a Play all queue', was['q']['title'], now['t'])
    step('resume a Play all queue (R6-07)', s_queue)
    def s_upnext():
        hw = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Heat Wave')")
        page.evaluate(f'{APP}.actions().openAlbum({APP}.albums[{hw}].id)'); page.wait_for_timeout(1500)
        page.evaluate(f"{APP}.actions().playTracks({APP}.library.tracks.filter(t => /Heat Wave/.test(t.title)).map(t => t.id))"); page.wait_for_timeout(2500)
        # Play next from another album: the queue is more than the album now (the sleeve's track menu, as a listener does it)
        zoom_to_library(page, T, w, h)
        ns = page.evaluate(f"{APP}.albums.findIndex(a => a.title === 'Night Shift')")
        page.evaluate(f'{APP}.tlib.focus({ns}, {{ animate: false }})'); page.wait_for_timeout(900)
        x, y = page.evaluate("(() => { const r = document.querySelectorAll('.tl-peek .tl-trk')[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()")
        T.tap(x, y, hold=0.7); page.wait_for_timeout(500)
        page.locator('.sm-sheet .sm-act[data-act=next]').tap(); page.wait_for_timeout(600)
        T.pinch(w / 2, h / 2, 20, 120); page.wait_for_timeout(1200)
        was = page.evaluate(NOW); now = relaunch()
        check(was['q'] and 'Night Shift 2' in was['q']['ids'] and now['q'] and now['q']['ids'] == was['q']['ids'] and now['q']['i'] == was['q']['i'] and not now['playing'],
              f'{tag}: a queue changed with Play next comes back as it was ({was["q"] and was["q"]["ids"]} -> {now["q"] and now["q"]["ids"]})')
    step('resume an Up next edit (R6-07)', s_upnext)
    def s_rightnow():
        drawer_to(page, 'songs'); page.wait_for_function(f'{APP}.songs && {APP}.songs()', timeout=10000)
        page.evaluate(f"{APP}.songs().setLayout('list')"); page.wait_for_timeout(800)
        page.click('.sg-rightnow'); page.wait_for_timeout(3000)
        page.evaluate("window.__rt.goTo({ index: 1, time: 9 }, false)"); page.wait_for_timeout(2500)
        was = page.evaluate(NOW); now = relaunch()
        check(was['rightNow'] and now['rightNow'] and now['q'] and was['q'] and now['q']['ids'] == was['q']['ids'] and now['q']['i'] == 1 and abs(now['t'] - was['t']) < 4.5 and not now['playing'],
              f'{tag}: a Right now set comes back at its song, still Right now, paused ({was["q"] and was["q"]["title"]} {was["t"]} s -> {now["q"] and now["q"]["title"]} {now["t"]} s, rightNow {now["rightNow"]})')
    step('resume Right now (R6-07)', s_rightnow)
    def s_tape():
        page.evaluate(f"{APP}.state.mixtapes.quickMake({APP}.library.tracks.slice(0, 6), {{ name: 'Resume Tape' }})"); page.wait_for_timeout(400)
        tid = page.evaluate(f"{APP}.state.mixtapes.list.find(m => m.name === 'Resume Tape').id")
        page.evaluate(f"{APP}.actions().openMixtape({json.dumps(tid)})"); page.wait_for_timeout(2500)
        page.evaluate(f"{APP}.state.mixtapes.nextSong()"); page.wait_for_timeout(2500)
        page.evaluate(f"{APP}.state.engine.seek(9 * {APP}.state.engine.sampleRate)"); page.wait_for_timeout(1500)
        was = page.evaluate(NOW); now = relaunch()
        deck = page.evaluate("(() => { const t = document.querySelector('.tp:not(.hidden)'); return t ? { down: t.querySelector('[data-key=play]').classList.contains('down'), np: (t.querySelector('.tp-np') || {}).innerText || '' } : null; })()")
        check(was['tape'] and now['tape'] and now['tape']['id'] == was['tape']['id'] and now['tape']['idx'] == was['tape']['idx'] == 1 and now['tape']['paused'] and abs(now['t'] - was['t']) < 4.5 and now['rms'] < 0.005,
              f'{tag}: a tape comes back in the deck on its song and second, paused and silent ({was["tape"]} {was["t"]} s -> {now["tape"]} {now["t"]} s, rms {now["rms"]:.3f})')
        check(deck and not deck['down'] and 'song 2' in deck['np'], f'{tag}: the deck shows the tape paused (Play key up) on song 2 ({deck})')
        shot(page, 'tape-resumed')
        page.locator('.tp [data-key=play]').click(); page.wait_for_timeout(2500)
        n = page.evaluate(NOW); hz = dom(page)
        check(n['tape'] and not n['tape']['paused'] and n['t'] >= was['t'] - 1 and is_tone(hz, resume_hz('Heat Wave 2')), f'{tag}: the deck\'s Play goes on from there ({n["tape"]} at {n["t"]} s, {hz} Hz)')
        page.locator('.tp [data-key=play]').click(); page.wait_for_timeout(500)
        page.evaluate("document.querySelector('.tp .btn-close').click()"); page.wait_for_timeout(600)
    step('resume a tape (R6-07)', s_tape)
    def s_radio():
        radio_ready(page); radio_tune(page, 'canned|meridian-91-5'); page.click('.tuner-play'); page.wait_for_timeout(4000)
        was = page.evaluate(NOW)
        drawer_to(page, 'albums'); now = relaunch()
        check(was['onAir'] and not now['onAir'] and now['chip'] and 'Lamplight' in now['chip'], f'{tag}: a station comes back as a Resume chip, off air ({now["chip"]})')
        page.click('#resumeChip'); page.wait_for_timeout(4000)
        n = page.evaluate(NOW)
        check(n['onAir'] and n['tuned'] == 'canned|meridian-91-5' and page.evaluate(f'{APP}.shell().current') == 'radio', f'{tag}: the chip tunes the set to it and puts it on air ({n["tuned"]}, on air {n["onAir"]})')
        radio_stop(page)
    step('resume a station (R6-07)', s_radio)
    ctx.close()

def main():
    os.makedirs(SHOTS, exist_ok=True)
    make_tour_fixtures()
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = launch(p)
        only = [x for x in os.environ.get('TOUR_ONLY', '').split(',') if x]      # debugging aid: TOUR_ONLY=412,native (also long, resume)
        want = lambda k: not only or k in only
        if want('tti'): measure_ttI(b)
        for (w, h) in [(360, 780), (412, 915)]:
            if want(str(w)): tour(b, w, h, f'{w}x{h}')
            if want(str(w)) or want('light'): phase_sweep(b, w, h, 'light')      # R5-19: every section in Light (TOUR_ONLY=light runs the two alone)
        if want('landscape'): tour_landscape(b)
        if want('landscape') or want('sweep'): phase_sweep(b, 915, 412, 'dark'); phase_sweep(b, 780, 360, 'light')      # R5-19: every section in landscape
        if want('landscape') or want('small'): tour_small_landscape(b)      # TOUR_ONLY=small runs this pass alone
        if want('journey'): phase_journey(b); phase_journey(b, 360, 780)
        if want('native'): phase_native(b)
        if want('long'): phase_long(b)
        if want('resume'): phase_resume(b)
        if want('5k'): phase_5k(b)
        b.close()
    if not only or 'bytes' in only: bytes_shipped()
    # ── the console / network log of the WHOLE tour ──
    def known(u): return any(k in u for k in NOISE)
    n404_console = sum(1 for c in CONSOLE if '404' in c[2] and 'Failed to load resource' in c[2])      # the message carries no URL: match them to the known requests instead
    n404_known = sum(1 for n in NETFAIL if known(n[1]) and n[2] == 'HTTP 404')
    cons = [c for c in CONSOLE if not known(c[2]) and not ('404' in c[2] and 'Failed to load resource' in c[2])]
    if n404_console > n404_known: cons.append(('*', 'error', f'{n404_console} console 404 messages but only {n404_known} known stations/ 404 responses'))
    net = [n for n in NETFAIL if not known(n[1])]
    print(f'\nconsole errors/warnings: {len(CONSOLE)} total, {len(cons)} beyond the known stations/ noise; failed requests: {len(NETFAIL)} total, {len(net)} beyond it; page errors: {len(PAGEERR)}', flush=True)
    for c in cons[:20]: print('   console', c)
    for n_ in net[:20]: print('   network', n_)
    for e in PAGEERR[:20]: print('   pageerror', e)
    for c in [c for c in CONSOLE if known(c[2]) or ('404' in c[2] and 'Failed to load resource' in c[2])][:3]: print('   (known noise)', c)
    check(not cons, 'no console errors or warnings during the whole tour except the known stations/ 404')
    check(not net, 'no failed requests during the whole tour except the known stations/ 404')
    check(not PAGEERR, 'no uncaught page errors during the whole tour')
    audit_summary()
    json.dump({'metrics': METRICS, 'console': CONSOLE, 'network': NETFAIL, 'pageerrors': PAGEERR, 'audit': AUDIT, 'audit_stats': AUDIT_STATS, 'fails': fails}, open(os.path.join(OUTDIR, 'tour-report.json'), 'w'), indent=1, default=str)
    print('\nMETRICS', json.dumps(METRICS, indent=1))
    print('\nFAILED: %d' % len(fails)); [print(' -', f) for f in fails]
    sys.exit(1 if fails else 0)

if __name__ == '__main__':
    main()
