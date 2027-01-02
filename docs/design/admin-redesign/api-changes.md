---
status: historical
area: design
code:
  - src/app/api/admin
  - src/domain
  - src/db/schema.ts
last_verified: 2027-01-02
---

# Admin redesign: API and data changes

What the code had to return, accept or store for the redesigned screens; every row is built, unless it says otherwise. Found by comparing every screen in [screens.md](screens.md) with the code at `ee4689b5`, by reading; nothing was run. Everything not listed here is already supported. Each row has an ID that the GitHub issues use.

## Rules for every change

- **Add, do not replace.** New response fields, parameters and routes; remove an old one only in a later PR, when no screen uses it.
- **Same guards as today**: shop scope, `executeAdminRoute` permission, `expectedVersion`, idempotency keys, audit with the real actor, `DomainError` codes.
- **Units**: integer cents and millilitres in the API. The screen formats euros and litres.
- **Counts and names follow permissions**: leave a field out when the person may not read it.
- Size: S = hours, M = about a day, L = several days, for a person working alone.

## Database migrations

Only these. All of them only add.

| ID | Change | Needed for | When |
|---|---|---|---|
| M1 | New table `customer_distinct_pairs (shop_id, customer_a_id, customer_b_id, reason, decided_by, decided_at)`, unique per shop and ordered pair, removed when one of the two is merged or erased | "Keep both" is remembered | With C1 |
| M2 | `products.color text null` (one of a fixed palette) | One colour per berry in every list and chart, also for new products | Before the charts |
| M3 | `users.last_seen_at text null`, written at most every few minutes from the existing activity touch | "Last seen" in Users. Session rows disappear at sign-out, so they cannot answer it | With U2 |
| M4 | `shops`: `customer_level_period_months int null default 24` (null = all time), `vip_min_orders int default 5`, `vip_min_volume_ml int default 50000`, `regular_min_orders int default 3` | The owner can change who is VIP or regular | With C3 |

## Shared: menu, search, notifications

| ID | Today | Change | Size |
|---|---|---|---|
| G1 | `navigation-summary` returns `{ triageCount, unreadCount }` | Built in #944: `ordersTodayCount?` (not finished), `toConfirmCount?`, `unpaidCount?`, `pendingReviewCount?`; in #951: `duplicateCustomerCount?`; in #952: `productsNeedingWorkCount?`. Planned as: `ordersTodayCount?`, `toConfirmCount?`, `unpaidCount?`, `duplicateCustomerCount?`, `productsNeedingWorkCount?`, `pendingReviewCount?`: `number`. Polled every 30 s, so use cheap `COUNT` queries | M |
| G2 | Notifications: page size fixed at 20, no count for All | Built for #961: `pageSize?: 25 \| 50 \| 100`, `allCount: number`, and per item `order: { publicReference: string; customerName: string; status: OrderStatus; productNameEn: string; productNameFi: string; volumeMl: number } \| null` (with `orders.read`) | S |
| G3 | One box searches orders only (`orders/command-search`) | Built in #961. No new route: ask the orders, customers, reviews and products lists with `q`, only those the person may read | S |

## Orders and dashboard

