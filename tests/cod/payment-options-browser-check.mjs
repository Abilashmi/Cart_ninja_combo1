/* eslint-env node */
// Browser check for the product page payment options (Pay Online / Cash on
// Delivery) in extensions/cart-drawer/assets/brix_cod.js.
// Run with: node tests/cod/payment-options-browser-check.mjs
// Loads the real script into a Dawn-like product page with every network call
// mocked (no store, no BRIX server). It checks what the page SHOWS; the real
// discount is Shopify's (prepaid Discount Function), which needs a real store.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SCRIPT = fs.readFileSync(path.resolve('extensions/cart-drawer/assets/brix_cod.js'), 'utf8');
const PHP = 'https://php.test';
const shot = (page, name) => page.screenshot({ path: path.join(os.tmpdir(), `brix-pay-${name}.png`), fullPage: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const PREPAID = {
  percent: 10, minSubtotal: 0, currency: 'INR', showBadge: true, showSavingsAmount: true,
  offerTitle: '{percent}% off when you pay online', offerDescription: 'Pay online and save {amount}', minNotMetText: 'Get {percent}% off on orders above {min}',
};
const PAYMENT = {
  heading: 'Choose payment method', defaultMethod: 'online', relabelBuyNow: true,
  online: { enabled: true, label: 'Pay Online', description: 'Get instant savings', buttonText: 'Buy it now', showIcon: true },
  cod: { enabled: true, label: 'Cash on Delivery', description: 'Pay when your order arrives', showIcon: true },
  prepaid: PREPAID,
  layout: { placement: 'before_purchase_buttons', cardLayout: 'horizontal', cardStyle: 'border', selectedStyle: 'radio_border', radius: 8, spacing: 'medium', showRadio: true, showIcons: true, showBanner: true, bannerPlacement: 'above_selector' },
  appearance: { onlineColor: '#008060', codColor: '#111827', cardBackground: '#ffffff', borderColor: '#d1d5db', selectedBackground: '#f0fdf4', badgeBackground: '#008060', badgeText: '#ffffff' },
};
const COD = {
  success: true, enabled: true, surfaces: { drawer: true, product: true, combo: true }, otpRequired: false,
  minOrder: 0, maxOrder: 0, codFee: 50, showCodFee: true, codFeeLabel: 'Cash on Delivery Fee', shippingFee: 0, freeShippingAbove: 0,
  blockedPincodes: [], excludedProductTags: [], excludedBehavior: 'unavailable', allowCoupons: true, prepaidNudgeText: '',
  buttons: { drawerText: 'Cash on Delivery', productText: 'Buy with Cash on Delivery', bg: '#111827', color: '#ffffff', style: 'filled', radius: 12 },
  productButton: { replaceBuyNow: true, marginTop: 10, marginBottom: 0, paddingY: 14, paddingX: 16, radius: 12 },
  sheet: {}, tracking: { ga4Id: '', metaPixelId: '', metaContentId: 'shopify', dataLayer: true },
};

let config = null; // what cod_storefront.php returns
let configStatus = 200;
let prices = [110000, 150000];
const posted = [];
const navigations = [];
let prepaidCodeReply = { status: 200, body: { success: true, code: 'PPABCDEFGHJK', percent: 10 } };

const BUY_NOW_HTML = '<div data-shopify="payment-button" class="shopify-payment-button"><shopify-accelerated-checkout><button type="button" class="shopify-payment-button__button shopify-payment-button__button--unbranded">Buy it now</button></shopify-accelerated-checkout></div>';

// A Dawn-like product page. The theme's own JS sets the hidden variant id
// WITHOUT firing an event and redraws the price (like Dawn), and its quantity
// buttons fire `change`.
function productPage({ buyNow = true, block = false, pageType = 'product', custom = false, collections = '', shiprocket = false, srTwice = false, noindex = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1">${noindex ? '<meta name="robots" content="noindex,nofollow">' : ''}
  <style>body{font-family:Arial,sans-serif;margin:0}main{max-width:1100px;margin:0 auto;padding:16px}
  .product{display:grid;grid-template-columns:1fr 1fr;gap:32px}@media (max-width:749px){.product{grid-template-columns:1fr}}
  .media{background:#eee;aspect-ratio:1}button{text-transform:uppercase;letter-spacing:2px;min-height:48px;width:100%}
  .product-form__buttons>*{margin-bottom:10px}</style></head><body>${shiprocket ? '<cart-drawer style="display:none"><div class="shiprocket-headless" data-type="mini-cart"><button type="button" class="sr-headless-checkout">Checkout</button></div></cart-drawer>' : ''}<main>
  <section class="shopify-section"><div class="product">
    <div class="media"></div>
    <div class="product__info-wrapper grid__item">
      ${srTwice ? '<div class="sl-side-cart" style="display:none"><div class="shiprocket-headless" data-type="mini-cart"><button type="button" class="sr-headless-checkout"><span class="sr-checkout-visible2">CHECKOUT</span></button></div></div>' : ''}
      ${srTwice ? '<div class="sticky-buy" style="display:none"><div class="shiprocket-headless" data-type="product"><button type="button" class="sr-headless-checkout"><span class="sr-checkout-visible2">BUY NOW with UPI / COD</span></button></div></div>' : ''}
      <h1>Cold Brew Kit</h1>
      <div id="price-template--main" class="price"><span class="price-item">Rs. 1,100.00</span></div>
      ${block ? '<div data-brix-pay-slot></div>' : ''}
      <variant-selects><label>Size <select id="opt"><option value="21">M</option><option value="22">L</option></select></label></variant-selects>
      <div class="product-form__input product-form__quantity"><quantity-input class="quantity"><button type="button" id="minus" style="width:40px">-</button><input id="qty" name="quantity" form="product-form-main" value="1" style="width:50px"><button type="button" id="plus" style="width:40px">+</button></quantity-input></div>
      <form action="/cart/add" id="product-form-main"><input type="hidden" name="id" value="21">
        <div class="product-form__buttons"><button type="submit" name="add">Add to cart</button>${buyNow ? BUY_NOW_HTML : ''}${shiprocket ? '<div class="shiprocket-headless" data-type="product"><button type="button" class="sr-headless-checkout">Buy Now</button></div>' : ''}</div>
      </form>
      ${custom ? '<div class="hk-actions"><button type="button" class="hk-buy-now"><svg width="10" height="10"></svg><span class="hk-label">Buy it now</span></button></div>' : ''}
    </div>
  </div></section></main>
  <script>
    window.Shopify={shop:'demo.myshopify.com',routes:{root:'/'},currency:{active:'INR'}};
    window.ShopifyAnalytics={meta:{page:{pageType:'${pageType}'},product:{variants:[{id:21},{id:22}]}}};
    window.dataLayer=[];
    window.__events=[];document.addEventListener('brix:payment:track',function(e){window.__events.push(e.detail);});
    document.getElementById('opt').addEventListener('change',function(e){var v=e.target.value;setTimeout(function(){
      document.querySelector('[name="id"]').value=v;
      document.getElementById('price-template--main').innerHTML='<span class="price-item">'+(v==='22'?'Rs. 1,500.00':'Rs. 1,100.00')+'</span>';
    },60);});
    var q=document.getElementById('qty');
    document.getElementById('plus').onclick=function(){q.value=Number(q.value)+1;q.dispatchEvent(new Event('change',{bubbles:true}));};
    document.getElementById('minus').onclick=function(){q.value=Math.max(1,Number(q.value)-1);q.dispatchEvent(new Event('change',{bubbles:true}));};
  </script>
  <script src="https://cdn.test/brix_cod.js" data-php="${PHP}" data-shop="demo.myshopify.com" data-currency="INR"${collections ? ` data-product-collections="${collections}"` : ''}></script></body></html>`;
}

// Silverline by Gopi Jewels (silverline925.in): Add to cart sits outside its
// form in a one-line row with the quantity, tied to a HIDDEN form by
// form="pdp-form"; no Shopify Buy it now; Shiprocket's Buy Now in another form.
function silverlinePage() {
  return productPage({ buyNow: false, shiprocket: false })
    .replace(/<form action="\/cart\/add" id="product-form-main">[\s\S]*?<\/form>/, `<div class="pdp__buy"><span class="stockpill">In stock</span>
        <div class="pdp__buy-row" style="display:flex;gap:10px"><div class="qty"><input type="number" name="quantity" value="1" form="pdp-form" style="width:50px"></div>
        <button class="btn btn--solid" type="submit" form="pdp-form" style="flex:1">Add to cart</button></div>
        <form method="post" action="/cart/add" id="product-form-installment"><input type="hidden" name="id" value="21"><div class="shiprocket-headless" data-type="product"><button type="button" class="sr-headless-checkout"><div class="sr-d-flex flex-center"><div class="sr-d-flex full-width flex-center"><div class="sr-button-text-container"><span class="sr-checkout-visible2">BUY NOW with UPI / COD</span></div></div></div></button></div></form></div>
        <style>.shiprocket-headless .sr-checkout-visible2{display:none !important}.shiprocket-headless .sr-button-text-container::after{content:"BUY NOW" !important}</style>
        <form method="post" action="/cart/add" id="pdp-form" hidden><input type="hidden" name="id" value="21"></form>`);
}

const handler = async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: { 'Access-Control-Allow-Origin': '*' } });
  if (url.origin === 'https://shop.test' && url.pathname.startsWith('/products/') && url.pathname.endsWith('.js')) {
    return json({ id: 4242, tags: ['coffee'], variants: [{ id: 21, price: prices[0] }, { id: 22, price: prices[1] }] });
  }
  if (url.origin === 'https://shop.test' && url.pathname.startsWith('/products/')) {
    if (url.searchParams.has('sl')) return route.fulfill({ contentType: 'text/html', body: silverlinePage() });
    return route.fulfill({ contentType: 'text/html', body: productPage({ buyNow: !url.searchParams.has('nobuynow') && !url.searchParams.has('custom') && !url.searchParams.has('sr'), block: url.searchParams.has('block'), pageType: url.searchParams.get('type') || 'product', custom: url.searchParams.has('custom'), collections: url.searchParams.get('collections') || '', shiprocket: url.searchParams.has('sr'), srTwice: url.searchParams.get('sr') === '2', noindex: url.searchParams.has('unlisted') }) });
  }
  if (url.origin === 'https://shop.test' && url.pathname.startsWith('/cart/')) {
    navigations.push(url.pathname);
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>checkout</title><p>checkout</p>' });
  }
  if (url.href === 'https://cdn.test/brix_cod.js') return route.fulfill({ contentType: 'application/javascript', body: SCRIPT });
  if (url.origin === PHP && url.pathname === '/cod_storefront.php') {
    if (configStatus !== 200) return route.fulfill({ status: configStatus, body: 'oops' });
    return json(config);
  }
  if (url.origin === PHP && url.pathname === '/cod_checkout.php') {
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' } });
    const body = JSON.parse(req.postData());
    posted.push(body);
    if (body.endpoint === 'prepaid-code') return json(prepaidCodeReply.body, prepaidCodeReply.status);
    return json({ success: true, quote: { currency: 'INR', lines: [{ title: 'Cold Brew Kit', variantTitle: 'M', quantity: 1, image: null, originalTotal: 1100, total: 1100, unitPrice: 1100, variantId: '21', productId: '1', sku: 'C' }], itemsTotal: 1100, subtotal: 1100, discounts: 0, shipping: 0, codFee: 50, tax: 0, taxesIncluded: true, total: 1150, coupon: null } });
  }
  return route.fulfill({ status: 404, body: '' });
};

const browser = await chromium.launch();
const errors = [];
async function openPage(query = '', viewport = { width: 1200, height: 900 }, { shiprocket = false } = {}) {
  const page = await browser.newPage({ viewport });
  // A shop that checks out through Shiprocket: cart_drawer_inline.js's flag
  // plus a stand-in for brix_checkout.js that records what it was handed.
  if (shiprocket) {
    await page.addInitScript(() => {
      window.__brixShiprocket = true;
      window.__srCalls = [];
      window.BrixCheckout = {
        checkoutCart: (o) => window.__srCalls.push({ cart: true, coupon: o && o.coupon }),
        checkoutItems: (o) => window.__srCalls.push({ items: o.items, coupon: o.coupon, fallbackUrl: o.fallbackUrl }),
      };
    });
  }
  page.on('pageerror', (e) => errors.push(`${query}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${query}: ${m.text()}`); });
  await page.route('**/*', handler);
  await page.goto(`https://shop.test/products/cold-brew-kit${query}`);
  await page.waitForFunction(() => window.BrixCod);
  return page;
}
const settle = (page, ms = 800) => page.waitForTimeout(ms);
const state = (page) => page.evaluate(() => {
  const box = document.querySelector('[data-brix-pay]');
  const card = (m) => box && box.querySelector(`.bxpay-card[data-method="${m}"]`);
  const bin = document.querySelector('.shopify-payment-button');
  const binBtn = bin && bin.querySelector('button');
  const cta = document.querySelector('[data-brix-pay-cta]');
  return {
    boxes: document.querySelectorAll('[data-brix-pay]').length,
    ctas: document.querySelectorAll('[data-brix-pay-cta]').length,
    online: card('online') ? { checked: card('online').getAttribute('aria-checked'), text: card('online').textContent } : null,
    cod: card('cod') ? { checked: card('cod').getAttribute('aria-checked'), text: card('cod').textContent, disabled: card('cod').getAttribute('aria-disabled') } : null,
    banner: box && box.querySelector('[data-brix-pay-banner]') ? box.querySelector('[data-brix-pay-banner]').textContent : null,
    nativeShown: bin ? getComputedStyle(bin).display !== 'none' : null,
    nativeText: binBtn ? binBtn.textContent : null,
    codBtn: cta && cta.querySelector('[data-brix-cod-btn]') ? cta.querySelector('[data-brix-cod-btn]').textContent : null,
    onlineBtn: cta && cta.querySelector('[data-brix-pay-online]') ? cta.querySelector('[data-brix-pay-online]').textContent : null,
    legacyCod: document.querySelectorAll('[data-brix-cod-slot]').length,
    events: window.__events.map((e) => e.event + (e.payment_method ? ':' + e.payment_method : '')),
    dataLayer: window.dataLayer.filter((e) => e && typeof e.event === 'string' && e.event.startsWith('brix_')).length,
  };
});

/* ── 1. both methods, verified 10% prepaid, desktop ───────────────────────── */
config = { ...COD, productPayment: PAYMENT };
let page = await openPage();
await page.locator('[data-brix-pay] .bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
let s = await state(page);
check('loads: one payment selector, two cards', s.boxes === 1 && s.online && s.cod, JSON.stringify({ boxes: s.boxes }));
check('loads: Pay Online selected by default', s.online.checked === 'true' && s.cod.checked === 'false');
check('Pay Online card: "Save 10%" and ₹990 (was ₹1,100), savings ₹110', /Save 10%/.test(s.online.text) && /990/.test(s.online.text) && /1,100/.test(s.online.text) && /save ₹110/.test(s.online.text), s.online.text);
check('COD card: ₹1,100 + ₹50 COD fee, no discount', /Pay ₹1,100/.test(s.cod.text) && /₹50(\.00)? Cash on Delivery Fee/.test(s.cod.text) && !/990/.test(s.cod.text), s.cod.text);
check('offer banner: "10% off when you pay online · Pay online and save ₹110"', s.banner && s.banner.includes('10% off when you pay online') && s.banner.includes('Pay online and save ₹110'), s.banner);
check('Shopify Buy it now relabelled "Buy it now · Save 10%" and shown', s.nativeText === 'Buy it now · Save 10%' && s.nativeShown === true, s.nativeText);
check('no COD button while Pay Online is selected; old COD button not added', !s.codBtn && s.legacyCod === 0);
const order = await page.evaluate(() => {
  const box = document.querySelector('[data-brix-pay]');
  const buttons = document.querySelector('.product-form__buttons');
  return Boolean(box.compareDocumentPosition(buttons) & Node.DOCUMENT_POSITION_FOLLOWING);
});
check('placement: above the purchase buttons', order);
const desk = await page.evaluate(() => [...document.querySelectorAll('.bxpay-card')].map((c) => Math.round(c.getBoundingClientRect().top)));
check('desktop: cards side by side', desk.length === 2 && desk[0] === desk[1], JSON.stringify(desk));
await shot(page, '1-desktop-online');

/* ── 2. switching, no reload ──────────────────────────────────────────────── */
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 300);
s = await state(page);
check('select COD: COD card selected, Pay Online not', s.cod.checked === 'true' && s.online.checked === 'false');
check('select COD: "Buy with Cash on Delivery" shown, Buy it now hidden', (s.codBtn || '').includes('Buy with Cash on Delivery') && s.nativeShown === false, JSON.stringify({ codBtn: s.codBtn, native: s.nativeShown }));
await shot(page, '2-desktop-cod');
await page.locator('.bxpay-card[data-method="online"]').click();
await settle(page, 300);
s = await state(page);
check('back to Pay Online: Buy it now · Save 10% again, COD button gone', s.online.checked === 'true' && s.nativeShown === true && s.nativeText === 'Buy it now · Save 10%' && !s.codBtn);

/* ── 3. variant + quantity ────────────────────────────────────────────────── */
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('variant ₹1,500: online ₹1,350, COD ₹1,500', /1,350/.test(s.online.text) && /Pay ₹1,500/.test(s.cod.text) && /save ₹150/.test(s.online.text), `${s.online.text} | ${s.cod.text}`);
check('variant: banner savings updated (₹150)', s.banner && s.banner.includes('₹150'), s.banner);
await page.selectOption('#opt', '21');
await page.click('#plus');
await settle(page, 1000);
s = await state(page);
check('quantity 2 of ₹1,100: online ₹1,980, COD ₹2,200', /1,980/.test(s.online.text) && /Pay ₹2,200/.test(s.cod.text) && /save ₹220/.test(s.online.text), `${s.online.text} | ${s.cod.text}`);
check('quantity: Buy it now label never stacks', s.nativeText === 'Buy it now · Save 10%', s.nativeText);
const snap = await page.evaluate(() => window.BrixCod.paymentSnapshot());
check('snapshot: variant 21 × 2, subtotal 2200, online 1980', snap.variantId === '21' && snap.quantity === 2 && snap.pricing.subtotal === 2200 && snap.pricing.online === 1980, JSON.stringify(snap));

/* ── 4. theme redraws (AJAX section rendering) ────────────────────────────── */
await page.evaluate((html) => {
  const row = document.querySelector('.product-form__buttons');
  row.outerHTML = `<div class="product-form__buttons"><button type="submit" name="add">Add to cart</button>${html}</div>`;
}, BUY_NOW_HTML);
await settle(page, 1200);
s = await state(page);
check('redraw: still one selector and one purchase slot', s.boxes === 1 && s.ctas === 1, JSON.stringify({ boxes: s.boxes, ctas: s.ctas }));
check('redraw: new Buy it now relabelled once ("Buy it now · Save 10%")', s.nativeText === 'Buy it now · Save 10%', s.nativeText);
// A theme that copies our relabelled text into a new button must not get "Save 10% · Save 10%".
await page.evaluate(() => { const b = document.querySelector('.shopify-payment-button__button'); const c = b.cloneNode(true); c.removeAttribute('data-brix-pay-orig'); b.replaceWith(c); });
await settle(page, 1200);
s = await state(page);
check('redraw with copied text: no duplicate "Save 10%"', s.nativeText === 'Buy it now · Save 10%', s.nativeText);
const before = s.events.length;
await page.evaluate(() => { for (let i = 0; i < 50; i++) document.querySelector('h1').setAttribute('data-x', String(i)); document.querySelector('h1').append(' '); });
await settle(page, 2000);
s = await state(page);
check('MutationObserver: busy page does not re-fire events or relabel again', s.events.length === before && s.nativeText === 'Buy it now · Save 10%', JSON.stringify(s.events));

/* ── 5. keyboard ──────────────────────────────────────────────────────────── */
await page.focus('.bxpay-card[data-method="online"]');
await page.keyboard.press('ArrowRight');
await settle(page, 300);
let focused = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-method'));
s = await state(page);
check('keyboard: Arrow key moves to Cash on Delivery, selects and focuses it', s.cod.checked === 'true' && focused === 'cod', focused);
await page.keyboard.press('ArrowLeft');
await settle(page, 300);
await page.keyboard.press(' ');
focused = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-method'));
s = await state(page);
check('keyboard: back with Arrow, Space keeps it, focus stays', s.online.checked === 'true' && focused === 'online');
const a11y = await page.evaluate(() => {
  const group = document.querySelector('[role="radiogroup"]');
  const cards = [...document.querySelectorAll('[role="radio"]')];
  return { label: group && document.getElementById(group.getAttribute('aria-labelledby')) ? document.getElementById(group.getAttribute('aria-labelledby')).textContent : '', tab: cards.map((c) => c.tabIndex), radio: Boolean(document.querySelector('.bxpay-card[aria-checked="true"] .bxpay-radio')) };
});
check('a11y: radiogroup labelled "Choose payment method", roving tabindex, radio dot (not colour only)', a11y.label === 'Choose payment method' && a11y.tab.join() === '0,-1' && a11y.radio, JSON.stringify(a11y));

/* ── 6. analytics ─────────────────────────────────────────────────────────── */
s = await state(page);
const count = (n) => s.events.filter((e) => e === n).length;
check('analytics: viewed once, prepaid offer viewed once', count('brix_payment_method_viewed') === 1 && count('brix_prepaid_offer_viewed') === 1, JSON.stringify(s.events));
check('analytics: one "selected" per real change (cod, online, cod, online)', s.events.filter((e) => e.startsWith('brix_payment_method_selected')).join() === 'brix_payment_method_selected:cod,brix_payment_method_selected:online,brix_payment_method_selected:cod,brix_payment_method_selected:online', JSON.stringify(s.events));
check('analytics: pushed to GTM dataLayer too', s.dataLayer === s.events.length, `${s.dataLayer} vs ${s.events.length}`);

/* ── 7. COD → existing BRIX COD popup ─────────────────────────────────────── */
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 300);
await page.locator('[data-brix-pay-cta] [data-brix-cod-btn]').click();
await page.locator('[data-brix-cod-sheet]').waitFor({ timeout: 5000 });
await settle(page, 1500);
const quote = posted.find((p) => p.endpoint === 'quote');
check('COD: opens the existing BRIX COD popup, priced through the PHP relay', Boolean(quote) && quote.surface === 'product', JSON.stringify(quote));
check('COD: buys the selected variant and quantity', quote && quote.items[0].variantId === '21' && quote.items[0].quantity === 2, JSON.stringify(quote && quote.items));
check('COD popup: no payment selector inside it', await page.evaluate(() => {
  const host = document.querySelector('[data-brix-cod-sheet]');
  const root = host.shadowRoot || host;
  return !root.querySelector('.bxpay, [data-brix-pay]');
}));
await page.close();

/* ── 8. refresh returns to the default ────────────────────────────────────── */
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('refresh: back to the configured default (Pay Online)', s.online.checked === 'true' && s.cod.checked === 'false');
await page.close();

/* ── 9. mobile ────────────────────────────────────────────────────────────── */
page = await openPage('', { width: 375, height: 800 });
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
const mobile = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.bxpay-card')].map((c) => c.getBoundingClientRect());
  return { stacked: cards.length === 2 && cards[1].top >= cards[0].bottom, minH: Math.min(...cards.map((r) => r.height)), overflow: document.documentElement.scrollWidth > window.innerWidth };
});
check('mobile: cards stack, easy to tap (≥ 44px), no horizontal scroll', mobile.stacked && mobile.minH >= 44 && !mobile.overflow, JSON.stringify(mobile));
await shot(page, '3-mobile-online');
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 300);
await shot(page, '4-mobile-cod');
await page.close();

