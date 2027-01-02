---
status: current
area: reports
code:
  - src/domain/reports.ts
  - src/domain/visits-report.ts
  - src/domain/visit-names.ts
  - src/domain/daily-stock.ts
  - src/domain/season-reporting.ts
  - src/domain/dashboard.ts
  - src/domain/order-triage.ts
  - src/app/api/admin/reports
  - src/app/api/admin/dashboard/route.ts
  - src/app/api/admin/navigation-summary/route.ts
  - src/app/admin/reports
  - src/app/admin/dashboard
last_verified: 2027-01-02
---

# Reports and dashboard

Reports give period figures for sales, capacity, payments, and customers from existing order and availability data, and for visits from the [visit counts](overview.md#visit-counts-1252). Visits shares the permission of Sales; each other report has its own. The dashboard (`/admin`) is the daily operations view: today's work, money, capacity, and items needing attention, with each figure shown only to users allowed to see it.

## Reports (`GET /api/admin/reports/{report}`)

| Report | Permission | Contents |
| --- | --- | --- |
| `sales` | `reports.sales.read` | Fulfilled orders, litres, sales, average order value, timeline (each entry also by product), product/method/source mix, prior-period comparison |
| `capacity` | `reports.capacity.read` | Per date × product configured/reserved/remaining ml, manual sold-out, utilization, prior-period comparison |
| `payments` | `reports.payments.read` | Recorded payments, refunds, net cash, number of refunds, the same by payment method, event list |
| `customers` | `reports.customers.read` | Fulfilled linked customers, repeat customers and rate, unlinked order count; with `customers.read` also each customer's name (#1533) |
| `visits` | `reports.sales.read` | Page openings beside web shop reservations ([Visits](#visits-1253)) |

Rules (`src/domain/reports.ts`) for Sales, Capacity, Payments and Customers; Visits has [its own](#visits-1253):
- Sales and customers: orders are selected by `orders.fulfillmentDate` in `[from, to]`, optional product, method, source, and outcome filters. Grouping by `day`, `week` (ISO Monday), or `month` uses the fulfillment date.
- A season (`sharedSeasonId`, #488) replaces the dates. The report then covers exactly the orders that [count towards the season](#season-figures-srcdomainseason-reportingts-488), whatever their date, with no prior-period comparison. Capacity covers the days planned in the season's harvest seasons, inside each one's dates. `meta.season` names it, `meta.from`/`to` are its dates, and the CSV file name says `season`. A season the shop does not have is `NOT_FOUND`. The other filters still apply.
- `GET /api/admin/reports/filters` returns the products (with their colour), the seasons and the order sources to choose from, to any report permission. Archived seasons are included. The sources are the shop's own, turned off ones included, then any that only old orders carry; a shop without its own list has the defaults (#739).
- "Fulfilled" = handed over: status `PICKED_UP`, `DELIVERED` or `REFUNDED`. Sales per order = `finalTotalCents`, or `itemSubtotalCents` while the fee is pending, less its refunds (returned extra money takes nothing off, #600); 0 for `REFUNDED` ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)). The delivery fee counts only up to the sales left after refunds.
- Payments and refunds by dates count on the shop day they were recorded (`order_payments.recordedAt`), whatever day their order is for ([ADR-0023](../decisions/0023-payments-on-the-day-recorded.md), #929). A past order's payment has the time of its handover. A season report has every payment of the season's orders. The other filters, outcome included (#774), choose by the order. They use the order's current status, so `outcome=PICKED_UP` leaves out an order that was refunded in full.
- Unlinked orders (no customer) share one bucket and are excluded from repeat-customer metrics.
- Each response carries only its own section and comparison; prior period = the same number of days immediately before.
- [Test orders](orders.md#test-orders) are in no report, season figure, dashboard or menu number.
- Archived orders are included. Report product filter lists every product (including inactive) without needing catalog access.
- CSV exports include readable English column headers, including for empty reports. Volumes are litres (`7.5`), money is euros with two decimals (`12.50`), and the capacity file names the berry (#1533). No file has a customer's name or contact details; the customers file keeps the customer's key. Text cells use `csvTextCell` formula neutralization and quote escaping. Numeric cells retain quoted numeric values.
- Reports use only records the system stores. Profit, expenses, picker cost, and VAT are never derived from notes or current prices; they are not built (see [backlog](../roadmap/backlog.md)).
- Capacity has one row per date and product (`src/domain/daily-stock.ts`, #755), the same figures as the dashboard. A date can hold an old row without a harvest next to the harvest's own row. The harvest's row then sets the configured litres, and the old row adds only the litres its orders still hold: an old row of 100 L with 30 L reserved plus a harvest row of 70 L is 100 L configured, 30 L reserved, 70 L remaining. Without a harvest row, the old row's capacity counts.
- From today on, remaining litres are what a customer can still order, by the rule checkout uses: 0 for a day that is sold out or closed, a paused harvest or season, or an inactive product; with the season switch off also outside the product's sale dates, and with it on also for an old row or a harvest or season that is not active. The [availability page](availability.md#availability-page-adminavailability-950) counts them by the same rule (`customerSaleRow`, #1238). On a day it shows as Closed because customers cannot order it, its week counts only the reserved litres as capacity, while the report keeps the planned litres. The [same-day cutoff](availability.md#same-day-cutoff) does not lower them (#847): after it, today's litres still show although customers can no longer order them, because staff can still sell them with a date override. Before today they are the litres left unsold. A season report covers its own harvests' rows only, so commitments on old rows show in the report by dates.
- Capacity reports show the final configured capacity per date; the plan as it looked earlier cannot be reconstructed.

### Visits (#1253)

Openings of shop pages ([what is counted](overview.md#visit-counts-1252)) beside the web shop reservations of the same days (`src/domain/visits-report.ts`). Nothing connects a reservation with an opening or a source.

| Rule | Behavior |
| --- | --- |
| Shows | Page openings, reservation page openings, web shop reservations, reservations per 100 openings; openings by day, week or month; by berry (reservation page openings and reservations); by source (arrivals from outside the shop, so without `INSIDE`); by page |
| Web shop reservation | An order whose `order.created` history entry has the actor `public`. The order source is not used, because staff can also choose Website. Orders from the website chat (`orders.entry_point` = `CHAT`, #1210) are left out, because nobody opened the reservation page for them. Cancelled and archived orders count; deleted orders do not |
| Day | The shop day the reservation was **made**. The other reports use the pickup or delivery day, or the day money was recorded |
| Choices | The period or a season, and the step. The other filters have no effect |
| Season | Its start to end dates, not the season's orders. No comparison |
| Whole period | Counting was on before its first day and was not turned on or off during it. Read from the history of Count visits in Settings (`shop.settings_updated`) |
| Reservations per 100 openings | Reservations ÷ reservation page openings. `null`, shown as "–", when the period is not whole or the reservation page was not opened |
| Comparison | Openings, reservation page openings and reservations against the same number of days before, only when both periods are whole |
| Deleted berry | Its numbers show as "Deleted berry" |
| CSV | One row for each day, week or month with an opening or a reservation; columns for pages, sources and berries; text cells use `csvTextCell` |
| No openings | The screen says so, also when there are reservations, and Export CSV is off. With counting off it says "Visits are not counted" and links to Settings, Storefront for a person who may open it |

### Screen (`/admin/reports`, #957)

The page opens with any one report permission and shows only the reports a person may read, with the first of them when the address names another.

- **Address** (`src/app/admin/reports/url-state.ts`, #759): it holds the report, the season or the dates, and the filters, so a reload, a bookmark and the CSV export use the same selection. If a link has both a season and dates, the season wins. A day that does not exist counts as left out. Without a period the page shows the last seven days. Back and Forward step through the choices.
- **Period**: the last 7 or 30 days, two days, or a season, chosen in a dialog that changes nothing until **Show report**. Berry, handover and source apply at once. A phone has one button and one dialog for all of them. Capacity has no handover or source filter, and Visits has only the period; both keep the hidden filters for the other reports.
- **Bars**: litres handed over, or page openings in Visits, one bar per day up to 31 days, per week up to half a year and for a season, and per month from there. The period dialog can set another step (`groupBy` in the address). Days without orders show as 0 L, because the API leaves them out. A season that is still running ends today, and an order from outside its dates has its own bar. A phone shows one colour; every bar says its berries to a screen reader.
- **Sales** also has a table by berry, in the products' colours and today's names, and below it orders and litres by handover and by source.
- **Payments** also has a table by payment method, to compare with the cash drawer.
- **Customers** shows each customer by name to a person with `customers.read`; without it the server sends no names, and the screen shows "Customer" and the start of the key (#1533).
- **Capacity**, **Payments** and **Customers** list their rows in pages of 25, 50 or 100, with the page in the address; the CSV has them all. Another report, period or filter starts at the first page.
- Sales, litres, orders, the reserved share, and in Visits the openings and reservations, say how they differ from the period before, when it had any and the report is not of a season.
- **Export CSV** downloads the report as filtered, and is off when it is empty.
- An empty report, other than [Visits](#visits-1253), says so and leads to the season that runs now or started last, or clears the filters that hide everything. A season the shop does not have and a report that fails keep the tabs and filters.
- Links to Orders, Availability, Customers and Settings show only to people who may open them (#604).

## Season figures (`src/domain/season-reporting.ts`, #488)

Reports, the Orders season filter, the Seasons and Products screens, and reviews share one rule: an order counts towards the season of its reviewed link (`reportingAssignmentId`), else of the harvest season it was sold from (`seasonId`), else none ("Unassigned"). The customer timeline follows the same rule.

| Figure | Counts |
| --- | --- |
| Planned, last planned day | `capacityMl` of the harvest season's own availability days inside its dates, past ones included; the last of them with litres |
| Reserved | `reservedMl` of the harvest season's own availability days inside its dates |
| Ordered | Litres of every order except cancelled, customer-cancelled, declined, rejected, and no-show |
| Fulfilled | Litres of orders handed over: `PICKED_UP`, `DELIVERED` and `REFUNDED` ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)) |
| Progress | Fulfilled ÷ `targetVolumeMl`, rounded down; it may pass 100% |

- Linked historical orders and archived orders count. Volumes are summed in millilitres.
- A missing target is never zero: the harvest season shows no progress. The season's `totals` compare only harvest seasons with a target (`targetCount` of `harvestCount`, `fulfilledTowardsTargetMl`).
- Order figures need `orders.read` and are `null` otherwise; reserved litres stay.
- The dashboard, navigation counts and Orders quick-view counts stay shop-wide.

## Dashboard (`getDashboard`, `GET /api/admin/dashboard`)

Page and API both need `dashboard.read`. One request loads its parts at the same time: the orders that need somebody, the people on the waiting list who can get their berries now, the people who wait in the inbox, today's orders, and the litres. A part that fails is `null` and its cards offer to try again; the others stay. The server logs the part and the error type only.

The same request also starts the [cleanup of old data](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) (#1194). The page does not show it, and a cleanup that fails is only logged, as the part `cleanup`.

| Card | Extra permission | Rule |
| --- | --- | --- |
| Stages, with litres | — | Orders planned for today. Ready includes orders on their way |
| Needs you now | Unpaid orders: `orders.payment.read` or `.write`. Customer names: `orders.read`, else null. Waiting list rows: `waiting_list.read`, else `waitingList` is left out. Inbox rows: `inbox.read`, else `inbox` is left out | One row per order, on any day, after one row per person to contact on the [waiting list](waiting-list.md#when-litres-come-free) and one per person who waits in the [inbox](inbox.md#the-dashboard-and-the-bell-1203) |
| Left to sell today, Reserved this week | — | The capacity report's rows for today and the next six days, so an old row next to a harvest is not counted twice |
| Orders for today (money) | `orders.payment.read` or `.write`, else the card and its figures are left out | The orders planned for today. Its link opens the payments report for today, which counts the money taken today (#929) |

**Needs you now** (`needsActionReason` in `src/domain/order-triage.ts`):

- It holds every order of the Needs attention view, and new orders from their first minute. So its number is higher than that view while a new order is younger than 15 minutes (`TRIAGE_NEW_MINUTES`); until then the row is blue, after that yellow. A new order from the website chat adds ", from the chat" (`fromChat`, #1210), unless staff wrote another way it came in.
- An order shows its most urgent reason: `CANCEL_REQUEST` ("Asks to cancel", [asked on the order's page](orders.md#asking-to-cancel-1221) and not decided yet, #1401), `OVERDUE` (its day has passed), `IDENTITY_REVIEW`, `NEW`, `ADDRESS_MISSING`, `FEE_MISSING`, `READY_UNPAID` (ready, on its way or handed over), `MONEY_TO_RETURN` ([the customer paid too much](orders.md#payments-and-refunds), #600), `EXCEPTION` (customer cancelled, rejected, no-show). The rows have the same order; new orders with the longest wait first, the others by day.
- The waiting list rows come first, by day and place in line: "Free on 6 Aug", Where "Waiting list", the name, the berries, and Write (`waiting_list.write`) or Open, which open the place. The header number counts them too, and the card is not finished while somebody is to be contacted. When this part fails (`waitingList: null`), the card keeps the order rows, says "This did not load." with Try again, and is neither finished nor empty; without `waiting_list.read` the part is left out and nothing shows. The column that names the order is called Where.
- **One person has one row** (#1207). A place whose linked conversation is among the inbox rows loses its own; the inbox row then says "Wrote, and berries are free" and shows the berries. Only somebody with both rights gets it. The two menu numbers stay as they are, because each counts what its own screen shows. The same number without a link stays two rows.
- The inbox rows (#1203) follow the waiting list: "Wrote to you" in blue and "Waiting over 2 hours" ([waited too long](inbox.md#waiting-too-long-1438)) in amber, both with Reply (`inbox.reply`) or Open, and "Answer not seen" in amber with Open, each opening the conversation. The name is the one the inbox shows, so without `customers.read` it is the typed one. "Nobody watches today" is the last row, only while customers can write to staff (#1205), with **I'm watching** (`inbox.reply`) or Open. All of them count in the header number, so the card is not finished while one is there. `inbox` is left out before the first conversation, holds 50 people at most with the full `total`, and is `null` when it failed, which the card says as for the waiting list.
- A request to cancel comes first, because confirming, taking payment or choosing the customer may be for nothing until staff decide. Its button is Open: staff cancel or keep the order on its page.
- A new order that asks to cancel, whose day has passed or whose customer is not clear has no Confirm button, because somebody must look at it first.
- The button is the step that solves it, or Open for a person who may not do that step: Confirm (`orders.transition`; it loads the order and asks [how the customer was contacted](orders.md#contacting-the-customer-925)), Set fee and Add address (`orders.update`), Take payment (`orders.payment.write`), Choose (`orders.transition`).
- `total` counts all; `items` has 50 at most, and then a link leads to the rest in Orders. Archived orders are left out.
- **A finished day** (#1116): when nothing needs anybody, no order of today is in an open stage, at least one is handed over, and nothing is still to collect, the card is green and says "Everything is handled". It offers See tomorrow (`orders.read`) and Plan capacity (`availability.read` and `availability.write`). A person without payment access reads that the orders are handed over, not that they are paid. On every other day without rows, also one without orders, it says only "Nothing needs you now."

**Money:**

- It leaves out `CAPACITY_RELEASING_STATUSES`: cancelled, customer-cancelled, declined, rejected and no-show orders, also when they have a payment (#814).
- Still to collect: for each other order today, `max(0, total − payments + early returns)` where total is final total or item subtotal while the fee is pending. One order's overpayment never offsets another. A refund after the handover does not reopen a balance, and a `REFUNDED` order has nothing due. Booked is the totals less refunds and Collected is payments less refunds, of today's orders ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)). `pendingFeeCount` is how many of them wait for a delivery fee.

**Everything:**

- Archived orders are not in the open stages, but stay in today's money and in Handed over, whose link includes them.
- Links to Orders, Availability and Reports show only to people who may open them; the figures stay. Run automation needs `orders.transition`.
- The page loads again every 30 seconds while it is seen, when somebody comes back to it, and after a change. A new request stops the one before; only the latest updates the page. When one fails, the numbers stay with a note that they may be old.

## Navigation counts (`GET /api/admin/navigation-summary`)

- Needs `orders.read`, `notifications.read`, `reviews.read`, `customers.identity.resolve`, `customers.retention.manage`, `catalog.product.read`, `pickers.read`, `waiting_list.read` or `inbox.read`. Triage count follows `orders.read`; unread count follows `notifications.read`.
- The menu shows work that waits, and no number at zero. `ordersTodayCount` is today's orders that are not finished (`TRIAGE_CLOSED_STATUSES`), so it is lower than the Today tab, which counts them all. `toConfirmCount` is every `NEW` order, `unpaidCount` matches the Unpaid view and needs payment access, `pendingReviewCount` needs `reviews.read`. `duplicateCustomerCount` is the number of profiles under Possible duplicates and needs `customers.read` and `customers.identity.resolve` (#951). `endingCustomerCount` is the number of customers under [Data ends soon](customers.md#data-ends-soon-viewending-1225) and needs `customers.read` and `customers.retention.manage` (#1225). `productsNeedingWorkCount` matches the Needs work view of Products and needs `catalog.product.read` (#952). `pickersToDecideCount` counts New and Called pickers, as To decide does, and needs `pickers.read` (#1185). `waitingListToContactCount` is the number under To contact on the waiting list and needs `orders.read` and `waiting_list.read`, because its shortcut is under Orders (#1197). One query finds the days with somebody nobody asked and litres left; only their lines are walked, so with nobody to contact it costs one query. `inboxCount` is the number of people under Needs reply in the [inbox](inbox.md), never of new messages, in one query, and needs `inbox.read` (#1203). `unknownQuestionCount` is the number of questions the website chat did not know in the last 30 days, as under Not understood in [Bot answers](inbox.md#bot-answers-admininboxbot-answers-1206), and needs `inbox.read` and `inbox.manage` (#1206). Archived orders never count. A field is left out when the person may not read it.
- The header shows `triageCount` only to people who read orders but cannot open the dashboard, which lists these orders itself (#949).
- Loading and unavailable are distinct from a verified zero; counts never fall back to filtered or paginated rows.
- Successful order mutations refresh counts independently; the dashboard's Refresh button, queue, and order-detail reloads also refresh navigation.
