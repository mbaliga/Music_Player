#!/usr/bin/env python3
"""Layout and tap-target checks for the Radio tab (the tuner, its keys and presets, the show's card, the station search) in desktop
Chromium + Playwright.

Needs: ffmpeg, Playwright for Python, the dev server:  python3 serve.py 8123   (CHROME=/path/to/chrome when needed)
Usage:  python3 scripts/verify-radio-layout.py [outdir]     Exits non-zero when an assertion fails; screenshots go to outdir/shots.

The Radio tab is one tuner since review round 1 (src/radio/tuner.js): a band of stations behind the glass (.tuner-glass, a slider), one
Play key under the needle (.tuner-play), Stop beside it while a show is on air (.radio-stop), the session's own keys (Skip, Call in) in
.set-keys, presets, an "All" key that zooms out to the tiles, the show's card in .ai-panel and its cast in the set's foot. The station
search is the search overlay's Radio filter.

Asserts, at 360x780, 320x640 and 412x915:
  * the tuner's keys (Play, the presets, All, the favourite star) are >= 44 px or have a 44 px hit area; no role=button container holds a button
  * no horizontal page scroll, the scroller keeps >= 190 px, and the set stays inside the screen: idle, playing, long captions, a long
    error / music-only note, and the cast list expanded
  * favourites of pre-written shows take the show's name from the stations index; one whose show is gone is not on the band
  * while a show plays there is exactly one Stop, reachable, and the cast row is reachable; Skip and Stop are >= 44 px
(second pass, 360x780 / 412x915 / 915x412, a MOCKED station directory)
  * plain wording (no "Pre-written show" / "Night (any time)"); the directory's stations join the band; a long station name is shown whole
    in the tuner's read-out; an internet station plays from the band and Stop stops it; All opens the tiles (>= 44 px)
  * the search overlay opened on its Radio filter: the directory key >= 44 px, "Searching" while it loads, the results (rows >= 44 px,
    long names not cut), "No stations found", and an error that says the directory is not reachable
"""
import json, os, sys, time
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(ROOT, 'scripts/verify-canned-radio.py')).read()
src = src[:src.index('def run():')]
OUTDIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/radio-layout'
sys.argv = ['x', OUTDIR]
exec(src)                                  # helpers: make_fixtures, open_radio, scan, tune, play_tuned, launch, FAKE_SPEECH, SHOTS, RADIO
make_fixtures()
VIEWS = [(360, 780), (320, 640), (412, 915)]
MIN_SCROLLER = 190
LONG = 'Welcome back to the show everybody, this is a deliberately long caption line that wraps over several rows on a narrow phone screen to stress the card height. ' * 2
fails = []
def check(ok, msg):
    if not ok: fails.append(msg)
    print(('ok   ' if ok else 'FAIL ') + msg)

STATE = '''() => { const w = document.querySelector('#paneRadio .lib-grid-wrap'), t = document.querySelector('#paneRadio .tuner'), p = document.querySelector('.ai-panel');
  const r = t.getBoundingClientRect();
  return { scroller: Math.round(w.getBoundingClientRect().height), cardUp: !!p && !p.classList.contains('hidden'), hscroll: document.documentElement.scrollWidth > innerWidth,
           setInside: r.left >= -0.5 && r.right <= innerWidth + 0.5 } }'''
# the screen audit's touch-target rule (verify-tour.py): 44 x 44 CSS px, or a hit area that reaches 44 px around the control's centre
TARGET_JS = '''(sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility === 'visible' && !e.disabled).map((e) => {
  const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, d = 21;
  const hits = (x, y) => { const h = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x)), Math.min(innerHeight - 1, Math.max(0, y))); return !!h && (h === e || e.contains(h)); };
  const ok = (r.width >= 43.5 && r.height >= 43.5) || [[0, 0], [-d, 0], [d, 0], [0, -d], [0, d]].every(([dx, dy]) => hits(cx + dx, cy + dy));
  return { ok, what: (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 28), w: Math.round(r.width), h: Math.round(r.height) }; })'''
def targets(page, sel, what, tag, need_one=True):
    page.evaluate('(s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: "center" }); }', sel); time.sleep(0.15)
    t = page.evaluate(TARGET_JS, sel)
    bad = [x for x in t if not x['ok']]
    check((bool(t) or not need_one) and not bad, f'{tag}: {what}: >= 44 px or a 44 px hit area ({len(t)} seen; small: {bad[:3]})')
