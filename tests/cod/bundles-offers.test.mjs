// Run with: node --import ./tests/packs/register.mjs --test tests/cod/bundles-offers.test.mjs
// COD for Packs and weight boxes sold by the separate BRIX Bundles, Packs &
// Upsells app (repo brix-bundle-packs). Its settings sit in its own $app
// metafields, which this app can't read, so it keeps a copy in the shop
// metafields brix_bundles.packs_config / combo_weight_config
// ({ v, discountId, config }). quoteCod (app/services/cod.server.js) against a
// fake Admin API: proves which price BRIX asks Shopify for, not what Shopify
// then does on a real store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteCod } from '../../app/services/cod.server.js';
import { sanitizeCodSettings } from '../../app/utils/cod.shared.js';

const BUNDLES_PACKS_DISCOUNT = 'gid://shopify/DiscountAutomaticNode/7001';
const BUNDLES_BOX_DISCOUNT = 'gid://shopify/DiscountAutomaticNode/7002';
const OWN_PACKS_DISCOUNT = 'gid://shopify/DiscountAutomaticNode/5001';

// Pack 3 (product 1): Buy 2 = 10% off, Buy 3 = ₹150 off. `version` = what the
// widget writes as _brix_pack_version.
const pack = (version, tiers) => ({ id: 3, version, productId: '1', variantId: '11', variantScope: 'all', allowedVariantIds: [], tiers });
const BUNDLES_PACKS = { version: 1, currency: 'INR', packs: { 3: pack('b1', [
  { quantity: 2, discountType: 'percentage', discountValue: 10 },
  { quantity: 3, discountType: 'fixed', discountValue: 150 },
]) } };
// The main app's own Pack 3 (another Pack, same number): Buy 2 = 20% off.
const OWN_PACKS = { version: 1, currency: 'INR', packs: { 3: pack('o1', [{ quantity: 2, discountType: 'percentage', discountValue: 20 }]) } };
// Box 12: 1 kg = 10% off (collection 900).
const BUNDLES_BOXES = { version: 1, currency: 'INR', templates: { 12: {
  id: 12, hash: 'bh1', unit: 'kg', max_grams: 3000, product_ids: [], collection_ids: ['900'],
  tiers: [{ min_grams: 1000, type: 'percentage', value: 10, label: '1 kg box: 10% off' }],
} } };

const VARIANTS = {
  'gid://shopify/ProductVariant/11': { price: 899, title: 'Cold Brew Kit', product: 'gid://shopify/Product/1' },
  'gid://shopify/ProductVariant/21': { price: 110, title: 'Novel', grams: 300, product: 'gid://shopify/Product/2', collections: ['gid://shopify/Collection/900'] },
};

/**
 * opts.bundles: { packs, boxes } copies (undefined = none), each { v, discountId, config }.
 * opts.discounts: [{ id, title, status }] app discounts in the store.
 * opts.ownPacks / opts.ownBoxes: the main app's own $app configs.
 * opts.bundlesFails: the copy can't be read.
 */
