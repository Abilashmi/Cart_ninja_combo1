/* global globalThis */
// Run with: node --import ./tests/packs/register.mjs --test tests/cod/partial-cod.test.mjs
// Partial COD: the advance/balance split, the one-time code (fake Admin API),
// and finishing the order on orders/create (fake Admin API + fake DB).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';

const { partialCodSplit, sanitizePartialCod, DEFAULT_PARTIAL_COD, partialCodTagAmount } = await import('../../app/utils/partial-cod.shared.js');
const { codPriceValues, fillPriceTags, hasPriceTags } = await import('../../app/utils/price-tags.shared.js');
const { sanitizeCodSettings } = await import('../../app/utils/cod.shared.js');
const { createPartialCod, completePartialCodOrder } = await import('../../app/services/partial-cod.server.js');
const { metaPartialCodPayload, sendPartialCodMetaEvent, PARTIAL_COD_META_EVENT } = await import('../../app/services/cod-tracking.server.js');

const NOW = Date.parse('2026-11-13T10:00:00Z');
const fixedRandom = () => Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

test('split: fixed amount, percentage (rounded up), order range, never the whole order', () => {
  const on = { ...DEFAULT_PARTIAL_COD, enabled: true };
  assert.deepEqual(partialCodSplit(on, 1599), { advance: 50, balance: 1549 });
  assert.deepEqual(partialCodSplit({ ...on, mode: 'percent', percent: 10 }, 1599), { advance: 160, balance: 1439 });
  assert.deepEqual(partialCodSplit({ ...on, mode: 'percent', percent: 10 }, 2212.36), { advance: 222, balance: 1990.36 });
  assert.equal(partialCodSplit({ ...on, enabled: false }, 1599), null, 'off');
  assert.equal(partialCodSplit({ ...on, minOrder: 2000 }, 1599), null, 'below the minimum');
  assert.equal(partialCodSplit({ ...on, maxOrder: 1000 }, 1599), null, 'above the maximum');
  assert.equal(partialCodSplit({ ...on, amount: 2000 }, 1599), null, 'advance would cover the whole order');
  assert.equal(partialCodSplit(on, 0), null);
});

test('split: shipping + COD fee mode', () => {
  const on = { ...DEFAULT_PARTIAL_COD, enabled: true, mode: 'charges' };
  assert.deepEqual(partialCodSplit(on, 1698, 99), { advance: 99, balance: 1599 }, '₹60 shipping + ₹39 fee');
  assert.deepEqual(partialCodSplit(on, 1631.98, 31.98), { advance: 32, balance: 1599.98 }, 'rounded up to the rupee');
  assert.equal(partialCodSplit(on, 1599, 0), null, 'free shipping and no fee: normal COD');
  assert.equal(partialCodSplit(on, 1599), null, 'no charges given');
  assert.equal(partialCodSplit({ ...on, maxOrder: 1000 }, 1698, 99), null, 'order range still applies');
  assert.equal(sanitizePartialCod({ mode: 'charges' }).mode, 'charges');
});

test('{partial_cod_amount}: the advance for a price, with the COD fee and flat shipping', () => {
  const on = (partialCod, extra = {}) => ({ shippingFee: 0, freeShippingAbove: 0, ...extra, partialCod: { ...DEFAULT_PARTIAL_COD, enabled: true, ...partialCod } });
  assert.equal(partialCodTagAmount(on({ mode: 'fixed', amount: 50 }), 1599, 100), 50);
  assert.equal(partialCodTagAmount(on({ mode: 'percent', percent: 10 }), 1599, 100), 170, '10% of ₹1,699, rounded up');
  assert.equal(partialCodTagAmount(on({ mode: 'charges' }, { shippingFee: 60 }), 1599, 39), 99, 'shipping + COD fee');
  assert.equal(partialCodTagAmount(on({ mode: 'charges' }, { shippingFee: 60, freeShippingAbove: 999 }), 1599, 39), 39, 'free shipping above ₹999');
  assert.equal(partialCodTagAmount(on({ mode: 'charges' }, { shippingFee: 60, shippingMode: 'advanced' }), 1599, 39), 39, 'dynamic shipping not known yet');
  assert.equal(partialCodTagAmount(on({ mode: 'fixed', amount: 50, maxOrder: 1000 }), 1599, 100), 1699, 'not offered: the whole amount');
  assert.equal(partialCodTagAmount({ partialCod: { ...DEFAULT_PARTIAL_COD } }, 1599, 100), 1699, 'Partial COD off: the whole amount');
  assert.equal(partialCodTagAmount(on({}), null, 100), null);
  const fmt = (n) => `₹${n}`;
  assert.ok(hasPriceTags('Pay {partial_cod_amount} now'));
  assert.equal(fillPriceTags('Pay {partial_cod_amount} now', codPriceValues(1599, 100, on({ mode: 'fixed', amount: 50 })), fmt), 'Pay ₹50 now');
  assert.equal(fillPriceTags('Pay {{partial_cod_amount}} now', codPriceValues(1599, 100), fmt), 'Pay ₹1699 now', 'no settings = the COD price');
});

