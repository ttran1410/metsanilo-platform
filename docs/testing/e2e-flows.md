---
status: current
area: testing
code:
  - src/app/[locale]/reserve
  - src/app/admin/orders
  - src/app/admin/manual-orders
  - src/app/admin/seasons
  - src/app/admin/availability
  - src/app/api/public
  - src/app/api/admin
last_verified: 2026-12-31
---

# End-to-end flows

Nine flows cover how the shop earns money and stays safe. Each step has a UI action and the API call that does the same, so one flow serves manual and automated tests. Users and data are in [Test data](../engineering/e2e-test-data.md#standard-users). Admin API paths start with `/api/admin`.

| Flow | Business value | Roles | Run it |
|---|---|---|---|
| E2E-01 Pickup order | The main sale | Customer, Staff, Content creator, Manager | Every release |
| E2E-02 Delivery order with refund | Fee, payment, money back | Customer, Staff, Manager | Every release |
| E2E-03 Last litres | Never sell the same berries twice | Two customers, Staff | Every release |
| E2E-04 Phone order | Sales outside the website | Staff, Manager | Every release |
| E2E-05 Open and pause a season | Set up, start and stop sales | Manager, Customer | Season or capacity changes |
| E2E-06 Unclear customer | Right person, right order | Customer, Staff, Admin | Customer changes |
| E2E-07 Change an order | Correct mistakes safely | Staff, Manager | Order changes |
| E2E-08 Settings reach the shop | The owner controls the shop | Admin, Customer | Setting changes |
| E2E-09 Daily run and records | Morning work and bookkeeping | Staff, Manager, Admin | Every release |

**Smoke test:** E2E-01, then steps 1 to 7 of E2E-02.

## E2E-01 Pickup order

**Data:** open day with capacity; 5 L package at 35.00 €.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Customer | `/en/reserve`: choose product, 5 L, day, Pickup; name and phone; **Send reservation request** | `POST /api/public/orders` | `201`; `R-` reference; Pending confirmation |
| 2 | Staff | Harvest availability, that day | `GET /availability` | Reserved +5 L |
| 3 | Staff | Bell | `GET /notifications` | "New order" |
| 4 | Staff | Orders → To confirm → order → **Confirm** → Phone → **Confirm order** | `POST /orders/{id}/status` `CONFIRMED`, `contactChannel` | Confirmed |
| 5 | Staff | **Start Picking**, **Mark Ready** | `PICKING`, `READY` | Ready |
| 6 | Staff | **Take payment** → Cash → **Record …€** | `POST /orders/{id}/payment` | Paid, balance 0 |
| 7 | Staff | **Hand over** | `PICKED_UP` | Picked up; litres stay reserved |
| 8 | Customer | `/en/reviews`: write a review with the reference as contact | `POST /api/public/reviews` | `201`, waiting |
| 9 | Content creator | Reviews → To decide → Publish | `PATCH /reviews` `APPROVED` | Public, "Verified buyer" |
| 10 | Manager | Reports → Sales, the pickup day | `GET /reports/sales` | 35.00 €, 5 L |

**Audit:** `order.created`, `capacity.reserved`, `order.status_changed` × 4, `order.payment_recorded`.

**Variations:** in Finnish; 3 × 10 L; pay after pickup; customer with only a Facebook profile.

## E2E-02 Delivery order with refund

**Data:** as above, plus the user Staff with `orders.refund`.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Customer | Choose Delivery; street and 5-digit postal code | `POST /api/public/orders` | Fee "to be agreed" |
| 2 | Staff | Open the order | `POST /orders/{id}/payment` | **Fee missing**, no **Take payment**; API `409 DELIVERY_FEE_PENDING` |
| 3 | Staff | Confirm, pick, mark ready | `/status` × 3 | Ready |
| 4 | Staff | Look for **Send out** | `OUT_FOR_DELIVERY` | **Set delivery fee** in its place; the API refuses with `409 DELIVERY_FEE_PENDING` |
| 5 | Staff | **Set delivery fee**: 9, **Set 9 €** | `PUT /orders/{id}/delivery-fee`. More → **Change price** uses `/pricing` with both amounts and `reason` | Total 44.00 € |
| 6 | Staff | **Send out**, then **Mark delivered** → **Mark delivered, pay later** | `OUT_FOR_DELIVERY`, `DELIVERED` | Delivered |
| 7 | Staff | **Take payment** 44 € | `/payment` | Paid |
| 8 | Staff | Look for More → Return money | `/refund` | Hidden; `403` |
| 9 | Staff with `orders.refund` | More → **Return money** 4 € | `/refund` | Partially refunded |
| 10 | Manager | Refund 40.01 €, then 40 € | `/refund` | `409 REFUND_EXCEEDS_PAID`; then Refunded |

**Variations:** [refund window](../product/orders.md#payments-and-refunds) of 1 day and an order from last month; customer not at home (**Nobody home**); no-show while out for delivery.

## E2E-03 Last litres

**Data:** one day with exactly 5 L left.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Two customers | Both open the form, both send | Two `POST /api/public/orders` at once | One `201`, one `409` |
| 2 | Customer | Open the form again | `GET /en/reserve` | The day is gone |
| 3 | Manager | Set capacity to 4 L | `PUT /availability/{id}` `CAPACITY` | `409 BELOW_RESERVED` |
| 4 | Staff | **Cancel** without, then with a reason | `/status` `CANCELLED` | `422`; then cancelled, reserved 0 |
| 5 | Customer | Order the day | `POST /api/public/orders` | `201` |

**Variations:** 10 L wanted, 5 L left → `CAPACITY_CHANGED`; the same request sent twice → one order.

## E2E-04 Phone order

**Data:** one open day, one day to freeze, one day without a plan.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Staff | Availability → day → **Close this day to customers** with a reason | `PUT /availability/{id}` `SOLD_OUT` | Closed; customers get `DATE_CLOSED` |
| 2 | Staff | New order → customer → berries → open day → **Create order** | `POST /orders/external` | `201`, litres reserved |
| 3 | Staff | Same for the day without a plan | with `allowDateOverride: true` | The day says why; no **Take this order anyway**; `403` |
| 4 | Manager | Tick **Take this order anyway** | same | `201`; the day stays closed to customers |
| 5 | Manager | The closed day | same | `409 DATE_CLOSED` with the reason; no **Take this order anyway** |
| 6 | Staff | New order → **Record a past order** → **Record order** | `POST /orders/historical` | `H-` reference; no litres reserved |

**Variations:** each of the six channels; save details to the profile; a saved number with another name → **Who is ordering?** before the order saves; paused harvest with override → refused.

## E2E-05 Open and pause a season

**Data:** product with packages and no harvest; dates in the future; seasons control sales (`SHARED_SEASONS_ENFORCED`).

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Manager | Seasons → **New season**: **Start empty** (or **Copy** the latest season), names, first and last day; **Next: berries** | `GET /seasons/product-options?startDate&endDate` | Every active berry; a copy ticks the old season's berries with their days |
| 2 | Manager | Tick the product; its days start as the whole season. Give litres per day and weekdays; **Next: check** | — | The check says **Will be on sale**, with days and litres in all |
| 3 | Manager | **Back** twice and forward again | — | Nothing typed is lost |
| 4 | Manager | **Start selling** | `POST /seasons` with `id` and `products`, then `PATCH /seasons/{id}` `status`, `harvests` | Active; the product shows On sale; the message names the berries without litres, which show **No litres planned** and sell once they get litres |
| 5 | Customer | Order a day | `POST /api/public/orders` | `201` |
| 6 | Manager | **Pause**, with a reason | `PATCH /seasons/{id}` `status`, `reason` | Paused; the page shows the reason |
| 7 | Customer | Order again | same | `409 DATE_CLOSED`, `SEASON_NOT_ACTIVE` |
| 8 | Manager | **Resume season**; customer orders | same | `201` |
| 9 | Manager | Three dots → **Complete season** | `PATCH /seasons/{id}` | `409 SEASON_HAS_UNFINISHED_ORDERS` |
| 10 | Staff, Manager | Finish the orders, complete the season, then archive it | same | Completed; archive refused with `409 SEASON_WINDOWS_OPEN` while a harvest is still open |
| 11 | Manager | Complete each harvest, then archive the season | `PATCH /seasons/{id}/products/{productId}`; `PATCH /seasons/{id}` | Archived |

**Changing the harvests** (#1249). Run these between steps 8 and 9, with a second active product that has no harvest, and orders of the first product on two days.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| A | Manager | Second product → Harvest → **Plan harvest**; press a day after the season, then **Change the season's days**; save a later last day | `PATCH /seasons/{id}` | The reason names the season's last day; back in the form, everything typed is still there and the day can be chosen |
| B | Manager | Give litres per day, **Mon–Fri**, and save | `POST /seasons/{id}/products` with `litres` | The berry is in the season; the shop offers exactly those days, and no weekend |
| C | Manager | **Plan harvest** for the same product again | — | **Edit its days** instead of a second harvest |
| D | Manager | ⋮ → **Edit days** of the first product | — | Days between its first and last order cannot be taken out |
| E | Manager | **Edit dates** of the season, with a last day that is earlier, but after the last order | `PATCH /seasons/{id}` with `harvests` | Harvests that no longer fit are listed with their new days, and saved together |
| F | Two managers | Both open **Edit days** of one harvest. The first saves another last day; the second types a target and saves, then **Load the latest version** and saves again | `PATCH /seasons/{id}/products/{productId}` | `409 STALE_VERSION`, which names who changed what; the form stays open with the new last day and the typed target; the second save goes through |
| G | Staff without `availability.write` | Open the season and a berry's Harvest | — | No litres fields and no **Sell again** |

**Variations:** **Plan harvest** without an open season → **Copy** the latest one, and the berry arrives ticked; a harvest in another season that shares days → those days are striped and name that season; **Save for later** in step 4: nothing is on sale, and the season page shows what is missing; a berry without litres, or without a package, is named **Not on sale yet**; a season that began last week (past days get no litres); starting fails, then **Start selling** again saves nothing twice; with the switch off, **New season** opens the plain form, then **Add berries**, **Plan litres** in Availability and **Start season** one by one; two harvests of one product; staff finish an order during the pause; staff add litres to an order during the pause → refused, fewer litres → saved; **sell again** (#1248): with the switch on, after the harvest's last day passes, or all its days from today are full, the bar or the product's Harvest → **Sell again**, later days and litres → `PATCH /seasons/{id}/products/{productId}` `sell_again`: one harvest, longer; the customer can order the new days and not the days between; its first orders stay out of Review orders; the bar shows two selling periods.

## E2E-06 Unclear customer

**Data:** profile A with a phone; profile B with an email.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Customer | Order with A's phone and B's email | `POST /api/public/orders` | `201`; the receipt says nothing about it |
| 2 | Staff | Orders → **More** → Needs a person: Customer to choose → open it → **Confirm** | `/status` `CONFIRMED` | The focus moves to **Who is ordering?**, still New; `409 CUSTOMER_IDENTITY_AMBIGUOUS` |
| 3 | Staff | Answer with A | `POST /orders/{id}/customer-identity` | Linked; contact on the order unchanged |
| 4 | Staff | **Confirm** → Phone → **Confirm order** | `/status` | Confirmed |
| 5 | Admin | Customers → B → **Erase personal data** | `POST /customers/{id}` | Personal data gone |

**Variations:** order with A's phone and another name: **they share the number** (the next such order is linked at once); **new owner of the number** (asks once more); A's name as the answer (the next one waits again); merge A and B, then order with the old email of B and A's name → linked to the merged profile.

## E2E-07 Change an order

**Data:** New order of 5 L; another open day in the same harvest.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Staff | **Edit order**: other day, 2 × 10 L | `PATCH /orders/{id}` | Old day 0 L, new day 20 L |
| 2 | Staff | Save from an old tab | same, old version | `409 STALE_VERSION` |
| 3 | Staff | Another berry | same | Product is locked; `409 SEASON_MISMATCH` |
| 4 | Staff | Change the item price | `PUT /orders/{id}/pricing` | Locked; `403` |
| 5 | Manager | Price 140 € with a reason | same | New total |
| 6 | Staff | Finish the order; change quantity, then phone | `PATCH /orders/{id}` | `409 ORDER_LOCKED`; phone saved |

**Variations:** package archived since the order; frozen day; day in the past; another name in **Edit order** → **Who is ordering?** before saving; **Change customer** on the finished order → `PUT /orders/{id}/customer`.

## E2E-08 Settings reach the shop

Restore every setting afterwards. Do not run this next to other flows.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Admin | Same-day cutoff on, time in the past | `PUT /shop-settings` | Saved |
| 2 | Customer | Order for today | `POST /api/public/orders` | `409 SAME_DAY_CUTOFF` |
| 3 | Manager | Open today with the cutoff override | `PUT /availability/{id}` `CUTOFF` | Customer order `201` |
| 4 | Admin | System & safety: stop orders | `active: false` | Customer order `409 SHOP_PAUSED`; the home and reserve pages say that reservations are paused; the home page keeps berries and prices without links to reserve |
| 5 | Admin | Open again; hide About us | `aboutUsVisible: false` | `/en/about` is 404; no links to it |
| 6 | Admin | Turn off MobilePay | `PUT /payment-methods/MOBILEPAY` | Payment with it is refused |
| 7 | Admin | Look and theme: choose, Try in the shop, Stop trying, publish, Undo; History: go back | `/storefront-theme` | The shop changes only on publish and going back |

## E2E-09 Daily run and records

**Data:** a Confirmed order for today; an older New order. Run after 10:00 shop time.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| 1 | Staff | Dashboard → **Run automation** | `POST /automation/run` | Today's order is Picking; waiting order raises a notification |
| 2 | Staff | Orders → Packing, Pickup desk | `GET /orders?from=&to=` (today) | Under Picking on Packing; the desk finds a pickup by search |
| 3 | Staff | Reports | `GET /reports/capacity`, `/reports/sales` | Capacity opens; sales `403` |
| 4 | Manager | Reports → each tab → **Export CSV** | `GET /reports/{report}?format=csv` | Headers, ml and cents |
| 5 | Manager | Export orders | `GET /orders/export` | CSV; Staff get `403` |
| 6 | Admin | Audit → export | `GET /audit/export?format=csv` | File; Manager gets `403` |

## What was checked

On 27 December 2026 at `796dde1`, on a throwaway database:

| Flows | Checked through the API | Checked in the browser |
|---|---|---|
| E2E-01 | All steps | Steps 1 and 4 to 5 |
| E2E-02 | All steps | Steps 2 to 7, except the refused dispatch in 4 |
| E2E-03 | Steps 1, 3 to 5 | — |
| E2E-04 | All steps, except that the day in step 4 stays closed to customers | — |
| E2E-05 | Steps 1 to 9 | Activating the harvest in step 4 |
| E2E-06 | All steps | — |
| E2E-07 | Steps 1 to 5 | — |
| E2E-08 | Steps 1 to 5 | — |
| E2E-09 | Steps 1 (without the waiting order), 3, 5 and 6 | — |

On 31 December 2026 the 17 season cases of #1249 were tried in the browser at `cd5fa53d`, on a throwaway database, at computer and phone width, by mouse or touch and by keyboard. They cover steps 1 to 4 and A to G of E2E-05, and selling again. In F the second manager still lost what they typed; #1287 fixes that.

Steps and **Variations** not listed come from the code and the product docs. Update this table when you run them.
