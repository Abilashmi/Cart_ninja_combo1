// Partial COD: the shopper pays a small advance online in Shopify's own
// checkout and the rest on delivery. Shared by the admin page, the server
// (services/partial-cod.server.js) and, as plain numbers, the storefront
// popup (extensions/cart-drawer/assets/brix_cod.js partialSplit).
//
// How it works: BRIX makes a one-time Shopify discount code worth the order
// total minus the advance, so Shopify checkout charges only the advance. When
// the order comes in (orders/create), BRIX adds the balance back to the order
// as a "Balance payable on delivery" line, so Shopify shows it as Partially
// paid, and tags it partial-cod.

// fixed = `amount`, percent = `percent` % of the order total, charges = the
// order's shipping + COD fee (the items are paid on delivery).
export const PARTIAL_COD_MODES = ['fixed', 'percent', 'charges'];
export const PARTIAL_COD_LIMITS = Object.freeze({ amount: [1, 100000], percent: [1, 90] });
// Advance by order total (rows) and by product (rules): how many, and each
// rule's picks (the settings blob must stay under cod_settings.php's 60,000 bytes).
export const PARTIAL_COD_RANGES_MAX = 10;
export const PARTIAL_COD_RULES_MAX = 5;
export const PARTIAL_COD_RULE_PICK_MAX = Object.freeze({ products: 30, collections: 10 });
export const PARTIAL_COD_ADVANCE_TYPES = ['fixed', 'percent'];
export const PARTIAL_COD_CODE_PREFIX = 'BRIX-PARTIAL-COD';
// Cart attribute on the Shopify checkout of a Partial COD order. The BRIX
// payment customization (extensions/brix-partial-cod-payment) hides Cash on
// Delivery while it is set, so the advance is always paid online.
export const PARTIAL_COD_ATTRIBUTE = '_brix_partial_cod';
export const PARTIAL_COD_TAGS = ['partial-cod', 'BRIX-COD'];
export const PARTIAL_COD_BALANCE_TITLE = 'Balance payable on delivery';

export const DEFAULT_PARTIAL_COD = Object.freeze({
  enabled: false,
  mode: 'fixed', // fixed: `amount` (₹) | percent: `percent` % of the order total | charges: shipping + COD fee
  amount: 50,
  percent: 10,
  // Offered only for order totals in this range (0 = no limit).
  minOrder: 0,
  maxOrder: 0,
  // Only part payment: where Partial COD is offered, full Cash on Delivery
  // isn't (the popup shows only Part payment, the server refuses a full COD
  // order). Orders outside the range above keep normal COD.
  only: false,
  // Advance by order total: [{ from, to, type: 'fixed' | 'percent', value }].
  // An order total with from <= total < to (to 0 = and above) asks for that row's
  // advance (fixed ₹ or % of the total) instead of mode / amount / percent above;
  // value 0 = no part payment in that range. Sorted by from.
  ranges: [],
  // Advance by product: [{ type, value, products: [{ id, title }], collections }].
  // A cart holding a product in a rule asks for at least that rule's advance:
  // the highest of the range / mode advance and every matching rule's.
  rules: [],
});

function num(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function money(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : fallback;
}

// Advance rows: valid ones only, at most PARTIAL_COD_RANGES_MAX, sorted by `from`.
function sanitizeRanges(value, base) {
  const list = Array.isArray(value) ? value : Array.isArray(base) ? base : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const from = money(r.from, 0);
    const to = money(r.to, 0);
    if (to > 0 && to <= from) continue;
    const type = r.type === 'percent' ? 'percent' : 'fixed';
    out.push({ from, to, type, value: type === 'percent' ? num(r.value, 0, 0, PARTIAL_COD_LIMITS.percent[1]) : num(r.value, 0, 0, PARTIAL_COD_LIMITS.amount[1]) });
    if (out.length >= PARTIAL_COD_RANGES_MAX) break;
  }
  return out.sort((a, b) => a.from - b.from);
}

const PICK_RE = { products: /^gid:\/\/shopify\/Product\/\d{1,20}$/, collections: /^gid:\/\/shopify\/Collection\/\d{1,20}$/ };

function cleanPicks(items, kind, max) {
  const type = kind === 'products' ? 'Product' : 'Collection';
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    const raw = String((item && typeof item === 'object' ? item.id : item) ?? '');
    const id = /^\d{1,20}$/.test(raw) ? `gid://shopify/${type}/${raw}` : raw;
    if (!PICK_RE[kind].test(id) || seen.has(id)) continue;
    seen.add(id);
    const title = item && typeof item === 'object' && typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    out.push({ id, title });
    if (out.length >= max) break;
  }
  return out;
}

// Advance rules: at least one pick and an advance above 0, at most PARTIAL_COD_RULES_MAX.
function sanitizeRules(value, base) {
  const list = Array.isArray(value) ? value : Array.isArray(base) ? base : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const type = r.type === 'percent' ? 'percent' : 'fixed';
    const v = type === 'percent' ? num(r.value, 0, 0, PARTIAL_COD_LIMITS.percent[1]) : num(r.value, 0, 0, PARTIAL_COD_LIMITS.amount[1]);
    const products = cleanPicks(r.products, 'products', PARTIAL_COD_RULE_PICK_MAX.products);
    const collections = cleanPicks(r.collections, 'collections', PARTIAL_COD_RULE_PICK_MAX.collections);
    if (!(v > 0) || (!products.length && !collections.length)) continue;
    out.push({ type, value: v, products, collections });
    if (out.length >= PARTIAL_COD_RULES_MAX) break;
  }
  return out;
}