test('settings: defaults off, values clamped, part of the COD settings', () => {
  assert.equal(sanitizePartialCod(null).enabled, false);
  const s = sanitizePartialCod({ enabled: true, mode: 'percent', percent: 500, amount: -3, minOrder: 900, maxOrder: 100 });
  assert.equal(s.mode, 'percent');
  assert.equal(s.percent, 90);
  assert.equal(s.amount, 1);
  assert.equal(s.maxOrder, 900, 'max never below min');
  assert.equal(sanitizePartialCod({ mode: 'nope' }).mode, 'fixed');
  const cod = sanitizeCodSettings({ partialCod: { enabled: true, amount: 99 } });
  assert.equal(cod.partialCod.enabled, true);
  assert.equal(cod.partialCod.amount, 99);
  assert.equal(sanitizeCodSettings({}).partialCod.enabled, false);
  assert.equal(sanitizeCodSettings({}).partialCod.only, false, '"only part payment" is off by default');
  assert.equal(sanitizePartialCod({ only: 1 }).only, true);
  assert.equal(sanitizePartialCod({ amount: 60 }, { only: true }).only, true, 'kept when not sent');
});

function fakeAdmin({ prices = { 41: '1599.00' }, failOn = null } = {}) {
  const calls = [];
  return {
    calls,
    async graphql(query, { variables } = {}) {
      const op = /(query|mutation)\s+(\w+)/.exec(query)[2];
      calls.push({ op, variables });
      if (failOn && failOn(op)) return new Response(JSON.stringify({ errors: [{ message: 'boom' }] }));
      const data = {
        BrixPartialCodPrices: () => ({ nodes: variables.ids.map((id) => (prices[id.split('/').pop()] ? { id, price: prices[id.split('/').pop()] } : null)) }),
        BrixPartialCodCode: () => ({ discountCodeBasicCreate: { codeDiscountNode: { id: 'gid://shopify/DiscountCodeNode/1' }, userErrors: [] } }),
        BrixPartialCodEditBegin: () => ({ orderEditBegin: { calculatedOrder: { id: 'gid://shopify/CalculatedOrder/9' }, userErrors: [] } }),
        BrixPartialCodAddBalance: () => ({ orderEditAddCustomItem: { calculatedLineItem: { id: 'gid://shopify/CalculatedLineItem/1' }, userErrors: [] } }),
        BrixPartialCodEditCommit: () => ({ orderEditCommit: { order: { id: 'gid://shopify/Order/7' }, userErrors: [] } }),
        BrixPartialCodTags: () => ({ tagsAdd: { node: { id: 'gid://shopify/Order/7' }, userErrors: [] } }),
        CleanupExpired: () => ({ codeDiscountNodes: { nodes: [] } }),
      }[op];
      return new Response(JSON.stringify({ data: data ? data() : {} }));
    },
  };
}

