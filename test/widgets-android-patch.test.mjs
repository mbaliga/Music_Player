// scripts/apply-android-widgets.mjs: the home screen widgets patched into the generated Android project. Idempotent; loud on a moved anchor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm, cp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchManifest, importR, apply, AnchorError, WIDGETS, PLUGIN } from '../scripts/apply-android-widgets.mjs';

const root = new URL('../native/android-widgets/', import.meta.url);
const fxUrl = (n) => new URL(`./fixtures/android-template/${n}`, import.meta.url);
const manifest = () => readFile(fxUrl('app/src/main/AndroidManifest.xml'), 'utf8');

test('manifest: six widgets a launcher can reach, two private receivers, no permission; idempotent; loud without an anchor', async () => {
  const before = await manifest(), out = patchManifest(before, 'com.runout.app');
  assert.equal((out.match(/android\.appwidget\.provider/g) || []).length, 6);
  assert.equal((out.match(/<receiver[^>]*android:exported="true"/g) || []).length, 6);
  for (const n of ['com.runout.app.RunoutWidgetControl', 'com.asystemofcells.widgetkit.WidgetSwitch']) assert.match(out, new RegExp(`<receiver android:name="${n.replace(/\./g, '\\.')}" android:exported="false" />`));
  assert.equal((out.match(/uses-permission/g) || []).length, (before.match(/uses-permission/g) || []).length);
  assert.equal(patchManifest(out, 'com.runout.app'), out);
  assert.throws(() => patchManifest('<manifest></manifest>', 'a.b'), AnchorError);
});

test('every widget has its class, its info file, its words and a picture; each resizes both ways and never wakes on a timer', async () => {
  const java = await readFile(new URL('RunoutWidgets.java', root), 'utf8'), words = await readFile(new URL('res/values/runout_widgets.xml', root), 'utf8');
  for (const [cls, info, label] of WIDGETS) {
    assert.match(java, new RegExp(`public static final class ${cls} extends Base`));
    const xml = await readFile(new URL(`res/xml/${info}.xml`, root), 'utf8');
    assert.match(xml, /resizeMode="horizontal\|vertical"/); assert.match(xml, /updatePeriodMillis="0"/); assert.match(xml, /minResizeHeight="40dp"/);
    for (const s of [label, /@string\/(\w+)/.exec(xml)[1]]) assert.ok(words.includes(`name="${s}"`), s);
    await readFile(new URL(`res/drawable-nodpi/${/@drawable\/(\w+)/.exec(xml)[1]}.png`, root));
  }
});

test('every resource the widgets name is there', async () => {
  const words = await readFile(new URL('res/values/runout_widgets.xml', root), 'utf8'), pics = await readdir(new URL('res/drawable/', root));
  for (const f of ['RunoutWidgets.java', 'CassetteArt.java', 'RecordArt.java']) {
    const j = await readFile(new URL(f, root), 'utf8');
    for (const [, kind, name] of j.matchAll(/\bR\.(string|plurals|array|drawable)\.(rw_\w+)/g)) assert.ok(kind === 'drawable' ? pics.includes(`${name}.xml`) : words.includes(`name="${name}"`), `${f}: ${kind}/${name}`);
  }
});

test('the kit reads its resources from the app it was copied into', () => {
  assert.equal(importR('package a.b;\n\nimport x.Y;\nint i = R.id.wk;', 'com.runout.app'), 'package a.b;\n\nimport com.runout.app.R;\n\nimport x.Y;\nint i = R.id.wk;');
  assert.equal(importR('package a.b;\nclass X {}', 'com.runout.app'), 'package a.b;\nclass X {}');
});

test('apply(): files land where they belong; a second run changes nothing', async () => {
  const d = await mkdtemp(join(tmpdir(), 'rw-'));
  try {
    await cp(fxUrl('app'), join(d, 'app'), { recursive: true });
    const pkg = join(d, 'app/src/main/java/com/runout/app'); await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'MainActivity.java'), await readFile(fxUrl('MainActivity.withplugins.java'), 'utf8'));
    await apply(d, { appId: 'com.runout.app' });
    const read = () => Promise.all([join(pkg, 'MainActivity.java'), join(pkg, 'RunoutWidgets.java'), join(d, 'app/src/main/AndroidManifest.xml'), join(d, 'app/src/main/java/com/asystemofcells/widgetkit/WidgetKit.java')].map((p) => readFile(p, 'utf8')));
    const one = await read();
    assert.ok(one[0].includes(`registerPlugin(${PLUGIN}.class)`)); assert.match(one[3], /import com\.runout\.app\.R;/);
    await readFile(join(d, 'app/src/main/res/layout/wk_root.xml')); await readFile(join(d, 'app/src/main/res/drawable/rw_tape.xml'));
    await apply(d, { appId: 'com.runout.app' });
    assert.deepEqual(await read(), one);
    await rm(join(pkg, 'MainActivity.java'));
    await assert.rejects(() => apply(d, { appId: 'com.runout.app' }), AnchorError);
  } finally { await rm(d, { recursive: true, force: true }); }
});
