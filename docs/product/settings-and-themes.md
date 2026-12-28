---
status: current
area: settings
code:
  - src/domain/admin-settings-actions.ts
  - src/domain/admin-fulfillment-actions.ts
  - src/domain/pickup-details.ts
  - src/domain/payment-methods.ts
  - src/domain/admin-payment-method-actions.ts
  - src/domain/admin-order-source-actions.ts
  - src/domain/storefront-themes.ts
  - src/domain/admin-storefront-theme-actions.ts
  - src/lib/order-sources.ts
  - src/app/api/admin/shop-settings/route.ts
  - src/app/api/admin/fulfillment-locations
  - src/app/api/admin/payment-methods
  - src/app/api/admin/order-sources
  - src/app/api/admin/storefront-theme
  - src/app/admin/settings
  - src/app/admin/theme
last_verified: 2026-12-28
---

# Settings and storefront themes

Settings configure the single shop: identity and contact, which storefront info pages are visible, the same-day cutoff, the refund window, whether public ordering is open, pickup and delivery locations, accepted payment methods, and order channels. The storefront theme is chosen from five presets through a draft → publish → restore flow.

## Settings workspace (`/admin/settings`)

- Page needs `settings.read`. Each section follows the permission of the API it calls and shows a permission notice instead of controls (without requesting data) when the user cannot read it.

| Section | Read | Change |
| --- | --- | --- |
| Shop settings (identity, page visibility, cutoff, intake) | `settings.read` | `settings.operational` |
| Payment methods and refund window | `settings.read` | `settings.operational` |
| Fulfillment locations | `settings.fulfillment.read` | `settings.fulfillment.manage` |
| Order channels | `settings.sources.read` (or `orders.read`) | `settings.sources.manage` |
| Brand and storefront imagery | `media.read` | `media.write` |

## Shop settings (`GET`/`PUT /api/admin/shop-settings`)

| Section | Fields |
| --- | --- |
| Identity and contact | `nameFi`, `nameEn`, `businessName`, `businessId`, `phone`, `email`, `hours` |
| Page visibility | `howItWorksVisible`, `aboutUsVisible`, `reviewsVisible` |
| Same-day cutoff | `sameDayCutoffEnabled`, `sameDayCutoffTime` (default `15:00`) |
| Public intake | `active` — `false` pauses all order intake |
| Refund window (Payments section) | `refundWindowDays`: `0` (Off, no limit, default), `1`, `3` or `7`; any other value is `422 VALIDATION_ERROR`. How refunds use it: [orders](orders.md#payments-and-refunds) |

- A save changes only the fields sent. The client sends loaded values in `expected`; the update applies only if every expected field is unchanged (missing text counts as `""`), else `409 STALE_VERSION`. There is deliberately no `shops.version`/`expectedVersion`, so edits to different fields from stale sessions both succeed ([ADR-0020](../decisions/0020-shop-settings-field-level-concurrency.md)).
- The workspace saves one section's changed fields at a time so sections never overwrite each other.
- The change and its `shop.settings_updated` audit (actor, before/after of changed fields, valid correlation ID) commit together; a no-op writes no audit; an audit failure rolls back.
- Info pages (How it works, About, Reviews) are fixed localized pages; settings only toggle visibility and attach media. There is no general CMS.
- Timezone, the pickup time (`pickupTime`, default `20:00`), the fallback pickup name, address and instructions, and slug are set at seed time; there is no UI for them.

## Fulfillment locations (`fulfillment_locations`)

- Type `PICKUP` or `DELIVERY_ORIGIN`; bilingual name and instructions; address; `active`; `isDefault` (one default per type — setting a new default clears the old).
- The default location cannot be deleted; a location used by orders cannot be deleted (deactivate instead).
- The active default pickup location is what customers and staff see: on the reserve page, on the receipt and on the admin order page. Without one, the reserve page and receipt use the pickup fields on `shops`. The pickup time always comes from `shops` (`src/domain/pickup-details.ts`, #728).
- Orders store the location when they are created or change method: a snapshot for staff (`pickupLocationSnapshotJson`, `deliveryOriginSnapshotJson`) and, for pickup, the details in the order's language for the receipt and CSV (`pickupName`, `pickupAddress`, `pickupInstructions`, `pickupTime`). A later change in Settings does not touch existing orders.
- Create, update, and delete write one `settings.fulfillment_location.created|updated|deleted` audit (entity `fulfillment_location`, actor, before/after of the audited fields, plus `clearedDefaultIds` when a new default replaced another) in the same transaction; an update that changes nothing and a refused action write no audit.

## Payment methods (`shop_payment_methods`)

- Methods: `CASH`, `BANK_TRANSFER`, `MOBILEPAY`, `CARD`, `OTHER`, each with `enabled`, bilingual instructions, merchant details.
- At least one method must stay enabled. `CASH`, `BANK_TRANSFER`, `MOBILEPAY` cannot be deleted (disable instead); a method used by recorded payments cannot be deleted.
- Payments and refunds can only use an enabled method. Changes are audited.
- There is no payment gateway; methods describe how the customer pays outside the system.

## Order channels (`order_sources`)

- Bilingual label, `key` unique per shop, `active`, `sortOrder` (used as the order-list sort rank). Listing or creating a channel first seeds the shop: a shop with no rows gets `DEFAULT_ORDER_SOURCES`; any other shop gets `WEBSITE` back when it is missing, so other deleted defaults stay deleted. Seeding writes no audit. `MANUAL` and `HISTORICAL` are kinds of order entry, not seeded channels.
- Creating a channel, or changing its key, to a key the shop already has returns 409 `CONFLICT` with a field error on `key`.
- The core key `WEBSITE` cannot be deleted, and Settings locks its key; a key used by orders cannot be deleted (deactivate instead). Both refusals return 409 `CONFLICT`.
- Create, update, and delete write one `settings.order_source.created|updated|deleted` audit (entity `order_source`, actor, before/after of the audited fields) in the same transaction; an update that changes nothing and a refused action write no audit.

## Storefront themes (`/admin/theme`, `theme.manage`)

- Presets: `forest-harvest` (default), `nordic-ink`, `berry-season`, `arctic-mist`, `midnight-spruce`.
- `GET /api/admin/storefront-theme` accepts `settings.read` or `theme.manage`; every change needs `theme.manage`.
- Version status: `DRAFT` → `PUBLISHED` → `SUPERSEDED`, or `DISCARDED`. At most one draft exists.
- Publish: the current `PUBLISHED` becomes `SUPERSEDED`, the draft becomes `PUBLISHED`, `shops.storefrontTheme` is updated, audited — one transaction. A changed draft returns `STALE_VERSION`.
- Restore (rollback) re-publishes a previously `PUBLISHED`/`SUPERSEDED` version and discards any open draft.
- History shows the 12 most recent non-draft versions.
