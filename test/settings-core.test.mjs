import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_KEY, FIELDS, PATHS, LEGACY, defaults, validate, checkField, migrate, parseBlob, createSettingsStore } from '../src/settings/settings.js';

const mem = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

test('defaults: every field has one, and the defaults validate to themselves', () => {
  const d = defaults();
  assert.equal(d.v, 1); assert.deepEqual(validate(d), d);
  for (const p of PATHS) assert.notEqual(checkField(p, p.split('.').reduce((a, k) => a[k], d)), undefined, p);
  assert.equal(d.appearance.theme, 'dark'); assert.equal(d.playback.coverTap, 'play'); assert.equal(d.appearance.textSize, undefined); assert.equal(d.appearance.accent, 'violet');
  assert.equal(d.privacy.rememberSearches, true); assert.equal(d.radio, undefined, 'You and You City are always on: no switch');
});
test('validate: junk, wrong types, unknown keys, prototype pollution', () => {
  const v = validate({ v: 1, appearance: { theme: 'neon', accent: 'nope', textSize: 'huge', reduceMotion: 3 }, haptics: 'yes', playback: { defaultRpm: 50 }, __proto__: { polluted: 1 }, extra: 1 });
  assert.deepEqual(v, defaults());
  for (const bad of [null, undefined, 4, 'x', [], () => 1]) assert.deepEqual(validate(bad), defaults());
  assert.equal(({}).polluted, undefined);
  const ok = validate({ appearance: { theme: 'light', accent: '#fe5031', textSize: 'large', reduceMotion: 'reduce' }, haptics: false, playback: { defaultRpm: '45', audiophile: true }, radio: { aiStations: true }, privacy: { rememberSearches: false } });
  assert.equal(ok.appearance.theme, 'light'); assert.equal(ok.appearance.accent, 'orange'); assert.equal(ok.playback.defaultRpm, 45);
  assert.equal(ok.haptics, false); assert.equal(ok.privacy.rememberSearches, false);
});
test('checkField: accent accepts presets and #rrggbb only; rpm accepts 33, 33.3, 45, 78', () => {
  assert.equal(checkField('appearance.accent', 'teal'), 'teal');
  assert.equal(checkField('appearance.accent', '#123ABC'), '#123abc');
  assert.equal(checkField('appearance.accent', '#FE5031'), 'orange');
  for (const bad of ['#12345', '#12345g', 'red', 'rgb(1,2,3)', '', null, 5, '#1234567', 'javascript:1', 'url(x)', '#fff; background:red']) assert.equal(checkField('appearance.accent', bad), undefined, String(bad));
  for (const ok of [33.333, 33.3, 33, '33.333', 45, 78]) assert.ok(checkField('playback.defaultRpm', ok) !== undefined, String(ok));
  for (const bad of [50, 'x', null, NaN, undefined, {}, 33.9, 0]) assert.equal(checkField('playback.defaultRpm', bad), undefined, String(bad));
  assert.equal(checkField('nope.nope', 1), undefined);
});

