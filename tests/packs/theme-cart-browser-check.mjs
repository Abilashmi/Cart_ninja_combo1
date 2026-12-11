// Real-browser check: a Pack added while the BRIX Cart Drawer is off shows in the THEME's own
// cart drawer at once (it used to show only after a page reload).
//   node tests/packs/theme-cart-browser-check.mjs
// Loads extensions/cart-drawer/assets/packs_widget.js straight from disk; the storefront page,
// /api/packs-storefront, /cart/add.js, /cart.js and the section HTML are mocked. The themes are
// small stand-ins: Dawn's <cart-drawer> API (renderContents / getSectionsToRender), Horizon's
// cart:update event, a theme whose cart icon opens and loads its drawer, a theme with a cart
// page (no drawer), and a theme whose drawer opens on its own add events with a toggling icon.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const script = fs.readFileSync('extensions/cart-drawer/assets/packs_widget.js', 'utf8');
const API = 'http://api.test';
const tiers = [
  { quantity: 1, name: '', badge: '', discountType: 'none', discountValue: 0, subtotal: 80, discountAmount: 0, price: 80, savings: 0, effectiveUnitPrice: 80 },
  { quantity: 2, name: '', badge: '', discountType: 'percentage', discountValue: 5, subtotal: 160, discountAmount: 8, price: 152, savings: 8, effectiveUnitPrice: 76 },
];
const pack = {
  id: 7, version: 4, variantId: '200', productId: '100', template: 'same_variant', packType: 'same_variant', variantScope: 'selected', allowedVariantIds: ['200'], productTitle: 'Tee', variantTitle: 'M',
  productImage: '', basePrice: 80, available: true, maxQuantity: null, tiers,
  customization: { content: { heading: 'Choose Your Pack', cta: 'Add Pack to Cart', showBuyNow: false } },
  variants: [{ id: '200', title: 'M', price: 80, availableForSale: true, maxQuantity: null }],
};
const packsBody = { success: true, packs: [pack], currency: { code: 'INR', locale: 'en-IN' }, checkoutDiscount: { verified: true, state: 'active' }, preview: false };

const FORM = '<form action="/cart/add" method="post"><input type="hidden" name="id" value="200"><button type="submit" name="add">Add to cart</button></form>';
const PANEL = 'position:fixed;top:0;right:0;width:360px;height:100vh;background:#fff;visibility:hidden';

// Section HTML Shopify would return for each id, by the cart's contents after the add.
const SECTIONS = {
  'cart-drawer': '<div id="shopify-section-cart-drawer" class="shopify-section"><cart-drawer><div id="CartDrawer" class="cart-drawer"><div class="drawer__inner"><p class="line">Tee M x 2</p></div></div></cart-drawer></div>',
  'cart-icon-bubble': '<div id="shopify-section-cart-icon-bubble" class="shopify-section"><span class="cart-count-bubble"><span>2</span></span></div>',
  'main-cart': '<div id="shopify-section-main-cart" class="shopify-section"><cart-items-component data-section-id="main-cart"><p>Tee M x 2</p></cart-items-component></div>',
};

