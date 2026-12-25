// Regressions from the adversarial review at 9d78a0f (findings 4-9 and the claims audit). Browser behaviour: scripts/verify-hardening-review.py.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSettingsStore } from '../src/settings/settings.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('settings: a write that does not land is reported once per change (and the change still applies for the session)', () => {
  const store = { map: new Map(), full: false, getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }, setItem(k, v) { if (this.full) throw new Error('quota'); this.map.set(k, v); }, removeItem(k) { this.map.delete(k); } };
  let errs = 0;
  const s = createSettingsStore({ storage: store, onWriteError: () => { errs++; } });
  assert.equal(errs, 0);
  s.set('playback.shuffle', true); assert.equal(errs, 0, 'a healthy write is silent');
  store.full = true;
  assert.equal(s.set('playback.shuffle', false), true, 'the value is accepted for this session');
  assert.equal(s.get('playback.shuffle'), false);
  assert.equal(errs, 1);
  const quiet = createSettingsStore({ storage: store, onWriteError: () => { errs++; } });   // first-run write into a blocked store: nothing the user did, no toast
  void quiet; assert.equal(errs, 1);
});

test('mixtape saves report a failed write and the dialog is single-instance', () => {
  const src = read('src/mixtape-ui.js');
  assert.match(src, /set\(k, v\) \{ try \{ localStorage\.setItem\(k, v\); return true; \} catch \{ return false; \} \}/);
  assert.match(src, /function save\(list\) \{ const ok = ls\.set\(STORAGE_KEY, serializeCollection\(list\)\); if \(!ok\)/);
  assert.match(src, /if \(this\._dlg && this\._dlg\.isConnected\) return;/);
  assert.match(read('src/main.js'), /state\.mixtapes = new MixtapeUI\(\{\n    toast: \(t\) => toast\(t\),/);
});

test('Booth idle button does not navigate while locked; booth.js has no dead placeholder branch', () => {
  assert.match(read('src/fx/ui.js'), /function goIdle\(\) \{ if \(!allowsGesture\('section-nav'\)\) return;/);
  const b = read('src/shell/booth.js');
  assert.ok(!/placeholder/i.test(b) && !/loadFxSection\) \{/.test(b));
});

test('an unplayable next album track is skipped with a toast naming it', () => {
  const m = read('src/main.js');
  assert.match(m, /skipToast\(it\.title, err, it\); \}/);
  assert.match(m, /Skipped "\$\{shortTitle\(title\)/);
});

test('the radio set says what is still on air when tuned away, with a key back to it (no Resume banner over a list any more)', () => {
  const r = read('src/radio-player.js');
  assert.match(r, /Still on air: \$\{this\.station\.name\}/);
  assert.doesNotMatch(r, /radio-resume/);
});

test('claims audit: no "AI" wording for templated You Radio, no stale stub comment', () => {
  const page = read('src/settings/page.js'), ui = read('src/radio-player.js'), st = read('src/stations.js');
  for (const s of [page, ui]) assert.ok(!/AI stations \(experimental\)/.test(s));
  // the Radio tab's templated wording is only for the Off writer: with a writer it names who writes (R1-02)
  assert.match(ui, /by \? `A show about you, written by \$\{by\}, between your own songs\.` : 'Hosts chat between your own songs\. Works offline\.'/);
  assert.ok(!/INERT STUB/.test(st) && !/Today there is exactly one type/.test(st));
  // You City registers only beside the cloud writer's loader (it has no offline-only form), and it says why it cannot start
  assert.match(st, /if \(typeof loadCloud === 'function'\) registerStationType\(\{ id: AI_TYPE_YOU_CITY, label/);
  assert.match(st, /youCityReady\(cfg\)/);
});