// A tiny stand-in for the MySQL table (only the statements partial-cod.server.js runs).
function fakeDb() {
  const rows = new Map();
  return {
    rows,
    async execute(sql, params = []) {
      if (/^CREATE TABLE/.test(sql.trim())) return [{}];
      if (/^ALTER TABLE partial_cod_orders/.test(sql.trim())) return [{}];
      if (/^INSERT INTO partial_cod_orders/.test(sql)) {
        const [code, shop, expected, advance, currency, customerName = null, pincode = null, surface = null, trackJson = null] = params;
        rows.set(code, { code, shop, expected_total: String(expected), advance: String(advance), currency, status: 'created', customer_name: customerName, pincode, surface, track_json: trackJson, created_ts: 1763100000 });
        return [{ affectedRows: 1 }];
      }
      if (/UNIX_TIMESTAMP\(created_at\)/.test(sql)) {
        const [shop] = params;
        return [[...rows.values()].filter((r) => r.shop === shop && r.order_id && ['processing', 'done', 'failed'].includes(r.status))];
      }
      if (/^SELECT code/.test(sql)) {
        const [shop, ...codes] = params;
        return [[...rows.values()].filter((r) => r.shop === shop && codes.includes(r.code)).slice(0, 1)];
      }
      if (/SET status = 'processing'/.test(sql)) {
        const [orderId, name, code, shop] = params;
        const r = rows.get(code);
        if (!r || r.shop !== shop || r.status !== 'created') return [{ affectedRows: 0 }];
        Object.assign(r, { status: 'processing', order_id: orderId, order_name: name });
        return [{ affectedRows: 1 }];
      }
      if (/SET status = 'done'/.test(sql)) {
        const [paid, added, code] = params;
        Object.assign(rows.get(code), { status: 'done', paid, balance_added: added });
        return [{ affectedRows: 1 }];
      }
      if (/SET status = 'failed'/.test(sql)) {
        const [paid, error, code] = params;
        Object.assign(rows.get(code), { status: 'failed', paid, error, ...(/track_json = NULL/.test(sql) ? { track_json: null } : {}) });
        return [{ affectedRows: 1 }];
      }
      if (/SET meta_status = \?, track_json = NULL/.test(sql)) {
        const [status, code] = params;
        Object.assign(rows.get(code), { meta_status: status, track_json: null });
        return [{ affectedRows: 1 }];
      }
      if (/SET track_json = NULL WHERE shop = \? AND status = 'created'/.test(sql)) return [{ affectedRows: 0 }];
      throw new Error(`fakeDb: unexpected SQL ${sql.slice(0, 60)}`);
    },
  };
}

const SETTINGS = { partialCod: { ...DEFAULT_PARTIAL_COD, enabled: true, amount: 50 } };
const ADDRESS = { name: 'Asha K', address1: '1 MG Road', city: 'Chennai', state: 'Tamil Nadu', pincode: '600001' };
// What the COD popup priced: Buy 2 at ₹1,599 with a ₹500 Pack saving, free shipping, no fee.
const quoteOf = (total) => async () => ({ quote: { total, currency: 'INR' } });

test('code: worth the items\' Shopify price minus the advance; order total remembered', async () => {
  const admin = fakeAdmin();
  const db = fakeDb();
  const result = await createPartialCod(admin, {
    shop: 'demo.myshopify.com', settings: SETTINGS, lines: [{ variantId: '41', quantity: 2, properties: { _brix_pack_id: '7' } }],
    address: ADDRESS, surface: 'product', db, now: NOW, random: fixedRandom, priceOrder: quoteOf(2698),
  });
  assert.equal(result.code, 'PCABCDEFGHJK');
  assert.equal(result.advance, 50);
  assert.equal(result.balance, 2648);
  assert.equal(result.total, 2698);
  const input = admin.calls.find((c) => c.op === 'BrixPartialCodCode').variables.input;
  // 2 × ₹1,599 = ₹3,198 at Shopify price; checkout charges ₹50.
  assert.deepEqual(input.customerGets.value, { discountAmount: { amount: '3148.00', appliesOnEachItem: false } });
  assert.deepEqual(input.minimumRequirement, { subtotal: { greaterThanOrEqualToSubtotal: '3198.00' } });
  assert.deepEqual(input.customerGets.items.products.productVariantsToAdd, ['gid://shopify/ProductVariant/41']);
  assert.equal(input.usageLimit, 1);
  assert.equal(input.endsAt, new Date(NOW + 2 * 60 * 60 * 1000).toISOString());
  assert.deepEqual(input.combinesWith, { productDiscounts: false, orderDiscounts: false, shippingDiscounts: true });
  assert.equal(db.rows.get('PCABCDEFGHJK').expected_total, '2698');
  assert.deepEqual([db.rows.get('PCABCDEFGHJK').customer_name, db.rows.get('PCABCDEFGHJK').pincode, db.rows.get('PCABCDEFGHJK').surface], ['Asha K', '600001', 'product'], 'who and where, for the COD dashboard');
});