const THEMES = {
  dawn: `<header><a href="/cart" id="cart-icon-bubble"><span class="cart-count-bubble"><span>0</span></span></a></header>
    <main>${FORM}</main>
    <cart-drawer class="drawer is-empty"><div id="CartDrawer" class="cart-drawer"><div class="drawer__inner"><p>Your cart is empty</p></div></div></cart-drawer>
    <script>
      customElements.define('cart-drawer', class extends HTMLElement {
        getSectionsToRender() { return [{ id: 'cart-drawer', selector: '#CartDrawer' }, { id: 'cart-icon-bubble' }]; }
        setActiveElement(el) { this.activeElement = el; }
        getSectionInnerHTML(html, selector = '.shopify-section') { return new DOMParser().parseFromString(html, 'text/html').querySelector(selector).innerHTML; }
        renderContents(state) {
          window.__rendered = { key: state.key, items: state.items.length, sections: Object.keys(state.sections) };
          this.getSectionsToRender().forEach((section) => {
            const el = section.selector ? document.querySelector(section.selector) : document.getElementById(section.id);
            el.innerHTML = this.getSectionInnerHTML(state.sections[section.id], section.selector);
          });
          setTimeout(() => this.open());
        }
        open() { this.classList.add('active'); }
      });
      const PUB_SUB_EVENTS = { cartUpdate: 'cart-update' };
      function publish(name, data) { window.__published = { name, source: data.source, hasCart: Boolean(data.cartData && data.cartData.items) }; }
    </script>`,
  horizon: `<main>${FORM}</main><cart-drawer-component auto-open></cart-drawer-component>
    <cart-items-component data-section-id="main-cart"></cart-items-component>
    <script>document.addEventListener('cart:update', (e) => { window.__horizon = e.detail; });</script>`,
  // Opens and loads its drawer from the cart icon (Halo-style), counter in the header.
  icon: `<header><a href="/cart" class="header__cart-toggle" id="icon">Cart <span class="cart-count">0</span></a></header>
    <main>${FORM}</main>
    <div id="side-cart" class="side-cart" style="${PANEL}">empty</div>
    <script>
      document.getElementById('icon').addEventListener('click', async (e) => {
        e.preventDefault();
        window.__opens = (window.__opens || 0) + 1;
        const cart = await (await fetch('/cart.js')).json();
        const d = document.getElementById('side-cart');
        d.textContent = cart.item_count + ' items';
        d.style.visibility = 'visible';
      });
      window.__heard = { html: 0, doc: 0, win: 0 };
      document.documentElement.addEventListener('cart:refresh', () => { window.__heard.html += 1; });
      document.addEventListener('cart:refresh', () => { window.__heard.doc += 1; });
      window.addEventListener('cart:refresh', () => { window.__heard.win += 1; });
    </script>`,
  // Cart page, no drawer: the cart link has no script.
  page: `<header><a href="/cart" class="header__icon--cart">Cart</a></header><main>${FORM}</main>`,
  // Opens its drawer on its own add event (Archetype's ajaxProduct:added); its icon toggles.
  events: `<header><a href="/cart" class="js-drawer-open-cart" id="icon">Cart</a></header>
    <main>${FORM}</main>
    <div id="CartDrawer" class="drawer drawer--right" style="${PANEL}"></div>
    <script>
      const d = document.getElementById('CartDrawer');
      document.addEventListener('ajaxProduct:added', () => { d.textContent = 'built'; d.style.visibility = 'visible'; });
      document.getElementById('icon').addEventListener('click', (e) => {
        e.preventDefault();
        window.__toggles = (window.__toggles || 0) + 1;
        d.style.visibility = d.style.visibility === 'visible' ? 'hidden' : 'visible';
      });
    </script>`,
};