function fakeAdmin(opts = {}) {
  const calls = [];
  const discounts = opts.discounts || [];
  const nodes = discounts.map((d) => ({ id: d.id, discount: { __typename: 'DiscountAutomaticApp', title: d.title, status: d.status || 'ACTIVE' } }));
  const admin = {
    calls,
    async graphql(query, { variables } = {}) {
      const op = /(query|mutation)\s+(\w+)/.exec(query)[2];
      calls.push({ op, variables, query });
      const money = (amount) => ({ shopMoney: { amount: String(amount), currencyCode: 'INR' } });
      const round2 = (n) => Math.round(n * 100) / 100;
      let data;
      if (op === 'CodVariants') {
        data = { nodes: variables.ids.map((id) => (VARIANTS[id] ? { id, availableForSale: true, product: { id: VARIANTS[id].product, title: VARIANTS[id].title, tags: [], status: 'ACTIVE' } } : null)) };
      } else if (op === 'CodCalculate') {
        const input = variables.input;
        // A FIXED_AMOUNT line discount is read per unit.
        const priced = input.lineItems.map((li) => {
          const original = VARIANTS[li.variantId].price * li.quantity;
          const off = li.appliedDiscount ? round2(li.appliedDiscount.value * li.quantity) : 0;
          return { li, original, off };
        });
        const items = round2(priced.reduce((s, p) => s + p.original - p.off, 0));
        const lineOff = round2(priced.reduce((s, p) => s + p.off, 0));
        data = { draftOrderCalculate: { userErrors: [], calculatedDraftOrder: {
          currencyCode: 'INR', taxesIncluded: true, discountCodes: [],
          lineItems: priced.map(({ li, original, off }) => ({ name: VARIANTS[li.variantId].title, title: VARIANTS[li.variantId].title, variantTitle: 'Default Title', quantity: li.quantity, image: null,
            sku: 'SKU', variant: { id: li.variantId }, product: { id: VARIANTS[li.variantId].product }, originalTotalSet: money(original), discountedTotalSet: money(round2(original - off)) })),
          lineItemsSubtotalPrice: money(items), subtotalPriceSet: money(items), totalDiscountsSet: money(lineOff),
          totalShippingPriceSet: money(0), totalTaxSet: money(0), totalPriceSet: money(items),
        } } };
      } else if (op === 'CodPacks') {
        data = { shop: { metafield: opts.ownPacks ? { jsonValue: opts.ownPacks } : null }, discountNodes: { nodes } };
      } else if (op === 'CodComboWeight') {
        data = { shop: { metafield: opts.ownBoxes ? { jsonValue: opts.ownBoxes } : null }, discountNodes: { nodes } };
      } else if (op === 'CodBundlesOffers') {
        if (opts.bundlesFails) throw new Error('fake admin: metafield read refused');
        const copy = (key) => (opts.bundles && opts.bundles[key] ? { jsonValue: opts.bundles[key] } : null);
        data = { shop: { packs: copy('packs'), boxes: copy('boxes') }, discountNodes: { nodes: nodes.map((n) => ({ id: n.id, discount: { __typename: n.discount.__typename, status: n.discount.status } })) } };
      } else if (op === 'CodComboVariants') {
        data = { nodes: variables.ids.map((id) => (VARIANTS[id] ? {
          id, price: String(VARIANTS[id].price),
          inventoryItem: { measurement: { weight: VARIANTS[id].grams ? { value: VARIANTS[id].grams, unit: 'GRAMS' } : null } },
          product: {
            id: VARIANTS[id].product,
            ...Object.fromEntries(Object.entries(variables).filter(([k]) => /^c\d+$/.test(k)).map(([k, gid]) => [k, (VARIANTS[id].collections || []).includes(gid)])),
          },
        } : null)) };
      } else {
        throw new Error(`fake admin: unhandled op ${op}`);
      }
      return new Response(JSON.stringify({ data }));
    },
  };
  return admin;
}

const settings = sanitizeCodSettings({ enabled: true, codFeeEnabled: false, shippingFee: 0 });
const packLine = (quantity, packQuantity, version = 'b1') => ({ variantId: '11', quantity, properties: { _brix_pack_id: '3', _brix_pack_quantity: String(packQuantity), _brix_pack_group: 'g1', _brix_pack_version: version } });
const boxLine = (quantity, version = 'bh1') => ({ variantId: '21', quantity, properties: { _brix_combo_id: '12', _brix_combo_group: 'box-1', _brix_combo_version: version } });
const quote = (admin, lines, extra = {}) => quoteCod(admin, { settings, lines, surface: 'product', ...extra });

const bundlesPacks = (patch = {}) => ({ v: 1, discountId: BUNDLES_PACKS_DISCOUNT, config: BUNDLES_PACKS, ...patch });
const bundlesBoxes = (patch = {}) => ({ v: 1, discountId: BUNDLES_BOX_DISCOUNT, config: BUNDLES_BOXES, ...patch });
const bundlesDiscounts = (status = 'ACTIVE') => [
  { id: BUNDLES_PACKS_DISCOUNT, title: 'BRIX Packs', status },
  { id: BUNDLES_BOX_DISCOUNT, title: 'BRIX Combo Weight', status },
];

test('a Bundles app Pack is paid on delivery at its Pack price; its markers never reach the draft', async () => {
  const admin = fakeAdmin({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts() });
  const { quote: q, input } = await quote(admin, [packLine(2, 2)]);
  assert.equal(q.itemsTotal, 1798);
  assert.equal(q.packDiscount, 179.8);
  assert.equal(q.total, 1798 - 179.8);
  const [li] = input.lineItems;
  assert.equal(li.appliedDiscount.description, 'BRIX Pack');
  assert.deepEqual(li.customAttributes, [{ key: '_brixCod', value: 'true' }]);

  const fixed = await quote(fakeAdmin({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts() }), [packLine(3, 3)]);
  assert.equal(fixed.quote.packDiscount, 150);
});

test('no Bundles price unless its named discount is ACTIVE (paused, uninstalled, no copy, unreadable)', async () => {
  const plain = async (opts) => {
    const { quote: q, input } = await quote(fakeAdmin(opts), [packLine(2, 2)]);
    assert.equal(q.packDiscount, 0);
    assert.equal(input.lineItems[0].appliedDiscount, undefined);
  };
  await plain({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts('EXPIRED') });
  // Uninstalled: Shopify deleted its discount; the copy it left names nothing.
  await plain({ bundles: { packs: bundlesPacks() }, discounts: [] });
  await plain({ discounts: bundlesDiscounts() });
  await plain({ bundles: { packs: bundlesPacks({ discountId: null }) }, discounts: bundlesDiscounts() });
  await plain({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts(), bundlesFails: true });
});