test('code: shipping + COD fee mode takes the advance from the priced order', async () => {
  const admin = fakeAdmin();
  const db = fakeDb();
  const result = await createPartialCod(admin, {
    shop: 'demo.myshopify.com', settings: { partialCod: { ...SETTINGS.partialCod, mode: 'charges' } },
    lines: [{ variantId: '41', quantity: 1 }], address: ADDRESS, surface: 'product', db, now: NOW, random: fixedRandom,
    priceOrder: async () => ({ quote: { total: 1698, shipping: 60, codFee: 39, currency: 'INR' } }),
  });
  assert.equal(result.advance, 99);
  assert.equal(result.balance, 1599);
  const input = admin.calls.find((c) => c.op === 'BrixPartialCodCode').variables.input;
  assert.deepEqual(input.customerGets.value, { discountAmount: { amount: '1500.00', appliesOnEachItem: false } }, '₹1,599 item, ₹99 left to pay online');
  await assert.rejects(createPartialCod(fakeAdmin(), {
    shop: 'demo.myshopify.com', settings: { partialCod: { ...SETTINGS.partialCod, mode: 'charges' } },
    lines: [{ variantId: '41', quantity: 1 }], address: ADDRESS, surface: 'product', db: fakeDb(), now: NOW, random: fixedRandom,
    priceOrder: async () => ({ quote: { total: 1599, shipping: 0, codFee: 0, currency: 'INR' } }),
  }), { code: 'partial_unavailable' }, 'no charges = no part payment');
});

test('code: refused when Partial COD is off for this total or an item is gone', async () => {
  const base = { shop: 'demo.myshopify.com', lines: [{ variantId: '41', quantity: 1 }], address: ADDRESS, surface: 'product', db: fakeDb(), now: NOW, random: fixedRandom };
  await assert.rejects(createPartialCod(fakeAdmin(), { ...base, settings: { partialCod: { ...SETTINGS.partialCod, minOrder: 5000 } }, priceOrder: quoteOf(1599) }), { code: 'partial_unavailable' });
  await assert.rejects(createPartialCod(fakeAdmin({ prices: {} }), { ...base, settings: SETTINGS, priceOrder: quoteOf(1599) }), { code: 'invalid_items' });
});

const ORDER = { id: 7, admin_graphql_api_id: 'gid://shopify/Order/7', name: '#1042', currency: 'INR', current_total_price: '50.00', discount_codes: [{ code: 'PCABCDEFGHJK', amount: '3148.00' }] };

async function codeInDb(total = 2698) {
  const db = fakeDb();
  await createPartialCod(fakeAdmin(), {
    shop: 'demo.myshopify.com', settings: SETTINGS, lines: [{ variantId: '41', quantity: 2 }], address: ADDRESS, surface: 'product',
    db, now: NOW, random: fixedRandom, priceOrder: quoteOf(total),
  });
  return db;
}

test('order: the balance goes back on as an untaxed line, tagged, once', async () => {
  const db = await codeInDb();
  const admin = fakeAdmin();
  const result = await completePartialCodOrder('demo.myshopify.com', ORDER, { getAdmin: async () => admin, db, retries: [] });
  assert.deepEqual(result, { handled: true, balance: 2648, paid: 50 });
  const add = admin.calls.find((c) => c.op === 'BrixPartialCodAddBalance').variables;
  assert.equal(add.title, 'Balance payable on delivery');
  assert.deepEqual(add.price, { amount: '2648.00', currencyCode: 'INR' });
  assert.match(admin.calls.find((c) => c.op === 'BrixPartialCodEditCommit').variables.staffNote, /advance ₹50 paid online, ₹2,648 to collect on delivery/);
  assert.deepEqual(admin.calls.find((c) => c.op === 'BrixPartialCodTags').variables.tags, ['partial-cod', 'BRIX-COD']);
  assert.equal(db.rows.get('PCABCDEFGHJK').status, 'done');
  // orders/create again: nothing happens twice.
  const again = await completePartialCodOrder('demo.myshopify.com', ORDER, { getAdmin: async () => admin, db, retries: [] });
  assert.equal(again.skipped, 'already_handled');
  assert.equal(admin.calls.filter((c) => c.op === 'BrixPartialCodAddBalance').length, 1);
});

