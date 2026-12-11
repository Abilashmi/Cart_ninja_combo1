// The combo builder's loader and the products API, run for real with slow
// fakes for Shopify / MySQL / PHP (tests/combo-weight/loader-fakes): same data
// as before, and the slow parts overlap instead of waiting for each other.
//
//   node --test tests/combo-weight/builder-loader.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = process.cwd();
const fakes = path.join(root, 'tests', 'combo-weight', 'loader-fakes');
const outDir = path.join(root, 'node_modules', '.cache', 'brix-loader-test');

async function load(entry, fakeFile, filter) {
  const outfile = path.join(outDir, `${path.basename(entry, '.jsx')}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(root, 'app', 'routes', entry)],
    bundle: true, platform: 'node', format: 'esm', outfile, jsx: 'automatic', logLevel: 'error',
    loader: { '.css': 'empty', '.png': 'empty', '.svg': 'empty' },
    packages: 'external',
    plugins: [{ name: 'fakes', setup(b) { b.onResolve({ filter }, () => ({ path: path.join(fakes, fakeFile) })); } }],
  });
  return import(`${pathToFileURL(outfile).href}?${Date.now()}`);
}

const quiet = () => { const { log, error } = console; console.log = () => {}; console.error = () => {}; return () => { console.log = log; console.error = error; }; };

test('combo builder loader', async (t) => {
  const { loader } = await load('app.bundles.customize.jsx', 'builder.js',
    /^\.\.\/(shopify\.server|services\/cod\.server|utils\/api-helpers|services\/combo-templates\.server|services\/combo-weight-shopify\.server|services\/shop-integrations\.server|db\.server)$/);
  const run = async (url, setup = {}) => {
    Object.assign(globalThis, { __phpTemplates: [], __sqliteRows: [], __gate: null, __fail: null }, setup);
    globalThis.__calls = [];
    globalThis.__t0 = Date.now();
    const restore = quiet();
    try {
      const res = await loader({ request: new Request(url) });
      return { ms: Date.now() - globalThis.__t0, data: await res.json(), calls: globalThis.__calls };
    } finally { restore(); }
  };
  const BOX = { layout: 'layout5', weight_pricing: { tiers: [{ id: 't1', min_grams: 500, type: 'percentage', value: 10 }], qualify: { mode: 'layout_collections' } } };
  const row = (active) => ({ id: 7, name: 'Rice box', is_active: active, customization_data: JSON.stringify(BOX), updated_at: '2026-12-01 10:00:00' });

  await t.test('editing a box combo: same data; box discount check and Shiprocket during the Shopify loads', async () => {
    const r = await run('https://x/app/bundles/customize?templateId=7', { __sqliteRows: [row(1)] });
    assert.equal(r.data.initialTemplate.id, 7);
    assert.equal(r.data.initialTemplate.title, 'Rice box');
    assert.deepEqual(r.data.weightStatus, { state: 'active', verified: true, message: 'ok' });
    assert.equal(r.data.shiprocketEnabled, true);
    assert.equal(r.data.codEnabled, true);
    assert.equal(r.data.codPlacement, 'above');
    assert.equal(r.data.collections.length, 1);
    assert.ok(!r.calls.some((c) => c.name === 'gate'), 'no plan check when editing');
    const lastLoad = Math.max(...r.calls.filter((c) => c.name === 'graphql').map((c) => c.end));
    const weight = r.calls.find((c) => c.name === 'weight');
    const shiprocket = r.calls.find((c) => c.name === 'shiprocket');
    assert.ok(weight.end <= lastLoad + 50, `box discount check done while the Shopify loads run (${weight.end} vs ${lastLoad} ms)`);
    assert.ok(shiprocket.end <= lastLoad + 50, 'Shiprocket switch read alongside');
    assert.ok(r.ms < 900, `took ${r.ms} ms (it was ~1100: loads, then the box check, then Shiprocket)`);
  });

  await t.test('a turned-off box combo is "inactive" without asking Shopify', async () => {
    const r = await run('https://x/app/bundles/customize?templateId=7', { __sqliteRows: [row(0)] });
    assert.equal(r.data.weightStatus.state, 'inactive');
    assert.ok(!r.calls.some((c) => c.name === 'weight'));
  });

  await t.test('a new combo: the plan check runs alongside the loads', async () => {
    const r = await run('https://x/app/bundles/customize');
    assert.equal(r.data.initialTemplate, null);
    assert.equal(r.data.weightStatus, null);
    assert.ok(r.calls.find((c) => c.name === 'gate').start < 100, 'plan check started at once');
    assert.ok(r.ms < 900, `took ${r.ms} ms (it was ~1050: plan check first, Shiprocket last)`);
  });

  await t.test('a new combo over the plan is still sent back to the dashboard', async () => {
    await assert.rejects(run('https://x/app/bundles/customize', { __gate: { error: 'limit', limitReached: true } }), (thrown) => {
      assert.ok(thrown instanceof Response);
      assert.equal(thrown.headers.get('Location'), '/app/bundles?comboLimit=1');
      return true;
    });
  });

  await t.test('a failing plan check still fails the load', async () => {
    await assert.rejects(run('https://x/app/bundles/customize', { __fail: 'gate' }), /boom gate/);
  });

  await t.test('a template only in the PHP copy is still found', async () => {
    const r = await run('https://x/app/bundles/customize?templateId=12', { __phpTemplates: [{ id: 12, title: 'Old one', shop: 'demo.myshopify.com', config: { layout: 'layout2' } }] });
    assert.equal(r.data.initialTemplate.title, 'Old one');
    assert.deepEqual(r.data.existingTemplates, [{ id: 12, title: 'Old one' }]);
  });
});

test('products API: a box combo\'s collections load a few at a time', async () => {
  const { loader } = await load('api.products.jsx', 'products.js', /^\.\.\/(shopify\.server|services\/collection-members\.server)$/);
  Object.assign(globalThis, { __calls: [], __maxInFlight: 0, __inFlight: 0, __busyOnce: false, __t0: Date.now() });
  const restore = quiet();
  let body;
  try {
    body = await (await loader({ request: new Request('https://x/api/products?handles=rice,dal,oil,ghee,broken,busy') })).json();
  } finally { restore(); }
  const ms = Date.now() - globalThis.__t0;
  assert.deepEqual(Object.keys(body).sort(), ['broken', 'busy', 'dal', 'ghee', 'oil', 'rice']);
  assert.equal(body.rice[0].title, 'rice tee');
  assert.deepEqual(body.broken, [], 'a collection that fails is empty, the rest still load');
  assert.equal(body.busy[0]?.title, 'busy tee', 'a THROTTLED answer is retried (it used to come back empty)');
  assert.equal(globalThis.__maxInFlight, 3);
  assert.ok(ms < 2600, `6 collections took ${ms} ms (one after another it was ~3300)`);
});
