"""Small selectors shared by the verify-*.py scripts, written against roles, ids and data attributes rather than visible wording, so a
relabel ("Albums" -> "Records", a new empty-library card) does not break them.  Import with:  import verify_common as vc
(scripts/ is on sys.path when a script runs as `python3 scripts/verify-x.py`)."""
import json

VIS = ("const vis = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' "
       "&& !e.closest('[hidden]') && !e.closest('[inert]');")

# The Records library's one Scan key: while the library is empty that is the empty card's primary key (R2-14, #emptyRecords), else the
# toolbar's Scan / Rescan chip. Candidates are tried in order; the first one on screen wins.
SCAN_KEYS = ['#emptyRecords .er-scan', '#emptyRecords [data-act="scan"]', '#emptyRecords button.primary',
             '#pageAlbums .tl-scan', '.tl-scan']
SCAN_KEY_JS = '(() => { ' + VIS + ' const qs = ' + json.dumps(SCAN_KEYS) + """;
  for (const q of qs) { const e = document.querySelector(q); if (vis(e)) return q; } return null; })()"""


def scan_key(page):
    """the selector of the Scan key that is on screen now (None if there is none)"""
    return page.evaluate(SCAN_KEY_JS)


def click_scan(page, timeout=10000):
    """press the Records library's visible Scan key (scrolled into view first); waits up to `timeout` ms for one to show"""
    page.wait_for_function(SCAN_KEY_JS.replace('return q; } return null;', 'return q; } return false;'), timeout=timeout)
    q = scan_key(page)
    page.locator(q).first.scroll_into_view_if_needed()
    page.click(q)
    return q


def scan_files(page, files, timeout=10000):
    """press the visible Scan key and hand the file chooser `files` (a folder or a list of paths)"""
    page.wait_for_function(SCAN_KEY_JS.replace('return q; } return null;', 'return q; } return false;'), timeout=timeout)
    q = scan_key(page)
    page.locator(q).first.scroll_into_view_if_needed()
    with page.expect_file_chooser() as fc: page.click(q)
    fc.value.set_files(files)
    return q


# The pinch-ladder view switch (src/ui/view-switch.js): one `.vswitch-rung[data-rung=...]` cell per rung, inside the page.
def rung(page_sel, name):
    return f'{page_sel} .vswitch-rung[data-rung="{name}"]'


def open_records_from_library(page, timeout=5000):
    """from the Library home (the stacks), open the records stack (data-section, not its label)"""
    page.click('#pageLibrary .stk[data-section="albums"]')
    page.wait_for_function("window.__rt.app().shell().current === 'albums'", timeout=timeout)


def open_sleeve(page, tap=False):
    """Turn the centre album's sleeve over to its printed back, where the tracklist now lives (R2: tracks on the sleeve's back), with its
    named key (.tl-flip, aria-expanded), unless it already is. Returns a locator for the track rows on the back."""
    if not page.evaluate('window.__rt.app().tlib.isSleeveOpen()'):
        key = page.locator('.tl-flip')
        if tap: key.tap()
        else: key.click()
        page.wait_for_function('window.__rt.app().tlib.isSleeveOpen()', timeout=5000)
        page.wait_for_timeout(600)                       # the turn takes FLIP_MS (380 ms)
    return page.locator('.tl-back .tl-trk')


def close_sleeve(page):
    """turn the sleeve back to the cover with its own key, if it is open"""
    if page.evaluate('window.__rt.app().tlib.isSleeveOpen()'):
        page.click('.tl-turn'); page.wait_for_function('!window.__rt.app().tlib.isSleeveOpen()', timeout=5000); page.wait_for_timeout(500)


def page_title(page, section_page):
    """the visible title text of a page's own header (e.g. '#pageAlbums')"""
    return page.evaluate('q => { const t = document.querySelector(q + " .page-title"); return t ? (t.innerText || "").trim() : null; }', section_page)


def off_origin_load_failure(msg):
    """True for a console 'Failed to load resource' whose resource is not on this dev server: the radio directory (radio-browser.info),
    artwork and station hosts are off-origin, and this sandbox has no internet, so those loads fail here for a reason that is not the app's.
    A failed load of the app's OWN files (localhost) still counts as an error."""
    try:
        if 'Failed to load resource' not in msg.text: return False
        u = (msg.location or {}).get('url', '') or ''
        return bool(u) and not (u.startswith('http://localhost') or u.startswith('http://127.0.0.1') or u.startswith('blob:') or u.startswith('data:'))
    except Exception:
        return False


