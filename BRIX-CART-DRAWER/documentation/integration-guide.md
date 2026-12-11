# Integration guide (into Combo Forge)

1. Merge `cart-drawer/` and `shared/` into the target project's tree. Paths already match (`app/...`, `extensions/...`, `php_backend/...`);
   where a `shared/` file already exists in the target, keep the target's and check the cart drawer imports still resolve.
2. Routes: add `app.cartdrawer.jsx`, `api.cart-drawer-config.jsx`, `api.progress-bar.jsx`, `api.upsell-settings.jsx`, `api.upsell.jsx`,
   `api.upsell-ai-suggestions.jsx`, `api.coupon-slider-settings.jsx`, `api.countdown-timer.jsx`, `api.checkout-via.jsx`,
   `brix_cart_ui[.]css.jsx`, `save_cart_drawer[.]php.jsx`, `api.product-search.jsx`, `api.pairing-assistant.jsx` and the nav link to
   `/app/cartdrawer`.
3. Database: create the tables in `dependencies.md`; optional columns heal themselves on first save.
4. PHP: upload `save_cart_drawer.php`, `cart_banner_image.php`, `cart_drawer_config.php`, `progress_bar.php`, `upsell_settings.php`,
   `coupon_slider_settings.php`, `save_coupon.php`, `click.php`, `session_ping.php` and the shared PHP files. `cart_drawer_inline.js`
   calls the PHP host directly (`API_BASE`), so point that at the target's server.
5. Extension: add `blocks/cart_drawer.liquid` (app embed), the four assets and the two snippets. Keep the extension's Liquid total under
   100 KB; the big script stays in `assets/`. Remove the `brix_cod.js` and combo-page script tags from the embed if COD / combo pages
   aren't part of the target.
6. Function: add `extensions/brix-reward-discount`, keep `api_version = "2026-07"`, then `npm run deploy`. A free gift is only free once
   the Progress Bar save reports the discount as verified.
7. Remove or replace the `<BrixBar />` mount in `CartEditorSidebar.jsx` if the AI agent is not part of the target.
8. Run the tests from `cart-drawer/tests/` in the target project (`node --import ./tests/packs/register.mjs --test tests/cart-drawer`,
   then the browser checks named in `cart-drawer/documentation/cart-drawer-notes.md`).

Not tried on a store: never claim a free reward gift is free at checkout until one order is seen on a dev store.