| ID | Today | Change | Size |
|---|---|---|---|
| O1 | `orders/counts` has no In progress or Ready; `sort=status` is alphabetical | Built in #945, with `?from=&to=` since #1019: `IN_PROGRESS`, `READY` and `DELIVERY: number`; status group `IN_PROGRESS` (`CONFIRMED`, `PICKING`); `sort=stage` | S |
| O2 | Activity, notes and payments return the actor's email or id | Built in #946: `actorName: string \| null` | S |
| O3 | Audit of an edited order keeps ids and quantity | Built in #946: `volumeMl` and labels to `before`/`after`; `handedOverUnpaid?: boolean` on the handover entry (hidden without payment access). Older entries stay as they are | S |
| – | The order page cannot know the enabled payment methods without `settings.payments.read`, or the customer's earlier orders | Built in #946: `paymentMethods: string[]` and `customerHistory?: { ordersBefore: number; usually: "PICKUP" \| "DELIVERY" \| null }` (with `customers.read`) on `GET orders/[id]` | S |
| O4 | Litres left: one product, package and day per call | Built for #947: `GET /api/admin/orders/external/days?from=&days=7` → `{ productId: string; date: string; remainingMl: number \| null; refusal: { code: string; message: string } \| null }[]`, permission `orders.create`, decided with `resolveSale` for each product's smallest package. With `orderId`, here and on `external/check`, it answers for a change to that order: permission `orders.update`, decided with the rules of saving an edit (they are not those of `resolveSale`, #920), and the order's own litres count as free | M |
| O5 | A new order cannot have an agreed price | Built for #947: `agreedItemSubtotalCents?: number; adjustmentReason?: string` on `orders/external`, permission `orders.pricing`, part of the idempotency hash. `status: "CONFIRMED"` now needs `orders.transition` (#937) | M |
| O6 | Editing cannot change the language or save to the profile | Built for #947: `locale?: "fi" \| "en"; profileSaveIntent?: "SAVE" \| "ORDER_ONLY"; expectedCustomerVersion?: number` on `PATCH orders/[id]`; `SAVE` needs `customers.write` | M |
| O7 | Payment and handover are two requests; one can work without the other | Built in #948, used by the pickup desk, deliveries and, for one unpaid order, the Orders list (#1113): `POST /api/admin/orders/[id]/handover` with `{ expectedVersion: number; idempotencyKey: string; payment?: { amountCents: number; method: string; reference?: string } }`, one transaction, permission `orders.transition`, and `orders.payment.write` when it has a payment | M–L |
| O8 | Bulk status: the browser sends one request per order | None. The current loop already gives a result per order | – |
| D1 | Dashboard attention list has labels but no litres, money, version or berry | Built in #949, with `productId`, `status` and `fulfillmentDate` as well: `needsAction: { total: number; items: { orderId: string; publicReference: string; customerName: string \| null; productNameEn: string; volumeMl: number; version: number; reason: "NEW" \| "FEE_MISSING" \| "READY_UNPAID" \| "OVERDUE" \| "ADDRESS_MISSING" \| "IDENTITY_REVIEW" \| "EXCEPTION"; waitingMinutes?: number; outstandingCents?: number }[] }` | M |
| D2 | Totals for the day only; three days ahead | Built in #949: `volume.byProduct: { productId: string; productName: string; remainingMl: number; configuredMl: number }[]`; seven days ahead; `financials.pendingFeeCount: number` | S |

## Availability

| ID | Today | Change | Size |
|---|---|---|---|
| A1 | One capacity per product in a plan, so one blocked day blocks the plan | Built for #950: `capacityOverrides?: { date: string; capacityMl: number }[]` on preview, apply and batch, audited, still one atomic apply (ADR-0005) | M |
| – | `GET availability` also returned the days' orders, the fulfilment queues, packages and the shop's seasons, and filtered by product and season | Removed with the new page in #950, the only one that used them: it takes `startDate` and `days`, and returns the rows with `mask` and the products with their harvests | – |

## Customers

| ID | Today | Change | Size |
|---|---|---|---|
| C1 | The duplicates view filters on `CONFLICT_REVIEW`, which no current code writes, so new duplicates never appear | Built in #951: one domain query on the canonical phone, email and Facebook profile, without pairs in M1: `view=duplicates`, per row `duplicate: { pairedWith: string[]; reasons: ("PHONE" \| "EMAIL" \| "FACEBOOK")[] }`, `summary.duplicateCount`. The profile's own check uses the same query, so `040…` and `+358…` match | M |
| C2 | "Keep both" needs a reason, sets a status and is forgotten | Built in #951: the pair is stored (M1); `duplicateId` required | S |
| C3 | `isVip` is fixed in the code: 20 litres in total, ever, and new orders count too. No "regular" customer | Built in #951, as `metrics.level`, with `levelRule` for the tooltip: one domain function, by the rule in [README.md](README.md#customer-levels): per customer `level: "VIP" \| "REGULAR" \| null`, `view=vip` and `view=regulars`, `summary.vipCount`, `summary.regularCount: number`. It replaces `isVip` | M |
| C4 | List parameters `q`, `filter`, `sort`, `page`, `limit` | Built in #951: `productId?: string; lastOrderFrom?: string; lastOrderTo?: string`; `view` replaces `filter` | S |
| C5 | "Last order" is the day of the newest created order; profile orders have no English names; an erased profile still shows the address from old orders | Built in #951: the latest fulfilment day; `productNameEn`, `packageLabelEn`; `anonymized: boolean` and no address when true | S |
| C6 | Erase counts only reviews linked to the profile | Built in #951: `erasableReviewCount` also counts reviews linked through its orders | S |
| C7 | The VIP limit cannot be changed | Built in #951 (`periodMonths=all` in the address is all time): on `shop-settings`: `customerLevels: { periodMonths: 12 \| 24 \| 36 \| null; vipMinOrders: number; vipMinVolumeMl: number; regularMinOrders: number }` with the existing `expected` check and audit, permission `settings.operational`. `GET /api/admin/customers/level-counts` with the same four values → `{ vip: number; regular: number; others: number }`, permissions `settings.operational` and `customers.read` | M |
| – | A profile's activity shows the email of the person | Built in #951: `actorName: string \| null` on each `audit` entry of `customers/[id]` | S |

## Catalog

