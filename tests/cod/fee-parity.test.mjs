// The COD fee is worked out in two places that must agree to the paisa: the
// shared rules (cod.shared.js codFeeOf, used by the server and the admin) and
// brix_cod.js codFeeFor (button prices on the storefront). This runs the same
// cases through both. Run with:
// node --import ./tests/packs/register.mjs --test tests/cod/fee-parity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sanitizeCodSettings, codFeeOf } from '../../app/utils/cod.shared.js';
import { formErrors, codFeeRangeError, toForm, toSettings } from '../../app/components/cod/codSettingsForm.js';

const src = fs.readFileSync(new URL('../../extensions/cart-drawer/assets/brix_cod.js', import.meta.url), 'utf8');
const start = src.indexOf('  function codFeeFor(cfg, price, ids) {');
const end = src.indexOf("  // The cart's product ids (numeric), for codFeeFor.");
assert.ok(start > 0 && end > start, 'codFeeFor found in brix_cod.js');
const codFeeFor = new Function(`${src.slice(start, end)}; return codFeeFor;`)();

// What cod_storefront.php sends: numeric ids, only while the fee is on.
const storefront = (s) => ({
  codFee: s.codFee, codFeePercent: s.codFeePercent, codFeePercentFrom: s.codFeePercentFrom,
  codFeeRanges: s.codFeeRanges,
  codFeeRules: s.codFeeRules.map((r) => ({ fee: r.fee, products: r.products.map((p) => p.id.split('/').pop()), collections: r.collections.map((c) => c.id.split('/').pop()) })),
  codFeeProducts: s.codFeeProducts.products.length ? { fee: s.codFeeProducts.fee, products: s.codFeeProducts.products.map((p) => p.id.split('/').pop()) } : null,
});

const SETTINGS = [
  { codFee: 40 },
  { codFee: 80, codFeePercent: 10, codFeePercentFrom: 1000 },
  { codFee: 25, codFeeRanges: [{ from: 0, to: 500, type: 'flat', value: 50 }, { from: 500, to: 1000, type: 'flat', value: 30 }, { from: 1000, to: 0, type: 'percent', value: 2.5 }] },
  { codFee: 25, codFeePercent: 5, codFeePercentFrom: 100, codFeeRanges: [{ from: 200, to: 300, type: 'flat', value: 0 }] },
  { codFee: 40, codFeeProducts: { fee: 15, products: ['3'] } },
  {
    codFee: 40,
    codFeeRanges: [{ from: 0, to: 0, type: 'percent', value: 3 }],
    codFeeRules: [{ fee: 90, products: ['7'], collections: ['11'] }, { fee: 10, products: ['8'], collections: [] }, { fee: 0, products: ['6'], collections: [] }],
    codFeeProducts: { fee: 70, products: ['3'] },
  },
];
const PRICES = [null, 0, 99.99, 200, 299.99, 300, 499.99, 500, 999.99, 1000, 1499.5, 2500, 12345.67];
const ORDERS = [null, [], ['5'], ['7'], ['8'], ['6'], ['3'], ['7', '8'], ['8', '5'], ['6', '5'], ['3', '4'], ['7', '3'], [{ id: '9', collections: ['11'] }], [{ id: '9', collections: ['2'] }], [{ id: '5', collections: ['11'] }, '8']];

test('codFeeFor (storefront) = codFeeOf (shared) for ranges, %, products and collections', () => {
  let n = 0;
  for (const patch of SETTINGS) {
    const s = sanitizeCodSettings({ enabled: true, codFeeEnabled: true, ...patch });
    const cfg = storefront(s);
    for (const price of PRICES) {
      for (const order of ORDERS) {
        // the shared rules take { id, collections } or ids: ids of gids vs numeric are the same product
        const shared = codFeeOf(s, price, order);
        const store = codFeeFor(cfg, price, order);
        assert.equal(store, shared, `${JSON.stringify(patch)} price ${price} order ${JSON.stringify(order)}`);
        n += 1;
      }
    }
  }
  assert.ok(n > 500);
});

test('the form: rows that overlap, are empty or break the limits are caught', () => {
  const row = (from, to, value, type = 'flat') => ({ from, to, type, value });
  assert.equal(codFeeRangeError([row('0', '500', '50'), row('500', '', '30')]), '');
  assert.equal(codFeeRangeError([row('', '500', '0'), row('500', '1000', '20', 'percent')]), '');
  assert.match(codFeeRangeError([row('0', '600', '50'), row('500', '', '30')]), /overlap/);
  assert.match(codFeeRangeError([row('0', '', '50'), row('500', '', '30')]), /overlap/, 'an "and above" row must be the last');
  assert.match(codFeeRangeError([row('500', '500', '50')]), /more than/);
  assert.match(codFeeRangeError([row('0', '500', '')]), /fee/);
  assert.match(codFeeRangeError([row('0', '500', '60', 'percent')]), /50%/);
  assert.match(codFeeRangeError([row('-1', '500', '5')]), /From/);
  const f = { ...toForm(sanitizeCodSettings({ enabled: true, codFeeEnabled: true })), codFee: '', codFeePercent: '', codFeeRanges: [], codFeeRules: [] };
  assert.ok(formErrors(f).codFee, 'a fee on with nothing to charge is refused');
  assert.equal(formErrors({ ...f, codFeeRanges: [row('0', '', '20')] }).codFee, undefined, 'a range with a fee is enough');
  assert.equal(formErrors({ ...f, codFeeRules: [{ fee: '30', products: [{ id: 'gid://shopify/Product/1' }], collections: [] }] }).codFee, undefined, 'so is a product rule');
  assert.match(formErrors({ ...f, codFee: '20', codFeeRules: [{ fee: '30', products: [], collections: [] }] }).codFeeRules, /at least one/);
  assert.match(formErrors({ ...f, codFee: '20', codFeeRules: [{ fee: '', products: [{ id: 'x' }], collections: [] }] }).codFeeRules, /fee/);
});

test('the form round-trips ranges and rules, and turns the older product group into a rule', () => {
  const s = sanitizeCodSettings({
    enabled: true, codFeeEnabled: true, codFee: 25,
    codFeeRanges: [{ from: 0, to: 500, type: 'flat', value: 0 }, { from: 500, to: 0, type: 'percent', value: 2 }],
    codFeeRules: [{ fee: 0, products: ['7'], collections: ['11'] }],
    codFeeProducts: { fee: 15, products: ['3'] },
  });
  const form = toForm(s);
  assert.deepEqual(form.codFeeRanges, [{ from: '', to: '500', type: 'flat', value: '0' }, { from: '500', to: '', type: 'percent', value: '2' }]);
  assert.equal(form.codFeeRules.length, 2, 'the older group opens as a rule');
  assert.equal(form.codFeeRules[0].fee, '0', 'a ₹0 fee is kept, not blanked');
  const back = sanitizeCodSettings(toSettings(form), s);
  assert.deepEqual(back.codFeeRanges, s.codFeeRanges);
  assert.deepEqual(back.codFeeProducts, { fee: 0, products: [] }, 'saved as rules only');
  assert.equal(back.codFeeRules.length, 2);
  for (const order of [['7'], ['3'], ['3', '9'], ['9']]) assert.equal(codFeeOf(back, 700, order), codFeeOf(s, 700, order), JSON.stringify(order));
});