const browser = await chromium.launch();
async function open(theme, { brixDrawerOn = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  const page = await context.newPage();
  const calls = { add: [], cartPage: 0, sections: [] };
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('http://shop.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/cart/add.js') {
      const body = JSON.parse(route.request().postData());
      calls.add.push(body);
      const items = body.items.map((item) => ({ ...item, key: `${item.id}:abc`, variant_id: item.id }));
      const answer = { items };
      if (body.sections) answer.sections = Object.fromEntries(String(body.sections).split(',').map((id) => [id, SECTIONS[id] || null]));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(answer) });
    }
    if (url.pathname === '/cart.js') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ item_count: 2, items: [] }) });
    if (url.searchParams.get('sections')) {
      calls.sections.push(url.searchParams.get('sections'));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(Object.fromEntries(url.searchParams.get('sections').split(',').map((id) => [id, SECTIONS[id] || null]))) });
    }
    if (url.pathname === '/cart') { calls.cartPage += 1; return route.fulfill({ contentType: 'text/html', body: '<!doctype html><h1>Cart page</h1>' }); }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><body>${THEMES[theme]}
      <div data-brix-packs-root data-shop="demo.myshopify.com" data-product-id="100" data-api="${API}"></div>
      ${brixDrawerOn ? '<script>window.__brixCartDrawerActive = true;</script>' : ''}
      <script src="${API}/packs.js"></script></body></html>` });
  });
  await page.route(`${API}/packs.js`, (r) => r.fulfill({ contentType: 'application/javascript', body: script }));
  await page.route(`${API}/api/packs-storefront**`, (r) => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(packsBody) }));
  await page.goto('http://shop.test/products/tee');
  await page.waitForSelector('.brix-packs-widget [role="radio"]');
  return { page, context, calls, errors };
}

async function addPack(page) {
  await page.locator('.brix-packs-widget [role="radio"]').nth(1).click();
  await page.locator('.brix-packs-add').click();
  await page.waitForFunction(() => /Added to your cart/.test((document.querySelector('.brix-packs-msg') || {}).textContent || ''));
}

const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push(true); console.log('  ✓', name); } catch (e) { results.push(false); console.log('  ✗', name, '\n     ', String(e.message).split('\n').slice(0, 3).join(' | ')); }
};

console.log('\nBRIX Packs: the theme\'s own cart drawer after an add (BRIX drawer off)');

await check('Dawn: the add asks for the drawer sections, the drawer is redrawn with the Pack and opens, Dawn\'s cartUpdate goes out', async () => {
  const { page, context, calls, errors } = await open('dawn');
  await addPack(page);
  assert.equal(calls.add.length, 1);
  assert.equal(calls.add[0].sections, 'cart-drawer,cart-icon-bubble');
  assert.equal(calls.add[0].sections_url, '/products/tee');
  assert.equal(calls.add[0].items[0].quantity, 2);
  await page.waitForFunction(() => document.querySelector('cart-drawer.active'), null, { timeout: 3000 });
  assert.match(await page.locator('#CartDrawer').innerText(), /Tee M x 2/);
  assert.equal(await page.locator('cart-drawer').evaluate((n) => n.classList.contains('is-empty')), false);
  assert.match(await page.locator('#cart-icon-bubble').innerText(), /2/);
  const rendered = await page.evaluate(() => window.__rendered);
  assert.equal(rendered.key, '200:abc', 'cart-notification needs the added line\'s key');
  assert.deepEqual(await page.evaluate(() => window.__published), { name: 'cart-update', source: 'product-form', hasCart: true });
  assert.equal(calls.sections.length, 0, 'sections came with the add');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('BRIX drawer on: the add is as before (no theme sections) and the theme\'s drawer is left alone', async () => {
  const { page, context, calls, errors } = await open('dawn', { brixDrawerOn: true });
  await addPack(page);
  assert.deepEqual(Object.keys(calls.add[0]), ['items']);
  await page.waitForTimeout(700);
  assert.equal(await page.evaluate(() => window.__rendered || null), null);
  assert.equal(await page.locator('cart-drawer.active').count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('Horizon: the add asks for the cart items sections, cart:update carries them with the units added', async () => {
  const { page, context, calls, errors } = await open('horizon');
  await addPack(page);
  assert.equal(calls.add[0].sections, 'main-cart');
  await page.waitForFunction(() => window.__horizon, null, { timeout: 3000 });
  const detail = await page.evaluate(() => window.__horizon);
  assert.equal(detail.data.source, 'product-form-component');
  assert.equal(detail.data.itemCount, 2);
  assert.equal(detail.data.productId, '100');
  assert.match(detail.data.sections['main-cart'], /Tee M x 2/);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('other theme: the cart icon is tapped once, its drawer loads the cart and opens, the count is updated, the page stays', async () => {
  const { page, context, calls, errors } = await open('icon');
  await addPack(page);
  await page.waitForFunction(() => document.getElementById('side-cart').style.visibility === 'visible', null, { timeout: 3000 });
  assert.match(await page.locator('#side-cart').innerText(), /2 items/);
  assert.equal(await page.locator('.cart-count').innerText(), '2');
  assert.equal(await page.evaluate(() => window.__opens), 1);
  assert.equal(new URL(page.url()).pathname, '/products/tee');
  assert.equal(calls.cartPage, 0);
  assert.deepEqual(await page.evaluate(() => window.__heard), { html: 1, doc: 1, win: 1 }, 'cart:refresh once on <html>, document and window');
  assert.deepEqual(errors, []);
  await context.close();
});

await check('cart page theme (no drawer): the cart link\'s tap is cancelled, the shopper stays on the product', async () => {
  const { page, context, calls, errors } = await open('page');
  await addPack(page);
  await page.waitForTimeout(1200);
  assert.equal(new URL(page.url()).pathname, '/products/tee');
  assert.equal(calls.cartPage, 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await check('theme opening its drawer on its own add event: the icon is not tapped (it would close it again)', async () => {
  const { page, context, errors } = await open('events');
  await addPack(page);
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('#CartDrawer').evaluate((n) => n.style.visibility), 'visible');
  assert.equal(await page.locator('#CartDrawer').innerText(), 'built');
  assert.equal(await page.evaluate(() => window.__toggles || 0), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
if (passed !== results.length) process.exit(1);
