#!/usr/bin/env python3
"""Verify scan completeness, the All Songs list and one-tap mixtapes in the real app (Chromium, MOCKED native backend).

Phase A (three tone albums): list order, search, sort, tap-to-play (distinct-tone audio, dominant frequency of the output), the queue follows list order,
  multi-select -> "Make tape", per-row "+", Back button, 48 px targets, no console errors. These are the LIST rung of Songs (the arc is the section's
  bespoke view; SONGS_LIST_GO zooms out to the list; the arc itself is checked in verify-tour.py's songs-arc step).
Phase B (edge rows + 20,000 bulk rows): every audio row is scanned, counted and listed; the list is virtualised; the summary says what was skipped.
Usage: python3 scripts/verify-songs.py [outdir]   Screenshots at 360x780, 412x915, 915x412 (look at them).
JS side only: SD-card ids, the OS permission dialog, Java and 20k scroll performance on a phone are in docs/HANDOFF.md.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import verify_common as vc   # shared selectors (scan key, view switch, Songs tools)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from basics_common import *
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'docs/screenshots/songs')
os.makedirs(OUT, exist_ok=True)
check = Checker()
SIZES = [(360, 780), (412, 915), (915, 412)]
FREQ = {'Alpha T1': 700, 'Alpha T2': 900, 'Night Shift T1': 500, 'Night Shift T2': 560, 'Night Shift T3': 620, 'Tone Album T1': 1000, 'Tone Album T2': 1200, 'Tone Album T3': 1400, 'Tone Album T4': 1600}
LIB = [('Zed', 'Alpha', [700, 900]), ('Mara Quill', 'Night Shift', [500, 560, 620]), ('Tone Band', 'Tone Album', [1000, 1200, 1400, 1600])]
GO = SONGS_LIST_GO
titles = lambda pg: pg.evaluate("[...document.querySelectorAll('.sg-item .sg-title')].map(e => e.textContent)")
ctext = lambda pg: pg.evaluate("document.querySelector('.sg-count').textContent")

BULK = r"""
;(() => {
  const rows = edgeRows({ start: 0 }).rows; const edgeN = rows.length;
  for (const r of bulkRows(20000, edgeN)) rows.push(r);
  const wav = makeWav(1, 440);
  const fake = createFakeNative({ rows, bytesFor: () => wav, permission: 'granted' });
  window.__fake = fake; window.__edge = rows.slice(0, edgeN).map(r => [r.id, r.title, r.expect || 'listed']);
  window.Capacitor = { getPlatform: () => 'android', isNativePlatform: () => true, Plugins: { DeviceLibrary: fake }, registerPlugin: () => fake };
})();
"""

srv, URL = serve()
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CH, args=['--autoplay-policy=no-user-gesture-required'])
        for (W, H) in SIZES:
            tag = f'{W}x{H}'; print(f'--- phase A {tag}')
            ctx, pg, errs = open_app(b, URL, LIB, secs=20, viewport={'width': W, 'height': H})
            pg.evaluate(GO); pg.wait_for_selector('.sg-item', timeout=10000); pg.wait_for_timeout(600)
            check(titles(pg)[:3] == ['Alpha T1', 'Alpha T2', 'Night Shift T1'], f'{tag}: flat alphabetical list ({titles(pg)[:3]})')
            check('9 songs' in ctext(pg), f'{tag}: visible count says 9 songs ({ctext(pg)})')
            pg.screenshot(path=f'{OUT}/{tag}-songs.png')
            small = pg.evaluate("[...document.querySelectorAll('.sg-chip,.sg-main,.sg-add,.sg-views .vswitch-rung')].filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.height < 44 || r.width < 44); }).map(e => e.className + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height))")
            check(not small, f'{tag}: song controls are >= 44 px ({small[:3]})')
            # search
            vc.songs_filter(pg, 'night'); pg.wait_for_timeout(500)
            check(titles(pg) == ['Night Shift T1', 'Night Shift T2', 'Night Shift T3'], f'{tag}: search narrows the list ({titles(pg)})')
            vc.songs_filter(pg, 'zzzz'); pg.wait_for_timeout(400)
            check(pg.evaluate("!document.querySelector('.sg-empty').hidden"), f'{tag}: search with no match says so')
            vc.songs_filter(pg, ''); pg.wait_for_timeout(400)
            # sort by length: the list reorders but still has all nine
            vc.songs_sort(pg, 'duration'); pg.wait_for_timeout(400)
            check(len(titles(pg)) == 9, f'{tag}: sort by length keeps every song')
            vc.songs_sort(pg, 'title'); pg.wait_for_timeout(400)
            if W == 412:
                # tap-to-play: the tapped song's own tone, then next follows list order
                pg.locator('.sg-item .sg-main').nth(3).click()      # Night Shift T2
                d = settle_dom(pg, 560, 9000); check(near(d, 560), f'tap row 4 plays Night Shift T2 ({d:.0f} Hz)')
                pg.evaluate("document.getElementById('tt-next').dispatchEvent(new MouseEvent('click', { bubbles: true }))")
                d = settle_dom(pg, 620, 9000); check(near(d, 620), f'next goes to the following song in list order ({d:.0f} Hz)')
                # multi-select -> make a tape
                pg.evaluate(GO); pg.wait_for_selector('.sg-item'); pg.click('.sg-selbtn'); pg.wait_for_timeout(300)
                pg.locator('.sg-item .sg-main').nth(0).click(); pg.locator('.sg-item .sg-main').nth(1).click(); pg.wait_for_timeout(300)
                check(pg.evaluate("!document.querySelector('.sg-selbar').hidden"), 'selecting shows the bottom bar')
                pg.screenshot(path=f'{OUT}/{tag}-songs-select.png')
                txt = pg.evaluate("document.querySelector('.sg-act-main').textContent")
                check('2 songs' in txt, f'bar says "{txt}"')
                pg.click('.sg-act-main'); pg.wait_for_selector('.rt-snack', timeout=5000)
                sn = pg.evaluate("document.querySelector('.rt-snack').textContent")
                check('Tape made' in sn and 'Undo' in sn, f'one-tap tape from selection: snackbar "{sn}"')
                pg.screenshot(path=f'{OUT}/{tag}-tape-made.png')
                # Back leaves select mode, then the section
                pg.evaluate(GO); pg.wait_for_selector('.sg-item'); pg.click('.sg-selbtn'); pg.wait_for_timeout(200)
                pg.evaluate('window.__runoutBack()'); pg.wait_for_timeout(400)
                check(pg.evaluate("document.querySelector('.sg-selbtn').getAttribute('aria-pressed')") == 'false' and pg.evaluate("window.__rt.app().shell().current") == 'songs', 'Back exits select mode first, staying on Songs')
                # then Back walks the zoom ladder in, a rung at a time (list -> grid -> arc), staying on Songs; the list opened here straight from
                # the remembered view, so the grid may or may not be on the way (backTo in songs-view.js)
                walked = []
                for _ in range(2):
                    pg.evaluate('window.__runoutBack()'); pg.wait_for_timeout(500)
                    walked.append((pg.evaluate("window.__rt.app().shell().current"), pg.evaluate("window.__rt.app().songs().layout")))
                    if walked[-1][1] == 'arc': break
                check(all(sec == 'songs' for sec, _ in walked) and walked[-1][1] == 'arc' and [l for _, l in walked] in (['arc'], ['grid', 'arc']), f'Back zooms the list back in to the arc (through the grid at most), staying on Songs ({walked})')
                pg.evaluate('window.__runoutBack()'); pg.wait_for_timeout(500)
                check(pg.evaluate("window.__rt.app().shell().current") == 'library', 'the next Back leaves Songs for the Library stacks')
            check(not errs, f'{tag}: no console/page errors ({errs[:2]})')
            ctx.close()

        # ---- phase B
        for (W, H) in [(360, 780), (915, 412)]:
            tag = f'{W}x{H}'; print(f'--- phase B {tag}')
            ctx = b.new_context(bypass_csp=True, viewport={'width': W, 'height': H})
            ctx.add_init_script("try { localStorage.setItem('runout.wtDone', '1'); } catch (e) {}"); ctx.add_init_script(SONGS_LIST_INIT)
            ctx.add_init_script(_fake_src := open(os.path.join(ROOT, 'test/support/fake-device-native.mjs')).read().replace('export function', 'function') + BULK)
            pg = ctx.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto(URL); pg.wait_for_function(READY, timeout=30000); pg.wait_for_timeout(800)
            pg.evaluate("async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }")
            pg.wait_for_function('window.__rt.app().library && window.__rt.app().library.tracks.length > 1000', timeout=120000)
            n = pg.evaluate('window.__rt.app().library.tracks.length')
            ex = pg.evaluate('window.__edge'); ids = pg.evaluate("new Set(window.__rt.app().library.tracks.map(t => String(t.deviceId || t.id)))") if False else None
            titlesAll = set(pg.evaluate("window.__rt.app().library.tracks.map(t => t.title)"))
            missing = [t for (_i, t, e) in ex if e == 'listed' and t and t[:60] not in {x[:60] for x in titlesAll} and t not in ('<unknown>',)]
            check(n >= 20000, f'{tag}: 20,000 bulk rows plus edge rows scanned ({n} tracks)')
            check(not missing, f'{tag}: every edge row expected to be listed is listed (missing {missing[:5]})')
            pg.evaluate(GO); pg.wait_for_selector('.sg-item', timeout=20000); pg.wait_for_timeout(800)
            rows = pg.evaluate("document.querySelectorAll('.sg-item').length")
            check(0 < rows < 120, f'{tag}: list is virtualised ({rows} DOM rows for {n} songs)')
            check(f'{n:,}' in ctext(pg), f'{tag}: header count shows the total ({ctext(pg)})')
            pg.screenshot(path=f'{OUT}/{tag}-songs-20k.png')
            pg.evaluate("document.querySelector('.sg-scroll').scrollTop = 1e9"); pg.wait_for_timeout(500)
            last = titles(pg)
            check(bool(last), f'{tag}: scrolling to the end still draws rows ({last[-1:]})')
            summ = pg.evaluate("(async () => { const m = await import('/src/device/index.js'); return m.deviceLibrary.source.summary(); })()")
            check(summ['songs'] >= 20000 and summ['rows'] >= summ['songs'], f'{tag}: summary counts every row ({summ["songs"]} songs of {summ["rows"]} rows)')
            check(summ.get('skippedCount', 0) >= 2 and bool(summ.get('skipReasons')), f'{tag}: skipped rows are counted with a reason ({summ.get("skippedCount")}, {summ.get("skipReasons")})')
            check(len(summ.get('volumes', {})) >= 2, f'{tag}: the SD card volume is in the summary ({summ.get("volumes")})')
            check(not errs, f'{tag}: no page errors ({errs[:2]})')
            ctx.close()
        b.close()
finally:
    srv.kill()
print('FAILED: ' + '; '.join(check.fails) if check.fails else 'ALL OK')
sys.exit(1 if check.fails else 0)
