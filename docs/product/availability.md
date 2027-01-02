---
status: current
area: availability
code:
  - src/domain/availability-resolver.ts
  - src/domain/availability.ts
  - src/domain/availability-plan-limits.ts
  - src/domain/admin-availability-actions.ts
  - src/domain/seasons.ts
  - src/domain/shared-seasons.ts
  - src/domain/harvest-sale-state.ts
  - src/domain/harvest-litres.ts
  - src/domain/sell-again.ts
  - src/domain/sale-periods.ts
  - src/domain/season-mapping.ts
  - src/domain/season-cutover.ts
  - src/app/api/admin/seasons
  - src/app/admin/seasons
  - src/domain/products.ts
  - src/app/admin/products/seasons
  - src/app/api/admin/availability
  - src/app/admin/availability
  - src/app/admin/ui/admin-calendar.tsx
  - src/app/admin/ui/calendar-limits.ts
last_verified: 2026-12-31
---

# Availability and capacity

Each product has daily capacity in millilitres per business date. Orders reserve capacity; staff set capacity, close days, override the same-day cutoff, and plan many dates at once. A date can have a season-specific row and/or a legacy row; one resolver decides which row applies so the catalog, checkout, and planning always agree.

## Rows and units

- One `availability` row = shop + product + business date + optional `seasonId`. Unique per (product, season, date) for seasonal rows and per (product, date) for legacy rows.
- `capacityMl ≥ 0`, `0 ≤ reservedMl ≤ capacityMl` (DB check constraints). Remaining = `capacityMl − reservedMl`.
- Capacity cannot go below reserved (`BELOW_RESERVED`).
- Units are integer millilitres so reservations add up exactly; customers order in litres (kilograms are in the [backlog](../roadmap/backlog.md)).
- A row accepts orders only when `acceptsOrders` is true, `manualSoldOut` is false, remaining ≥ order volume, and the cutoff rule allows it.
- Every row change increments `version`.
- To customers, a day that staff closed, or with 0 litres, says "Suljettu" / "Closed": it is not full, offers no waiting list and refuses an order or a wish with `DATE_CLOSED` (#1521). Only a day whose litres are all reserved says "Täynnä" / "Full".

## Season resolution (`src/domain/availability-resolver.ts`)

| Seasons covering the date (for that product) | Row used |
| --- | --- |
| 0 | The legacy row (`seasonId = null`); more than one → `409 AMBIGUOUS_AVAILABILITY` |
| 1 | Only that season's row. The legacy row is ignored even if it exists. No seasonal row → date unavailable. |
| 2+ | None; `409 SEASON_MISMATCH` (date unavailable) |

- An explicitly supplied `seasonId` must be the covering season (`SEASON_MISMATCH`).
- There is no fallback between seasonal and legacy rows in either direction.
- Public catalog omits dates of a paused harvest season or shared season, ambiguous dates, seasonal rows without a covering season, legacy rows masked by a season, dates outside the product's sale dates while the season switch is off (also when every remaining row is outside them, #744), and dates with no row; the product stays listed without those dates.
- With `SHARED_SEASONS_ENFORCED=true` (#483), the catalog, and so the home, reserve, and order form in Finnish and English, lists only dates a customer can order now: exactly one covering harvest season, in a shared season, neither archived, both `ACTIVE`, from that harvest season's own row. Upcoming, paused, completed, and archived harvest seasons and legacy rows show no dates, and the product's `availableFrom`/`availableThrough` no longer filter. `saleWindows` drives each product's homepage label (#784): the current or next `ACTIVE` harvest season (before its first day "Season starts …", or, once a day can be ordered, "Available" with its prices, the way to reserve and the start day, as the harvest is sold in advance (#1449), and "Full" with the start day when every such day is taken (#1475); after it "Available" while a day has litres), "ended" when no harvest season is still to be sold, and otherwise no window, which shows "New harvest batches updating" (in the look Sato "Coming"). That last case covers a current harvest season that is not activated yet, at either level, and a next one that is still `UPCOMING`. A current or next harvest season that is paused, by itself or with its season, says "Reservations paused" on the home and the reservation page and in the website chat, and offers no way to reserve or to wait (`isNextHarvestPaused`, #1463). Only when a later harvest of the berry already sells days in advance is it still "Available". Customers see no end, no start date and no pause reason. Customers never choose a season; intake resolves it and rechecks it inside the reservation transaction.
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
- Closing a day ("freeze") needs a reason; reopen clears it and needs remaining capacity. Customers see a manual sold-out date exactly like a naturally sold-out one; reports still count the real orders.
- Capacity and cutoff edits keep existing freezes.
- A changed `cutoffOverride` writes `availability.cutoff_override.updated` with `{ from, to }`; unchanged writes no audit.
- `POST /api/admin/availability/{id}/preview` (`availability.write`) writes nothing and runs the same date, harvest and volume checks as the save. `impact.canApply` is false when the save would be refused, and `impact.blocker` holds that refusal's `code`, `message` and `detail` (#758). An unknown day or a stale version is an error, as in the save. The save always checks again. No screen has used it since #950.
- Missing operation, mixed fields, or legacy full-row updates → `422 VALIDATION_ERROR`; missing permission → `403`. Rejected writes leave row, version, and audit unchanged.

## Availability page (`/admin/availability`, #950)

A grid of berries and the seven days of a week, from Monday. The large number is what can still be sold, with the reserved litres and the capacity under it. The chosen berry and day open beside the grid on a computer and from the bottom on a phone, which shows one day at a time.

- **Address:** `startDate` is the chosen day (today when missing or not a real date), `productId` the berry, `plan=1` opens the plan and `reopen=1` asks to reopen the day, if it is closed and takes changes. Links made for the earlier Week, Month and Table views still open the right week; their other parameters are ignored.
- **Capacity:** staff type the litres and save them, or press − or +, which change the day by 5 L and save at once (#1166). Quick presses all count: those made while one is being saved go together in the next save (`press-queue.ts`), with the audit source `QUICK_ADJUST`. Another day can be chosen meanwhile. When a press is not saved, the ones waiting behind it are dropped too, the newest numbers load and a note says why. The page never goes below what is reserved. A day without a row takes litres too: the page then plans that one berry and day (#932). There, and while a typed amount is not saved yet, − and + only change what is typed, so no typed amount goes on sale before Save. It says why when a day takes none: it is over, no harvest or sale dates cover it, two harvests do, or, with `SHARED_SEASONS_ENFORCED=true`, its harvest is completed, archived or without a season. Before the first day of sales the note names that day and a button opens it; on a day without a row it adds that an active season does not open earlier days (staff set that status by hand). With the switch on, the note names the next harvest that can be planned, if there is one, with a button to its first day. A day that has a row but takes no change says why too (#1236): the server refuses its litres, closing, reopening and cutoff alike, so the page shows only its numbers. With the switch off, these are the days outside the sale dates. With it on, they are the days of a completed or archived harvest or season, the days of a harvest without a season, and the days of an old row without a harvest outside the product's `availableFrom`–`availableThrough`; inside those dates such a row can still be changed.
- **View only:** without `availability.write` a note on top says that the person can look, but not change capacity, and names the permission (#1116). Staff see it too, because they may close days only.
- **No berries:** the page says so and links to Products for people with `catalog.product.read`; Plan capacity is hidden until there is a berry.
- **Closing:** asks for a reason and says that existing orders stay. The day then says Closed with its reason, and the message offers to reopen it. Reopening needs some litres left, and says how many.
- **Someone else changed the day** (`STALE_VERSION`): nothing is saved, the typed litres go, and the newest numbers load (#806). Without an answer from the server the page says that it is not known whether the change was saved. Typed litres are asked about before another day, week or page opens.
- **Rights:** without `availability.write` there are no litres to change and no plan; closing needs `availability.sold_out`, and taking orders after the cutoff `availability.cutoff.override`. "See the orders" needs `orders.read`.
- **Who waits** (#1197, `waiting_list.read`): a day with open places on the waiting list says "2 waiting" under its numbers, a phone row adds "Waiting: 2 people, 30 L", and the panel has the line Waiting with **See who can get them** or **See who waits**. After litres are saved or a day reopened, the message adds how many who wait can get them now, with **See who** ([waiting list](waiting-list.md#when-litres-come-free)). After a day is saved or reopened or a plan applied, it also says how many wait for the berry in all; a phone repeats that in the day sheet (#1209). Somebody who waits for any new day counts on the day found for them. Raising, planning or reopening a day, or activating its harvest, can also ring the bell for them.

What a day counts:

- A date can hold several rows of one product. The server marks every row customers never buy from with `mask` (`rowMask` in `availability-resolver.ts`, #722): `HARVEST_COVERS` (a harvest season covers the date, so only its own row counts), `AMBIGUOUS` (several cover it) or `OUTSIDE_HARVEST` (the row's harvest season does not cover it). Every change goes to the one row with `mask: null`: the covering harvest season's, or the old row of a day without a harvest season.
- From today on, a day counts the capacity of its own row (the one with `mask: null`) and adds only the reserved litres of the other rows, as the [capacity report](reports-and-dashboard.md) does. The panel lists those litres as "On other rows". A past day keeps what was planned on it and shows the reserved litres.
- From today on, the litres left are what a customer can still order, by the same rule as the capacity report, the dashboard and the product page (`customerSaleRow` in `availability-resolver.ts`, #1238). The server marks each row with `sells`: whether customers can order from it while it is open and has litres. As in the report, the same-day cutoff does not lower the litres left (#847).
- From today on, a day that cannot sell for another reason than a pause or a harvest that has not started (next bullet) shows Closed, 0 L left and only its reserved litres as capacity in the week, also where the report keeps the planned litres. With the season switch off, that is a day outside the sale dates, or of a harvest season or season that is paused and was also archived or completed. With `SHARED_SEASONS_ENFORCED=true` it is a day of a completed or archived harvest season or season, of a harvest season without a season, or an old row without a harvest season (#854). With both, it is every day of an archived product.
- A day of a paused harvest season or season shows Paused and 0 L left. With `SHARED_SEASONS_ENFORCED=true` a day of one that has not started shows Not started; with the switch off such a day sells. The planned litres stay in view and can be changed, and the panel says that they do not sell yet. A day that staff closed shows Closed also then.
- Where a day that does not sell can still be changed, the page says why it does not sell. Closing or reopening a Closed day says that sales do not change (#886). On a day of a paused or not started harvest closing says that the day stays closed when the harvest or season is resumed or starts, and reopening that customers cannot order until then.

`GET /api/admin/availability` (`availability.read`) takes `startDate` and `days`, 1–60 (default 7). Out-of-range or malformed values and ranges beyond `9999-12-31` return `422` (no clamping). It returns the rows with their `mask` and `sells`, and the products with their harvest seasons and `effectiveStatus` (`ARCHIVED`, `NO_SEASON`, else the less open of its own and its shared season's status) and `pause`, the level whose pause stops sales (`salePause`), also when `effectiveStatus` is `ARCHIVED` or `COMPLETED`. It holds no orders, so nobody reads a customer's details here (#604 C3).

## Planning (`/availability/plan`, `/availability/plan/batch`)

- Preview and apply need `availability.write`; an explicit `manualSoldOut` (even `false`) also needs `availability.sold_out`. A reason without an explicit flag is invalid.
- `frequency` is `DAY`, `WEEK` or `CUSTOM` (listed `dates`); anything else is `422 VALIDATION_ERROR`. `MONTH` was removed because no screen used it (#817).
- Omitting `manualSoldOut` keeps existing sold-out state, reason, and acceptance; new rows default to not sold out. Cutoff flags are always kept.
- `capacityOverrides` (`{ date, capacityMl }[]`, optional, on preview, apply and batch) gives single planned days their own capacity instead of the plan's, so one day with many reserved litres does not block the plan (#950). Each date must be a planned day and appear once, else `422`. Preview shows that day's litres in `nextCapacityMl`; every check uses them, and the plan still applies all or not at all. The product's `availability.planned` audit entry holds the list.
- Explicit reopening needs planned capacity strictly above reserved; preview marks exhausted dates as blocked and apply re-checks inside the transaction.
- When a planned date writes a harvest season's row but the product also has reserved litres on that date's row without a harvest season, preview returns them as `legacyReservation` (`capacityMl`, `reservedMl`, `remainingMl`), with the switch off or on (#703); blocked dates return `null`. The page warns when the plan offers more than `remainingMl`, because the same berries could be sold twice. It does not block: staff may have more berries.
- Apply requires the per-date row snapshot (id + version, or explicit absence) from preview. Any changed, deleted, or new row → `STALE_VERSION`, nothing applied.
- All dates of one product apply atomically; a blocked date changes nothing.
- Batch apply is one transaction across all products ([decision 0005](../decisions/0005-atomic-availability-plan-batches.md)); duplicate product IDs rejected; any failure leaves every product unchanged.
- Limits (`src/domain/availability-plan-limits.ts`): 20 products, 366 dates/rows per plan, 1000 rows total; oversize → `422` before any transaction. The browser checks the same limits before preview. Each product's plan takes a fixed number of database calls, whatever its number of dates, because Turso ends an interactive transaction after 5 seconds (#798). Each product costs 7 calls, or 8 with the season switch on, so the product limit keeps the largest plan under half of that time (#842).
- The plan starts with the chosen berry, the rest of the week on screen, and its litres when all its days have the same. With one berry it offers the rest of its harvest, from today or its first day (#822). A computer shows what changes in a table before anything is saved: days that need a decision first, blocked ones as ranges with their reason. A phone checks while the plan is filled in. A day with more reserved than the plan keeps its litres with one button (`capacityOverrides`), and days without a harvest can be left out; both are checked again. Preview counts only dates it can save as new or overwritten (`summary.creates`, `summary.overwrites`) and the rest as `blocked`. Refused plans name the day in their message ("31 Dec 2026"); `detail.date` stays ISO (#829).
- A changed plan makes its check out of date, so only what was checked can be applied. When a day changed since the check, or no answer came, the page says so and offers **Check again**.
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
- Shared seasons: pausing or resuming changes only the shared season's status, never its products'. Completing or archiving a season or one harvest waits for its orders to finish (`SEASON_HAS_UNFINISHED_ORDERS`), both those sold from it and those credited to it by a reviewed link; an order sold from one harvest and credited to another blocks both (#778); archiving requires `COMPLETED` (`SEASON_NOT_COMPLETED`) and every product's harvest season completed or archived (`SEASON_WINDOWS_OPEN`, listing the open ones). It leaves those harvest seasons unarchived but frozen: editing or deleting them is `SEASON_ARCHIVED`, archiving them still works. Season dates that leave out a product's harvest dates are `SEASON_WINDOW_CONFLICT` with the affected harvest seasons, unless the same `update` sends new dates for them in `harvests` (`assignmentId`, `startDate`, `endDate`, `expectedVersion`). The season and those harvests then save in one transaction, or not at all; a refusal names the product, and each change has its own audit entry (#710). Archived harvests cannot move, so the season must keep covering them. Deletion needs no member products. Completing a season or harvest, or deleting a harvest, also deletes the [places in line without a day](waiting-list.md#storage-and-personal-data) that wait in it (#1209). Each update, archive or deletion checks `expectedVersion` (`STALE_VERSION`) and commits with its audit entry.
- See [shared season API](#shared-season-api) for permissions, commands and concurrency checks.
- Season detail returns `usage` per harvest season: `hasUnfinishedOrders`, `hasSales` for orders sold from it, `hasOrders` for those and credited ones, `orderCount` for their number, `plannedDays` for the days that block removal (reserved litres, or litres planned from today on), and `orderDays` (`{ first, last }` or `null`): the first and last fulfilment day of those orders, in any status. A day outside the harvest's dates does not count, nor does a finished order sold from it but credited to another harvest. `usage` is `null` for viewers with neither `catalog.product.write` nor `orders.read`; `orderCount` is `null` without `orders.read` (#790). Season detail also returns `otherHarvests` per harvest season: the product's harvests outside this season, archived ones too (`startDate`, `endDate`, `seasonName`). `peopleWaiting`, for the season and per harvest season, counts the phone numbers with an open place for any new day; it is `null` without `waiting_list.read` (#1464).
- The list returns `productCount` and `pausedCount` (#790), counted by the state products behave with: in a paused season every open product counts as paused. `progress` holds the target figures of the season page (`targetTotals`): fulfilled litres of the products that have a target against those targets, never a missing target as zero. It is `null` without `orders.read`.
- Harvest seasons made before shared seasons are mapped by an operator (`src/domain/season-mapping.ts`, [runbook](../engineering/operations.md#mapping-harvest-seasons-to-shared-seasons), #480), not from a screen. Preview suggests groups from dates and products, never from names; only groups the operator confirms are applied, each in one transaction. Mapping changes a harvest season's `sharedSeasonId` and `version` and nothing else: its ID, dates and status, and all orders, reservations and capacity stay. The harvest season rules above apply, and one conflict blocks its whole group. Mapped harvest dates must then stay inside the shared season.
- Order metrics (`orderCount`, `orderedVolumeMl`, `fulfilledVolumeMl`) on the season detail and the product season summary are `null` unless the viewer has `orders.read`; the product's harvest panel then hides them.
- Clone copies a season's names, notes and each unarchived product's harvest dates (moved with the season: on the same calendar days when its first day keeps its month and day, with 29 February becoming 28 February, otherwise by the same number of days, #736), target and notes into a new `UPCOMING` season with `UPCOMING` harvest seasons, in one transaction; never orders or capacity. A shifted window outside the new season fails the whole clone (`SEASON_OUTSIDE_PARENT`). With the switch off, cloning leaves each product's `availableFrom`/`availableThrough` and daily rows alone (#692); later harvest changes consider the cloned windows like any other.
- With `SHARED_SEASONS_ENFORCED=true`, a new harvest season without `sharedSeasonId` is `SEASON_REQUIRED` (422). The product season route (`POST /api/admin/products/{id}/seasons`) requires it with the switch off too (#485): staff add harvests only to an existing season. On `/{seasonId}`, `PATCH` takes `action` `update` or `archive` and, like `DELETE`, needs `expectedVersion`. The list returns each harvest with its `season`, `effectiveStatus`, `sale` and `usage`.
- Before the switch is turned on, `src/domain/season-cutover.ts` (#489) checks the shop, which includes unfinished orders in completed or archived harvests and seasons (#782), and closes every future day without a harvest season: sold out with the reason "Season cutover", capacity and reservations unchanged, audited as `availability.closed_for_cutover`. Its orders can be fulfilled or cancelled, but their day, package and quantity cannot change; staff cancel and create a new order on a harvest day instead. Steps are in [operations](../engineering/operations.md#season-cutover).
- Eligibility lives in `src/domain/availability-resolver.ts`, as separate rules for matching a date, selling, and planning; existing reservations are found through the row stored on the order (`src/domain/orders.ts`). With `SHARED_SEASONS_ENFORCED=true`, a new sale needs exactly one harvest season covering the date, in a shared season, neither archived, both `ACTIVE` (a future date is an advance sale). It sells only from that harvest season's own daily row, never a legacy row, and no longer reads the product's `availableFrom`/`availableThrough`. Anything else is refused with `DATE_CLOSED` and a `reason`, or `SEASON_MISMATCH` for overlapping harvest seasons. Staff external orders with a date override may also use `UPCOMING` windows and seasons, never `PAUSED`, `COMPLETED` or archived ones. An existing order may still move inside its own `PAUSED` harvest season, but not with more litres (#880). Cutoff, `OPEN` override, closed dates, sold-out and capacity checks are unchanged, so `OPEN` never reopens a paused season. Existing reservations are released through their stored row whatever the season's state. Planning eligibility (prepare `UPCOMING` and `PAUSED`, never `COMPLETED` or archived) applies to plans and single-row edits (see Planning).
- The dashboard sums all rows of today and the next six days, no row limit.

## Screens (`/admin/seasons`, #954)

One page shows every season beside the open one. The address says which one is open (`?open=ID`). Without it, the page opens the season of today, else the next one, else the newest. Links to `/admin/seasons/ID` lead there. People with `catalog.product.read` see everything without actions; changes need `catalog.product.write`.

- **List:** name, dates, state, number of berries and target progress. The newest first day comes first. A long list scrolls by itself, beside the open season or above it on a tablet, and brings the open one into view (#1070). Archived seasons show after "Show archived", which stays under the list, or when one is open. A season past its last day in the shop's timezone that nobody completed shows "Ended" with that day, also when it never started (#828). Nothing is completed automatically, and ending does not change what customers can order.
- **Review orders** shows how many orders wait, every group of the review page except Linked, to staff with `orders.season_link`. The number loads apart from the list, so a failure only leaves it out.
- **Timeline:** one row per berry with its harvest as a bar over the season's months, and one [state](#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820). The bar fills its [selling periods](#sell-a-berry-again-in-the-same-harvest-1248) and stripes the days between them, with a key under the berries while some bar has such days. The bar opens what stops orders, the figures, the note, and links to its days, orders and product. The Orders link includes archived orders. A phone shows a card per berry.
- **So far:** reserved, ordered and handed-over litres of the whole season, and its target ([season figures](reports-and-dashboard.md#season-figures-srcdomainseason-reportingts-488)). Without `orders.read` only the reserved litres show.
- **Buttons:** the next step is the main button: Start, Resume, Complete once the season has ended, or **Copy to next year** on a completed season. At most two others stand beside it, and the rest is in the menu (#827). A completed season offers no **Add a berry**; reopen it first. A phone keeps the main button at the bottom. Starting is called Start, Resume or Reopen everywhere, by the status it starts from. **Delete season** and **Remove from season** are left out once orders were sold from the harvest, because archiving is then the only way to close it.
- **Complete, archive and delete** name the berries that block them, and then offer no confirm button. The server still decides. Before a season or one harvest is completed, staff with `waiting_list.read` see how many people wait for any new day in it, such as "3 people still wait for new days", and that their [places are deleted](waiting-list.md#without-a-day-1209), with a link to the list (#1464). It warns and blocks nothing.
- **Start** lists the berries with what still stops each one, and links to planning its litres. Afterwards the message names those that cannot be ordered yet.
- **Edit dates:** when new season dates leave out harvests, the form lists those with their days moved by as many days as the season's first day and cut to fit. Staff can change them in the same [calendar](#season-and-harvest-days-calendar-1246) and save everything together (#710). Through the API, a last day before the first is `422 VALIDATION_ERROR` on `endDate`.
- **Someone else's change:** a form names the person and the fields they changed, keeps what was typed and offers the latest version, also when its harvest is gone (#761, #1118). With the latest version the form stays open: the fields they changed show their values, and the others keep what was typed (#1287). In **Start season**, a berry whose state they changed is no longer ticked, so one they paused does not start (#1301). It closes only when it no longer applies, such as for a harvest that is gone, archived or already paused. An action without a form saves nothing, says who changed what and shows the latest version.
- While `SHARED_SEASONS_ENFORCED` is off, the page says that only a pause stops orders, and warns where a harvest change can move the berry's sale dates and close days outside them.

The product page's Harvest section uses the same states, forms and menu for one berry across its seasons. The menu item that changes a harvest's days is **Edit days**.

## Plan a harvest with its litres (#1247)

**Plan harvest** on the product page and **Add a berry** in a season save a berry's harvest, and its litres, in one form. Both need `catalog.product.write`. **Plan harvest** offers only open seasons: not completed and not archived.

| Plan harvest finds | Staff see |
| --- | --- |
| One open season without the berry | That season, named |
| Several | A list: the running one first, then the next ones, last those whose days are over. The form starts on the first with a free day |
| The berry in every open season | That a season has one harvest of each berry, with **Edit its days**. No such button when the harvest is archived |
| No open season | **Copy** with the name of the latest season (by first day), and **Start an empty season**. With no season at all, only the latter |

Both buttons of the last row open a form on the Seasons page: `/admin/seasons?open=ID&form=copy` and `?form=new`, with `&berry=ID`. `form` and `berry` leave the address at once. While `SHARED_SEASONS_ENFORCED` is on, the form is the [guided setup](#guided-setup-of-a-new-season-830), and the berry arrives ticked.

- The litres fields show only with `availability.read` and `availability.write`, while `SHARED_SEASONS_ENFORCED` is on. Otherwise the form saves the harvest alone.
- **Litres per day** is optional, per berry, the same on every chosen day. **On** is Every day, Mon–Fri, Mon–Sat or Sat–Sun. Without litres the form says that the berry is not on sale until they are added.
- The form counts the days and litres in all. Past days get no litres, and the form says how many. Litres on days that have all passed, or on no chosen weekday, are refused.
- It names the days where the plan offers more than orders without a harvest leave free (#703). This stops nothing.
- **Target** and the note for staff are behind **Add a target or a note**.
- In a running season, **Start it at once** is ticked once a berry has litres, until staff choose.

Saving (`POST /api/admin/seasons/{id}/products`, `src/domain/harvest-litres.ts`):

- An item may have `litres: { capacityMl, dates }`. It also needs `availability.write`, else `403`.
- Harvests and litres save in one transaction, all or nothing, with the audit entries `harvest_season.created` and `availability.planned`. A repeated request is `409 SEASON_ASSIGNMENT_EXISTS`.
- The [planning](#planning-availabilityplan-availabilityplanbatch) rules apply, without a preview or reviewed rows, because the harvest is new. A past day is `HISTORICAL_DATE`.
- Limits: 20 products with litres, 366 days each and 1000 days in all. Over them, or with the switch off, is `422 VALIDATION_ERROR` before the transaction.
- A save with litres for every product costs 12 database calls per product plus 2, whatever the number of days. Against a local `sqld` with 5 ms added per call, one berry took 0.1 s, and the largest save (20 berries with 50 days each) about 2.1 s. Turso ends a transaction after 5 s.

## Guided setup of a new season (#830)

While `SHARED_SEASONS_ENFORCED` is on, **New season**, **Copy to next year**, **Duplicate season** and the two buttons of **Plan harvest** open three steps that end with a season on sale or saved for later. With the switch off they open the plain forms. Each step names what is missing at its field, and **Back** keeps everything typed. A new step opens at its title, with the keyboard there, so a second Enter on **Next** starts nothing (#1285). Closing with changes asks first.

1. **Name and days.** **Copy** the latest season that is not archived, or the one whose button was pressed, or **Start empty**. Without a season there is no choice. A copy adds one to every year in both names ("Kesä 2026" becomes "Kesä 2027", "Talvi 2026–27" becomes "Talvi 2027–28") and moves the days one year later; its note for staff comes along. The names, days and note are the same fields, with the same checks, as in New season and Edit dates (`SeasonFields` and `wrongSeason` in `season-dialogs.tsx`, #1276).
2. **Berries.** Every active berry, in the [calendar](#season-and-harvest-days-calendar-1246) with litres and weekdays as in [Plan harvest](#plan-a-harvest-with-its-litres-1247). A copy ticks the berries of the old season that are not archived, with their days moved by the rule of Duplicate (#736), their target and their note. A berry whose product is archived is left out, and the step names it. Days that no longer fit, after the copy or after new season days, are cut to fit, and the row says so. Litres always start empty. More than 20 berries, or litres over the limits, are explained before saving.
3. **Check.** Each berry with its days and how many they are, its litres a day and in all, and **Will be on sale** or **Not on sale yet** with the reason: no litres, no package, product archived or web shop paused, by the [sale state](#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820). A berry for staff orders only is named so. **Start selling** needs one berry with litres; without one, only **Save for later** is offered. A season without berries can be saved.

Saving makes two requests. `POST /api/admin/seasons` saves the season, its harvests and their litres in one transaction, all upcoming (`src/domain/season-setup.ts`). **Start selling** then starts the season with every ticked berry whose last day has not passed, as **Start** does (#821). The message names those that cannot be ordered yet; one without litres sells once it gets some, without another start (#1286). When starting fails, the dialog stays open, says that the season is saved for later and why it did not start, and offers **Start selling** again, which saves nothing twice, and **Close**. When somebody else changed the season or a harvest meanwhile, it says who, and the check shows the days, berries and litres as they are saved now, so the next **Start selling** starts that; a berry removed meanwhile is left out (#1516). When they paused or completed the season or one of its harvests, only **Close** is offered.

The form makes the season's `id` when it opens. The same request again returns the saved season, also after it started, and never makes a second one. The same `id` with other names, days, note, berries, targets, notes or litres, or an `id` of another shop, is `409 IDEMPOTENCY_CONFLICT`, which does not say whether the season exists. A copy is audited as `season.cloned` with `sourceSeasonId`; an empty season as `season.created`. Each berry writes `harvest_season.created`, and its litres `availability.planned`, with the real staff member.

At 5 ms added to every database call, a setup of 5 berries with 120 days of litres each took 0.5 s (65 calls), and the largest, 20 berries with 1000 days of litres in all, 2.0 s (245 calls). 100 berries would take 6.2 s (805 calls), over Turso's 5 s, so a setup takes at most 20 berries.

## Sell a berry again in the same harvest (#1248)

A berry sold, ran out, and comes back later in the season. **Sell again** makes the same harvest longer and plans litres on the new days; it never makes a second harvest, so its orders, target and totals stay together in the reports.

**Sell again** shows when all of these are true, and the server refuses the same request otherwise:

- `SHARED_SEASONS_ENFORCED` is on, and the person has `catalog.product.write` and `availability.write`;
- the season is active, not archived, and its last day has not passed. A season past its last day that nobody completed still has the status `ACTIVE`, so the last day is checked too;
- the harvest is active, not archived, and has had orders sold from it, cancelled ones included;
- it has ended, or no day from today on is open with litres left: its [sale state](#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820) is `ENDED`, or misses `NO_CAPACITY` or `NO_OPEN_DAY`. So a berry whose remaining days are full or closed gets it.

A paused harvest is resumed first, and a completed season reopened first. A harvest that never sold keeps **Plan litres**.

| Where | Button |
| --- | --- |
| Season page, computer | Beside the berry's menu, and in place of **Plan litres** in its steps |
| Season page, phone | First in the berry's menu, and in its steps |
| Product page, Harvest | In the harvest's header once it ended, else in its steps |

The form:

- **New days to sell on** starts empty. The [calendar](#season-and-harvest-days-calendar-1246) offers today to the season's last day; days that passed, days of another harvest of the berry, days past such a harvest seen from this harvest's last day, and days before its first day are refused with their reason. Days inside the harvest are allowed; its last day then stays.
- **Litres per day** is required; **On** offers the weekdays of [Plan harvest](#plan-a-harvest-with-its-litres-1247).
- Before saving it says the result: "It stays one harvest, now 1 Jul – 30 Aug. 21 Jul – 9 Aug stay closed, because there are no litres." The closed days start the day after the last day with litres; new days that join a selling period leave none (#1288). Chosen days that staff closed are named, and they stay closed.
- Saved: "Wild blueberry is on sale again, 10 Aug – 30 Aug". Saving uses the form patterns of the page: "Saving…", one request, and a refusal keeps what was typed.

Saving (`PATCH /api/admin/seasons/{id}/products/{productId}`, `action: "sell_again"`, `src/domain/sell-again.ts`):

- The body has `assignmentId`, `expectedVersion`, optional `expectedUpdatedAt`, `capacityMl` and `dates` (1 to 366). The route needs `catalog.product.write` and also `availability.write`, else `403`.
- One transaction: the last day moves to the last new day when that is later (`changeHarvestSeason`, audit `harvest_season.updated` only then), then the litres are planned with every [planning](#planning-availabilityplan-availabilityplanbatch) rule (`planHarvestLitres`, audit `availability.planned`). The first day never changes, so no order goes to Review orders. Days and litres save together or not at all.
- Days that had litres before the harvest was made shorter keep them outside it. Those from today on that a harvest takes in again, by any change of its days (on the harvest, moved with the season, or Sell again), get 0 litres in the same transaction, with an `availability.planned` entry of their own (#1419, #1530). Reserved litres stay. So the shop sells only days that staff choose; with the season switch off, such days reopen as before (#485).
- The harvest's version always moves, so a repeated request is `409 STALE_VERSION` and changes nothing.
- Refusals: `PLANNING_BLOCKED` with the reason when the conditions above fail, `STALE_VERSION`, `SEASON_OUTSIDE_PARENT`, `SEASON_WINDOW_CONFLICT` (another harvest of the berry in between), `HISTORICAL_DATE`, `BELOW_RESERVED` (fewer litres than orders hold on a full day), `PLANNING_BLOCKED` from planning, and `422 VALIDATION_ERROR` for a malformed body, a day before the harvest's first day, or with the switch off.
- A closed day keeps `acceptsOrders`, `manualSoldOut` and its reason; only its litres change.

**Selling periods.** Season detail and the product's harvest list return each harvest's `salePeriods` (`startDate`, `endDate`), read from its days with litres inside its dates, past ones included, and `closedDays`, its days from today on that staff closed. One query loads them for every harvest of the page. A period is a run of days with litres; fewer than 7 days without litres do not end it, so a berry sold Mon–Fri is one period. Days that are closed or full still belong to their period (`src/domain/sale-periods.ts`).

| Harvest | Text, the same on the season page, its bar's name for screen readers and the product page |
| --- | --- |
| One period, or none | "1 Jul – 31 Aug", as before |
| Two or three | "Harvest 1 Jul – 30 Aug", and under it "On sale 1–20 Jul and 10–30 Aug" |
| More | "Harvest 1 Jul – 30 Sept", and "On sale in 4 periods" |

## Season and harvest days calendar (#1246)

Every form for a season or a harvest chooses its first and last day in one calendar (`src/app/admin/ui/admin-calendar.tsx`, rules in `calendar-limits.ts`): New, Edit and Duplicate season, Add berries, Plan harvest and Edit days.

| Form | Limits |
| --- | --- |
| New and Duplicate season | None |
| Edit season | Days with orders in any of its harvests |
| Add berries, Plan harvest | The season, and the berry's other harvests |
| Edit days | The season, the berry's other harvests, and its own days with orders |
| Sell again (#1248) | The season, the berry's other harvests, days that passed, and the harvest's own first and last day |

| Day that cannot be chosen | Reason shown |
| --- | --- |
| Outside the season | When the season starts or ends, with **Change the season's days** |
| In another harvest of the berry, archived ones too | Whose days they are |
| Past another harvest, seen from the chosen first day or from the days with orders | A harvest cannot jump over it |
| Between the first and last day with an order (`usage.orderDays`) | It stays in the harvest, or the season |
| Already past, when selling again | "1 August has passed." |
| Before the harvest's first day, when selling again | The harvest keeps its first day |
| Past another harvest, seen from the harvest's last day, when selling again | A harvest cannot jump over it |

- The first press sets the first day and the second the last; the same day twice is one day. A press before the first day starts again. With days that have orders, a press before them moves the first day and one after them the last.
- A new harvest starts with the whole season, or its longest free part. **Use the whole season** brings that back. New days to sell on start empty, from today, without that button. A berry with no free day cannot be added, and the form says why.
- **Change the season's days** opens the season's form on top. After saving, the first form keeps what was typed, its days are cut to what is allowed, and the new days are open.
- A computer shows two months, a phone one. Days are one Tab stop: arrows move by day and week, Page Up and Page Down by month, Home and End to the ends of the week. The arrows that change the month keep the focus (#1268). A refused day can be reached, and its name includes the reason.
- Only the calendar keeps the days with orders. The server rules above are unchanged, so dates sent to the API may still leave out finished orders.

## Sale state of a harvest (`src/domain/harvest-sale-state.ts`, #820)

The season page and the product page's Harvest section show whether customers can order a harvest now. Season detail and the product's harvest list return it as `sale`: `state`, and `missing`, every step still to do with the first one first. `state` is the first missing step, or `ON_SALE`.

| `missing`, in this order | Shown as | Button |
| --- | --- | --- |
| `NO_SEASON` (switch on only) | Not in a season | — |
| `SEASON_NOT_STARTED` (switch on only) | The next missing step, or Ready | Start season |
| `SEASON_PAUSED` | Paused | Resume season |
| `HARVEST_NOT_STARTED` (switch on only) | Not started | Start harvest |
| `HARVEST_PAUSED` | Paused | Resume harvest |
| `NO_CAPACITY` | No litres planned | Plan litres, or [Sell again](#sell-a-berry-again-in-the-same-harvest-1248) once it sold |
| `NO_OPEN_DAY` | Full or closed | Plan litres, or Sell again once it sold |
| `PRODUCT_INACTIVE` | Product archived | — |
| `NO_PACKAGE` | No package | — |
| `STAFF_ONLY` | Staff orders only | Change |
| `SHOP_PAUSED` | Web shop paused | — |

- On sale needs a day from today, in the shop's timezone, inside the harvest, open, with litres left, and before the same-day cutoff if it is today. The row is the one the storefront sells from (`selectSaleRow`), so past days and rows without a harvest do not count.
- `ENDED`, `COMPLETED` and `ARCHIVED` have nothing missing. With the switch off, a completed or archived harvest that still sells is `ON_SALE`, because only a pause controls sales then.
- Before its season starts, a harvest shows what else is missing. A harvest that has not started does not count there, because starting the season offers to start it too.
- Season and harvest buttons need `catalog.product.write`; Plan litres needs `availability.read` and `availability.write`, and opens the plan form on the harvest's first day, or on today inside it. The Harvest section links to the season instead of starting it.
- `STAFF_ONLY` means that the product is not on the reservation page, so only staff can take orders for it (#745). It is a choice, so its badge is neutral, and starting a season or harvest does not warn about it. **Change** opens the product's Visibility and needs `catalog.product.write` (#1067).
- After starting a season or harvest, the message names what is still missing.
- The state does not check that a package fits the litres left; the shop does.

## Shared season API

Paths are relative to `/api/admin/seasons`. The server checks permissions before returning shop data.

| Operation | Required access |
|---|---|
| GET collection, detail or member list | `catalog.product.read` |
| Create, clone, assign, update, archive or delete | `catalog.product.write` |
| Create or assign with `litres`, or sell a harvest again | `catalog.product.write` plus `availability.write` |
| Order metrics in detail, `progress` in the collection | Catalog read plus `orders.read` |
| Usage blockers in detail | Catalog read plus either `orders.read` or `catalog.product.write` |
| GET /reconciliation/preview and /reconciliation/count, POST /reconciliation/apply | `orders.season_link` |
| External date override during order intake | `orders.override_closed_date` in addition to external order access |

POST to the collection creates a season by default. Creation also takes the [guided setup](#guided-setup-of-a-new-season-830)'s `id` (a UUID the form makes), `sourceSeasonId` (the season it copies, for the audit entry; another shop's is `404`) and `products`: up to 20 berries, each with `productId`, its days, `targetVolumeMl`, `notes` and optional `litres`, without `status`. A season with `products` is upcoming. The answer is the season with `assignments`, one harvest per berry. `GET /product-options?startDate=&endDate=` (`catalog.product.write`) gives the setup what `/{id}/product-options` gives a saved season, by its days, and both name `saleGaps`: what keeps each product off sale whatever its harvest does.

To duplicate one without the setup, send all fields below. Omitting `action` selects creation even when `sourceSeasonId` is present.

```json
{"action":"clone","sourceSeasonId":"season-2026","nameFi":"Satokausi 2027","nameEn":"Season 2027","startDate":"2027-06-01","endDate":"2027-09-30"}
```

A copy takes the source's staff notes unless `notes` is sent, and every product that is not archived with its harvest dates, target and notes. Two optional flags, both true when left out, copy less (#788): `copyProducts: false` creates an empty season, whose dates then need to fit no harvest, and `copyTargets: false` copies the products without targets. `copyTargets: true` with `copyProducts: false` is `422 VALIDATION_ERROR` on `copyTargets`. The new season and its harvests are always `UPCOMING`, and the audit entry records both choices. The Duplicate dialog offers both choices, ticked.

POST to `/{id}/products` takes `{ items }`, 1 to 100 products with their own dates, each at most once, and adds all of them or none (#954). An item may also carry [`litres`](#plan-a-harvest-with-its-litres-1247). A refusal names its product in `detail.productId`. The dialog reads `GET /{id}/product-options` (`catalog.product.write`): the active products outside the season, each with its `color` and the `harvests` that hold days inside the season's dates (`startDate`, `endDate`, `seasonName`), archived ones too. For staff with `availability.write` each product also has `legacyReservations` (`date`, `reservedMl`, `remainingMl`): the season's days from today on where orders without a harvest hold litres; for others it is empty. The calendar refuses the harvest days; the server still checks on save, and its `SEASON_WINDOW_CONFLICT` names the other harvest: "Overlaps Summer 2027 (Kesä 2027), 1 Aug 2027 – 31 Aug 2027" (#826). The forms start a new harvest as upcoming, or as active when **Start it at once** is ticked in an active season. If raspberry conflicts, blueberry is not added either, and the form keeps both. Without an answer, or after a 5xx, the dialog says it is not known if the berries were added and asks staff to check the season before trying again: this request has no idempotency key. The guided setup handles a refused or unanswered save the same way, with its own titles (#1277). A combined parent and harvest date change also commits atomically.

PATCH `/{id}` accepts update, status or archive. PATCH `/{id}/products/{productId}` accepts update, archive or [`sell_again`](#sell-a-berry-again-in-the-same-harvest-1248). Both require `expectedVersion` in the body, and the product address also requires `assignmentId`. DELETE uses `?expectedVersion=N`, for a product `?assignmentId=ID&expectedVersion=N`. Every `expectedVersion` can come with `expectedUpdatedAt`, the `updatedAt` loaded with it; a `409 STALE_VERSION` then has the [conflict detail](settings-and-themes.md#conflicts) of the season or harvest, and for a harvest changed through its season also `assignmentId` and `productId` (#1118). `status` `ACTIVE` also takes `harvests` (`assignmentId`, `expectedVersion`), the products to activate together with the season (#821): one transaction, one audit entry for the season and one per harvest, and a refusal names the product and saves nothing. The dialog ticks upcoming products when a season starts for the first time and never ticks paused ones; when a season is resumed or reopened it ticks nothing. A product without capacity can start, with a warning. A season update refuses unknown fields and a harvest listed twice in `harvests` (`422 VALIDATION_ERROR`) before any write (#763). Create, clone and initial assignment do not require a version. Responses distinguish `sharedSeasonId` and `assignmentId`.

Changing a season or harvest to `PAUSED` needs a `reason` of 2 to 500 characters after trimming, through every route and the edit form; without one the change is `422 VALIDATION_ERROR` on `reason` (#779). The audit entry stores it. Season detail and the product's harvest list return the reason of the current pause as `pauseReason`, read from the latest pause entry, and the screens show it to everyone who can read seasons. It is `null` when nothing is paused, and for a pause without a recorded reason: one made before #779, or a season or harvest created as `PAUSED`. Any other change needs no reason and ignores one that is sent, including repeating a pause that is already in place.

A pause at either level refuses every new order on every channel, with the switch on or off ([ADR-0021](../decisions/0021-shared-season-ordering-policy.md), #757), and more litres on an existing order ([orders](orders.md), #880). With the switch off, the other statuses still do not control sales.