test('order: shipping Shopify charged comes off the balance; the order total stays what the popup showed', async () => {
  const db = await codeInDb();
  const admin = fakeAdmin();
  const result = await completePartialCodOrder('demo.myshopify.com', { ...ORDER, current_total_price: '99.00' }, { getAdmin: async () => admin, db, retries: [] });
  assert.equal(result.balance, 2599); // 50 advance + 49 shipping paid, 2698 in all
});

test('order: other orders are left alone; a failure retries, then tags partial-cod-check', async () => {
  const db = await codeInDb();
  assert.deepEqual(await completePartialCodOrder('demo.myshopify.com', { ...ORDER, discount_codes: [{ code: 'SAVE10' }] }, { getAdmin: async () => fakeAdmin(), db }), { handled: false });
  assert.deepEqual(await completePartialCodOrder('other.myshopify.com', ORDER, { getAdmin: async () => fakeAdmin(), db }), { handled: false });

  const admin = fakeAdmin({ failOn: (op) => op === 'BrixPartialCodEditBegin' });
  const waits = [];
  const result = await completePartialCodOrder('demo.myshopify.com', ORDER, { getAdmin: async () => admin, db, retries: [1, 2], wait: async (ms) => { waits.push(ms); } });
  assert.equal(result.failed, true);
  assert.deepEqual(waits, [1, 2]);
  assert.equal(admin.calls.filter((c) => c.op === 'BrixPartialCodEditBegin').length, 3);
  assert.deepEqual(admin.calls.find((c) => c.op === 'BrixPartialCodTags').variables.tags, ['partial-cod', 'BRIX-COD', 'partial-cod-check']);
  assert.equal(db.rows.get('PCABCDEFGHJK').status, 'failed');
});

test('COD dashboard: Partial COD orders listed with what was paid and what is left to collect', async () => {
  const { loadPartialCodOrders } = await import('../../app/services/partial-cod.server.js');
  const { summarizeCodOrders } = await import('../../app/services/cod.server.js');
  const db = fakeDb();
  db.rows.set('PCAAAAAAAAAA', { code: 'PCAAAAAAAAAA', shop: 'demo.myshopify.com', expected_total: '736.00', advance: '138.00', currency: 'INR', status: 'done', order_id: 'gid://shopify/Order/9001', order_name: '#1101', paid: '138.00', balance_added: '598.00', customer_name: 'Asha K', pincode: '600001', surface: 'product', created_ts: 1763100000 });
  db.rows.set('PCBBBBBBBBBB', { code: 'PCBBBBBBBBBB', shop: 'demo.myshopify.com', expected_total: '500.00', advance: '50.00', currency: 'INR', status: 'done', order_id: 'gid://shopify/Order/9002', order_name: '#1102', paid: '50.00', balance_added: '450.00', customer_name: null, pincode: null, surface: null, created_ts: 1763000000 });
  db.rows.set('PCCCCCCCCCCC', { code: 'PCCCCCCCCCCC', shop: 'demo.myshopify.com', expected_total: '300.00', advance: '30.00', currency: 'INR', status: 'created' });
  const admin = { calls: [], async graphql(query, { variables }) {
    this.calls.push(variables);
    return { json: async () => ({ data: { nodes: [
      { id: 'gid://shopify/Order/9001', displayFinancialStatus: 'PARTIALLY_PAID', displayFulfillmentStatus: 'UNFULFILLED', cancelledAt: null, currentTotalPriceSet: { shopMoney: { amount: '736.0' } }, totalOutstandingSet: { shopMoney: { amount: '598.0' } } },
      { id: 'gid://shopify/Order/9002', displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'FULFILLED', cancelledAt: null, currentTotalPriceSet: { shopMoney: { amount: '500.0' } }, totalOutstandingSet: { shopMoney: { amount: '0.0' } } },
    ] } }) };
  } };
  const orders = await loadPartialCodOrders(admin, 'demo.myshopify.com', {}, { db });
  assert.deepEqual(orders.map((o) => [o.orderName, o.status, o.total, o.partial.advance, o.partial.balance, o.customer, o.source]),
    [['#1101', 'pending', 736, 138, 598, 'Asha K', 'product'], ['#1102', 'paid', 500, 50, 0, 'Shopper', null]], 'started-but-unpaid codes are left out');
  const stats = summarizeCodOrders(orders);
  assert.equal(stats.count, 2);
  assert.equal(stats.partialCount, 2);
  assert.equal(stats.toCollect, 598, 'only the balance is still to collect');
  assert.equal(stats.collected, 500);
});

