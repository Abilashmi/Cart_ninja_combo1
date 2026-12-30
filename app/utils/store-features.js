// Internal → Stores: which features each store has switched on. Pure: the
// loader (services/store-features.server.js) hands in the raw rows of each
// source, this merges them into one row per store, filters, sorts and counts.
//
// A feature is { on: true | false | null, note }: null = that source could not
// be read (table missing, PHP down, store not checked), drawn as "?" and never
// counted as off.
import { PLANS } from '../config/plans.js';

export const FEATURES = [
  { key: 'drawer', label: 'Cart drawer' },
  { key: 'embed', label: 'App embed' },
  { key: 'cod', label: 'COD' },
  { key: 'combo', label: 'Combo pages' },
  { key: 'packs', label: 'Packs' },
  { key: 'fbt', label: 'FBT' },
  { key: 'coupon', label: 'Coupon Banner' },
  { key: 'shiprocket', label: 'Shiprocket' },
  { key: 'abandoned', label: 'Abandoned carts' },
];
export const FEATURE_KEYS = FEATURES.map((f) => f.key);

export const SHOW_OPTIONS = ['installed', 'uninstalled', 'all'];
export const SORT_OPTIONS = ['name', 'newest', 'plan', 'orders', 'features'];

const key = (shop) => String(shop || '').trim().toLowerCase();
const flag = (v) => v === 1 || v === '1' || v === true;
const unknown = (note = '') => ({ on: null, note });
const PLAN_ORDER = Object.keys(PLANS);

export const planLabel = (planKey) => PLANS[planKey]?.label || (planKey ? String(planKey) : '');

/** rows → Map(shop → row); several rows for one shop = `merge(prev, row)`. */
function byShop(rows, col, merge = (prev, row) => prev || row) {
  if (!Array.isArray(rows)) return null;
  const map = new Map();
  rows.forEach((row) => {
    const shop = key(row?.[col]);
    if (shop) map.set(shop, merge(map.get(shop), row));
  });
  return map;
}

const anyOn = (field) => (prev, row) => (prev && flag(prev[field]) ? prev : row);

function drawerFeature(map, shop) {
  if (!map) return unknown();
  const row = map.get(shop);
  if (!row) return { on: false, note: 'Never saved' };
  const parts = [
    ['progress_status', 'Progress bar'],
    ['coupon_status', 'Coupons'],
    ['upsell_status', 'Upsell'],
    ['countdown_status', 'Timer'],
  ].filter(([col]) => flag(row[col])).map(([, label]) => label);
  const on = flag(row.cartStatus ?? row.cart_status);
  // Its parts only matter while the drawer is on.
  return { on, note: on ? parts.join(' · ') : '' };
}

function countFeature(map, shop, col = 'n') {
  if (!map) return unknown();
  const n = Number(map.get(shop)?.[col]) || 0;
  return { on: n > 0, note: n > 0 ? `${n} active` : '' };
}

function flagFeature(map, shop, col) {
  if (!map) return unknown();
  const row = map.get(shop);
  return { on: row ? flag(row[col]) : false, note: '' };
}

/**
 * COD from the stored settings (sanitizeCodSettings output) + runtime facts:
 * on = switched on and on in at least one place (as the Home page reads it).
 */
