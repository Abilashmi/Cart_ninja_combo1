# Architecture

## Admin (embedded app)
- `cart-drawer/app/routes/app.cartdrawer.jsx`: the Cart Editor page (`/app/cartdrawer`). Its loader reads every settings table and the
  legacy `cart_drawer` record; its action takes the legacy blob save and the drawer on/off switch.
- `components/CartEditorPage.jsx`: the editor (sidebar + live preview + save bar). Save fires two parallel saves: the legacy blob to
  `POST /app/cartdrawer`, and the normalized saves to `/api/cart-drawer-config`, `/api/progress-bar`, `/api/upsell-settings`,
  `/api/coupon-slider-settings`, `/api/countdown-timer` (plus `/api/checkout-via` only when the Shiprocket switch changed).
- `context/CartEditorContext.jsx`: the single source of truth for editor state; defaults in `types/cartEditorTypes.js`.
- `components/CartEditorSidebar.jsx` renders the section panels in `components/sections/` (Design, General, Header, Announcements,
  Image Banner, Progress Bar, Coupon Slider, Upsell, Countdown Timer, Empty Cart, Checkout, Payment Cards, Trust Badges, Custom CSS).
- `components/CartPreview.jsx` + `PreviewCartItems.jsx` + `AnnouncementRotator.jsx`: the live preview. It links the same stylesheet as
  the storefront, served by `routes/brix_cart_ui[.]css.jsx` (never import a file from `extensions/` into client code).
- Upsell section: `api.upsell.jsx` (manual rules + product list), `api.upsell-ai-suggestions.jsx` (Generate), and the shared Pairing
  Assistant (`shared/.../PairingAssistant.jsx` + `api.pairing-assistant.jsx`).

## Save layer
`services/cart-config-writes.server.js`: every normalized route is a thin wrapper around a merge-safe save function here
(`saveCartDrawerConfig`, `saveProgressBarSettings`, `saveUpsellWidgetSettings`, `saveCouponSliderSettings`, `saveCountdownTimerSettings`).
Each reads the existing row first, so a field left out keeps its saved value. The same file also holds FBT's save functions
(`saveFbtWidgetSettings`, ...), because both modules share it. `services/cart-drawer-record.server.js` reads/writes the legacy record
and `fetchDrawerEnabled` (the drawer's real on/off is the legacy `cartStatus`, not `cart_drawer_config.is_enabled`).

## Storefront
- App embed `extensions/cart-drawer/blocks/cart_drawer.liquid` mounts `#cc-root` and loads `cart_drawer_inline.css`, `brix_cart_ui.css`,
  `brix_checkout.js` and `cart_drawer_inline.js`. The whole drawer is drawn client-side by `cart_drawer_inline.js` (`renderDrawer()`).
- Config: `php_backend/save_cart_drawer.php` GET (legacy `cart_drawer` blob `LEFT JOIN cart_drawer_config`), fetched directly from the PHP
  host. Also `save_coupon.php` (coupons), `click.php` / `session_ping.php` (analytics), `cart_banner_image.php` (banner images, year-long cache).
- `brix_checkout.js`: where Checkout goes (Shopify, Shiprocket, GoKwik), read from the shop's integration switch.

## Rules (one copy each, mirrored in the storefront script)
`utils/announcement.shared.js`, `cart-banner.shared.js`, `continue-shopping.shared.js`, `coupon-style.shared.js`, `drawer-layout.shared.js`,
`drawer-theme.shared.js`, `progress-bar-colors.shared.js`, `progress-layout.shared.js`, `section-order.shared.js`,
`cart-footer-extras.shared.js`, `preview-cart.js`. The tests compare each with its copy in `cart_drawer_inline.js`.

## Free reward gifts at checkout
- `services/reward-gift-shopify.server.js` (`syncRewardGiftDiscount`): builds `$app:reward_gift_config` from the saved progress bar, ensures
  the automatic discount, returns `{ verified, state, message }`. Runs after every progress bar save.
- Shopify Function `cart-drawer/extensions/brix-reward-discount` (trusts only that metafield; discounts `_brixReward` lines only while the cart
  without gifts meets the milestone).

## Tests
`cart-drawer/tests/cart-drawer/` (shared-rule unit tests, PHP harness tests, storefront and editor browser checks),
`cart-drawer/tests/ai-handoff/` (drawer status, image banner, reward gifts, upsell AI mode), `cart-drawer/tests/specs` + `tests/pages`
(Playwright API and storefront specs).

The cart drawer does not import the Bundle or Packs modules. It talks to COD on the storefront (`window.BrixCod` fills `#cc-cod-slot`),
but works without it.