| ID | Today | Change | Size |
|---|---|---|---|
| P1 | Readiness exists for one product and does not look at texts or photos | Built in #952: on every product `gaps: ("NAME_EN" \| "DESCRIPTION_FI" \| "DESCRIPTION_EN" \| "PACKAGE" \| "PHOTO" \| "HARVEST" \| "CAPACITY")[]` and `selling: boolean`; on the list `view?: "all" \| "selling" \| "needs_work" \| "archived"`, `seasonId?: string` and `viewCounts: { all: number; selling: number; needsWork: number; archived: number }`. A product that sells without a photo is in Selling and in Needs work | L |
| P2 | `impact.activeOrders` counts closed orders too (#802) | Built in #952: `impact: { openOrders: number; orders: number; harvests: number; plannedDays: number; photos: number; reviews: number }`, also as `detail` of `PRODUCT_IN_USE`; `week: { from: string; to: string; reservedMl: number; leftMl: number }`, seven days from today | S |
| P3 | Creating a product needs a code, slug and two package labels | Built in #952: code and slug are made on the server, with a free name when taken, and sale dates may be left out; the form asks for both labels | M |
| P4 | Photos over 2 MB are refused; no image library | Built in #953: JPEG, PNG and WebP are made smaller in the browser before upload, never SVG or ICO. The server limit stays. iPhone HEIC still needs a test on a device | M |
| P5 | The main photo cannot be removed, not even the only one | Built in #953, on `DELETE media?attachmentId=`, which the screens use: `replacementAttachmentId?: string`: promote, remove and audit in one transaction. The only photo may be removed; the product then needs work | M |
| P6 | A new logo or shop photo is added beside the old one, and removing the old logo clears the new one (#753) | Built in #953: an upload with a `pageKey` always replaces, because every page shows one picture | M |
| P7 | Adding berries to a season is one request each | Built in #954: `POST seasons/[id]/products` takes `{ items: SeasonProductInput[] }` in one transaction, also for one product, and returns the list of new harvests. A refusal names its product in `detail.productId` | M |
| P8 | Reviews filter by one verification type | Built in #955: `verified?: boolean`; each row also carries `order` with `orders.read` | S |
| – | Two people overwrite each other's decision on a review | Built in #1112: `expectedUpdatedAt: string` on every change and deletion of a review; a conflict answers as in S2 | M |
| P9 | The first published theme has nothing to go back to | Built in #956: the first publish records the previous theme as `SUPERSEDED`, version 0. Saving a draft and publishing take `{ lookKey, themeKey }`, the look and theme the person saw; another one in the draft is `409 STALE_VERSION` (#809, #1140). The answer also has `publishedLook` and `beforeRedesign`. `versions[]` also carry `publishedByName: string \| null` | S |
| P10 | Nobody can change the colour a product got when it was created (#941) | Built in #952: `color?: "teal" \| "green" \| "brown" \| "slate" \| "amber" \| "pink" \| "red" \| "blue"` on the product update, with `catalog.product.write`; both colours in the audit entry | S |
| – | An old product or package form overwrites a colleague's change (#726, #812) | Built in #952: every field of both updates is optional, and `expected` holds the loaded values of the changed ones; a conflict answers as in S2 | M |

## Reports, users, audit log, settings, sign-in

| ID | Today | Change | Size |
|---|---|---|---|
| R1 | The day series has totals only | Built for #957: `sales.timeline[].byProduct: { productId: string; volumeMl: number }[]`; `products[]` in `reports/filters` also carry `color` | S |
| R2 | The source filter is a fixed list (#739) | Built for #957: `sources: { key: string; label: string }[]` in `reports/filters` | S |
| U1 | The add-user request carries the first password | Built in #965: the server makes it with `randomPassword()` and returns `{ user, temporaryPassword, temporaryPasswordExpiresAt }` | S |
| U2 | No last seen; counts cover only the current page | Built for #958: `lastSeenAt: string \| null` (M3), `counts: { all: number; active: number; suspended: number }` | M |
| U3 | One request per permission; each signs the person out, and a failure leaves half | Built for #958: `PUT users/[id]/access` with `{ role: Role; permissions: Permission[]; expected: { role: Role; permissions: string[] }; permissionReview? }`, one transaction, keeps `PERMISSION_REVIEW_REQUIRED`. Permission `shop_permissions.assign`, and `shop_users.manage` when the role changes; another role or set than `expected` is `409 STALE_VERSION` | M |
| L1 | Filters by severity and category only | Built for #959: `view: "all" \| "money" \| "permissions" \| "personal"` for list and export, as fixed sets of actions. The severity filter went in #963 | M |
| L2 | Titles come from parts of the action name, so some are wrong (#811) | Built for #959: one exact table of action → words; unknown actions show the code | M |
| L3 | Before and after are read from two name patterns only | Built for #959: read the other stored shapes too (`from/to`, `fromMl/toMl`, `fromCents/toCents`, `changedFields`); names and links for availability and packages; people as `{ value: string; label: string }`; search by order number | M |
| S1 | Settings errors do not name the field; the business ID is free text | Built in #960: field errors as elsewhere; the business ID's form and check digit are checked | S |
| S2 | A conflict says only that something changed | Built in #960, as `detail` because the answer has no `fields`: `{ changedFields: string[]; updatedBy: string \| null; updatedAt: string \| null }`. Seasons, harvests and customers answer the same way since #1118 | M |
| S3 | Payment methods, sources and places save without a version check | Built in #960: `expectedUpdatedAt?: string` per record | M |
| X1 | An expired first password gives the same error as a wrong one | Built for #962: code `TEMPORARY_PASSWORD_EXPIRED`, only after the password was right, so it reveals nothing new | S |
| X2 | A person can sign out this device or all others | Built for #962 on `DELETE /api/auth/session`: `{ scope: "single"; sessionId: string }`, own sessions only | S |

## Removed after the last old screen (#963)

Only the old screens read these, so the answers no longer have them. What is stored stays.

| Answer | Gone |
|---|---|
| Orders | `deliveryOriginSnapshotJson` |
| Reviews | `acknowledgedAt`, `featuredUntil`, `verificationType`; since #1506 also `displayText`, in the customer's profile too |
| Customers | `matchStatus`, `contactConfirmedBy`, `metrics.reliabilityRatePercent` |
| Users | `createdAt` |
| Notifications | `orderId`, `severity`, and the severity filter |
| Reports | `cancelledOrders`, `paymentCount`, `generatedAt`, `formulaVersion`; `deliveryCents` stays in the sales CSV |
| Audit log | `actor`, `actorDisplayName`, `actorEmail`, `category`, `correlationId`, `detailsJson`, `severity`, and the severity filter; the export keeps the fields |
| Payment methods | `merchantDetailsJson`, also in the request |
| Theme versions | `publishedBy` |
| Availability plan | `seasonNameFi`, `seasonNameEn` of each harvest |

## Where the design gives way to the code

The pictures show the idea; these rules win. Fix the picture's behaviour when you build it.

| Screen | The picture | Build this |
|---|---|---|
| Cancel an order | "Customer cancelled" for a new order | A new order offers *Decline* or *Shop cancelled* (`src/domain/order-transitions.ts`). An order on its way has no shop cancel |
| Change price | No reason | A reason is required when the price changes |
| Needs you now | New orders from the first minute; three reasons | Show new orders at once and turn them yellow after 15 minutes; keep every reason in `src/domain/order-triage.ts` |
| Take payment | Always MobilePay, Cash, Card | Only the methods that are turned on (#926) |
| Refund | Shown to everybody | Only with `orders.refund`; Staff do not have it (Q4) |
| Confirm with one click | Nothing about contact | Ask how the customer was contacted before Confirm, and never record a call nobody made (#925) |
| Delivery "by 20.00" | A delivery time | Drop it; only pickup has a time |
| Phone menu | An arrow to the right on every module; no way to Change password or View storefront | Modules with sub-items keep the arrow down that opens them; three dots beside Sign out open the rest of the account menu (#989) |
| Money today | Reads as money taken today | Keep "Orders for today"; its link opens the payments report for today, which counts the money taken (#929) |
| Join two profiles | No conflict in address or consent | Add the step for `CUSTOMER_MERGE_REVIEW_REQUIRED` |
| Shown as "Aino L." | A shortened name | The shop shows the full name today; shortening is decision 1 |
| Pausing a season | Always stops new orders | True with the switch on or off (#757). Only completing differs: it stops orders with `SHARED_SEASONS_ENFORCED` alone, and the page says so |
| A season's berries | A table while the season runs, a timeline before | The timeline in every state, with the state under each name (#954) |
| Banner, How it works, About us photos, browser icon | They appear in the shop | The shop does not show them today. Only the logo is offered until it does (#953) |
| User panel | No way to give a new first password | Keep today's reset; sign-in tells people to ask for it |
| You have been signed out | A close button; the page behind can be read | It cannot be closed and the page is blurred, because it can show customers and nobody is signed in (#962) |
| Audit export | Always there | Admin only; hide it from others |
| Notifications | Only order number and customer on a computer | The berry and litres too, as on the phone and in the issue. "Open and confirm" only while the order is new and with `orders.transition` (#961) |
| Search everything | Customers, orders, reviews; a phone only | Products and pages too. On a computer it is a panel over the page (#961) |
| Settings | Business, contact, orders | Keep the sections the design left out: storefront visibility and the automation run. Built in #960, but "Run automation" stays on the dashboard: Staff use it and cannot open Settings. Customer levels wait for C7 |
| A product before it sells | Five checks; English visitors see the Finnish text | Six checks, because litres are a step of their own. The shop shows no text when the English is missing. Texts and a photo are advice and never block saving (#952) |
