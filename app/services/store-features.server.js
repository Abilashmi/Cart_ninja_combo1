// Loads Internal → Stores: every store BRIX was installed on and which
// features it has switched on. One query per table through db_proxy.php
// (never one per store, no JOINs: the tables' collations differ), COD from
// cod_settings.php per installed store (Node never reads COD storage with raw
// SQL), store names from the Reports store list and the Custom Cart Drawer app
// embed from each live theme. Merged by utils/store-features.js.
//
// The per-store parts (COD, embeds, names) never hold the page for long: what
// isn't ready within a few seconds shows as "not checked yet" and keeps
// loading in the background for the next visit. COD reads go 3 at a time:
// the PHP host's MySQL has few connections and also serves the storefronts.
import { getDb } from './db.server';
import { isEmbedEnabledInSettings } from './theme-embed.server';
import { CART_DRAWER_EMBED_HANDLE } from '../config/theme-extension';
import { isValidPlanKey } from '../config/plans.js';
import { buildStoreRows } from '../utils/store-features.js';

const TABLES_CACHE_MS = 5 * 60 * 1000;
const COD_CACHE_MS = 10 * 60 * 1000;
const EMBED_CACHE_MS = 6 * 60 * 60 * 1000;
const WAIT_MS = 6000;
const COD_TIME_LIMIT_MS = 8000;
const COD_AT_ONCE = 3;
const SHOPIFY_AT_ONCE = 8;

export const QUERIES = {
  shops: 'SELECT shop_domain, is_active, plan_key, plan_name, billing_interval, trial_ends_on, created_at FROM shops',
  // Older databases without the plan columns (plan-schema.server.js adds them on first use).
  shopsBasic: 'SELECT shop_domain, is_active, created_at FROM shops',
  cart: 'SELECT shop, cartStatus, progress_status, coupon_status, upsell_status, countdown_status FROM cart_drawer',
  combos: 'SELECT shop_domain, COUNT(*) AS n FROM combo_templates WHERE is_active = 1 GROUP BY shop_domain',
  packs: "SELECT shop_domain, COUNT(*) AS n FROM brix_packs WHERE status = 'active' AND enabled = 1 GROUP BY shop_domain",
  fbt: 'SELECT shop_domain, is_enabled FROM fbt_widget_settings',
  coupon: 'SELECT shop_domain, is_enabled FROM coupon_slider_settings',
  shiprocket: 'SELECT shop, shiprocket_enabled FROM shop_integrations',
  abandoned: 'SELECT shop, enabled FROM abandoned_settings',
  // Every order the store got (the number plan limits count, billable-orders.server.js),
  // this calendar month and the last 30 days, days as billing reads them (UTC).
  orders: `SELECT shop_domain,
      SUM(CASE WHEN date >= ? THEN billable_order_count ELSE 0 END) AS month,
      SUM(CASE WHEN date >= ? THEN billable_order_count ELSE 0 END) AS last30
    FROM analytics_daily_rollup WHERE date >= ? GROUP BY shop_domain`,
};

/** [month start, 30 days back, the earlier of the two] as YYYY-MM-DD, for QUERIES.orders. */
export function orderWindow(now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const month = `${today.slice(0, 7)}-01`;
  const back = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
  return [month, back, month < back ? month : back];
}

export const SOURCE_LABELS = {
  shops: 'store list', cart: 'cart drawer', combos: 'combo pages', packs: 'Packs', fbt: 'FBT',
  coupon: 'Coupon Banner', shiprocket: 'Shiprocket', abandoned: 'abandoned carts', cod: 'COD', orders: 'orders',
};

// Shopify, sessions and COD are loaded only when used, so the tests (which
// pass their own sources) never start Prisma or the Shopify app.
const readCod = async (shop) => (await import('./cod.server')).getCodSettingsWithRuntime(shop);
const listReportShops = async (opts) => (await import('./client-report.server')).listReportShops(opts);
const shopifyAdmin = async (shop) => (await import('../shopify.server')).unauthenticated.admin(shop);
const legacyPlan = async (name) => (await import('./plan-permissions.server')).aliasLegacyPlanName(name);

