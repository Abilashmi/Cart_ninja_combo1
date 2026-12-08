// "Pay full amount online": its rules, and the refusal when it's the only way.
// Run with: node --import ./tests/packs/register.mjs --test tests/cod/full-pay.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const { sanitizeCodSettings, fullPayFor, codRuleCollections, DEFAULT_COD_SETTINGS } = await import('../../app/utils/cod.shared.js');
const { createPartialCod } = await import('../../app/services/partial-cod.server.js');

const gid = (type, id) => `gid://shopify/${type}/${id}`;
const settings = (fullPay) => sanitizeCodSettings({ fullPay: { enabled: true, ...fullPay } });

test('off by default; saved values are cleaned and kept across later saves', () => {
  assert.equal(DEFAULT_COD_SETTINGS.fullPay.enabled, false);
  assert.deepEqual(fullPayFor(sanitizeCodSettings({}), { total: 1000 }), { offered: false, only: false });
  const s = settings({ minOrder: 500, maxOrder: 100, mode: 'nonsense', products: ['5', { id: 'bad' }], only: 1 });
  assert.equal(s.fullPay.maxOrder, 500);
  assert.equal(s.fullPay.mode, 'all');
  assert.deepEqual(s.fullPay.products.map((p) => p.id), [gid('Product', 5)]);
  assert.equal(s.fullPay.only, true);
  assert.deepEqual(sanitizeCodSettings({ enabled: true }, s).fullPay, s.fullPay);
});

test('order value range', () => {
  const s = settings({ minOrder: 500, maxOrder: 2000 });
  for (const [total, offered] of [[499, false], [500, true], [2000, true], [2001, false], [0, false]]) {
    assert.equal(fullPayFor(s, { total }).offered, offered, `total ${total}`);
  }
});

test('products: one left out takes the choice from the whole order', () => {
  const sale = { id: gid('Product', 1), collections: [gid('Collection', 9)] };
  const plain = { id: gid('Product', 2), collections: [] };
  const except = settings({ mode: 'except', collections: [gid('Collection', 9)], only: true });
  assert.deepEqual(fullPayFor(except, { total: 100, products: [plain] }), { offered: true, only: true });
  assert.deepEqual(fullPayFor(except, { total: 100, products: [plain, sale] }), { offered: false, only: false });
  const only = settings({ mode: 'only', products: [gid('Product', 1)] });
  assert.equal(fullPayFor(only, { total: 100, products: [sale] }).offered, true);
  assert.equal(fullPayFor(only, { total: 100, products: [sale, plain] }).offered, false);
  assert.equal(fullPayFor(only, { total: 100, products: [] }).offered, false);
});

test('the server asks Shopify about the picked collections on every surface', () => {
  const s = settings({ mode: 'except', collections: [gid('Collection', 9)] });
  for (const surface of ['drawer', 'product', 'combo']) assert.ok(codRuleCollections(s, surface).includes(gid('Collection', 9)), surface);
  assert.deepEqual(codRuleCollections(settings({ mode: 'all', collections: [gid('Collection', 9)] }), 'drawer'), []);
});

test('full payment only: no part payment either', async () => {
  await assert.rejects(createPartialCod({}, {
    shop: 'demo.myshopify.com', settings: { partialCod: { enabled: true, mode: 'fixed', amount: 50 } }, lines: [{ variantId: '41', quantity: 1 }],
    address: { pincode: '600001' }, surface: 'product', priceOrder: async () => ({ quote: { total: 1599, fullPay: { offered: true, only: true } } }),
  }), { code: 'full_required' });
});
