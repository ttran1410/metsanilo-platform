---
status: current
area: testing
code:
  - src/domain/order-intake.ts
  - src/domain/orders.ts
  - src/domain/seasons.ts
  - src/domain/shared-seasons.ts
  - src/domain/availability-resolver.ts
  - src/domain/reports.ts
  - src/domain/dashboard.ts
  - src/domain/reviews.ts
  - src/domain/customers.ts
last_verified: 2026-12-31
---

# Integration tests

Each row is one action in one module and its effect in another. Do the action, then read the other module. Also try the refused version: it must change nothing on either side.

**Both** columns work for UI and API tests. Read the result through the API path given, or on the screen of that module.

## Who affects whom

| Changed module ↓ Affects → | Storefront | Availability | Orders | Customers | Reviews | Reports, dashboard |
|---|---|---|---|---|---|---|
| Catalog | INT-01, 02 | INT-03 | INT-02 | | | |
| Seasons | INT-04, 05 | INT-06, 07 | INT-08 | | | INT-24 |
| Availability | INT-09, 10 | | INT-11 | | | |
| Order intake | INT-12 | INT-12 | | INT-15, 16 | | INT-14 |
| Orders | INT-13 | INT-13, 17 | | INT-20 | INT-21 | INT-18, 19 |
| Customers | INT-30 | | INT-16, 22 | | INT-22, 30 | |
| Reviews | INT-23 | | | | | |
| Settings | INT-25, 26 | | INT-27, 28 | | | |
| Users | | | INT-29 | | | |

## Catalog and seasons

| ID | Action | Check | Expected |
|---|---|---|---|
| INT-01 | Archive a product | `/en/reserve`; `POST /api/public/orders` | Not offered; `404 NOT_AVAILABLE` |
| INT-02 | Change a package price | New order; an existing order | New price; the old order keeps its price |
| INT-03 | Shorten the sale dates of a product without a harvest, switch off, then restore them | Days outside | Closed, then open again. A day frozen by staff stays frozen |
| INT-04 | Pause a harvest, then resume it | Reserve page; public and phone orders | Days disappear and return; `409 DATE_CLOSED` while paused, also for more litres on an open order |
| INT-05 | Pause a season with two products | Both products | Both stop, and their open orders get no more litres. The harvests keep their own status |
| INT-06 | Switch off: activate the **next** harvest during the current one | Product sale dates; current days | No change; the current harvest keeps selling |
| INT-07 | Switch off: archive the current harvest. The next one needs days that already exist: see [test data](../engineering/e2e-test-data.md#products-seasons-and-harvests) | Product sale dates; days of both harvests | Dates move to the next harvest; its days open, the old ones close |
| INT-08 | Complete a season that has a New order | Season; order | `409 SEASON_HAS_UNFINISHED_ORDERS`; both unchanged |

## Availability and order intake

| ID | Action | Check | Expected |
|---|---|---|---|
| INT-09 | Freeze a day | Reserve page | The day is not offered |
| INT-10 | Set capacity to 5 L | Choose 5 L, then 10 L | Offered for 5 L only |
| INT-11 | Freeze a day that has an order; lower that order, then raise it | Day and order | Lower saves and gives litres back; the day stays frozen; raise is refused |
| INT-12 | Order 5 L | Reserved litres of the day | +5,000 ml |
| INT-13 | Cancel that order | Reserved litres; a new order | −5,000 ml; the new order works |
| INT-14 | Send a public order | Notifications; dashboard | One "New order" notification; at once in Needs you now, yellow after 15 minutes |
| INT-15 | Order with an unknown phone | Customers | One new profile |
| INT-16 | Website order with one profile's phone and another's email | Order; customers | Order has no customer and cannot be confirmed; the profiles are unchanged |
| INT-17 | Move an order to another day with 2 × 10 L | Both days | Old day 0, new day 20,000 ml |

Repeat INT-12 with two orders at the same moment for the last 5 L: one is accepted, the other gets `409`, and reserved never exceeds capacity.

## Orders to money, people and reports

| ID | Action | Check | Expected |
|---|---|---|---|
| INT-18 | Pick up and pay an order | Sales report for the **fulfillment date**; payments report for the **day of payment** | Order and litres; the money |
| INT-19 | Refund it in full | Order; sales report; payments report | `REFUNDED`; no longer in fulfilled sales; refund listed on the day it was made |
| INT-20 | Finish an order | Customer page | Listed under its season |
| INT-21 | Write a review with the reference of an order that is ready; hand the order over; publish the review | Review in admin before and after the handover; the shop | Not matched, with the reason; then verified buyer by itself; linked to the order when it is published |
| INT-22 | Merge two customers | Orders and reviews of the second | Belong to the first |
| INT-23 | Approve a review | Public reviews page | Shown; average and count change |
| INT-24 | Link an old order to a season | Season report; season page | Counted there; reserved litres do not change |
| INT-30 | Anonymize a customer with an approved named review and a waiting one with their phone number | Public reviews page; reviews in admin; order | Shown as anonymous with the same rating and text; no name or contact on either; the order keeps its snapshot |

## Settings and users

| ID | Action | Check | Expected |
|---|---|---|---|
| INT-25 | Turn on the cutoff with a time that has passed | Order for today, for tomorrow | `409 SAME_DAY_CUTOFF`; accepted |
| INT-26 | Hide About us | Page, menus and footer in both languages | 404; no links |
| INT-27 | Pause the web shop | Public and phone order | The public order is refused, the phone order is saved; open orders can still be finished |
| INT-28 | Change the default pickup location | New and old order in admin; reserve page; receipt | The reserve page, the new receipt and the new order in admin show the new location, in Finnish and English. The old order keeps its location |
| INT-29 | Take a permission from a signed-in user | Their next request; then sign in again | `401`; then `403`, and the button is gone |

## Checks for every link

| Check | How |
|---|---|
| Audit | `GET /api/admin/audit?q=<record id>`: the right action and person |
| All or nothing | After a refusal, version, litres and audit are unchanged |
| Litres add up | Reserved on a day = litres of its orders that hold capacity. See the query below |
| One shop | No ID from another shop works |

```sql
-- Expect no rows. Finished orders keep their litres; cancelled, declined, rejected and no-show orders give them back.
SELECT a.id, a.reserved_ml, COALESCE(SUM(o.volume_ml), 0) AS ordered_ml
FROM availability a
LEFT JOIN orders o ON o.shop_id = a.shop_id AND o.product_id = a.product_id
  AND o.fulfillment_date = a.business_date AND o.season_id IS a.season_id AND o.historical_entry = 0
  AND o.status NOT IN ('CANCELLED', 'CANCELLED_BY_CUSTOMER', 'CUSTOMER_DECLINED', 'REJECTED', 'NO_SHOW')
GROUP BY a.id HAVING a.reserved_ml <> ordered_ml;
```

Run it on a throwaway database at the end of a run. A deleted order that was already finished also shows here, because deleting it does not give litres back.
