---
status: current
area: catalog
code:
  - src/domain/products.ts
  - src/domain/admin-products-actions.ts
  - src/domain/availability.ts
  - src/domain/admin-media-actions.ts
  - src/lib/media-storage.ts
  - src/app/api/admin/products
  - src/app/api/admin/packages/[id]/route.ts
  - src/app/api/admin/media
  - src/app/admin/products
  - src/app/admin/media
last_verified: 2026-12-19
---

# Catalog and media

The catalog is a shop-scoped list of products (berry types), each with packages (fixed volume + price), harvest seasons, bilingual copy, storefront ordering and visibility flags, and up to four images. Media assets are stored in local files (development) or Vercel Blob (production) with metadata in the database.

## Products

- Fields: `code` (unique per shop), `slug`, `nameFi/En`, `descriptionFi/En`, `availableFrom ≤ availableThrough`, `active`, `showOnHomepage`, `showOnReserve`, `sortOrder`.
- Create (`POST /api/admin/products`) also creates the first priced package, so it needs `catalog.product.write` and `catalog.package.write`.
- Edit (`PATCH /api/admin/products/{id}`, action `update`): copy fields (names, descriptions) need `catalog.product.copy`; code, slug, dates, visibility need `catalog.product.write`. `updateProduct` compares normalized input with the stored product and returns `403 FORBIDDEN` if any changed field is outside the caller's permissions, so editors send unchanged values for locked fields.
- The edit page loads the product client-side (`GET /api/admin/products/{id}`). A 404 shows "Product not found" with a link back to the list; any other failure shows the API message (or the HTTP status for non-JSON bodies) with Retry and the same link, never an endless loading state.
- Archive/restore (action `active`) needs `catalog.product.write`.
- Delete (`catalog.product.delete`) is blocked when any availability row or order references the product (`PRODUCT_IN_USE`); archive instead.
- Reorder moves one product one position in the full shop order (`PATCH /api/admin/products`), independent of the current search, filter, or page; the UI reloads after each command instead of keeping optimistic order.
- Workspace status counters (in-season, upcoming, archived) are shop-wide, use the shop timezone, and ignore filters/pagination; loading or failed counts are never shown as zero.
- Catalog mutation audits record the authenticated actor and commit with the change.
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
| Reorder | Must include every image of the product |
| Storage | `MEDIA_STORAGE=local|blob`; default `blob` when `NODE_ENV=production`, else `local` (`src/lib/media-storage.ts`) |

- Upload writes the file before the DB rows; there is no compensation if the DB write fails, and no Blob credential preflight.
