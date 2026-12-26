// `radio.ai` is OFF by default and, when off, the radio core must not be on the app's boot path:
// not statically reachable from index.html, not fetched, and no AI station type registered.
// The web build (scripts/build-web.mjs) stages index.html + src/ unbundled, so the browser's static
// import graph from index.html IS the boot path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(p, 'utf8');
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1'); // comments may mention the core; code may not
const CORE = `src${sep}radio${sep}core${sep}`;

const staticImports = (src) => [...src.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
const dynamicImports = (src) => [...src.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);

function bootGraph() {
  const html = read(resolve(root, 'index.html'));
  const entries = [...html.matchAll(/<script[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["']/g)].map((m) => resolve(root, m[1]));
  // inline module scripts can import too
  const inline = [...html.matchAll(/<script[^>]*\btype=["']module["'][^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((t) => t.trim());
  const seen = new Set(), dyn = [];
  const queue = [...entries];
  for (const code of inline) for (const spec of staticImports(code)) queue.push(resolve(root, spec));
  while (queue.length) {
    const f = queue.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = read(f);
    for (const spec of staticImports(src)) if (spec.startsWith('.')) queue.push(resolve(dirname(f), spec));
    for (const spec of dynamicImports(src)) dyn.push({ from: relative(root, f), spec });
  }
  return { files: [...seen].map((f) => relative(root, f)), dyn, entries: entries.map((f) => relative(root, f)) };
}

test('boot graph: starts at index.html, includes the station seam and the flag, and never the core', () => {
  const g = bootGraph();
  assert.deepEqual(g.entries, [`src${sep}main.js`]);
  // The navigation shell (src/shell) is boot; the whole radio stack (radio-player, stations, flag, store, session) is NOT: the Radio
  // section fetches radio-player.js with one dynamic import on its first visit (see the lazy-door test below).
  for (const f of ['main.js', `shell${sep}nav.js`, `shell${sep}drawer.js`, `shell${sep}sections.js`, `shell${sep}booth.js`]) assert.ok(g.files.includes(`src${sep}${f}`), f);
  for (const f of ['radio-player.js', 'stations.js', 'radio-store.js', 'radio-session.js', 'radio.js']) assert.ok(!g.files.includes(`src${sep}${f}`), `${f} must be lazy`);
  assert.ok(g.files.length > 10);
  const leaked = g.files.filter((f) => f.startsWith(CORE) || f.includes(`${sep}radio${sep}core`));
  assert.deepEqual(leaked, [], 'radio core is statically reachable from the boot path');
});

test('the only door to the core is one dynamic import in radio-player.js, behind the flag', () => {
  const g = bootGraph();
  // radio-player.js is itself lazy (loaded by the Radio section), so its dynamic imports are read from the file, not from the boot graph
  const toCore = dynamicImports(code(read(resolve(root, 'src/radio-player.js')))).filter((s) => /radio\/core/.test(s)).map((spec) => ({ from: `src${sep}radio-player.js`, spec }));
  assert.deepEqual(toCore, [{ from: `src${sep}radio-player.js`, spec: './radio/core/index.js' }]);
  assert.deepEqual(g.dyn.filter((d) => /radio/.test(d.spec)), [{ from: `src${sep}main.js`, spec: './radio-player.js' }], 'main.js opens exactly one door: the Radio section');
  const flagIdx = read(resolve(root, 'src/radio-player.js'));
  assert.match(flagIdx, /registerAiStationTypes\(\{[\s\S]*isEnabled:[\s\S]*loadCore: \(\) => import\('\.\/radio\/core\/index\.js'\)/);
  // stations.js never names the core
  assert.doesNotMatch(code(read(resolve(root, 'src/stations.js'))), /radio\/core|radio-core/);
  // no radio/ file at all is on the boot path any more (the flag module comes in with radio-player.js, lazily) and the flag has no imports
  assert.deepEqual(g.files.filter((f) => f.startsWith(`src${sep}radio${sep}`)), []);
  assert.deepEqual(staticImports(read(resolve(root, 'src/radio/flag.js'))), []);
});

test('the web build is an unbundled copy of index.html + src/, so the static graph above is what ships and loads', () => {
  const build = read(resolve(root, 'scripts/build-web.mjs'));
  assert.match(build, /export const ITEMS = \['index\.html', 'src'\];/);
  assert.doesNotMatch(build, /esbuild|rollup|webpack|terser/);
  // the only radio/core paths the build mentions are the dev-only deny list; the shipped lazy barrel is never denied
  // (the full reachability + exclusion checks live in test/build-web.test.mjs)
  const mentioned = [...build.matchAll(/'(src\/radio\/core\/[^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(mentioned, ['src/radio/core/dev.js', 'src/radio/core/fake-adapters.js', 'src/radio/core/fixtures.js', 'src/radio/core/sim.js']);
});

// ── runtime behaviour, using the real radio-player.js wiring (it is importable in node) ──

async function freshBoot(storageValue, tag) {
  globalThis.window = { localStorage: { getItem: (k) => (k === 'runout.flag.radio.ai' ? storageValue : null), setItem() {}, removeItem() {} } };
  try {
    const stations = await import(`../../src/stations.js`);
    stations._resetStationTypes();
    await import(`../../src/radio-player.js?boot=${tag}`); // re-evaluated per tag: re-runs the registrations
    return stations;
  } finally { delete globalThis.window; }
}

test('You Radio and You City are registered by default (R1-02); only a developer\'s "0" kill switch removes them', async () => {
  for (const [value, tag] of [[null, 'unset'], ['1', 'one'], ['true', 'othervalue']]) {
    const st = await freshBoot(value, `default-${tag}`);
    assert.deepEqual(st.listStationTypes().map((t) => t.id).sort(), ['ai-you', 'ai-you-city', 'canned', 'radio-browser'], tag);
  }
  const off = await freshBoot('0', 'killswitch');
  assert.deepEqual(off.listStationTypes().map((t) => t.id), ['radio-browser', 'canned']);
  assert.equal(off.createSessionFor(off.aiYouStation(), {}), null);
  assert.equal(off.createSessionFor(off.aiYouCityStation('seattle'), {}), null);
  // storage that throws is still "on": the stations must not vanish because storage is blocked
  globalThis.window = { localStorage: { getItem() { throw new Error('blocked'); } } };
  try {
    const st = await import('../../src/stations.js');
    st._resetStationTypes();
    await import('../../src/radio-player.js?boot=on-throws');
    assert.deepEqual(st.listStationTypes().map((t) => t.id).sort(), ['ai-you', 'ai-you-city', 'canned', 'radio-browser']);
  } finally { delete globalThis.window; }
});

test('flag on: You Radio and You City register; with no host the stub session lazy-loads the core and reports "unavailable"', async () => {
  const st = await freshBoot('1', 'on');
  assert.deepEqual(st.listStationTypes().map((t) => t.id).sort(), ['ai-you', 'ai-you-city', 'canned', 'radio-browser']);
  for (const station of [st.aiYouStation(), st.aiYouCityStation('Seattle WA')]) {
    const session = st.createSessionFor(station, {});
    const phases = [];
    session.onChange((s) => phases.push(s.phase));
    await session.start();
    assert.deepEqual(phases, ['connecting', 'error']);
    assert.equal(session.state.error.kind, 'unavailable');
    session.stop();
    assert.equal(session.state.phase, 'idle');
  }
});