def reachable(page, sel):
    """The element can be brought fully on screen by scrolling (it is not cut off by its own box or the screen's edge)."""
    return page.evaluate('''(s) => { const e = document.querySelector(s); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5; }''', sel)

with sync_playwright() as p:
    b = launch(p)
    for (w, h) in VIEWS:
        tag = f'{w}x{h}'
        ctx = b.new_context(bypass_csp=True, viewport={'width': w, 'height': h})
        ctx.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch(e) {}')
        ctx.add_init_script(FAKE_SPEECH)
        page = ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        open_radio(page)
        def snap(state):
            m = page.evaluate(STATE)
            page.screenshot(path=f'{SHOTS}/{tag}-{state}.png')
            check(m['scroller'] >= MIN_SCROLLER, f'{tag} {state}: radio scroller {m["scroller"]} px >= {MIN_SCROLLER}')
            check(not m['hscroll'], f'{tag} {state}: no horizontal page scroll')
            check(m['setInside'], f'{tag} {state}: the tuner stays inside the screen')
        snap('idle')
        # tap targets
        targets(page, '#paneRadio .tuner-play', 'the Play key', tag)
        targets(page, '#paneRadio .set-preset', 'the preset keys', tag)
        targets(page, '#pageRadio .vswitch-rung', 'the view switch keys (tuner | grid | small grid | list, R2-09)', tag)
        rg = page.eval_on_selector_all('#pageRadio .vswitch-rung', 'els => els.map(e => e.dataset.rung)')
        check(rg[:1] == ['bespoke'] and 'grid' in rg and 'list' in rg, f'{tag}: the tuner is the first rung; the tiles (grid) and the list are rungs of the one switch ({rg})')
        targets(page, '#paneRadio .tuner-read .set-star', 'the favourite star', tag, need_one=False)
        check(page.locator('#paneRadio [role=button] button, #paneRadio [role=button] a').count() == 0, f'{tag}: no role=button container holds a button')
        # favourites of shows: the band names them from the stations index; a show that is gone is not on the band
        page.evaluate('''() => { const e = (id, name) => ({k: 'canned|' + id, type: 'canned', id, at: 1, snap: {name, tags: ['canned'], country: '', codec: '', bitrate: 0}});
            localStorage.setItem('runout.radio.v1', JSON.stringify({v: 1, favs: [e('meridian-91-5', 'Old Station Name'), e('gone-station', 'Gone FM')], recents: [], last: e('gone-station', 'Gone FM')})); }''')
        open_radio(page)
        names = page.evaluate(f'{RADIO}.tuner.stations.map(s => s.name)')
        check('Lamplight' in names and 'Old Station Name' not in names, f'{tag}: a favourite show takes its name from the stations index ({names[:8]})')
        check('Gone FM' not in names and 'Gone FM' not in page.inner_text('#paneRadio'), f'{tag}: a favourite whose show is gone is not on the band')
        scan(page)
        check(bool(tune(page, 'canned|meridian-91-5')), f'{tag}: the band tunes to Lamplight')
        time.sleep(0.3); page.click('.tuner-play')
        page.wait_for_selector('.pw-label', state='visible', timeout=10000)
        page.wait_for_function('document.querySelectorAll(".ai-cap").length>0', timeout=30000)
        snap('playing')
        time.sleep(1.0)
        # one Stop while a show plays (the set's), reachable, and the cast row ("Cast and voices") reachable
        n_stop = page.evaluate('''() => [...document.querySelectorAll('#paneRadio button')].filter((b) => { const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
            return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && /^(■ )?Stop( now)?$/.test(b.textContent.trim()); }).length''')
        check(n_stop == 1 and reachable(page, '.radio-stop') and reachable(page, '.ai-voices summary'), f'{tag}: exactly one Stop while a show plays ({n_stop}), and Stop and the cast row can be brought on screen')
        page.evaluate('''(L) => { document.querySelector('.ai-panel .ai-captions').replaceChildren(...[1, 2, 3].map(i => { const d = document.createElement('div'); d.className = 'ai-cap'; d.textContent = 'Speaker ' + i + ': ' + L; return d; })); }''', LONG)
        snap('long-captions')
        page.evaluate('''(L) => { const n = document.querySelector('.ai-panel .ai-note'); n.textContent = L; n.classList.add('warn'); }''', LONG[:200])
        snap('error-note')
        targets(page, '.set-keys [data-act="skip"]', 'Skip', tag)
        targets(page, '.radio-stop', 'Stop', tag)
        page.click('.ai-voices summary'); time.sleep(0.4)
        snap('cast-expanded')
        check(not errs, f'{tag}: no page errors {errs[:2]}')
        ctx.close()
    b.close()

