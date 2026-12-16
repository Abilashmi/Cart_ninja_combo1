// Internal → Stores: the page and the CSV, from utils/store-features.js rows.
// No scripts (the internal pages' CSP allows none): filters are a GET form.
import { escHtml, internalPage } from './internal-page.js';
import { FEATURES, SHOW_OPTIONS, SORT_OPTIONS, filterRows, planLabel, summarize } from './store-features.js';
import { PLANS } from '../config/plans.js';

const SHOW_LABELS = { installed: 'Installed', uninstalled: 'Uninstalled', all: 'All stores' };
const SORT_LABELS = { name: 'Name', newest: 'Newest install', plan: 'Plan (highest first)', orders: 'Most orders this month', features: 'Most features on' };
const count = (n) => Number(n || 0).toLocaleString('en-IN');

function ordersCell(o) {
  if (!o) return '<td class="num orders"><span class="st unk">?</span></td>';
  const limit = o.cap == null ? 'this month, no limit' : `of ${count(o.cap)} this month`;
  return `<td class="num orders"><b>${count(o.month)}</b>${o.overCap ? '<span class="tag over">Limit reached</span>' : ''}
    <small>${limit}</small><small>${count(o.last30)} in 30 days</small></td>`;
}

const CSS = `
  .summary { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
  .tile { display: flex; flex-direction: column; gap: 4px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; text-decoration: none; color: var(--fg); background: var(--bg); }
  .tile:hover, .tile.picked { border-color: var(--accent); }
  .tile b { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .tile span { font-size: 13px; color: var(--muted); }
  .meter { height: 4px; border-radius: 2px; background: var(--line); overflow: hidden; }
  .meter i { display: block; height: 100%; background: var(--accent); }
  .plans { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 14px; color: var(--muted); }
  form.filters { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; align-items: end; }
  form.filters .actions { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { text-align: left; vertical-align: top; padding: 9px 10px; border-bottom: 1px solid var(--line); }
  th { position: sticky; top: 0; background: var(--panel); font-size: 12px; color: var(--muted); font-weight: 600; white-space: nowrap; }
  tbody tr:last-child td { border-bottom: 0; }
  td.store { min-width: 190px; }
  td.store b { display: block; font-size: 14px; }
  td small { display: block; color: var(--muted); max-width: 210px; }
  td.day { white-space: nowrap; }
  td.orders { white-space: nowrap; min-width: 128px; }
  td.orders b { font-size: 14px; }
  td.orders small { max-width: none; }
  td.orders .tag { margin: 2px 0 2px 0; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td.num b { display: block; }
  .st { display: inline-block; font-weight: 600; white-space: nowrap; }
  .st.on { color: #1a7f37; }
  .st.off { color: var(--muted); font-weight: 400; }
  .st.unk { color: #9a6700; }
  @media (prefers-color-scheme: dark) { .st.on { color: #3fb950; } .st.unk { color: #d29922; } }
  .tag.over { color: var(--bad); border-color: var(--bad); }
  .tag { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line); color: var(--muted); margin-left: 4px; }
  .links { display: flex; gap: 10px; font-size: 12px; margin-top: 2px; }
  .note { font-size: 13px; }
  .warn { color: var(--bad); }
`;

