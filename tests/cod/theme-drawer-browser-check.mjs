/* eslint-env node */
// Browser check: BRIX COD in the theme's own cart drawer, and in the BRIX Cart
// Drawer, for each merchant setting (extensions/cart-drawer/assets/brix_cod.js).
// Run from the repo root: node tests/cod/theme-drawer-browser-check.mjs
//
// Loads the real brix_cod.js and cart_drawer_inline.js (as the "Custom Cart
// Drawer" app embed does) into mocked theme pages. Every network call is
// mocked: cart.js, products/<handle>.js, the PHP backend (COD settings and
// the BRIX drawer's own settings) and the COD relay.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const COD_JS = fs.readFileSync(path.resolve('extensions/cart-drawer/assets/brix_cod.js'), 'utf8');
const DRAWER_JS = fs.readFileSync(path.resolve('extensions/cart-drawer/assets/cart_drawer_inline.js'), 'utf8');
const PHP = 'https://php.test';
const BRIX_PHP = 'https://int.thebrix.io'; // where cart_drawer_inline.js reads the BRIX drawer's settings
const shotDir = path.join(os.tmpdir(), 'brix-cod-theme');
fs.mkdirSync(shotDir, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const BASE_CFG = {
  success: true, enabled: true, surfaces: { drawer: true, product: true, combo: true }, otpRequired: false,
  minOrder: 0, maxOrder: 0, codFee: 40, codFeeLabel: 'Cash on Delivery Fee', showCodFee: true, shippingFee: 0, freeShippingAbove: 0,
  blockedPincodes: [], excludedProductTags: ['no-cod', 'pre-order', 'fragile'], excludedBehavior: 'unavailable',
  allowCoupons: true, prepaidNudgeText: '', drawerPlacement: 'above', drawerSelector: '',
  buttons: { drawerText: 'Cash on Delivery', productText: 'Buy with COD', bg: '#0d6b4c', color: '#ffffff', style: 'filled', radius: 12 },
  productButton: { replaceBuyNow: true, marginTop: 10, marginBottom: 0, paddingY: 14, paddingX: 16, radius: 12 },
  sheet: {}, tracking: { ga4Id: '', metaPixelId: '', metaContentId: 'shopify', dataLayer: false },
};
const TAGS = { tee: ['summer', 'cotton'], tote: ['bags'], jacket: ['Pre-Order'], vase: ['fragile', 'home'] };
const line = (handle, price) => ({ variant_id: 100 + Object.keys(TAGS).indexOf(handle), quantity: 1, handle, final_line_price: price * 100, properties: {} });
const CART = [line('tee', 999), line('tote', 300)];

// Theme CSS that would restyle any <button>, like most themes do.
const THEME_CSS = `body{font-family:Arial,sans-serif;margin:0}
  button,.button{text-transform:uppercase;letter-spacing:2px;min-height:50px;border-radius:0;background:#121212;color:#fff;border:0;padding:0 24px;width:100%}
  .drawer{position:fixed;top:0;right:0;width:360px;height:100vh;background:#fff;box-shadow:-4px 0 20px rgba(0,0,0,.2);display:flex;flex-direction:column}
  .drawer__footer,.mini-cart__footer,.side-cart__foot{padding:16px;border-top:1px solid #eee}
  .cart__ctas{display:flex;gap:10px}.cart__ctas>*{flex:1}
  .mini-cart__actions{display:flex;gap:10px}.mini-cart__actions>*{flex:1}
  .totals{display:flex;justify-content:space-between;margin-bottom:12px}`;

// Dawn's cart drawer (sections/cart-drawer.liquid, trimmed). Dawn redraws
// .drawer__inner from the server after every cart change.
const dawnInner = (total = '₹1,299.00') => `<div class="drawer__inner">
  <div class="drawer__header"><h2 class="drawer__heading">Your cart</h2></div>
  <cart-drawer-items><form action="/cart" id="CartDrawer-Form" method="post"><div class="cart-item">Items</div></form></cart-drawer-items>
  <div class="drawer__footer">
    <div class="totals"><h2>Estimated total</h2><p>${total}</p></div>
    <div class="cart__ctas"><button type="submit" id="CartDrawer-Checkout" class="cart__checkout-button button" name="checkout" form="CartDrawer-Form">Check out</button></div>
    <div class="cart__dynamic-checkout-buttons additional-checkout-buttons"><shopify-accelerated-checkout-cart><button type="button" class="shop-pay">Shop Pay</button></shopify-accelerated-checkout-cart></div>
  </div></div>`;
const THEMES = {
  dawn: `<cart-drawer class="drawer"><div id="CartDrawer" class="cart-drawer">${dawnInner()}</div></cart-drawer>
    <main id="MainContent"><form action="/cart" id="cart" method="post"><button type="submit" name="checkout" id="main-checkout">Check out (cart page)</button></form></main>
    <script>window.rerender=function(t){document.querySelector('#CartDrawer').innerHTML=${JSON.stringify(dawnInner('__T__'))}.replace('__T__',t)};</script>`,
  // Prestige/Focal-style: Checkout shares a flex row with "View cart".
  prestige: `<div id="mini-cart" class="mini-cart drawer"><form id="mini-cart-form" action="/cart" method="post"></form>
    <div class="mini-cart__footer"><div class="mini-cart__actions"><a href="/cart" class="button">View cart</a><button type="submit" form="mini-cart-form" name="checkout" id="pr-checkout">Checkout</button></div></div></div>`,
  // Dawn markup, but the theme draws Checkout's label with CSS (like the
  // House of KO theme): the real text is font-size 0, ::after holds the words.
  csslabel: `<style>#CartDrawer-Checkout{font-size:0;position:relative}#CartDrawer-Checkout::after{content:"Proceed to Checkout";font-size:16px}
    .shop-pay::before{content:'';position:absolute;inset:0}</style><cart-drawer class="drawer"><div id="CartDrawer" class="cart-drawer">${dawnInner()}</div></cart-drawer>`,
  // A theme whose Checkout is a link.
  link: `<aside class="side-cart drawer"><div class="side-cart__foot"><a href="/checkout" id="link-checkout" class="button">Checkout</a></div></aside>`,
  // A theme BRIX doesn't recognise; the merchant gave the selector.
  custom: `<div class="weird-panel drawer"><div class="actions"><span class="go-checkout" id="custom-checkout" role="button" style="display:block;padding:14px;background:#000;color:#fff;text-align:center">Pay now</span></div></div>`,
};

function themePage(theme) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${THEME_CSS}</style></head><body>
    <header><a href="/cart" id="cart-icon-bubble">Cart</a></header>
    ${THEMES[theme] || ''}
    <div id="cc-root" data-shop="demo.myshopify.com" data-currency="INR"></div>
    <script>window.Shopify={shop:'demo.myshopify.com',routes:{root:'/'}};window.ShopifyAnalytics={meta:{page:{pageType:'index'}}};</script>
    <script src="https://cdn.test/brix_cod.js" data-php="${PHP}" data-shop="demo.myshopify.com" data-currency="INR"></script>
    <script src="https://cdn.test/cart_drawer_inline.js"></script>
  </body></html>`;
}

const browser = await chromium.launch();

// shiprocket: the shop has Shiprocket on (integrations_admin.php); BRIX's
// hand-off (brix_checkout.js) is stubbed and records its calls in window.__sr.
async function open(theme, { cfg = {}, cart = CART, brixOn = false, brixData = {}, shiprocket = false, viewport = { width: 1280, height: 800 }, wholePrices = false } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  // Account → Price display → "Hide decimals in prices" (printed by the app embed).
  if (wholePrices) await page.addInitScript(() => { window.__brixWholePrices = true; });
  if (shiprocket) {
    await page.addInitScript(() => {
      window.__sr = [];
      window.BrixCheckout = {
        checkoutCart: (o) => window.__sr.push({ kind: 'cart', fallbackUrl: o.fallbackUrl, coupon: o.coupon || null }),
        checkoutItems: (o) => window.__sr.push({ kind: 'items', items: o.items, fallbackUrl: o.fallbackUrl }),
      };
    });
  }
  const net = { quotes: [], checkoutPosts: [], navigations: [], productReads: [], codeRequests: [] };
  const state = { cart: [...cart], cfg: { ...BASE_CFG, ...cfg, buttons: { ...BASE_CFG.buttons, ...(cfg.buttons || {}) } } };
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data), headers: { 'Access-Control-Allow-Origin': '*' } });
    if (url.href === 'https://cdn.test/brix_cod.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: COD_JS });
    if (url.href === 'https://cdn.test/cart_drawer_inline.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: DRAWER_JS });
    if (url.origin === 'https://shop.test') {
      if (url.pathname === '/' && req.method() === 'GET') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: themePage(theme) });
      if (url.pathname === '/cart.js') {
        const items = state.cart.reduce((n, l) => n + l.final_line_price, 0);
        return json({ items: state.cart, item_count: state.cart.reduce((n, l) => n + (l.quantity || 1), 0), items_subtotal_price: items, total_price: items - (state.cartDiscount || 0), cart_level_discount_applications: state.cartLevel || [], currency: 'INR' });
      }
      const m = /^\/products\/([^/]+)\.js$/.exec(url.pathname);
      if (m) { net.productReads.push(m[1]); return json({ handle: m[1], tags: TAGS[m[1]] || [] }); }
      if (url.pathname === '/cart' && req.method() === 'POST') { net.checkoutPosts.push(req.postData() || ''); return route.fulfill({ contentType: 'text/html', body: '<p>checkout</p>' }); }
      if (url.pathname === '/checkout') { net.navigations.push(url.pathname); return route.fulfill({ contentType: 'text/html', body: '<p>checkout</p>' }); }
      return route.fulfill({ status: 404, body: '' });
    }
    if (url.origin === PHP && url.pathname === '/cod_storefront.php') return json(state.cfg);
    if (url.origin === PHP && url.pathname === '/cod_checkout.php') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' } });
      const body = JSON.parse(req.postData() || '{}');
      if (body.endpoint === 'prepaid-code') {
        net.codeRequests.push(body);
        return state.codeFails ? json({ success: false, code: 'app_unavailable', error: 'x' }, 503) : json({ success: true, code: 'PPTESTCODE01', percent: 10 });
      }
      if (body.endpoint === 'quote') {
        net.quotes.push(body);
        if (state.quoteError) return json({ success: false, code: 'below_min', error: 'Cash on Delivery is available on orders from ₹2,000.' }, 422);
        return json({ success: true, quote: { currency: 'INR', lines: [], itemsTotal: 1299, subtotal: 1299, discounts: 0, shipping: 0, codFee: 40, tax: 0, taxesIncluded: true, total: 1339, coupon: null } });
      }
      return json({ success: false, error: 'unmocked' }, 404);
    }
    if (url.origin === BRIX_PHP) {
      if (url.pathname === '/save_cart_drawer.php') {
        const sr = shiprocket ? { shiprocket_enabled: 1 } : {};
        return json(brixOn ? { status: 'success', data: { cartStatus: '1', checkoutName: 'Checkout Now', ...sr, ...brixData } } : { status: 'success', data: { cartStatus: '0', ...sr } });
      }
      if (url.pathname === '/save_coupon.php') return json({ status: 'success', data: [] });
      return json({ status: 'success' });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('https://shop.test/');
  page.net = net;
  page.state = state;
  return page;
}

// What a COD slot looks like relative to the drawer's Checkout button.
async function look(page, checkoutSel) {
  return page.evaluate((sel) => {
    const co = document.querySelector(sel);
    const slots = [...document.querySelectorAll('[data-brix-cod-drawer]')];
    return {
      slots: slots.length,
      buttons: slots.filter((s) => s.querySelector('[data-brix-cod-btn]')).length,
      text: slots.map((s) => s.textContent.replace(/\s+/g, ' ').trim()).join(' | '),
      disabled: slots.map((s) => { const b = s.querySelector('[data-brix-cod-btn]'); return b ? b.disabled : null; }),
      before: co && slots[0] ? Boolean(slots[0].compareDocumentPosition(co) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
      checkoutShown: co ? getComputedStyle(co).display !== 'none' : null,
      inMain: Boolean(document.querySelector('main [data-brix-cod-drawer]')),
      slotParent: slots[0] ? (slots[0].parentElement.className || slots[0].parentElement.id || slots[0].parentElement.tagName) : null,
      btnWidth: slots[0]?.querySelector('[data-brix-cod-btn]')?.getBoundingClientRect().width || 0,
      coWidth: co ? co.getBoundingClientRect().width : 0,
      transform: slots[0]?.querySelector('[data-brix-cod-btn]') ? getComputedStyle(slots[0].querySelector('[data-brix-cod-btn]')).textTransform : null,
      radius: slots[0]?.querySelector('[data-brix-cod-btn]') ? getComputedStyle(slots[0].querySelector('[data-brix-cod-btn]')).borderRadius : null,
      bg: slots[0]?.querySelector('[data-brix-cod-btn]') ? getComputedStyle(slots[0].querySelector('[data-brix-cod-btn]')).backgroundColor : null,
      shadow: slots[0]?.querySelector('[data-brix-cod-btn]') ? getComputedStyle(slots[0].querySelector('[data-brix-cod-btn]')).boxShadow : null,
      sheet: Boolean(document.querySelector('[data-brix-cod-sheet]')),
    };
  }, checkoutSel);
}
const settle = (page, ms = 900) => page.waitForTimeout(ms);
const waitButton = (page) => page.waitForSelector('[data-brix-cod-drawer] [data-brix-cod-btn]', { timeout: 5000 }).catch(() => null);
const DAWN_CO = '#CartDrawer-Checkout';
const allErrors = [];
const done = async (page, name) => {
  await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
  allErrors.push(...page.errors);
  await page.context().close();
};

/* 1. Dawn, BRIX Cart Drawer off: Above Checkout (the default) */
{
  const page = await open('dawn');
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('theme drawer: COD added to Dawn\'s own cart drawer while the BRIX drawer is off', s.buttons === 1, JSON.stringify({ slots: s.slots, text: s.text }));
  check('theme drawer: one button per drawer (Shop Pay button and cart page ignored)', s.slots === 1 && !s.inMain);
  check('Above Checkout: COD sits above Checkout, Checkout still shown', s.before === true && s.checkoutShown === true);
  check('Above Checkout: COD gets its own full-width row, not squeezed into the flex row', s.slotParent === 'drawer__footer' && Math.abs(s.btnWidth - s.coWidth) < 2, `${s.slotParent}, ${s.btnWidth} vs ${s.coWidth}`);
  check('fee: no "+₹40 Cash on Delivery Fee" line under the button (its text has no fee tag)', !/fee/i.test(s.text) && !s.text.includes('40'), s.text);
  check('theme CSS does not restyle the COD button (no uppercase, merchant radius, merchant colour)', s.transform === 'none' && s.radius === '12px' && s.bg === 'rgb(13, 107, 76)', `${s.transform} ${s.radius} ${s.bg}`);
  check('the BRIX Cart Drawer did not take over the theme drawer', await page.evaluate(() => window.__brixCartDrawerActive === false));
  await page.locator('[data-brix-cod-drawer] [data-brix-cod-btn]').click();
  await page.waitForSelector('[data-brix-cod-sheet]', { timeout: 4000 }).catch(() => null);
  await settle(page, 600);
  const q = page.net.quotes[0];
  check('clicking COD opens the COD popup for the whole cart', Boolean(q) && q.surface === 'drawer' && q.items.length === 2 && q.items[0].variantId === 100, JSON.stringify(q && { surface: q.surface, items: q.items }));
  await done(page, '1-dawn-above');
}

/* 2. Below Checkout */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'below' } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('Below Checkout: COD sits below Checkout, Checkout still shown', s.buttons === 1 && s.before === false && s.checkoutShown === true);
  await done(page, '2-dawn-below');
}

/* 3b. Shop on Shiprocket: "Pay online" in the COD popup opens Shiprocket (theme drawer, BRIX drawer off) */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace' }, shiprocket: true });
  await waitButton(page);
  check('Shiprocket switch published even with the BRIX drawer off', await page.evaluate(() => window.__brixShiprocket === true && window.__brixCartDrawerActive === false));
  page.state.quoteError = true;
  await page.locator('[data-brix-cod-drawer] [data-brix-cod-btn]').click();
  const payOnline = page.locator('[data-brix-cod-sheet] [data-act="online"]');
  await payOnline.first().waitFor({ timeout: 5000 }).catch(() => null);
  await payOnline.first().click();
  await page.waitForTimeout(400);
  const sr = await page.evaluate(() => window.__sr);
  check('Shiprocket: "Pay online" hands the cart to Shiprocket, not the theme\'s Shopify checkout',
    sr.length === 1 && sr[0].kind === 'cart' && sr[0].fallbackUrl === '/checkout' && page.net.checkoutPosts.length === 0, JSON.stringify({ sr, posts: page.net.checkoutPosts }));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 3. Replace Checkout, then "Pay online" goes through the theme's own Checkout */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace' } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('Replace Checkout: Checkout hidden, COD in its place', s.buttons === 1 && s.checkoutShown === false && s.before === true);
  check('Replace Checkout: Shop Pay / accelerated buttons are left alone', await page.evaluate(() => getComputedStyle(document.querySelector('.shop-pay')).display !== 'none'));
  page.state.quoteError = true; // the popup's first check fails, so it offers "Pay online"
  await page.locator('[data-brix-cod-drawer] [data-brix-cod-btn]').click();
  const payOnline = page.locator('[data-brix-cod-sheet] [data-act="online"]');
  await payOnline.first().waitFor({ timeout: 5000 }).catch(() => null);
  const hasPayOnline = await payOnline.count();
  if (hasPayOnline) await Promise.all([page.waitForURL('**/cart', { timeout: 4000 }).catch(() => null), payOnline.first().click()]);
  check('Replace Checkout: "Pay online" submits the theme\'s own (hidden) Checkout button', hasPayOnline > 0 && page.net.checkoutPosts.length === 1 && page.net.checkoutPosts[0].includes('checkout'), `posts=${JSON.stringify(page.net.checkoutPosts)}`);
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 4. Replace + a cart COD can't be used for (minimum order): Checkout comes back */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace', minOrder: 2000 } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('Replace Checkout + below the minimum: Checkout stays, COD shown unavailable above it', s.checkoutShown === true && s.disabled[0] === true && s.before === true && s.text.includes('Available on orders from'), s.text);
  await done(page, '4-dawn-replace-min');
}

/* 4b. Online payment off outside the order value: Checkout hidden below the minimum only */
for (const [tag, cfg, shown] of [
  ['below the minimum, above Checkout', { drawerPlacement: 'above', minOrder: 2000, rangePayOnline: false }, false],
  ['below the minimum, Replace', { drawerPlacement: 'replace', minOrder: 2000, rangePayOnline: false }, false],
  ['above the maximum', { drawerPlacement: 'replace', maxOrder: 100, rangePayOnline: false }, true],
]) {
  const page = await open('dawn', { cfg });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check(`online payment off, ${tag}: Checkout ${shown ? 'kept' : 'hidden'}, COD shown unavailable`, s.checkoutShown === shown && s.disabled[0] === true, JSON.stringify({ shown: s.checkoutShown, disabled: s.disabled }));
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 4c. The merchant's own words below the minimum, with {amount} and {remaining} */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace', minOrder: 2000, belowMinText: 'Add {remaining} more <b>to</b> reach {{amount}}' } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('own message below the minimum: tags filled, shown as text', /Add ₹[\d,.]+ more <b>to<\/b> reach ₹2,000/.test(s.text) && !s.text.includes('Available on orders'), s.text);
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 5. Excluded product tags: show as unavailable (default), multiple tags, case-insensitive */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace' }, cart: [line('tee', 999), line('jacket', 1500)] });
  await waitButton(page);
  let s = await look(page, DAWN_CO);
  check('excluded tag (Pre-Order vs pre-order): COD shown as unavailable, Checkout kept', s.disabled[0] === true && s.checkoutShown === true && s.text.includes('Not available for some items in your cart'), s.text);
  check('excluded tags: tags read from the storefront\'s products/<handle>.js', page.net.productReads.includes('jacket') && page.net.productReads.includes('tee'));
  // The shopper removes the jacket and adds a vase (another excluded tag): Dawn redraws the drawer.
  page.state.cart = [line('tee', 999), line('vase', 450)];
  await page.evaluate(() => window.rerender('₹1,449.00'));
  await page.waitForFunction(() => document.querySelector('[data-brix-cod-drawer]') && document.querySelector('#CartDrawer-Checkout'), null, { timeout: 4000 });
  await settle(page);
  s = await look(page, DAWN_CO);
  check('drawer redrawn by the theme: COD button comes back next to the new Checkout', s.slots === 1 && s.buttons === 1, JSON.stringify(s));
  check('multiple tags: a second excluded tag (fragile) also makes COD unavailable', s.disabled[0] === true && s.checkoutShown === true);
  page.state.cart = [line('tee', 999), line('tote', 300)];
  await page.evaluate(() => window.rerender('₹1,299.00'));
  await settle(page, 1200);
  s = await look(page, DAWN_CO);
  check('cart without excluded products: COD usable again and Replace hides Checkout', s.disabled[0] === false && s.checkoutShown === false, JSON.stringify({ disabled: s.disabled, shown: s.checkoutShown }));
  await done(page, '5-dawn-excluded');
}

/* 6. Excluded product + "Hide COD completely" */
{
  const page = await open('dawn', { cfg: { drawerPlacement: 'replace', excludedBehavior: 'hide' }, cart: [line('vase', 450)] });
  await settle(page, 1500);
  const s = await look(page, DAWN_CO);
  check('Hide COD completely: no COD button, Checkout shown', s.buttons === 0 && s.checkoutShown === true, JSON.stringify({ buttons: s.buttons, shown: s.checkoutShown }));
  await done(page, '6-dawn-hide');
}

/* 7. Fee title and "Show fee to customers" */
{
  let page = await open('dawn', { cfg: { codFeeLabel: 'Handling fee', buttons: { drawerText: 'Cash on Delivery + {cod_fee} fee' } } });
  await waitButton(page);
  let s = await look(page, DAWN_CO);
  check('fee tag: {cod_fee} in the button text shows the fee, no extra line under it', /Cash on Delivery \+ ₹40(\.00)? fee/.test(s.text) && !s.text.includes('Handling fee'), s.text);
  await page.context().close();
  page = await open('dawn', { cfg: { showCodFee: false } });
  await waitButton(page);
  s = await look(page, DAWN_CO);
  check('show fee off: the button doesn\'t mention the fee', !/fee/i.test(s.text) && !s.text.includes('40'), s.text);
  await page.context().close();
  page = await open('dawn', { cfg: { codFee: 0 } });
  await waitButton(page);
  s = await look(page, DAWN_CO);
  check('fee switched off (PHP sends 0): no fee line', !/fee/i.test(s.text), s.text);
  await page.context().close();
}

/* 8. Button styles */
{
  const page = await open('dawn', { cfg: { buttons: { style: 'outline', radius: 0 } } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  check('Outline style: transparent with a border in the button colour, merchant radius', s.bg === 'rgba(0, 0, 0, 0)' && s.shadow.includes('rgb(13, 107, 76)') && s.radius === '0px', `${s.bg} ${s.shadow} ${s.radius}`);
  await page.context().close();
}

/* 9. Prestige-style row, a link Checkout, and an unknown theme with the custom selector */
{
  let page = await open('prestige', { cfg: { drawerPlacement: 'below' } });
  await waitButton(page);
  let s = await look(page, '#pr-checkout');
  check('flex row (Checkout next to View cart): COD goes on its own line under the row', s.buttons === 1 && s.slotParent === 'mini-cart__footer' && s.before === false, JSON.stringify({ parent: s.slotParent, before: s.before }));
  await done(page, '9a-prestige-below');

  page = await open('link', { cfg: { drawerPlacement: 'replace' } });
  await waitButton(page);
  s = await look(page, '#link-checkout');
  check('link Checkout (<a href="/checkout">): replaced and hidden', s.buttons === 1 && s.checkoutShown === false);
  await done(page, '9b-link-replace');

  page = await open('custom');
  await settle(page, 1500);
  s = await look(page, '#custom-checkout');
  check('unknown theme without a selector: nothing is added', s.slots === 0);
  await page.context().close();
  page = await open('custom', { cfg: { drawerSelector: '.go-checkout' } });
  await waitButton(page);
  s = await look(page, '#custom-checkout');
  check('unknown theme + merchant\'s Checkout selector: COD added there', s.buttons === 1 && s.before === true);
  await page.context().close();
}

/* 10. Nothing is added when it shouldn't be */
{
  for (const [name, opts] of [
    ['COD off', { cfg: { enabled: false } }],
    ['cart drawer turned off in BRIX', { cfg: { surfaces: { drawer: false, product: true, combo: true } } }],
    ['empty cart', { cart: [] }],
  ]) {
    const page = await open('dawn', opts);
    await settle(page, 1500);
    const s = await look(page, DAWN_CO);
    check(`${name}: no COD button and the theme's Checkout untouched`, s.buttons === 0 && s.checkoutShown === true, JSON.stringify({ buttons: s.buttons, shown: s.checkoutShown }));
    allErrors.push(...page.errors);
    await page.context().close();
  }
}