export function sanitizePartialCod(patch, base = DEFAULT_PARTIAL_COD) {
  const b = { ...DEFAULT_PARTIAL_COD, ...(base && typeof base === 'object' ? base : {}) };
  const p = patch && typeof patch === 'object' ? patch : {};
  const has = (key) => Object.prototype.hasOwnProperty.call(p, key);
  const out = {
    enabled: has('enabled') ? Boolean(p.enabled) : Boolean(b.enabled),
    mode: PARTIAL_COD_MODES.includes(has('mode') ? p.mode : b.mode) ? (has('mode') ? p.mode : b.mode) : 'fixed',
    amount: num(has('amount') ? p.amount : b.amount, DEFAULT_PARTIAL_COD.amount, ...PARTIAL_COD_LIMITS.amount),
    percent: num(has('percent') ? p.percent : b.percent, DEFAULT_PARTIAL_COD.percent, ...PARTIAL_COD_LIMITS.percent),
    minOrder: money(has('minOrder') ? p.minOrder : b.minOrder, 0),
    maxOrder: money(has('maxOrder') ? p.maxOrder : b.maxOrder, 0),
    only: has('only') ? Boolean(p.only) : Boolean(b.only),
    ranges: sanitizeRanges(has('ranges') ? p.ranges : null, b.ranges),
    rules: sanitizeRules(has('rules') ? p.rules : null, b.rules),
  };
  if (out.maxOrder > 0 && out.maxOrder < out.minOrder) out.maxOrder = out.minOrder;
  return out;
}

/**
 * {partial_cod_amount} in a COD button text: what the shopper pays now with
 * Partial COD for an order of `price` (items) with `codFee`, plus the flat
 * shipping (shippingFee / freeShippingAbove; dynamic shipping isn't known
 * before the address, so 0). When part payment isn't offered for it, the
 * whole amount to pay on delivery. Mirrored by brix_cod.js partialTagAmount.
 */
export function partialCodTagAmount(settings, price, codFee, products = null) {
  const p = Number(price);
  if (price == null || !Number.isFinite(p)) return null;
  const s = settings && typeof settings === 'object' ? settings : {};
  const fee = Number(codFee) || 0;
  const ship = s.shippingMode !== 'advanced' && Number(s.shippingFee) > 0
    && !(Number(s.freeShippingAbove) > 0 && p >= Number(s.freeShippingAbove)) ? Number(s.shippingFee) : 0;
  const total = Math.round((p + fee + ship) * 100) / 100;
  const split = partialCodSplit(s.partialCod, total, Math.round((fee + ship) * 100) / 100, products);
  return split ? split.advance : total;
}

const numericId = (value) => { const m = /(\d{1,20})$/.exec(String(value ?? '')); return m ? m[1] : ''; };

/**
 * The advance asked for by the products in the cart: the highest of every
 * matching rule's (fixed ₹ or % of `total`), 0 when no rule matches.
 * `products` = ids (gids or numeric) or { id, collections }; collections count
 * only where the caller knows them (the server does, the cart drawer's lines
 * carry none). Mirrored by brix_cod.js partialSplit.
 */
export function partialRuleAdvance(config, total, products) {
  const rules = Array.isArray(config?.rules) ? config.rules : [];
  const list = (Array.isArray(products) ? products : []).map((p) => (p && typeof p === 'object' ? p : { id: p }));
  let top = 0;
  for (const rule of rules) {
    const ids = new Set((rule.products || []).map((x) => numericId(x?.id ?? x)).filter(Boolean));
    const cols = new Set((rule.collections || []).map((x) => numericId(x?.id ?? x)).filter(Boolean));
    const hit = list.some((p) => (numericId(p.id) && ids.has(numericId(p.id))) || (p.collections || []).some((c) => cols.has(numericId(c))));
    if (!hit) continue;
    top = Math.max(top, rule.type === 'percent' ? (Number(total) * Number(rule.value)) / 100 : Number(rule.value));
  }
  return top;
}

/**
 * The advance and the balance for an order `total` (shop currency), or null
 * when Partial COD isn't on offer for it: switched off, outside the order
 * range, or an advance that would cover the whole order. The advance is in
 * whole rupees (a percentage rounds up), at least ₹1. `charges` = the order's
 * shipping + COD fee, the advance in `charges` mode; an order with neither
 * (free shipping, no fee) gets no part payment, so normal COD.
 * Advance by order total: the row the total falls in (ranges) replaces the
 * mode's advance (a row of 0 = none). Advance by product: a cart with a
 * product in a rule asks for the highest of that and the rule's (`products`,
 * see partialRuleAdvance).
 */
export function partialCodSplit(config, total, charges = 0, products = null) {
  const cfg = config && typeof config === 'object' ? config : null;
  const t = Number(total);
  if (!cfg || !cfg.enabled || !Number.isFinite(t) || t <= 0) return null;
  if (Number(cfg.minOrder) > 0 && t < Number(cfg.minOrder)) return null;
  if (Number(cfg.maxOrder) > 0 && t > Number(cfg.maxOrder)) return null;
  const row = (cfg.ranges || []).find((r) => t >= Number(r.from) && !(Number(r.to) > 0 && t >= Number(r.to)));
  const base = row ? (row.type === 'percent' ? (t * Number(row.value)) / 100 : Number(row.value))
    : cfg.mode === 'percent' ? (t * Number(cfg.percent)) / 100
      : cfg.mode === 'charges' ? Number(charges)
        : Number(cfg.amount);
  const raw = Math.max(Number.isFinite(base) ? base : 0, partialRuleAdvance(cfg, t, products));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const advance = Math.max(1, Math.ceil(raw - 1e-9));
  if (advance >= t) return null;
  return { advance, balance: Math.round((t - advance) * 100) / 100 };
}