test('the Bundles app\'s "BRIX Packs" discount never makes this app\'s own Pack settings live', async () => {
  // Same title, but the copy names it as the Bundles discount: this app's own Pack 3 (20%)
  // is not live. Only the Bundles discount runs, so the line gets the Bundles Pack 3 price,
  // as in checkout (the Function doesn't look at the version).
  const { quote: q } = await quote(fakeAdmin({ ownPacks: OWN_PACKS, bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts() }), [packLine(2, 2, 'o1')]);
  assert.equal(q.packDiscount, 179.8);
  // No copy (the Bundles app not updated yet): the title alone counts, as before.
  const old = await quote(fakeAdmin({ ownPacks: OWN_PACKS, discounts: bundlesDiscounts() }), [packLine(2, 2, 'o1')]);
  assert.equal(old.quote.packDiscount, 359.6);
  // This app's own discount active too: its own Pack prices its own lines, as before.
  const both = fakeAdmin({ ownPacks: OWN_PACKS, bundles: { packs: bundlesPacks() }, discounts: [...bundlesDiscounts(), { id: OWN_PACKS_DISCOUNT, title: 'BRIX Packs' }] });
  assert.equal((await quote(both, [packLine(2, 2, 'o1')])).quote.packDiscount, 359.6, 'own Pack 3 at version o1: 20%');
});

test('both apps numbered a Pack 3: the line\'s Pack version picks the right one', async () => {
  const opts = { ownPacks: OWN_PACKS, bundles: { packs: bundlesPacks() }, discounts: [...bundlesDiscounts(), { id: OWN_PACKS_DISCOUNT, title: 'BRIX Packs' }] };
  assert.equal((await quote(fakeAdmin(opts), [packLine(2, 2, 'b1')])).quote.packDiscount, 179.8, 'Bundles Pack 3 at version b1: 10%');
  assert.equal((await quote(fakeAdmin(opts), [packLine(2, 2, 'o1')])).quote.packDiscount, 359.6, 'own Pack 3 at version o1: 20%');
  assert.equal((await quote(fakeAdmin(opts), [packLine(2, 2, 'zz')])).quote.packDiscount, 359.6, 'no version match: this app\'s own first, as before');
});

test('a Bundles weight box gets its box price, even when this app\'s plan has no box pricing', async () => {
  const admin = fakeAdmin({ bundles: { boxes: bundlesBoxes() }, discounts: bundlesDiscounts() });
  const { quote: q, input } = await quote(admin, [boxLine(4)], { surface: 'combo', comboWeightLive: false });
  assert.equal(q.itemsTotal, 440);
  assert.equal(q.comboDiscount, 44);
  assert.deepEqual(input.lineItems[0].customAttributes, [{ key: '_brixCod', value: 'true' }]);
  assert.ok(!admin.calls.some((c) => c.op === 'CodComboWeight'), 'this app\'s own box settings are not read without its plan');

  const paused = await quote(fakeAdmin({ bundles: { boxes: bundlesBoxes() }, discounts: bundlesDiscounts('EXPIRED') }), [boxLine(4)], { surface: 'combo' });
  assert.equal(paused.quote.comboDiscount, 0);
});

test('the copy is read once per quote, and ordinary carts never read it', async () => {
  const admin = fakeAdmin({ bundles: { packs: bundlesPacks(), boxes: bundlesBoxes() }, discounts: bundlesDiscounts() });
  const { quote: q } = await quote(admin, [boxLine(4), packLine(2, 2)], { surface: 'drawer', comboWeightLive: true });
  assert.equal(q.comboDiscount, 44);
  assert.equal(q.packDiscount, 179.8);
  assert.equal(admin.calls.filter((c) => c.op === 'CodBundlesOffers').length, 1);

  const plainCart = fakeAdmin({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts() });
  await quote(plainCart, [{ variantId: '11', quantity: 1, properties: {} }]);
  assert.ok(!plainCart.calls.some((c) => c.op === 'CodBundlesOffers'));
});

test('the copy is read from the shared brix_bundles namespace', async () => {
  const admin = fakeAdmin({ bundles: { packs: bundlesPacks() }, discounts: bundlesDiscounts() });
  await quote(admin, [packLine(2, 2)]);
  const read = admin.calls.find((c) => c.op === 'CodBundlesOffers');
  assert.match(read.query, /namespace: "brix_bundles", key: "packs_config"/);
  assert.match(read.query, /namespace: "brix_bundles", key: "combo_weight_config"/);
});