test('migrate: old keys become settings (an old dark theme was the OLED black palette)', () => {
  const st = mem({ 'runout.theme': 'dark', 'runout.cassette.haptics': '0', 'runout.flag.radio.ai': '1' });   // the radio flag is no setting any more
  const { settings, changed } = migrate(null, (k) => st.getItem(k));
  assert.equal(settings.appearance.theme, 'oled');
  assert.equal(settings.haptics, false); assert.equal(settings.radio, undefined);
  assert.deepEqual(changed.sort(), ['appearance.theme', 'haptics'].sort());
  const light = migrate(null, (k) => ({ 'runout.theme': 'light' }[k] ?? null));
  assert.equal(light.settings.appearance.theme, 'light');
});
test('migrate: garbage in the old keys is ignored', () => {
  const { settings } = migrate(null, () => 'garbage'.repeat(50));
  assert.deepEqual(settings, defaults());
  assert.deepEqual(migrate({ v: 1 }, () => { throw new Error('x'); }).settings, defaults());
});
test('read-through: the new "Dark" tone survives while the old key says dark; the old key flipping to light wins', () => {
  const blob = { v: 1, appearance: { theme: 'dark' } };
  assert.equal(migrate(blob, (k) => ({ 'runout.theme': 'dark' }[k] ?? null)).settings.appearance.theme, 'dark');
  assert.equal(migrate(blob, (k) => ({ 'runout.theme': 'light' }[k] ?? null)).settings.appearance.theme, 'light');
  assert.equal(migrate({ v: 1, appearance: { theme: 'light' } }, (k) => ({ 'runout.theme': 'dark' }[k] ?? null)).settings.appearance.theme, 'oled');
});
test('radio.ai: no setting any more; an old blob\'s switch is dropped and the developer kill switch is never touched', () => {
  assert.equal(migrate({ v: 1, radio: { aiStations: true } }, () => null).settings.radio, undefined);
  const st = mem({ 'runout.flag.radio.ai': '0' });
  createSettingsStore({ storage: st });
  assert.equal(st.m.get('runout.flag.radio.ai'), '0', 'first run mirrors nothing over the kill switch');
});
test('parseBlob: wrong version, garbage, oversized -> null', () => {
  for (const b of ['', '{', '[]', '{"v":2}', '{"v":"1"}', 'x'.repeat(30000), null, 5]) assert.equal(parseBlob(b), null);
  assert.deepEqual(parseBlob('{"v":1,"haptics":false}'), { v: 1, haptics: false });
});

