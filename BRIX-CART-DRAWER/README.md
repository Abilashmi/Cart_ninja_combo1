# BRIX-CART-DRAWER

Copy of the **Cart Drawer** module (Cart Editor, live preview, storefront drawer, progress bar with free reward gifts,
coupon section, upsell products, countdown timer, image banner, checkout button) from BRIX Convert, for later
integration into Combo Forge. Created by copying only; no original file was moved or changed.

- `cart-drawer/`: the module's UI and functionality. Files keep their original paths (e.g. `app/routes/...`) inside each
  folder, so relative imports still resolve once the folders are merged back into one `app/` tree.
- `shared/`: the generic pieces the cart drawer files import (plans, Shopify auth, db helpers, billing, contexts, pickers,
  colour and slider fields, currency and price tags, the Pairing Assistant used by the Upsell section, the BrixBar client, ...).
- No database schema or migration files are included on purpose. See `documentation/dependencies.md` for the tables the code expects.
- Not integrated into Combo Forge. Not runnable on its own (no build); tests were run in the original project.
- `.copied-files.txt`: the exact list of files copied (172).

Docs: `documentation/architecture.md`, `dependencies.md`, `integration-guide.md`, and the full Cart Editor notes from
the project guide in `cart-drawer/documentation/cart-drawer-notes.md`.
