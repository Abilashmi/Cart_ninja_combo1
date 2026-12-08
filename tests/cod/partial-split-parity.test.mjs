// Partial COD's advance is worked out twice: partial-cod.shared.js partialCodSplit
// (server, admin) and brix_cod.js partialSplit (the popup and button amounts).
// Same cases through both. Run with:
// node --import ./tests/packs/register.mjs --test tests/cod/partial-split-parity.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sanitizePartialCod, partialCodSplit } from '../../app/utils/partial-cod.shared.js';
import { toForm, toSettings, formErrors } from '../../app/components/cod/codSettingsForm.js';
import { sanitizeCodSettings } from '../../app/utils/cod.shared.js';

const src = fs.readFileSync(new URL('../../extensions/cart-drawer/assets/brix_cod.js', import.meta.url), 'utf8');
const start = src.indexOf('  function partialSplit(cfg, q) {');
const end = src.indexOf('  function errorText(res) {');
assert.ok(start > 0 && end > start);
const partialSplit = new Function(`${src.slice(start, end)}; return partialSplit;`)();

// What cod_storefront.php sends: numeric ids.
const storefront = (p) => ({
  ...p,
  rules: p.rules.map((r) => ({ type: r.type, value: r.value, products: r.products.map((x) => x.id.split('/').pop()), collections: r.collections.map((x) => x.id.split('/').pop()) })),
});

const CONFIGS = [
  { mode: 'fixed', amount: 50 },
  { mode: 'percent', percent: 10, minOrder: 300, maxOrder: 9000 },
  { mode: 'charges' },
  { mode: 'fixed', amount: 50, ranges: [{ from: 0, to: 500, type: 'fixed', value: 0 }, { from: 500, to: 2000, type: 'fixed', value: 99 }, { from: 2000, to: 0, type: 'percent', value: 12.5 }] },
  { mode: 'percent', percent: 5, ranges: [{ from: 300, to: 400, type: 'percent', value: 33 }] },
  {
    mode: 'fixed', amount: 50,
    ranges: [{ from: 0, to: 0, type: 'percent', value: 8 }],
    rules: [{ type: 'fixed', value: 300, products: ['7'], collections: ['11'] }, { type: 'percent', value: 20, products: ['8'], collections: [] }],
  },
];
const TOTALS = [0, 1, 80, 299.99, 300, 399.5, 400, 499.99, 500, 1000, 1999.99, 2000, 2500.25, 8999, 9001, 20000];
const ORDERS = [null, [], ['5'], ['7'], ['8'], ['7', '8', '5'], [{ id: '5', collections: ['11'] }], [{ id: '5', collections: ['2'] }], [{ id: '8', collections: [] }]];

test('partialSplit (popup) = partialCodSplit (server) for modes, order-total rows and product rules', () => {
  let n = 0;
  for (const patch of CONFIGS) {
    const cfg = sanitizePartialCod({ enabled: true, ...patch });
    const wire = storefront(cfg);
    for (const total of TOTALS) {
      for (const order of ORDERS) {
        const q = { total, shipping: 40, codFee: 25, partialProducts: Array.isArray(order) && order.some((x) => typeof x === 'object') ? order : undefined, ids: order };
        const shared = partialCodSplit(cfg, total, 65, order);
        const store = partialSplit({ partialCod: wire }, q);
        assert.deepEqual(store, shared, `${JSON.stringify(patch)} total ${total} order ${JSON.stringify(order)}`);
        n += 1;
      }
    }
  }
  assert.ok(n > 500);
});

test('the form round-trips advance rows and rules and flags mistakes', () => {
  const s = sanitizeCodSettings({
    enabled: true,
    partialCod: { enabled: true, mode: 'fixed', amount: 50, ranges: [{ from: 0, to: 500, type: 'fixed', value: 0 }, { from: 500, to: 0, type: 'percent', value: 10 }], rules: [{ type: 'percent', value: 25, products: ['7'], collections: ['11'] }] },
  });
  const form = toForm(s);
  assert.deepEqual(form.partialRanges, [{ from: '', to: '500', type: 'fixed', value: '0' }, { from: '500', to: '', type: 'percent', value: '10' }]);
  assert.equal(form.partialRules[0].value, '25');
  const back = sanitizeCodSettings(toSettings(form), s);
  assert.deepEqual(back.partialCod.ranges, s.partialCod.ranges);
  assert.deepEqual(back.partialCod.rules, s.partialCod.rules);
  assert.equal(formErrors(form).partialRanges, undefined);
  const row = (from, to, value, type = 'fixed') => ({ from, to, type, value });
  assert.match(formErrors({ ...form, partialRanges: [row('0', '600', '50'), row('500', '', '60')] }).partialRanges, /overlap/);
  assert.match(formErrors({ ...form, partialRanges: [row('0', '500', '')] }).partialRanges, /advance/);
  assert.match(formErrors({ ...form, partialRanges: [row('0', '500', '95', 'percent')] }).partialRanges, /90%/);
  assert.match(formErrors({ ...form, partialRanges: [row('0', '', '200000')] }).partialRanges, /1,00,000/);
  assert.match(formErrors({ ...form, partialRules: [{ type: 'fixed', value: '', products: [{ id: 'x' }], collections: [] }] }).partialRules, /advance/);
  assert.match(formErrors({ ...form, partialRules: [{ type: 'fixed', value: '50', products: [], collections: [] }] }).partialRules, /at least one/);
  assert.equal(formErrors({ ...form, partialEnabled: false, partialRanges: [row('0', '600', '50'), row('500', '', '60')] }).partialRanges, undefined, 'not checked while Partial COD is off');
});