# ── second pass: the band with directory stations, an internet station, the tiles, and the station search, against a mocked directory ──
STN = [{'stationuuid': f'u{i}', 'name': n, 'url_resolved': f'https://example.invalid/s{i}', 'country': c, 'codec': 'MP3', 'bitrate': 128, 'tags': t, 'votes': 100 - i, 'lastcheckok': 1}
       for i, (n, c, t) in enumerate([('Jazz FM London Smooth Classics and Evening Standards', 'United Kingdom of Great Britain', 'jazz,smooth jazz,lounge'), ('KJAZZ 88.1', 'USA', 'jazz,bebop'), ('Radio Swiss Jazz', 'Switzerland', 'jazz')])]
CORS = {'access-control-allow-origin': '*'}
with sync_playwright() as p:
    b = launch(p)
    for (w, h) in [(360, 780), (412, 915), (915, 412)]:
        tag = f'{w}x{h} search'
        ctx = b.new_context(bypass_csp=True, viewport={'width': w, 'height': h}, has_touch=True, is_mobile=True)
        ctx.add_init_script('window.showDirectoryPicker = undefined; try { localStorage.setItem("runout.wtDone", "1"); } catch(e) {}')
        ctx.add_init_script(FAKE_SPEECH)
        mode = {'v': 'ok'}; held = []; streams = []
        def route(r):
            u = r.request.url
            if 'all.api.radio-browser' in u: return r.fulfill(status=200, content_type='application/json', body='[{"name":"de1.api.radio-browser.info"}]', headers=CORS)
            if 'stations/search' in u:
                if mode['v'] == 'hold': held.append(r); return
                if mode['v'] == 'fail': return r.abort()
                return r.fulfill(status=200, content_type='application/json', body='[]' if mode['v'] == 'none' else json.dumps(STN), headers=CORS)
            if 'example.invalid' in u: streams.append(r); return   # a stream that never answers: the station stays on "Tuning in"
            r.continue_()
        ctx.route('**/*', route)
        page = ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        open_radio(page)
        page.wait_for_function(f'{RADIO}.tuner.stations.filter(s => s.kind === "internet").length >= 3', timeout=10000)
        page.screenshot(path=f'{SHOTS}/{tag}-0-tuner.png')
        txt = page.inner_text('#paneRadio')
        check('Pre-written show' not in txt and '(any time)' not in txt and 'Night (' not in txt, f'{tag}: no "Pre-written show" / "Night (any time)" jargon on the tab')
        check(not page.evaluate('document.documentElement.scrollWidth > innerWidth'), f'{tag}: no horizontal page scroll')
        # a long internet station name is shown whole in the read-out (it wraps whole words: nothing cut, no ellipsis)
        long_key = page.evaluate(f'{RADIO}.tuner.stations.find(s => /Jazz FM London/.test(s.name)).key')
        tune(page, long_key); time.sleep(0.4)
        nm = page.evaluate('''() => { const e = document.querySelector('.tuner-name'), s = getComputedStyle(e);
            return { text: e.textContent, clipped: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2, ell: s.textOverflow === 'ellipsis' && /hidden|clip/.test(s.overflowX) && s.whiteSpace === 'nowrap' }; }''')
        check('Jazz FM London' in nm['text'] and not nm['clipped'] and not nm['ell'], f'{tag}: a long station name is shown whole in the read-out ({nm})')
        # an internet station plays from the band; Stop stops it
        page.click('.tuner-play'); time.sleep(0.6)
        on = page.evaluate(f'!!{RADIO}.station')
        check(on and page.locator('.radio-stop:visible').count() == 1, f'{tag}: Play starts the tuned internet station and Stop shows')
        page.screenshot(path=f'{SHOTS}/{tag}-1-internet-tuning.png')
        page.click('.radio-stop'); time.sleep(0.5)
        check(page.evaluate(f'!{RADIO}.station'), f'{tag}: ...and Stop stops it')
        # the grid rung: the station tiles (Escape, or Back, closes them)
        page.click('#pageRadio .vswitch-rung[data-rung="grid"]'); page.wait_for_selector('#paneRadio .shelf:not([hidden])', timeout=4000); time.sleep(0.4)
        targets(page, '#paneRadio .shelf .shelf-tile, #paneRadio .shelf .shelf-row', 'the station tiles', tag)
        page.screenshot(path=f'{SHOTS}/{tag}-2-tiles.png')
        page.keyboard.press('Escape'); time.sleep(0.4)
        if page.locator('#paneRadio .shelf:not([hidden])').count(): page.evaluate('window.__runoutBack && window.__runoutBack()'); time.sleep(0.4)
        check(page.locator('#paneRadio .shelf:not([hidden])').count() == 0, f'{tag}: the tiles close again')
        # the station search: the search overlay on its Radio filter
        page.evaluate('''() => document.dispatchEvent(new CustomEvent('runout:search', { detail: { chip: 'stations', query: 'jazz' } }))''')
        page.wait_for_selector('.search-ov:not(.hidden)', timeout=4000); time.sleep(0.6)
        check(page.get_attribute('.so-chip[data-chip="stations"]', 'aria-checked') == 'true', f'{tag}: the overlay opens on its Radio filter')
        targets(page, '.so-dirbtn', 'the directory key', tag)
        mode['v'] = 'hold'; page.click('.so-dirbtn')
        page.wait_for_function('[...document.querySelectorAll(".so-dir .so-note")].some(n => /Searching/.test(n.textContent))', timeout=5000)
        page.screenshot(path=f'{SHOTS}/{tag}-3-loading.png')
        for _ in range(100):
            if held: break
            page.wait_for_timeout(50)
        mode['v'] = 'ok'
        for r in held: r.fulfill(status=200, content_type='application/json', body=json.dumps(STN), headers=CORS)
        page.wait_for_function('document.querySelectorAll(".so-dir .so-row").length === 3', timeout=8000)
        targets(page, '.so-dir .so-row', 'the directory results', tag)
        cut = page.evaluate('''() => [...document.querySelectorAll('.so-dir .so-row .so-t')].filter((e) => { const s = getComputedStyle(e); return e.scrollWidth > e.clientWidth + 1 && (s.textOverflow === 'ellipsis' || /hidden|clip/.test(s.overflowX)); }).map((e) => e.textContent)''')
        check(not cut, f'{tag}: directory results show their names whole ({cut[:2]})')
        page.screenshot(path=f'{SHOTS}/{tag}-4-results.png')
        # nothing found, then an error
        mode['v'] = 'none'; page.fill('.so-input', 'zzzqq'); time.sleep(0.6); page.click('.so-dirbtn')
        page.wait_for_function('[...document.querySelectorAll(".so-dir .so-note")].some(n => /No stations found/.test(n.textContent))', timeout=8000)
        check(True, f'{tag}: an empty directory search says "No stations found"')
        page.screenshot(path=f'{SHOTS}/{tag}-5-none.png')
        mode['v'] = 'fail'; page.fill('.so-input', 'qqzzz'); time.sleep(0.6); page.click('.so-dirbtn')
        page.wait_for_function('[...document.querySelectorAll(".so-dir .so-note")].some(n => /not reachable|offline/i.test(n.textContent))', timeout=15000)
        check(True, f'{tag}: a failed directory search says the directory is not reachable')
        page.screenshot(path=f'{SHOTS}/{tag}-6-error.png')
        page.keyboard.press('Escape'); time.sleep(0.4)
        check(page.evaluate('document.querySelector(".search-ov").classList.contains("hidden")'), f'{tag}: Escape closes the search')
        check(not errs, f'{tag}: no page errors {errs[:2]}')
        ctx.close()
    b.close()
print('FAILED' if fails else 'ALL OK', len(fails))
sys.exit(1 if fails else 0)
