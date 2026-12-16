// Internal → Stores: merging each source into one row per store, filters,
// totals, page and CSV, and the loader with fake sources (no MySQL, PHP or
// Shopify).
// Run with: node --import ./tests/packs/register.mjs --test tests/reports/store-features.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStoreRows, codFeature, filterRows, readFilters, summarize } from '../../app/utils/store-features.js';
import { renderStoresCsv, renderStoresPage } from '../../app/utils/store-features-page.js';

const shops = [
  { shop_domain: 'alpha.myshopify.com', is_active: 1, plan_key: 'growth', billing_interval: 'annual', trial_ends_on: null, created_at: '2026-03-02 10:00:00' },
  { shop_domain: 'Beta.myshopify.com', is_active: '1', plan_key: 'free', created_at: '2026-11-20T08:00:00Z' },
  { shop_domain: 'gone.myshopify.com', is_active: 0, plan_key: 'lite', created_at: '2025-12-01' },
];

const codOn = { settings: { enabled: true, surfaces: { drawer: true, product: false, combo: true }, partialCod: { enabled: true }, productPayment: { enabled: false, prepaid: { enabled: true } }, shippingMode: 'simple' }, runtime: { prepaid: { verified: true } } };

const sources = () => ({
  shops,
  names: new Map([['alpha.myshopify.com', { name: 'Alpha Kids', host: 'alphakids.in' }]]),
  cart: [
    { shop: 'alpha.myshopify.com', cartStatus: 1, progress_status: 1, coupon_status: 0, upsell_status: '1', countdown_status: 0 },
    { shop: 'BETA.myshopify.com', cartStatus: 0 },
  ],
  combos: [{ shop_domain: 'alpha.myshopify.com', n: 3 }],
  packs: [],
  fbt: [{ shop_domain: 'beta.myshopify.com', is_enabled: 0 }, { shop_domain: 'beta.myshopify.com', is_enabled: 1 }],
  coupon: [],
  shiprocket: [{ shop: 'alpha.myshopify.com', shiprocket_enabled: 1 }],
  abandoned: null, // table missing
  orders: [{ shop_domain: 'alpha.myshopify.com', month: '2100', last30: '2400' }, { shop_domain: 'beta.myshopify.com', month: 50, last30: 61 }],
  cod: new Map([['alpha.myshopify.com', codOn], ['beta.myshopify.com', { error: true }]]),
  embeds: new Map([['alpha.myshopify.com', { checked: true, enabled: true, theme: 'Dawn' }], ['beta.myshopify.com', { checked: false }]]),
});

const params = (s) => new URLSearchParams(s);

test('one row per store, shop keys matched whatever their case', () => {
  const rows = buildStoreRows(sources());
  assert.deepEqual(rows.map((r) => r.shop), ['alpha.myshopify.com', 'beta.myshopify.com', 'gone.myshopify.com']);
  const [alpha, beta, gone] = rows;
  assert.equal(alpha.name, 'Alpha Kids');
  assert.equal(alpha.planLabel, 'Growth');
  assert.equal(alpha.since, '2026-03-02');
  assert.deepEqual(alpha.features.drawer, { on: true, note: 'Progress bar · Upsell' });
  assert.deepEqual(beta.features.drawer, { on: false, note: '' }, 'parts of an off drawer are not listed');
  assert.equal(beta.features.fbt.on, true, 'any row of the shop on = on');
  assert.deepEqual(alpha.features.combo, { on: true, note: '3 active' });
  assert.equal(alpha.features.packs.on, false);
  assert.equal(alpha.features.shiprocket.on, true);
  assert.equal(gone.installed, false);
});

test('a source that failed is unknown, never off', () => {
  const [alpha, beta, gone] = buildStoreRows(sources());
  assert.equal(alpha.features.abandoned.on, null);
  assert.equal(beta.features.cod.on, null, 'COD read failed');
  assert.equal(beta.features.embed.on, null, 'theme not readable');
  assert.equal(gone.features.cod.on, null, 'uninstalled stores are not asked');
  assert.equal(gone.features.embed.on, null);
  const s = summarize(buildStoreRows(sources()), 'installed');
  assert.deepEqual(s.features.abandoned, { on: 0, unknown: 2 });
});

test('a store with no cart drawer record has never saved it', () => {
  const src = sources();
  src.cart = [];
  assert.deepEqual(buildStoreRows(src)[0].features.drawer, { on: false, note: 'Never saved' });
});

test('COD: on only when switched on in some place, with what else is on', () => {
  assert.deepEqual(codFeature(codOn), { on: true, note: 'Drawer · Combo; Partial COD; Prepaid (live)' });
  assert.equal(codFeature({ settings: { enabled: true, surfaces: {} } }).note, 'On, but in no place');
  assert.equal(codFeature({ settings: { enabled: true, surfaces: {} } }).on, false);
  assert.equal(codFeature({ settings: { enabled: false, surfaces: { drawer: true } } }).on, false);
  const notLive = { ...codOn, runtime: {} };
  assert.match(codFeature(notLive).note, /Prepaid \(not live\)/);
  const showOnly = { ...codOn, runtime: { prepaid: { showOnly: true } } };
  assert.match(codFeature(showOnly).note, /Prepaid \(show only\)/);
});