const qs = (filters, over = {}) => {
  const p = new URLSearchParams();
  const all = { ...filters, ...over };
  if (all.show && all.show !== 'installed') p.set('show', all.show);
  ['has', 'plan', 'q'].forEach((k) => { if (all[k]) p.set(k, all[k]); });
  if (all.sort && all.sort !== 'name') p.set('sort', all.sort);
  Object.entries(over).forEach(([k, v]) => { if (!['show', 'has', 'plan', 'q', 'sort'].includes(k) && v != null) p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

const options = (values, labels, picked) => values.map((v) => `<option value="${escHtml(v)}"${v === picked ? ' selected' : ''}>${escHtml(labels[v] ?? v)}</option>`).join('');

function statusCell(f) {
  const text = f.on === true ? 'On' : f.on === false ? 'Off' : '?';
  const cls = f.on === true ? 'on' : f.on === false ? 'off' : 'unk';
  return `<td><span class="st ${cls}">${text}</span>${f.note ? `<small>${escHtml(f.note)}</small>` : ''}</td>`;
}

const adminUrl = (shop) => `https://admin.shopify.com/store/${encodeURIComponent(shop.replace(/\.myshopify\.com$/, ''))}`;

function storeRow(r) {
  const plan = r.planLabel ? `${escHtml(r.planLabel)}${r.interval === 'annual' || r.interval === 'yearly' ? ' <span class="tag">Yearly</span>' : ''}` : '<span class="st off">—</span>';
  const trial = r.trialEnds && r.trialEnds >= new Date().toISOString().slice(0, 10) ? `<small>Trial to ${escHtml(r.trialEnds)}</small>` : '';
  return `<tr>
    <td class="store"><b>${escHtml(r.name || r.shop)}${r.installed ? '' : '<span class="tag">Uninstalled</span>'}</b>
      <small>${escHtml(r.host && r.host !== r.shop ? `${r.host} · ${r.shop}` : r.shop)}</small>
      <span class="links"><a href="${adminUrl(r.shop)}" target="_blank" rel="noopener noreferrer">Shopify admin</a>${r.installed ? `<a href="/internal/reports?shop=${encodeURIComponent(r.shop)}">Report</a>` : ''}</span></td>
    <td>${plan}${trial}</td>
    ${ordersCell(r.orders)}
    <td class="day">${escHtml(r.since)}</td>
    ${FEATURES.map((f) => statusCell(r.features[f.key])).join('')}
    <td class="num">${r.onCount}</td>
  </tr>`;
}

function summaryCard(summary, filters) {
  const n = summary.stores;
  const tiles = FEATURES.map((f) => {
    const s = summary.features[f.key];
    const pct = n ? Math.round((s.on / n) * 100) : 0;
    const picked = filters.has === f.key;
    return `<a class="tile${picked ? ' picked' : ''}" href="/internal/stores${qs(filters, { has: picked ? '' : f.key })}">
      <span>${escHtml(f.label)}</span><b>${n && s.unknown === n ? '?' : s.on}</b>
      <div class="meter" aria-hidden="true"><i style="width:${pct}%"></i></div>
      <span>${pct}% of ${n}${s.unknown ? ` · ${s.unknown} unknown` : ''}</span></a>`;
  }).join('');
  const plans = Object.keys(PLANS).filter((k) => summary.plans[k])
    .map((k) => `<a href="/internal/stores${qs(filters, { plan: filters.plan === k ? '' : k })}">${escHtml(planLabel(k))} ${summary.plans[k]}</a>`).join('');
  return `<section class="card">
    <b>${n} ${escHtml(SHOW_LABELS[filters.show].toLowerCase())} store${n === 1 ? '' : 's'}${filters.show === 'all' ? '' : ''}</b>
    <div class="summary">${tiles}</div>
    ${plans ? `<div class="plans">Plans: ${plans}</div>` : ''}
    ${summary.orders ? `<div class="plans">Orders: ${count(summary.orders.month)} this month · ${count(summary.orders.last30)} in the last 30 days${summary.orders.overCap ? ` · <a href="/internal/stores${qs(filters, { sort: 'orders' })}">${summary.orders.overCap} at their plan's limit</a>` : ''}</div>` : '<div class="plans">Orders: could not be read</div>'}
  </section>`;
}

function filterForm(filters) {
  const featureOpts = [['', 'Any'], ...FEATURES.map((f) => [f.key, f.label])]
    .map(([v, l]) => `<option value="${v}"${v === filters.has ? ' selected' : ''}>${escHtml(l)}</option>`).join('');
  const planOpts = [['', 'Any plan'], ...Object.keys(PLANS).map((k) => [k, planLabel(k)])]
    .map(([v, l]) => `<option value="${v}"${v === filters.plan ? ' selected' : ''}>${escHtml(l)}</option>`).join('');
  return `<form class="card filters" method="get" action="/internal/stores">
    <label for="show">Stores<select id="show" name="show">${options(SHOW_OPTIONS, SHOW_LABELS, filters.show)}</select></label>
    <label for="has">Has switched on<select id="has" name="has">${featureOpts}</select></label>
    <label for="plan">Plan<select id="plan" name="plan">${planOpts}</select></label>
    <label for="q">Search<input id="q" name="q" type="search" value="${escHtml(filters.q)}" placeholder="Name or domain"></label>
    <label for="sort">Sort<select id="sort" name="sort">${options(SORT_OPTIONS, SORT_LABELS, filters.sort)}</select></label>
    <div class="actions"><button type="submit">Apply</button><a href="/internal/stores${qs(filters, { download: 'csv' })}">Download CSV</a></div>
  </form>`;
}

/**
 * @param data loadStoreFeatures() result
 * @param filters readFilters() result
 */
export function renderStoresPage(data, filters) {
  const rows = filterRows(data.rows, filters);
  const summary = summarize(data.rows, filters.show);
  const loaded = data.loadedAt ? new Date(data.loadedAt).toISOString().slice(0, 16).replace('T', ' ') : '';
  const notes = [];
  if (data.failed?.length) notes.push(`<p class="note warn">Could not read: ${escHtml(data.failed.join(', '))}. Those columns show "?".</p>`);
  if (data.pending?.names) notes.push('<p class="note">Store names are still loading from Shopify; reload in a minute.</p>');
  if (data.pending?.cod) notes.push(`<p class="note">COD not read yet for ${data.pending.cod} store${data.pending.cod === 1 ? '' : 's'}; it keeps loading, reload in a minute.</p>`);
  if (data.pending?.embeds) notes.push(`<p class="note">App embed not checked yet for ${data.pending.embeds} store${data.pending.embeds === 1 ? '' : 's'}; it keeps loading, reload in a minute.</p>`);

  const table = rows.length
    ? `<div class="scroll"><table>
        <thead><tr><th>Store</th><th>Plan</th><th>Orders</th><th>Installed</th>${FEATURES.map((f) => `<th>${escHtml(f.label)}</th>`).join('')}<th>Features on</th></tr></thead>
        <tbody>${rows.map(storeRow).join('')}</tbody></table></div>`
    : '<section class="card"><p>No store matches these filters.</p></section>';

  return internalPage('Stores', `
  <div><div class="eyebrow">BRIX internal</div><h1>Stores and features</h1></div>
  <p>Which features each store has switched on, as saved in BRIX. Read ${escHtml(loaded)} UTC · <a href="/internal/stores${qs(filters, { fresh: '1' })}">Read again now</a></p>
  ${notes.join('')}
  ${summaryCard(summary, filters)}
  ${filterForm(filters)}
  <p class="note">Showing ${rows.length} of ${summary.stores}.</p>
  ${table}
  <section class="card note">
    <p><b>On</b> = switched on in BRIX. <b>?</b> = could not be read. Cart drawer is the Cart Editor's switch: a store past its plan's monthly orders is paused whatever it says, and nothing shows on the storefront without the app embed. App embed = "Custom Cart Drawer" in the live theme (COD, Packs and FBT load through it too). COD = on in at least one place. Combo pages and Packs count active ones. Orders = every order the store got (not test, not cancelled), the number plan limits count, by UTC day. Features on counts cart drawer, COD, combo pages, Packs, FBT, Coupon Banner and abandoned carts.</p>
  </section>
  <form class="foot" method="post" action="/internal/stores">
    <span><a href="/internal/reports">Client reports</a> · <a href="/internal/chat">Support chat</a></span>
    <input type="hidden" name="intent" value="logout">
    <button class="plain" type="submit">Sign out</button>
  </form>`, { wide: true, css: CSS });
}

// ---- CSV -------------------------------------------------------------------

function cell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  let s = String(v);
  // Store names come from merchants: a leading = + - @ would run as a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const onText = (f) => (f.on === true ? 'On' : f.on === false ? 'Off' : 'Unknown');

/** The filtered rows as CSV (UTF-8 BOM, CRLF), one row per store. */
export function renderStoresCsv(data, filters) {
  const rows = filterRows(data.rows, filters);
  const head = ['Store', 'Shop domain', 'Website', 'Installed', 'Plan', 'Billing', 'Trial ends', 'Installed on',
    'Orders this month', 'Plan monthly orders', 'Orders last 30 days',
    ...FEATURES.flatMap((f) => [f.label, `${f.label} details`]), 'Features on'];
  const lines = [head, ...rows.map((r) => [
    r.name || r.shop, r.shop, r.host, r.installed, r.planLabel, r.interval, r.trialEnds, r.since,
    r.orders?.month, r.orders ? (r.orders.cap ?? 'No limit') : null, r.orders?.last30,
    ...FEATURES.flatMap((f) => [onText(r.features[f.key]), r.features[f.key].note || '']),
    r.onCount,
  ])];
  return `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}