/* 11. BRIX Cart Drawer on: COD lives in the BRIX drawer, the theme drawer is left alone */
{
  for (const placement of ['above', 'below', 'replace']) {
    const page = await open('dawn', { brixOn: true, cfg: { drawerPlacement: placement } });
    await page.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
    await settle(page, 600);
    const theme = await look(page, DAWN_CO);
    if (placement === 'above') check('BRIX drawer on: no COD added to the theme\'s drawer', theme.slots === 0 && theme.checkoutShown === true, JSON.stringify({ slots: theme.slots }));
    await page.evaluate(() => window.testCart());
    await page.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
    await settle(page, 500);
    const brix = await page.evaluate(() => {
      const slot = document.getElementById('cc-cod-slot');
      const wrap = document.getElementById('cc-checkout-wrap');
      return {
        button: Boolean(slot && slot.querySelector('[data-brix-cod-btn]')),
        before: slot && wrap ? Boolean(slot.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
        checkoutShown: wrap ? getComputedStyle(wrap).display !== 'none' : null,
        checkoutButton: Boolean(wrap && wrap.querySelector('a,button')),
      };
    });
    const want = { above: { before: true, shown: true }, below: { before: false, shown: true }, replace: { before: true, shown: false } }[placement];
    check(`BRIX drawer, ${placement} Checkout: COD placed as chosen`, brix.button && brix.checkoutButton && brix.before === want.before && brix.checkoutShown === want.shown, JSON.stringify(brix));
    if (placement === 'replace') await page.screenshot({ path: path.join(shotDir, '11-brix-replace.png') });
    allErrors.push(...page.errors);
    await page.context().close();
  }
  // Excluded product in the BRIX drawer with Replace: Checkout must stay.
  const page = await open('dawn', { brixOn: true, cfg: { drawerPlacement: 'replace' }, cart: [line('jacket', 1500)] });
  await page.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => window.testCart());
  await page.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
  await settle(page, 500);
  const brix = await page.evaluate(() => ({
    disabled: document.querySelector('#cc-cod-slot [data-brix-cod-btn]')?.disabled,
    checkoutShown: getComputedStyle(document.getElementById('cc-checkout-wrap')).display !== 'none',
  }));
  check('BRIX drawer, Replace + excluded product: COD unavailable, Checkout kept', brix.disabled === true && brix.checkoutShown === true, JSON.stringify(brix));
  allErrors.push(...page.errors);
  await page.context().close();
}
{
  // The BRIX drawer below the minimum with online payment off: only the greyed COD button.
  const page = await open('dawn', { brixOn: true, cfg: { drawerPlacement: 'replace', minOrder: 20000, rangePayOnline: false } });
  await page.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => window.testCart());
  await page.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
  await settle(page, 500);
  const brix = await page.evaluate(() => ({
    disabled: document.querySelector('#cc-cod-slot [data-brix-cod-btn]')?.disabled,
    checkoutShown: getComputedStyle(document.getElementById('cc-checkout-wrap')).display !== 'none',
  }));
  check('BRIX drawer, online payment off below the minimum: only the greyed COD button', brix.disabled === true && brix.checkoutShown === false, JSON.stringify(brix));
  await page.screenshot({ path: path.join(shotDir, '11-brix-below-min.png') });
  allErrors.push(...page.errors);
  await page.context().close();
}

