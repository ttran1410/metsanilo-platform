---
status: current
area: catalog
code:
  - src/domain/products.ts
  - src/domain/product-sales.ts
  - src/domain/admin-search.ts
  - src/domain/admin-products-actions.ts
  - src/domain/availability.ts
  - src/domain/admin-media-actions.ts
  - src/lib/media-storage.ts
  - src/app/api/admin/products
  - src/app/api/admin/packages/[id]/route.ts
  - src/app/api/admin/media
  - src/app/admin/products
  - src/app/admin/media
last_verified: 2026-12-28
---

# Catalog and media

The catalog is a shop-scoped list of products (berry types), each with packages (fixed volume + price), harvest seasons, bilingual copy, storefront ordering and visibility flags, and up to four images. Media assets are stored in local files (development) or Vercel Blob (production) with metadata in the database.

## Products

- Fields: `code` (unique per shop), `slug`, `nameFi/En`, `descriptionFi/En`, `availableFrom ≤ availableThrough`, `active`, `showOnHomepage`, `showOnReserve`, `sortOrder`, `color`.
- `color` is one of eight fixed names (`products.color` in `src/db/schema.ts`), so the admin can show a product in the same colour everywhere. A new product gets its berry's own colour (blueberry, lingonberry, raspberry, cloudberry, found by name) unless another product in the shop has it; otherwise the colour the fewest products use. Nobody can change it yet, and no screen shows it yet (#941).
- Sale dates must exist in the calendar, else `422 VALIDATION_ERROR`. A save that keeps both dates is not checked, so an impossible date stored earlier does not block other edits (#800).
- Sale dates (`availableFrom`, `availableThrough`) are the product's own only while it has no unarchived harvest and `SHARED_SEASONS_ENFORCED` is off. Otherwise harvests set them: editors show them read-only and leave them out of the save, and a changed date is refused with `409 PRODUCT_DATES_MANAGED`. With the switch on, a new product needs no dates; it can be prepared but cannot sell until it joins a season.
- Only a changed sale date closes or reopens days. Any other product edit leaves every harvest and its days untouched (#485).
- Create (`POST /api/admin/products`) also creates the first priced package, so it needs `catalog.product.write` and `catalog.package.write`.
- Edit (`PATCH /api/admin/products/{id}`, action `update`): copy fields (names, descriptions) need `catalog.product.copy`; code, slug, dates, visibility need `catalog.product.write`. `updateProduct` compares normalized input with the stored product and returns `403 FORBIDDEN` if any changed field is outside the caller's permissions, so editors send unchanged values for locked fields.
- The edit page loads the product client-side (`GET /api/admin/products/{id}`). A 404 shows "Product not found" with a link back to the list; any other failure shows the API message (or the HTTP status for non-JSON bodies) with Retry and the same link, never an endless loading state.
- Archive/restore (action `active`) needs `catalog.product.write`.
- Delete (`catalog.product.delete`) is blocked when a day, order, harvest, image or review references the product (`PRODUCT_IN_USE`). The Products page then archives it instead, if the user may edit products. A broken attachment that points at another shop's asset does not count as an image: deleting the product removes it in the same transaction, and the `product.deleted` audit entry records how many were removed (`brokenMediaAttachmentsRemoved`). The other shop's asset is not touched (#915).
- Reorder moves one product one position in the full shop order (`PATCH /api/admin/products`), independent of the current search, filter, or page; the UI reloads after each command instead of keeping optimistic order.
- Each product is in exactly one group (`src/domain/product-sales.ts`), decided by its current harvest, or the next one when none covers today:

  | Group | Meaning |
  |---|---|
  | In season | The harvest covers today and is active together with its season |
  | Paused | The harvest or its season is paused |
  | Upcoming | The harvest is still ahead, also during a gap between two harvests, or waits to be activated |
  | No harvest planned | No current or future harvest in a season |
  | Archived | The product itself is archived |

  With the switch off the groups follow the product's sale dates, because those still control sales. Paused then lists products whose harvest covering today is paused, or whose season is.
- Groups are computed before filtering and paging. The counters are shop-wide, use the shop timezone, and ignore filters and pagination; loading or failed counts are never shown as zero. The URL restores the filter and the page.
- The Publishing tab lists the product's harvests with their season, own status and status with the season. Staff with `catalog.product.write` add the product to an existing season and edit, pause, archive or remove a harvest; season names, dates and status change only in Seasons. Older harvests without a season stay editable until they are mapped.
- The detail page lists what stops a product from selling (`getProductReadiness`). With the switch off it needs current or future sale dates and any planned capacity; with the switch on, a harvest that is active with its season, and capacity from today on in that harvest.
- Catalog mutation audits record the authenticated actor and commit with the change.
- A product update needs `catalog.product.copy` or `catalog.product.write` before the product is looked up; staff who may only delete get `403` for any ID (#764).
- Product window edits: see [availability.md](availability.md#seasons-and-product-windows-srcdomainseasonsts-srcdomainproductsts).

## Packages

- `volumeMl > 0`, `priceCents ≥ 0` (DB checks). Changes need `catalog.package.write`.
- Each product keeps exactly one active default package. Deactivating or deleting the default returns `DEFAULT_PACKAGE_REQUIRED`; only an active package can become default.
- Deleting a package referenced by an order returns `PACKAGE_IN_USE`; archive instead.
- Package reorder must list every package of the product.

## Public catalog (`getPublicCatalog`, `src/domain/availability.ts`)

A product appears when it is active, has an active package, and has `showOnHomepage` or `showOnReserve`. Its orderable dates are availability rows from today onward, filtered by the season resolver, sold-out state, `acceptsOrders`, remaining capacity, and the same-day cutoff (see [availability.md](availability.md)).

## Media

| Rule | Detail |
| --- | --- |
| Permissions | `media.read` to list (`/admin/media` page has its own nav item); `media.write` to upload, reorder, edit, remove |
| Upload | Product or page key required; ≤ 2 MB; at most 4 images per product (`MEDIA_LIMIT`) |
| Primary | First image on a product becomes primary; a primary attachment cannot be removed (`PRIMARY_MEDIA_REQUIRED`) |
| Page media | `pageKey = logo` / `favicon` also updates `shops.logoUrl` / `faviconUrl` |
| Removal | Gallery removal targets one shop-scoped attachment, not the asset. The asset and its stored file are deleted only after its last attachment is gone |
| Asset delete | Separate operation, blocked if any of its attachments is primary |
| Shop ownership | An attachment resolves its asset only when both belong to the same shop. An attachment that points at another shop's asset is left out of the public catalog, manager products, and admin media lists, does not count toward the image limit, and editing, reordering, promoting, or removing it returns `NOT_FOUND` without writing an audit entry (#769). Deleting its product removes it (#915) |
| Reorder | Must include every image of the product |
| Storage | `MEDIA_STORAGE=local|blob`; default `blob` when `NODE_ENV=production`, else `local` (`src/lib/media-storage.ts`) |

- Upload writes the file before the DB rows; there is no compensation if the DB write fails, and no Blob credential preflight.
