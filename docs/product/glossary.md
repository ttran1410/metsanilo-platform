---
status: current
area: product
code:
  - src/db/schema.ts
  - src/domain/order-transitions.ts
  - src/domain/availability-resolver.ts
  - src/domain/reports.ts
last_verified: 2026-12-23
---

# Glossary

Terms used in code, UI, and these docs. Definitions match current code; stored column names are in backticks.

| Term | Definition |
| --- | --- |
| Shop | The single configured tenant (`shops` row, `env().SHOP_ID`). |
| Business date | A `YYYY-MM-DD` date in the shop timezone (`shops.timezone`). |
| Product | A berry type sold by the shop (`products`), with an availability window `availableFrom`–`availableThrough`. |
| Package | A fixed purchasable amount of a product (`packages.volumeMl`, `priceCents`), e.g. 2 L, 5 L, 10 L. One active package per product is the default. |
| Quantity | Whole number of packages, 1–100. Only the 10 L (10000 ml) package allows quantity > 1. |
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
| Order source | Channel the order came from (`orderSource`): defaults `WEBSITE`, `SMS`, `WHATSAPP`, `FACEBOOK`, `PHONE`, `OTHER`; `WEBSITE` is the core source every shop always has. `MANUAL` and `HISTORICAL` are kinds of order entry, not sources. |
| Item subtotal | Package price × quantity, or an agreed price (`itemSubtotalCents`). |
| Delivery fee | Fee for a delivery order (`deliveryFeeCents`); `null` means pending. Pickup orders store `0`. |
| Final total | Item subtotal + delivery fee (`finalTotalCents`); `null` while the fee is pending. |
| Payment / refund | Rows in `order_payments` with `kind` `PAYMENT` or `REFUND`, positive cents. |
| Refund window | Shop setting `refundWindowDays` (Off, 1, 3 or 7 days): refunds need no override until the end of day N in Helsinki time after `completedAt`; later a late refund needs `orders.refund.override` ([orders](orders.md#payments-and-refunds)). |
| Outstanding | Final total (or subtotal while fee pending) minus payments, floored at zero. Refunds do not recreate debt. |
| Closed order | Status in `CLOSED_ORDER_STATUSES`: `PICKED_UP`, `DELIVERED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`, `CUSTOMER_DECLINED`, `REFUNDED`. |
| Fulfilled | Status `PICKED_UP` or `DELIVERED` (`FULFILLED_STATUSES`). |
| Archived | Closed order hidden from the open workflow (`archived`); still counted in totals. |
| Historical order | Completed order entered after the fact (`historicalEntry = true`); reserves no capacity. |
| External order | Staff-entered order through `/api/admin/orders/external` (phone, SMS, etc.). |
| Triage | Order-list "Needs attention" queue ranked by reasons (`src/domain/order-triage.ts`). |
| Identity review | Pending decision linking an order to a customer profile when contact details match ambiguously (`order_customer_identity_reviews`). |
| Customer profile | Deduplicated customer record (`customers`), separate from order snapshots. |
| Identity key | Hashed normalized phone, email, or Facebook ID that resolves to one customer (`customer_identity_keys`). |
| Marketing consent | Opt-in status `NOT_CONSENTED`, `CONSENTED`, `REVOKED` with source and actor. |
| Contact confirmation | Staff record that contact details were verified; expires after 12 months. |
| Retention hold | Date until which a customer is excluded from retention anonymization. |
| Anonymization | Irreversible replacement of a customer's personal data. |
| Verified buyer | Review backed by a linked order or customer; `verificationType` `DIGITAL_ORDER`, `HISTORICAL_MATCH`, `STAFF_MANUAL`, or `UNVERIFIED`. |
| Rating rollup | Shop-level approved-review average and count (`shops.ratingAvg`, `reviewCount`). |
| Permission override | Per-user grant or revocation stored in `user_permissions`. |
| Audit entry | Append-only record of actor, action, entity, details (`audit_entries`). |
| Automation run | Operator-started job that moves today's confirmed orders to picking and creates reminders. |
| Theme version | Draft or published storefront theme (`storefront_theme_versions`). |