def css_rgb(v):
    """A computed CSS colour as an (r, g, b) tuple on the 0-255 scale. Handles rgb()/rgba(), color(srgb r g b [/ a]) (0-1 channels: what
    Chromium reports for color-mix() in srgb, which Hyle's tokens use), oklab() and oklch(). Returns None for anything else ('none', a url)."""
    import math, re
    v = (v or '').strip()
    nums = lambda s: [float(x.rstrip('%')) / (100 if x.endswith('%') else 1) for x in re.findall(r'-?[\d.]+%?', s)]
    if v.startswith('rgb'):
        n = [float(x) for x in re.findall(r'-?[\d.]+', v)]
        return tuple(n[:3]) if len(n) >= 3 else None
    if v.startswith('color(srgb') or v.startswith('color(srgb-linear'):
        n = nums(v[v.index('srgb') + (11 if 'srgb-linear' in v else 4):])
        if len(n) < 3: return None
        c = n[:3]
        if 'srgb-linear' in v: c = [(1.055 * x ** (1 / 2.4) - 0.055) if x > 0.0031308 else 12.92 * x for x in c]
        return tuple(max(0.0, min(255.0, x * 255)) for x in c)
    if v.startswith('oklab(') or v.startswith('oklch('):
        n = nums(v[6:])
        if len(n) < 3: return None
        L = n[0]
        if v.startswith('oklch('): a, b = n[1] * math.cos(math.radians(n[2])), n[1] * math.sin(math.radians(n[2]))
        else: a, b = n[1], n[2]
        l_, m_, s_ = L + 0.3963377774 * a + 0.2158037573 * b, L - 0.1055613458 * a - 0.0638541728 * b, L - 0.0894841775 * a - 1.2914855480 * b
        l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
        lin = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s]
        enc = lambda x: (1.055 * x ** (1 / 2.4) - 0.055) if x > 0.0031308 else 12.92 * x
        return tuple(max(0.0, min(255.0, enc(max(0.0, x)) * 255)) for x in lin)
    return None


HIT_EXTENT_JS = """(s) => { const e = document.querySelector(s); if (!e) return [0, 0]; const r = e.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const on = (x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === e || e.contains(t)); };
  let h = 0; for (let y = Math.floor(r.top) - 16; y <= Math.ceil(r.bottom) + 16; y++) if (on(cx, y + 0.5)) h++;
  let w = 0; for (let x = Math.floor(r.left) - 16; x <= Math.ceil(r.right) + 16; x++) if (on(x + 0.5, cy)) w++;
  return [w, h]; }"""


def hit_extent(page, sel):
    """the TAPPABLE size of a control in css px, measured with elementFromPoint across its centre lines (so a ::after or padding hit area
    that reaches past the drawn box counts, and anything drawn over it does not)"""
    return page.evaluate(HIT_EXTENT_JS, sel)


# Songs (src/songs/songs-view.js): the filter field and the sort choice live behind ONE key, "Sort and filter" (.sg-toolkey, aria-expanded),
# in the .sg-tools panel; the sort is a Hyle choice capsule of .sg-sort[data-sort] radios (R2-09)
def songs_tools(pg):
    """open the Songs page's Sort and filter panel (idempotent)"""
    if pg.evaluate("(() => { const t = document.querySelector('.sg-tools'); return !t || t.hidden; })()"):
        pg.click('.sg-toolkey'); pg.wait_for_function("!document.querySelector('.sg-tools').hidden", timeout=3000)


def songs_filter(pg, text):
    songs_tools(pg); pg.fill('.sg-tools .sg-search', text)


def songs_sort(pg, key):
    songs_tools(pg); pg.click(f'.sg-sort[data-sort="{key}"]')


def to_records(page, timeout=5000):
    """a first scan with nothing playing lands on the Library home (the stacks, R1-08): from there open the Records stack; elsewhere go
    through the app's shell. Leaves the Turntable page (section 'albums') on screen."""
    cur = page.evaluate('window.__rt.app().shell().current')
    if cur == 'albums': return
    if cur == 'library': open_records_from_library(page, timeout)
    else: page.evaluate("window.__rt.app().shell().go('albums')"); page.wait_for_function("window.__rt.app().shell().current === 'albums'", timeout=timeout)
    page.wait_for_timeout(600)
