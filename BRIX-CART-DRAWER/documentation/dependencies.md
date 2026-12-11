# Dependencies

## Shared files copied (`shared/`)
shopify.server + session-db.server, db.server (services, via `db_proxy.php`), plans config, plan-permissions / plan-schema, billing +
scheduler + analytics-aggregator (pulled in by shopify.server and ai-credits), ai-credits, ai-llm, analytics-schema, pairing-assistant
(server + route + component, shared with FBT), shop-integrations (Shiprocket switch), product-search route, PlanContext, CurrencyContext,
PlanGate, AppSaveBar, ColorField, FeatureToggle, SliderField, ProductPickerBody, the BrixBar client (`components/ai-agent/` +
`ai-module-routes.js`, `ai-handoff.js`, `tip-parser.js`, `analytics.shared.js`, `money-display.js`), currency (server + shared),
price-tags + partial-cod.shared (Checkout text price tags), pairing.shared, fbt-ai.shared, color.shared, with-timeout, api-helpers,
internal-auth, extension `shopify.extension.toml` + `locales/en.default.json` + the `brix-i18n` / `brix-font` snippets, PHP
`internal_auth.php`, `plan_helpers.php`, `plan_config.php`, `shop_integrations.php`, `integrations_admin.php`, `db_proxy.php`,
package.json, shopify.app.toml (committed version), test helpers `tests/packs/register.mjs` + `resolve-hooks.mjs`, `tests/cod/php-harness.mjs`,
`tests/fixtures/*.ts`.
Reference only (mixed with other modules): `cart-config-writes.server.js` (also FBT), `config/plans.js`, `shopify.app.toml`,
`billing.server.js`, the ai-agent folder.

## Unavoidable dependencies NOT copied (need adapting)
| Missing | Used by | Adaptation |
|---|---|---|
| AI agent server: `ai-agent-tools.server.js`, `ai-tool-schemas.js`, `api.ai.chat.jsx`, `store-config-snapshot.server.js` | BrixBar (client copied), `tests/ai-handoff/drawer-status` / `image-banner` / `upsell-ai-mode` | Drop the `<BrixBar />` mount in `CartEditorSidebar.jsx`, or bring the AI agent along. Its drawer tools also write the legacy record (`syncCheckoutButtonToLegacyRecord`, `syncDrawerStatusToLegacyRecord`) |
| `extensions/cart-drawer/assets/brix_cod.js` (COD module) | App embed; drawer COD button slot and `{cod_fee}` / `{prepaid_price}` tags; `customization-browser-check.mjs` | The drawer works without it (no COD button); price tags fall back |
| `assets/brix_i18n_<lang>.js` (generated) + `app/i18n/*` | `bxT(...)` calls in the drawer | The drawer falls back to the English written at each call site |
| `price-display.server.js` / `window.__brixWholePrices` | `formatMoney` in the drawer | "Hide decimals in prices" store setting; optional |
| Coupon Banner (`app.productwidget.jsx`, `coupon-slider-render.liquid`) | shares `coupon_slider_settings` and `coupon-style.shared.js` | The drawer reads its coupons from `cart_drawer.coupon_data` first; never writes the Banner's fields |
| FBT (`fbt-style.shared.js`, `fbt-offer-shopify.server.js`, FBT tables) | FBT save functions in `cart-config-writes.server.js`; `customization-fixes.test.mjs` | Keep only the cart drawer save functions if FBT isn't merged |
| `cod.shared.js` | `continue-shopping.test.mjs` (compares the COD copy of the rules) | Skip that comparison without COD |
| `php_backend/config.php` (DB credentials, not in git) | every PHP file here | Use the target server's own config |
| Home status / guided setup / billing pages that mention the drawer | module toggles, plan names | Keep only the drawer parts |

Left out as legacy (not used by the live editor or the app embed): `app.cartdrawer.old.jsx`, `api.cartdrawer-config.jsx`,
`app.upsell.jsx`, `AiUpsellSection.jsx`, `CouponSliderEditor.jsx`, `ProgressBarEditor.jsx`, `UpsellProductEditor.jsx`,
`MilestoneProgressBarPreview.jsx`, `UpsellComponents.jsx`, extension assets `cart_drawer.js/.css` and `cartdrawer.js/.css`.

## Database tables the code expects (no schema shipped)
- Legacy `cart_drawer` (PHP-owned: `cartStatus`, `progress_data`, `coupon_data`, `upsell_data`, `checkout_button_style` JSON,
  `custom_css`, `countdown_data`). The storefront reads this, joined with `cart_drawer_config`.
- `cart_drawer_config` (announcement, general, header, design, empty cart, countdown timer, `banner_*`; banner and announcement columns
  heal themselves), `progress_bar_settings`, `progress_bar_tiers` (incl. `reward_pricing`, `reward_variants`, `reward_badge_label`,
  `reward_note`, self-healing), `upsell_widget_settings` (incl. `button_follow_checkout`, `product_title_color`, `price_color`),
  `upsell_rules`, `coupon_slider_settings` (shared with the Coupon Banner), `coupons`.
- Analytics from the storefront: `cart_click_events`, `analytics_sessions`. Shiprocket switch: `shop_integrations`. Plans: `shops`.
  AI upsell pairing reads `store_order_line_items`.
Map these onto Combo Forge's database layer; services call `db.server` directly.

## Shopify
Scopes used: read_products (pickers, `api.product-search`), read/write_discounts (the reward automatic discount), read_orders (pairing
from past orders). The reward Function needs `api_version = 2026-07` and `npm run deploy`. The storefront reads its config straight
from the PHP host (`https://int.thebrix.io/save_cart_drawer.php`), not through the App Proxy.