test('features on counts storefront features only', () => {
  const [alpha, beta] = buildStoreRows(sources());
  assert.equal(alpha.onCount, 3); // drawer, COD, combo (not embed, Shiprocket)
  assert.equal(beta.onCount, 1); // FBT
});

test('filters: installed by default, feature, plan, search, sort', () => {
  const rows = buildStoreRows(sources());
  const f = (s) => filterRows(rows, readFilters(params(s))).map((r) => r.shop);
  assert.deepEqual(f(''), ['alpha.myshopify.com', 'beta.myshopify.com']);
  assert.deepEqual(f('show=uninstalled'), ['gone.myshopify.com']);
  assert.equal(f('show=all').length, 3);
  assert.deepEqual(f('has=cod'), ['alpha.myshopify.com']);
  assert.deepEqual(f('plan=free'), ['beta.myshopify.com']);
  assert.deepEqual(f('q=alphakids'), ['alpha.myshopify.com']);
  assert.deepEqual(f('sort=newest'), ['beta.myshopify.com', 'alpha.myshopify.com']);
  assert.deepEqual(f('sort=plan'), ['alpha.myshopify.com', 'beta.myshopify.com']);
  assert.deepEqual(readFilters(params('show=x&has=evil&plan=nope&sort=drop')), { show: 'installed', has: '', plan: '', q: '', sort: 'name' });
});

test('totals per feature for the stores shown', () => {
  const s = summarize(buildStoreRows(sources()), 'installed');
  assert.equal(s.stores, 2);
  assert.deepEqual(s.features.cod, { on: 1, unknown: 1 });
  assert.deepEqual(s.plans, { growth: 1, free: 1 });
});

test('page escapes merchant text and has no scripts', () => {
  const src = sources();
  src.names = new Map([['alpha.myshopify.com', { name: '<img src=x onerror=alert(1)>', host: 'a.in' }]]);
  const page = renderStoresPage({ rows: buildStoreRows(src), failed: ['abandoned carts'], loadedAt: '2026-12-16T10:00:00Z', pending: { names: false, embeds: 0 } }, readFilters(params('')));
  assert.ok(!page.includes('<img src=x'));
  assert.ok(page.includes('&lt;img src=x'));
  assert.ok(!/<script/i.test(page));
  assert.match(page, /Could not read: abandoned carts/);
  assert.match(page, /href="\/internal\/stores\?has=cod"/);
});

test('CSV: one row per store, formulas defused, BOM and CRLF', () => {
  const src = sources();
  src.names = new Map([['alpha.myshopify.com', { name: '=HYPERLINK("x")', host: 'a.in' }]]);
  const csv = renderStoresCsv({ rows: buildStoreRows(src) }, readFilters(params('show=all')));
  assert.ok(csv.startsWith('\uFEFFStore,Shop domain'));
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[1].startsWith(`"'=HYPERLINK(""x"")"`));
  assert.match(lines[1], /,On,Drawer · Combo; Partial COD; Prepaid \(live\),/);
  assert.match(lines[3], /gone\.myshopify\.com.*,No,Lite,/);
});

test('loader: one query per table, COD only for installed stores, failures listed', async () => {
  const { loadStoreFeatures, QUERIES } = await import('../../app/services/store-features.server.js');
  const asked = [];
  const codAsked = [];
  const result = await loadStoreFeatures({
    sources: {
      query: async (sql) => {
        asked.push(sql);
        if (sql === QUERIES.shops) return shops;
        if (sql === QUERIES.abandoned) throw new Error("Table 'abandoned_settings' doesn't exist");
        if (sql === QUERIES.cart) return sources().cart;
        return [];
      },
      cod: async (shop) => { codAsked.push(shop); return codOn; },
      listShops: async () => [{ shop: 'alpha.myshopify.com', name: 'Alpha Kids', host: 'alphakids.in' }],
      readEmbed: async () => ({ checked: true, enabled: false, theme: 'Dawn' }),
    },
  });
  assert.equal(asked.length, 9, 'store list + 7 feature tables + orders, never per store');
  assert.deepEqual(codAsked.sort(), ['alpha.myshopify.com', 'beta.myshopify.com']);
  assert.deepEqual(result.failed, ['abandoned carts']);
  const alpha = result.rows.find((r) => r.shop === 'alpha.myshopify.com');
  assert.equal(alpha.name, 'Alpha Kids');
  assert.equal(alpha.features.cod.on, true);
  assert.equal(alpha.features.embed.on, false);
  assert.equal(result.pending.embeds, 0);
  assert.equal(result.pending.cod, 0);
});

