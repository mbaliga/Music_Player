// page.js — the Settings section (DOM). Built from settings.js's store; everything dynamic is set with textContent / attributes, never innerHTML.
// Groups are <details> (collapsible, remembered per visit only). Controls: radiogroup segments, switch buttons, accent swatches.
//
//   mountSettings(host, deps) -> { onShow(), onHide(), unmount() }
//   deps = {
//     store,                                           createSettingsStore(...)
//     customTheme: { status(): string, open(), exportText(): string, reset(), subscribe?(fn) },
//     discSizes: [{ id, label, sub }],                 the turntable's disc sizes (geometry.js DISC_SIZES; [] hides the row)
//     library: { prefs: libraryPrefs (src/library-prefs.js), deviceAvailable?(), mountScanCard?(el), scanNow?(), clearCache?() },
//     sources: the music server (src/sources/index.js serverSettings): { get(), checkUrl(u), save(f), test(f), sync(o), status(), subscribe(fn),
//              transcode(), setTranscode(v), shown(), setShown(v), forget() }; omit to hide the group
//     playback: { openDeckDetails?() },
//     sleep: the sleep timer model (src/sleep.js: start, cancel, state, subscribe); omit to hide the row
//     radio: { favouriteCount(), recentCount(), clearFavourites(), clearRecents(), resetVoices() },
//     booth: { ringOn(): boolean | null },
//     deviceMode: { open() },                          Device mode's own options sheet (src/devicemode/sheet.js); omit to hide the group
//     privacy: { clearSearches() },
//     about: { build: string, walkthrough?() },
//     confirm?: confirmDialog-shaped ({ message, confirm }) -> Promise<boolean>; defaults to src/ui/confirm.js (tests pass a stub)
//   }
import { ACCENT_PRESETS, resolveAccent, onAccent } from '../theme.js';
import { cellPath } from '../hyle/cell.js';
import { h, seg, sw, labelled, tip, capField, themeSwitch } from './controls.js';
import { LIGHT_NOTE, claimFirstLight } from './wire.js';
import { planAppearance } from './apply.js';
import { mountSleep } from '../sleep-ui.js';
import { confirmDialog } from '../ui/confirm.js';
import { LEARNING_NOTE } from '../context/rules.js';
import { HOME_HTTP_NOTE } from '../net/home-network.js';
import { secureStoreStatus } from '../net/secure-store.js';   // how Right now learns, said once in its group (R1-39)

/** One accent swatch's drawing: the Hyle cell of its name, a ring of the same cell for the chosen one, and a check (aria-hidden). */
const SVGNS = 'http://www.w3.org/2000/svg';
export function swatchCell(name) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '-6 -6 74 70'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false'); svg.setAttribute('class', 'st-sw-svg');
  const d = cellPath(name, 62, 58);
  const ring = document.createElementNS(SVGNS, 'path'); ring.setAttribute('d', d); ring.setAttribute('class', 'st-sw-ring'); ring.setAttribute('transform', 'translate(31 29) scale(1.17) translate(-31 -29)');
  const cell = document.createElementNS(SVGNS, 'path'); cell.setAttribute('d', d); cell.setAttribute('class', 'st-sw-cell');
  const tick = document.createElementNS(SVGNS, 'path'); tick.setAttribute('d', 'M20 30L28 38L43 21'); tick.setAttribute('class', 'st-sw-tick');
  svg.append(ring, cell, tick);
  return svg;
}

/** A destructive key that asks first, with the Hyle confirmation pop-up (src/ui/confirm.js): the question, the answer, then run(). */
function confirmBtn(label, question, answer, run, { disabled = () => false, confirm = confirmDialog } = {}) {
  const b = h('button', { type: 'button', class: 'st-btn danger', 'data-hy-act': 'remove', onclick: async () => {
    if (b.disabled) return;
    let ok = false; try { ok = !!(await confirm({ message: question, confirm: answer })); } catch { ok = false; }
    if (ok) run();
  } }, label);
  b.refresh = () => { b.disabled = !!disabled(); };
  return b;
}