test('store: first run imports old keys, writes the blob and mirrors them back (so old readers keep working)', () => {
  const st = mem({ 'runout.theme': 'light' });
  const s = createSettingsStore({ storage: st });
  assert.equal(s.get('appearance.theme'), 'light');
  const blob = JSON.parse(st.m.get(SETTINGS_KEY)); assert.equal(blob.v, 1); assert.equal(blob.appearance.theme, 'light');
  assert.equal(st.m.get('runout.theme'), 'light'); assert.equal(st.m.has('runout.layout.v2'), false);
  assert.equal(st.m.get('runout.cassette.haptics'), '1');          // default haptics = on, mirrored for MixtapeUI
});
test('store.set: validates, persists, mirrors, notifies once, ignores no-ops and bad values', () => {
  const st = mem(); const s = createSettingsStore({ storage: st });
  const seen = []; const off = s.subscribe((all, path) => seen.push([path, all.appearance.theme]));
  assert.equal(s.set('appearance.theme', 'dark'), true); assert.deepEqual(seen, []);        // already dark (the default)
  assert.equal(s.set('appearance.theme', 'oled'), true); assert.equal(s.set('appearance.theme', 'dark'), true); assert.deepEqual(seen, [['appearance.theme', 'oled'], ['appearance.theme', 'dark']]);
  assert.equal(st.m.get('runout.theme'), 'dark'); assert.equal(JSON.parse(st.m.get(SETTINGS_KEY)).appearance.theme, 'dark');
  assert.equal(s.set('appearance.theme', 'light'), true); assert.equal(st.m.get('runout.theme'), 'light');
  assert.equal(s.set('appearance.theme', 'pink'), false); assert.equal(s.get('appearance.theme'), 'light');
  assert.equal(s.set('radio.aiStations', true), false, 'You and You City have no switch');
  assert.equal(s.set('haptics', 'maybe'), false); assert.equal(s.set('haptics', false), true); assert.equal(st.m.get('runout.cassette.haptics'), '0');
  assert.equal(s.set('no.such', 1), false);
  off(); s.set('appearance.theme', 'dark'); assert.equal(seen.length, 4);
});
test('store.refresh picks up a change made by old code (the cassette deck writes its haptics key)', () => {
  const st = mem(); const s = createSettingsStore({ storage: st });
  const seen = []; s.subscribe((_, p) => seen.push(p));
  st.setItem('runout.cassette.haptics', '0');
  assert.deepEqual(s.refresh(), ['haptics']); assert.equal(s.get('haptics'), false); assert.deepEqual(seen, ['haptics']);
  assert.deepEqual(s.refresh(), []);
});
test('store.reset restores defaults (one path or all) and mirrors them', () => {
  const st = mem(); const s = createSettingsStore({ storage: st });
  s.set('haptics', false); s.set('appearance.accent', 'teal'); s.set('appearance.theme', 'light');
  s.reset('haptics'); assert.equal(s.get('haptics'), true); assert.equal(st.m.get('runout.cassette.haptics'), '1'); assert.equal(s.get('appearance.theme'), 'light');
  s.reset(); assert.deepEqual(s.get(), defaults()); assert.equal(st.m.get('runout.theme'), 'dark');
});
test('store never throws: missing, throwing and full storage; throwing subscribers; get returns copies', () => {
  const boom = { getItem() { throw new Error('a'); }, setItem() { throw new Error('b'); }, removeItem() { throw new Error('c'); } };
  for (const st of [null, undefined, boom]) {
    const s = createSettingsStore({ storage: st });
    assert.equal(s.get('appearance.theme'), 'dark'); assert.equal(s.set('appearance.theme', 'light'), true); assert.equal(s.get('appearance.theme'), 'light');
    s.subscribe(() => { throw new Error('sub'); }); assert.equal(s.set('haptics', false), true); s.reset(); s.refresh();
  }
  const s = createSettingsStore({ storage: mem() }); const a = s.get(); a.haptics = 'x'; assert.equal(s.get('haptics'), true);
  assert.equal(s.subscribe(5)(), undefined);
});
test('a corrupt or foreign-version blob falls back to defaults + old keys, then heals', () => {
  const st = mem({ [SETTINGS_KEY]: '{"v":9,"appearance":{"theme":"light"}}', 'runout.cassette.haptics': '0' });
  const s = createSettingsStore({ storage: st });
  assert.equal(s.get('appearance.theme'), 'dark'); assert.equal(s.get('haptics'), false);
  assert.equal(JSON.parse(st.m.get(SETTINGS_KEY)).v, 1);
});
test('every field has a legacy-free or declared legacy mapping, and the table is consistent', () => {
  for (const l of LEGACY) { assert.ok(FIELDS[l.path], l.path); assert.match(l.key, /^runout\./); }
  assert.equal(new Set(LEGACY.map((l) => l.key)).size, LEGACY.length);
});
test('cover tap setting: enum play / open, default play, persists, bad values refused', () => {
  const st = mem(); const s = createSettingsStore({ storage: st });
  assert.equal(s.get('playback.coverTap'), 'play');
  assert.equal(s.set('playback.coverTap', 'open'), true); assert.equal(JSON.parse(st.m.get(SETTINGS_KEY)).playback.coverTap, 'open');
  assert.equal(s.set('playback.coverTap', 'sing'), false); assert.equal(s.get('playback.coverTap'), 'open');
  assert.equal(createSettingsStore({ storage: st }).get('playback.coverTap'), 'open');
  assert.equal(validate({ v: 1, playback: { coverTap: 'x' } }).playback.coverTap, 'play');
});
test('fresh install is dark (soft); a saved oled / light choice survives', () => {
  assert.equal(createSettingsStore({ storage: mem() }).get('appearance.theme'), 'dark');
  for (const t of ['oled', 'light', 'dark']) {
    const st = mem({ [SETTINGS_KEY]: JSON.stringify({ v: 1, appearance: { theme: t } }), 'runout.theme': t === 'light' ? 'light' : 'dark' });
    assert.equal(createSettingsStore({ storage: st }).get('appearance.theme'), t);
  }
  assert.equal(createSettingsStore({ storage: mem({ 'runout.theme': 'dark' }) }).get('appearance.theme'), 'oled');   // pre-settings install that chose the old dark
});
test('playback.tapeClicks: off by default, mirrored to the key the cassette deck reads, and read back from it', () => {
  const st = mem(); const s = createSettingsStore({ storage: st });
  assert.equal(s.get('playback.tapeClicks'), false);
  assert.equal(s.set('playback.tapeClicks', true), true); assert.equal(st.m.get('runout.cassette.clicks'), '1');
  assert.equal(s.set('playback.tapeClicks', false), true); assert.equal(st.m.get('runout.cassette.clicks'), '0');
  const old = mem({ 'runout.cassette.clicks': '1' });
  assert.equal(createSettingsStore({ storage: old }).get('playback.tapeClicks'), true, 'a click switched on before Settings had it stays on');
});
