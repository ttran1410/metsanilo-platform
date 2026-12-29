---
status: current
area: availability
code:
  - src/domain/availability-resolver.ts
  - src/domain/availability.ts
  - src/domain/capacity.ts
  - src/domain/availability-plan-limits.ts
  - src/domain/admin-availability-actions.ts
  - src/domain/seasons.ts
  - src/domain/shared-seasons.ts
  - src/domain/harvest-sale-state.ts
  - src/domain/season-mapping.ts
  - src/domain/season-cutover.ts
  - src/app/api/admin/seasons
  - src/app/admin/seasons
  - src/domain/products.ts
  - src/app/admin/products/seasons
  - src/app/api/admin/availability
  - src/app/admin/availability
last_verified: 2026-12-29
---

# Availability and capacity

Each product has daily capacity in millilitres per business date. Orders reserve capacity; staff set capacity, lock dates as sold out, override the same-day cutoff, and plan many dates at once. A date can have a season-specific row and/or a legacy row; one resolver decides which row applies so the catalog, checkout, and planning always agree.

## Rows and units

- One `availability` row = shop + product + business date + optional `seasonId`. Unique per (product, season, date) for seasonal rows and per (product, date) for legacy rows.
- `capacityMl ≥ 0`, `0 ≤ reservedMl ≤ capacityMl` (DB check constraints). Remaining = `capacityMl − reservedMl`.
- Capacity cannot go below reserved (`BELOW_RESERVED`, `src/domain/capacity.ts`).
- Units are integer millilitres so reservations add up exactly; customers order in litres (kilograms are in the [backlog](../roadmap/backlog.md)).
- A row accepts orders only when `acceptsOrders` is true, `manualSoldOut` is false, remaining ≥ order volume, and the cutoff rule allows it.
- Every row change increments `version`.

## Season resolution (`src/domain/availability-resolver.ts`)

| Seasons covering the date (for that product) | Row used |
| --- | --- |
| 0 | The legacy row (`seasonId = null`); more than one → `409 AMBIGUOUS_AVAILABILITY` |
| 1 | Only that season's row. The legacy row is ignored even if it exists. No seasonal row → date unavailable. |
| 2+ | None; `409 SEASON_MISMATCH` (date unavailable) |

