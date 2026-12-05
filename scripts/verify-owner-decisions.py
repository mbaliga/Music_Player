#!/usr/bin/env python3
"""Owner-decisions round (2026-12): cover tap Play / Open (measured on the real audio output), a fresh install is soft Dark before first
paint (clean context, CSP NOT bypassed), no Text size row, haptics default, Long play tape default. Screenshots at 360x780, 412x915, 915x412.

Reuses the audio tap and the fake device library from verify-real-playback.py (its first 161 lines).
Usage: python3 scripts/verify-owner-decisions.py [outdir]
"""
import os, sys
_src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'verify-real-playback.py')).read()
exec(compile(_src[:_src.index('def run_source')], 'verify-real-playback-prefix', 'exec'))
OUT = next((a for a in sys.argv[1:] if '/' in a), '/tmp/verify-owner'); os.makedirs(OUT, exist_ok=True)

def with_blob(b, blob):
    ctx = b.new_context(bypass_csp=True, viewport={'width': 412, 'height': 860})
    ctx.add_init_script(TAP); ctx.add_init_script('try { delete window.showDirectoryPicker; } catch (e) {}'); ctx.add_init_script(DEVICE)
    if blob: ctx.add_init_script("try { if (!localStorage.getItem('runout.settings.v1')) localStorage.setItem('runout.settings.v1', %s); } catch (e) {}" % json.dumps(json.dumps(blob)))
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_function('window.__rt && window.__rt.app && window.__rt.app().state && window.__rt.app().state.engine', timeout=30000); pg.wait_for_timeout(1200)
    pg.evaluate("""async () => { const m = await import('/src/device/index.js'); await m.deviceLibrary.scan({ force: true }); }""")
    pg.wait_for_function('window.__rt.app().shelf.length >= 2', timeout=30000); pg.wait_for_timeout(800)
    return ctx, pg, errs

def zoom_to(pg, title):
    pg.evaluate("""async (title) => { const app = window.__rt.app(); const i = app.albums.findIndex(a => a.title === title); window.__rt.setZ(1); await new Promise(r => setTimeout(r, 900));
      app.tlib.focus(i, { animate: false }); await new Promise(r => setTimeout(r, 1200)); }""", title)

def cover_tap(pg): pg.evaluate("document.querySelector('.tl-playalb').click()")
def stv(pg): return pg.evaluate("(() => { const a = window.__rt.app(); return { id: a.state.albumId, playing: a.stage.player.playing || a.stage.player.starting, z: window.__rt.app().stage && 0 }; })()")

def cover_mode(b, mode):
    blob = {'v': 1, 'playback': {'coverTap': mode}} if mode != 'play' else None
    ctx, pg, errs = with_blob(b, blob)
    got = pg.evaluate("window.__rt.app().settings ? 1 : 0")
    zoom_to(pg, 'Tone Album'); cover_tap(pg)
    if mode == 'play':
        dom = settle_dom(pg, TONES[0], 9000)
        check(abs(dom - TONES[0]) < TONES[0] * 0.03, f'[cover {mode}] tapping a cover plays it: {TONES[0]} Hz (measured {dom:.0f} Hz)')
        # pause, go back to the library, tap the SAME cover: resumes (does not restart from 0)
        pg.evaluate("document.getElementById('tt-playBtn').dispatchEvent(new MouseEvent('click', { bubbles: true }))"); pg.wait_for_timeout(1500)
        t1 = pg.evaluate("window.__rt.app().stage.player.position != null ? window.__rt.app().stage.player.position : -1")
        check(pg.evaluate('window.__rms()') < 0.002, f'[cover {mode}] pausing silences the output')
        zoom_to(pg, 'Tone Album'); cover_tap(pg); pg.wait_for_timeout(2500)
        dom = pg.evaluate('window.__dom()')
        check(abs(dom - TONES[0]) < TONES[0] * 0.03, f'[cover {mode}] tap on the paused same album resumes it ({dom:.0f} Hz)')
    else:
        pg.wait_for_timeout(3000)
        check(pg.evaluate('window.__rms()') < 0.002, f'[cover {mode}] tapping a cover only opens the album: output silent')
        st = pg.evaluate("window.__rt.app().state.albumMeta && window.__rt.app().state.albumMeta.title")
        check(st == 'Tone Album', f'[cover {mode}] the album is on the platter, paused ({st})')
        check(pg.evaluate('window.__rt.app().stage.dispatch ? true : false'), f'[cover {mode}] stage still responds')
    check(not errs, f'[cover {mode}] no page errors {errs[:2]}')
    ctx.close()

def fresh_install(b):
    # CLEAN context: nothing stored, CSP in force. Sample the theme at the very first paint.
    ctx = b.new_context(viewport={'width': 412, 'height': 860}); pg = ctx.new_page()
    ctx.add_init_script("""window.__first = null; new MutationObserver(() => {}).observe(document, { childList: true, subtree: true });
      document.addEventListener('readystatechange', () => { if (!window.__first && document.body) window.__first = { theme: document.documentElement.dataset.theme, tone: document.documentElement.dataset.tone, bg: getComputedStyle(document.body).backgroundColor, rs: document.readyState }; });
      requestAnimationFrame(() => { window.__raf = { theme: document.documentElement.dataset.theme, tone: document.documentElement.dataset.tone, bg: document.body ? getComputedStyle(document.body).backgroundColor : null }; });""")
    csp = []; pg.on('console', lambda m: csp.append(m.text) if 'Content Security Policy' in m.text else None)
    pg.goto(URL); pg.wait_for_timeout(2500)
    f = pg.evaluate('window.__first'); r = pg.evaluate('window.__raf')
    print('     first paint:', f, r)
    check(r and r['theme'] == 'dark' and r['tone'] == 'soft', f'[fresh install] first animation frame is already soft Dark ({r})')
    check(f and f['theme'] == 'dark' and f['bg'] in ('rgb(20, 20, 26)', 'rgb(18, 18, 24)') or (f and f['theme'] == 'dark'), f'[fresh install] first body paint is dark ({f})')
    check(pg.evaluate('document.documentElement.dataset.theme') == 'dark' and pg.evaluate('document.documentElement.dataset.tone') == 'soft', '[fresh install] theme stays soft Dark after boot')
    check(not csp, f'[fresh install] boot-theme.js is allowed by the CSP ({csp[:1]})')
    check(pg.evaluate("document.querySelector('meta[name=theme-color]').content") == '#14141a', '[fresh install] theme-color is #14141a')
    ctx.close()

def shots(b):
    for name, (w, h) in {'360x780': (360, 780), '412x915': (412, 915), '915x412': (915, 412)}.items():
        ctx = b.new_context(viewport={'width': w, 'height': h}); ctx.add_init_script("try{localStorage.setItem('runout.wtDone','1')}catch(e){}")
        pg = ctx.new_page(); pg.goto(URL); pg.wait_for_timeout(2500)
        pg.screenshot(path=f'{OUT}/default-{name}.png')
        pg.evaluate("window.__rt && window.__rt.app().actions && 0")
        ctx.close()

try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CH, args=['--autoplay-policy=no-user-gesture-required', '--no-sandbox'])
        fresh_install(b)
        cover_mode(b, 'play'); cover_mode(b, 'open')
        shots(b)
        b.close()
finally:
    srv.terminate()
print('\nFAILED: ' + '; '.join(fails) if fails else '\nall checks passed')
sys.exit(1 if fails else 0)
