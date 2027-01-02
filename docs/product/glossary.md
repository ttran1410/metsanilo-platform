---
status: current
area: product
code:
  - src/db/schema.ts
  - src/domain/order-transitions.ts
  - src/domain/availability-resolver.ts
  - src/domain/reports.ts
  - src/domain/errors.ts
  - src/app/api/response.ts
  - src/lib/permissions.ts
  - src/domain/storefront-looks.ts
  - src/domain/season-setup.ts
  - src/domain/page-visits.ts
last_verified: 2027-01-02
---

# Glossary

One meaning per word, for business, technical and test talk. Definitions match current code; stored names are in backticks.

| Section | Use it for |
|---|---|
| [Words that are easy to mix up](#words-that-are-easy-to-mix-up) | Avoiding misunderstandings |
| [Business terms](#business-terms) | Orders, berries, customers, money |
| [Statuses](#statuses) | What the screen says and what the code stores |
| [Screen words](#screen-words) | UI and UX talk |
| [Technical and API terms](#technical-and-api-terms) | Requests, versions, permissions |
| [Error codes](#error-codes) | What a refusal means |
| [Test terms](#test-terms) | Plans, levels, results |

## Words that are easy to mix up

| Say | Not | Because |
|---|---|---|
| **Season** for the shop-wide period, **harvest** for one product's dates in it | "season" for both | In code and API, `seasonId` on orders and days is the **harvest** ID. The season's ID is `sharedSeasonId`. A harvest is also called harvest season or assignment (`assignmentId`) |
| **Closed** (or frozen) for a day staff closed, **full** for a day without litres | "sold out" for both | A closed day answers `DATE_CLOSED`, a full day `SOLD_OUT` |
| **Reserved**, **ordered**, **fulfilled** litres | "sold" | Reserved: held on a day. Ordered: all orders that were not cancelled, rejected or no-show. Fulfilled: handed over |
| **Fulfillment date** for the handover day | "order date" | Reports use the fulfillment date, not the day the order was made. The [Visits report](reports-and-dashboard.md#visits-1253) is the exception |
| **Cancel** an order, **archive** it, **delete** it | "remove" | Cancel ends it and gives litres back. Archive only hides a closed order. Delete erases it |
| **Pause** a harvest or season, **freeze** a day, **pause the web shop** | "close" or "stop" | Three different actions with different rights |
| **Payment status** and **order status** | "status" | An order can be Delivered and unpaid |
| **Refund** for money given back | "negative payment" | Refunds are their own records; after the handover they never reopen a balance |
| **Take this order anyway** for one order on a closed day, **cutoff override** for one day | "override" | Different permissions and effects |
| **Opening hours** for the text customers read, **answer hours** for when staff answer the chat | "hours" for both | Opening hours are free text in Shop details. Only answer hours are counted |
| **The switch** for `SHARED_SEASONS_ENFORCED` | "the feature" | Off: product sale dates control sales. On: active seasons and harvests do |

## Business terms

| Term | Definition |
| --- | --- |
| Shop | The single configured tenant (`shops` row, `env().SHOP_ID`). |
| Business date | A `YYYY-MM-DD` date in the shop timezone (`shops.timezone`). |
| Product | A berry type sold by the shop (`products`), with an availability window `availableFrom`–`availableThrough`. |
| Package | A fixed purchasable amount of a product (`packages.volumeMl`, `priceCents`), e.g. 2 L, 5 L, 10 L. One active package per product is the default. |
| Quantity | Whole number of packages, 1–100. Only the 10 L (10000 ml) package allows quantity > 1. |
| Selling period | A run of a harvest's days with litres (#1248). Fewer than 7 days without litres do not end it, and closed or full days still belong to it. A harvest sold again later in the season has several; it is still one harvest. |
| Harvest season | Dated window for one product (`harvest_seasons`), status `UPCOMING`, `ACTIVE`, `PAUSED`, or `COMPLETED`; optional `targetVolumeMl` goal that does not limit capacity. Its `id` is the assignment ID that orders and availability rows store as `seasonId`. |
| Shared season | Shop-wide named period (`seasons`) with the same statuses and a separate `archivedAt`. A harvest season joins one through `sharedSeasonId`, at most once per product. Lifecycle rules live in `src/domain/shared-seasons.ts` (#478); staff routes are under `/api/admin/seasons` (#479). |
| Reporting assignment | Reviewed reporting credit for an order (`orders.reportingAssignmentId`), a harvest season of the same shop and product. Never changes `seasonId` or capacity. Set by staff review ([orders](orders.md), #486). |
| Availability row | Capacity for one product on one business date, optionally tied to a season (`availability`). |
| Legacy row | An availability row with `seasonId = null`. Used only when no season covers the date. |
| Capacity | Maximum millilitres accepted for a product/date (`capacityMl`). |
| Reserved | Millilitres held by orders (`reservedMl`). |
| Remaining | `capacityMl − reservedMl`. |
| Manual sold-out | Staff lock that stops orders for a date without changing capacity (`manualSoldOut`, reason required). |
| Product-window closure | Sold-out set by shrinking a product window, marked by `closedByProductWindow`; only these dates reopen automatically when the window covers them again. |
| Same-day cutoff | Shop time after which today's date stops accepting orders (`sameDayCutoffEnabled`, `sameDayCutoffTime`). |
| Cutoff override | Per-row `OPEN` (ignore cutoff) or `CLOSED`/null (follow cutoff). |
| Order | A reservation of one package × quantity for one fulfillment date and method (`orders`). |
| Public reference | Customer-facing order number (`publicReference`); historical orders start with `H-`. |
| Fulfillment method | `PICKUP` or `DELIVERY`. |
| Fulfillment date | Business date the order is handed over (`fulfillmentDate`). |
| Order snapshot | Customer, product, package, price, and location facts copied onto the order at creation. |
| Private link | An address with a secret that opens one order's page without an account, at most one per order (`order_links`; [orders](orders.md#the-customers-private-link-srcdomainorder-linksts-1217)). |
| Order source | Channel the order came from (`orderSource`): defaults `WEBSITE`, `SMS`, `WHATSAPP`, `FACEBOOK`, `PHONE`, `OTHER`; `WEBSITE` is the core source every shop always has. `MANUAL` and `HISTORICAL` are kinds of order entry, not sources. |
| Item subtotal | Package price × quantity, or an agreed price (`itemSubtotalCents`). |
| Delivery fee | Fee for a delivery order (`deliveryFeeCents`); `null` means pending. Pickup orders store `0`. |
| Final total | Item subtotal + delivery fee (`finalTotalCents`); `null` while the fee is pending. |
| Payment / refund | Rows in `order_payments` with `kind` `PAYMENT` or `REFUND`, positive cents. |
| Refund window | Shop setting `refundWindowDays` (Off, 1, 3 or 7 days): refunds of completed orders need no override until the end of day N in the shop's time zone after `completedAt`; later a late refund needs `orders.refund.override`. Orders that ended without a handover have no window ([orders](orders.md#payments-and-refunds)). |
| Outstanding | Final total (or subtotal while fee pending) minus payments, floored at zero. Extra money returned before the handover lowers the payments; later refunds do not recreate debt. |
| Extra money, "to return" | What a customer paid above the final total, after the order got smaller or cheaper (`toReturnCents`, #600). |
| Owed | Payment status `UNPAID` on an order that did not end without a handover (`isOrderOwed`). Cancelled, declined, rejected and no-show orders are never owed; admin shows **Nothing owed**. |
| Closed order | Status in `CLOSED_ORDER_STATUSES`: `PICKED_UP`, `DELIVERED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`, `CUSTOMER_DECLINED`, `REFUNDED`. |
| Fulfilled | Handed over: status `PICKED_UP`, `DELIVERED` or `REFUNDED` (`FULFILLED_STATUSES`). |
| Sales, spend, revenue | Order totals less refunds, except returned [extra money](orders.md#payments-and-refunds); a `REFUNDED` order adds 0 (`orderRevenueCentsSql`, [ADR-0022](../decisions/0022-refunded-orders-in-totals.md)). |
| Archived | Closed order hidden from the open workflow (`archived`); still counted in totals. |
| Historical order | Completed order entered after the fact (`historicalEntry = true`); reserves no capacity. |
| Test order | An order that an admin makes to try the shop (`isTest`). Marked **TEST**, it takes no litres and counts nowhere ([orders](orders.md#test-orders)). Not the same as the made-up data of a [test](#test-terms). |
| External order | Staff-entered order through `/api/admin/orders/external` (phone, SMS, etc.). |
| Triage | Order-list "Needs attention" queue ranked by reasons (`src/domain/order-triage.ts`). |
| Identity review | A website order that waits for staff to say who the customer is, because its contact details belong to a customer with another name or to several (`order_customer_identity_reviews`; [orders](orders.md#customer-identity-review)). |
| Customer question | What staff answer when an order's details point to somebody else: before they save their own order or an edit of it, or before they confirm a website one. **Who is ordering?** ([orders](orders.md#who-is-ordering-srcdomainorder-customerts-1176)). |
| Customer profile | Deduplicated customer record (`customers`), separate from order snapshots. |
| Second name | Another person who orders as the same customer, such as a partner with the same phone number. **Also orders** on screen. For staff only ([customers](customers.md#second-names-srcdomaincustomer-second-namests-1175)). |
| Customer level | VIP, regular or none, worked out from handed-over orders by the shop's rule. For staff only ([customers](customers.md#customer-levels-srcdomaincustomer-levelsts-951)). |
| Place in line | One person's wish for litres of a full day, or of any new day of one harvest (#1209): berry, size, quantity, day or harvest, name, number and language (`waiting_list_entries`). It has no customer, and its turn is worked out on reading ([waiting list](waiting-list.md)). |
| Answer hours | The days of the week and the times from and to when staff answer the website chat, set in Settings, Website chat. |
| Late | A customer who has waited 2 answer hours for a reply ([inbox](inbox.md#waiting-too-long-1438)). |
| Picker | A person who picks berries with the shop's team and may sell the berries that pass the quality check to the shop (`pickers`). Never a user and never a customer, even when the same person is both ([pickers](pickers.md)). Statuses: New, Called, In the team, Not now. |
| Quality level | Clean (Puhdistetut) or Needs cleaning (Puhdistamattomat): how the shop judges a picker's berries. Spoiled berries are not bought. What each means is written in Settings, Picker prices ([pickers](pickers.md#picker-prices-1188)). |
| Usual picker price | What the shop usually pays a picker for one litre of a berry at each quality level, in Settings (`picker_prices`, #1188). Only the starting value of a trip ([pickers](pickers.md#picker-prices-1188)). |
| Trip | A planned day of picking for one berry, with a meeting place, places and its own copy of the usual prices for the two quality levels (`picking_trips`, #1189). People in the team answer Coming or Can't come; a changed day, time, place or lower price asks them again ([pickers](pickers.md#trips-1189)). |
| Purchase | Berries the shop buys from one picker after the quality check: litres and price for each level, kept with the price of that day and a number such as `2027-014` (`berry_purchases`, #1191). To pay, Paid or Cancelled ([pickers](pickers.md#litres-and-payments-1191)). Not an order. |
| Possible duplicate | A profile that shares a phone, email or Facebook profile with another one that staff did not decide to keep apart (`customer_distinct_pairs`). |
| Identity key | Hashed normalized phone, email, or Facebook ID that resolves to one customer (`customer_identity_keys`). |
| Marketing consent | Opt-in status `NOT_CONSENTED`, `CONSENTED`, `REVOKED` with source and actor. |
| Contact confirmation | Staff record that contact details were verified; expires after 12 months. |
| Retention hold | Date until which a customer cannot be anonymized, by staff or by a retention run. |
| Data end | The last day a customer's personal data is kept, worked out from orders, messages, the day the profile was added, a contact confirmation and a hold ([retention](customers.md#retention-and-anonymization)). |
| Anonymization | Irreversible replacement of a customer's personal data on the profile and its reviews. |
| Verified buyer | Review backed by a linked order or customer; `verificationType` `DIGITAL_ORDER`, `HISTORICAL_MATCH`, `STAFF_MANUAL`, or `UNVERIFIED`. |
| Rating rollup | Shop-level approved-review average and count (`shops.ratingAvg`, `reviewCount`). |
| Permission override | Per-user grant or revocation stored in `user_permissions`. |
| Audit entry | Append-only record of actor, action, entity, details (`audit_entries`). |
| Automation run | Operator-started job that moves today's confirmed orders to picking, except those whose customer asked to cancel, and creates reminders. |
| Opening | One time a shop page is opened and counted. The totals are openings, not people ([visit counts](overview.md#visit-counts-1252)). |
| Web shop reservation | An order that the customer made in the web shop. An order that staff add is not one, also with the source Website. |
| Look | The layout, fonts and shapes of the shop, one folder each: `classic`, called "The shop before the redesign", and `sato`. |
| Unfinished look | A look that staff can try but not publish. |
| Theme | The colours of a look. Each look has its own. |
| Try-out | A look that staff see in the shop before it is published. Customers do not see it. |
| Season over | The last season has ended and none goes on or is planned. The seasons and dates that staff set decide it, never the calendar year. |
| Theme version | Draft or published look and theme, always together (`storefront_theme_versions`). |

## Statuses

| Order status | On screen | Button that sets it | Litres |
|---|---|---|---|
| `NEW` | New | — | Held |
| `CONFIRMED` | Confirmed | Confirm | Held |
| `PICKING` | Picking | Start Picking | Held |
| `READY` | Ready | Mark Ready | Held |
| `OUT_FOR_DELIVERY` | On its way | Send out | Held |
| `PICKED_UP` | Picked up | Hand over | Stay used |
| `DELIVERED` | Delivered | Mark delivered | Stay used |
| `CUSTOMER_DECLINED` | Customer declined | Cancel → Decline order | Given back |
| `CANCELLED` | Cancelled | Cancel → Cancel order | Given back |
| `CANCELLED_BY_CUSTOMER` | Customer-cancelled | Cancel → Mark customer-cancelled | Given back |
| `REJECTED` | Rejected | Cancel → Reject order | Given back |
| `NO_SHOW` | No-show | Cancel → Mark no-show | Given back |
| `REFUNDED` | Refunded | Return money, in full | Stay used |

| Other status | Values |
|---|---|
| Payment | `PENDING_FEE` (total not known), `UNPAID` (also partly paid), `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED` |
| Season, harvest | `UPCOMING`, `ACTIVE`, `PAUSED`, `COMPLETED`; archived is separate |
| With season | The less open of the harvest's and its season's status (`effectiveStatus`) |
| Sale state | On sale, or the first step that stops orders: Not started, Paused, No litres planned, Full or closed, Staff orders only, and [more](availability.md#sale-state-of-a-harvest-srcdomainharvest-sale-statets-820); Ready when only the season's start is missing; Ended, Completed, Archived |
| Out of season | No harvest of the product that is not over has been started together with its season. With the switch off, a product on its own sale dates is in season too. Each product either stays in the shop then or [hides until its next harvest](catalog-and-media.md#out-of-season-ishiddenoffseason-srcdomainproduct-salests-1066) |
| Product group | In season, Paused, Upcoming, No harvest planned, Archived |
| Review | `PENDING`, `PENDING_CONFIRMATION`, `APPROVED`, `REJECTED`, `HIDDEN`, `ARCHIVED` |
| Theme | `DRAFT`, `PUBLISHED`, `SUPERSEDED`, `DISCARDED` |

## Screen words

| Word | Meaning |
| --- | --- |
| Storefront | The public shop in Finnish and English (`/fi`, `/en`). |
| Admin portal | The staff side (`/admin`), in English. |
| Receipt | The page after an order, with the `R-` reference. |
| Queue view | A ready-made order filter: the tabs Today, To confirm, In progress, Ready, Unpaid and All orders, plus Needs attention and Customer to choose under More. |
| Needs attention | Orders with a [triage](#business-terms) reason, for example New for 15 minutes or more. |
| Plan capacity | Set litres for many days: check first, then apply. |
| Close, reopen a day | Set or clear the manual sold-out lock of a day; also called freeze. |
| Needs work | View of products that lack something: a package, harvest, litres, text or photo. |
| Review orders | The page that links orders to seasons for reports. |
| View-only notice | Text on a form that names the permission the user lacks. |
| Empty, loading, error state | What a screen shows without data, before data, and after a failed load. A failed load never shows as zero. |

## Technical and API terms

| Term | Meaning |
| --- | --- |
| Public API, admin API | `/api/public/*` needs no sign-in. `/api/admin/*` needs a session and a permission. |
| Session | A signed-in browser or script, held by a cookie. Ends after 60 idle minutes or 8 hours. |
| Role, permission | A role gives default permissions; an override adds or removes one for one user. |
| Optimistic locking | `version` goes up on every change. The caller sends the one it read as `expectedVersion`; an old one is refused. |
| Idempotency key | ID the caller gives an order request, so a retry never makes a second order. |
| Transaction | Changes that save together or not at all, with their audit entry. |
| Correlation ID | ID in every response, to find the request in the logs. |
| Field errors | `fieldErrors`: one message per wrong input field. |
| Reason | `detail.reason`: why a general code such as `DATE_CLOSED` was given. |
| Domain | `src/domain`: the business rules, separate from screens and routes. |
| Migration | A versioned change of the database structure. |
| Seed | Script that creates the shop, the first admin and the first product. |
| ADR | A recorded decision, in `docs/decisions`. |

## Error codes

| Status | Meaning |
|---|---|
| `400` | Rare. Mainly deleting a paid order (`PAYMENT_EXISTS`) and archiving an open one (`INVALID_TRANSITION`); other wrong input is `422` |
| `401` | Not signed in |
| `403` | Signed in, not allowed |
| `404` | Not found, or not in this shop |
| `409` | Valid request, but a rule or a newer change stops it |
| `410` | The private link has ended |
| `413`, `422` | Too large; wrong input |
| `429` | Too many requests from one connection. Try again later |
| `500` | A bug. Always report it |

| Area | Codes |
|---|---|
| Any | `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION_ERROR`, `PAYLOAD_TOO_LARGE`, `TOO_MANY_REQUESTS` (a [request limit](../architecture/system.md#request-limits)), `STALE_VERSION` (changed since you read it), `CONFLICT` (already exists or in use), `INTERNAL_ERROR` |
| New order | `NOT_AVAILABLE` (product or package not for sale, or, for a customer's order, the product is not on the reservation page), `SHOP_PAUSED` (a customer's order while the web shop is paused), `DATE_CLOSED`, `SOLD_OUT` (no litres), `CAPACITY_CHANGED` (too few litres), `SAME_DAY_CUTOFF`, `INVALID_QUANTITY`, `PACKAGE_CHANGED` (the size has another price or other litres than the page or the staff form showed), `IDEMPOTENCY_CONFLICT` (same key, other data) |
| Order change | `INVALID_TRANSITION`, `CONTACT_REQUIRED` (confirm, or keep an order the customer asked to cancel, without how the customer was contacted), `CANCEL_REQUEST_CLOSED` (the customer can no longer ask to cancel, or no request waits), `ORDER_LOCKED` (closed order), `TEST_ORDER` (a test order gets no customer and no review), `INVALID_ORDER`, `SEASON_MISMATCH` (day or product outside the order's harvest), `PACKAGE_CHANGED` (changed berries) |
| Money | `DELIVERY_FEE_PENDING`, `PAYMENT_EXCEEDS_TOTAL`, `MONEY_TO_RETURN`, `PAYMENT_METHOD_DISABLED`, `PAYMENT_EXISTS` (cannot delete: the order was paid), `PAYMENT_DUE` (cannot archive), `REFUND_EXCEEDS_PAID`, `REFUND_WINDOW_CLOSED`, `IDEMPOTENCY_CONFLICT` (same retry key, other amount or method) |
| Capacity | `BELOW_RESERVED`, `HISTORICAL_DATE` (past day), `OUTSIDE_PRODUCT_WINDOW`, `PLANNING_BLOCKED`, `AMBIGUOUS_AVAILABILITY`, `NO_AVAILABILITY` (the new day has no row) |
| Season, harvest | `SEASON_WINDOW_CONFLICT` (dates overlap), `SEASON_OUTSIDE_PARENT`, `SEASON_ASSIGNMENT_EXISTS`, `SEASON_REQUIRED`, `SEASON_IN_USE`, `SEASON_HAS_UNFINISHED_ORDERS`, `SEASON_NOT_COMPLETED`, `SEASON_WINDOWS_OPEN`, `SEASON_ARCHIVED`, `IDEMPOTENCY_CONFLICT` (same form ID, other season details) |
| Product | `DUPLICATE_PRODUCT`, `PRODUCT_IN_USE`, `PRODUCT_WINDOW_CONFLICT`, `PRODUCT_DATES_MANAGED` (harvests set the dates), `DEFAULT_PACKAGE_REQUIRED`, `PACKAGE_IN_USE`, `MEDIA_LIMIT`, `PRIMARY_MEDIA_REQUIRED` |
| Customer, review | `CUSTOMER_ALREADY_EXISTS`, `CUSTOMER_IDENTITY_AMBIGUOUS`, `CUSTOMER_IDENTITY_PENDING`, `CUSTOMER_MERGE_REVIEW_REQUIRED`, `CONFLICT_REVIEW` (records do not match), `CUSTOMER_RETENTION_HOLD_ACTIVE` and `CUSTOMER_HAS_OPEN_ORDERS` (cannot anonymize yet), `IDENTITY_REVIEW_NOT_PENDING`, `IDENTITY_REVIEW_BUSY`, `STALE_CONSENT`, `ORDER_NOT_HANDED_OVER` and `ORDER_ALREADY_REVIEWED` (the order cannot verify this review), `REVIEW_BUYER_CHANGED` (another order, or none, is found now) |
| Picker | `PICKER_PHONE_TAKEN` (another picker has the number; `detail.pickerId`), `PICKER_HAS_UNPAID` (cannot delete yet), `TRIP_HAS_PURCHASES` (only its places can change) |
| Purchase | `TRIP_NOT_YET`, `PURCHASE_EXISTS`, `PURCHASE_PAID`, `PURCHASE_CANCELLED`, `PRICE_MISSING`, `NO_PURCHASES` (nothing to download) |
| Private link | `ORDER_LINK_NOT_FOUND`, `ORDER_LINK_ENDED`, `ORDER_LINK_REVIEW_SENT`, `ORDER_PAGE_OFF`, `REVIEWS_HIDDEN`, `ORDER_REFUNDED`, `CUSTOMER_ERASED` |
| Website chat | `CHAT_OFF` (`409`: staff turned the chat, or messages to staff, off in Settings, Website chat), `CONVERSATION_ENDED` (`404`: this browser has no conversation with staff any more), `CONVERSATION_OPEN` (`409`: it has one already) |
| Users | `PERMISSION_REVIEW_REQUIRED`; reason `PASSWORD_CHANGE_REQUIRED` |

Reasons with `DATE_CLOSED`: `SEASON_NOT_ACTIVE`, `ASSIGNMENT_NOT_ACTIVE` (harvest), `NO_ASSIGNMENT` (no harvest, switch on), `ARCHIVED` (harvest or season), `MISSING_PARENT` (harvest without a season), `NO_LEGACY_AVAILABILITY`, `CLOSED_AT_CUTOVER`. With `SEASON_MISMATCH`: `DIFFERENT_ASSIGNMENT`, `AMBIGUOUS_ASSIGNMENT`.

## Test terms

| Term | Meaning |
| --- | --- |
| Functional, integration, end-to-end test | One module; the link between modules; a whole flow. See the [test guide](../testing/README.md#the-three-levels). |
| Smoke test | The shortest run that shows the shop can sell. |
| Regression test | Fails on the old code, passes after the fix. |
| Case, flow, run | One check; many steps with one goal; one dated execution of a plan. |
| Precondition | Users and data that must exist first. |
| `PASS`, `PASS (partial)`, `FAIL`, `BLOCKED`, `NOT RUN` | Results in the run log. Partial must say what was not checked. |
| Throwaway database | A new database file for one run, deleted afterwards. |
| Known issue | A failure that already has an issue number. |
