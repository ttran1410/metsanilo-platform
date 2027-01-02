---
status: current
area: testing
code:
  - src/app/[locale]/reserve
  - src/app/admin/orders
  - src/app/admin/manual-orders
  - src/app/admin/seasons
  - src/app/admin/availability
  - src/app/admin/pickers
  - src/app/api/public
  - src/app/api/admin
  - e2e/tests/ui/workflows
last_verified: 2027-01-02
---

# End-to-end flows

Thirteen flows cover how the shop earns money and stays safe. All except E2E-08 are automated, and their steps are in the tests. In E2E-08 each step has a UI action and the API call that does the same. Users and data are in [Test data](../engineering/e2e-test-data.md#standard-users). Admin API paths start with `/api/admin`.

| Flow | Business value | Roles | Run it |
|---|---|---|---|
| E2E-01 Pickup order | The main sale | Customer, Staff, Content creator, Manager | Every release |
| E2E-02 Delivery order with refund | Fee, payment, money back | Customer, Staff, Manager | Every release |
| E2E-03 Last litres | Never sell the same berries twice | Two customers, Staff | Every release |
| E2E-04 Phone order | Sales outside the website | Staff, Manager | Every release |
| E2E-05 Open and pause a season | Set up, start and stop sales | Manager, Customer | Season or capacity changes |
| E2E-06 Unclear customer | Right person, right order | Customer, Staff, Admin | Customer changes |
| E2E-07 Change or cancel an order | Correct mistakes safely | Customer, Staff, Manager | Order changes |
| E2E-08 Settings reach the shop | The owner controls the shop | Admin, Customer | Setting changes |
| E2E-09 Daily run and records | Morning work and bookkeeping | Staff, Manager, Admin | Every release |
| E2E-10 A worker starts and leaves | Only the right people get in | Admin, Staff | User or sign-in changes |
| E2E-11 A picker joins and sells berries | The shop buys berries and pays for them | Manager, a picker | Picker, trip or purchase changes |
| E2E-12 Anna asks the shop to forget her | A customer can have their details erased, and the sales stay right | Customer, Staff, Content creator, Manager | Customer, review or private link changes |
| E2E-13 A new berry, from the first save to the last order | A berry sells only when it is ready, a promised price stays, and an archived berry still reaches its customers | Manager, Customer, Staff | Product, price, harvest or archive changes |

**Smoke test:** E2E-01 and E2E-02.

## E2E-01 Pickup order

The steps are in [pickup-order.spec.ts](../../e2e/tests/ui/workflows/pickup-order.spec.ts), which runs on every pull request. `npm run examples` prints them, with what must be ready first and the smaller examples around them.

**By hand, because the test leaves it out:** the bell shows "New order"; Reports → Sales, the pickup day: 35.00 €, 5 L (Manager).

**Audit:** `order.created`, `capacity.reserved`, `order.status_changed` × 4, `order.payment_recorded`.

**Variations:** in Finnish; 3 × 10 L; customer with only a Facebook profile.

## E2E-02 Delivery order with refund

The steps are in [delivery-order.spec.ts](../../e2e/tests/ui/workflows/delivery-order.spec.ts), in the same way.

**By hand, because the test leaves it out:** before the fee is set, the order shows **Fee missing**, no **Take payment**, and **Set delivery fee** in place of **Send out**; Staff see no More → **Return money**.

**Variations:** [refund window](../product/orders.md#payments-and-refunds) of 1 day and an order from last month; **Mark delivered, pay later**.

## E2E-03 Last litres

The steps are in [last-litres.spec.ts](../../e2e/tests/ui/workflows/last-litres.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: the same moment (RES-11), more than is left (RES-12), the litres of a day (RES-13), a closed day (RES-14), and the waiting list (LNK-15 to LNK-19).

**By hand, because the test leaves it out:** the text message really opens in the phone of staff.

## E2E-04 Phone order

The steps are in [phone-order.spec.ts](../../e2e/tests/ui/workflows/phone-order.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: closed and unplanned days (RES-07), a past order (RES-10), an agreed price (ORD-12), another person on a saved number (LNK-11).

**By hand, because the tests leave it out:** on a day without a plan, staff see why and no **Take this order anyway**; a manager sees it. On a day that staff closed, nobody sees it, and the reason shows.

**Variations:** each of the six channels; save details to the profile; paused harvest with override → refused.

## E2E-05 Open and pause a season

The steps are in [open-and-pause-season.spec.ts](../../e2e/tests/ui/workflows/open-and-pause-season.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: what is on sale (SEA-01, SEA-06, SEA-07), the days of a harvest (SEA-03 to SEA-05), pausing (SEA-08, LNK-20, LNK-21), selling again (SEA-09), copying (SEA-10), removing a berry (SEA-11), the waiting list (LNK-22, LNK-23) and the report (LNK-24).

**By hand, because the tests leave it out:** in **New season**, **Back** twice and forward again loses nothing that was typed. Archive the completed season: it is refused while a harvest is still open (`409 SEASON_WINDOWS_OPEN`); complete each harvest, then archive it.

**Changing the harvests** (#1249). By hand, in an active season, with a second active product that has no harvest, and orders of the first product on two days.

| # | Role | UI | API | Expected |
|---|---|---|---|---|
| A | Manager | Second product → Harvest → **Plan harvest**; press a day after the season, then **Change the season's days**; save a later last day | `PATCH /seasons/{id}` | The reason names the season's last day; back in the form, everything typed is still there and the day can be chosen |
| B | Manager | Give litres per day, **Mon–Fri**, and save | `POST /seasons/{id}/products` with `litres` | The berry is in the season; the shop offers exactly those days, and no weekend |
| C | Manager | **Plan harvest** for the same product again | — | **Edit its days** instead of a second harvest |
| D | Manager | ⋮ → **Edit days** of the first product | — | Days between its first and last order cannot be taken out |
| E | Manager | **Edit dates** of the season, with a last day that is earlier, but after the last order | `PATCH /seasons/{id}` with `harvests` | Harvests that no longer fit are listed with their new days, and saved together |
| F | Two managers | Both open **Edit days** of one harvest. The first saves another last day; the second types a target and saves, then **Load the latest version** and saves again | `PATCH /seasons/{id}/products/{productId}` | `409 STALE_VERSION`, which names who changed what; the form stays open with the new last day and the typed target; the second save goes through |
| G | Staff without `availability.write` | Open the season and a berry's Harvest | — | No litres fields and no **Sell again** |

**Variations:** **Plan harvest** without an open season → **Copy** the latest one, and the berry arrives ticked; a harvest in another season that shares days → those days are striped and name that season; **Save for later** in the last step of **New season**: nothing is on sale, and the season page shows what is missing; a berry without litres, or without a package, is named **Not on sale yet**; a season that began last week (past days get no litres); starting fails, then **Start selling** again saves nothing twice; with the switch off, **New season** opens the plain form, then **Add berries**, **Plan litres** in Availability and **Start season** one by one; two harvests of one product; staff finish an order during the pause; staff add litres to an order during the pause → refused, fewer litres → saved; **sell again** (#1248): with the switch on, after the harvest's last day passes, or all its days from today are full, the bar or the product's Harvest → **Sell again**, later days and litres → `PATCH /seasons/{id}/products/{productId}` `sell_again`: one harvest, longer; the customer can order the new days and not the days between; its first orders stay out of Review orders; the bar shows two selling periods.

## E2E-06 Unclear customer

The steps are in [unclear-customer.spec.ts](../../e2e/tests/ui/workflows/unclear-customer.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: who gets an order (CUS-01, CUS-02, RES-06), an order that waits (CUS-03, CUS-11), the answers (CUS-04 to CUS-07), joining and keeping two profiles (CUS-08, CUS-09), erasing (CUS-10, LNK-26) and another customer for an order (LNK-25).

**By hand, because the tests leave it out:** Orders → **More** → Needs a person: Customer to choose finds the order. **Confirm** moves the focus to **Who is ordering?**. **New owner of the number** asks once more before it saves. Customers → **Erase personal data** lists what is erased and what stays.

**Variations:** merge A and B, then order with the old email of B and A's name → linked to the merged profile.

## E2E-07 Change or cancel an order

The steps are in [change-and-cancel.spec.ts](../../e2e/tests/ui/workflows/change-and-cancel.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: two staff at once (ORD-05), old prices (ORD-07), a full or closed day (ORD-13, ORD-14), another berry (ORD-15), the request to cancel (LNK-03, LNK-13) and the waiting list (LNK-14).

**By hand, because the tests leave it out:** staff save from an old tab and load the newest version; the berry is locked in **Edit order**; a manager changes the price with a reason, and staff cannot.

**Variations:** package archived since the order; day in the past; another name in **Edit order** → **Who is ordering?** before saving; **Change customer** on the finished order → `PUT /orders/{id}/customer`.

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

The steps are in [one-day.spec.ts](../../e2e/tests/ui/workflows/one-day.spec.ts), which runs on every pull request in a shop of its own. `npm run examples` prints them, with the smaller examples around them: packing and the pickup desk (DAY-01 to DAY-04), the dashboard (DAY-05 to DAY-07), **Run automation** (DAY-08, DAY-09), who sees which report (DAY-10), and what one thing does to another (LNK-27 to LNK-29).

**By hand, because the tests leave it out:** Dashboard → **Run automation** says how many orders it moved. Reports → each tab → **Export CSV** (Manager): headers, litres and euros. Audit → export (Admin): a file; a Manager gets `403`.

## E2E-10 A worker starts and leaves

The steps are in [new-worker.spec.ts](../../e2e/tests/ui/workflows/new-worker.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: passwords and signing in (USR-01, USR-02, USR-09, USR-10), who may change whom (USR-03 to USR-07), what a content creator sees (USR-08), and what stays after somebody left (LNK-30, LNK-31).

**By hand, because the tests leave it out:** the warning five minutes before the sign-in ends; signing out one other device in My profile; a new first password from the panel.

## E2E-11 A picker joins and sells berries

The steps are in [picker.spec.ts](../../e2e/tests/ui/workflows/picker.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: signing up (PICK-01 to PICK-03, LNK-34), the team and the private link (PICK-04, PICK-05, PICK-13, PICK-14, PICK-18), trips (PICK-06 to PICK-08, PICK-16), litres and money (PICK-09 to PICK-12), and what stays apart (LNK-32, LNK-33, LNK-35).

**By hand, because the tests leave it out:** the text message really opens in the phone of the manager; the receipt number after paying in cash; the download of the purchases.

## E2E-12 Anna asks the shop to forget her

The steps are in [forget-me.spec.ts](../../e2e/tests/ui/workflows/forget-me.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: how long details are kept (PRIV-01 to PRIV-04), who is erased, when and by whom (PRIV-05 to PRIV-07), the yes to offers (PRIV-08), messages and the chat (PRIV-09, PRIV-10), the history (PRIV-11), pickers (PRIV-12, PRIV-13), and what an open order and the other features do (CUS-10, LNK-26).

**By hand, because the tests leave it out:** Customers → **Data ends soon** → **Keep 12 months** and **Keep until another day**; the customer's page names the hold or the open order in place of **Erase personal data**.

## E2E-13 A new berry, from the first save to the last order

The steps are in [new-berry.spec.ts](../../e2e/tests/ui/workflows/new-berry.spec.ts), which runs on every pull request. `npm run examples` prints them, with the smaller examples around them: what a berry needs before it sells (CAT-01, CAT-02), its sizes (CAT-03, CAT-04), prices (CAT-05 to CAT-07, CAT-12), archiving and staff orders only (CAT-08, CAT-09), out of season and photos (CAT-10, CAT-11), and what orders and the waiting list do (LNK-36 to LNK-38).

**By hand, because the tests leave it out:** how the photo and the texts look in the shop, in Finnish and in English.

## What was checked

All flows except E2E-08 run on every pull request.

On 27 December 2026 at `796dde1`, on a throwaway database:

| Flows | Checked through the API | Checked in the browser |
|---|---|---|
| E2E-06 | All steps | — |
| E2E-08 | Steps 1 to 5 | — |
| E2E-09 | Steps 1 (without the waiting order), 3, 5 and 6 | — |

On 31 December 2026 the 17 season cases of #1249 were tried in the browser at `cd5fa53d`, on a throwaway database, at computer and phone width, by mouse or touch and by keyboard. They cover making and starting a season, and A to G of E2E-05, and selling again. In F the second manager still lost what they typed; #1287 fixes that.

Steps and **Variations** not listed come from the code and the product docs. Update this table when you run them.