export function codFeature(entry) {
  if (!entry) return unknown('Not checked yet');
  if (entry.error || !entry.settings) return unknown('Could not read');
  const s = entry.settings;
  const places = s.surfaces || {};
  const where = [['drawer', 'Drawer'], ['product', 'Product'], ['combo', 'Combo']].filter(([k]) => places[k]).map(([, l]) => l);
  const on = Boolean(s.enabled) && where.length > 0;
  if (!on) return { on: false, note: s.enabled ? 'On, but in no place' : '' };
  const extras = [];
  if (s.partialCod?.enabled) extras.push('Partial COD');
  if (s.fullPay?.enabled) extras.push('Full payment');
  if (s.productPayment?.enabled) extras.push('Payment options');
  const prepaid = s.productPayment?.prepaid;
  if (prepaid?.enabled) {
    const rt = entry.runtime?.prepaid;
    extras.push(rt?.showOnly ? 'Prepaid (show only)' : rt?.verified ? 'Prepaid (live)' : 'Prepaid (not live)');
  }
  if (s.shippingMode && s.shippingMode !== 'simple') extras.push(s.shippingMode === 'shopify' ? 'Shopify rates' : 'Dynamic shipping');
  return { on: true, note: [where.join(' · '), ...extras].filter(Boolean).join('; ') };
}

function embedFeature(embeds, shop, installed) {
  if (!installed) return unknown();
  const e = embeds?.get(shop);
  if (!e) return unknown('Not checked yet');
  if (!e.checked) return unknown('Theme not readable');
  return { on: Boolean(e.enabled), note: e.theme ? `Theme: ${e.theme}` : '' };
}

/**
 * @param src {
 *   shops:      [{ shop_domain, is_active, plan_key?, billing_interval?, trial_ends_on?, created_at? }] | null
 *   names:      Map(shop → { name, host }) | null
 *   cart:       [{ shop, cartStatus, progress_status, coupon_status, upsell_status, countdown_status }] | null
 *   combos:     [{ shop_domain, n }] | null      (active templates)
 *   packs:      [{ shop_domain, n }] | null      (active Packs)
 *   fbt:        [{ shop_domain, is_enabled }] | null
 *   coupon:     [{ shop_domain, is_enabled }] | null
 *   shiprocket: [{ shop, shiprocket_enabled }] | null
 *   abandoned:  [{ shop, enabled }] | null
 *   orders:     [{ shop_domain, month, last30 }] | null   (every order of the store)
 *   cod:        Map(shop → { settings, runtime } | { error }) | null
 *   embeds:     Map(shop → { checked, enabled, theme? }) | null
 * } null = that source failed.
 * @returns rows [{ shop, name, host, installed, plan, planLabel, interval, trialEnds, since, orders, features, onCount }]
 *   orders = { month, last30, cap (the plan's monthly orders, null = no limit), overCap } | null (couldn't be read)
 */
export function buildStoreRows(src = {}) {
  const cart = byShop(src.cart, 'shop', anyOn('cartStatus'));
  const combos = byShop(src.combos, 'shop_domain');
  const packs = byShop(src.packs, 'shop_domain');
  const fbt = byShop(src.fbt, 'shop_domain', anyOn('is_enabled'));
  const coupon = byShop(src.coupon, 'shop_domain', anyOn('is_enabled'));
  const shiprocket = byShop(src.shiprocket, 'shop', anyOn('shiprocket_enabled'));
  const abandoned = byShop(src.abandoned, 'shop', anyOn('enabled'));
  const orders = byShop(src.orders, 'shop_domain');
  const shops = byShop(src.shops || [], 'shop_domain', (prev, row) => (prev && flag(prev.is_active) ? prev : row));

  return [...shops.entries()].map(([shop, s]) => {
    const installed = flag(s.is_active);
    const name = src.names?.get(shop);
    const features = {
      drawer: drawerFeature(cart, shop),
      embed: embedFeature(src.embeds, shop, installed),
      cod: installed ? codFeature(src.cod?.get(shop)) : unknown(),
      combo: countFeature(combos, shop),
      packs: countFeature(packs, shop),
      fbt: flagFeature(fbt, shop, 'is_enabled'),
      coupon: flagFeature(coupon, shop, 'is_enabled'),
      shiprocket: flagFeature(shiprocket, shop, 'shiprocket_enabled'),
      abandoned: flagFeature(abandoned, shop, 'enabled'),
    };
    return {
      shop,
      name: name?.name || '',
      host: name?.host || '',
      installed,
      plan: s.plan_key || '',
      planLabel: planLabel(s.plan_key),
      interval: s.billing_interval || '',
      trialEnds: dayOf(s.trial_ends_on),
      since: dayOf(s.created_at),
      orders: orderCounts(orders, shop, s.plan_key),
      features,
      // Features that make something show on the storefront (embed and
      // Shiprocket are settings, not features).
      onCount: ['drawer', 'cod', 'combo', 'packs', 'fbt', 'coupon', 'abandoned'].filter((k) => features[k].on === true).length,
    };
  });
}