/* ───────────── Meta: the order's full value (cod-tracking.server.js) ───────────── */

const TRACK = { fbp: 'fb.1.1763100000000.123456789', fbc: 'fb.1.1763100000000.AbCdEf', consent: { analytics: true, marketing: true }, pageUrl: 'https://shop.test/products/pendant' };
const META_SETTINGS = { ...SETTINGS, tracking: { metaPixelId: '123456789012345', metaContentId: 'shopify' } };
const FULL_ORDER = {
  ...ORDER, email: 'Asha@Example.com',
  shipping_address: { first_name: 'Asha', last_name: 'K', city: 'Chennai', province: 'Tamil Nadu', zip: '600001', phone: '+91 98765 43210' },
  line_items: [{ product_id: 1, variant_id: 41, quantity: 2, price: '1599.00', sku: 'PEN-1' }],
};

async function codeWithTrack(track = TRACK, settings = META_SETTINGS) {
  const db = fakeDb();
  await createPartialCod(fakeAdmin(), {
    shop: 'demo.myshopify.com', settings, lines: [{ variantId: '41', quantity: 2 }], address: ADDRESS, surface: 'product',
    db, now: NOW, random: fixedRandom, priceOrder: quoteOf(2698), track, clientIp: '203.0.113.9', userAgent: 'Mozilla/5.0 Test',
  });
  return db;
}

test('meta: the popup\'s context is kept only with a pixel and marketing consent', async () => {
  const saved = JSON.parse((await codeWithTrack()).rows.get('PCABCDEFGHJK').track_json);
  assert.equal(saved.track.fbp, TRACK.fbp);
  assert.equal(saved.track.consent.marketing, true);
  assert.equal(saved.clientIp, '203.0.113.9');
  assert.equal(saved.userAgent, 'Mozilla/5.0 Test');
  assert.equal((await codeWithTrack({ ...TRACK, consent: { analytics: true, marketing: false } })).rows.get('PCABCDEFGHJK').track_json, null, 'no marketing consent');
  assert.equal((await codeWithTrack(TRACK, SETTINGS)).rows.get('PCABCDEFGHJK').track_json, null, 'no Meta pixel');
  assert.equal((await codeWithTrack(null)).rows.get('PCABCDEFGHJK').track_json, null, 'an older popup sends none');
});

test('meta: once the balance is on, the full value goes to Meta and the context is cleared', async () => {
  const db = await codeWithTrack();
  const sent = [];
  const result = await completePartialCodOrder('demo.myshopify.com', FULL_ORDER, {
    getAdmin: async () => fakeAdmin(), db, retries: [],
    trackOrder: async (args) => { sent.push(args); await db.execute('UPDATE partial_cod_orders SET meta_status = ?, track_json = NULL WHERE code = ? AND shop = ?', ['sent', args.row.code, args.shop]); return 'sent'; },
  });
  assert.equal(result.meta, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].value, 2698, 'advance ₹50 + balance ₹2,648');
  assert.equal(sent[0].advance, 50);
  assert.equal(db.rows.get('PCABCDEFGHJK').track_json, null);
  // orders/create again: nothing sent twice.
  await completePartialCodOrder('demo.myshopify.com', FULL_ORDER, { getAdmin: async () => fakeAdmin(), db, retries: [], trackOrder: async () => { sent.push('again'); return 'sent'; } });
  assert.equal(sent.length, 1);
});

test('meta: nothing sent when the balance could not be added, or nothing was saved', async () => {
  const db = await codeWithTrack();
  const sent = [];
  const failing = fakeAdmin({ failOn: (op) => op === 'BrixPartialCodEditBegin' });
  const result = await completePartialCodOrder('demo.myshopify.com', FULL_ORDER, { getAdmin: async () => failing, db, retries: [], trackOrder: async () => { sent.push(1); return 'sent'; } });
  assert.equal(result.failed, true);
  assert.equal(sent.length, 0);
  assert.equal(db.rows.get('PCABCDEFGHJK').track_json, null, 'context cleared on failure');

  const plain = await codeInDb();
  const ok = await completePartialCodOrder('demo.myshopify.com', FULL_ORDER, { getAdmin: async () => fakeAdmin(), db: plain, retries: [], trackOrder: async () => { sent.push(1); return 'sent'; } });
  assert.equal(ok.meta, undefined);
  assert.equal(sent.length, 0, 'no saved context = no consent known = nothing sent');
});