- An explicitly supplied `seasonId` must be the covering season (`SEASON_MISMATCH`).
- There is no fallback between seasonal and legacy rows in either direction.
- Public catalog omits dates of a paused harvest season or shared season, ambiguous dates, seasonal rows without a covering season, legacy rows masked by a season, dates outside the product's sale dates while the season switch is off (also when every remaining row is outside them, #744), and dates with no row; the product stays listed without those dates.
- With `SHARED_SEASONS_ENFORCED=true` (#483), the catalog, and so the home, reserve, and order form in Finnish and English, lists only dates a customer can order now: exactly one covering harvest season, in a shared season, neither archived, both `ACTIVE`, from that harvest season's own row. Upcoming, paused, completed, and archived harvest seasons and legacy rows show no dates, and the product's `availableFrom`/`availableThrough` no longer filter. `saleWindows` drives each product's homepage label (#784): the current or next `ACTIVE` harvest season ("Season starts …" before its first day, then "Available" while a day has litres), "ended" when no harvest season is still to be sold, and otherwise no window, which shows "New harvest batches updating". That last case covers a current harvest season that is paused, or not activated yet, at either level, and a next one that is still `UPCOMING`: customers see no end, no start date and no pause reason. Customers never choose a season; intake resolves it and rechecks it inside the reservation transaction.
- New rows embed the season in their generated ID so a seasonal row never collides with a legacy row on the same date.

## Same-day cutoff

- When `sameDayCutoffEnabled` and shop local time ≥ `sameDayCutoffTime`, today's date stops accepting orders in both catalog and intake.
- `cutoffOverride = OPEN` bypasses the cutoff only; it does not bypass a closed date, sold-out lock, or capacity. `null` or `CLOSED` follows the cutoff.
- Future dates ignore today's cutoff.

## Single-row commands (`PUT /api/admin/availability/{id}`)

Each request needs `expectedVersion` and exactly one `operation`; the server derives next values from the versioned row and keeps other fields.

| Operation | Permission | Fields owned |
| --- | --- | --- |
| `CAPACITY` | `availability.write` | `capacityMl` (+ optional audit `source`) |
| `SOLD_OUT` | `availability.sold_out` | `manualSoldOut`, reason, `acceptsOrders` (inverse) |
| `CUTOFF` | `availability.cutoff.override` | `cutoffOverride` (explicit `null` clears) |

- Dates before the shop's local today cannot be edited by any command or plan (`HISTORICAL_DATE`), so history is never rewritten.
- Freeze needs a reason; reopen clears it and needs remaining capacity. Customers see a manual sold-out date exactly like a naturally sold-out one; reports still count the real orders.
- Capacity and cutoff edits keep existing freezes.
- A changed `cutoffOverride` writes `availability.cutoff_override.updated` with `{ from, to }`; unchanged writes no audit.
- `POST /api/admin/availability/{id}/preview` (`availability.write`) writes nothing and runs the same date, harvest and volume checks as the save. `impact.canApply` is false when the save would be refused, and `impact.blocker` holds that refusal's `code`, `message` and `detail` (#758). An unknown day or a stale version is an error, as in the save. The save always checks again.
- Missing operation, mixed fields, or legacy full-row updates → `422 VALIDATION_ERROR`; missing permission → `403`. Rejected writes leave row, version, and audit unchanged.

## Workspace queries

- `GET /api/admin/availability` accepts 1–60 days (default 7) and real calendar dates; out-of-range or malformed values and ranges beyond `9999-12-31` return `422` (no clamping). URL state ignores invalid start dates.
- `sharedSeasonId` shows only the rows and orders of each product's own harvest season in that shared season (legacy rows drop out). The workspace lists the shop's shared seasons, `sharedSeasonsEnforced`, and each harvest season's `effectiveStatus` (`ARCHIVED`, `NO_SEASON`, else the less open of its own and its shared season's status). With the switch on, the calendar's Season filter is that shop-wide list, kept across product changes and stored in the URL as `sharedSeasonId`, and "Off-season" follows the product's unarchived harvest seasons instead of `availableFrom`/`availableThrough`.
- A date can hold several rows of one product. The workspace marks every row customers never buy from with `mask` (`rowMask` in `availability-resolver.ts`, #722): `HARVEST_COVERS` (a harvest season covers the date, so only its own row counts), `AMBIGUOUS` (several cover it) or `OUTSIDE_HARVEST` (the row's harvest season does not cover it). Freeze, Reopen, ±5 L, Edit capacity, the cutoff override and the inspector of a day use the one row with `mask: null`: the covering harvest season's, or the old row of a day without a harvest season. A day without such a row shows why instead of the buttons.
- From today on, the Week and Month views and the totals above them count the capacity of the row customers can buy from and add only the reserved litres of the other rows, as the [capacity report](reports-and-dashboard.md) does. A day with no such row therefore shows 0 L remaining, counts as sold out and says why (#854). With `SHARED_SEASONS_ENFORCED=true` that includes a day with only an old row and no harvest season. On such a day the inspector, opened from Week or Month view, shows the same status and figures as the card. With one product selected and only an old row to change, it also shows that row's stored capacity (#882). Freeze, Reopen and Edit capacity of a row customers cannot buy from say that the change does not open or close sales, wherever they are opened and also on a past day, and Edit capacity then shows no new remaining litres (#886). A pause or a harvest season that is not active yet does not lower these figures. A past day keeps what was planned on it. The Table view lists every row with its harvest season or "Old row without a harvest", and says when it is not used for sales; its actions change that row only.
- With a season chosen, the page links to it with **Open season**, for staff who may open Seasons. With the switch off the filter holds a harvest, so the link goes to that harvest's shared season, if it has one. A harvest in a shared season shows that season's name. Refused plans name the day the same way in their message ("31 Dec 2026"); `detail.date` stays ISO (#829).
- When a row changed since it was loaded (`STALE_VERSION`), the open dialog closes and the workspace reloads so staff review the new state.
- A day's order counts, litres and revenue leave out `CAPACITY_RELEASING_STATUSES` (cancelled, customer-cancelled, declined, rejected, no-show), with or without a product or season filter (#795). The inspector still lists those orders with their status and says how many there are. Picked-up, delivered and refunded orders count; revenue leaves out refunded money ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)), while the list shows each order's own price.
- Without `orders.read`, the workspace shows per-date order counts and litres but nulls order id, reference, customer, phone, price, and revenue; fulfilment queues show counts only.

## Planning (`/availability/plan`, `/availability/plan/batch`)

- Preview and apply need `availability.write`; an explicit `manualSoldOut` (even `false`) also needs `availability.sold_out`. A reason without an explicit flag is invalid.
- `frequency` is `DAY`, `WEEK` or `CUSTOM` (listed `dates`); anything else is `422 VALIDATION_ERROR`. `MONTH` was removed because no screen used it (#817).
- Omitting `manualSoldOut` keeps existing sold-out state, reason, and acceptance; new rows default to not sold out. Cutoff flags are always kept.
- `capacityOverrides` (`{ date, capacityMl }[]`, optional, on preview, apply and batch) gives single planned days their own capacity instead of the plan's, so one day with many reserved litres does not block the plan (#950). Each date must be a planned day and appear once, else `422`. Preview shows that day's litres in `nextCapacityMl`; every check uses them, and the plan still applies all or not at all. The product's `availability.planned` audit entry holds the list.
- Explicit reopening needs planned capacity strictly above reserved; preview marks exhausted dates as blocked and apply re-checks inside the transaction.
- When a planned date writes a harvest season's row but the product also has reserved litres on that date's row without a harvest season, preview returns them as `legacyReservation` (`capacityMl`, `reservedMl`, `remainingMl`), with the switch off or on (#703); blocked dates return `null`. The planner warns when the plan offers more than `remainingMl`, because the same berries could be sold twice. It does not block: staff may have more berries.
- Apply requires the per-date row snapshot (id + version, or explicit absence) from preview. Any changed, deleted, or new row → `STALE_VERSION`, nothing applied.
- All dates of one product apply atomically; a blocked date changes nothing.
- Batch apply is one transaction across all products ([decision 0005](../decisions/0005-atomic-availability-plan-batches.md)); duplicate product IDs rejected; any failure leaves every product unchanged.
- Limits (`src/domain/availability-plan-limits.ts`): 20 products, 366 dates/rows per plan, 1000 rows total; oversize → `422` before any transaction. The browser checks the same limits before preview. Each product's plan takes a fixed number of database calls, whatever its number of dates, because Turso ends an interactive transaction after 5 seconds (#798). Each product costs 7 calls, or 8 with the season switch on, so the product limit keeps the largest plan under half of that time (#842). In a shop with more than 20 active products, "All active products" asks staff to choose one product.
- With one product and one season chosen, the planner starts with the rest of that harvest, from today or its first day, shows the harvest dates and offers **Whole harvest**; otherwise it starts with the dates on screen (#822). Preview counts only dates it can save as new or overwritten (`summary.creates`, `summary.overwrites`) and the rest as `blocked`. The review lists blocked dates first, as ranges with their reason, and offers to cut the plan to the harvest when only dates outside it are blocked; that needs a new preview.
- Batch planner: inputs disabled while requests run; a selected season scopes only its owning product; stale previews are discarded; an uncertain 5xx/network result refreshes and requires review before retry.
- With `SHARED_SEASONS_ENFORCED=true` (#482), every plan date writes the product's own harvest season row, never a legacy or another product's row: the one named by `seasonId` (another product's ID is `NOT_FOUND`), the product's member of `sharedSeasonId` (a `seasonId` outside it is `SEASON_MISMATCH`), or the single one covering the date. Preview lists each harvest season with its dates and `effectiveStatus`, and marks each date's `block`: `NO_ASSIGNMENT`, `AMBIGUOUS_ASSIGNMENT`, `OUTSIDE_WINDOW`, `MISSING_PARENT`, `ARCHIVED` or `COMPLETED`. `UPCOMING` and `PAUSED` can be prepared. Apply with any blocked date is `PLANNING_BLOCKED` (409, `detail: { date, reason }`) and changes nothing, in the whole batch. Each reviewed row also carries `assignmentId`, `assignmentVersion` and `seasonVersion`; a membership, date, status or archive change since preview is `STALE_VERSION`. Before the switch, `sharedSeasonId` is `422` and planning keeps the product window.
- With the switch on, single-row `CAPACITY`, `SOLD_OUT` and `CUTOFF` edits on a harvest season's row follow the same planning rule (`PLANNING_BLOCKED` for a completed, archived or parentless one); legacy rows with no harvest season keep the product-window check (`OUTSIDE_PRODUCT_WINDOW`) so staff can still close or trim them.

## Seasons and product windows (`src/domain/seasons.ts`, `src/domain/products.ts`)

- Season member routes are scoped by shop + product + season; another product's season ID cannot be changed through this product's route. Commands through a season's address also name the harvest (`assignmentId`), and the server matches shop, season, product, harvest and version together inside the transaction. A harvest that was removed and added again has a new ID, so an old form gets `404 NOT_FOUND` and never reaches the replacement (#761).
- A harvest season added without a `status` starts as `UPCOMING` through either route, whatever its dates (#785).
- Listing the harvests of a product that is unknown or belongs to another shop is `404 NOT_FOUND` (#786).
- Season create/update/delete and product window edits commit season, product, availability, and audit in one transaction.
- `season.updated` and `harvest_season.updated` audit entries hold `before` and `after` for the changed fields only. The harvest entry adds `productId` and `sharedSeasonId`, and `from`/`to` when its status changed, as `season.status_changed` does. A save that changes nothing still raises the version but writes no entry. Entries from before #780 list every new value without the old ones.
- A window change cannot exclude unfinished orders on any date, or reserved rows from today on, in the shop's timezone. Finished orders keep past litres reserved, so past rows do not count, neither legacy rows nor the harvest's own (#706, #724). A save that keeps the product's sale dates is not refused for orders or litres already outside them (#725). Shrinking closes out-of-window open rows and sets `closedByProductWindow`; every season save, and a product save that changes the sale dates, reopens rows inside the window that carry the marker and clears it. Other product edits touch no rows (#485). Staff closures stay closed, even with the reason text "Outside product availability window", because reopening reads only the marker.
- An explicit staff sold-out change (`SOLD_OUT`, or a plan with explicit `manualSoldOut`) clears the marker; capacity and cutoff edits and plans without `manualSoldOut` keep it. Rows closed before the marker existed migrated unmarked and stay closed until staff reopen them.
- With the switch off, creating, editing, archiving or deleting a harvest season sets the product's `availableFrom`/`availableThrough`, in the same transaction, from the first of these that exists: the `ACTIVE` or `PAUSED` harvest covering today, the nearest future `ACTIVE` one, any other covering today, the nearest upcoming one, the most recent one. Archived harvests never count, and with none left the dates stay (#775). So a current harvest keeps selling when the next one is activated, and a paused one keeps its days for when it resumes (owner decision, 27 December 2026, #777). Advance sales of the next harvest start only when the current one is completed or archived, or at the first harvest save after it ends; if nobody saves, the product keeps the ended dates and shows nothing to order. The dialogs that add, edit, archive or remove a harvest say so before staff confirm (#835). Duplicating a shared season never re-syncs it (#692). With `SHARED_SEASONS_ENFORCED=true` they no longer touch the product window.
- A product's harvest seasons never share a day, whatever their status, archive state, or shared season: adjacent days are allowed, a shared endpoint is `SEASON_WINDOW_CONFLICT`. A harvest season in a shared season (`src/domain/shared-seasons.ts`) lies inside the shared season's dates (`SEASON_OUTSIDE_PARENT`, extend the shared season first), and each product joins a shared season at most once (`SEASON_ASSIGNMENT_EXISTS`).
- A harvest season cannot be completed or archived while an order on it is unfinished (not picked up, delivered, cancelled, rejected, no-show, or refunded): `SEASON_HAS_UNFINISHED_ORDERS`. Archived harvest seasons keep their dates, orders, and capacity, cannot be edited (`SEASON_ARCHIVED`), and no longer set the legacy product window. Archived shared seasons take no new products.
- Deleting a harvest season is refused (`SEASON_IN_USE`) while an order or reporting link uses it, any of its days has reserved litres, or a day from today on has planned litres. Setting those planned days to 0 L clears them. Days with nothing reserved that are empty or already past are then deleted with the harvest and listed in the audit entry as `removedDates` (#733, #839). Otherwise archive it.
- Shared seasons: pausing or resuming changes only the shared season's status, never its products'. Completing or archiving a season or one harvest waits for its orders to finish (`SEASON_HAS_UNFINISHED_ORDERS`), both those sold from it and those credited to it by a reviewed link; an order sold from one harvest and credited to another blocks both (#778); archiving requires `COMPLETED` (`SEASON_NOT_COMPLETED`) and every product's harvest season completed or archived (`SEASON_WINDOWS_OPEN`, listing the open ones). It leaves those harvest seasons unarchived but frozen: editing or deleting them is `SEASON_ARCHIVED`, archiving them still works. Season dates that leave out a product's harvest dates are `SEASON_WINDOW_CONFLICT` with the affected harvest seasons, unless the same `update` sends new dates for them in `harvests` (`assignmentId`, `startDate`, `endDate`, `expectedVersion`). The season and those harvests then save in one transaction, or not at all; a refusal names the product, and each change has its own audit entry (#710). Archived harvests cannot move, so the season must keep covering them. Deletion needs no member products. Each update, archive or deletion checks `expectedVersion` (`STALE_VERSION`) and commits with its audit entry.
- See [shared season API](#shared-season-api) for permissions, commands and concurrency checks.
- The Seasons screens (`/admin/seasons`, #484) list, create, duplicate, edit, pause, complete, archive and delete shared seasons and their products' harvest seasons. Readers with `catalog.product.read` see them without actions; changes need `catalog.product.write`. Each product shows one [sale state](#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820). Before a season-wide action the dialog lists the affected products, or the ones that block it, and then offers no confirm button; the server still decides. The season detail returns this as `usage` (`hasUnfinishedOrders`, `hasSales` for orders sold from it, `hasOrders` for those and credited ones, `orderCount` for their number, `plannedDays` for the days that block removal: reserved litres, or litres planned from today on) per harvest season, `null` for viewers with neither `catalog.product.write` nor `orders.read`; `orderCount` is `null` without `orders.read`. The remove dialog gives both numbers (#790). Adding several products saves each one separately, so a date conflict leaves only that product to correct. When new season dates leave out harvests, the season form lists those products with dates moved by as many days as the season's first day and cut to fit; staff can change them and save everything together. A stale version, or a harvest that is gone, asks staff to load the latest version. While `SHARED_SEASONS_ENFORCED` is off, the screens warn that only a pause controls sales yet, and that harvest changes still re-sync the product window and close days outside it. The page shows planned litres, the last planned day, reserved, ordered and fulfilled litres and target progress for the season and each product ([season figures](reports-and-dashboard.md#season-figures-srcdomainseason-reportingts-488)). Its Orders link filters by season and product, archived orders included.
- Each season in the list shows its number of products and how many are active and paused (`activeCount`, `pausedCount`, #790), counted by the state they behave with: in a paused season every open product counts as paused. Tabs show all open seasons or those with one status, with the choice in the address (`?status=PAUSED`); an archived season shows only under **Archived**, whatever status it had. `progress` holds the target figures of the season page (`targetTotals`): fulfilled litres of the products that have a target against those targets, never a missing target as zero. It is `null` without `orders.read`, and the list then shows no progress.
- A season past its last day in the shop's timezone that nobody completed shows "Ended" with that day instead of its status, in the list and on its page, also when it never started (#828). Staff with `catalog.product.write` get **Complete season** in both places; in the list it opens the dialog on the season's page (`?complete=1`), where the blockers are listed. Nothing is completed automatically, and ending does not change what customers can order.
- **Review orders** shows how many orders wait, every group of the review page except Linked, to staff with `orders.season_link`. The number loads apart from the list, so a failure only leaves it out.
- A season and each of its products show at most two buttons; the other actions are in **More** (#827). **Delete season** and **Remove from season** are left out while the harvest has orders sold from it, because archiving is then the only way to close it. An action that is only blocked for now stays and says why. The buttons that solve a missing step are not counted. Starting a season is called Activate, Resume or Reopen everywhere, by the status it starts from. A last day before the first day shows at the last day while staff type; the server answers `422 VALIDATION_ERROR` on `endDate`.
- Harvest seasons made before shared seasons are mapped by an operator (`src/domain/season-mapping.ts`, [runbook](../engineering/operations.md#mapping-harvest-seasons-to-shared-seasons), #480), not from a screen. Preview suggests groups from dates and products, never from names; only groups the operator confirms are applied, each in one transaction. Mapping changes a harvest season's `sharedSeasonId` and `version` and nothing else: its ID, dates and status, and all orders, reservations and capacity stay. The harvest season rules above apply, and one conflict blocks its whole group. Mapped harvest dates must then stay inside the shared season.
- Order metrics (`orderCount`, `orderedVolumeMl`, `fulfilledVolumeMl`) on the season detail and the product season summary are `null` unless the viewer has `orders.read`; the product's harvest panel then hides them.
- Clone copies a season's names, notes and each unarchived product's harvest dates (moved with the season: on the same calendar days when its first day keeps its month and day, with 29 February becoming 28 February, otherwise by the same number of days, #736), target and notes into a new `UPCOMING` season with `UPCOMING` harvest seasons, in one transaction; never orders or capacity. A shifted window outside the new season fails the whole clone (`SEASON_OUTSIDE_PARENT`). With the switch off, cloning leaves each product's `availableFrom`/`availableThrough` and daily rows alone (#692); later harvest changes consider the cloned windows like any other.
- With `SHARED_SEASONS_ENFORCED=true`, a new harvest season without `sharedSeasonId` is `SEASON_REQUIRED` (422). The product season route (`POST /api/admin/products/{id}/seasons`) requires it with the switch off too (#485): staff add harvests only to an existing season. On `/{seasonId}`, `PATCH` takes `action` `update` or `archive` and, like `DELETE`, needs `expectedVersion`. The list returns each harvest with its `season`, `effectiveStatus`, `sale` and `usage`.
- Before the switch is turned on, `src/domain/season-cutover.ts` (#489) checks the shop, which includes unfinished orders in completed or archived harvests and seasons (#782), and closes every future day without a harvest season: sold out with the reason "Season cutover", capacity and reservations unchanged, audited as `availability.closed_for_cutover`. Its orders can be fulfilled or cancelled, but their day, package and quantity cannot change; staff cancel and create a new order on a harvest day instead. Steps are in [operations](../engineering/operations.md#season-cutover).
- Eligibility lives in `src/domain/availability-resolver.ts`, as separate rules for matching a date, selling, and planning; existing reservations are found through the row stored on the order (`src/domain/orders.ts`). With `SHARED_SEASONS_ENFORCED=true`, a new sale needs exactly one harvest season covering the date, in a shared season, neither archived, both `ACTIVE` (a future date is an advance sale). It sells only from that harvest season's own daily row, never a legacy row, and no longer reads the product's `availableFrom`/`availableThrough`. Anything else is refused with `DATE_CLOSED` and a `reason`, or `SEASON_MISMATCH` for overlapping harvest seasons. Staff external orders with a date override may also use `UPCOMING` windows and seasons, never `PAUSED`, `COMPLETED` or archived ones. An existing order may still move inside its own `PAUSED` harvest season, but not with more litres (#880). Cutoff, `OPEN` override, closed dates, sold-out and capacity checks are unchanged, so `OPEN` never reopens a paused season. Existing reservations are released through their stored row whatever the season's state. Planning eligibility (prepare `UPCOMING` and `PAUSED`, never `COMPLETED` or archived) applies to plans and single-row edits (see Planning).
- The dashboard sums all rows of today and the next six days, no row limit.

## Sale state of a harvest (`src/domain/harvest-sale-state.ts`, #820)

The season page and the product's Publishing tab show whether customers can order a harvest now. Season detail and the product's harvest list return it as `sale`: `state`, and `missing`, every step still to do with the first one first. `state` is the first missing step, or `ON_SALE`.

| `missing`, in this order | Shown as | Button |
| --- | --- | --- |
| `NO_SEASON` (switch on only) | Not in a season | — |
| `SEASON_NOT_STARTED` (switch on only) | Not started | Activate season |
| `SEASON_PAUSED` | Paused with the season | Resume season |
| `HARVEST_NOT_STARTED` (switch on only) | Not started | Activate harvest |
| `HARVEST_PAUSED` | Paused (this product only) | Resume harvest |
| `NO_CAPACITY` | No capacity planned | Plan capacity |
| `NO_OPEN_DAY` | Fully booked or closed | Plan capacity |
| `PRODUCT_INACTIVE` | Product inactive | — |
| `NO_PACKAGE` | No active package | — |
| `SHOP_PAUSED` | Shop closed for orders | — |

- On sale needs a day from today, in the shop's timezone, inside the harvest, open, with litres left, and before the same-day cutoff if it is today. The row is the one the storefront sells from (`selectSaleRow`), so past days and rows without a harvest do not count.
- `ENDED`, `COMPLETED` and `ARCHIVED` have nothing missing. With the switch off, a completed or archived harvest that still sells is `ON_SALE`, because only a pause controls sales then.
- Season and harvest buttons need `catalog.product.write`; Plan capacity needs `availability.read` and `availability.write`. The Publishing tab links to the season instead of activating it.
- After activating a season or harvest, the page reloads and names what is still missing.
- The state does not check that a package fits the litres left (#746), or that the product is shown on the home or reserve page.

## Shared season API

Paths are relative to `/api/admin/seasons`. The server checks permissions before returning shop data.

| Operation | Required access |
|---|---|
| GET collection, detail or member list | `catalog.product.read` |
| Create, clone, assign, update, archive or delete | `catalog.product.write` |
| Order metrics in detail, `progress` in the collection | Catalog read plus `orders.read` |
| Usage blockers in detail | Catalog read plus either `orders.read` or `catalog.product.write` |
| GET /reconciliation/preview and /reconciliation/count, POST /reconciliation/apply | `orders.season_link` |
| External date override during order intake | `orders.override_closed_date` in addition to external order access |

POST to the collection creates a season by default. To duplicate one, send all fields below. Omitting `action` selects creation even when `sourceSeasonId` is present.

```json
{"action":"clone","sourceSeasonId":"season-2026","nameFi":"Satokausi 2027","nameEn":"Season 2027","startDate":"2027-06-01","endDate":"2027-09-30"}
```

A copy takes the source's staff notes unless `notes` is sent, and every product that is not archived with its harvest dates, target and notes. Two optional flags, both true when left out, copy less (#788): `copyProducts: false` creates an empty season, whose dates then need to fit no harvest, and `copyTargets: false` copies the products without targets. `copyTargets: true` with `copyProducts: false` is `422 VALIDATION_ERROR` on `copyTargets`. The new season and its harvests are always `UPCOMING`, and the audit entry records both choices. The Duplicate dialog offers them as **Copy products** and **Copy their targets**, both ticked.

POST to `/{id}/products` adds one product. Multi-select sends individual requests. The dialog reads `GET /{id}/product-options` (`catalog.product.write`): the active products outside the season, each with the `harvests` that hold days inside the season's dates (`startDate`, `endDate`, `label`), archived ones too. It shows an overlap while staff choose; the server still checks on save, and its `SEASON_WINDOW_CONFLICT` names the other harvest the same way: "Overlaps Summer 2027 (Kesä 2027), 1 Aug 2027 – 31 Aug 2027" (#826). The forms start a new harvest as upcoming or active only. If blueberry succeeds and raspberry conflicts, blueberry stays assigned and only raspberry needs retrying. In contrast, a combined parent and harvest date change commits atomically.

PATCH `/{id}` accepts update, status or archive. PATCH `/{id}/products/{productId}` accepts update or archive. Both require `expectedVersion` in the body, and the product address also requires `assignmentId`. DELETE uses `?expectedVersion=N`, for a product `?assignmentId=ID&expectedVersion=N`. `status` `ACTIVE` also takes `harvests` (`assignmentId`, `expectedVersion`), the products to activate together with the season (#821): one transaction, one audit entry for the season and one per harvest, and a refusal names the product and saves nothing. The dialog ticks upcoming products when a season starts for the first time and never ticks paused ones; when a season is resumed or reopened it ticks nothing. A product without capacity can start, with a warning. A season update refuses unknown fields and a harvest listed twice in `harvests` (`422 VALIDATION_ERROR`) before any write (#763). Create, clone and initial assignment do not require a version. Responses distinguish `sharedSeasonId` and `assignmentId`.

Changing a season or harvest to `PAUSED` needs a `reason` of 2 to 500 characters after trimming, through every route and the edit form; without one the change is `422 VALIDATION_ERROR` on `reason` (#779). The audit entry stores it. Season detail and the product's harvest list return the reason of the current pause as `pauseReason`, read from the latest pause entry, and the screens show it to everyone who can read seasons. It is `null` when nothing is paused, and for a pause without a recorded reason: one made before #779, or a season or harvest created as `PAUSED`. Any other change needs no reason and ignores one that is sent, including repeating a pause that is already in place.

A pause at either level refuses every new order on every channel, with the switch on or off ([ADR-0021](../decisions/0021-shared-season-ordering-policy.md), #757), and more litres on an existing order ([orders](orders.md), #880). With the switch off, the other statuses still do not control sales.
