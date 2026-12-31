/* eslint-env node */
// Browser check for the COD customizer (app/routes/app.cod_.customize.jsx), outside
// Shopify: server modules are stubbed and loader data is mocked, then Playwright renders it.
// Run from the repo root: node tests/cod/customize-page-browser-check.mjs [live|off]   (W=<width> to resize)
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { sanitizeCodSettings } from '../../app/utils/cod.shared.js';
import { shippingFromSimple } from '../../app/utils/shipping.shared.js';

const ROOT = process.cwd();
const OUT = path.join(os.tmpdir(), 'brix-cod-customize-check');
fs.mkdirSync(OUT, { recursive: true });

const STUBS = {
  'shopify.server': 'export const authenticate = {};',
  'plan-permissions.server': 'export const getShopPlan = () => {};',
  'otp-purchase.server': 'export const startOtpPurchase = () => {}, confirmOtpPurchase = () => ({}), reconcileOtpPurchases = () => 0;',
  'currency.server': 'export const getShopCurrency = () => {};',
  'prepaid-discount-shopify.server': 'export const syncPrepaidDiscount = () => {}, prepaidRuntime = () => ({});',
  'cod.server': 'export class CodError extends Error {}; export const getCodSettings=()=>{}, getCodSettingsWithRuntime=()=>{}, saveCodSettings=()=>{}, syncCodRuntime=()=>{}, listCodOrders=()=>{}, summarizeCodOrders=()=>({}), getCodSecrets=()=>{}, getCodSecretsStatus=()=>{}, saveCodSecrets=()=>{}, msg91Creds=()=>({}), getCodShipping=()=>{}, saveCodShipping=()=>{}, loadUnlistedBlocked=()=>{}, getOtpWalletSummary=()=>{}, startOtpRecharge=()=>{};',
  'cod-tracking.server': 'export const sendCodTestEvents = () => {};',
  'cod-sms.server': 'export const smsProviderStatus = () => {}, otpWalletOn = () => false, otpWalletRechargeOn = () => false, OTP_PRICE_PAISE = 50;',
  'discounts.server': 'export const listActiveDiscounts = async () => [];',
};

const stubPlugin = {
  name: 'stubs',
  setup(b) {
    b.onResolve({ filter: /\.server$/ }, (args) => ({ path: path.basename(args.path), namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path] || '', loader: 'js' }));
    b.onResolve({ filter: /^react-router$/ }, () => ({ path: 'rr', namespace: 'rr' }));
    b.onLoad({ filter: /.*/, namespace: 'rr' }, () => ({
      contents: `import { useState } from 'react';
        export const useLoaderData = () => window.__DATA__;
        export const useRouteError = () => null;
        export const useNavigate = () => (to) => { window.__NAV__ = to; };
        export const useSearchParams = () => [new URLSearchParams(window.__SEARCH__ || '')];
        export const useFetcher = () => { const [s] = useState({ state: 'idle', data: null, submit: (b) => { window.__SUBMITTED__ = b; } }); return s; };`,
      loader: 'js', resolveDir: ROOT,
    }));
    b.onResolve({ filter: /^@shopify\/shopify-app-react-router\/server$/ }, () => ({ path: 'b', namespace: 'boundary' }));
    b.onLoad({ filter: /.*/, namespace: 'boundary' }, () => ({ contents: 'export const boundary = { error: () => null, headers: () => ({}) };', loader: 'js' }));
  },
};

fs.writeFileSync(path.join(OUT, 'entry.jsx'), `
import { createRoot } from 'react-dom/client';
import { AppProvider } from '@shopify/polaris';
import en from '@shopify/polaris/locales/en.json';
import Page from '${path.join(ROOT, 'app/routes/app.cod_.customize.jsx').replace(/\\/g, '/')}';
createRoot(document.getElementById('root')).render(<AppProvider i18n={en}><Page /></AppProvider>);
`);

await build({
  entryPoints: [path.join(OUT, 'entry.jsx')],
  bundle: true, outfile: path.join(OUT, 'bundle.js'), format: 'iife', jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"development"' }, plugins: [stubPlugin], logLevel: 'error',
  nodePaths: [path.join(ROOT, 'node_modules')],
});

const css = fs.readFileSync(path.join(ROOT, 'node_modules/@shopify/polaris/build/esm/styles.css'), 'utf8');
const js = fs.readFileSync(path.join(OUT, 'bundle.js'), 'utf8');