function orderCounts(map, shop, planKey) {
  if (!map) return null;
  const row = map.get(shop);
  const month = Number(row?.month) || 0;
  const cap = PLANS[planKey] ? PLANS[planKey].orderCap ?? null : null;
  return { month, last30: Number(row?.last30) || 0, cap, overCap: cap != null && month >= cap };
}

function dayOf(v) {
  if (!v) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  const m = String(v).match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

/** Query string → { show, has, plan, q, sort }, anything unknown = default. */
export function readFilters(params) {
  const get = (k) => String(params?.get?.(k) ?? '').trim();
  const show = SHOW_OPTIONS.includes(get('show')) ? get('show') : 'installed';
  const has = FEATURE_KEYS.includes(get('has')) ? get('has') : '';
  const plan = PLANS[get('plan')] ? get('plan') : '';
  const sort = SORT_OPTIONS.includes(get('sort')) ? get('sort') : 'name';
  return { show, has, plan, q: get('q').slice(0, 80), sort };
}

const shownBy = (show) => (r) => (show === 'all' ? true : show === 'uninstalled' ? !r.installed : r.installed);

export function filterRows(rows, { show = 'installed', has = '', plan = '', q = '', sort = 'name' } = {}) {
  const needle = q.toLowerCase();
  const out = rows.filter(shownBy(show))
    .filter((r) => !has || r.features[has]?.on === true)
    .filter((r) => !plan || r.plan === plan)
    .filter((r) => !needle || r.shop.includes(needle) || r.name.toLowerCase().includes(needle) || r.host.toLowerCase().includes(needle));
  const byName = (a, b) => (a.name || a.shop).localeCompare(b.name || b.shop);
  const sorters = {
    name: byName,
    newest: (a, b) => b.since.localeCompare(a.since) || byName(a, b),
    plan: (a, b) => PLAN_ORDER.indexOf(b.plan) - PLAN_ORDER.indexOf(a.plan) || byName(a, b),
    orders: (a, b) => (b.orders?.month ?? -1) - (a.orders?.month ?? -1) || (b.orders?.last30 ?? -1) - (a.orders?.last30 ?? -1) || byName(a, b),
    features: (a, b) => b.onCount - a.onCount || byName(a, b),
  };
  return out.sort(sorters[sort] || byName);
}

/**
 * For the stores `show` picks: how many have each feature on, and how many
 * couldn't be read. { stores, features: { key: { on, unknown } }, plans: { key: n }, orders: { month, last30, overCap } | null }
 */
export function summarize(rows, show = 'installed') {
  const picked = rows.filter(shownBy(show));
  const features = Object.fromEntries(FEATURE_KEYS.map((k) => [k, {
    on: picked.filter((r) => r.features[k].on === true).length,
    unknown: picked.filter((r) => r.features[k].on === null).length,
  }]));
  const plans = {};
  picked.forEach((r) => { if (r.plan) plans[r.plan] = (plans[r.plan] || 0) + 1; });
  const counted = picked.filter((r) => r.orders);
  const orders = counted.length || !picked.length ? {
    month: counted.reduce((n, r) => n + r.orders.month, 0),
    last30: counted.reduce((n, r) => n + r.orders.last30, 0),
    overCap: counted.filter((r) => r.orders.overCap).length,
  } : null;
  return { stores: picked.length, features, plans, orders };
}
