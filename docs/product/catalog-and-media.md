---
status: current
area: catalog
code:
  - src/domain/products.ts
  - src/domain/product-sales.ts
  - src/domain/admin-search.ts
  - src/domain/admin-products-actions.ts
  - src/domain/availability.ts
  - src/domain/storefront-offer.ts
  - src/domain/admin-media-actions.ts
  - src/domain/settings-conflict.ts
  - src/lib/media-limits.ts
  - src/lib/media-storage.ts
  - src/app/api/admin/products
  - src/app/api/admin/packages/[id]/route.ts
  - src/app/api/admin/media
  - src/app/admin/products
  - src/app/admin/media
last_verified: 2027-01-02
---

# Catalog and media

The catalog is a shop-scoped list of products (berry types), each with packages (fixed volume + price), harvest seasons, bilingual copy, storefront ordering and visibility flags, and up to four images. Media assets are stored in local files (development) or Vercel Blob (production) with metadata in the database.

## Products

- Fields: `code` (unique per shop), `slug`, `nameFi/En`, `descriptionFi/En`, `availableFrom ≤ availableThrough`, `active`, `showOnHomepage`, `showOnReserve`, `offSeasonDisplay`, `sortOrder`, `color`.
- `color` is one of eight fixed names (`products.color` in `src/db/schema.ts`), so the admin can show a product in the same colour everywhere. A new product gets its berry's own colour (blueberry, lingonberry, raspberry, cloudberry, found by name) unless another product in the shop has it; otherwise the colour the fewest products use. Staff with `catalog.product.write` may change it, also to a colour another product has; old orders and charts then show the new colour (#941, #952).
- Sale dates must exist in the calendar, else `422 VALIDATION_ERROR`. A save that keeps both dates is not checked, so an impossible date stored earlier does not block other edits (#800).
- Sale dates (`availableFrom`, `availableThrough`) are the product's own only while it has no unarchived harvest and `SHARED_SEASONS_ENFORCED` is off. Otherwise harvests set them: editors show them read-only and leave them out of the save, and a changed date is refused with `409 PRODUCT_DATES_MANAGED`. With the switch on, a new product needs no dates; it can be prepared but cannot sell until it joins a season.
- Only a changed sale date closes or reopens days. Any other product edit leaves every harvest and its days untouched (#485).
- Create (`POST /api/admin/products`) also creates the first priced package, so it needs `catalog.product.write` and `catalog.package.write`. Only the names and one active package with both labels are required (#952). A code and slug left out are made from the English name, with a number when taken (`WILD-BLUEBERRY-2`). A product added without sale dates gets a day that has passed, so it cannot sell before it has a harvest or dates of its own.
- Edit (`PATCH /api/admin/products/{id}`, action `update`): a field left out keeps its value. Copy fields (names, descriptions) need `catalog.product.copy`; code, slug, dates, visibility and colour need `catalog.product.write`. `updateProduct` compares normalized input with the stored product and returns `403 FORBIDDEN` if any changed field is outside the caller's permissions. A code or slug another product has gives `409 DUPLICATE_PRODUCT` with the field (#799).
- `expected` holds the values the form loaded for the fields it changes, as for shop settings (ADR-0020). When one of them has changed since, the save is refused with `409 STALE_VERSION`, whose `detail` names the fields, the person and the time, and nothing is written. Edits to different fields both succeed. Packages work the same way (#726, #812). The product page and the package form always send it; a request without `expected` is not checked.
- Archive/restore (action `active`) needs `catalog.product.write`. It changes no order and no place in line. The product carries `peopleWaiting`, the people who still wait for it, one number once; it is null without `waiting_list.read` (`countPeopleWaiting`, #1504).
- Delete (`catalog.product.delete`) is blocked when a day, order, harvest, image, review, place in line or picking trip references the product. `409 PRODUCT_IN_USE` carries the counts in `detail`, the same as `impact` on the product: `openOrders` (not finished, #802), `orders`, `harvests`, `plannedDays`, `photos`, `reviews`, `waitingPlaces` (also archived ones, until the cleanup deletes them), `pickingTrips` (cancelled ones too, #1189), `berryPurchases` (berries bought from pickers, cancelled ones too, #1191). The screen says what uses it and offers to archive it instead, if the user may edit products. A broken attachment that points at another shop's asset does not count as an image: deleting the product removes it in the same transaction, and the `product.deleted` audit entry records how many were removed (`brokenMediaAttachmentsRemoved`). The other shop's asset is not touched (#915). A [usual picker price](pickers.md#picker-prices-1188) does not block the delete: it is deleted in the same transaction (#1188).
- Reorder moves one product one position in the full shop order (`PATCH /api/admin/products`), independent of the current search, filter, or page; the UI reloads after each command instead of keeping optimistic order.
- Each product has exactly one sale state, `sales.state` (`src/domain/product-sales.ts`), decided by its current harvest, or the next one when none covers today:

  | State | Meaning |
  |---|---|
  | In season | The harvest covers today and is active together with its season |
  | Paused | The harvest or its season is paused |
  | Upcoming | The harvest is still ahead, also during a gap between two harvests, or waits to be activated |
  | No harvest planned | No current or future harvest in a season |
  | Archived | The product itself is archived |

  With the switch off the state follows the product's sale dates, because those still control sales. Paused then means products whose harvest covering today is paused, or whose season is.
- The Harvest section of the product page lists the product's harvests with their season and [sale state](availability.md#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820). Staff with `catalog.product.write` use **Plan harvest** to add the product to an open season, [with its litres](availability.md#plan-a-harvest-with-its-litres-1247), and change a harvest's days (**Edit days**), or start, pause, archive or remove it. A harvest that sold and ran out offers [**Sell again**](availability.md#sell-a-berry-again-in-the-same-harvest-1248), and one sold in several periods says "Harvest 1 Jul – 30 Aug 2027" with "On sale 1–20 Jul and 10–30 Aug" under it; season names, dates and status change in Seasons, except that **Change the season's days** in the [calendar](availability.md#season-and-harvest-days-calendar-1246) opens the season's own form here. Older harvests without a season stay editable until they are mapped.
- Each product carries `gaps`, what it still lacks (`productGaps` in `src/domain/product-sales.ts`), on the list and on its own page. A missing photo or text is advice only; the product still sells.

  | Gap | When |
  |---|---|
  | `NAME_EN`, `DESCRIPTION_FI`, `DESCRIPTION_EN` | The text is empty |
  | `PACKAGE` | No active package |
  | `PHOTO` | No active photo of this shop |
  | `HARVEST` | No current or future sale dates, or a harvest that has begun but was never activated. A pause and a harvest still ahead are not gaps |
  | `CAPACITY` | No day with litres from today on inside those dates |

- `selling` is true when the product is in season, has an active package and planned litres from today on, and is on the reservation page, so customers can order it themselves (#1067). A full day or a paused web shop does not change it.
- The list takes `view`: `all` (not archived), `selling`, `needs_work` (not archived, with a gap) or `archived`, and `seasonId`. A product that sells without a photo is in both Selling and Needs work. Views are computed before paging; `viewCounts` are shop-wide and ignore search, season and page. Without `view` the list includes archived products.
- The product's `week` gives reserved litres and litres left for seven days from today, counted as on the dashboard (`loadDailyStock`).
- Catalog mutation audits record the authenticated actor and commit with the change. An update, archive or restore records the changed fields with their values before and after.
- A product update needs `catalog.product.copy` or `catalog.product.write` before the product is looked up; staff who may only delete get `403` for any ID (#764).
- Product window edits: see [availability.md](availability.md#seasons-and-product-windows-srcdomainseasonsts-srcdomainproductsts).

## Screens (`/admin/products`, #952)

The list has the views All, Selling, Needs work and Archived with their counts, a search for name or code, and a season filter; view, filters and page are in the address. A failed count is never shown as zero. **State** shows the first gap and the others under it, those that stop the sale first. A row opens a preview with packages, gaps and the next seven days; on a phone it opens the product page.

- **New product** asks for both names and one package, then opens the product page. It needs `catalog.product.write` and `catalog.package.write`.
- **Move up and down** are in the row menu only where every product shows: All, without search or season.
- **Archive** happens at once when nobody notices it. With open orders or people who still wait, it asks first and gives the numbers: "3 open orders go on. 2 people are waiting, and nobody can be asked while it is archived." It also asks when the numbers could not be read or when the berry has places in line and the person may not see the waiting list, and says so; they are never shown as zero (#1504). The list and the product page do the same, and the message after it offers **Bring it back**. **Delete** first asks the server what uses the product, and gives the same numbers where it offers to archive instead.
- A product that is not on the reservation page shows **Staff orders only**, or **Hidden** when it is not on the front page either, once nothing is missing. A pause shows first, and the list shows the first day of a harvest still ahead. That is a choice, so it is not in Needs work. The product page and the preview beside the list say why and link to the setting (#1067).
- **When it is out of season**, in Visibility, is the choice between keeping the product in the shop and hiding it until the next harvest (`offSeasonDisplay`). The line under it says whether customers see it now. A product hidden this way shows **Hidden, out of season**, with what is missing under it; it stays in Needs work when it has a gap (#1066).
- **View in shop** opens the reservation page with the product chosen, or the front page when it only shows there. A product that is archived, hidden, out of season and set to hide, or without a package has no link, because the shop has no page for one product. The row menu then shows the item as unavailable with the reason, and the preview and the product page say it too (#801).

The product page (`/admin/products/{id}?section=`) has the sections Name and text, Packages, Photos, Harvest and Visibility. A link that names a section opens the page there. A phone shows one at a time. The table of packages leaves out the volume where it has little room; **Edit** shows it (#1231).

- One button saves the changed fields of every section, each with the value it had when the change began. A reload in between does not hide a colleague's change (#726). After a conflict, **Load the latest version** replaces the fields somebody else changed and keeps the others. After a lost answer, the next save first asks what the server has.
- Packages, photos and harvests save by themselves and leave unsaved fields alone. A package somebody else changed shows their value and asks for a second save (#812).
- The default package is chosen with **Offer first** in its menu, not in the form (#734).
- The card **Before you can sell** has six checks: package, harvest, litres, Finnish text, English text and photo. The first three stop the sale; the others are advice. Each missing one leads to its section, or to its field.
- The shop does not show Finnish text to English visitors when the English is missing; they see none.
- Leaving with unsaved changes asks first, also with Back.
- A person sees what they may not change, with the permission it needs. `404` says the product does not exist; any other failure offers **Try again**.

Earlier addresses (`?product=`, `?tab=`, `?status=`, `/products/new`, `/products/{id}/edit`) lead to the new ones.

## Packages

- `volumeMl > 0`, `priceCents ≥ 0` (DB checks). Changes need `catalog.package.write`.
- A new or changed price must be more than 0 €: the form says so at the field, and the server answers `422` at `priceCents`. A package saved at 0 € before this rule can still be renamed, hidden or changed while its price stays (#1504). A price agreed on an order is not a package price and is not touched.
- Each product keeps exactly one active default package. Deactivating or deleting the default, or adding an inactive package as the default (#735), returns `DEFAULT_PACKAGE_REQUIRED`. Without a choice, the first default is the active 10-litre package, else the largest active one. An edit never changes the default; the `default` action does.
- Deleting a package referenced by an order or a place in line returns `PACKAGE_IN_USE`; archive instead.
- Package reorder must list every package of the product.

## Public catalog (`getPublicCatalog`, `src/domain/availability.ts`)

It also answers while the web shop is paused, with `shop.active = false`; whoever shows it must then offer nothing to reserve (#917). It is `null` only when the shop does not exist.

`seasonOver` is true when the last harvest of the listed products has ended and no season of the shop goes on or is planned: no season with an end date from today on that is active, upcoming or paused, also when it has no berries yet. Products hidden out of season count too. A new year changes nothing. With `SHARED_SEASONS_ENFORCED` off, the `availableThrough` of the products says when they ended.

The home page offers a day (next pickup, litres left, "Available") only when it is open and the smallest package fits (`canOrderProduct`, `src/domain/storefront-offer.ts`; #746).

`src/domain/storefront-offer.ts` holds what the shop offers from the catalog: the berries of each page, their sizes and prices, the state of a berry (`availabilityStatus`: paused, also when only its own harvest or season is (#1463), coming, available, ask, no days, over; "coming" only while its harvest has not started and no day can be ordered yet, so one sold in advance is available and keeps its first day, #1449, or full with that day when every day is taken, #1475) and of a day (`shopDays`: free, too few litres, full, closed, and `canWait` for the [waiting list](waiting-list.md#in-the-shop-1196)). Both looks say "Full" only when days take orders and none has room (`isFull`, `isSizeFull`); without such a day the look `classic` says "New harvest batches updating" (#1484). Each day of the public catalog has `soldOut` (marked sold out or nothing left) and `markedSoldOut` (staff marked it), so nobody is offered to wait for a day marked sold out (#1196). A berry has `newDays` (`window`, `coming`) while a customer can wait in its harvest [without a day](waiting-list.md#without-a-day-1209) (#1209). The shop pages (through `_shop/catalog.ts` and `_shop/days.ts`) and the website chat use the same functions, so they cannot say different things (#1198).

`GET /api/public/catalog?locale=fi|en` needs no sign-in, is never cached and returns `{ products }`: the berries, days and litres of the reserve page as they are now. An unknown or missing `locale` is `422 VALIDATION_ERROR`, a paused shop `409 SHOP_PAUSED`, a missing shop `404 NOT_FOUND`.

A product appears when it is active, has an active package, has `showOnHomepage` or `showOnReserve`, and is not hidden out of season. With `showOnHomepage` alone, only staff take orders for it (#745): its card keeps the prices, says "Ask us" where it would say "Available", and links to the shop's phone and email at the bottom of the page. Its days and litres are left out of the next pickup at the top. Its orderable dates are availability rows from today onward, filtered by the season resolver, sold-out state, `acceptsOrders`, remaining capacity, and the same-day cutoff (see [availability.md](availability.md)).

### Out of season (`isHiddenOffSeason`, `src/domain/product-sales.ts`, #1066)

`products.offSeasonDisplay` is `SHOW` (default) or `HIDE`. It applies to both pages, and only narrows: a page whose own box is off stays off. The public catalog and the admin (`sales.hiddenOffSeason`) use the same function, with the shop's day. No job runs; the pages change by themselves.

| Situation, with `HIDE` | Customers |
|---|---|
| In season, also sold out or without litres | See it |
| A started harvest or its season is paused | See it |
| Next harvest and its season are active, also before the first day | See it, with the start date |
| Next harvest or its season is not started | Do not see it |
| Last harvest is over, or it never had one | Do not see it |

With `SHARED_SEASONS_ENFORCED` off, it also shows from the first to the last day of its own sale dates, because it sells then. Dates still ahead count only for a product without a harvest: planning a harvest copies its dates to the product, and the product stays hidden until that harvest and its season are started, even if its days already have litres. A started harvest without a season counts too. Staff orders and existing orders do not change.

## Photos in the admin (#953)

`photo-file.ts`, `photo-dialog.tsx` and `photo-requests.ts` in `src/app/admin/media/` serve the product page, `/admin/media` and Settings.

- The browser opens the chosen file first. A JPEG, PNG or WebP over 2 MB is drawn again with its longest side at 2400, 1800, 1200 or 800 pixels, the first that fits; the server limit stays. PNG and WebP become WebP, so see-through parts stay; Safari cannot write WebP and keeps PNG. SVG and ICO are never drawn again and are taken only for the logo.
- HEIC becomes JPEG where the browser can open it (Safari); elsewhere the message asks for another file. The file list leaves HEIC out, so an iPhone converts its photo itself. Not yet tried on a real iPhone.
- A file that cannot be used is named, with what works instead. Nothing else changes.
- The texts start as the product's names. After a failed send the photo and the texts stay. After a send without an answer, the next try first looks for a new photo of the same size, so none is added twice.
- Arrows change the order and keep the focus on the photo. Removing the main photo asks which one takes its place. At four photos nothing more can be added.
- A phone offers the camera or its photos, and shows the new photo on the whole screen.
- `/admin/media` and Settings, Shop details, show the logo, which the shop has at the top of How it works and About us. The browser icon, the banner, How it works and About us are not offered, because the shop does not show them. The API still takes them. The leaf means that the shop has no logo; one that is loading or did not load says so instead (#1118).

## Media

| Rule | Detail |
| --- | --- |
| Permissions | `media.read` to list (`/admin/media` page has its own nav item); `media.write` to upload, reorder, edit, remove |
| Upload | Product or page key required; ≤ 2 MB; Finnish and English alt text of 1 to 240 characters; at most 4 images per product (`MEDIA_LIMIT`). The limits are in `src/lib/media-limits.ts`; the screens use the same ones (#803). A body that is not a form is `422 VALIDATION_ERROR` (#751) |
| Primary | First image on a product becomes primary; removing it needs `replacementAttachmentId`, the photo that takes its place, and both happen or neither. Without one the answer is `409 PRIMARY_MEDIA_REQUIRED`; when somebody chose another primary meanwhile, `409 STALE_VERSION`. The only photo needs no replacement; the product then needs work (#953) |
| Page media | A page has one picture: an upload with a `pageKey` replaces the one before. `logo` / `favicon` also update `shops.logoUrl` / `faviconUrl`. Removing the live one, by attachment or by asset, clears the address and takes older ones along; removing an older one, left from before #953, does not (#753) |
| Removal | Gallery removal targets one shop-scoped attachment, not the asset. The asset and its stored file are deleted only after its last attachment is gone |
| Asset delete | Separate operation, blocked if any of its attachments is primary |
| Shop ownership | An attachment resolves its asset only when both belong to the same shop. An attachment that points at another shop's asset is left out of the public catalog, manager products, and admin media lists, does not count toward the image limit, and editing, reordering, promoting, or removing it returns `NOT_FOUND` without writing an audit entry (#769). Deleting its product removes it (#915) |
| Reorder | Must include every image of the product |
| Storage | `MEDIA_STORAGE=local|blob`; default `blob` when `NODE_ENV=production`, else `local` (`src/lib/media-storage.ts`) |

- Each media change and its audit entry are one transaction (#772). The photo is looked up inside it, so one deleted meanwhile cannot take the primary flag with it (#913).
- Files are outside the transaction. An upload stores the file first and deletes it again when the database refuses. A replaced picture's file is deleted after the commit. When either deletion fails, a file stays behind that nothing refers to. A removal deletes the file last, so a failure there undoes the removal. There is no Blob credential preflight.
