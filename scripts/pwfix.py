"""Import once per verifier:  import pwfix  # noqa  (the script directory is on sys.path when a script runs).

Why: recent Chromium refuses to show a file chooser while the top-level window is smaller than 400x300 and logs
"File chooser dialog was suppressed because the top-level window size is smaller than the minimum required size (400x300)".
Playwright still reports the chooser, but FileChooser.set_files then waits forever ("FileChooser.set_files: Timeout 30000ms exceeded").
Every 360-wide verifier hit it (412x915 and wider were fine). The rule reads the live size at the moment of the click, so
Page.expect_file_chooser is wrapped: a viewport narrower than 400 px is widened to 412 px while the chooser is being opened (enough settle time
for the resize to land), then restored right after FileChooser.set_files (the chooser has to be answered while the window is still wide), or by pwfix.restore(page). Call sites do not change.
"""
from playwright.sync_api import Page, FileChooser

MIN_W = 412
_orig = Page.expect_file_chooser


class _Widened:
    def __init__(self, page, inner):
        self.page, self.inner, self.saved = page, inner, None

    def __enter__(self):
        vp = self.page.viewport_size
        if vp and vp['width'] < 400:
            self.saved = dict(vp)
            self.page.set_viewport_size({'width': MIN_W, 'height': vp['height']})
            self.page.wait_for_function('innerWidth >= 400'); self.page.wait_for_timeout(1000)
        return self.inner.__enter__()

    def __exit__(self, *a):
        r = self.inner.__exit__(*a)
        if self.saved: self.page._pwfix_saved = self.saved      # restored after set_files / restore(): the chooser must be answered while the window is still wide
        return r


def restore(page):
    """put the narrow viewport back (done automatically after FileChooser.set_files; call it yourself when the chooser is left unanswered)"""
    saved = getattr(page, '_pwfix_saved', None)
    if saved:
        page._pwfix_saved = None
        page.set_viewport_size(saved); page.wait_for_timeout(500)


_set_files = FileChooser.set_files


def _fc_set_files(self, *args, **kw):
    r = _set_files(self, *args, **kw)
    restore(self.page)
    return r


FileChooser.set_files = _fc_set_files


def _expect_file_chooser(self, *args, **kw):
    return _Widened(self, _orig(self, *args, **kw))


Page.expect_file_chooser = _expect_file_chooser
