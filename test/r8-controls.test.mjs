// Round 8 review, the controls fixes: R8-03 (the lock key is Hyle's round disc toggle), R8-04 (the landscape view switch fits the header's real
// space), R8-07 (Karaoke is the disc toggle), R8-11 (the custom accent field follows the accent), R8-17 (the keep-awake note in plain words,
// only when it really failed in the app), R8-20 (the lyrics key's own focus ring).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sleepNote, SLEEP_NOTE } from '../src/devicemode/keepawake.js';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('R8-03: the lock key is the disc toggle the Settings rows draw: grey off, green on, a padlock badge, a round trace', () => {
  const js = rd('src/devicemode/lockkey.js'), css = rd('src/devicemode/devicemode.css'), hy = rd('src/hyle/hyle.css');
  assert.match(js, /className = 'dm-key hy-tog'/);
  assert.match(js, /<span class="dm-housing hy-disc" aria-hidden="true"><i><\/i><\/span>/);
  assert.match(js, /"only\s*\n?\/\/ the round disc toggle as drawn \(grey\/red off, green on\)"/, 'cites the 6 Dec ruling');
  assert.ok(!/acts table/.test(js) && !/24 Dec/.test(js), 'no claim of an acts-table mapping or the segmented-control ruling');
  assert.match(js, /RING_D = 'M20 1\.6A18\.4 18\.4 0 1 1 20 38\.4A18\.4 18\.4 0 1 1 20 1\.6Z'/, 'the hold trace is a circle round the disc');
  // the disc's on state comes from aria-pressed through hyle.css, the same rule as a Settings row's aria-checked
  assert.match(hy, /:is\(\.hy-row\[aria-checked="true"\], \.hy-tog\[aria-pressed="true"\]\) \.hy-disc \{ background: var\(--hy-ok\); \}/);
  assert.match(hy, /:is\(\.hy-row\[aria-checked="true"\], \.hy-tog\[aria-pressed="true"\]\) \.hy-disc i \{ transform: rotate\(180deg\); \}/);
  assert.match(hy, /\.hy-disc \{ --d: calc\(var\(--hy-h\) \* \.85\); --c0: var\(--hy-off\);/, 'off is the grey rest colour');
  assert.ok(!/\.dm-key\[aria-pressed="true"\] \.dm-housing \{ background/.test(css), 'locked is no longer the accent fill');
  assert.ok(!/border-radius: 3px/.test(css.slice(css.indexOf('the lock key'), css.indexOf('.dm-ring {'))), 'no hard square');
  assert.match(css, /\.dm-key \.dm-housing\.hy-disc \{ --d: 30px;/);
  assert.match(css, /\.dm-key:focus-visible \{[^}]*border-radius: 50%/);
  // the always-on display still lights the key (disc outline, pill, badge) in the dim accent
  assert.match(css, /body\[data-devicemode~="aod"\] \.dm-housing i \{ background: var\(--dm-accent\) !important; \}/);
});

test('R8-03: the lock key still works the same way (44 px, hold / double / slide, aria-pressed and labels)', () => {
  const js = rd('src/devicemode/lockkey.js');
  for (const s of ["el.setAttribute('aria-pressed', String(l))", "'Hold to unlock' : 'Lock controls'", 'export const HOLD_MS = 800;', "m === 'slide'", 'isDoubleTap(lastTap, t)'])
    assert.ok(js.includes(s), s);
  assert.match(rd('src/devicemode/devicemode.css'), /\.dm-key \{ position: relative; width: 44px; height: 44px;/);
});

test('R8-04: in landscape the view switch is fitted between the title and the header keys by anchor positioning, with a safe fallback', () => {
  const css = rd('src/hyle/hyle.css');
  assert.match(css, /@supports \(anchor-name: --rt-keys\)/);
  assert.match(css, /#shell \.page > \.page-head > \.page-actions \{ anchor-name: --rt-keys; \}/);
  assert.match(css, /right: max\(calc\(anchor\(--rt-keys left, 360px\) \+ 8px\), calc\(50% - 210px\)\)/);
  assert.match(css, /#shell #pageAlbums > \.vswitch-row \{ width: auto; max-width: 400px; left: max\(60px, env\(safe-area-inset-left, 0px\)\); right: calc\(anchor\(--rt-keys left, 420px\) \+ 8px\); \}/);
  assert.match(css, /width: min\(400px, calc\(100% - 420px\)\); height: var\(--albums-head-h, 48px\)/, 'the fallback keeps 420 px clear');
  const tour = rd('scripts/verify-tour.py');
  assert.match(tour, /def check_band\(page, where\):/);
  assert.match(tour, /if w > h: check_band\(page, f'\{tag\} \{name\}'\)/);
});

test('R8-07: Karaoke is the disc toggle', () => {
  const js = rd('src/lyrics/panel.js'), css = rd('src/lyrics/lyrics.css');
  assert.match(js, /<button type="button" class="ly-kbtn hy-tog" aria-pressed="false"><span class="ly-kname">Karaoke<\/span><span class="hy-disc" aria-hidden="true"><i><\/i><\/span><\/button>/);
  assert.ok(!/ly-kmark/.test(js + css), 'no ring-and-dot mark');
  assert.ok(!/\.ly-kbtn\[aria-pressed="true"\] \{ background: var\(--violet\)/.test(css), 'no accent fill');
});

test('R8-11: the custom accent field\'s hint is the accent in use, not violet\'s code', () => {
  const js = rd('src/settings/page.js');
  assert.match(js, /hex\.placeholder = r \? r\.hex : '#RRGGBB';/);
  assert.ok(js.indexOf('hex.placeholder = r') > js.indexOf('const accentPaint'), 'repainted with the accent');
});

test('R8-17: the keep-awake note is plain words, only in the app, only when the hold failed, once', () => {
  assert.equal(SLEEP_NOTE, 'Your phone may still turn the screen off while locked.');
  const failed = { mode: 'native', wanted: true, held: false };
  assert.equal(sleepNote(failed, { inApp: true }), SLEEP_NOTE);
  assert.equal(sleepNote(failed, { inApp: false }), '', 'a browser tab: no note');
  assert.equal(sleepNote(failed, { inApp: true, shown: true }), '', 'once a session');
  assert.equal(sleepNote({ mode: 'native', wanted: true, held: true }, { inApp: true }), '', 'held: no note');
  assert.equal(sleepNote({ mode: 'none', wanted: false, held: false }, { inApp: true }), '', 'not wanted (unlocked): no note');
  const idx = rd('src/devicemode/index.js');
  assert.ok(!/keep-awake unavailable/.test(idx));
  assert.match(idx, /toast\(m, \{ tone: 'warn', doc \}\)/, 'in the app\'s own note place, not the hint card over the record');
});

test('R8-20: the lyrics key has the app\'s own focus ring, for keyboard focus only, in a sheet loaded at boot', () => {
  const css = rd('src/hyle/hyle.css');
  assert.match(css, /\.ly-key:focus \{ outline: none; \}/);
  assert.match(css, /\.ly-key:focus-visible \{ outline: 2px solid var\(--hy-accent-ink, var\(--violet\)\); outline-offset: 2px; \}/);
});