/* ── 10. minimum not met → no false savings; variant meets it ─────────────── */
prices = [79900, 150000];
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, minSubtotal: 999 } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('below minimum (₹799 < ₹999): no "Save", plain "Pay ₹799"', !/Save/.test(s.online.text) && /Pay ₹799/.test(s.online.text), s.online.text);
check('below minimum: banner says "Get 10% off on orders above ₹999"', s.banner && s.banner.includes('Get 10% off on orders above ₹999'), s.banner);
check('below minimum: Buy it now keeps its own text', s.nativeText === 'Buy it now', s.nativeText);
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('variant over the minimum: saving appears (₹1,350)', /Save 10%/.test(s.online.text) && /1,350/.test(s.online.text) && s.nativeText === 'Buy it now · Save 10%', `${s.online.text} | ${s.nativeText}`);
await page.close();
prices = [110000, 150000];

/* ── 11. prepaid not verified / off → never "Save" ────────────────────────── */
config = { ...COD, productPayment: { ...PAYMENT, prepaid: null } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('no verified prepaid: no "Save", no banner, Buy it now untouched', !/Save/.test(s.online.text) && !s.banner && s.nativeText === 'Buy it now', JSON.stringify({ t: s.online.text, b: s.banner, n: s.nativeText }));
await page.close();

/* ── 11a. fixed amount prepaid: ₹100 off the ₹1,100 product ───────────────── */
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, type: 'fixed', amount: 100, percent: 0 } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('fixed amount: "Save ₹100", ₹1,000 (was ₹1,100), savings ₹100', /Save ₹100/.test(s.online.text) && /1,000/.test(s.online.text) && /1,100/.test(s.online.text) && /save ₹100/.test(s.online.text) && !/%/.test(s.online.text), s.online.text);
check('fixed amount: the stock banner text reads "₹100 off when you pay online"', s.banner && s.banner.includes('₹100 off when you pay online') && s.banner.includes('Pay online and save ₹100') && !/%/.test(s.banner), s.banner);
check('fixed amount: Shopify Buy it now relabelled "Buy it now · Save ₹100"', s.nativeText === 'Buy it now · Save ₹100', s.nativeText);
await page.close();
// Below the minimum: the "orders above" text names the amount, no discount promised.
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, type: 'fixed', amount: 100, percent: 0, minSubtotal: 5000 } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('fixed amount below the minimum: no "Save", the banner says what is needed', !/Save/.test(s.online.text) && s.banner && /₹100 off on orders above/.test(s.banner), JSON.stringify({ t: s.online.text, b: s.banner }));
await page.close();