/* 12. Phone width */
{
  const page = await open('dawn', { viewport: { width: 390, height: 844 }, cfg: { drawerPlacement: 'replace' } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check('phone width: COD fills the drawer width, no sideways scroll', s.buttons === 1 && s.btnWidth > 300 && !overflow, `${s.btnWidth}px`);
  await done(page, '12-phone');
}

/* 13. Each place's own button look (COD → Customize: cart drawer / product page / combo page) */
{
  const looks = {
    drawer: { style: 'filled', bg: '#0c7a43', color: '#ffffff', fontSize: 17, bold: true, uppercase: true, icon: true, radius: 20 },
    product: { style: 'outline', bg: '#1d4ed8', color: '#ffffff', fontSize: 14, bold: true, uppercase: false, icon: false, radius: 6 },
    combo: { style: 'minimal', bg: '#be185d', color: '#ffffff', fontSize: 16, bold: false, uppercase: false, icon: true, radius: 4 },
  };
  const page = await open('dawn', { cfg: { buttons: { looks, comboText: 'Pay cash' } } });
  await waitButton(page);
  const s = await look(page, DAWN_CO);
  const type = await page.evaluate(() => {
    const b = document.querySelector('[data-brix-cod-drawer] [data-brix-cod-btn]');
    return { size: getComputedStyle(b).fontSize, icon: Boolean(b.querySelector('svg')) };
  });
  check('looks: the drawer button uses the cart drawer look (colour, corners, size, capitals, icon)',
    s.bg === 'rgb(12, 122, 67)' && s.radius === '20px' && s.transform === 'uppercase' && type.size === '17px' && type.icon, JSON.stringify({ ...type, bg: s.bg, radius: s.radius, transform: s.transform }));
  const combo = await page.evaluate(() => window.BrixCod.comboButton());
  check('looks: combo pages get their own look and text from BrixCod.comboButton()',
    combo && combo.text === 'Pay cash' && /color:#be185d/.test(combo.css) && /background:transparent/.test(combo.css) && /border-radius:4px/.test(combo.css) && /font-weight:500/.test(combo.css) && /<svg/.test(combo.icon), JSON.stringify(combo && { text: combo.text, css: combo.css }));
  await page.context().close();

  // Drawer off: the combo page still gets its button.
  const off = await open('dawn', { cfg: { surfaces: { drawer: false, product: true, combo: true }, buttons: { looks } } });
  await settle(off, 1200);
  const offCombo = await off.evaluate(() => window.BrixCod.comboButton());
  check('looks: with the cart drawer off, combo pages still get their COD button', Boolean(offCombo) && (await look(off, DAWN_CO)).buttons === 0);
  allErrors.push(...off.errors);
  await off.context().close();
}

/* 15. The theme drawer's own Checkout text */
{
  const page = await open('dawn', { cfg: { drawerCheckoutText: 'Pay online {price}' } });
  await waitButton(page);
  await settle(page, 600);
  const co = await page.evaluate(() => document.querySelector('#CartDrawer-Checkout').textContent);
  check('Checkout text: the theme drawer\'s Checkout says "Pay online ₹1,299"', co === 'Pay online ₹1,299', co);
  await page.evaluate(() => window.rerender('₹1,299.00'));
  await settle(page, 1200);
  check('Checkout text: kept after the theme redraws its drawer', await page.evaluate(() => document.querySelector('#CartDrawer-Checkout').textContent) === 'Pay online ₹1,299');
  await done(page, '15-checkout-text');
}

/* 16. A theme that draws Checkout's label with CSS ::after, and an order discount */
{
  const page = await open('csslabel', { cfg: { drawerCheckoutText: 'Prepaid {price}', drawerPlacement: 'above' } });
  page.state.cartDiscount = 19000; // 15% off storewide-style order discount: ₹1,299 → ₹1,109
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('cart:updated')));
  await waitButton(page);
  await settle(page, 1500);
  const seen = await page.evaluate(() => {
    const b = document.querySelector('#CartDrawer-Checkout');
    return { text: b.textContent, after: getComputedStyle(b, '::after').content, shopPay: getComputedStyle(document.querySelector('.shop-pay'), '::before').content };
  });
  check('CSS label theme: what shoppers see (::after) is "Prepaid ₹…", not "Proceed to Checkout"', /^"Prepaid ₹[\d,]+"$/.test(seen.after) && seen.text.startsWith('Prepaid'), JSON.stringify(seen));
  check('CSS label theme: an empty ::before / ::after (borders, effects) is left alone', seen.shopPay === '""' || seen.shopPay === "''", seen.shopPay);
  const cod = (await look(page, DAWN_CO)).text;
  check('price tags use the cart total after its discounts', seen.after === '"Prepaid ₹1,109"' || /1,109/.test(seen.after), `${seen.after} | ${cod}`);
  await done(page, '16-css-label');
}

/* 14. Price tags in the button texts, and the combo page position */
{
  // ₹1,299 cart + ₹40 COD fee
  const page = await open('dawn', { cfg: { buttons: { drawerText: 'Buy it for {cod_price} COD', comboText: 'Pay {{cod_price}} cash' }, comboPlacement: 'replace' } });
  await waitButton(page);
  let s = await look(page, DAWN_CO);
  check('price tags: drawer button says "Buy it for ₹1,339 COD" (cart + fee), with no separate fee line', s.text === 'Buy it for ₹1,339 COD', s.text);
  page.state.cart = [line('tee', 999)];
  await page.evaluate(() => { window.rerender('₹999.00'); document.dispatchEvent(new CustomEvent('cart:updated')); });
  await settle(page, 1500);
  s = await look(page, DAWN_CO);
  check('price tags: follow the cart (₹999 + ₹40)', s.text === 'Buy it for ₹1,039 COD', s.text);
  const combo = await page.evaluate(() => window.BrixCod.comboButton().then((b) => ({ placement: b.placement, codFee: b.codFee, text: b.text, label: b.label(1500) })));
  check('combo: BrixCod.comboButton() gives the position, fee and a price-filled text', combo.placement === 'replace' && combo.codFee === 40 && combo.text === 'Pay {{cod_price}} cash' && combo.label === 'Pay ₹1,540 cash', JSON.stringify(combo));
  await done(page, '14-price-tags');

  const plain = await open('dawn');
  await waitButton(plain);
  const def = await plain.evaluate(() => window.BrixCod.comboButton().then((b) => ({ placement: b.placement, label: b.label(1500) })));
  check('combo: Below Checkout by default; text without tags unchanged', def.placement === 'below' && def.label === 'Cash on Delivery', JSON.stringify(def));
  allErrors.push(...plain.errors);
  await plain.context().close();
}

/* 16. COD's "Checkout button text" also relabels the BRIX Cart Drawer's Checkout */
{
  const page = await open('dawn', { brixOn: true, cfg: { drawerPlacement: 'above', drawerCheckoutText: 'Pay online {price}' } });
  await page.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => window.testCart());
  await page.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
  await settle(page, 600);
  const label = await page.evaluate(() => {
    const wrap = document.getElementById('cc-checkout-wrap');
    const l = wrap && wrap.querySelector('[data-cc-checkout-label]');
    return { text: l ? l.textContent : null, arrow: wrap ? /→/.test(wrap.textContent) : false };
  });
  check('BRIX drawer: Checkout shows COD\'s "Pay online {price}" text with the price, arrow kept', label.text && /^Pay online ₹1,299/.test(label.text) && label.arrow, JSON.stringify(label));
  allErrors.push(...page.errors);
  await page.context().close();

  const plain = await open('dawn', { brixOn: true, cfg: { drawerPlacement: 'above' } });
  await plain.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await plain.evaluate(() => window.testCart());
  await plain.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
  await settle(plain, 500);
  const own = await plain.evaluate(() => document.querySelector('#cc-checkout-wrap [data-cc-checkout-label]')?.textContent);
  check('BRIX drawer: empty COD text keeps the Cart Editor\'s own Checkout text', own === 'Checkout Now', own);
  allErrors.push(...plain.errors);
  await plain.context().close();
}

