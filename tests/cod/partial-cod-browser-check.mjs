/* eslint-env node */
// Browser check for Partial COD in the storefront COD popup (extensions/cart-drawer/assets/brix_cod.js).
// Run with: node tests/cod/partial-cod-browser-check.mjs
// The real script in a blank product page, every network call mocked: walks
// the popup to its review step, picks Part payment and checks the hand-off to
// Shopify checkout (the cart link with the one-time code, the address filled
// in and the _brix_partial_cod attribute).
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCRIPT = fs.readFileSync(path.resolve('extensions/cart-drawer/assets/brix_cod.js'), 'utf8');
const PHP = 'https://php.test';
const baseConfig = {
  success: true, enabled: true, surfaces: { drawer: true, product: true, combo: true }, otpRequired: false,
  minOrder: 0, maxOrder: 0, codFee: 0, showCodFee: true, shippingFee: 0, freeShippingAbove: 0, blockedPincodes: [],
  excludedProductTags: [], allowCoupons: false, prepaidNudgeText: '',
  buttons: { drawerText: 'Cash on Delivery', productText: 'Buy with Cash on Delivery', bg: '#0d6b4c', color: '#ffffff' },
  tracking: { ga4Id: '', metaPixelId: '', metaContentId: 'shopify', dataLayer: false },
};
const quote = {
  currency: 'INR', lines: [{ title: 'Krishna Pendant', variantTitle: '', quantity: 2, image: null, originalTotal: 3198, total: 2698, unitPrice: 1349, variantId: '11', productId: '1', sku: null }],
  itemsTotal: 3198, subtotal: 2698, discounts: 0, packDiscount: 500, shipping: 0, codFee: 0, tax: 0, taxesIncluded: true, total: 2698, coupon: null,
};

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const browser = await chromium.launch();

