// boot-theme.js — runs synchronously from <head> (classic script, same-origin, so the CSP allows it) BEFORE first paint, so the saved theme is on
// <html> when the stylesheets first apply: a fresh install paints the soft Dark palette (index.html's own attributes say so), a saved Light /
// OLED choice paints as itself, and nothing flashes from one to the other. src/settings/wire.js re-applies the full plan once modules load.
// Must stay tiny and never throw. Keep the palette names in step with src/settings/apply.js (THEME_COLOR).
(function () {
  try {
    var th = 'dark';
    try {
      var raw = localStorage.getItem('runout.settings.v1');
      var o = raw ? JSON.parse(raw) : null;
      if (o && o.appearance && (o.appearance.theme === 'oled' || o.appearance.theme === 'light' || o.appearance.theme === 'dark')) th = o.appearance.theme;
      if (o && o.appearance && o.appearance.auto === true) {   // Auto: the phone decides; dark uses the chosen tone
        var sysLight = false; try { sysLight = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches); } catch (e2) { /* no query */ }
        th = sysLight ? 'light' : (o.appearance.darkTone === 'oled' ? 'oled' : (th === 'oled' ? 'oled' : 'dark'));
      }
      else if (!o) { var old = localStorage.getItem('runout.theme'); if (old === 'light') th = 'light'; else if (old === 'dark') th = 'oled'; }
    } catch (e) { /* storage blocked: the default */ }
    var root = document.documentElement;
    root.setAttribute('data-theme', th === 'light' ? 'light' : 'dark');
    if (th === 'dark') root.setAttribute('data-tone', 'soft'); else root.removeAttribute('data-tone');
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', th === 'light' ? '#ebebf2' : th === 'oled' ? '#000000' : '#14141a');
  } catch (e) { /* the page's own defaults stand */ }
})();