/* ── 11b. product in a collection left out of the prepaid discount ────────── */
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, excludedCollections: ['77'] } } };
page = await openPage('?collections=5,77');
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('excluded collection: no "Save", no banner, Buy it now untouched, COD still offered', !/Save/.test(s.online.text) && !s.banner && s.nativeText === 'Buy it now' && Boolean(s.cod), JSON.stringify({ t: s.online.text, b: s.banner, n: s.nativeText }));
await page.close();
page = await openPage('?collections=5,78');
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('other collections: the saving still shows', /Save 10%/.test(s.online.text) && s.nativeText === 'Buy it now · Save 10%', `${s.online.text} | ${s.nativeText}`);
await page.close();

/* ── 11b2. this product left out of the prepaid discount by itself ───────── */
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, excludedProducts: ['4242'] } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('excluded product: no "Save", no banner, Buy it now untouched, COD still offered', !/Save/.test(s.online.text) && !s.banner && s.nativeText === 'Buy it now' && Boolean(s.cod), JSON.stringify({ t: s.online.text, b: s.banner, n: s.nativeText }));
await page.close();
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PREPAID, excludedProducts: ['9999'] } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('other products left out: the saving still shows here', /Save 10%/.test(s.online.text), s.online.text);
await page.close();

/* ── 11b3. this product has its own COD fee (₹40 instead of ₹100) ────────── */
config = { ...COD, codFee: 100, codFeeProducts: { fee: 40, products: ['4242'] }, productPayment: PAYMENT };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('own COD fee: this product → "+ ₹40 Cash on Delivery Fee", not ₹100', /Pay ₹1,100 \+ ₹40 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();
config = { ...COD, codFee: 100, codFeeProducts: { fee: 40, products: ['9999'] }, productPayment: PAYMENT };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('own COD fee for another product: this one pays the normal ₹100', /Pay ₹1,100 \+ ₹100 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();

/* ── 11b4. a fee by collection (the page's collections) and by order value ── */
config = { ...COD, codFee: 100, codFeeRules: [{ fee: 30, products: [], collections: ['77'] }], productPayment: PAYMENT };
page = await openPage('?collections=5,77');
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('fee by collection: a product in it → "+ ₹30", not ₹100', /Pay ₹1,100 \+ ₹30 Cash on Delivery Fee/.test(s.cod.text) || /\+ ₹30 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();
page = await openPage('?collections=5');
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('fee by collection: a product in another collection pays the normal ₹100', /\+ ₹100 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();
config = { ...COD, codFee: 100, codFeeRanges: [{ from: 0, to: 1000, type: 'flat', value: 60 }, { from: 1000, to: 0, type: 'percent', value: 2 }], productPayment: PAYMENT };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('fee by order value: a ₹1,100 product is in the "₹1,000 and above" row → 2% = ₹22', /\+ ₹22 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();

/* ── 11c. a % COD fee from an order value (₹50 below ₹1,000, 10% from it) ── */
config = { ...COD, codFee: 50, codFeePercent: 10, codFeePercentFrom: 1000, productPayment: PAYMENT };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('% COD fee: ₹1,100 product → "Pay ₹1,100 + ₹110 Cash on Delivery Fee"', /Pay ₹1,100 \+ ₹110 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('% COD fee follows the variant (₹1,500 → + ₹150)', /Pay ₹1,500 \+ ₹150 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();
prices = [79900, 150000];
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('% COD fee: below the start (₹799) → the fixed ₹50', /Pay ₹799 \+ ₹50 Cash on Delivery Fee/.test(s.cod.text), s.cod.text);
await page.close();
prices = [110000, 150000];

/* ── 12. online only / COD only / both off ────────────────────────────────── */
config = { ...COD, productPayment: { ...PAYMENT, cod: { ...PAYMENT.cod, enabled: false } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('online only: just the Pay Online card, Buy it now shown, no COD button anywhere', s.online && !s.cod && s.nativeShown && !s.codBtn && s.legacyCod === 0);
await page.close();

config = { ...COD, productPayment: { ...PAYMENT, online: { ...PAYMENT.online, enabled: false }, prepaid: null } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('COD only: just the COD card, selected; COD button shown, Buy it now hidden', !s.online && s.cod && s.cod.checked === 'true' && (s.codBtn || '').includes('Buy with Cash on Delivery') && s.nativeShown === false);
await page.close();

config = { ...COD, productPayment: { ...PAYMENT, online: { ...PAYMENT.online, enabled: false }, cod: { ...PAYMENT.cod, enabled: false } } };
page = await openPage();
await settle(page, 1200);
s = await state(page);
check('both off: no selector, no empty container, no COD button, page unchanged', s.boxes === 0 && s.ctas === 0 && s.legacyCod === 0 && s.nativeShown === true && s.nativeText === 'Buy it now', JSON.stringify(s));
await page.close();

/* ── 13. COD off in BRIX: Pay Online still works with its offer ───────────── */
config = { success: true, enabled: false, productPayment: { ...PAYMENT, cod: { ...PAYMENT.cod, enabled: false } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('COD off: Pay Online card with "Save 10%", no COD card', s.online && /Save 10%/.test(s.online.text) && !s.cod);
await page.close();

/* ── 14. theme without Buy it now: BRIX Pay Online button → checkout ─────── */
config = { ...COD, productPayment: PAYMENT };
page = await openPage('?nobuynow=1');
await page.locator('[data-brix-pay-online]').waitFor({ timeout: 5000 });
s = await state(page);
check('no Buy it now: BRIX "Buy it now · Save 10%" button', s.onlineBtn === 'Buy it now · Save 10%', s.onlineBtn);
await Promise.all([page.waitForURL('**/cart/21:1'), page.locator('[data-brix-pay-online]').click()]);
check('Pay Online: goes to Shopify checkout with this item (prepaid discount applied there)', navigations.includes('/cart/21:1'), navigations.join());
await page.close();

/* ── 14b. Shiprocket shop: Pay Online goes to Shiprocket with a prepaid code ── */
const srCalls = (pg) => pg.evaluate(() => window.__srCalls);
const codeRequests = () => posted.filter((b) => b.endpoint === 'prepaid-code');
config = { ...COD, productPayment: PAYMENT };
posted.length = 0;
page = await openPage('?nobuynow=1', undefined, { shiprocket: true });
await page.locator('[data-brix-pay-online]').waitFor({ timeout: 5000 });
await page.locator('[data-brix-pay-online]').click();
await page.waitForFunction(() => window.__srCalls.length > 0, null, { timeout: 5000 });
let sr = await srCalls(page);
check('Shiprocket: BRIX Pay Online asks the relay for a prepaid code for this item', codeRequests().length === 1 && codeRequests()[0].items[0].variantId === 21 && codeRequests()[0].shop === 'demo.myshopify.com', JSON.stringify(codeRequests()));
check('Shiprocket: opens Shiprocket with the item and the code (Shopify checkout only as fallback)', sr.length === 1 && sr[0].coupon === 'PPABCDEFGHJK' && sr[0].items[0].variantId === 21 && sr[0].items[0].quantity === 1 && sr[0].fallbackUrl === '/cart/21:1', JSON.stringify(sr));
await page.close();

// Shopify's own Buy it now (relabelled "· Save 10%") is caught on a Shiprocket shop.
posted.length = 0;
const navBefore = navigations.length;
page = await openPage('', undefined, { shiprocket: true });
await page.locator('[data-brix-pay] .bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
await page.locator('#plus').click();
await settle(page, 400);
await page.locator('.shopify-payment-button__button--unbranded').click();
await page.waitForFunction(() => window.__srCalls.length > 0, null, { timeout: 5000 });
sr = await srCalls(page);
check('Shiprocket: Buy it now goes to Shiprocket with the code and quantity, not Shopify checkout', sr.length === 1 && sr[0].coupon === 'PPABCDEFGHJK' && sr[0].items[0].quantity === 2 && navigations.length === navBefore, JSON.stringify({ sr, nav: navigations.slice(navBefore) }));
await page.close();

// The code can't be made: Shopify checkout, where the Function still gives the saving.
prepaidCodeReply = { status: 503, body: { success: false, code: 'app_unavailable', error: 'x' } };
page = await openPage('?nobuynow=1', undefined, { shiprocket: true });
await page.locator('[data-brix-pay-online]').waitFor({ timeout: 5000 });
await Promise.all([page.waitForURL('**/cart/21:1'), page.locator('[data-brix-pay-online]').click()]);
check('Shiprocket: no code → Shopify checkout with this item', navigations[navigations.length - 1] === '/cart/21:1');
await page.close();
prepaidCodeReply = { status: 200, body: { success: true, code: 'PPABCDEFGHJK', percent: 10 } };

// Below the minimum: no code asked for, Shiprocket at the normal price.
posted.length = 0;
config = { ...COD, productPayment: { ...PAYMENT, prepaid: { ...PAYMENT.prepaid, minSubtotal: 5000 } } };
page = await openPage('?nobuynow=1', undefined, { shiprocket: true });
await page.locator('[data-brix-pay-online]').waitFor({ timeout: 5000 });
await page.locator('[data-brix-pay-online]').click();
await page.waitForFunction(() => window.__srCalls.length > 0, null, { timeout: 5000 });
sr = await srCalls(page);
check('Shiprocket: no saving on this order → Shiprocket without a code, none requested', sr.length === 1 && !sr[0].coupon && codeRequests().length === 0, JSON.stringify({ sr, req: codeRequests() }));
await page.close();

/* ── 15. placements ───────────────────────────────────────────────────────── */
config = { ...COD, productPayment: { ...PAYMENT, layout: { ...PAYMENT.layout, placement: 'below_price', bannerPlacement: 'in_online_card' } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
const belowPrice = await page.evaluate(() => {
  const box = document.querySelector('[data-brix-pay]');
  return { afterPrice: box.previousElementSibling && box.previousElementSibling.id === 'price-template--main', inCard: (document.querySelector('.bxpay-card[data-method="online"] .bxpay-o') || {}).textContent || '', banners: document.querySelectorAll('[data-brix-pay-banner]').length };
});
check('placement below price; offer inside the Pay Online card, shown once', belowPrice.afterPrice && belowPrice.inCard === '10% off when you pay online' && belowPrice.banners === 0, JSON.stringify(belowPrice));
await page.close();

config = { ...COD, productPayment: { ...PAYMENT, layout: { ...PAYMENT.layout, placement: 'below_variants' } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
const belowVariants = await page.evaluate(() => document.querySelector('[data-brix-pay]').previousElementSibling.tagName);
check('placement below the variant options', belowVariants === 'VARIANT-SELECTS', belowVariants);
await page.close();

config = { ...COD, productPayment: { ...PAYMENT, layout: { ...PAYMENT.layout, placement: 'below_quantity' } } };
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
const belowQty = await page.evaluate(() => { const p = document.querySelector('[data-brix-pay]').previousElementSibling; return p && p.className; });
check('placement below the quantity', /product-form__quantity/.test(belowQty || ''), belowQty);
await page.close();

config = { ...COD, productPayment: PAYMENT };
page = await openPage('?block=1');
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
const inBlock = await page.evaluate(() => Boolean(document.querySelector('[data-brix-pay-slot] [data-brix-pay]')));
check('theme block: shown inside the "Payment options" block', inBlock);
await page.close();

/* ── 16. failures and other pages ─────────────────────────────────────────── */
configStatus = 500;
page = await openPage();
await settle(page, 1200);
s = await state(page);
check('config unavailable: nothing added, Buy it now untouched, no errors', s.boxes === 0 && s.legacyCod === 0 && s.nativeText === 'Buy it now' && s.nativeShown === true);
await page.close();
configStatus = 200;

page = await openPage('?type=collection');
await settle(page, 1200);
s = await state(page);
check('not a product page: no payment selector', s.boxes === 0);
await page.close();

/* ── 17. price tags in the button texts ────────────────────────────────────── */
// ₹1,100 product, ₹50 COD fee, 10% prepaid: "Buy it now ₹990 Prepaid" / "Buy it for ₹1,150 COD".
config = {
  ...COD,
  buttons: { ...COD.buttons, productText: 'Buy it for {cod_price} COD' },
  productPayment: { ...PAYMENT, online: { ...PAYMENT.online, buttonText: 'Buy it now {prepaid_price} Prepaid' } },
};
page = await openPage();
await page.locator('.bxpay-card').first().waitFor({ timeout: 5000 });
await settle(page);
s = await state(page);
check('price tags: Shopify Buy it now says "Buy it now ₹990 Prepaid" (no "· Save 10%" added)', s.nativeText === 'Buy it now ₹990 Prepaid', s.nativeText);
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 300);
s = await state(page);
check('price tags: COD button says "Buy it for ₹1,150 COD" (price + fee)', (s.codBtn || '').includes('Buy it for ₹1,150 COD'), s.codBtn);
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('price tags: follow the variant (₹1,500 + ₹50)', (s.codBtn || '').includes('Buy it for ₹1,550 COD'), s.codBtn);
await page.locator('.bxpay-card[data-method="online"]').click();
await page.selectOption('#opt', '21');
await page.click('#plus');
await settle(page, 1000);
s = await state(page);
check('price tags: follow the quantity (2 × ₹1,100 − 10% = ₹1,980)', s.nativeText === 'Buy it now ₹1,980 Prepaid', s.nativeText);
await shot(page, '17-price-tags');
await page.close();

// Payment options off: the plain product page COD button, with the price live.
config = { ...COD, buttons: { ...COD.buttons, productText: 'Buy it for {cod_price} COD' }, productPayment: null };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
const plainBtn = () => page.evaluate(() => document.querySelector('[data-brix-cod-slot] [data-brix-cod-btn]').textContent.replace(/\s+/g, ' ').trim());
check('product COD button: "Buy it for ₹1,150 COD", and no separate "+₹50" line', await plainBtn() === 'Buy it for ₹1,150 COD', await plainBtn());
await page.selectOption('#opt', '22');
await settle(page, 1000);
check('product COD button: follows the variant (₹1,550)', await plainBtn() === 'Buy it for ₹1,550 COD', await plainBtn());
await page.click('#plus');
await settle(page, 1000);
check('product COD button: follows the quantity (2 × ₹1,500 + ₹50 = ₹3,050)', await plainBtn() === 'Buy it for ₹3,050 COD', await plainBtn());
await page.close();

// Payment options off but the prepaid discount on: only its details come
// (cards: false) for the cart drawers; the product page keeps the plain COD
// button, no option cards.
config = { ...COD, productPayment: { cards: false, prepaid: PREPAID } };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 800);
check('options off + prepaid on: plain COD button, no payment option cards', (await page.locator('.bxpay').count()) === 0 && (await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').count()) === 1);
await page.close();

// Payment options off, COD not replacing Buy it now: the merchant's text on Shopify's Buy it now.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowText: 'Buy it now {price}' }, productPayment: null };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
s = await state(page);
check('Buy it now text: Shopify\'s Buy it now says "Buy it now ₹1,100" and stays shown', s.nativeText === 'Buy it now ₹1,100' && s.nativeShown === true, `${s.nativeText} ${s.nativeShown}`);
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('Buy it now text: follows the variant (₹1,500)', s.nativeText === 'Buy it now ₹1,500', s.nativeText);
await page.close();

// Payment options off, prepaid discount on (its own switch): {prepaid_price}
// and {saving} use the prepaid offer (it was the plain price here).
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowText: 'Pay Now {prepaid_price} (save {saving})' }, productPayment: { cards: false, prepaid: PREPAID } };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
s = await state(page);
check('Buy it now text with the prepaid discount: "Pay Now ₹990 (save ₹110)" (10% off ₹1,100)', s.nativeText === 'Pay Now ₹990 (save ₹110)', s.nativeText);
await page.selectOption('#opt', '22');
await settle(page, 1000);
s = await state(page);
check('Buy it now text with the prepaid discount: follows the variant (₹1,350)', s.nativeText === 'Pay Now ₹1,350 (save ₹150)', s.nativeText);
await page.close();
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowText: 'Pay Now {prepaid_price}' }, productPayment: { cards: false, prepaid: { ...PREPAID, minSubtotal: 5000 } } };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
s = await state(page);
check('Buy it now text: below the prepaid minimum, {prepaid_price} is the plain price', s.nativeText === 'Pay Now ₹1,100', s.nativeText);
await page.close();

// A theme with its own Buy it now button outside the form: found by the merchant's selector.
const customBtn = (pg) => pg.evaluate(() => { const b = document.querySelector('.hk-buy-now'); return { text: b.textContent.trim(), icon: Boolean(b.querySelector('svg')), shown: getComputedStyle(b).display !== 'none' }; });
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowText: 'Buy it now {price}' }, productPayment: null };
page = await openPage('?custom=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
check('custom theme Buy it now, no selector: not found, left as it is', (await customBtn(page)).text === 'Buy it now');
await page.close();
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowText: 'Buy it now {price}', buyNowSelector: '.hk-buy-now' }, productPayment: null };
page = await openPage('?custom=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
let cb = await customBtn(page);
check('custom theme Buy it now + selector: text "Buy it now ₹1,100", icon kept', cb.text === 'Buy it now ₹1,100' && cb.icon && cb.shown, JSON.stringify(cb));
await page.selectOption('#opt', '22');
await settle(page, 1000);
check('custom theme Buy it now + selector: follows the variant', (await customBtn(page)).text === 'Buy it now ₹1,500');
await page.close();
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: true, buyNowSelector: '.hk-buy-now' }, productPayment: null };
page = await openPage('?custom=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 800);
check('custom theme Buy it now + selector + Replace: hidden, COD in its place', (await customBtn(page)).shown === false);
await page.close();

// Shiprocket's Buy Now as the merchant's selector (.shiprocket-headless): the
// cart drawer's hidden Shiprocket checkout matches first and must be skipped.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowPlacement: 'below', buyNowSelector: '.shiprocket-headless' }, productPayment: null };
page = await openPage('?sr=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 800);
const srOrder = await page.evaluate(() => {
  const slot = document.querySelector('[data-brix-cod-slot]');
  const sr = document.querySelector('.shiprocket-headless[data-type="product"]');
  return { inDrawer: Boolean(slot.closest('cart-drawer')), afterBuyNow: sr && sr.nextElementSibling === slot, visible: slot.getBoundingClientRect().height > 0 };
});
check('Shiprocket Buy Now as the selector: COD goes below the product\'s Buy Now, not into the cart drawer', !srOrder.inDrawer && srOrder.afterBuyNow && srOrder.visible, JSON.stringify(srOrder));
await page.close();

// The same with the payment options: choosing Cash on Delivery hides the
// merchant's Buy it now too (only Shopify's own was hidden: Shiprocket's
// "BUY IT NOW · SAVE 5%" stayed next to "Buy with COD").
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowSelector: '.shiprocket-headless' }, productPayment: PAYMENT };
page = await openPage('?sr=1');
await page.locator('.bxpay-card[data-method="cod"]').waitFor({ timeout: 5000 });
const srButton = () => page.evaluate(() => {
  const sr = document.querySelector('.shiprocket-headless[data-type="product"]');
  return { shown: Boolean(sr) && sr.getBoundingClientRect().height > 0, text: sr ? sr.textContent.trim() : '' };
});
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 400);
const srCod = await srButton();
check('payment options + Shiprocket selector: COD chosen hides Shiprocket\'s Buy Now', srCod.shown === false, JSON.stringify(srCod));
await page.locator('.bxpay-card[data-method="online"]').click();
await settle(page, 400);
const srOnline = await srButton();
check('payment options + Shiprocket selector: Pay Online shows it again, with the saving', srOnline.shown === true && /Save \d+%/.test(srOnline.text), JSON.stringify(srOnline));
await page.close();

// Two Shiprocket product Buy Nows (silverline925.in: a hidden one first, the
// one on screen after it): every one gets the text and is hidden with COD
// chosen; COD goes next to the one on screen; the cart drawer's stays as it is.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowPlacement: 'below', buyNowText: 'Prepaid {price}', buyNowSelector: '.shiprocket-headless' }, productPayment: null };
page = await openPage('?sr=2');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
const srTwo = await page.evaluate(() => {
  const all = [...document.querySelectorAll('.shiprocket-headless[data-type="product"]')];
  const slot = document.querySelector('[data-brix-cod-slot]');
  return { texts: all.map((e) => e.textContent.trim()), drawer: document.querySelector('.shiprocket-headless[data-type="mini-cart"]').textContent.trim(),
    nextToShown: all[1] && all[1].nextElementSibling === slot };
});
check('two Shiprocket Buy Nows: both get the text (the one on screen too), cart drawer\'s untouched, COD next to the one on screen',
  srTwo.texts.length === 2 && srTwo.texts.every((t) => t === 'Prepaid ₹1,100') && srTwo.drawer === 'Checkout' && srTwo.nextToShown, JSON.stringify(srTwo));
await page.close();
// silverline925.in's setting: the selector is Shiprocket's button itself
// (.sr-headless-checkout), whose data-type="mini-cart" sits on the wrapper,
// in a theme drawer BRIX doesn't know by name: that one is never relabelled.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowPlacement: 'below', buyNowText: 'Prepaid {price}', buyNowSelector: '.sr-headless-checkout' }, productPayment: null };
page = await openPage('?sr=2');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
const srBtn = await page.evaluate(() => ({
  product: [...document.querySelectorAll('.shiprocket-headless[data-type="product"] .sr-headless-checkout')].map((e) => e.textContent.trim()),
  carts: [...document.querySelectorAll('.shiprocket-headless[data-type="mini-cart"] .sr-headless-checkout')].map((e) => e.textContent.trim()),
}));
check('selector = Shiprocket\'s button (.sr-headless-checkout): product Buy Nows get the text, the cart drawer checkouts keep theirs',
  srBtn.product.length === 2 && srBtn.product.every((t) => t === 'Prepaid ₹1,100') && srBtn.carts.length === 2 && srBtn.carts.every((t) => /^(CHECKOUT|Checkout)$/.test(t)), JSON.stringify(srBtn));
await page.close();
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowSelector: '.shiprocket-headless' }, productPayment: PAYMENT };
page = await openPage('?sr=2');
await page.locator('.bxpay-card[data-method="cod"]').waitFor({ timeout: 5000 });
await page.locator('.bxpay-card[data-method="cod"]').click();
await settle(page, 400);
const srTwoCod = await page.evaluate(() => [...document.querySelectorAll('.shiprocket-headless[data-type="product"]')].map((e) => e.hasAttribute('data-brix-pay-hidden')));
check('two Shiprocket Buy Nows + payment options: COD chosen hides both', srTwoCod.length === 2 && srTwoCod.every(Boolean), JSON.stringify(srTwoCod));
await page.locator('.bxpay-card[data-method="online"]').click();
await settle(page, 400);
const srTwoOnline = await page.evaluate(() => [...document.querySelectorAll('.shiprocket-headless[data-type="product"]')].map((e) => ({ hidden: e.hasAttribute('data-brix-pay-hidden'), text: e.textContent.trim() })));
check('two Shiprocket Buy Nows + payment options: Pay Online shows them, both with the saving', srTwoOnline.every((x) => !x.hidden && /Save \d+%/.test(x.text)), JSON.stringify(srTwoOnline));
await page.close();

// Silverline: with no Buy it now class, COD goes after the Add to cart row
// (it used to go inside the hidden form and never showed).
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowPlacement: 'below' }, productPayment: null };
page = await openPage('?sl=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ state: 'attached', timeout: 5000 });
await settle(page, 600);
const slSpot = await page.evaluate(() => {
  const slot = document.querySelector('[data-brix-cod-slot]');
  const row = document.querySelector('.pdp__buy-row');
  return { inHiddenForm: Boolean(slot.closest('form[hidden]')), afterRow: row.nextElementSibling === slot,
    shown: slot.getBoundingClientRect().height > 0, fullWidth: Math.abs(slot.getBoundingClientRect().width - row.getBoundingClientRect().width) < 2 };
});
check('Add to cart outside a hidden form (Silverline), no class: COD shows after the Add to cart row, full width',
  !slSpot.inHiddenForm && slSpot.afterRow && slSpot.shown && slSpot.fullWidth, JSON.stringify(slSpot));
await page.close();

// Silverline with the client's settings: the class is Shiprocket's button.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: false, buyNowPlacement: 'below', buyNowText: 'Prepaid {prepaid_price}', buyNowSelector: '.sr-headless-checkout' }, productPayment: null };
page = await openPage('?sl=1');
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ state: 'attached', timeout: 5000 });
await settle(page, 1000);
const slSr = await page.evaluate(() => ({ text: document.querySelector('.sr-headless-checkout').textContent.trim(),
  painted: getComputedStyle(document.querySelector('.sr-button-text-container'), '::after').content,
  codShown: document.querySelector('[data-brix-cod-slot]').getBoundingClientRect().height > 0 }));
check('Silverline + class .sr-headless-checkout: the label Shiprocket paints with CSS (.sr-button-text-container::after "BUY NOW", text span hidden) reads "Prepaid ₹1,100"',
  slSr.text === 'Prepaid ₹1,100' && slSr.painted === '"Prepaid ₹1,100"' && slSr.codShown, JSON.stringify(slSr));
await page.close();

// Above / Below Shopify's Buy it now.
for (const [placement, want] of [['above', 'cod,bin'], ['below', 'bin,cod']]) {
  config = { ...COD, productButton: { ...COD.productButton, buyNowPlacement: placement, replaceBuyNow: false }, productPayment: null };
  page = await openPage();
  await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
  await settle(page, 600);
  const order = await page.evaluate(() => [...document.querySelectorAll('[data-brix-cod-slot], .shopify-payment-button')].map((e) => (e.matches('[data-brix-cod-slot]') ? 'cod' : 'bin')).join());
  check(`product COD ${placement} Buy it now: ${want}, Buy it now still shown`, order === want && (await state(page)).nativeShown === true, order);
  await page.close();
}

// Replace on: Buy it now is hidden, its text is left alone.
config = { ...COD, productButton: { ...COD.productButton, replaceBuyNow: true, buyNowText: 'Buy it now {price}' }, productPayment: null };
page = await openPage();
await page.locator('[data-brix-cod-slot] [data-brix-cod-btn]').waitFor({ timeout: 5000 });
await settle(page, 1000);
s = await state(page);
check('Buy it now text: not applied while COD replaces Buy it now', s.nativeShown === false && s.nativeText === 'Buy it now', `${s.nativeText} ${s.nativeShown}`);
await page.close();

/* ── product picks: which product pages show COD, where it goes, unlisted products ── */
// The page's product is 4242; its collections come from the app embed (?collections=).
const codOnPage = async (query, productButton, extra = {}) => {
  config = { ...COD, productButton: { ...COD.productButton, ...productButton }, productPayment: null, ...extra };
  const p = await openPage(query);
  await settle(p, 1200);
  const out = await p.evaluate(() => ({
    order: [...document.querySelectorAll('[data-brix-cod-slot], .shopify-payment-button')]
      .filter((e) => !e.matches('[data-brix-cod-slot]') || e.querySelector('[data-brix-cod-btn]'))
      .filter((e) => getComputedStyle(e).display !== 'none' && (!e.closest('[data-brix-cod-hide-buy-now]') || e.matches('[data-brix-cod-slot]')))
      .map((e) => (e.matches('[data-brix-cod-slot]') ? 'cod' : 'bin')).join(),
  }));
  await p.close();
  return out.order;
};
const NONE = { products: [], collections: [] };
check('Which product pages, all except this product: no COD, Buy it now kept',
  (await codOnPage('', { showOn: { mode: 'except', products: ['4242'], collections: [] } })) === 'bin');
check('Which product pages, all except another product: COD replaces Buy it now as usual',
  (await codOnPage('', { showOn: { mode: 'except', products: ['1'], collections: [] } })) === 'cod');
check('Which product pages, only a collection this product is in: COD shown',
  (await codOnPage('?collections=77,78', { showOn: { mode: 'only', products: [], collections: ['78'] } })) === 'cod');
check('Which product pages, only a collection it is not in: no COD',
  (await codOnPage('?collections=77', { showOn: { mode: 'only', products: [], collections: ['78'] } })) === 'bin');
let picked = await codOnPage('', { buyNowPlacement: 'some', replaceBuyNow: false, replaceOn: { products: ['4242'], collections: [] }, restPlacement: 'below' });
check('Replace it on some products, this one picked: COD replaces Buy it now', picked === 'cod', picked);
picked = await codOnPage('?collections=5', { buyNowPlacement: 'some', replaceBuyNow: false, replaceOn: { products: ['1'], collections: ['6'] }, restPlacement: 'below' });
check('Replace it on some products, not picked: Buy it now kept, COD below it', picked === 'bin,cod', picked);
picked = await codOnPage('', { buyNowPlacement: 'some', replaceBuyNow: false, replaceOn: NONE });
check('Replace it on some products, not picked, rest = above (default): COD above Buy it now', picked === 'cod,bin', picked);
check('unlisted product COD may not sell (in the list, page noindex): no COD',
  (await codOnPage('?unlisted=1', {}, { unlistedBlocked: ['4242'] })) === 'bin');
check('in the unlisted list but the page is no longer noindex (listed again since): COD kept',
  (await codOnPage('', {}, { unlistedBlocked: ['4242'] })) === 'cod');
check('unlisted page, product allowed (not in the list): COD shown', (await codOnPage('?unlisted=1', {}, { unlistedBlocked: ['999'] })) === 'cod');

// With the payment options on, a left-out product gets only the Pay Online card.
for (const [label, extra] of [['Which product pages', { productButton: { ...COD.productButton, showOn: { mode: 'except', products: ['4242'], collections: [] } } }], ['unlisted', { unlistedBlocked: ['4242'] }]]) {
  config = { ...COD, productPayment: PAYMENT, ...extra };
  page = await openPage(label === 'unlisted' ? '?unlisted=1' : '');
  await page.locator('[data-brix-pay] .bxpay-card').first().waitFor({ timeout: 5000 });
  await settle(page);
  s = await state(page);
  check(`payment options, product left out (${label}): Pay Online only, no COD card`, Boolean(s.online) && !s.cod && s.nativeShown === true, JSON.stringify({ online: Boolean(s.online), cod: Boolean(s.cod) }));
  await page.close();
}

check('no console errors', errors.length === 0, errors.join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed (screenshots: ${path.join(os.tmpdir(), 'brix-pay-*.png')})`);
process.exit(failed ? 1 : 0);