async function run({ partialCod, partialAnswer, quoteFor = quote, configExtra = {}, track = false, refuse = null }) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const posted = [];
  // Tracking: the theme's own gtag / fbq, recorded in Node (the page leaves for checkout).
  const tracked = [];
  if (track) {
    await page.exposeFunction('__rec', (tag, args) => { tracked.push({ tag, args }); });
    await page.addInitScript(() => {
      window.gtag = function () { window.__rec('ga', [].slice.call(arguments)); };
      window.fbq = function () { window.__rec('fb', [].slice.call(arguments)); };
      window.fbq.getState = function () { return { pixels: [{ id: '123456789012345' }] }; };
    });
  }
  let checkoutUrl = null;
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const body = route.request().postData() ? JSON.parse(route.request().postData()) : null;
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.origin === 'https://shop.test' && url.pathname === '/') {
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body><main>
        <form action="/cart/add" id="product-form"><input type="hidden" name="id" value="11"><input name="quantity" value="2"><input name="properties[_brix_pack_id]" value="7"><button type="submit" name="add">Add to cart</button></form>
        </main><script>window.Shopify={shop:'demo.myshopify.com',routes:{root:'/'}};window.ShopifyAnalytics={meta:{page:{pageType:'product'}}};</script>
        <script src="https://cdn.test/brix_cod.js" data-php="${PHP}" data-shop="demo.myshopify.com" data-currency="INR"></script></body></html>` });
    }
    if (url.origin === 'https://shop.test' && url.pathname.startsWith('/cart/')) { checkoutUrl = url; return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Shopify checkout</title><h1>Shopify checkout</h1>' }); }
    if (url.href === 'https://cdn.test/brix_cod.js') return route.fulfill({ contentType: 'application/javascript', body: SCRIPT });
    if (url.pathname.startsWith('/products/')) return json({ tags: [] });
    if (url.origin === PHP && url.pathname === '/cod_storefront.php') {
      if (url.searchParams.get('action') === 'config') return json({ ...baseConfig, ...configExtra, partialCod });
      const pin = url.searchParams.get('pin');
      return json({ success: true, pincode: pin, found: true, city: 'Chennai', state: 'Tamil Nadu', blocked: false });
    }
    if (url.origin === PHP && url.pathname === '/cod_checkout.php') {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST' } });
      posted.push(body);
      if (body.endpoint === 'quote') return refuse ? json({ success: false, ...refuse }, 422) : json({ success: true, quote: quoteFor });
      if (body.endpoint === 'partial-cod') return partialAnswer.ok ? json({ success: true, ...partialAnswer.body }) : json({ success: false, ...partialAnswer.body }, 422);
      if (body.endpoint === 'order') return json({ success: true, order: { orderName: '#1047', orderId: 'gid://shopify/Order/1047', total: 2698, currency: 'INR', statusPageUrl: null } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://shop.test/');
  const productBtn = page.locator('[data-brix-cod-slot] [data-brix-cod-btn]');
  await productBtn.waitFor({ timeout: 5000 });
  await productBtn.click();
  const sheet = page.locator('[data-brix-cod-sheet]');
  const inSheet = (sel) => sheet.locator(sel);
  if (refuse) {
    await inSheet('.fail').waitFor({ timeout: 8000 });
    return { page, inSheet, posted, errors, tracked, getCheckout: () => checkoutUrl };
  }
  await inSheet('#cod-name').waitFor();
  await inSheet('[name="phone"]').fill('98765 43210'); // no OTP: the phone is on the address step
  await inSheet('#cod-name').fill('Asha Kumar');
  await inSheet('#cod-a1').fill('12, Temple Street, Mylapore');
  await inSheet('#cod-pin').fill('600004');
  await page.waitForFunction(() => document.querySelector('[data-brix-cod-sheet]').shadowRoot.querySelector('#cod-city').value === 'Chennai');
  await inSheet('button[type="submit"]').click();
  try { await inSheet('.rows').waitFor({ timeout: 8000 }); } catch (e) {
    console.log('DEBUG view text:', (await inSheet('.sh').textContent()).replace(/\s+/g, ' ').slice(0, 600), '| posted:', JSON.stringify(posted.map((p) => p.endpoint)));
    throw e;
  }
  await page.waitForTimeout(250);
  return { page, inSheet, posted, errors, tracked, getCheckout: () => checkoutUrl };
}

// 1) Partial COD on: two choices, COD picked first; Part payment changes the rows and the button; hands off to Shopify checkout.
{
  const { page, inSheet, posted, errors, getCheckout } = await run({
    partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0 },
    partialAnswer: { ok: true, body: { code: 'PCTESTCODE01', advance: 50, balance: 2648, total: 2698, currency: 'INR' } },
  });
  const choices = inSheet('button.pay[data-act="pay-mode"]');
  check('review: Cash on Delivery and Part payment offered as two choices', (await choices.count()) === 2);
  check('review: Cash on Delivery is picked first, button places the COD order', (await inSheet('button.pay[data-mode="cod"]').getAttribute('aria-pressed')) === 'true' && (await inSheet('button[type="submit"]').textContent()).includes('Place COD order'));
  check('review: Part payment card shows the split', (await inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹50') && (await inSheet('button.pay[data-mode="partial"]').textContent()).includes('2,648'));
  await inSheet('button.pay[data-mode="partial"]').click();
  await page.waitForTimeout(150);
  const rows = await inSheet('.rows').textContent();
  check('partial: rows show Total ₹2,698, Pay now ₹50 and Pay on delivery ₹2,648 (once)', /Total\s*₹2,698/.test(rows) && /Pay now\s*₹50/.test(rows) && /Pay on delivery\s*₹2,648/.test(rows) && rows.split('Pay on delivery').length === 2, rows.replace(/\s+/g, ' ').slice(-90));
  check('partial: button reads "Pay ₹50 now" and the note explains the rest', /^Pay ₹50(\.00)? now$/.test((await inSheet('button[type="submit"]').textContent()).trim()) && /Keep ₹2,648(\.00)? ready at delivery/.test(await inSheet('.bd').textContent()));
  await page.screenshot({ path: '/tmp/brix-partial-cod-review.png' });
  await inSheet('[name="policy"]').check();
  await inSheet('button[type="submit"]').click();
  await page.waitForURL(/\/cart\//, { timeout: 5000 });
  const req = posted.find((p) => p.endpoint === 'partial-cod');
  check('partial: asks the server for the code with the items and address (no amounts)', Boolean(req) && req.items[0].variantId === '11' && req.items[0].quantity === 2 && req.items[0].properties._brix_pack_id === '7' && req.address.pincode === '600004' && !('advance' in req) && !('total' in req));
  check('partial: no COD order placed', !posted.some((p) => p.endpoint === 'order'));
  check('partial: sends the Meta context (consent, page) for the full-value event', req && req.track && req.track.consent && req.track.consent.marketing === true && /^https:\/\/shop\.test\//.test(req.track.pageUrl), JSON.stringify(req && req.track));
  const url = getCheckout();
  const q = url ? url.searchParams : new URLSearchParams();
  check('checkout: a cart link for exactly these items', url && url.pathname === '/cart/11:2', url && url.pathname);
  check('checkout: the one-time code and the Partial COD attribute', q.get('discount') === 'PCTESTCODE01' && q.get('attributes[_brix_partial_cod]') === '50');
  check('checkout: the shopper\'s address filled in', q.get('checkout[shipping_address][first_name]') === 'Asha' && q.get('checkout[shipping_address][last_name]') === 'Kumar' && q.get('checkout[shipping_address][zip]') === '600004' && q.get('checkout[shipping_address][city]') === 'Chennai' && q.get('checkout[shipping_address][country]') === 'IN' && q.get('checkout[shipping_address][phone]') === '+919876543210');
  check('no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// 1c) Advance by order total and by product: the popup shows the same advance the server works out.
{
  const ok = { ok: true, body: {} };
  const rows = [{ from: 0, to: 2000, type: 'fixed', value: 99 }, { from: 2000, to: 0, type: 'percent', value: 10 }];
  let r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: rows, rules: [] }, partialAnswer: ok });
  check('order-total rows: a ₹2,698 order is in "₹2,000 and above" → 10% = ₹270', (await r.inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹270'));
  await r.page.close();
  r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: [{ from: 0, to: 5000, type: 'fixed', value: 99 }], rules: [] }, partialAnswer: ok });
  check('order-total rows: a flat ₹99 row', (await r.inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹99'));
  await r.page.close();
  r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: [{ from: 0, to: 5000, type: 'fixed', value: 0 }], rules: [] }, partialAnswer: ok });
  check('order-total rows: a ₹0 row = no part payment, normal COD only', (await r.inSheet('button.pay[data-act="pay-mode"]').count()) === 0);
  await r.page.close();
  const withProducts = { ...quote, partialProducts: [{ id: '1', collections: ['31'] }] };
  r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: [], rules: [{ type: 'fixed', value: 400, products: ['1'], collections: [] }] }, partialAnswer: ok, quoteFor: withProducts });
  check('product rule: this product asks for ₹400, not ₹50', (await r.inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹400'));
  await r.page.close();
  r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: [], rules: [{ type: 'percent', value: 20, products: [], collections: ['31'] }] }, partialAnswer: ok, quoteFor: withProducts });
  check('collection rule: 20% of ₹2,698 = ₹540', (await r.inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹540'));
  await r.page.close();
  r = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, ranges: [], rules: [{ type: 'fixed', value: 400, products: ['9'], collections: ['32'] }] }, partialAnswer: ok, quoteFor: withProducts });
  check('a rule for other products: the normal ₹50', (await r.inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹50'));
  await r.page.close();
}

// 2) The server refuses (e.g. the order changed): the reason shows, the popup stays, COD still works.
{
  const { page, inSheet, errors, getCheckout } = await run({
    partialCod: { mode: 'percent', amount: 50, percent: 10, minOrder: 0, maxOrder: 0 },
    partialAnswer: { ok: false, body: { code: 'partial_unavailable', error: 'Part payment is not available for this order. Please choose Cash on Delivery or pay online.' } },
  });
  check('percent: 10% of ₹2,698 rounds up to ₹270', (await inSheet('button.pay[data-mode="partial"]').textContent()).includes('₹270'));
  await inSheet('button.pay[data-mode="partial"]').click();
  await inSheet('[name="policy"]').check();
  await inSheet('button[type="submit"]').click();
  await inSheet('[data-err] .n.er').waitFor();
  check('refused: the reason shows and the shopper stays on the review step', (await inSheet('[data-err]').textContent()).includes('Part payment is not available') && !getCheckout());
  await inSheet('button.pay[data-mode="cod"]').click();
  check('refused: switching back to Cash on Delivery offers the COD order again', (await inSheet('button[type="submit"]').textContent()).includes('Place COD order'));
  check('no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// 2b) "Only offer part payment": one Part payment card, no full COD; outside the range, normal COD.
{
  const { page, inSheet, errors, getCheckout } = await run({
    partialCod: { mode: 'fixed', amount: 400, percent: 10, minOrder: 0, maxOrder: 0, only: true },
    partialAnswer: { ok: true, body: { code: 'PCTESTCODE02', advance: 400, balance: 2298, total: 2698, currency: 'INR' } },
  });
  check('only: no Cash on Delivery choice, one Part payment card', (await inSheet('button.pay').count()) === 0 && (await inSheet('.pay').count()) === 1 && (await inSheet('.pay').textContent()).includes('Part payment') && !(await inSheet('.pay').textContent()).includes('Cash on Delivery'));
  check('only: the button pays the advance', /^Pay ₹400(\.00)? now$/.test((await inSheet('button[type="submit"]').textContent()).trim()));
  await inSheet('[name="policy"]').check();
  await inSheet('button[type="submit"]').click();
  await page.waitForURL(/\/cart\//, { timeout: 5000 });
  check('only: goes to Shopify checkout with the code', getCheckout()?.searchParams.get('discount') === 'PCTESTCODE02');
  check('only: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}
{
  const { page, inSheet, errors } = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 2000, only: true }, partialAnswer: { ok: true, body: {} } });
  check('only, order outside the Partial COD range: normal COD', (await inSheet('button.pay').count()) === 0 && (await inSheet('button[type="submit"]').textContent()).includes('Place COD order'));
  check('only, outside the range: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// 2c) Advance = shipping + COD fee: ₹60 shipping + ₹39 fee now, the items on delivery;
// an order with free shipping and no fee gets normal COD.
{
  const charged = { ...quote, shipping: 60, codFee: 39, total: 2797 };
  const { page, inSheet, errors, getCheckout } = await run({
    partialCod: { mode: 'charges', amount: 50, percent: 10, minOrder: 0, maxOrder: 0 },
    partialAnswer: { ok: true, body: { code: 'PCTESTCODE03', advance: 99, balance: 2698, total: 2797, currency: 'INR' } },
    quoteFor: charged,
  });
  check('charges: Part payment card offers ₹99 now, ₹2,698 on delivery', /₹99\b/.test(await inSheet('button.pay[data-mode="partial"]').textContent()) && (await inSheet('button.pay[data-mode="partial"]').textContent()).includes('2,698'));
  await inSheet('button.pay[data-mode="partial"]').click();
  check('charges: the button pays ₹99', /^Pay ₹99(\.00)? now$/.test((await inSheet('button[type="submit"]').textContent()).trim()));
  await inSheet('[name="policy"]').check();
  await inSheet('button[type="submit"]').click();
  await page.waitForURL(/\/cart\//, { timeout: 5000 });
  check('charges: goes to Shopify checkout with the code', getCheckout()?.searchParams.get('discount') === 'PCTESTCODE03');
  check('charges: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}
{
  const { page, inSheet, errors } = await run({ partialCod: { mode: 'charges', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, only: true }, partialAnswer: { ok: true, body: {} } });
  check('charges, free shipping and no fee: normal COD (even with only part payment)', (await inSheet('button.pay').count()) === 0 && (await inSheet('button[type="submit"]').textContent()).includes('Place COD order'));
  check('charges, no charges: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// 2d) {partial_cod_amount} in button texts: what Partial COD takes now (COD fee ₹100 here).
{
  const { page, errors } = await run({ partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 2000 }, partialAnswer: { ok: true, body: {} }, configExtra: { codFee: 100 } });
  const values = await page.evaluate(async () => {
    await window.BrixCod.config();
    return [1599, 2500].map((t) => window.BrixCod.priceTagValues({ items: [] }, t));
  });
  check('{partial_cod_amount}: ₹50 now on a ₹1,599 cart (+ fee)', values[0].partial_cod_amount === 50, JSON.stringify(values[0]));
  check('{partial_cod_amount}: above the Partial COD range = the whole COD amount', values[1].partial_cod_amount === values[1].cod_price, JSON.stringify(values[1]));
  check('{partial_cod_amount}: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// 4) AddPaymentInfo: where Partial COD is offered it waits for the shopper's
// choice, and a Part payment sends it to GA4 only (Shopify checkout sends Meta
// its own, so Meta would count two).
{
  const trackingOn = { tracking: { ga4Id: 'G-TEST123', metaPixelId: '123456789012345', metaContentId: 'shopify', dataLayer: false } };
  const partialCod = { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0 };
  const fbNames = (t) => t.filter((e) => e.tag === 'fb' && /^trackSingle/.test(e.args[0])).map((e) => e.args[2]);
  const gaNames = (t) => t.filter((e) => e.tag === 'ga' && e.args[0] === 'event').map((e) => e.args[1]);

  {
    const { page, inSheet, tracked, errors } = await run({ partialCod, partialAnswer: { ok: true, body: { code: 'PCTESTCODE04', advance: 50, balance: 2648, total: 2698, currency: 'INR' } }, configExtra: trackingOn, track: true });
    check('track, Partial COD offered: no AddPaymentInfo when review opens', !fbNames(tracked).includes('AddPaymentInfo') && !gaNames(tracked).includes('add_payment_info'), JSON.stringify(fbNames(tracked)));
    await inSheet('button.pay[data-mode="partial"]').click();
    await inSheet('[name="policy"]').check();
    await inSheet('button[type="submit"]').click();
    await page.waitForURL(/\/cart\//, { timeout: 5000 });
    check('track, Part payment: Meta gets no AddPaymentInfo (Shopify checkout sends it)', !fbNames(tracked).includes('AddPaymentInfo') && fbNames(tracked).includes('InitiateCheckout'), JSON.stringify(fbNames(tracked)));
    check('track, Part payment: GA4 still gets add_payment_info', gaNames(tracked).includes('add_payment_info'), JSON.stringify(gaNames(tracked)));
    check('track, Part payment: no page errors', errors.length === 0, errors.join('; '));
    await page.close();
  }
  {
    const { page, inSheet, tracked, errors } = await run({ partialCod, partialAnswer: { ok: true, body: {} }, configExtra: trackingOn, track: true });
    await inSheet('[name="policy"]').check();
    await inSheet('button[type="submit"]').click();
    await page.waitForTimeout(600);
    const fb = fbNames(tracked);
    check('track, COD picked where Partial COD is offered: Meta gets AddPaymentInfo, then Purchase', fb.indexOf('AddPaymentInfo') !== -1 && fb.indexOf('AddPaymentInfo') < fb.indexOf('Purchase') && fb.filter((n) => n === 'AddPaymentInfo').length === 1, JSON.stringify(fb));
    check('track, COD picked: GA4 add_payment_info once', gaNames(tracked).filter((n) => n === 'add_payment_info').length === 1, JSON.stringify(gaNames(tracked)));
    check('track, COD picked: no page errors', errors.length === 0, errors.join('; '));
    await page.close();
  }
  {
    const { page, tracked, errors } = await run({ partialCod: null, partialAnswer: { ok: true, body: {} }, configExtra: trackingOn, track: true });
    check('track, no Partial COD: AddPaymentInfo as soon as review opens (as before)', fbNames(tracked).includes('AddPaymentInfo') && gaNames(tracked).includes('add_payment_info'), JSON.stringify(fbNames(tracked)));
    check('track, no Partial COD: no page errors', errors.length === 0, errors.join('; '));
    await page.close();
  }
}

// 3) Partial COD off, or not offered for this total: the popup is exactly as before.
for (const [name, partialCod] of [['off', null], ['order above its maximum', { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 2000 }]]) {
  const { page, inSheet, errors } = await run({ partialCod, partialAnswer: { ok: true, body: {} } });
  check(`${name}: one Cash on Delivery card, no choices`, (await inSheet('button.pay').count()) === 0 && (await inSheet('.pay').count()) === 1 && (await inSheet('button[type="submit"]').textContent()).includes('Place COD order'));
  check(`${name}: no page errors`, errors.length === 0, errors.join('; '));
  await page.close();
}

// 4) "Pay full amount online": the server's quote says when it's offered.
{
  const { page, inSheet, posted, errors, getCheckout } = await run({
    partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0 },
    partialAnswer: { ok: true, body: {} },
    quoteFor: { ...quote, codFee: 40, total: 2738, fullPay: { offered: true, only: false } },
    configExtra: { allowCoupons: true, prepaidNudgeText: 'Pay online and save' },
  });
  const full = 'button.pay[data-mode="full"]';
  check('full: three choices, Cash on Delivery picked first', (await inSheet('button.pay').count()) === 3 && (await inSheet('button.pay[data-mode="cod"]').getAttribute('aria-pressed')) === 'true');
  check('full: the old "Pay online" nudge is not repeated', (await inSheet('.nud').count()) === 0);
  await inSheet(full).click();
  const rows = (await inSheet('.rows').textContent()).replace(/\s+/g, ' ');
  check('full: no COD fee or COD total; the total is left to checkout', !/Pay on delivery|2,738|COD|fee/i.test(rows) && /final total is shown at checkout/.test(rows), rows);
  check('full: button reads "Pay online"', (await inSheet('button[type="submit"]').textContent()).trim() === 'Pay online');
  await inSheet('[name="policy"]').uncheck();
  await inSheet('button[type="submit"]').click();
  check('full: the terms are needed first', !getCheckout() && (await inSheet('[data-err]').textContent()).includes('Terms'));
  await inSheet('[name="policy"]').check();
  await Promise.all([page.waitForURL(/\/cart\//), inSheet('button[type="submit"]').click()]);
  check('full: goes to the normal checkout for these items', getCheckout()?.pathname === '/cart/11:2', getCheckout()?.href);
  check('full: no COD order and no part payment code', !posted.some((p) => p.endpoint === 'order' || p.endpoint === 'partial-cod'));
  check('full: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}
{
  const { page, inSheet, errors, getCheckout } = await run({
    partialCod: { mode: 'fixed', amount: 50, percent: 10, minOrder: 0, maxOrder: 0, only: true },
    partialAnswer: { ok: true, body: {} },
    quoteFor: { ...quote, fullPay: { offered: true, only: true } },
  });
  check('full only: one full payment card, no COD or Part payment', (await inSheet('button.pay').count()) === 0 && (await inSheet('.pay').count()) === 1 && (await inSheet('.pay').textContent()).includes('Pay full amount online'));
  await inSheet('[name="policy"]').check();
  await Promise.all([page.waitForURL(/\/cart\//), inSheet('button[type="submit"]').click()]);
  check('full only: goes to checkout', getCheckout()?.pathname === '/cart/11:2');
  check('full only: no page errors', errors.length === 0, errors.join('; '));
  await page.close();
}

// COD refused for the order value: "Pay online" is there unless the server turns it off.
for (const payOnline of [true, false]) {
  const { page, inSheet, errors } = await run({
    partialCod: null, partialAnswer: {},
    refuse: { code: 'below_min', error: 'Cash on Delivery is available on orders from ₹199.00.', ...(payOnline ? {} : { details: { payOnline: false } }) },
  });
  const tag = payOnline ? 'refused' : 'refused, no Pay online';
  check(`${tag}: the reason and Close`, (await inSheet('.fail').textContent()).includes('from ₹199.00') && (await inSheet('button[data-act="close"].b').count()) === 1);
  check(`${tag}: "Pay online" ${payOnline ? 'offered' : 'left out'}`, (await inSheet('button[data-act="online"]').count()) === (payOnline ? 1 : 0));
  check(`${tag}: no page errors`, errors.length === 0, errors.join('; '));
  await page.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