test('loader: older shops table without plan columns still lists stores', async () => {
  const { loadStoreFeatures, QUERIES } = await import('../../app/services/store-features.server.js');
  const result = await loadStoreFeatures({
    sources: {
      query: async (sql) => {
        if (sql === QUERIES.shops) throw new Error("Unknown column 'plan_key'");
        if (sql === QUERIES.shopsBasic) return [{ shop_domain: 'old.myshopify.com', is_active: 1 }];
        return [];
      },
      cod: async () => ({ settings: { enabled: false, surfaces: {} } }),
      listShops: async () => [],
      readEmbed: async () => ({ checked: false }),
    },
  });
  assert.deepEqual(result.rows.map((r) => r.shop), ['old.myshopify.com']);
  assert.deepEqual(result.failed, []);
});

test('theme settings file with a leading comment still parses', async () => {
  const { parseSettingsData } = await import('../../app/services/store-features.server.js');
  const { isEmbedEnabledInSettings } = await import('../../app/services/theme-embed.server.js');
  const text = '/*\n * IMPORTANT: The contents of this file are auto-generated.\n */\n{"current":{"blocks":{"1":{"type":"shopify://apps/brix/blocks/cart_drawer/abc","disabled":false}}}}';
  assert.equal(isEmbedEnabledInSettings(parseSettingsData(text), 'cart_drawer'), true);
  const off = text.replace('"disabled":false', '"disabled":true');
  assert.equal(isEmbedEnabledInSettings(parseSettingsData(off), 'cart_drawer'), false);
});

test('loader: plan from plan_key, else the old plan_name, as the app reads it', async () => {
  const { loadStoreFeatures, QUERIES } = await import('../../app/services/store-features.server.js');
  const result = await loadStoreFeatures({
    sources: {
      query: async (sql) => (sql === QUERIES.shops ? [
        { shop_domain: 'new.myshopify.com', is_active: 1, plan_key: 'pro', plan_name: 'whatever' },
        { shop_domain: 'old.myshopify.com', is_active: 1, plan_key: null, plan_name: 'Cart Ninja Growth' },
      ] : []),
      aliasPlan: async (name) => (/growth/i.test(name) ? 'growth' : 'starter'),
      cod: async () => ({ settings: { enabled: false, surfaces: {} } }),
      listShops: async () => [],
      readEmbed: async () => ({ checked: false }),
    },
  });
  assert.deepEqual(result.rows.map((r) => [r.shop, r.plan]), [['new.myshopify.com', 'pro'], ['old.myshopify.com', 'growth']]);
});

test('a COD store not read yet says so', () => {
  assert.deepEqual(codFeature(undefined), { on: null, note: 'Not checked yet' });
  assert.deepEqual(codFeature({ error: true }), { on: null, note: 'Could not read' });
});

test('orders: this month against the plan limit, last 30 days', () => {
  const [alpha, beta, gone] = buildStoreRows(sources());
  assert.deepEqual(alpha.orders, { month: 2100, last30: 2400, cap: 2000, overCap: true }); // Growth
  assert.deepEqual(beta.orders, { month: 50, last30: 61, cap: 50, overCap: true }); // Free
  assert.deepEqual(gone.orders, { month: 0, last30: 0, cap: 250, overCap: false });
  const src = sources();
  src.shops = [{ ...shops[0], plan_key: 'enterprise' }];
  assert.equal(buildStoreRows(src)[0].orders.cap, null, 'no limit');
  assert.equal(buildStoreRows(src)[0].orders.overCap, false);
  src.orders = null;
  assert.equal(buildStoreRows(src)[0].orders, null, 'unreadable, not 0');
  assert.deepEqual(summarize(buildStoreRows(sources())).orders, { month: 2150, last30: 2461, overCap: 2 });
  assert.equal(summarize(buildStoreRows(src)).orders, null);
  const sorted = filterRows(buildStoreRows(sources()), readFilters(params('sort=orders'))).map((r) => r.shop);
  assert.deepEqual(sorted, ['alpha.myshopify.com', 'beta.myshopify.com']);
});

test('orders on the page and in the CSV', () => {
  const data = { rows: buildStoreRows(sources()), failed: [], loadedAt: '2026-12-16T10:00:00Z', pending: {} };
  const page = renderStoresPage(data, readFilters(params('')));
  assert.match(page, /<b>2,100<\/b><span class="tag over">Limit reached<\/span>/);
  assert.match(page, /Orders: 2,150 this month · 2,461 in the last 30 days/);
  const csv = renderStoresCsv(data, readFilters(params('show=all'))).split('\r\n');
  assert.match(csv[0], /Installed on,Orders this month,Plan monthly orders,Orders last 30 days,/);
  assert.match(csv[1], /,2026-03-02,2100,2000,2400,/);
});

test('order window: month start, 30 days back, query from the earlier', async () => {
  const { orderWindow } = await import('../../app/services/store-features.server.js');
  assert.deepEqual(orderWindow(new Date('2026-12-16T10:00:00Z')), ['2026-12-01', '2026-11-17', '2026-11-17']);
  assert.deepEqual(orderWindow(new Date('2026-12-31T23:00:00Z')), ['2026-12-01', '2026-12-02', '2026-12-01']);
});