const fmtWhen = (ms) => { try { return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };

/** Settings > Privacy: every request Runout makes, the ones you ask for and the ones it makes by itself (R2-17: the text must match the app). */
export const INTERNET_ASKED = 'To play an internet station, search the radio directory, sync the music server you add under Sources, or, when you choose an online writer for You and You City, to have it write the talk.';
export const INTERNET_AUTO = 'Opening Radio fetches the radio directory’s top stations (radio-browser.info). Opening a song’s lyrics looks them up on LRCLIB, sending only its title, artist, album and length, unless “Find lyrics online” is off. While You or You City plays it fetches the weather from Open-Meteo, and finding your city by name asks Open-Meteo too. Pre-written shows work offline.';

/** Where the API keys and the server password are kept, in words that match this phone: encrypted with the Android Keystore; the phone app
 *  with the Keystore unusable (stored here unencrypted); or a browser (its storage for this site, unencrypted). p = deps.privacy. */
export function secretsLine(p = {}, status = secureStoreStatus(), g = globalThis) {
  const keystore = p.secretsInKeystore ? !!p.secretsInKeystore() : !!(status && status.native);
  if (keystore) return 'Your API keys and your music server password are encrypted on this phone with a key held by Android\u2019s secure keystore.';
  let app = false;
  try { app = p.isApp ? !!p.isApp() : !!(g.Capacitor && g.Capacitor.isNativePlatform && g.Capacitor.isNativePlatform()); } catch { app = false; }
  if (app || (status && status.failed)) return 'This phone\u2019s secure keystore could not be used, so your API keys and your music server password are stored in the app\u2019s private storage on this phone, not encrypted.';
  return 'In this browser your API keys and server password are kept in its storage for this site, not encrypted. The phone app encrypts them.';
}

/** What the Sources group says about the server right now (one line). */
export function serverStatusText(st) {
  if (!st) return '';
  if (st.phase === 'off') return 'No server added yet.';
  if (st.phase === 'syncing') return 'Syncing with your server…';
  if (st.phase === 'checking') return 'Checking your server…';
  if ((st.phase === 'offline' || st.phase === 'error') && st.text) return st.text;
  if (!st.songs) return 'Not synced yet. Tap Sync now to add the server’s music.';
  return `${st.songs} ${st.songs === 1 ? 'song' : 'songs'} in ${st.albums} ${st.albums === 1 ? 'album' : 'albums'} from your server${st.lastSyncAt ? ` · synced ${fmtWhen(st.lastSyncAt)}` : ''}.`;
}

/** Settings > Sources: server address, user name, password, Test, Sync now, the transcode switch. Built from the Hyle helpers. */
function sourcesGroup(sv, { group, row, reg, painters, confirm }) {
  const cur = () => { try { return sv.get(); } catch { return { url: '', user: '', hasPassword: false }; } };
  // the address is the one field the group cannot work without: Hyle's mandatory mark (the violet asterisk in the badge) until it is filled
  const urlF = capField({ label: 'Server address', inputmode: 'url', placeholder: 'music.example.com', autocomplete: 'off', required: true,
    check: (v) => { const c = sv.checkUrl(v); return c.ok ? null : c.error; } });
  const userF = capField({ label: 'User name', placeholder: 'User name', autocomplete: 'username' });
  const passF = capField({ label: 'Password', type: 'password', placeholder: 'Password', autocomplete: 'current-password', saved: () => !!cur().hasPassword });
  const [urlIn, userIn, passIn] = [urlF.input, userF.input, passF.input];
  const result = h('div', { class: 'st-note', role: 'status', 'aria-live': 'polite', hidden: true });
  const statusLine = h('div', { class: 'st-hint', role: 'status' });
  const show = (r) => { if (!r || !r.text) { result.hidden = true; return; } result.hidden = false; result.dataset.tone = r.ok ? 'ok' : 'err'; result.textContent = r.text; };
  const fill = () => {
    const c = cur();
    if (document.activeElement !== urlIn) urlIn.value = c.url || '';
    if (document.activeElement !== userIn) userIn.value = c.user || '';
    passIn.placeholder = c.hasPassword ? 'Saved on this phone' : 'Password';
    urlF.settle(); userF.settle(); passF.settle();
    paintKeys();   // (called only after the keys below exist: the first fill() runs at the end of this group)
  };
  const save = () => {
    const r = sv.save({ url: urlIn.value, user: userIn.value, password: passIn.value });
    if (r.ok) { passIn.value = ''; fill(); }
    show(r.ok ? null : r);
    return r;
  };
  for (const inp of [urlIn, userIn, passIn]) inp.addEventListener('change', () => { if (inp === urlIn && urlIn.value.trim() && !urlF.report()) return; save(); });
  // Test and Sync now sleep (Hyle's dormant form) until the address reads as a server address: nothing to act on before that (R2-26)
  const addressOk = () => { const v = String(urlIn.value || '').trim(); if (!v) return false; try { return !!sv.checkUrl(v).ok; } catch { return false; } };
  // asleep, the keys say why under them (Hyle: a dormant key gives its reason, R7-14)
  const why = h('div', { class: 'st-text st-why', 'data-part': 'keys-why' });
  const paintKeys = () => {
    const on = addressOk();
    for (const b of [testBtn, syncBtn]) if (b && !b.dataset.busy) { b.disabled = !on; b.title = on ? '' : 'Add your server’s address first'; }
    if (why) { why.textContent = on ? '' : 'Add your server’s address first to test it or sync.'; why.hidden = on; }
  };
  const busy = (b, label, run) => async () => {
    if (b.disabled) return;
    const was = b.textContent; b.disabled = true; b.dataset.busy = '1'; b.textContent = label;
    try { show(await run()); } catch { show({ ok: false, text: 'Something went wrong. Try again.' }); }
    finally { delete b.dataset.busy; b.textContent = was; paintKeys(); paintStatus(); }
  };
  const testBtn = h('button', { type: 'button', class: 'st-btn', 'data-hy-act': 'find' }, 'Test');
  testBtn.addEventListener('click', busy(testBtn, 'Testing…', () => sv.test({ url: urlIn.value, user: userIn.value, password: passIn.value })));
  const syncBtn = h('button', { type: 'button', class: 'st-btn primary', 'data-hy-act': 'join' }, 'Sync now');
  syncBtn.addEventListener('click', busy(syncBtn, 'Syncing…', async () => {
    const r = save(); if (!r.ok) return r;
    return sv.sync({ onProgress: (p) => { if (p && (p.songs || p.albumsRead)) syncBtn.textContent = `Syncing… ${p.songs || p.albumsRead}`; } });
  }));
  const forget = confirmBtn('Forget this server', 'Forget this server? Its songs leave your library and the saved password is deleted from this phone.', 'Forget server', () => {
    sv.forget(); urlIn.value = ''; userIn.value = ''; passIn.value = ''; show(null); fill(); paintStatus();
  }, { disabled: () => !cur().url, confirm });
  const paintStatus = () => { try { statusLine.textContent = serverStatusText(sv.status()); } catch { statusLine.textContent = ''; } };
  urlIn.addEventListener('input', paintKeys);
  painters.push(fill, paintStatus, forget.refresh, paintKeys); fill(); paintStatus(); forget.refresh(); paintKeys();
  if (sv.subscribe) { try { sv.subscribe(() => paintStatus()); } catch { /* */ } }
  const transcode = reg(sw('Transcode to MP3 on weak networks', 'Your server sends a smaller MP3 (192 kbps) instead of the original file. Uses less data; applies from the next song.', () => sv.transcode(), (v) => sv.setTranscode(v)));
  const shown = reg(sw('Show my server’s music', 'Off hides the server’s albums and songs without forgetting the server.', () => sv.shown(), (v) => sv.setShown(v)));
  return group('Sources', 'music server',
    h('div', { class: 'st-text' }, 'Play the music on your own Subsonic or Navidrome server next to the songs on this phone. The password stays on this phone.'),
    h('div', { class: 'st-text', 'data-part': 'https-needed' }, h('b', {}, 'A server on the internet needs https, '), 'like https://music.example.com. ', HOME_HTTP_NOTE),
    row('Server address', 'The address you open your server at, like https://music.example.com or http://192.168.1.20:4533 on your home Wi-Fi.', h('div', { class: 'st-grow' }, urlF.el)),
    row('User name', null, userF.el),
    row('Password', 'Kept on this phone only. Runout sends the server a one-time code made from it, never the password itself.', passF.el),
    h('div', { class: 'st-btns' }, testBtn, syncBtn), why, result, statusLine,
    transcode, shown,
    h('div', { class: 'st-btns' }, forget));
}

export function mountSettings(host, deps) {
  const { store } = deps;
  const painters = [];
  const reg = (x) => { painters.push(x.paint || x.refresh); return x.el || x; };
  const row = labelled;
  const group = (title, sub, ...body) => h('details', { class: 'st-group', 'data-group': title.toLowerCase().replace(/[^a-z]+/g, '-') }, h('summary', {}, title, sub ? h('span', { class: 'st-sub' }, sub) : null), h('div', { class: 'st-body' }, ...body));
  const S = (path) => () => store.get(path);
  const T = (path) => (v) => store.set(path, v);
  const confirm = deps.confirm || confirmDialog;

  // ── Appearance ──
  // Light and dark: the Hyle sun/moon capsule with Auto fused beside it; the dark ground (soft or OLED black) is its own choice below.
  const mq = (() => { try { return typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null; } catch { return null; } })();
  const sysLight = () => !!(mq && mq.matches);
  const shownTheme = () => planAppearance(store.get(), { systemLight: sysLight() }).theme;
  const theme = reg(themeSwitch({
    isLight: () => shownTheme() === 'light',
    isAuto: () => !!store.get('appearance.auto'),
    setLight: (on) => { store.set('appearance.auto', false); store.set('appearance.theme', on ? 'light' : store.get('appearance.darkTone')); },
    setAuto: (on) => { const now = shownTheme(); store.set('appearance.auto', !!on); if (!on) store.set('appearance.theme', now); },
  }));
  try { if (mq && mq.addEventListener) mq.addEventListener('change', () => { for (const p of painters) { try { p(); } catch { /* */ } } }); } catch { /* the switch repaints on the next store change */ }
  const tone = reg(seg('Dark ground', [{ value: 'dark', label: 'Soft' }, { value: 'oled', label: 'OLED black' }], S('appearance.darkTone'), T('appearance.darkTone')));
  const swatches = h('div', { class: 'st-swatches', role: 'radiogroup', 'aria-label': 'Accent colour' });
  const hexF = capField({ label: 'Custom accent colour as a hex code', placeholder: '#8E7BFF', mono: true,
    check: (v) => { const t = v.trim(); return /^#?[0-9a-fA-F]{6}$/.test(t) ? null : 'Six hex digits, like #FE5031.'; } });
  hexF.el.classList.add('hex');
  const hex = hexF.input; hex.setAttribute('maxlength', '7');
  const hexMsg = h('div', { class: 'st-hint', 'aria-live': 'polite' });
  // each accent is a Hyle cell (R4-18): its own odd five-to-seven-sided shape, drawn from its name (src/hyle/cell.js), the same face Hyle's
  // page gives that name. Chosen = the cell ringed in ink with a check in its contrast colour (a shape cue, not the colour alone).
  const sws = ACCENT_PRESETS.map((a) => {
    const b = h('button', { type: 'button', class: 'st-sw', role: 'radio', 'data-id': a.id, 'aria-label': a.label, title: a.label, style: `--sw:${a.hex};--sw-ink:${onAccent(a.hex)}`, onclick: () => { store.set('appearance.accent', a.id); hexF.clear(); hexMsg.textContent = ''; } });
    b.append(swatchCell(a.label));
    return b;
  });
  swatches.append(...sws);
  const accentPaint = () => {
    const cur = store.get('appearance.accent');
    for (const b of sws) b.setAttribute('aria-checked', String(b.dataset.id === cur));
    const r = resolveAccent(cur); if (r && !ACCENT_PRESETS.some((a) => a.id === cur) && document.activeElement !== hex) { hex.value = r.hex; hexF.settle(); }
    // the empty field's hint is the accent in use, not violet's code whatever is picked (R8-11)
    hex.placeholder = r ? r.hex : '#RRGGBB';
  };
  hex.addEventListener('input', () => {
    let v = hex.value.trim(); if (v && v[0] !== '#') v = '#' + v;
    if (!v || v === '#') { hexMsg.textContent = ''; return; }
    if (/^#[0-9a-fA-F]{6}$/.test(v) && store.set('appearance.accent', v)) hexMsg.textContent = 'Applied.';
    else hexMsg.textContent = '';
  });
  painters.push(accentPaint); accentPaint();
  const preview = h('div', { class: 'st-preview', 'aria-label': 'Preview', role: 'group' },
    h('div', { class: 'st-pv-title' }, 'Preview'), h('div', { class: 'st-pv-sub' }, 'Colours update as you change them.'),
    h('div', { class: 'st-pv-row' }, h('span', { class: 'st-pv-chip' }, 'Selected'), h('span', { class: 'st-pv-chip off' }, 'Chip'), h('div', { class: 'st-pv-bar' })));
  const motion = reg(seg('Motion', [{ value: 'system', label: 'Follow system' }, { value: 'reduce', label: 'Reduce always' }], S('appearance.reduceMotion'), T('appearance.reduceMotion')));

  const ct = deps.customTheme || {};
  const ctStatus = h('div', { class: 'st-hint' });
  const ctExport = h('pre', { class: 'st-pre', hidden: true, 'aria-label': 'Exported theme JSON' });
  const ctMsg = h('div', { class: 'st-hint', 'aria-live': 'polite' });
  const ctPaint = () => { try { ctStatus.textContent = (ct.status ? ct.status() : 'Built-in (default)') + (ct.status && ct.status() !== 'Built-in (default)' ? ' · its own colours replace the accent' : ''); } catch { ctStatus.textContent = ''; } };
  painters.push(ctPaint); ctPaint();
  const exportBtn = h('button', { type: 'button', class: 'st-btn', 'data-hy-act': 'send', onclick: () => {
    try { ctExport.textContent = ct.exportText ? ct.exportText() : ''; } catch { ctExport.textContent = ''; }
    ctExport.hidden = false; ctMsg.textContent = 'Select the text to copy it, or use Copy.';
  } }, 'Export…');
  const copyBtn = h('button', { type: 'button', class: 'st-btn', 'data-hy-act': 'copy', onclick: async () => {
    if (ctExport.hidden) exportBtn.click();
    try { await navigator.clipboard.writeText(ctExport.textContent); ctMsg.textContent = 'Copied.'; } catch { ctMsg.textContent = 'Copy is not allowed here: select the text above instead.'; }
  } }, 'Copy');
  const customRow = row('Custom theme', null, h('div', { class: 'st-grow' }, ctStatus,
    h('div', { class: 'st-btns' }, h('button', { type: 'button', class: 'st-btn', 'data-hy-act': 'back', onclick: () => ct.open && ct.open() }, 'Import JSON…'), exportBtn, copyBtn, h('button', { type: 'button', class: 'st-btn', onclick: () => { ct.reset && ct.reset(); ctExport.hidden = true; ctPaint(); } }, 'Reset')),
    ctExport, ctMsg));
  { const t = tip('Paste a theme file to restyle the app. You see a preview before anything changes.', 'Custom theme'); const lab = customRow.querySelector('.st-label'); lab.append(t.key); lab.after(t.note); }

  // the turntable's record size: 12" LP (default), 10", 7" single, 4" pocket (deps.discSizes = geometry.js DISC_SIZES; [] hides the row)
  const sizes = Array.isArray(deps.discSizes) ? deps.discSizes : [];
  const layoutRow = sizes.length ? row('Disc size', 'The record on the turntable. Smaller records sit further in; the tonearm follows.', reg(seg('Disc size', sizes.map((d) => ({ value: d.id, label: d.label, sub: d.sub })), S('turntable.discSize'), T('turntable.discSize')))) : null;
  const haptics = reg(sw('Haptics', 'A short buzz on record gaps, the tuner, the songs dial and the tape keys.', S('haptics'), T('haptics')));

  // R6-13 / R6-22: the help says what Light really changes (LIGHT_NOTE, one sentence for the whole app), and the first time Light is picked
  // here the same sentence shows UNDER the switch, on this page only (wire.js hands it here while the page is on screen; no floating note)
  const themeRow = row('Light or dark', 'Tap the capsule to switch. Auto, the clock beside it, follows your phone’s own setting. ' + LIGHT_NOTE, theme);
  const lightNote = h('p', { class: 'hy-note st-lightnote', role: 'status', hidden: true }, LIGHT_NOTE);
  theme.after(lightNote);
  painters.push(() => { if (shownTheme() !== 'light') lightNote.hidden = true; });
  const shownNow = () => { const r = lightNote.parentNode && lightNote.parentNode.getClientRects ? lightNote.parentNode.getClientRects() : []; return !!lightNote.isConnected && r.length > 0; };
  const unclaim = claimFirstLight(() => { if (!shownNow()) return false; lightNote.hidden = false; return true; });
  const appearance = group('Appearance', null,
    themeRow,
    row('Dark ground', 'Soft is Hyle’s inky dark. OLED black turns the pixels off, which saves battery on an OLED screen.', tone),
    row('Accent colour', 'The colour of buttons and highlights.', swatches),
    h('div', { class: 'st-row' }, h('div', { class: 'st-hint' }, 'Or enter your own colour code'), h('div', { class: 'st-hexrow' }, hexF.el, hexMsg)), preview,
    row('Reduce motion', 'Follow system uses your phone’s own setting.', motion), customRow, layoutRow, haptics);

  // ── Library ── (driven by src/library-prefs.js; the scan itself belongs to the library / device source)
  const lib = deps.library || {};
  const prefs = lib.prefs && typeof lib.prefs.get === 'function' ? lib.prefs : null;
  const libBody = [];
  if (prefs) {
    const P = (k) => () => { const v = prefs.get(); return k.split('.').reduce((o, x) => (o ? o[x] : undefined), v); };
    const patchOf = (k, v) => { const [a, b] = k.split('.'); return b ? { [a]: { [b]: v } } : { [a]: v }; };
    const bool = (k, label, hint) => reg(sw(label, hint, P(k), (v) => prefs.set(patchOf(k, v))));
    const deviceOk = lib.deviceAvailable ? !!lib.deviceAvailable() : false;
    if (lib.mountScanCard) { const card = h('div', { class: 'st-scancard' }); try { lib.mountScanCard(card); } catch { /* no card */ } libBody.push(card); }
    libBody.push(h('div', { class: 'st-text' }, 'Runout plays music from your own files. Your song list is saved on this phone.'));
    // what the last scan found, in numbers (never a silent shortfall): songs, albums, when, per storage, what Settings hides, what was skipped and why
    if (lib.numbers) {
      const box = h('div', { class: 'st-numbers', role: 'status', 'aria-label': 'Library numbers' });
      const paintNumbers = () => {
        let d = null; try { d = lib.numbers(); } catch { /* */ }
        box.replaceChildren(...(d ? d.lines : []).map((t, i) => h('div', { class: i === 0 ? 'st-num-head' : 'st-num' }, t)));
      };
      painters.push(paintNumbers); paintNumbers();
      if (lib.subscribe) { try { lib.subscribe(() => paintNumbers()); } catch { /* */ } }
      libBody.push(box);
    }
    if (deviceOk) libBody.push(bool('sources.device', 'Songs on this phone', 'The music already on this phone.'));
    libBody.push(bool('sources.folder', 'Songs from a folder I choose', 'Pick a folder of music to add.'));
    const mins = [0, 15, 30, 60, 120];
    const curMin = () => Number(prefs.get().minDurationSec);
    const minOpts = () => (mins.includes(curMin()) ? mins : [...mins, curMin()].sort((x, y) => x - y)).map((n) => ({ value: n, label: n === 0 ? 'Off' : n >= 60 ? `${n / 60} min` : `${n} s` }));
    const minSeg = reg(seg('Hide songs shorter than', minOpts(), curMin, (v) => prefs.set({ minDurationSec: v })));
    libBody.push(row('Hide short songs', 'Off shows everything, even a few seconds long.', minSeg));
    if (deviceOk) libBody.push(bool('includeSystemSounds', 'Include ringtones and notification sounds', 'Off keeps ringtones, alarms and notification sounds out of your songs.'));
    const listArea = (key, label, hint) => {
      const ta = h('textarea', { class: 'st-area', rows: '3', 'aria-label': label, spellcheck: 'false', autocapitalize: 'off', placeholder: 'One folder name per line' });
      const paint = () => { if (document.activeElement !== ta) ta.value = (prefs.get()[key] || []).join('\n'); };
      ta.addEventListener('change', () => prefs.set({ [key]: ta.value.split('\n').map((x) => x.trim()).filter(Boolean) }));
      painters.push(paint); paint();
      return row(label, hint, ta);
    };
    libBody.push(listArea('excludeFolders', 'Folders to leave out', 'One folder name per line.'));
    libBody.push(listArea('includeFolders', 'Only these folders', 'If you add any, only these folders are used.'));
    libBody.push(bool('rescanOnResume', 'Look for new songs when I come back to the app', 'A quick check each time you open Runout.'));
    libBody.push(bool('parseUntagged', 'Read song details from the files', 'Slower the first time, better titles.'));
    const btns = [];
    if (lib.scanNow) btns.push(h('button', { type: 'button', class: 'st-btn primary', 'data-hy-act': 'find', onclick: () => lib.scanNow() }, (lib.deviceAvailable && lib.deviceAvailable() ? 'Rescan phone' : 'Rescan music folder')));   // one line at 360 px: the lens of a two-line find key grew to the key's height (R7)
    if (lib.clearCache) btns.push(confirmBtn('Clear library cache', 'Clear the library cache? Your music files stay; Runout reads them again on the next scan.', 'Clear cache', () => lib.clearCache(), { confirm }));
    btns.push(confirmBtn('Reset library options', 'Reset the library options to how they started?', 'Reset', () => prefs.reset(), { confirm }));
    libBody.push(h('div', { class: 'st-btns' }, ...btns));
    if (lib.scanNow) libBody.push(h('div', { class: 'st-note' }, 'Rescan does the same as Scan on the Records screen.'));
    if (typeof prefs.subscribe === 'function') prefs.subscribe(() => { for (const p of painters) { try { p(); } catch { /* */ } } });
  } else {
    libBody.push(h('div', { class: 'st-text' }, 'Runout plays music from your own files. Choose a folder to add; your song list is saved on this phone.'));
    if (lib.scanNow) libBody.push(h('div', { class: 'st-btns' }, h('button', { type: 'button', class: 'st-btn primary', 'data-hy-act': 'find', onclick: () => lib.scanNow() }, 'Scan music folder\u2026')));
    libBody.push(h('div', { class: 'st-note' }, 'More options appear in the Android app.'));
  }
  const library = group('Library', null, ...libBody);

  // ── Sources ── (a self-hosted Subsonic / Navidrome server; src/sources/. The password goes in, never comes back out: the field stays empty)
  const sources = deps.sources ? sourcesGroup(deps.sources, { group, row, reg, painters, confirm }) : null;

  // ── Playback ──
  const rpm = reg(seg('Default speed', [{ value: 33.333, label: '33⅓' }, { value: 45, label: '45' }, { value: 78, label: '78' }], S('playback.defaultRpm'), T('playback.defaultRpm')));
  const audiophile = reg(sw('Turntable dials', 'Adds two panels to Tracks and options: Turntable feel (how the platter and arm respond) and Latency gate. Playback and sound quality stay the same.', S('playback.audiophile'), T('playback.audiophile')));
  const coverTap = reg(seg('When I tap an album cover', [{ value: 'play', label: 'Play it' }, { value: 'open', label: 'Open it' }], S('playback.coverTap'), T('playback.coverTap')));
  const shuffleSw = reg(sw('Shuffle', 'Play an album, or Play all, in a random order.', S('playback.shuffle'), T('playback.shuffle')));
  const repeatSeg = reg(seg('Repeat', [{ value: 'off', label: 'Off' }, { value: 'all', label: 'All' }, { value: 'one', label: 'One' }], S('playback.repeat'), T('playback.repeat')));
  const tapeClicks = reg(sw('Click sounds on tape keys', 'A soft click when you press AUTO or FLIP on the cassette deck.', S('playback.tapeClicks'), T('playback.tapeClicks')));
  const lyricsSw = reg(sw('Find lyrics online', "When a song carries no lyrics of its own, look them up on LRCLIB, a free lyrics database. Only the song's title, artist, album and length are sent.", S('lyrics.online'), T('lyrics.online')));
  const sleepHost = h('div', { class: 'st-grow' });
  if (deps.sleep) mountSleep(sleepHost, deps.sleep);
  const sleepRow = deps.sleep ? row('Sleep timer · minutes', 'Fades the music out over the last 10 seconds, then stops it. Works with the screen off.', sleepHost) : null;
  const playback = group('Playback', null, row('Default speed', 'The speed the turntable starts at.', rpm), audiophile, row('When I tap an album cover', 'Play it starts the album at once. Open it loads the album on the platter and leaves it paused.', coverTap), shuffleSw, row('Repeat', 'All plays the album again when it ends; One repeats the track.', repeatSeg), sleepRow, tapeClicks, lyricsSw,
    row('More controls', 'Fine speed, position and extra record details.',
      h('div', { class: 'st-btns' }, h('button', { type: 'button', class: 'st-btn', onclick: () => deps.playback && deps.playback.openDeckDetails && deps.playback.openDeckDetails() }, 'Open Tracks and options'))));

  // ── Right now (src/context/) ──
  const rn = deps.rightNow || null;
  let rightNowGroup = null;
  if (rn) {
    const note = h('div', { class: 'st-hint', role: 'status' });
    // a switch that needs a permission: turning it on asks; a refusal leaves it off and says how to change it later
    const permSw = (path, label, hint, kind, refused) => {
      const ctl = sw(label, hint, S(path), async (v) => {
        if (!v) { store.set(path, false); note.textContent = ''; return; }
        if (!rn.native()) { note.textContent = 'This works in the Android app.'; ctl.paint(); return; }
        const st = await rn.request(kind);
        store.set(path, st === 'granted');
        note.textContent = st === 'granted' ? '' : st === 'unavailable' ? (kind === 'health' ? 'Health Connect needs Android 14 or newer on this phone.' : 'This phone has no step sensor.') : refused;
        ctl.paint();
      });
      return reg(ctl);
    };
    const pace = permSw('context.activity', 'Use my walking pace', 'Matches the tempo to your steps a minute, from the phone\u2019s step sensor. Asks for the Physical activity permission.', 'activity', 'Runout was not allowed to count steps. You can allow Physical activity for Runout in the phone\u2019s settings.');
    const health = permSw('context.health', 'Use heart rate and steps from Health Connect', 'Reads your latest heart rate and today\u2019s steps (a watch syncs them every few minutes). Read only; nothing leaves the phone.', 'health', 'Health Connect did not give Runout access. You can change that in Health Connect.');
    const learn = reg(sw('Learn my music while charging', 'Measures the tempo and energy of songs you have not played yet, one at a time, only while the phone charges with Runout open.', S('context.learn'), T('context.learn')));
    rightNowGroup = group('Right now', 'songs for this moment', h('div', { class: 'st-text' }, 'Right now picks songs for the time of day, your battery, headphones or speaker, and, if you allow it, your walking pace and heart rate. Start it from Songs.'),
      h('div', { class: 'st-hint', 'data-part': 'right-now-learning' }, LEARNING_NOTE),
      pace, health, learn, note,
      h('div', { class: 'st-btns' },
        h('button', { type: 'button', class: 'st-btn primary', 'data-hy-act': 'send', onclick: () => rn.play() }, 'Play Right now'),
        rn.native() ? h('button', { type: 'button', class: 'st-btn', onclick: () => rn.openHealthSettings() }, 'Open Health Connect') : null));
  }

  // ── Ebbflow (src/context/concentration.js): the phone app only ──
  const eb = deps.ebbflow || null;
  let ebbflowGroup = null;
  if (eb && eb.available) {
    const line = h('div', { class: 'st-hint', role: 'status', 'data-part': 'ebbflow-now' });
    const open = h('button', { type: 'button', class: 'st-btn', onclick: async () => { if (!(await eb.openEbbflow())) line.textContent = 'Ebbflow could not be opened.'; } }, 'Open Ebbflow');
    const lowest = reg(seg('Lowest volume', ['80', '60', '40', '20'].map((v) => ({ value: v, label: v + '%' })), S('ebbflow.lowest'), T('ebbflow.lowest')));
    const lowRow = labelled('Lowest volume', 'A share of the volume you set. The music never goes above your own volume.', lowest);
    const way = reg(seg('Volume as you concentrate', [{ value: 'off', label: 'Off' }, { value: 'quieter', label: 'Quieter' }, { value: 'louder', label: 'Louder' }], S('ebbflow.volume'), T('ebbflow.volume')));
    const paintEbb = () => { const on = store.get('ebbflow.volume') !== 'off'; lowRow.hidden = !on; line.hidden = !on; open.hidden = !on || eb.reading.why === 'missing'; line.textContent = on ? eb.text : ''; };
    painters.push(paintEbb); eb.subscribe(paintEbb); paintEbb();
    ebbflowGroup = group('Ebbflow', 'volume that follows you',
      labelled('Volume as you concentrate', 'Follows the concentration reading from your headset in Ebbflow, slowly. The reading is a guess. When there is none, your own volume comes back.', way),
      lowRow, line, h('div', { class: 'st-btns' }, open));
  }

  // ── Radio ──
  // You and You City come first and are always there (who writes the talk, the Claude key, the city, the models); the rest follows.
  const rd = deps.radio || {};
  const clearFav = confirmBtn('Clear favourites', 'Clear all your favourite stations?', 'Clear favourites', () => { rd.clearFavourites && rd.clearFavourites(); refreshRadio(); }, { disabled: () => !(rd.favouriteCount && rd.favouriteCount() > 0), confirm });
  const clearRec = confirmBtn('Clear recents', 'Clear the stations you played recently?', 'Clear recents', () => { rd.clearRecents && rd.clearRecents(); refreshRadio(); }, { disabled: () => !(rd.recentCount && rd.recentCount() > 0), confirm });
  const resetVoices = confirmBtn('Reset host voices', 'Give every show its first host voices back?', 'Reset voices', () => { rd.resetVoices && rd.resetVoices(); }, { confirm });
  const radioMsg = h('div', { class: 'st-hint' });
  const refreshRadio = () => { clearFav.refresh(); clearRec.refresh(); try { radioMsg.textContent = `${rd.favouriteCount ? rd.favouriteCount() : 0} favourites, ${rd.recentCount ? rd.recentCount() : 0} recents saved on this phone.`; } catch { radioMsg.textContent = ''; } };
  painters.push(refreshRadio); refreshRadio();
  // You and You City (who writes the talk, the city, the models): its own module, fetched the first time this group is opened, so neither
  // the providers nor the settings model load with Settings.
  const stationsHost = h('div', { class: 'st-row', 'data-part': 'stations-host' }, h('div', { class: 'st-hint' }, 'Loading You and You City…'));
  let stationsUi = null, stationsLoading = false;
  const loadStations = () => {
    if (stationsUi || stationsLoading) return;
    stationsLoading = true;
    import('../radio/cloud/settings-ui.js')
      .then((m) => { let st = null; try { st = window.localStorage; } catch { /* private window */ } stationsHost.replaceChildren(); stationsUi = m.mountStationSettings(stationsHost, { storage: st, confirm }); })
      .catch(() => { stationsHost.textContent = 'The You and You City settings could not load. Close Settings and open it again.'; })
      .finally(() => { stationsLoading = false; });
  };
  const radio = group('Radio', 'You and You City', stationsHost,
    h('div', { class: 'st-text' }, h('b', {}, 'You and You City'), ' play your own songs with hosts talking in between, always on the dial. What the hosts say comes from the writer chosen above; with Off, pre-written lines filled in with your song names, not generated by AI.'),
    h('div', { class: 'st-text' }, h('b', {}, 'Pre-written shows'), ' always work, even with no internet.'),
    h('div', { class: 'st-text' }, h('b', {}, 'Host voices'), ' are chosen on each show’s own card.'),
    h('div', { class: 'st-btns' }, clearFav, clearRec, resetVoices), radioMsg);
  radio.addEventListener('toggle', () => { if (radio.open) loadStations(); });
  painters.push(() => { if (radio.open) loadStations(); });

  // ── Booth ──
  const bt = deps.booth || {};
  const ringLine = h('div', { class: 'st-text' });
  const boothPaint = () => { let on = null; try { on = bt.ringOn ? bt.ringOn() : null; } catch { on = null; } ringLine.textContent = on === null ? '' : `The light ring is ${on ? 'on' : 'off'}.`; };
  painters.push(boothPaint); boothPaint();
  const booth = group('Booth', 'effects', h('div', { class: 'st-text' }, 'Effect options are inside Booth itself. Reduce motion also calms the light ring.'), ringLine);

  // ── Device mode ── (the lock key, always-on display and keep-awake live in src/devicemode/; its own options sheet is opened from here)
  const dm = deps.deviceMode;
  const device = dm ? group('Device mode', 'lock & always-on', h('div', { class: 'st-text' }, 'Lock the screen so a stray touch does nothing while music plays, keep it awake, and show a dim always-on clock. The lock key is in the top bar of every page.'),
    h('div', { class: 'st-btns' }, h('button', { type: 'button', class: 'st-btn', onclick: () => dm.open && dm.open() }, 'Open device mode options'))) : null;

  // ── Privacy & about ──
  const pv = deps.privacy || {};
  const remember = reg(sw('Remember my searches', 'Keeps your last few searches on this phone so you can repeat them.', S('privacy.rememberSearches'), (v) => { const ok = store.set('privacy.rememberSearches', v); if (!v && pv.clearSearches) pv.clearSearches(); return ok; }));
  const ab = deps.about || {};
  // which audio path the engine runs on (shared memory, the low-latency one, or the postMessage fallback): a tester can read it here (R3-01)
  const audioPathSpan = h('span', {}, 'Checking…');
  const audioPathLine = h('div', { class: 'st-text', 'data-part': 'audio-path' }, h('b', {}, 'Audio path. '), audioPathSpan);
  if (typeof ab.audioPath === 'function') Promise.resolve().then(() => ab.audioPath()).then((t) => { if (t) audioPathSpan.textContent = String(t); }, () => { audioPathSpan.textContent = 'Unknown.'; });
  else audioPathSpan.textContent = 'Unknown.';
  const version = String(ab.build || 'dev').replace(/^build:\s*/i, '');
  // where the API keys and the server password are kept (secretsLine, below: three cases, R2-17)
  const privacy = group('Privacy & about', null,
    h('div', { class: 'st-brand' }, h('img', { src: './assets/icon-192.png', alt: '', width: '48', height: '48' }), h('div', { class: 'st-grow' }, h('div', { class: 'st-label' }, 'Runout'), h('div', { class: 'st-hint' }, 'Version ' + version))),
    h('div', { class: 'st-text' }, h('b', {}, 'Stays on this phone. '), 'Your library, mixtapes, favourites, searches and settings are saved here and never uploaded.'),
    h('div', { class: 'st-text', 'data-part': 'secrets-line' }, h('b', {}, 'Keys and passwords. '), secretsLine(pv)),
    audioPathLine,
    h('div', { class: 'st-text', 'data-part': 'net-asked' }, h('b', {}, 'The internet, when you ask. '), INTERNET_ASKED),
    h('div', { class: 'st-text', 'data-part': 'net-auto' }, h('b', {}, 'The internet, by itself. '), INTERNET_AUTO),
    remember, h('div', { class: 'st-btns' }, h('button', { type: 'button', class: 'st-btn', 'data-hy-act': 'back', onclick: () => deps.about && deps.about.walkthrough && deps.about.walkthrough() }, 'Show the tour again')),
    h('div', { class: 'st-text' }, h('b', {}, 'Licence. '), 'Free for personal, noncommercial use (PolyForm Noncommercial 1.0.0). A commercial licence is available separately.'));

  const page = h('div', { class: 'st-page', role: 'region', 'aria-label': 'Settings' }, appearance, library, sources, playback, ebbflowGroup, rightNowGroup, radio, booth, device, privacy);
  appearance.open = true;
  host.append(page);

  const repaint = () => { for (const p of painters) { try { p(); } catch { /* one broken row does not stop the rest */ } } };
  const unsub = store.subscribe(repaint);
  if (ct.subscribe) ct.subscribe(ctPaint);
  return {
    onShow() { try { store.refresh(); } catch { /* */ } repaint(); },
    onHide() {},
    repaint,
    unmount() { unsub(); unclaim(); page.remove(); },
    page,
  };
}