async function runQuery(sql, params = []) {
  const [rows] = await getDb().execute(sql, params);
  return Array.isArray(rows) ? rows : [];
}

function withTimeout(promise, ms, fallback) {
  let timer;
  return Promise.race([
    Promise.resolve().then(() => promise).catch(() => fallback),
    new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

/**
 * A per-store value read `atOnce` stores at a time, cached `ttl` ms, filled in
 * the background: get(shops) waits up to WAIT_MS, then answers with what's in.
 */
function perStoreCache({ ttl, atOnce }) {
  const store = new Map(); // shop → { at, value }
  let run = null;
  const snapshot = (shops) => new Map(shops.filter((s) => store.has(s)).map((s) => [s, store.get(s).value]));
  return {
    get(shops, { fresh = false, readOne }) {
      const now = Date.now();
      const due = shops.filter((s) => fresh || !store.has(s) || now - store.get(s).at > ttl);
      if (due.length && !run) {
        run = mapLimit(due, atOnce, async (shop) => {
          store.set(shop, { at: Date.now(), value: await readOne(shop) });
        }).catch(() => {}).finally(() => { run = null; });
      }
      if (!run) return Promise.resolve(snapshot(shops));
      return withTimeout(run.then(() => snapshot(shops)), WAIT_MS, null).then((m) => m || snapshot(shops));
    },
    clear() { store.clear(); },
  };
}

// ---- COD ------------------------------------------------------------------

const codCache = perStoreCache({ ttl: COD_CACHE_MS, atOnce: COD_AT_ONCE });

const codReader = (read = readCod) => (shop) => withTimeout(
  Promise.resolve().then(() => read(shop)),
  COD_TIME_LIMIT_MS,
  { error: true },
).catch(() => ({ error: true }));

// ---- App embed ------------------------------------------------------------

const THEME_QUERY = `#graphql
  query BrixEmbed {
    themes(first: 1, roles: [MAIN]) {
      nodes {
        name
        files(filenames: ["config/settings_data.json"], first: 1) {
          nodes { body { ... on OnlineStoreThemeFileBodyText { content } ... on OnlineStoreThemeFileBodyUrl { url } } }
        }
      }
    }
  }`;

/** settings_data.json text → object (themes often start it with a /* comment *\/). */
export function parseSettingsData(text) {
  const body = String(text || '').replace(/^\uFEFF?\s*\/\*[\s\S]*?\*\/\s*/, '');
  return JSON.parse(body);
}

let embedErrorLogged = false;
async function readEmbed(shop) {
  try {
    const { admin } = await shopifyAdmin(shop);
    const res = await admin.graphql(THEME_QUERY);
    const json = await res.json();
    if (json?.errors?.length && !embedErrorLogged) {
      embedErrorLogged = true;
      console.warn(`[internal stores] theme query failed on ${shop}:`, json.errors[0]?.message);
    }
    const theme = json?.data?.themes?.nodes?.[0];
    const body = theme?.files?.nodes?.[0]?.body;
    let content = body?.content;
    // Big files come back as a link to the file instead of its text.
    if (!content && body?.url) {
      const file = await fetch(body.url, { signal: AbortSignal.timeout(8000) });
      if (file.ok) content = await file.text();
    }
    if (!theme || !content) return { checked: false, enabled: null };
    return { checked: true, enabled: isEmbedEnabledInSettings(parseSettingsData(content), CART_DRAWER_EMBED_HANDLE), theme: theme.name || '' };
  } catch {
    return { checked: false, enabled: null };
  }
}

const embedCache = perStoreCache({ ttl: EMBED_CACHE_MS, atOnce: SHOPIFY_AT_ONCE });

// ---- Store names (the Reports list, cached 6 h there) --------------------

let namesRun = null;
function namesFor({ fresh, listShops = listReportShops }) {
  if (!namesRun) {
    namesRun = Promise.resolve().then(() => listShops({ fresh }))
      .then((list) => new Map(list.map((s) => [String(s.shop).toLowerCase(), { name: s.name, host: s.host }])))
      .catch(() => null)
      .finally(() => { namesRun = null; });
  }
  return withTimeout(namesRun, WAIT_MS, null);
}

// ---- Everything ----------------------------------------------------------

let tablesCache = { at: 0, value: null };

/** The plan the app goes by (plan-permissions.server.js getShopPlan): plan_key, else the old plan_name. */
async function withPlans(shops, aliasPlan) {
  if (!shops) return shops;
  return Promise.all(shops.map(async (s) => {
    if (s.plan_key && isValidPlanKey(s.plan_key)) return s;
    if (!('plan_key' in s) && !('plan_name' in s)) return s;
    return { ...s, plan_key: await aliasPlan(s.plan_name) };
  }));
}

async function loadTables(query, aliasPlan) {
  const failed = [];
  const params = { orders: orderWindow() };
  const read = (name) => Promise.resolve().then(() => query(QUERIES[name], params[name] || [])).catch((e) => {
    console.warn(`[internal stores] ${name} query failed:`, e?.message);
    if (SOURCE_LABELS[name]) failed.push(SOURCE_LABELS[name]);
    return null;
  });
  let shops = await Promise.resolve().then(() => query(QUERIES.shops)).catch(() => null);
  if (!shops) shops = await read('shopsBasic');
  if (!shops) failed.push(SOURCE_LABELS.shops);
  shops = await withPlans(shops, aliasPlan);
  const [cart, combos, packs, fbt, coupon, shiprocket, abandoned, orders] = await Promise.all(
    ['cart', 'combos', 'packs', 'fbt', 'coupon', 'shiprocket', 'abandoned', 'orders'].map(read),
  );
  const installed = (shops || []).filter((s) => Number(s.is_active) === 1 || s.is_active === true).map((s) => String(s.shop_domain).toLowerCase());
  return { raw: { shops, cart, combos, packs, fbt, coupon, shiprocket, abandoned, orders }, installed, failed, loadedAt: new Date().toISOString() };
}

/**
 * { rows, failed: [source labels], loadedAt, pending: { names, cod, embeds } }.
 * `sources` replaces the real readers in tests (and skips every cache):
 *   { query(sql, params) → rows, cod(shop) → { settings, runtime }, listShops({ fresh }), readEmbed(shop), aliasPlan(name) }
 */
export async function loadStoreFeatures({ fresh = false, sources = {} } = {}) {
  const testing = Object.keys(sources).length > 0;
  if (testing) { codCache.clear(); embedCache.clear(); }
  let tables = !testing && !fresh && tablesCache.value && Date.now() - tablesCache.at < TABLES_CACHE_MS ? tablesCache.value : null;
  if (!tables) {
    tables = await loadTables(sources.query || runQuery, sources.aliasPlan || legacyPlan);
    if (!testing) tablesCache = { at: Date.now(), value: tables };
  }

  const [cod, embeds, names] = await Promise.all([
    codCache.get(tables.installed, { fresh, readOne: codReader(sources.cod) }),
    embedCache.get(tables.installed, { fresh, readOne: sources.readEmbed || readEmbed }),
    namesFor({ fresh, listShops: sources.listShops }),
  ]);
  const failed = [...tables.failed];
  const codValues = [...cod.values()];
  if (codValues.length && codValues.every((e) => e?.error)) failed.push(SOURCE_LABELS.cod);

  return {
    rows: buildStoreRows({ ...tables.raw, cod, embeds, names }),
    failed,
    loadedAt: tables.loadedAt,
    pending: {
      names: !names,
      cod: tables.installed.filter((s) => !cod.has(s)).length,
      embeds: tables.installed.filter((s) => !embeds.has(s)).length,
    },
  };
}