const now = Date.now();
const day = 86400000;
const statuses = ['pending', 'paid', 'paid', 'pending', 'cancelled', 'paid', 'pending'];
const lifecycles = ['shipped', 'paid', 'paid', 'rto', 'cancelled', 'paid', 'placed'];
const sent = [{ ga4: 'sent', meta: 'sent' }, { ga4: 'no_consent', meta: 'no_consent' }, { ga4: 'no_client_id', meta: 'sent' }, { ga4: 'failed', meta: 'rejected' }];
const sources = ['drawer', 'product', 'combo'];
const names = ['Ananya Rao', 'Rohit Sharma', 'Priya Nair', 'Vikram Singh', 'Meera Iyer', 'Arjun Mehta', 'Kavya Reddy'];
const orders = Array.from({ length: 18 }, (_, i) => ({
  orderNumericId: 5000 + i, orderName: `#${1047 - i}`, customer: names[i % names.length], phone: `98XXXX${String(3210 + i).slice(-4)}`,
  phoneVerified: i % 3 !== 2, pincode: String(560001 + i * 7), source: sources[i % 3], total: 499 + ((i * 337) % 2500),
  currency: 'INR', status: statuses[i % statuses.length], lifecycle: lifecycles[i % lifecycles.length], tracking: sent[i % sent.length], createdAt: new Date(now - Math.floor(i * 0.7) * day - i * 3600000).toISOString(),
}));
const sum = (l) => l.reduce((a, o) => a + o.total, 0);
const scenario = process.argv[2] || 'live';
const settings = {
  enabled: scenario !== 'off', surfaces: { drawer: true, product: true, combo: scenario !== 'live' ? true : false },
  codFee: 49, shippingFee: 60, freeShippingAbove: 999, minOrder: 299, maxOrder: 5000, requireOtp: true, dailyLimitPerPhone: 3,
  blockedPincodes: ['744101', '744102', '682551'], excludedProductTags: ['no-cod', 'pre-order'], allowCoupons: true,
  prepaidNudgeText: 'Pay online and get 5% off with code PREPAID5.', orderTags: ['COD'],
  buttons: { drawerText: 'Cash on Delivery', productText: 'Buy with Cash on Delivery', bg: '#0d6b4c', color: '#ffffff' },
  tracking: { ga4Id: '', metaPixelId: '123456789012345', metaContentId: 'shopify', dataLayer: true },
};
const data = {
  // As the loader sends it: getCodSettings() always returns sanitized settings.
  shop: 'demo.myshopify.com', settings: sanitizeCodSettings(settings), orders: scenario === 'empty' ? [] : orders,
  stats: scenario === 'empty' ? { count: 0, toCollect: 0, collected: 0, paidCount: 0, cancelledCount: 0, cancelRate: 0 } : {
    count: orders.length, toCollect: sum(orders.filter((o) => o.status === 'pending')), collected: sum(orders.filter((o) => o.status === 'paid')),
    paidCount: orders.filter((o) => o.status === 'paid').length, cancelledCount: orders.filter((o) => o.status === 'cancelled').length,
    cancelRate: Math.round((orders.filter((o) => o.status === 'cancelled').length / orders.length) * 100),
  },
  // A store that never saved dynamic shipping: the loader sends what the one price charges.
  shipping: shippingFromSimple(settings), shippingStored: false, shippingLoadError: null,
  loadError: null, planState: scenario === 'warn' ? 'preview' : 'enabled', currencyCode: 'INR',
  sms: { configured: scenario === 'live', source: scenario === 'live' ? 'server' : null }, hasOrderScope: true,
  // BRIX's OTP SMS, prepaid: 240 codes left.
  wallet: { balancePaise: 12000, pricePaise: 50, messagesLeft: 240 },
  secretsStatus: { ga4ApiSecret: { set: false, last4: '' }, metaCapiToken: { set: true, last4: 'x9Zq' }, metaTestCode: { set: false, last4: '' } },
  couponOptions: [
    { code: 'SAVE10', title: 'Save 10%', summary: '10% off entire order • Minimum purchase of ₹999.00' },
    { code: 'WELCOME50', title: 'Welcome ₹50', summary: '₹50.00 off entire order • For first order' },
  ],
};

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const browser = await chromium.launch();
const width = Number(process.env.W || 1400);
const page = await browser.newPage({ viewport: { width, height: Number(process.env.H || 1000) } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const html = `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style><style>body{background:#f1f1f1;margin:0}</style></head><body><div id="root"></div><script>window.__DATA__=${JSON.stringify(data)}</script><script>${js}</script></body></html>`;
await page.route('https://admin.test/**', (route) => {
  const p = new URL(route.request().url()).pathname;
  if (p === '/brix-logo.png') return route.fulfill({ contentType: 'image/png', body: fs.readFileSync(path.join(ROOT, 'public/brix-logo.png')) });
  return route.fulfill({ contentType: 'text/html', body: html });
});
await page.goto('https://admin.test/app/cod/customize');
await page.waitForSelector('.bcz-side');
await page.waitForTimeout(500);
const shot = (n, opts = {}) => page.screenshot({ path: path.join(os.tmpdir(), `cod-customize-${scenario}-${width}-${n}.png`), ...opts });
const row = (label) => page.locator('.bcz-row').filter({ has: page.locator('.bcz-row-l', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
const openSec = async (label) => {
  const r = row(label);
  if ((await r.getAttribute('aria-expanded')) !== 'true') await r.click();
  await page.waitForTimeout(200);
};
const badge = (label) => row(label).locator('.bcz-badge').textContent().catch(() => '');
const pv = () => page.evaluate(() => {
  const btns = [...document.querySelectorAll('.bcz-screen .bcod-dr-btns > *')];
  const cod = document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn');
  return {
    order: btns.map((b) => (b.classList.contains('cod-pv-btn') ? 'cod' : b.classList.contains('bcod-dr-continue') ? 'continue' : 'checkout')),
    codText: cod ? cod.textContent : null,
    codBg: cod ? getComputedStyle(cod).backgroundColor : null,
    codRadius: cod ? getComputedStyle(cod).borderRadius : null,
    codOpacity: cod ? getComputedStyle(cod).opacity : null,
  };
});

await shot('start');
const layout = await page.evaluate(() => {
  const side = document.querySelector('.bcz-side').getBoundingClientRect();
  const main = document.querySelector('.bcz-main').getBoundingClientRect();
  const frame = document.querySelector('.bcz-frame').getBoundingClientRect();
  return {
    title: document.querySelector('.bcz-title')?.textContent,
    groups: [...document.querySelectorAll('.bcz-group')].map((g) => g.textContent),
    sideBySide: side.right <= main.left + 1 && Math.abs(side.top - main.top) < 2,
    frameInView: frame.top < window.innerHeight && frame.bottom > 0 && frame.width > 250,
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    pill: document.querySelector('.bcz-pill')?.textContent,
    openRow: document.querySelector('.bcz-row.is-open .bcz-row-l')?.textContent,
  };
});
check('customizer: titled "Customize COD" with an Active / Inactive pill, like the Cart Editor', layout.title === 'Customize COD' && layout.pill === (scenario === 'off' ? 'Inactive' : 'Active'), `${layout.title} · ${layout.pill}`);
check('customizer: section groups Get started / COD button / Product page payments / Charges & rules / Shipping / Checkout popup / Advanced',
  layout.groups.join('|') === 'Get started|COD button|Product page payments|Charges & rules|Shipping|Checkout popup|Advanced', layout.groups.join('|'));
check('customizer: opens with every section closed', layout.openRow === undefined && await page.locator('.bcz-body').count() === 0, String(layout.openRow));
await openSec('Cart drawer');
{
  const rows = await page.evaluate(() => [...document.querySelectorAll('.bcz-row-l')].map((r) => r.textContent));
  check('customizer: one section per place, nothing else for the button', ['Cart drawer', 'Product page', 'Combo page'].every((r) => rows.includes(r)) && !rows.some((r) => /button$|Theme compatibility|^Position/.test(r)), rows.join('|'));
}
{
  const bars = await page.evaluate(() => ({
    bar: Math.round(document.querySelector('.bcz-bar').getBoundingClientRect().height),
    foot: Math.round(document.querySelector('.bcz-foot').getBoundingClientRect().height),
    items: [...document.querySelectorAll('.bcz-screen .bcod-dr-item')].filter((el) => {
      const r = el.getBoundingClientRect();
      const box = document.querySelector('.bcz-screen .bcod-dr-items').getBoundingClientRect();
      return r.bottom <= box.bottom + 1;
    }).length,
    place: [...document.querySelectorAll('.bcod-place-o')].map((o) => Math.round(o.getBoundingClientRect().width)),
  }));
  if (width > 900) {
    check(`preview at ${width}x${Number(process.env.H || 1000)}: toolbar and bottom bar take one line each`, bars.bar <= 46 && bars.foot <= 44, JSON.stringify(bars));
    check(`preview at ${width}x${Number(process.env.H || 1000)}: the cart drawer shows both sample items`, bars.items === 2, JSON.stringify(bars));
  }
  check('Position: one option per row, full width of the section', bars.place.length === 3 && new Set(bars.place).size === 1 && bars.place[0] > 300, JSON.stringify(bars.place));
}
if (width > 900) check(`layout at ${width}px: sections left, live preview right, device frame in view`, layout.sideBySide && layout.frameInView);
check(`layout at ${width}px: no sideways scroll`, !layout.overflow);

if (scenario === 'live') {
  // Position
  check('Position: badge shows the cart drawer is On', await badge('Cart drawer') === 'On');
  check('Position: three placement cards; preview Above Checkout by default', await page.locator('.bcod-place-o .bcod-mini').count() === 3 && JSON.stringify((await pv()).order) === '["cod","checkout"]');
  await page.getByRole('radio', { name: /Replace Checkout/ }).click();
  check('Replace Checkout: preview shows only COD', JSON.stringify((await pv()).order) === '["cod"]');
  await shot('replace');
  await page.getByRole('radio', { name: /Below Checkout/ }).click();
  check('Below Checkout: preview shows Checkout, then COD', JSON.stringify((await pv()).order) === '["checkout","cod"]');

  // Cart drawer button
  await openSec('Cart drawer');
  check('Opening a section closes the other (one at a time)', await page.locator('.bcz-row.is-open').count() === 1);
  await page.getByLabel('Button text', { exact: true }).fill('Pay cash on delivery');
  await page.getByRole('button', { name: 'Outline', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Corner rounding' }).fill('4');
  await page.waitForTimeout(400);
  let p = await pv();
  check('COD button: text, Outline style and border radius update the preview', p.codText.includes('Pay cash on delivery') && p.codBg === 'rgba(0, 0, 0, 0)' && p.codRadius === '4px', `${p.codBg} ${p.codRadius}`);
  await page.getByRole('button', { name: 'Filled', exact: true }).click();
  await page.getByRole('textbox', { name: /^Button colour/ }).fill('#1d4ed8');
  await page.waitForTimeout(400);
  check('COD button: colour updates the preview', (await pv()).codBg === 'rgb(29, 78, 216)');
  {
    const pad = () => page.evaluate(() => { const b = document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn'); return b ? [parseFloat(getComputedStyle(b).paddingTop), parseFloat(getComputedStyle(b).paddingLeft)] : null; });
    const before = await pad();
    await page.getByRole('spinbutton', { name: 'Padding top and bottom' }).fill('24');
    await page.getByRole('spinbutton', { name: 'Padding left and right' }).fill('30');
    await page.waitForTimeout(400);
    const after = await pad();
    const ratio = before && after ? [after[0] / before[0], after[1] / before[1]] : null;
    check('COD button: padding updates the preview (14 → 24, 16 → 30 at the preview\'s scale)', ratio && Math.abs(ratio[0] - 24 / 14) < 0.08 && Math.abs(ratio[1] - 30 / 16) < 0.08, JSON.stringify({ before, after }));
  }
  await shot('button');

  // Price tags: "Buy it for {cod_price} COD" = cart total + COD fee (₹49 here)
  await page.getByLabel('Button text', { exact: true }).fill('Buy it for {cod_price} COD');
  await page.waitForTimeout(300);
  {
    const t = await page.evaluate(() => ({
      label: document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn .cod-pv-btn-l')?.textContent || '',
      sub: document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn .cod-pv-btn-s')?.textContent || '',
      subtotal: document.querySelector('.bcz-screen .bcod-dr-sub b')?.textContent || '',
    }));
    const num = (x) => Number(String(x).replace(/[^\d.]/g, ''));
    const m = /^Buy it for (.+) COD$/.exec(t.label);
    check('Price tags: {cod_price} shows the cart total plus the COD fee', Boolean(m) && num(m[1]) === num(t.subtotal) + 49 && !t.label.includes('{'), JSON.stringify(t));
    check('Price tags: the "+fee" line under the button goes once the text shows the fee', t.sub === '', JSON.stringify(t));
    check('Price tags: the help text explains the tags', await page.getByText(/\{cod_price\} = both/).count() === 1);
  }
  await page.getByLabel('Button text', { exact: true }).fill('Buy it for {price} COD');
  await page.waitForTimeout(300);
  {
    const t = await page.evaluate(() => ({
      label: document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn .cod-pv-btn-l')?.textContent || '',
      sub: document.querySelector('.bcz-screen .bcod-dr-btns .cod-pv-btn .cod-pv-btn-s')?.textContent || '',
      subtotal: document.querySelector('.bcz-screen .bcod-dr-sub b')?.textContent || '',
    }));
    const num = (x) => Number(String(x).replace(/[^\d.]/g, ''));
    const m = /^Buy it for (.+) COD$/.exec(t.label);
    check('Price tags: {price} shows the cart total, no fee line under the button', Boolean(m) && num(m[1]) === num(t.subtotal) && t.sub === '', JSON.stringify(t));
  }
  await page.getByLabel('Button text', { exact: true }).fill('Pay cash on delivery');
  await page.waitForTimeout(200);

  // Device switch
  await page.getByRole('button', { name: 'Mobile' }).click();
  await page.waitForTimeout(200);
  check('Preview: Mobile shows a phone frame', await page.locator('.bcz-frame.is-mobile').count() === 1);
  await shot('mobile');
  await page.getByRole('button', { name: 'Desktop' }).click();

  // Product page
  await openSec('Product page');
  check('Position in product page: show and Replace Buy it now are here, the text is not', await page.getByLabel('Below Buy it now').count() === 1 && await page.getByLabel('Button text', { exact: true }).count() === 0);
  check('Product page: preview switches to the product page', await page.locator('.bcz-screen .cod-scr-atc').count() === 1);
  await shot('product');

  // Separate button designs: product page and combo page
  const prodBtn = () => page.evaluate(() => {
    const b = document.querySelector('.bcz-screen .cod-scr-buys .cod-pv-btn');
    return b ? { bg: getComputedStyle(b).backgroundColor, size: getComputedStyle(b).fontSize, text: b.textContent } : null;
  });
  await openSec('Product page');
  check('Product page: position, COD text, Buy it now text and class, design and size all in one section',
    await page.getByLabel('Show COD on product pages').count() === 1 && await page.getByLabel('COD button text').count() === 1
    && await page.getByLabel('Buy it now class (optional)').count() === 1 && await page.getByText('Size and spacing').count() === 1);
  check('Product page button: follows the cart drawer button by default', await page.getByLabel('Same design as the cart drawer button').isChecked() && (await prodBtn())?.bg === 'rgb(29, 78, 216)');
  await page.getByLabel('Same design as the cart drawer button').uncheck();
  await page.getByRole('textbox', { name: /^Button colour/ }).fill('#be185d');
  await page.getByRole('spinbutton', { name: 'Font size' }).fill('19');
  await page.waitForTimeout(400);
  const pb = await prodBtn();
  check('Product page button: its own colour and font size', pb?.bg === 'rgb(190, 24, 93)' && pb.size === `${Math.round(19 * 0.8 * 10) / 10}px`, JSON.stringify(pb));
  await openSec('Cart drawer');
  check('…and the cart drawer button keeps its own colour', (await pv()).codBg === 'rgb(29, 78, 216)');
  const comboBtn = () => page.evaluate(() => {
    const b = document.querySelector('.bcz-screen .cod-scr-combo .cod-pv-btn');
    return b ? { bg: getComputedStyle(b).backgroundColor, shadow: getComputedStyle(b).boxShadow, text: b.textContent, icon: Boolean(b.querySelector('svg')) } : null;
  });
  const comboOrder = () => page.evaluate(() => [...document.querySelectorAll('.bcz-screen .cod-scr-combo-btns > *')]
    .map((b) => (b.classList.contains('cod-scr-combo-co') ? 'checkout' : b.classList.contains('cod-pv-btn') ? 'cod' : 'hidden')));
  // This store has COD off on combo pages: the preview says so, then turn it on.
  await openSec('Combo page');
  check('Combo pages off: the combo preview says the button is hidden', (await page.locator('.bcz-screen .cod-scr-combo .cod-pv-hidden').textContent()).includes('combo pages are turned off'));
  await page.getByLabel('Show COD on combo pages').check();
  await page.waitForTimeout(300);
  check('Position in combo page: Below Checkout by default (where it always was)', await page.getByRole('radio', { name: /Below Checkout/ }).getAttribute('aria-checked') === 'true' && JSON.stringify(await comboOrder()) === '["checkout","cod"]', JSON.stringify(await comboOrder()));
  await page.getByRole('radio', { name: /Above Checkout/ }).click();
  await page.waitForTimeout(200);
  check('Position in combo page: Above Checkout puts COD first', JSON.stringify(await comboOrder()) === '["cod","checkout"]', JSON.stringify(await comboOrder()));
  await page.getByRole('radio', { name: /Replace Checkout/ }).click();
  await page.waitForTimeout(200);
  check('Position in combo page: Replace Checkout shows only COD', JSON.stringify(await comboOrder()) === '["cod"]', JSON.stringify(await comboOrder()));
  await shot('combo-position');
  await page.getByRole('radio', { name: /Above Checkout/ }).click();
  await openSec('Combo page');
  await page.getByLabel('Button text', { exact: true }).fill('Pay cash for this combo');
  await page.waitForTimeout(300);
  check('Combo pages: its own button text', (await comboBtn())?.text.includes('Pay cash for this combo'));
  let cb = await comboBtn();
  check('Combo page button: the preview switches to a combo page; old outline look kept by default', cb && cb.bg === 'rgba(0, 0, 0, 0)' && /inset/.test(cb.shadow) && !cb.icon, JSON.stringify(cb));
  await page.getByRole('button', { name: 'Filled', exact: true }).click();
  await page.getByRole('textbox', { name: /^Button colour/ }).fill('#0c7a43');
  await page.getByLabel('Show the cash icon').check();
  await page.waitForTimeout(400);
  cb = await comboBtn();
  check('Combo page button: style, colour and icon change only the combo button', cb?.bg === 'rgb(12, 122, 67)' && cb.icon, JSON.stringify(cb));
  await shot('combo');

  // Turning COD off in the cart drawer leaves the other places on
  await openSec('Cart drawer');
  await page.getByLabel('Show COD in the cart drawer').uncheck();
  await page.waitForTimeout(300);
  await openSec('Combo page');
  check('Drawer off: combo page still shows its COD button', (await comboBtn()) !== null);
  await openSec('Product page');
  check('Drawer off: product page still shows its COD button', (await prodBtn()) !== null);
  await page.getByRole('tab', { name: 'COD checkout' }).click();
  await page.waitForTimeout(1400);
  check('Drawer off: the COD checkout popup preview is not "unavailable"', (await page.locator('.bcz-screen .cod-pv-err').count()) === 0 && (await page.locator('.bcz-screen .cod-pv-place').count()) === 1);
  await openSec('Cart drawer');
  await page.getByLabel('Show COD in the cart drawer').check();

  // Button text inside each Position section, and Shopify's Buy it now text
  await openSec('Cart drawer');
  check('Position in cart drawer: the button text is here too', await page.getByLabel('Button text', { exact: true }).inputValue() === 'Pay cash on delivery');
  await page.getByLabel('Checkout button text').fill('Pay online {price}');
  await page.waitForTimeout(200);
  {
    const co = (await page.locator('.bcz-screen .bcod-dr-checkout').textContent()).trim();
    check('Checkout button text: the drawer preview\'s Checkout says "Pay online ₹…"', /^Pay online ₹[\d,]+$/.test(co), co);
  }
  // Continue shopping next to Pay now + COD: off, then above, then below.
  check('Continue shopping: off by default (preview has only COD and Checkout)', !(await pv()).order.includes('continue'));
  await page.getByLabel('Show a "Continue shopping" button').check();
  await page.getByLabel('Button text', { exact: true }).nth(1).fill('Keep browsing');
  await page.getByLabel('Placement').selectOption('above');
  await page.waitForTimeout(200);
  {
    const v = await pv();
    const text = (await page.locator('.bcz-screen .bcod-dr-continue').textContent()).trim();
    check('Continue shopping above Pay now and COD: first in the preview, the merchant\'s text', v.order[0] === 'continue' && v.order.length === 3 && text === 'Keep browsing', JSON.stringify({ order: v.order, text }));
  }
  await page.getByLabel('Placement').selectOption('below');
  await page.getByLabel('When tapped').selectOption('link');
  await page.getByLabel('Page link').fill('//evil.example');
  await page.waitForTimeout(200);
  check('Continue shopping below: last in the preview', (await pv()).order.at(-1) === 'continue', JSON.stringify((await pv()).order));
  check('Continue shopping link: a link off the store is flagged', (await page.getByText('Use a link starting with https:// or a page on your store').count()) >= 1);
  await page.getByLabel('Page link').fill('/collections/new');
  await shot('continue-shopping');
  await page.getByLabel('Show a "Continue shopping" button').uncheck();
  await page.waitForTimeout(150);
  await openSec('Combo page');
  check('Position in combo page: the button text is here too', await page.getByLabel('Button text', { exact: true }).inputValue() === 'Pay cash for this combo');
  await openSec('Product page');
  check('Position in product page: COD button text here too', await page.getByLabel('COD button text').inputValue() === 'Buy with Cash on Delivery');
  check('Buy it now text: explains it is hidden while COD replaces it', (await page.locator('.bcz-row.is-open + * , .bcz-sec').filter({ hasText: 'Buy it now is hidden while COD replaces it' }).count()) > 0 || await page.getByText('Buy it now is hidden while COD replaces it').count() === 1);
  await page.getByLabel('Buy it now class (optional)').fill('<b>');
  await page.waitForTimeout(150);
  check('Buy it now selector: a non-selector is flagged', await page.getByText("doesn't look like a CSS selector").count() === 1);
  await page.getByLabel('Buy it now class (optional)').fill('.hk-buy-now');
  await page.getByText('Below Buy it now', { exact: true }).click();
  await page.waitForTimeout(150);
  check('Below Buy it now: the preview shows Add to cart, Buy it now, then COD', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.bcz-screen .cod-scr-buys > *')].map((e) => (e.classList.contains('cod-scr-atc') ? 'atc' : e.classList.contains('cod-scr-bin') ? 'bin' : 'cod')))) === '["atc","bin","cod"]');
  await page.getByLabel('Buy it now text').fill('Buy it now {price}');
  await page.waitForTimeout(300);
  {
    const bin = (await page.locator('.bcz-screen .cod-scr-bin').textContent()).trim();
    check('Buy it now text: preview shows it with the price filled in', /^Buy it now ₹[\d,]+$/.test(bin), bin);
  }
  await shot('buy-it-now-text');

  // Product picks: which product pages show COD, and "Replace it on some products".
  // Shopify's resource picker is stubbed: products → Masala Chai, collections → Gift boxes.
  await page.evaluate(() => {
    window.shopify = {
      resourcePicker: async ({ type }) => (type === 'product' ? [{ id: 'gid://shopify/Product/42', title: 'Masala Chai' }] : [{ id: 'gid://shopify/Collection/7', title: 'Gift boxes' }]),
      toast: { show() {} },
    };
  });
  const buys = () => page.evaluate(() => [...document.querySelectorAll('.bcz-screen .cod-scr-buys > *')]
    .map((e) => (e.classList.contains('cod-scr-atc') ? 'atc' : e.classList.contains('cod-scr-bin') ? 'bin' : e.classList.contains('cod-pv-hidden') ? 'hidden' : 'cod')).join());
  check('Which product pages: All products by default', await page.getByRole('radio', { name: 'All products' }).isChecked());
  await page.getByText('Only these', { exact: true }).click();
  await page.waitForTimeout(150);
  check('Only these, nothing chosen yet: no error before Save', await page.getByText('Choose at least one product or collection.').count() === 0 && !/error/.test(await badge('Product page')));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Only these, nothing chosen, Save: "Choose at least one product or collection.", sidebar error, nothing sent',
    await page.getByText('Choose at least one product or collection.').count() === 1 && /error/.test(await badge('Product page')) && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByRole('button', { name: 'Choose products' }).click();
  await page.waitForTimeout(200);
  check('Only these: the chosen product shows as a tag, error gone', await page.locator('.Polaris-Tag', { hasText: 'Masala Chai' }).count() === 1 && await page.getByText('Choose at least one product or collection.').count() === 0);
  check('Only these: preview sample is another product → COD hidden, Buy it now kept', (await buys()) === 'atc,bin,hidden' && (await page.locator('.bcz-screen .cod-pv-hidden').textContent()).includes('not one of the products you chose'), await buys());
  await page.getByLabel('Sample is a chosen product').check();
  await page.waitForTimeout(150);
  check('Only these: "Sample is a chosen product" → COD shown again (below Buy it now)', (await buys()) === 'atc,bin,cod', await buys());
  await page.getByText('Replace it on some products', { exact: true }).click();
  await page.waitForTimeout(150);
  check('Replace it on some products, nothing chosen yet: no error before Save (even after an earlier one was fixed)', await page.getByText('Choose the products where COD replaces Buy it now.').count() === 0);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Replace it on some products, nothing chosen, Save: flagged', await page.getByText('Choose the products where COD replaces Buy it now.').count() === 1);
  await page.getByRole('button', { name: 'Choose collections' }).last().click();
  await page.waitForTimeout(200);
  check('Replace it on some products: sample not chosen → COD above Buy it now on the rest', (await buys()) === 'atc,cod,bin', await buys());
  await page.getByLabel('Sample is in "Replace Buy it now on"').check();
  await page.waitForTimeout(150);
  check('Replace it on some products: sample chosen → COD replaces Buy it now', (await buys()) === 'atc,cod', await buys());
  await page.getByLabel('On every other product').selectOption('below');
  await shot('product-picks');
  // Back to the placement and pages the rest of this check expects; the picks stay.
  // Polaris keeps the real radio inputs invisible; the label text also appears in the select's options.
  await page.getByRole('radio', { name: 'Below Buy it now', exact: true }).check({ force: true });
  await page.getByRole('radio', { name: 'All products', exact: true }).check({ force: true });
  await page.waitForTimeout(150);
  check('Back to All products / Below: preview as before', (await buys()) === 'atc,bin,cod', await buys());

  // Product page payments: payment options + prepaid discount
  await openSec('Payment options');
  check('Payment options: off by default (badge Off), preview is the plain product page', await badge('Payment options') === 'Off' && await page.locator('.bcz-screen [data-pv-selector]').count() === 0);
  await page.getByLabel('Show payment options on product pages').check();
  await page.waitForTimeout(200);
  check('Payment options: on → preview shows the Pay Online and Cash on Delivery cards, Pay Online selected',
    await page.locator('.bcz-screen .bxpay-card').count() === 2 && await page.locator('.bcz-screen .bxpay-card[data-pv-selected], .bcz-screen .bxpay-card[aria-checked="true"]').first().textContent().then((t) => t.includes('Pay Online')));
  check('Payment options: COD card shows the existing COD fee', (await page.locator('.bcz-screen .bxpay-card').nth(1).textContent()).includes('49'));
  await openSec('Product page');
  check('Payment options on: Position in product page edits the Pay Online / Buy it now text', await page.getByLabel('Buy it now text').inputValue() === 'Buy it now' && await page.getByLabel("Use this text on Shopify's Buy it now button").isChecked());
  await openSec('Prepaid discount');
  await page.getByLabel('Give a prepaid discount').check();
  await page.waitForTimeout(200);
  const pvText = () => page.locator('.bcz-screen .cod-scr').textContent();
  let t = await pvText();
  check('Prepaid 10%: preview shows Save 10%, ₹990 online, ₹1,100 COD, "Buy it now · Save 10%"', t.includes('Save 10%') && t.includes('990') && t.includes('Buy it now · Save 10%') && t.includes('10% off when you pay online'), t.slice(0, 300));
  check('Prepaid: honest status — not live until saved and verified', (await page.locator('.bcz-body').textContent()).includes('Save to set up'));
  check('Prepaid: "Leave out these collections" with a Choose collections button', (await page.locator('.bcz-body').textContent()).includes('Leave out these collections') && await page.getByRole('button', { name: 'Choose collections' }).count() === 1);
  await page.getByLabel('Discount', { exact: true }).fill('60');
  await page.waitForTimeout(150);
  check('Prepaid: 60% refused (1–50)', await badge('Prepaid discount') === '1 error');
  await page.getByLabel('Discount', { exact: true }).fill('10');
  await page.getByLabel('Minimum order').fill('1200');
  await page.waitForTimeout(200);
  t = await pvText();
  check('Prepaid minimum ₹1,200 not met by ₹1,100: no false saving, "Get 10% off on orders above ₹1,200"', !t.includes('Save 10%') && t.includes('above ₹1,200') && t.includes('Buy it now') && !t.includes('· Save'), t.slice(0, 300));
  await page.locator('.bcz-screen .bxpv-chips button', { hasText: 'L' }).click();
  await page.waitForTimeout(150);
  t = await pvText();
  check('Preview variant L (₹1,500): minimum met → ₹1,350 online', t.includes('1,350') && t.includes('Save 10%'), t.slice(0, 300));
  await page.getByLabel('Minimum order').fill('');
  await page.locator('.bcz-screen .bxpv-chips button', { hasText: 'M' }).click();
  await page.getByRole('button', { name: 'Increase quantity' }).click();
  await page.waitForTimeout(150);
  t = await pvText();
  check('Preview quantity 2: ₹1,980 online, ₹2,200 COD', t.includes('1,980') && t.includes('2,200'), t.slice(0, 300));
  await page.locator('.bcz-screen .bxpay-card', { hasText: 'Cash on Delivery' }).click();
  await page.waitForTimeout(150);
  check('Preview: picking COD shows the COD button instead of Buy it now', await page.locator('.bcz-screen [data-pv-cta="cod"]').count() === 1 && await page.locator('.bcz-screen [data-pv-cta="online"]').count() === 0);
  await shot('payment-options');
  await openSec('Payment options design');
  await page.getByRole('button', { name: 'Stacked', exact: true }).click();
  await page.getByLabel('Position on the product page').selectOption('below_price');
  await page.waitForTimeout(200);
  const stacked = await page.evaluate(() => { const c = [...document.querySelectorAll('.bcz-screen .bxpay-card')].map((e) => e.getBoundingClientRect()); return c.length === 2 && c[1].top >= c[0].bottom; });
  check('Design: Stacked cards in the preview', stacked);
  await page.getByRole('button', { name: 'Mobile' }).click();
  await page.waitForTimeout(300);
  await shot('payment-options-mobile');
  await page.getByRole('button', { name: 'Desktop' }).click();

  // The drawer's Checkout text with the prepaid discount on (10%, sample cart ₹1,299), as the store fills it.
  await openSec('Cart drawer');
  await page.getByLabel('Checkout button text').fill('Pay Now {prepaid_price} save {saving}');
  await page.waitForTimeout(200);
  {
    const co = (await page.locator('.bcz-screen .bcod-dr-checkout').textContent()).trim();
    check('Checkout text: {prepaid_price} = ₹1,299 less 10% (₹1,169.10), {saving} = ₹129.90', /^Pay Now ₹1,169\.10? save ₹129\.90?$/.test(co), co);
  }
  await page.getByLabel('Checkout button text').fill('Pay online {price}');

  // COD fee
  await openSec('COD fee');
  check('COD fee: preview switches to the COD checkout', await page.locator('.bcz-screen .cod-scr-sheet').count() === 1);
  check('COD fee: settings saved before the switch (codFee 49) show the fee as on', await page.getByLabel('Charge a COD fee').isChecked() && await badge('COD fee') === 'On');
  await page.getByLabel('Fee amount').fill('40');
  await page.getByLabel('Fee title').fill('Handling fee');
  await page.waitForTimeout(1300); // BRIX loader in the preview
  const rows = await page.evaluate(() => [...document.querySelectorAll('.bcod-sum-r')].map((r) => r.textContent));
  check('COD fee: Subtotal ₹1,299, the fee under its title, Total ₹1,339', rows.some((r) => r.startsWith('Handling fee') && r.includes('40')) && rows.some((r) => r.startsWith('Total') && r.includes('1,339')), rows.join(' | '));
  check('COD fee: the COD checkout preview lists the fee under its title', (await page.locator('.bcz-screen .cod-pv-rows').textContent()).includes('Handling fee'));
  await page.getByLabel('Show fee to customers').uncheck();
  await page.waitForTimeout(150);
  check('Show fee off: the preview shows one "Delivery charges" line', (await page.locator('.bcz-screen .cod-pv-rows').textContent()).includes('Delivery charges'));
  await page.getByLabel('Show fee to customers').check();
  // A % of the order from an order value (sample cart ₹1,299): 10% from ₹1,000 → ₹129.90.
  check('% fee: "From order value" waits for a percentage', await page.getByLabel('From order value').isDisabled());
  await page.getByLabel('For larger orders, charge').fill('10');
  await page.getByLabel('From order value').fill('1000');
  await page.waitForTimeout(300);
  const pctRows = await page.evaluate(() => [...document.querySelectorAll('.bcod-sum-r')].map((r) => r.textContent));
  check('% fee: ₹1,299 sample → Handling fee ₹129.90, Total ₹1,428.90', pctRows.some((r) => r.startsWith('Handling fee') && r.includes('129.90')) && pctRows.some((r) => r.startsWith('Total') && r.includes('1,428.90')), pctRows.join(' | '));
  check('% fee: the help text spells out both rules', /Orders from ₹1,000(\.00)? pay 10% of the order.*smaller ones pay ₹40/.test(await page.locator('.bcz-body').textContent()));
  await page.getByLabel('For larger orders, charge').fill('60');
  await page.waitForTimeout(150);
  check('% fee: over 50% refused', await badge('COD fee') === '1 error');
  await page.getByLabel('For larger orders, charge').fill('10');
  await page.getByLabel('From order value').fill('');
  await page.getByLabel('For larger orders, charge').fill('');
  await page.waitForTimeout(150);
  await shot('fee');

  // Eligibility
  await openSec('Eligibility');
  const rangePay = page.getByLabel('Show “Pay online” when the order is outside these amounts');
  check('Order value: "Pay online" on the refusal screen is on by default', await rangePay.isChecked());
  await rangePay.uncheck();
  // The below-minimum message lives in COD button → Cart drawer; Eligibility links to it.
  check('Eligibility: no below-minimum message field, a link to Cart drawer instead', (await page.getByLabel('Message below the minimum').count()) === 0
    && (await page.getByRole('button', { name: 'COD button → Cart drawer' }).count()) === 1);
  await page.getByLabel('Minimum order').fill('2000');
  await page.getByRole('button', { name: 'COD button → Cart drawer' }).click();
  await page.waitForTimeout(250);
  check('the link opens Cart drawer', (await row('Cart drawer').getAttribute('aria-expanded')) === 'true');
  const belowMin = page.getByLabel('Message below the minimum');
  await belowMin.fill('Add {remaining} more to order');
  await page.waitForTimeout(250);
  check('Cart drawer: the message field, with the minimum named', /now INR 2000/.test(await page.locator('.bcz-body').textContent()), (await page.locator('.bcz-body').textContent()).match(/Shown under the greyed[^.]*\./)?.[0]);
  const greyed = await page.locator('.bcz-screen').textContent();
  check('preview: the greyed COD button shows the message', /Add ₹701(\.00)? more to order/.test(greyed), greyed.slice(0, 300));
  await openSec('Eligibility');
  await page.getByLabel('Minimum order').fill('299');
  const tagInput = page.getByLabel('Excluded product tags');
  await tagInput.fill('fragile');
  await page.locator('.bcod-tags').getByRole('button', { name: 'Add' }).click();
  await tagInput.fill('NO-COD');
  await tagInput.press('Enter');
  await page.waitForTimeout(100);
  const dupError = await page.locator('.bcod-tagin .Polaris-InlineError').textContent().catch(() => '');
  await page.getByRole('button', { name: 'Remove pre-order' }).click();
  const chips = await page.evaluate(() => [...document.querySelectorAll('.bcod-chip')].map((c) => c.textContent.replace('×', '')));
  check('Excluded tags: chips, duplicates refused, removable', JSON.stringify(chips) === '["no-cod","fragile"]' && /already added/.test(dupError), `${chips} · ${dupError}`);
  check('Excluded behaviour: "Show COD as unavailable" by default', await page.getByRole('radio', { name: /Show COD as unavailable/ }).isChecked());
  await page.getByLabel('Excluded product in cart').check();
  await page.waitForTimeout(400);
  p = await pv();
  check('Preview: excluded product shows COD unavailable, Checkout kept', p.codText?.includes('Not available for some items') && p.codOpacity === '0.5' && p.order.includes('checkout'), JSON.stringify(p));
  await page.getByText('Hide COD completely', { exact: true }).click();
  await page.waitForTimeout(200);
  p = await pv();
  check('Preview: "Hide COD completely" removes the button for that cart', p.codText === null && p.order.join() === 'checkout', JSON.stringify(p));
  await page.getByLabel('Excluded product in cart').uncheck();
  // Unlisted products: off by default; allow only the picked collection.
  check('Unlisted products: COD off for them by default', !(await page.getByLabel('Allow COD on unlisted products').isChecked()));
  await page.getByLabel('Allow COD on unlisted products').check();
  await page.getByText('Only these', { exact: true }).click();
  await page.waitForTimeout(150);
  check('Unlisted, only these, nothing chosen yet: no error before Save', await page.getByText('Choose at least one product or collection.').count() === 0 && !/error/.test(await badge('Eligibility')));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Unlisted, only these, nothing chosen, Save: flagged', await page.getByText('Choose at least one product or collection.').count() === 1 && /error/.test(await badge('Eligibility')));
  await page.getByRole('button', { name: 'Choose collections' }).click();
  await page.waitForTimeout(200);
  check('Unlisted, only these: the chosen collection is listed, error gone', await page.locator('.Polaris-Tag', { hasText: 'Gift boxes' }).count() === 1 && await page.getByText('Choose at least one product or collection.').count() === 0);
  await shot('eligibility');

  // Partial COD: off by default; advance as a fixed amount or a percentage, with a worked example.
  await openSec('Partial COD');
  check('Partial COD: off by default', !(await page.getByLabel('Offer Partial COD').isChecked()) && await badge('Partial COD') === 'Off');
  await page.getByLabel('Offer Partial COD').check();
  await page.getByLabel('Advance amount').fill('75');
  await page.waitForTimeout(100);
  check('Partial COD: fixed advance, example worked out', await page.getByText('Example: on a ₹1,599 order, the shopper pays ₹75 now and ₹1,524 on delivery.').count() === 1);
  await page.getByText('A percentage of the order', { exact: true }).click();
  await page.getByLabel('Advance percentage').fill('10');
  await page.waitForTimeout(100);
  check('Partial COD: percentage rounds the advance up (₹160 on ₹1,599)', await page.getByText('Example: on a ₹1,599 order, the shopper pays ₹160 now and ₹1,439 on delivery.').count() === 1);
  // Shipping + COD fee: no amount box; the example uses the store's one-price shipping and fee.
  await page.getByText('Shipping + COD fee', { exact: true }).click();
  await page.waitForTimeout(100);
  const chargesText = (await page.getByText(/^(Example: on a ₹1,599 order \(|Not offered on a ₹1,599 order: it has no shipping)/).first().textContent().catch(() => '')) || '';
  check('Partial COD: Shipping + COD fee shows no amount box and a worked example',
    await page.getByLabel('Advance amount').count() === 0 && await page.getByLabel('Advance percentage').count() === 0
      && /^Example: on a ₹1,599 order \(₹[\d,]+ shipping \+ ₹[\d,]+ COD fee\), the shopper pays ₹([\d,]+) now and ₹[\d,]+ on delivery\.$/.test(chargesText),
    chargesText);
  await page.getByText('A fixed amount', { exact: true }).click();
  // Advance by order total: ₹1,599 in "₹1,000 and above" = 20% (₹320); overlapping rows are refused; a rule needs a pick.
  await page.getByRole('button', { name: 'Add a range', exact: true }).last().click();
  await page.getByLabel('From', { exact: true }).last().fill('1000');
  await page.getByLabel('Advance type').last().selectOption('percent');
  await page.getByLabel('Advance', { exact: true }).last().fill('20');
  await page.waitForTimeout(150);
  check('Advance by order total: ₹1,599 is in the "₹1,000 and above" row → 20% = ₹320', await page.getByText('Example: on a ₹1,599 order, the shopper pays ₹320 now and ₹1,279 on delivery.').count() === 1);
  await page.getByRole('button', { name: 'Add a range', exact: true }).last().click();
  await page.getByLabel('Advance', { exact: true }).last().fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Advance by order total: an open-ended row followed by another is refused', /overlap/i.test(await page.locator('.bcz-body').textContent()) && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByRole('button', { name: 'Remove range 2' }).last().click();
  await page.getByRole('button', { name: 'Add a product advance', exact: true }).click();
  await page.getByLabel('Advance for rule 1').fill('300');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Advance by product: a rule with no product or collection is refused', /at least one product or collection/i.test(await page.locator('.bcz-body').textContent()) && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByRole('button', { name: 'Remove rule 1' }).last().click();
  check('Partial COD: "Only offer part payment" off by default', !(await page.getByLabel('Only offer part payment').isChecked()));
  await page.getByLabel('Only offer part payment').check();
  await page.getByLabel('Offer from order value').fill('500');
  await page.waitForTimeout(100);
  check('Partial COD: badge On once switched on', await badge('Partial COD') === 'On');
  await shot('partial-cod');

  // Full payment online: off by default; order value range, product rule, "Full payment only".
  await openSec('Full payment online');
  const fullBox = page.getByLabel('Offer “Pay full amount online”');
  check('Full payment: off by default', !(await fullBox.isChecked()) && await badge('Full payment online') === 'Off');
  await fullBox.check();
  await page.getByLabel('Offer from order value').fill('300');
  await page.getByLabel('Up to order value').fill('9000');
  await page.waitForTimeout(100);
  check('Full payment: badge On once switched on', await badge('Full payment online') === 'On');
  check('Full payment: "Full payment only" off by default', !(await page.getByLabel('Full payment only').isChecked()));
  await shot('full-payment');

  // Popup + coupons + tracking
  await openSec('Popup design');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="90"><circle cx="45" cy="45" r="36" fill="#e11d48"/><text x="96" y="58" font-family="Arial" font-weight="700" font-size="40" fill="#111827">Acme Store</text></svg>';
  await page.locator('.cod-logo-drop input[type=file]').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await page.waitForSelector('.cod-logo-img img');
  await page.getByRole('button', { name: 'Soft' }).click();
  await page.waitForTimeout(1300);
  check('Popup design: preview shows the logo and soft corners', await page.locator('.bcz-screen .cod-scr-sheet.rad-soft .cod-pv-logo').count() === 1);
  check('Popup: "I agree to the Terms and conditions" (no data policy)', (await page.locator('.bcz-screen .cod-pv-agr').textContent()).includes('Terms and conditions') && !(await page.locator('.bcz-screen').textContent()).includes('data policy'));
  await page.getByLabel('Terms and conditions link').fill('www.example.com');
  await page.waitForTimeout(150);
  check('Terms link: a link without https:// is flagged', await page.getByText('Use a link starting with https://').count() === 1);
  await page.getByLabel('Terms and conditions link').fill('/pages/terms');

  // OTP SMS
  await openSec('OTP SMS');
  check('OTP SMS: prepaid credits left', await page.getByText('240 codes', { exact: true }).count() === 1);
  check('OTP SMS: no MSG91 keys and no Razorpay recharge', await page.getByLabel('MSG91 auth key').count() === 0 && await page.getByText('Razorpay').count() === 0);
  // On / off button for phone verification (same setting as Fraud protection's checkbox).
  const otpSwitch = page.getByRole('switch');
  const wasOn = (await otpSwitch.getAttribute('aria-checked')) === 'true';
  await otpSwitch.click();
  check('OTP SMS: the on/off button flips phone verification', (await otpSwitch.getAttribute('aria-checked')) === String(!wasOn) && (await page.getByText(wasOn ? 'Off: no code is asked' : 'Shoppers enter an SMS code').count()) === 1, `${wasOn} -> ${await otpSwitch.getAttribute('aria-checked')} ${await otpSwitch.textContent()}`);
  await otpSwitch.click();
  check('OTP SMS: and back', (await otpSwitch.getAttribute('aria-checked')) === String(wasOn));
  await page.getByLabel('Buy credits').selectOption('5000');
  await page.getByRole('button', { name: 'Buy', exact: true }).click();
  const buySubmitted = await page.evaluate(() => window.__SUBMITTED__);
  check('OTP SMS: Buy asks Shopify for a one-time charge for the picked pack', JSON.stringify(JSON.parse(buySubmitted)) === JSON.stringify({ intent: 'otp_buy', codes: 5000 }), String(buySubmitted));
  await shot('sms');
  await openSec('Coupons');
  await page.getByLabel('Add one of your Shopify codes').selectOption('SAVE10');
  check('Coupons: a Shopify code added as an offer', await page.locator('.cod-offer-code', { hasText: 'SAVE10' }).count() === 1);
  // A tall popup (open coupon box + offers) keeps its full height: the Place COD order button is never cut off.
  await page.getByLabel('Show the code box open').check();
  await page.getByLabel('Add one of your Shopify codes').selectOption('WELCOME50');
  await page.waitForTimeout(1300);
  for (const dev of ['Desktop', 'Mobile']) {
    await page.getByRole('button', { name: dev }).click();
    for (const surf of ['Cart drawer', 'Product page', 'COD checkout']) {
      await page.locator('.bcz-seg [role=tab]', { hasText: surf }).click();
      await page.waitForTimeout(surf === 'COD checkout' ? 1300 : 300);
      await page.evaluate(() => document.querySelector('.bcz-main').scrollIntoView({ block: 'start' }));
      const v = await page.evaluate(() => {
        const screen = document.querySelector('.bcz-screen');
        const sr = screen.getBoundingClientRect();
        const frame = document.querySelector('.bcz-frame').getBoundingClientRect();
        const last = document.querySelector('.bcz-screen .cod-pv-place, .bcz-screen .cod-pv-pw, .bcz-screen .cod-scr-buys, .bcz-screen .bcod-dr-btns');
        const lr = last ? last.getBoundingClientRect() : null;
        return {
          frameW: Math.round(frame.width),
          frameFits: frame.top >= 0 && frame.bottom <= window.innerHeight + 1,
          scrolls: screen.scrollHeight > screen.clientHeight + 1,
          lastVisible: Boolean(lr) && lr.top >= sr.top - 1 && lr.bottom <= sr.bottom + 1 && lr.height > 10,
        };
      });
      check(`${dev} · ${surf}: like the Cart Editor (${dev === 'Desktop' ? 360 : 320}px frame, fully in view), no scrolling, everything visible`,
        Math.abs(v.frameW - (dev === 'Desktop' ? 360 : 320)) <= 2 && v.frameFits && !v.scrolls && v.lastVisible, JSON.stringify(v));
      if (surf === 'COD checkout') await shot(`sheet-${dev.toLowerCase()}`);
    }
  }
  await page.getByRole('button', { name: 'Desktop' }).click();
  await openSec('Ads & analytics');
  await page.getByLabel('Measurement ID').fill('g-abc123xyz');
  check('Ads & analytics: saved Meta token shown only as last 4', (await page.locator('.cod-secret').first().textContent()).includes('x9Zq'));

  // Validation + save
  await page.evaluate(() => { window.__SUBMITTED__ = null; });
  await openSec('COD fee');
  await page.getByLabel('Fee amount').fill('');
  await openSec('Shipping charges');
  check('Errors: the section with a problem is flagged in the sidebar', await badge('COD fee') === '1 error');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Errors: Save opens that section and sends nothing', (await page.locator('.bcz-row.is-open .bcz-row-l').textContent()) === 'COD fee' && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByLabel('Fee amount').fill('40');
  // Fee by order value: ₹1,299 is in "₹1,000 and above" = 2% of it (₹25.98); two rows that overlap are refused.
  await openSec('COD fee');
  await page.getByRole('button', { name: 'Add a range', exact: true }).click();
  await page.getByLabel('From', { exact: true }).fill('1000');
  await page.getByLabel('Fee type').selectOption('percent');
  await page.getByLabel('Fee', { exact: true }).fill('2');
  await page.waitForTimeout(1300);
  {
    const rows2 = await page.evaluate(() => [...document.querySelectorAll('.bcod-sum-r')].map((r) => r.textContent));
    check('Fee by order value: a ₹1,299 order pays 2% (₹25.98), Total ₹1,324.98', rows2.some((r) => r.includes('25.98')) && rows2.some((r) => r.startsWith('Total') && r.includes('1,324.98')), rows2.join(' | '));
  }
  await page.getByRole('button', { name: 'Add a range', exact: true }).click();
  await page.getByLabel('Fee', { exact: true }).nth(1).fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Fee by order value: an open-ended row followed by another is refused', /overlap/i.test(await page.locator('.bcz-body').textContent()) && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByRole('button', { name: 'Remove range 2' }).click();
  // Fee by product: a rule needs a product or collection.
  await page.getByRole('button', { name: 'Add a product fee', exact: true }).click();
  await page.getByLabel('Fee for rule 1').fill('90');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(200);
  check('Fee by product: a rule with no product or collection is refused', /at least one product or collection/i.test(await page.locator('.bcz-body').textContent()) && !(await page.evaluate(() => window.__SUBMITTED__)));
  await page.getByRole('button', { name: 'Remove rule 1' }).click();
  await page.locator('.bcz-pill').click();
  check('Active pill: switches COD off (saved with Save)', (await page.locator('.bcz-pill').textContent()) === 'Inactive');
  await page.locator('.bcz-pill').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const submitted = await page.evaluate(() => JSON.parse(window.__SUBMITTED__ || '{}'));
  const saved = submitted.settings || {};
  check('Save: Partial COD settings are sent',
    saved.partialCod?.enabled === true && saved.partialCod?.mode === 'fixed' && saved.partialCod?.amount === 75 && saved.partialCod?.percent === 10 && saved.partialCod?.minOrder === 500 && saved.partialCod?.only === true,
    JSON.stringify(saved.partialCod));
  check('Save: the fee by order value is sent', JSON.stringify(saved.codFeeRanges) === JSON.stringify([{ from: 1000, to: 0, type: 'percent', value: 2 }]) && Array.isArray(saved.codFeeRules) && saved.codFeeRules.length === 0, JSON.stringify([saved.codFeeRanges, saved.codFeeRules]));
  check('Save: the below-minimum message is sent', saved.belowMinText === 'Add {remaining} more to order', String(saved.belowMinText));
  check('Save: "Pay online" on the refusal screen is sent as off', saved.rangePayOnline === false, String(saved.rangePayOnline));
  check('Save: Full payment settings are sent',
    saved.fullPay?.enabled === true && saved.fullPay?.minOrder === 300 && saved.fullPay?.maxOrder === 9000 && saved.fullPay?.mode === 'all' && saved.fullPay?.only === false,
    JSON.stringify(saved.fullPay));
  check('Save: no MSG91 keys sent (hidden for stores without their own) and none in the settings',
    !submitted.secrets?.msg91AuthKey && !submitted.secrets?.msg91TemplateId && !JSON.stringify(saved).includes('msg91'), JSON.stringify(submitted.secrets));
  check('Save: Buy it now text, Replace off and the Terms link are sent',
    saved.productButton?.buyNowText === 'Buy it now {price}' && saved.productButton?.replaceBuyNow === false && saved.productButton?.buyNowPlacement === 'below' && saved.sheet?.termsUrl === '/pages/terms'
    && saved.productButton?.buyNowSelector === '.hk-buy-now' && saved.drawerCheckoutText === 'Pay online {price}', JSON.stringify({ pb: saved.productButton, terms: saved.sheet?.termsUrl }));
  check('Save: every change is sent',
    saved.enabled === true && saved.drawerPlacement === 'below' && saved.comboPlacement === 'above' && saved.buttons?.style === 'filled' && saved.buttons?.radius === 4 && saved.buttons?.bg === '#1d4ed8'
    && saved.buttons?.drawerText === 'Pay cash on delivery' && saved.codFeeEnabled === true && saved.codFee === 40 && saved.codFeeLabel === 'Handling fee'
    && saved.showCodFee === true && saved.excludedProductTags === 'no-cod, fragile' && saved.excludedBehavior === 'hide'
    && saved.sheet?.radius === 'soft' && saved.sheet?.offers?.[0]?.code === 'SAVE10' && saved.tracking?.ga4Id === 'G-ABC123XYZ'
    && saved.productPayment?.enabled === true && saved.productPayment?.prepaid?.enabled === true && saved.productPayment?.prepaid?.percent === 10
    && saved.productPayment?.prepaid?.minSubtotal === 0 && saved.productPayment?.layout?.cardLayout === 'vertical' && saved.productPayment?.layout?.placement === 'below_price',
    JSON.stringify({ p: saved.drawerPlacement, cp: saved.comboPlacement, b: saved.buttons, fee: [saved.codFeeEnabled, saved.codFee, saved.codFeeLabel] }));
  check('Saved: cart drawer button padding', saved.buttons?.paddingY === 24 && saved.buttons?.paddingX === 30, JSON.stringify({ py: saved.buttons?.paddingY, px: saved.buttons?.paddingX }));
  check('Saved: product picks (kept while All products / Below are chosen) and the unlisted products rule',
    saved.productButton?.showOn?.mode === 'all' && saved.productButton?.showOn?.products?.[0]?.id === 'gid://shopify/Product/42'
    && saved.productButton?.replaceOn?.collections?.[0]?.title === 'Gift boxes' && saved.productButton?.restPlacement === 'below'
    && saved.unlisted?.allow === true && saved.unlisted?.mode === 'only' && saved.unlisted?.collections?.[0]?.id === 'gid://shopify/Collection/7',
    JSON.stringify({ showOn: saved.productButton?.showOn, replaceOn: saved.productButton?.replaceOn, unlisted: saved.unlisted }));
  let asked = '';
  page.once('dialog', (d) => { asked = d.message(); d.accept(); });
  await page.locator('.bcz-back').click();
  await page.waitForTimeout(100);
  check('Back arrow: asks before leaving unsaved changes, then returns to the dashboard', /unsaved/i.test(asked) && await page.evaluate(() => window.__NAV__) === '/app/cod', asked);
}
if (width > 900) {
  // Dynamic shipping: switch from one price, add a Metro zone and an Express
  // option there, try two addresses in the Test calculator, then save.
  await page.evaluate(() => { window.__SUBMITTED__ = null; });
  await openSec('Shipping charges');
  check('Shipping: one price by default; zones, rules and the rest hidden', await page.getByLabel('One price').isChecked() && (await row('Zones').count()) === 0);
  // My Shopify shipping rates: no price fields of its own, says where the rates come from.
  await page.getByLabel('My Shopify shipping rates').check({ force: true });
  await page.waitForTimeout(150);
  check('Shipping: "My Shopify shipping rates" hides the one-price fields and explains', (await page.getByLabel('Free shipping from').count()) === 0
    && (await page.getByText('the same zones, prices, free-shipping thresholds', { exact: false }).count()) === 1
    && (await page.getByText('Open Shipping and delivery in Shopify').count()) === 1);
  await page.getByLabel('Dynamic shipping').check({ force: true }); // Polaris draws its own radio over the input
  await page.waitForTimeout(150);
  const std = await page.locator('.shp-card').first().textContent();
  check('Shipping: dynamic starts from the one price (₹60, free from ₹999)', /Standard delivery/.test(std) && /60/.test(std) && /999/.test(std), std);
  check('Shipping: the Zones, Rules, Extra charges, Delivery dates, Don\'t deliver to and Test calculator sections appear',
    (await Promise.all(['Zones', 'Rules', 'Extra charges', 'Delivery dates', 'Don’t deliver to', 'Test calculator'].map((l) => row(l).count()))).every((n) => n === 1));
  await openSec('Zones');
  await page.locator('.shp-adder button').click();
  await page.waitForTimeout(150);
  check('Zones: Metro cities added from the preset, with its cities', (await page.locator('.shp-card.is-open').textContent()).includes('Bengaluru'));
  await openSec('Shipping charges');
  await page.getByLabel('Add a delivery option').selectOption('express');
  await page.locator('.shp-adder button').click();
  await page.waitForTimeout(150);
  const express = page.locator('.shp-card.is-open');
  await express.getByLabel('Metro cities').check({ force: true });
  await express.getByLabel('Amount').fill('');
  await page.waitForTimeout(100);
  check('Shipping: an empty price is flagged on the option and in the sidebar', await badge('Shipping charges') === '1 error' && (await express.locator('.Polaris-Badge').textContent()).includes('1 error'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(150);
  check('Shipping: Save stops on the error and sends nothing', !(await page.evaluate(() => window.__SUBMITTED__)));
  await express.getByLabel('Amount').fill('99');
  await express.getByRole('button', { name: 'Limits, zone prices and zone delivery times' }).click();
  await shot('shipping-options');

  await openSec('Test calculator');
  await page.getByLabel('Order value', { exact: true }).fill('700');
  await page.waitForTimeout(150);
  const res = () => page.locator('.shp-res').allTextContents();
  let r = await res();
  check('Test calculator: Bengaluru gets both options, Standard ₹60 with ₹299 to free shipping', r.length === 2 && /Standard delivery₹60/.test(r[0]) && /299/.test(r[0]) && /Express delivery₹99/.test(r[1]), r.join(' | '));
  check('Test calculator: the zone is named', (await page.locator('.bcz-body .Polaris-Badge').first().textContent()).includes('Metro cities'));
  check('Preview: the COD popup shows the same delivery options', (await page.locator('.bcz-screen .cod-pv-dlo').count()) === 2);
  await page.locator('.shp-res').nth(1).click();
  await page.waitForTimeout(100);
  check('Test calculator: clicking Express picks it in the preview too', (await page.locator('.bcz-screen .cod-pv-dlo.on').textContent()).includes('Express'));
  await shot('shipping-test');
  await page.getByLabel('PIN code').fill('302001');
  await page.getByLabel('City', { exact: true }).fill('Jaipur');
  await page.getByLabel('State', { exact: true }).selectOption('Rajasthan');
  await page.waitForTimeout(150);
  r = await res();
  check('Test calculator: Jaipur gets Standard only, Express listed as not offered there', r.length === 1 && (await page.locator('.bcz-body').textContent()).includes('Express delivery: Not offered in this area'), r.join(' | '));

  // A rule with conditions: free shipping in Metro cities from ₹500.
  await openSec('Rules');
  await page.getByLabel('Add a rule').selectOption('free');
  await page.locator('.shp-adder button').click();
  const rule = page.locator('.shp-card.is-open');
  await rule.getByRole('button', { name: 'Order value' }).click();
  await rule.getByLabel('At least').fill('500');
  await rule.getByRole('button', { name: 'Place' }).click();
  await rule.getByLabel('Metro cities').check({ force: true });
  await page.waitForTimeout(100);
  const ruleSummary = await rule.locator('.shp-card-s').textContent();
  check('Rules: the rule reads back in words', /^If Metro cities · order from ₹500(\.00)? → free shipping$/.test(ruleSummary), ruleSummary);
  await shot('shipping-rule');
  await openSec('Test calculator');
  r = await res();
  check('Rules: Jaipur still pays ₹60', /Standard delivery₹60/.test(r[0]), r.join(' | '));
  await page.getByLabel('PIN code').fill('560001');
  await page.getByLabel('City', { exact: true }).fill('Bengaluru');
  await page.getByLabel('State', { exact: true }).selectOption('Karnataka');
  await page.waitForTimeout(150);
  r = await res();
  check('Rules: Bengaluru ships free on both options, the rule named in the breakdown', r.length === 2 && r.every((t) => /Free/.test(t) && /Rule "Rule 1"/.test(t)), r.join(' | '));

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const sent = await page.evaluate(() => JSON.parse(window.__SUBMITTED__ || '{}'));
  check('Save: dynamic shipping switched on, with its delivery options and zone',
    sent.settings?.shippingMode === 'advanced' && sent.shipping?.methods?.length === 2 && sent.shipping.zones.length === 1
    && sent.shipping.methods[1].zones[0] === sent.shipping.zones[0].id && sent.shipping.methods[1].rate.amount === '99',
    JSON.stringify({ mode: sent.settings?.shippingMode, methods: sent.shipping?.methods?.map((m) => [m.kind, m.rate, m.zones]) }));
}
if (width > 900) {
  // Opening the section under a long open one: the new one starts at the top of the list, not scrolled to its end.
  await openSec('Cart drawer');
  await page.evaluate(() => { const l = document.querySelector('.bcz-list'); l.scrollTop = l.scrollHeight; });
  await openSec('Product page');
  const gap = await page.evaluate(() => Math.round(document.querySelector('[data-section="product"]').getBoundingClientRect().top - document.querySelector('.bcz-list').getBoundingClientRect().top));
  check('Opening a section scrolls its header to the top of the list', Math.abs(gap) <= 1, `${gap}px`);
}
await page.addInitScript(() => { window.__SEARCH__ = 'section=status'; });
await page.reload();
await page.waitForSelector('.bcz-side');
check('A ?section= link still opens that section', (await page.locator('.bcz-row.is-open .bcz-row-l').textContent()) === 'How COD works');
if (scenario === 'live') {
  // The sample cart starts above a saved minimum (₹1,299 vs ₹1,000), so the
  // below-minimum message wasn't in the preview while the merchant typed it.
  await openSec('Eligibility');
  await page.getByLabel('Minimum order').fill('1000');
  await page.waitForTimeout(200);
  const before = await page.locator('.bcz-screen').textContent();
  check('below-min preview: a cart above the minimum shows no message', !/more for COD/.test(before) && /1,299/.test(await page.locator('.bcz-cart').textContent()));
  await page.getByRole('button', { name: 'COD button → Cart drawer' }).click();
  await page.waitForTimeout(250);
  await page.getByLabel('Message below the minimum').focus();
  await page.waitForTimeout(200);
  check('below-min preview: focusing the message moves the sample cart under the minimum', /₹600/.test(await page.locator('.bcz-cart').textContent()), await page.locator('.bcz-cart').textContent());
  await page.getByLabel('Message below the minimum').fill('Add {remaining} more for COD');
  await page.waitForTimeout(250);
  const shown = await page.locator('.bcz-screen').textContent();
  check('below-min preview: the message shows as it is typed', /Add ₹400(\.00)? more for COD/.test(shown), shown.slice(0, 300));
  await shot('below-min-preview');
}
console.log('errors:', errors.length ? errors.join('\n') : 'none');
check('no page or console errors', errors.length === 0);
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