/* 17. The BRIX prepaid discount in the cart: the BRIX drawer's COD price leaves it out, the summary names it */
{
  const prepaidCart = (page, title = 'Prepaid discount') => {
    page.state.cartDiscount = 12990; // 10% of ₹1,299
    page.state.cartLevel = [{ type: '', title, value: '10.0', value_type: 'percentage', total_allocated_amount: 12990 }];
  };
  const seen = (page) => page.evaluate(() => ({
    cod: document.querySelector('#cc-cod-slot [data-brix-cod-btn]')?.textContent.trim(),
    checkout: document.querySelector('#cc-checkout-wrap [data-cc-checkout-label]')?.textContent,
    // The label text without the phone "Details" toggle (Phone layout's fold).
    summary: [...document.querySelectorAll('#cc-drawer .bxcd-summary > span')].map((e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()).filter(Boolean),
    count: [...document.querySelectorAll('#cc-drawer span')].map((e) => e.textContent.trim()).find((t) => /^\d+ ITEMS?$/.test(t)),
  }));
  const openDrawer = async (page) => {
    await page.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
    await page.evaluate(() => window.testCart());
    await page.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
    await settle(page, 600);
  };
  const cfg = { drawerPlacement: 'above', drawerCheckoutText: 'Pay Now {price}', buttons: { drawerText: 'Cash on Delivery {cod_price}' }, productPayment: { prepaid: { percent: 10, title: 'Prepaid discount' } } };

  const page = await open('dawn', { brixOn: true, cfg });
  prepaidCart(page);
  await openDrawer(page);
  let s = await seen(page);
  check('prepaid in cart: COD button = ₹1,299 + ₹40 fee (no prepaid saving on COD), not ₹1,169.10 + ₹40', s.cod === 'Cash on Delivery ₹1,339', JSON.stringify(s));
  check('prepaid in cart: Pay Now keeps the prepaid price ₹1,169.10', /^Pay Now ₹1,169\.1/.test(s.checkout || ''), s.checkout);
  check('prepaid in cart: summary = Subtotal ₹1,299, Prepaid discount -₹129.90, Total ₹1,169.10',
    s.summary[0] === 'Subtotal' && /1,299/.test(s.summary[1]) && s.summary[2] === 'Prepaid discount' && /^-.*129\.9/.test(s.summary[3]) && s.summary.includes('Total') && /1,169\.1/.test(s.summary[s.summary.length - 1]), JSON.stringify(s.summary));
  check('item count: two lines of one unit = "2 ITEMS"', s.count === '2 ITEMS', s.count);
  allErrors.push(...page.errors);
  await page.context().close();

  // cod_storefront.php from before this change sends no title: matched by the same percent.
  const old = await open('dawn', { brixOn: true, cfg: { ...cfg, productPayment: { prepaid: { percent: 10 } } } });
  prepaidCart(old, 'Pay online offer');
  old.state.cart = old.state.cart.map((l) => ({ ...l, quantity: 2 }));
  await openDrawer(old);
  s = await seen(old);
  check('prepaid in cart (no title sent): still left out of the COD price', s.cod === 'Cash on Delivery ₹1,339', JSON.stringify(s));
  check('item count: units, not lines (2 lines × 2 = "4 ITEMS")', s.count === '4 ITEMS', s.count);
  allErrors.push(...old.errors);
  await old.context().close();

  // "Create the discount" off (show only): Shopify's cart has no prepaid
  // discount, the online price still shows it; COD stays at the full price.
  const shown = await open('dawn', { brixOn: true, cfg: { ...cfg, productPayment: { cards: false, prepaid: { percent: 10, title: 'Prepaid discount', showOnly: true } } } });
  await openDrawer(shown);
  s = await seen(shown);
  check('show only: Pay Now shows the prepaid price ₹1,169.10 (no discount in the cart)', /^Pay Now ₹1,169\.1/.test(s.checkout || ''), s.checkout);
  check('show only: COD button = ₹1,299 + ₹40 fee', s.cod === 'Cash on Delivery ₹1,339', JSON.stringify(s));
  allErrors.push(...shown.errors);
  await shown.context().close();

  // Shiprocket shop: Checkout hands the cart to Shiprocket with a one-time
  // code for the prepaid saving (Shiprocket can't run the Function).
  const clickCheckout = (pg) => pg.evaluate(() => {
    const b = document.querySelector('#cc-checkout-wrap #cc-standard-checkout-btn, #cc-checkout-wrap button, #cc-checkout-wrap a');
    b.click();
    return b.id || b.tagName;
  });
  const sr = await open('dawn', { brixOn: true, shiprocket: true, cfg });
  prepaidCart(sr);
  sr.state.cart = [{ ...sr.state.cart[0] }, { ...sr.state.cart[1] }, { ...sr.state.cart[0], variant_id: 999, final_line_price: 0, properties: { _brixReward: 'true' } }];
  await openDrawer(sr);
  await clickCheckout(sr);
  await sr.waitForFunction(() => window.__sr.length > 0, null, { timeout: 5000 }).catch(() => null);
  let calls = await sr.evaluate(() => window.__sr);
  const req = sr.net.codeRequests[0];
  check('Shiprocket: drawer Checkout sends the cart with the prepaid code', calls.length === 1 && calls[0].kind === 'cart' && calls[0].coupon === 'PPTESTCODE01', JSON.stringify(calls));
  check('Shiprocket: the code covers the paid lines only (free reward gift left out)', req && req.items.length === 2 && !req.items.some((i) => i.variantId === 999), JSON.stringify(req));
  allErrors.push(...sr.errors);
  await sr.context().close();

  const srFail = await open('dawn', { brixOn: true, shiprocket: true, cfg });
  prepaidCart(srFail);
  srFail.state.codeFails = true;
  await openDrawer(srFail);
  await clickCheckout(srFail);
  await srFail.waitForFunction(() => location.pathname === '/checkout', null, { timeout: 5000 }).catch(() => null);
  calls = await srFail.evaluate(() => window.__sr || []).catch(() => []);
  check('Shiprocket: code can\'t be made → Shopify checkout (where the saving applies), not Shiprocket at full price', srFail.net.navigations.includes('/checkout') && calls.length === 0, JSON.stringify({ nav: srFail.net.navigations, calls }));
  allErrors.push(...srFail.errors);
  await srFail.context().close();

  const srNone = await open('dawn', { brixOn: true, shiprocket: true, cfg });
  await openDrawer(srNone);
  await clickCheckout(srNone);
  await srNone.waitForFunction(() => window.__sr.length > 0, null, { timeout: 5000 }).catch(() => null);
  calls = await srNone.evaluate(() => window.__sr);
  check('Shiprocket: no prepaid saving in the cart → no code asked, Shiprocket as before', calls.length === 1 && calls[0].coupon === null && srNone.net.codeRequests.length === 0, JSON.stringify(calls));
  allErrors.push(...srNone.errors);
  await srNone.context().close();

  // "Hide decimals in prices": the drawer's summary and Pay Now are whole rupees.
  const whole = await open('dawn', { brixOn: true, cfg, wholePrices: true });
  prepaidCart(whole);
  await openDrawer(whole);
  s = await seen(whole);
  check('hide decimals: summary ₹1,299 / -₹130 / ₹1,169, Pay Now ₹1,169, COD ₹1,339', s.summary.join('|') === 'Subtotal|₹1,299|Prepaid discount|-₹130|Total|₹1,169' && /^Pay Now ₹1,169$/.test(s.checkout || '') && s.cod === 'Cash on Delivery ₹1,339', JSON.stringify(s));
  allErrors.push(...whole.errors);
  await whole.context().close();

  // Any other order discount (no prepaid offer live) stays in the COD price as before.
  const other = await open('dawn', { brixOn: true, cfg: { ...cfg, productPayment: undefined } });
  prepaidCart(other, 'Summer sale');
  await openDrawer(other);
  s = await seen(other);
  check('other order discount: COD price after it (₹1,169.10 + ₹40), summary names it', s.cod === 'Cash on Delivery ₹1,209.10' && s.summary.includes('Summer sale'), JSON.stringify(s));
  allErrors.push(...other.errors);
  await other.context().close();
}

/* 18. A % COD fee from an order value: the drawer button follows the cart */
{
  // ₹1,299 cart: 10% from ₹1,000 → ₹129.90; ₹999 cart → the fixed ₹80.
  const page = await open('dawn', { cfg: { codFee: 80, codFeePercent: 10, codFeePercentFrom: 1000, buttons: { drawerText: 'Buy it for {cod_price} COD' } } });
  await waitButton(page);
  let s = await look(page, DAWN_CO);
  check('% fee: ₹1,299 cart → "Buy it for ₹1,428.90 COD"', /^Buy it for ₹1,428\.9/.test(s.text), s.text);
  page.state.cart = [line('tee', 999)];
  await page.evaluate(() => { window.rerender('₹999.00'); document.dispatchEvent(new CustomEvent('cart:updated')); });
  await settle(page, 1500);
  s = await look(page, DAWN_CO);
  check('% fee: below ₹1,000 → the fixed ₹80 (₹1,079)', s.text === 'Buy it for ₹1,079 COD', s.text);
  allErrors.push(...page.errors);
  await page.context().close();

  const hint = await open('dawn', { cfg: { codFee: 80, codFeePercent: 10, codFeePercentFrom: 1000, buttons: { drawerText: 'COD (+{cod_fee})' } } });
  await waitButton(hint);
  s = await look(hint, DAWN_CO);
  check('% fee: {cod_fee} in the button text shows the % amount (₹129.90)', /\(\+₹129\.9/.test(s.text), s.text);
  allErrors.push(...hint.errors);
  await hint.context().close();
}

/* 15. Cart drawer COD button padding (COD → Customize → Cart drawer button → Button size) */
{
  const padOf = (page) => page.evaluate(() => {
    const b = document.querySelector('[data-brix-cod-drawer] [data-brix-cod-btn]');
    if (!b) return null;
    const cs = getComputedStyle(b);
    return { pt: cs.paddingTop, pl: cs.paddingLeft };
  });
  const sized = await open('dawn', { cfg: { buttons: { looks: { drawer: { style: 'filled', bg: '#0c7a43', color: '#ffffff', fontSize: 15, bold: true, uppercase: false, icon: true, radius: 12, paddingY: 22, paddingX: 30 } } } } });
  await waitButton(sized);
  const p = await padOf(sized);
  check('drawer COD button: the merchant\'s padding', p && p.pt === '22px' && p.pl === '30px', JSON.stringify(p));
  allErrors.push(...sized.errors);
  await sized.context().close();

  const plain = await open('dawn');
  await waitButton(plain);
  const d = await padOf(plain);
  check('drawer COD button: settings from before keep 14px / 16px', d && d.pt === '14px' && d.pl === '16px', JSON.stringify(d));
  allErrors.push(...plain.errors);
  await plain.context().close();
}

/* 19. Continue shopping (COD → Customize → Cart drawer; Cart Editor → Checkout Button) */
{
  const CONT = '[data-brix-cod-continue] [data-brix-cod-continue-btn]';
  const order = (page, coSel) => page.evaluate(({ coSel, CONT }) => {
    const co = document.querySelector(coSel);
    const slot = document.querySelector('[data-brix-cod-drawer], #cc-cod-slot');
    const cont = document.querySelector(CONT) || document.querySelector('#cc-continue-btn');
    if (!co || !cont) return { cont: Boolean(cont) };
    const after = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING); // b before a
    const cs = getComputedStyle(cont);
    return {
      cont: true,
      text: cont.textContent.trim(),
      belowBoth: after(cont, co) && after(cont, slot),
      aboveBoth: after(co, cont) && after(slot, cont),
      transform: cs.textTransform,
      shadow: cs.boxShadow,
      bg: cs.backgroundColor,
      width: Math.round(cont.getBoundingClientRect().width),
      coWidth: Math.round(co.getBoundingClientRect().width),
      count: document.querySelectorAll(CONT).length + document.querySelectorAll('#cc-continue-btn').length,
    };
  }, { coSel, CONT });

  // Off by default: nothing added.
  const off = await open('dawn');
  await waitButton(off);
  check('continue shopping: off by default (theme drawer)', (await order(off, DAWN_CO)).cont === false);
  allErrors.push(...off.errors);
  await off.context().close();

  // Theme drawer, below (default), outline: closes the drawer with its close button.
  const below = await open('dawn', { cfg: { drawerContinue: { enabled: true, text: 'Keep shopping', placement: 'below', style: 'outline', bg: '#0d6b4c', fontSize: 14, radius: 8, paddingY: 12, action: 'close', url: '' } } });
  await below.evaluate(() => {
    const x = document.createElement('button');
    x.className = 'drawer__close'; x.type = 'button'; x.textContent = '×';
    x.onclick = () => { window.__closed = true; };
    document.querySelector('.drawer__header').appendChild(x);
  });
  await waitButton(below);
  await below.waitForSelector(CONT, { timeout: 5000 }).catch(() => null);
  let o = await order(below, DAWN_CO);
  check('continue shopping (theme drawer): below Checkout and COD, full width, theme CSS kept off', o.cont && o.belowBoth && o.transform === 'none' && /inset/.test(o.shadow) && Math.abs(o.width - o.coWidth) < 2, JSON.stringify(o));
  await below.screenshot({ path: path.join(shotDir, 'continue-theme.png') });
  await below.click(CONT);
  const closed = await below.evaluate(() => window.__closed === true);
  check('continue shopping (theme drawer): tap = the theme\'s close button', closed);
  // Dawn redraws its drawer after a cart change: put back once.
  await below.evaluate(() => { window.rerender('₹1,299.00'); document.querySelector('.drawer__header').innerHTML += ''; });
  await settle(below, 1500);
  o = await order(below, DAWN_CO);
  check('continue shopping (theme drawer): back after the theme redraws, only once', o.cont && o.count === 1, JSON.stringify(o));
  allErrors.push(...below.errors);
  await below.context().close();

  // Theme drawer, above, link to a page.
  const above = await open('dawn', { cfg: { drawerPlacement: 'below', drawerContinue: { enabled: true, text: 'Shop new arrivals', placement: 'above', style: 'filled', bg: '#222222', color: '#ffffff', action: 'link', url: '/collections/new' } } });
  await waitButton(above);
  await above.waitForSelector(CONT, { timeout: 5000 }).catch(() => null);
  o = await order(above, DAWN_CO);
  check('continue shopping (theme drawer): above Checkout and COD (COD below Checkout)', o.cont && o.aboveBoth && o.bg === 'rgb(34, 34, 34)', JSON.stringify(o));
  const nav = above.waitForURL('**/collections/new', { timeout: 4000 }).then(() => true).catch(() => false);
  await above.click(CONT);
  check('continue shopping (theme drawer): "Open a page" goes to /collections/new', await nav, above.url());
  allErrors.push(...above.errors);
  await above.context().close();

  // BRIX drawer: the Cart Editor's own button (checkout_button_style.continueShopping).
  const editor = await open('dawn', { brixOn: true, brixData: { checkout_button_style: JSON.stringify({ backgroundColor: '#111111', continueShopping: { enabled: true, text: 'Back to the shop', placement: 'above', style: 'link', bg: '#333333' } }) } });
  await editor.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await editor.evaluate(() => window.testCart());
  await editor.waitForSelector('#cc-cod-slot [data-brix-cod-btn]', { timeout: 6000 }).catch(() => null);
  await settle(editor, 500);
  o = await order(editor, '#cc-checkout-wrap');
  check('continue shopping (BRIX drawer, Cart Editor): above Checkout and COD, as a link, theme CSS kept off', o.cont && o.text === 'Back to the shop' && o.aboveBoth && o.transform === 'none', JSON.stringify(o));
  await editor.click('#cc-continue-btn');
  await settle(editor, 600);
  const open1 = await editor.evaluate(() => Boolean(document.querySelector('#cc-overlay.active')));
  check('continue shopping (BRIX drawer): tap closes the drawer', !open1);
  allErrors.push(...editor.errors);
  await editor.context().close();

  // BRIX drawer + COD's own on: COD's takes the place of the Cart Editor's.
  const both = await open('dawn', {
    brixOn: true,
    brixData: { checkout_button_style: JSON.stringify({ continueShopping: { enabled: true, text: 'Editor one', placement: 'above' } }) },
    cfg: { drawerContinue: { enabled: true, text: 'COD one', placement: 'below', style: 'outline', bg: '#0d6b4c', action: 'close' } },
  });
  await both.waitForFunction(() => window.__brixCartDrawerActive === true, null, { timeout: 5000 }).catch(() => null);
  await both.evaluate(() => window.testCart());
  await both.waitForSelector('#cc-footer-x, ' + CONT, { timeout: 6000 }).catch(() => null);
  await settle(both, 500);
  const shown = await both.evaluate((CONT) => ({
    editorShown: (() => { const w = document.getElementById('cc-continue-wrap'); return Boolean(w) && getComputedStyle(w).display !== 'none'; })(),
    cod: document.querySelector(CONT)?.textContent.trim() || null,
  }), CONT);
  o = await order(both, '#cc-checkout-wrap');
  check('continue shopping (BRIX drawer): COD\'s own replaces the Cart Editor\'s, below Pay now + COD', !shown.editorShown && shown.cod === 'COD one' && o.belowBoth, JSON.stringify({ ...shown, belowBoth: o.belowBoth }));
  await both.screenshot({ path: path.join(shotDir, 'continue-brix.png') });
  await both.click(CONT);
  await settle(both, 600);
  check('continue shopping (BRIX drawer, COD\'s): tap closes the drawer', !(await both.evaluate(() => Boolean(document.querySelector('#cc-overlay.active')))));
  allErrors.push(...both.errors);
  await both.context().close();
}

check('no page errors', allErrors.length === 0, allErrors.slice(0, 3).join(' | '));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed · screenshots in ${shotDir}`);
process.exit(failed.length ? 1 : 0);