test('meta: payload = custom PartialCodOrder event by default, Purchase only when the merchant says so', () => {
  const saved = { track: TRACK, clientIp: '203.0.113.9', userAgent: 'Mozilla/5.0 Test' };
  const body = metaPartialCodPayload({ settings: META_SETTINGS, secrets: { metaTestCode: 'TEST1' }, order: FULL_ORDER, value: 2698, advance: 50, currency: 'INR', saved, now: NOW });
  const e = body.data[0];
  assert.equal(e.event_name, PARTIAL_COD_META_EVENT);
  assert.equal(e.event_name, 'PartialCodOrder');
  assert.equal(e.event_id, 'brixpcod_7', 'its own id: never merged with, or mistaken for, the COD Purchase');
  assert.equal(e.action_source, 'website');
  assert.equal(e.event_source_url, TRACK.pageUrl);
  assert.equal(e.custom_data.value, 2698);
  assert.equal(e.custom_data.advance_paid, 50);
  assert.equal(e.custom_data.order_id, '#1042');
  assert.deepEqual(e.custom_data.content_ids, ['shopify_IN_1_41']);
  assert.deepEqual(e.custom_data.contents, [{ id: 'shopify_IN_1_41', quantity: 2, item_price: 1599 }]);
  assert.equal(e.custom_data.num_items, 2);
  assert.equal(e.user_data.fbp, TRACK.fbp);
  assert.equal(e.user_data.fbc, TRACK.fbc);
  assert.equal(e.user_data.client_ip_address, '203.0.113.9');
  assert.equal(e.user_data.client_user_agent, 'Mozilla/5.0 Test');
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
  assert.deepEqual(e.user_data.ph, [sha('919876543210')], 'phone hashed as 91 + 10 digits');
  assert.deepEqual(e.user_data.em, [sha('asha@example.com')], 'email lower-cased and hashed');
  assert.deepEqual(e.user_data.zp, [sha('600001')]);
  assert.deepEqual(e.user_data.st, [sha('tn')]);
  assert.equal(body.test_event_code, 'TEST1');
  const asPurchase = metaPartialCodPayload({ settings: { tracking: { ...META_SETTINGS.tracking, partialCodPurchase: true } }, order: FULL_ORDER, value: 2698, advance: 50, currency: 'INR', saved, now: NOW });
  assert.equal(asPurchase.data[0].event_name, 'Purchase');
  assert.equal(asPurchase.test_event_code, undefined);
});

test('meta: send only with a pixel, a token and marketing consent; posts to the pixel\'s events', async () => {
  const saved = { track: TRACK, clientIp: null, userAgent: null };
  const args = { settings: META_SETTINGS, secrets: { metaCapiToken: 'EAAtoken' }, order: FULL_ORDER, value: 2698, advance: 50, currency: 'INR', saved, now: NOW };
  assert.equal(await sendPartialCodMetaEvent({ ...args, secrets: {} }), 'off');
  assert.equal(await sendPartialCodMetaEvent({ ...args, settings: SETTINGS }), 'off');
  assert.equal(await sendPartialCodMetaEvent({ ...args, saved: { track: { ...TRACK, consent: { marketing: false } } } }), 'no_consent');
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ events_received: 1 }), { status: 200 }); };
  try {
    assert.equal(await sendPartialCodMetaEvent(args), 'sent');
  } finally { globalThis.fetch = realFetch; }
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/123456789012345\/events\?access_token=EAAtoken$/);
  assert.equal(calls[0].body.data[0].event_name, 'PartialCodOrder');
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'bad token' } }), { status: 400 });
  try {
    assert.equal(await sendPartialCodMetaEvent(args), 'rejected');
  } finally { globalThis.fetch = realFetch; }
});

test('settings: "Send Partial COD orders to Meta as Purchase" is off by default', () => {
  assert.equal(sanitizeCodSettings({}).tracking.partialCodPurchase, false);
  assert.equal(sanitizeCodSettings({}, sanitizeCodSettings({})).tracking.partialCodPurchase, false);
  assert.equal(sanitizeCodSettings({ tracking: { partialCodPurchase: true } }).tracking.partialCodPurchase, true);
  assert.equal(sanitizeCodSettings({ tracking: { partialCodPurchase: 'yes' } }).tracking.partialCodPurchase, false);
});
