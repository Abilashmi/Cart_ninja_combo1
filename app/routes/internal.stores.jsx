// Internal → Stores: every store BRIX is on and which features it has
// switched on, with totals, filters and a CSV (?download=csv). Same password
// and cookie as Reports. Resource route, so root.jsx never renders here.
import { loadStoreFeatures } from '../services/store-features.server';
import { INTERNAL_HEADERS, internalEnabled, isSignedIn, signIn, signOut } from '../utils/internal-auth.server';
import { escHtml, internalPage } from '../utils/internal-page';
import { readFilters } from '../utils/store-features.js';
import { renderStoresCsv, renderStoresPage } from '../utils/store-features-page.js';

const html = (body, status = 200, extra = {}) => new Response(body, { status, headers: { ...INTERNAL_HEADERS, ...extra } });

const closedPage = () => internalPage('Stores', `
  <div><div class="eyebrow">BRIX internal</div><h1>Stores are switched off</h1></div>
  <p>Set a REPORTS_PASSWORD of at least 12 characters on the server to open them.</p>`);

const loginPage = (error) => internalPage('Stores sign in', `
  <div><div class="eyebrow">BRIX internal</div><h1>Stores and features</h1></div>
  <form class="card" method="post">
    <input type="hidden" name="intent" value="login">
    <label for="password">Password<input id="password" name="password" type="password" autocomplete="current-password" required autofocus></label>
    ${error ? `<p class="error">${escHtml(error)}</p>` : ''}
    <button type="submit">Sign in</button>
  </form>`);

export async function loader({ request }) {
  if (!internalEnabled()) return html(closedPage(), 503);
  if (!(await isSignedIn(request))) return html(loginPage());
  const url = new URL(request.url);
  const filters = readFilters(url.searchParams);
  const data = await loadStoreFeatures({ fresh: url.searchParams.get('fresh') === '1' });
  if (url.searchParams.get('download') === 'csv') {
    const day = new Date().toISOString().slice(0, 10);
    return new Response(renderStoresCsv(data, filters), {
      headers: {
        ...INTERNAL_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="brix-stores-${day}.csv"`,
      },
    });
  }
  return html(renderStoresPage(data, filters));
}

export async function action({ request }) {
  if (!internalEnabled()) return html(closedPage(), 503);
  const form = await request.formData();
  if (form.get('intent') === 'logout') {
    return new Response(null, { status: 303, headers: { Location: '/internal/stores', 'Set-Cookie': await signOut() } });
  }
  const setCookie = await signIn(form.get('password'));
  if (!setCookie) return html(loginPage('That password is not right.'), 401);
  return new Response(null, { status: 303, headers: { Location: '/internal/stores', 'Set-Cookie': setCookie } });
}
