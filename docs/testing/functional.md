---
status: current
area: testing
code:
  - src/app/api
  - src/app/admin
  - src/app/[locale]
  - src/domain
  - src/lib/permissions.ts
last_verified: 2027-01-02
---

# Functional tests by module

What to test in each module: where it is, which permission it needs, the values to try and the expected result. The product docs own the rules; the [manual plan](../engineering/e2e-manual-test-plan.md) owns the case IDs. "—" in the case column means no manual case exists yet.

Admin paths below start with `/api/admin`. Every admin route also gets the [standard checks](README.md#test-through-the-api).

## 1. Storefront

**UI** `/fi`, `/en`, `/{locale}/reserve`, `/{locale}/reviews`, `/{locale}/reviews/write`, `/{locale}/about`, `/{locale}/how-it-works`, `/fi/tietosuoja`, `/en/privacy`, `/fi/evasteet`, `/en/cookies` · **Rules** [overview](../product/overview.md), [availability](../product/availability.md) · **Tests** `reservation-date-picker`, `reserve-selection`, `order-form-validation`, `order-form-packages`, `storefront-*`, `page-visits`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Language | `/`, `/fi`, `/en`, `/de` | Redirect to `/fi`; two languages; 404 | SF-01 to SF-04 |
| Page not found | An unknown address under `/fi` and `/en`, after publishing another theme | The page is in that language and in the published theme | — |
| Product shown | Active, inactive, no active package, hidden from reserve | Only active products with an active package | SF-09 |
| Product only on the front page | A package with litres | "Ask us" in place of "Available"; its links lead to the phone and email at the bottom, none to the reservation page | SF-20 |
| Date shown | Open, full, frozen, paused harvest, today after cutoff | Only days that fit the chosen litres | SF-07, SF-11 |
| Less left than the smallest package | Home page, both looks | That day is not the next pickup; a berry with no other day is not "Available" | — |
| Package too large | One package fits, the other needs more litres than any open day has left | The other is muted, says "Not enough litres left" and cannot be chosen | — |
| Quantity | 5 L and 10 L package | Stepper only for 10 L | SF-10 |
| Required fields | Empty name, empty phone, delivery without street | Message at the field; focus moves to the first one | SF-12, SF-13 |
| Send twice | Double-click | One order | SF-18 |
| Receipt | Pickup and delivery, fi and en | `R-` reference, "Pending confirmation", delivery fee pending | SF-15, SF-16, SF-19 |
| Reservation's own page | Reserve with "Customers can follow their order" on and off; the same request twice; "Send the link to myself" on a phone and a computer; open the page, pickup and delivery, fi and en, unpaid, partly paid and paid | On: the block under the reservation, one link per order, a page with steps, day, place and price; how to pay only while something is left. Off: no block and no `linkPath`. The share menu on a phone; a copied link and a line that says so on a computer | — |
| Visit counts | Counting on, signed out: `/?from=facebook`, `instagram`, `whatsapp`, `sms`; then a link inside the shop; then signed in as staff | One total for each shared source; `INSIDE` for the inside link; nothing for staff | SF-21 |

The rows above are for `classic`. Sato: Admin, Look and theme, Sato, Try in the shop (tests: `storefront-reservation-*`, `storefront-sato-*`, `storefront-review-form`, `review-form-validation`).

| Rule | Try | Expected | Case |
|---|---|---|---|
| Day | Open the day step | No day is chosen; Continue is off until one is | — |
| Typed text | Fill in details, then Back and Forward, change language, load again | Kept, kept, gone | — |
| Delivery | Street only | Sent | — |
| Calendar | A berry with 7 days, then with 8 | Buttons, then a calendar; a crossed-out day says why | — |
| Change of berry | Choose a berry that is not sold on the chosen day, on the last step | Asks only for the day; name and phone are kept | — |
| Other pages | Open Reviews, Write a review, How to reserve, About us, the privacy notice and Cookies | Drawn by Sato, with the try-out bar; How to reserve names the payment methods that are on | — |
| Review form | Send empty; a name only as contact; an unknown phone number; tick Publish without a name | A message at each field and focus on the first; refused at the field; sent, with the same thanks as for a known one; the name field is replaced | — |
| Star filter | Reviews with only some numbers of stars | Only those are offered | — |
| Refused day or berry | Before sending: fill the day, close it, pass the cutoff, or hide the berry | Back to that step with the reason and the days as they are now; typed text kept | — |
| Lost answer | Cut the connection, send, then send again | "Send again"; one order | — |
| Used retry key | An answer of `IDEMPOTENCY_CONFLICT` | Call and Send a message in place of Send | — |
| Season over | End the last season, none planned; open home and reserve | Message at the top, no way to reserve | — |
| Order page after the season | End the last season; open the page of a cancelled and of a not collected order, fi and en | Only what happened, without a button or words about reserving | — |
| Before the harvest | A berry with two sizes and no days; then days too full for one size; open reserve | Both sizes say "No days right now"; then only the size without room says "Full" | — |
| Next season planned | Save an upcoming season, also without berries | No message that the season has ended | — |
| Old link | `/en/reserve?product=unknown` | A sentence above the berries | — |
| Page not found | An unknown address under `/en` | Sato's page with a button to the home page and the contact | — |

## 2. Public order intake

**API** `POST /api/public/orders` · **Permission** none · **Rules** [orders](../product/orders.md#intake-channels) · **Tests** `order-api`, `order-intake`

| Field or rule | Accepted | Refused | Case |
|---|---|---|---|
| `quantity` | 1; 2 to 100 for a 10 L package | 0, 101, 1.5 → `422 VALIDATION_ERROR`; 2 × 5 L → `422 INVALID_QUANTITY` | OI-07 |
| `customerName` | 2 to 120 characters | 1 → `422` | — |
| `mobile` | `040…`, `40…`, `+358…`, `+358 (0)40…`, `00358…`, `358…` | `12`, too many digits, an unknown country code, letters → `422` | OI-08, SF-14 |
| Contact | Phone, or Facebook profile alone | Neither → `422` | — |
| Delivery | Street of 2 or more characters; postal code of 5 digits or none. Outside Finland also `0155`, `SW1A 1AA` | No street; `123` → `422`. Outside Finland `01`, `0155!` → `422` | SF-13 |
| `idempotencyKey` | 16 to 64 characters | 15, 65 → `422`; same key with other data → `409 IDEMPOTENCY_CONFLICT` | OI-01, OI-02, OI-11 |
| Body | Up to 16 KB of JSON | 17 KB → `413 PAYLOAD_TOO_LARGE`; broken JSON → `422` | OI-09 |
| Product | Active product and package | Unknown or archived → `404 NOT_AVAILABLE` | OI-10 |

Which refusal a day gives. This is easy to get wrong in a plan:

| State of the day | Code |
|---|---|
| Past, not planned, or outside the sale dates | `409 DATE_CLOSED` |
| Frozen by staff | `409 DATE_CLOSED`, because freezing also stops the day accepting orders |
| Harvest or season paused | `409 DATE_CLOSED`, `detail.reason` `ASSIGNMENT_NOT_ACTIVE` or `SEASON_NOT_ACTIVE` |
| No litres left | `409 SOLD_OUT` |
| Some litres left, but too few | `409 CAPACITY_CHANGED` |
| Today after the cutoff | `409 SAME_DAY_CUTOFF` |
| Any open day, but the size's price or litres changed after the customer opened the page | `409 PACKAGE_CHANGED`, also when too few litres are left; sending again then gives `CAPACITY_CHANGED` |
| Web shop paused, customer's order | `409 SHOP_PAUSED` |
| Web shop paused, staff's order | Saved |
| Product hidden from the reservation page, customer's order | `404 NOT_AVAILABLE` |
| Product hidden from the reservation page, staff's order | Saved |

## 3. Sign-in, users and permissions

**UI** `/admin/login`, `/admin/change-password`, `/admin/profile`, `/admin/users` · **API** `/api/auth/*`, `/users`, `/users/{id}`, `/users/{id}/access`, `/users/{id}/password`, `/profile` · **Permissions** `shop_users.*`, `shop_permissions.*` · **Rules** [access control](../product/access-control.md) · **Tests** `auth-*`, `role-permission-defaults`, `user-target-rules`, `users-api`, `users-screen`, `sign-in-screen`, `session-lifecycle-controller`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Password | 7 and 8 characters; without upper, lower, digit or special | 8 with all four | AU-08 |
| Wrong current password | Change with it; change after the session ended | `401` with `fieldErrors.currentPassword`; `401` without | AU-08 |
| Same password again | The current password as the new one, also a first password | `422` with `fieldErrors.newPassword`; nothing changes | AU-08 |
| First sign-in | Temporary password | Only the password change works | AU-07, AU-09 |
| Session | Idle 60 minutes; 8 hours in total; suspended user | Signed out, `401`; the open page stays, covered, and says why | AU-10, AU-14 |
| Suspended sign-in | Right password; wrong password | `401 ACCOUNT_SUSPENDED`; `401 INVALID_EMAIL_OR_PASSWORD` | AU-10 |
| First password older than 24 hours | Right password; wrong password | `401 TEMPORARY_PASSWORD_EXPIRED`; `401 INVALID_EMAIL_OR_PASSWORD` | AU-15 |
| Wrong password | A known and an unknown email, each with a strong password and with `abc` | The same `401 INVALID_EMAIL_OR_PASSWORD` | AU-02 |
| Sign out one device | Own other session; somebody else's; one that has ended | Only that one ends; `404 NOT_FOUND`; `404 NOT_FOUND` | AU-16 |
| Sign out | Session active or already ended; no connection, `500` | The sign-in page opens; the page stays, says "You may still be signed in" and offers "Try again" | AU-11, AU-17 |
| Sign out from the session warning | No connection, `500`; session already ended | The page stays, says "You may still be signed in" and offers "Try again"; the sign-in page opens | AU-18 |
| Session cannot be read | The database does not answer | `500 INTERNAL_ERROR`, never `401` | — |
| Return address | `?next=//example.org` | `/admin` | AU-04 |
| Who may change whom | Manager → Manager, Manager → Admin, Admin → self | `403` | US-03 to US-05 |
| Permission change | Grant, revoke, reset | The user is signed out, then has the new rights | US-06 to US-08 |
| Role and permissions together | Save both; save while somebody else saved first | One sign-out; `409 STALE_VERSION`, and the screen keeps the choices | US-06, US-07, US-12 |
| Same email | Create twice | `409 CONFLICT` with the name of the person in this shop | US-02 |

What each standard user can open:

| Screen or data | Admin | Manager | Staff | Content creator |
|---|---|---|---|---|
| Dashboard, notifications, orders, customers, availability | Yes | Yes | Yes | No |
| Products, seasons, reviews, storefront media | Yes | Yes | Yes | Yes |
| Storefront theme | Yes | Yes | No | Yes |
| Capacity report | Yes | Yes | Yes | No |
| Sales, payment, customer and visit reports | Yes | Yes | No | No |
| Settings, users, audit | Yes | Yes | No | No |
| Order export, review of order seasons | Yes | Yes | No | No |
| Audit export, permanent order delete | Yes | No | No | No |

## 4. Products and packages

**UI** `/admin/products` with a preview; `/admin/products/{id}` with the sections Name and text, Packages, Photos, Harvest, Visibility · **API** `/products`, `/products/{id}`, `/products/{id}/packages`, `/packages/{id}`, `/media` · **Permissions** `catalog.product.read`, `.copy`, `.write`, `.delete`, `catalog.package.write`, `media.*` · **Rules** [catalog](../product/catalog-and-media.md) · **Tests** `products-api`, `product-catalog`, `product-harvests`, `products-screen`, `photos-screen`, `admin-media-actions`, `product-workspace-permissions`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Create | With and without a package; names and one package only; the same English name twice | Needs at least one package, else `422`; code and slug come from the English name, the second with `-2` | PR-01 |
| Code | `low er`; a code in use | `422`; `409 DUPLICATE_PRODUCT` | PR-02, PR-03 |
| Copy only | Content creator changes a name, then a date or the colour | Name saved; date and colour `403` | — |
| Two people | One archives, renames or changes a price while the other has the form open; the other saves the same field, then another | Same field: `409 STALE_VERSION` with fields, person and time; another field is saved and the first change stays. The page names the person and offers **Load the latest version**, in view and with the focus, also when saved from the bottom of the page; other unsaved fields stay | — |
| Views | Product without a photo, without an English text, without a package, hidden, only on the front page, paused, archived | Needs work lists what is missing; the one without a photo is also under Selling; paused, hidden and front-page-only ones are not | — |
| Staff orders only | Turn off "Show on the reservation page" for a product that sells | The product, the list, its harvest and its season say "Staff orders only", not "On sale" or "Selling"; Change opens Visibility | — |
| Out of season | Set "Hide it until the next harvest"; end the harvest, plan the next one, then start it and its season; also pause in season | On neither page after the last day and while the next one is only planned, also right after saving it with the switch off; back once both are active, also before the first day; a pause does not hide it. The list says "Hidden, out of season" and there is no shop link | — |
| Leaving | Change a field; press a link, Back, or reload | A question names the change; Save and leave, stay, or lose it | — |
| Shop link | Product on the reservation page, only on the front page, hidden, archived, without a package | Opens where customers find it; for the last three it is unavailable and says why | — |
| Sale dates | Product with a harvest that is not archived; any product with the season switch on | Read-only; a change gives `409 PRODUCT_DATES_MANAGED` | PR-09 |
| Sale dates | Switch off, product without a harvest; leave out a day with orders | `409 PRODUCT_WINDOW_CONFLICT` | PR-04 |
| Delete | Product with a day, order, harvest, image or review | `409 PRODUCT_IN_USE`; archive works | PR-05 |
| Default package | Deactivate or delete it; add an inactive one as the default | `409 DEFAULT_PACKAGE_REQUIRED` | PR-06 |
| Price | Change it, open an old order | Old order keeps its price | PR-07 |
| Images | 4 and 5; 2 MB and more; remove the primary with and without a replacement, and the only photo; a new logo over an old one | `409 MEDIA_LIMIT`; `422`; without a replacement `409 PRIMARY_MEDIA_REQUIRED`; the only photo goes; one logo is left | PR-08 |
| Photo files | A photo over 2 MB; a photo taken on its side; a PDF; a HEIC file; the connection lost while sending | Made smaller and upright; the PDF and, outside Safari, the HEIC are named and refused; the texts stay and a new try adds the photo once | — |

## 5. Seasons and harvests

**UI** `/admin/seasons` with one season open (`?open=ID`), product → Harvest, `/admin/seasons/reconciliation` · **API** `/seasons`, `/seasons/{id}`, `/seasons/{id}/products`, `/seasons/{id}/product-options`, `/seasons/product-options`, `/products/{id}/seasons`, `/seasons/reconciliation/*` · **Permissions** `catalog.product.read`, `catalog.product.write`, `availability.write` (litres with a harvest, Sell again), `orders.season_link` · **Rules** [seasons](../product/availability.md#seasons-and-product-windows-srcdomainseasonsts-srcdomainproductsts), [ADR-0021](../decisions/0021-shared-season-ordering-policy.md) · **Tests** `shared-seasons`, `harvest-sale-state`, `season-sale-dates`, `admin-season-routes`, `season-reconciliation`, `season-reconciliation-view`, `season-reconciliation-page`, `seasons-screen`, `product-harvests-panel`, `admin-calendar`

Run every case with `SHARED_SEASONS_ENFORCED` off and on. Restart the app to change it.

| Rule | Try | Expected | Case |
|---|---|---|---|
| Dates | Last day before first day, in every season and harvest form and through the API; save with only a first day | The calendar starts again from the earlier day; "Choose the last day."; `422` on `endDate` from the API | SE-01 |
| Days calendar | Every form, by mouse, touch and keyboard, also at 375 px: outside the season, another harvest's days, past them, between days with orders; **Change the season's days** and back | None can be chosen and each says why; what was typed stays and the new days open ([rules](../product/availability.md#season-and-harvest-days-calendar-1246)) | — |
| Actions | Season and product in every status, with sales, with a credited order only, with capacity only, unused; by keyboard | One main button, at most two others, the rest behind the three dots; Delete and Remove only without sales; Escape and closing a dialog return to the button | — |
| Harvest inside its season | One day too early or late | `409 SEASON_OUTSIDE_PARENT` | SE-02 |
| One harvest per product and season | Add the product twice | `409 SEASON_ASSIGNMENT_EXISTS` | SE-03 |
| Harvests of one product in different seasons never share a day | Next one starts the same day, or the day after | `409 SEASON_WINDOW_CONFLICT`; saved | SE-04 |
| Add several products | 1, 3 and 20 ticked; one with a harvest in another season at the start, middle or end of this one; one with no free day; one conflict made by someone else meanwhile | Days start as the whole season or its longest free part; a berry with no free day cannot be ticked and says why; a refusal adds nothing, keeps every choice and shows one reason | SE-15 |
| Harvest with litres | From the product page and from the season: each **On** choice; no litres; a harvest that began last week; all days past; 20 and 21 berries with litres; more than 1000 days together; switch off; without `availability.write`, also by API; the same request twice | Days and litres save together or not at all; no past or unchosen day gets litres; over a limit the form says so before saving; no litres fields with the switch off (`422` by API) or without the permission (`403`); one harvest | SE-16 |
| Sell again | Harvest that sold and ran out, still on sale, never sold, paused, archived; season paused, completed, or past its last day though not completed; switch off; without `availability.write` or `catalog.product.write`; new days before the harvest's first day, across another harvest of the berry, past the season; a full or staff-closed day among the new days; the same request twice; somebody on the waiting list for a new day | The button shows only for the first case; one harvest, longer only when the new days end later; litres on the new days only; a closed day stays closed; refused cases save nothing (`409 PLANNING_BLOCKED`, `403`, `422`, `409 STALE_VERSION` for the repeat); the bar shows each selling period; the bell rings once, not for a closed day | SE-18 |
| Plan harvest, which season | One open season; several; the berry in all of them; only completed and archived ones; no season | As in the [table](../product/availability.md#plan-a-harvest-with-its-litres-1247); completed and archived are never offered; a completed season shows **Copy to next year** and no **Add a berry** | SE-17 |
| Default status | Add without a status | `UPCOMING` | SE-05 |
| Pause | Harvest, season, both | New orders refused; open orders continue | SE-06 |
| Pause reason | None, 1, 2, 500 and 501 characters | `422 VALIDATION_ERROR` on `reason` below 2 or above 500; otherwise saved and shown until resumed | SE-06 |
| Start a season with products | All, some and none ticked; one paused; one changed by someone else meanwhile | Season and ticked products active together; a stale one gives `409 STALE_VERSION` with the fields, the person and the time, and nothing changes | SE-14 |
| Sale state | Set up a season step by step; then a full day, a pause, an inactive product, no active package, a closed shop | One state per product, every missing step listed; "On sale" only when the shop offers a day | SE-13 |
| Review orders filters | Product, first and last day, each alone and together, in every group; last day before the first, also after a reload; a date half deleted, then left; unknown product; reload, Back and next page; save the last order of the last page; on a computer and a phone | Counts, orders and litres follow the filters; the wrong order shows under Last day and in place of the rows, and every product can still be chosen; a half-deleted date changes nothing; the selection clears; no filter is lost on reload | — |
| Seasons list | A paused product in an active season; a paused season; last day yesterday, today and tomorrow, for an upcoming, paused, completed and archived season; 0, some and more than 99 orders to review; without `orders.season_link`; opening another one, a reload and Back; an archived one, an unknown one and an old `/admin/seasons/ID` link in the address; targets on all, some and no products; more fulfilled than the target; without `orders.read` | Paused count by effective state; the season of today opens first; "Ended" with the last day and **Complete season** as main button only when it is past and not completed; the number on **Review orders** equals its groups without Linked, or is absent; archived seasons only when asked for or open; progress equals the season page, or is absent | — |
| Complete or archive | With an unfinished order | `409 SEASON_HAS_UNFINISHED_ORDERS` | SE-07 |
| Delete a harvest | With litres planned today or later, reserved litres on any day, an order or a link; with only 0 L days or unused past days | `409 SEASON_IN_USE`, and the dialog says how many orders and days; deleted with its days | PR-10, SE-08 |
| Archive a harvest | Season switch off and on, on the product and season page | With the switch off the dialog warns that the sale dates can move | — |
| Archive a season | Before it is completed | `409 SEASON_NOT_COMPLETED` | SE-09 |
| Duplicate | Season with orders and capacity; with products and targets, products only, and neither; an archived product; a full-year season into and out of a leap year; a harvest on 29 February | New dates, on the same calendar days when the season moves by whole years; only what was chosen, never an archived product, orders or capacity; `422` for targets without products from the API | PR-12 |

Does a planned day sell?

| Harvest | Season | Switch off | Switch on |
|---|---|---|---|
| Active | Active | Yes | Yes |
| Upcoming | Active or Upcoming | Yes, inside the product's sale dates | No, `ASSIGNMENT_NOT_ACTIVE` |
| Active | Upcoming | Yes, inside the product's sale dates | No, `SEASON_NOT_ACTIVE` |
| Paused | Any | No | No |
| Active | Paused | No | No, `SEASON_NOT_ACTIVE` |
| No harvest | — | Yes, inside the product's sale dates | No, `NO_ASSIGNMENT` |

## 6. Availability

**UI** `/admin/availability`, its day panel and Plan capacity · **API** `/availability`, `/availability/{id}`, `/availability/plan`, `/availability/plan/batch` · **Permissions** `availability.read`, `.write`, `.sold_out`, `.cutoff.override` · **Rules** [availability](../product/availability.md) · **Tests** `availability-*`, `admin-availability-action-contract`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Capacity | Equal to reserved; 1 ml less | Saved; `409 BELOW_RESERVED` | AV-01, AV-03 |
| Plan with own litres on a day | 2 L a day, 3 L reserved on one of them; then `capacityOverrides` with 3 L there | `409 BELOW_RESERVED`; all days saved, that one with 3 L | — |
| Change by 5 L | One press, several quick ones, one at the reserved litres, one while somebody else changes the day; on a day without a plan | Saved at once, all counted without a conflict; stops and says why; not saved, the newest numbers show; only typed until Save | AV-12 |
| Close a day | Without and with a reason; then reopen, also with no litres left | `422`; closed; open again; refused until the capacity is raised | AV-04 |
| Day that customers cannot order | With the season switch off, pause a harvest or its season, archive a berry with planned litres, and open a day outside the sale dates. With it on, also a harvest that has not started, and one that is completed or archived. Compare with the capacity report and the dashboard | 0 L left everywhere, and not in the week's totals. Paused or Not started with the planned litres, which can be changed; Closed on the other days (#1238) | — |
| Day with litres that takes no change | With the season switch off, open a day with litres outside the sale dates. With it on, a day of a completed or archived harvest, of one in such a season, of one without a season, and an old row without a harvest outside the sale dates | The numbers and a yellow note that says why; no capacity field, close box or cutoff tick, also on a phone and from a link that reopens the day (#1236) | — |
| Day without litres | Type litres on it; the same outside the harvest or sale dates, and on a past day | Planned (#932); no litres to type, and the reason. Before the first day of sales the note names that day and a button opens it | AV-10 |
| Somebody else changed the day | Save litres, or close the day, from an old page | Nothing saved, the typed litres go, the newest numbers show | AV-02 |
| Staff | Close a day; change capacity | Works; `403` | AV-05 |
| View only | Open the page without `availability.write`; without any product, with and without `catalog.product.read` | A note names the permission; a link to Products only for who may open it | — |
| Past day | Yesterday, today | `409 HISTORICAL_DATE`; saved | AV-07 |
| Cutoff | Override `OPEN`, then clear | Today sells only while `OPEN` | AV-06 |
| Plan | Preview, then apply | Days created | AV-08 |
| Plan | Open from one product in a season; extend past the harvest | **Whole harvest** gives the rest of the harvest; blocked days are listed first with the reason, and can be left out | AV-11 |
| A day customers cannot order from | Only an old row under a harvest; two harvests covering the date; season switch on and an old row without a harvest; today and a past day | From today on 0 L left, capacity equal to the reserved litres; other products and past days keep their figures | — |
| No customer data | Read the page's data with and without `orders.read` | Litres only, no order, customer or price (#604) | — |
| Weeks and dates | Follow Availability from a season; a week over New Year; an old link with `view=MONTH` | The week of that day; the same litres as in Seasons | — |
| Plan | Apply the same preview twice | `409 STALE_VERSION`, nothing changed | AV-08 |
| Several products | One changed since the preview | All or nothing | AV-09 |
| Size | 366 and 367 days; 20 and 21 products; 1,000 and 1,001 rows | `422` above the limit | — |

## 7. Orders

**UI** `/admin/orders` (also `?mode=KANBAN`, `TERMINAL`, `DELIVERIES`), `/admin/orders/{id}`, `/admin/orders/{id}/edit`, `/admin/manual-orders`, `/admin/manual-orders/past` · **API** `/orders`, `/orders/{id}`, `/orders/{id}/status`, `/orders/{id}/handover`, `/orders/{id}/delivery-exception`, `/orders/external`, `/orders/external/check`, `/orders/external/days`, `/orders/external/customer`, `/orders/{id}/customer`, `/orders/{id}/customer/check`, `/orders/historical`, `/orders/batch-*`, `/orders/export` · **Permissions** `orders.*`, `delivery.override` · **Rules** [orders](../product/orders.md) · **Tests** `order-api`, `order-transitions`, `order-triage`, `admin-order-batch-routes`, `order-boards`, `order-forms`, `order-customer-question`, `order-form-customer-question`, `website-order-customer`, `order-customer-change`, `batch-packing-slip`

Allowed next statuses. Test every "—" as a refusal: `409 INVALID_TRANSITION`.

| From ↓ To → | Confirmed | Picking | Ready | Picked up | Out for delivery | Delivered | Declined | Cancelled | Customer-cancelled | Rejected, no-show |
|---|---|---|---|---|---|---|---|---|---|---|
| New | Yes | — | — | — | — | — | Yes | Yes | — | — |
| Confirmed | — | Yes | — | — | — | — | — | Yes | Yes | — |
| Picking | — | — | Yes | — | — | — | — | Yes | Yes | — |
| Ready | — | — | — | Pickup | Delivery | — | — | Yes | Yes | Yes |
| Out for delivery | — | — | — | — | — | Yes | — | — | Yes | Yes |

| Rule | Try | Expected | Case |
|---|---|---|---|
| Reason | Cancel with 0, 1 and 2 characters | `422`, `422`, saved | OL-07 |
| Contact before Confirm | From the order page, the preview, the row menu, several orders and the dashboard: without an answer, then each of the four choices; Facebook with and without a profile on the order; an order without a phone number; Finnish and English, pickup and delivery, no delivery fee; change the message; the API without `contactChannel` and with `EMAIL` or `OTHER`; one and several orders whose customers ask to cancel | The question stays and the order is New; Confirmed, and Activity says how; Open Facebook only with a profile, else copy the message; the same four choices; the message has berries, day, place and price, and the order's link while there is one, and opens in the chosen app; `422 CONTACT_REQUIRED`; `422 VALIDATION_ERROR`; a warning that names them, and staff can still confirm | OL-01, OPS-02 |
| Message when ready | Mark ready and Send out, one order and several; on the planned day and after it | One order: **Write to** the customer in the success message, nothing opens by itself; several: no button; after the day no day or time in it; the order's link while there is one, and no link after 5 seconds without an answer | — |
| Fee before handover | Dispatch without a fee; mark delivered without a total, alone and in bulk | `409 DELIVERY_FEE_PENDING`; the button is disabled with the reason | OL-03 |
| Fee after dispatch | Staff, then Manager; clear it as Manager | `403`; saved; `409 INVALID_ORDER` | OL-22 |
| Delivery to pickup | Unpaid; paid with a fee, as Staff and as Manager; paid with free delivery; out for delivery | Saved; `403`, then saved without the fee; saved; `409 INVALID_ORDER` for everyone | — |
| Pickup details after a method change | Delivery to pickup, then export; back to delivery, then export; edit only the phone after the pickup time changed | Pickup Time filled; empty; unchanged | — |
| Old version | Save from two tabs | Second: `409 STALE_VERSION` | OL-09 |
| Edit litres | Other day, package, quantity | Litres move with the order | OL-11 |
| Day check of an edit (API) | `external/check` and `external/days` with `orderId`: full, closed, unplanned and other-harvest day; more litres that fit only with its own | The answer of saving the same change | — |
| Agreed price on a new order (API) | Staff; Manager without and with a reason; the same key with another price | `403`; `422`; saved with both prices in the audit log; `409 IDEMPOTENCY_CONFLICT` | — |
| Language and profile on an edit (API) | `locale`; `SAVE` without `customers.write`, with an old profile version, with another customer's phone | Pickup place in that language; `403`; `409`, nothing saved | — |
| Edit litres during a pause | Harvest, season, both; larger quantity, larger package, more litres on another day; an order without a harvest on a day a paused harvest covers, also one archived while paused; then fewer or equal litres, a move, details | More litres: `409 DATE_CLOSED`, `detail.reason` as for a new order, nothing saved, and the form says so first; the rest is saved | OL-11 |
| Edit product | Another product or harvest | `409 SEASON_MISMATCH`, `DIFFERENT_ASSIGNMENT` | — |
| Edit closed order | Quantity; phone | `409 ORDER_LOCKED`; saved | OL-12 |
| Item price | Staff; Manager without a reason | `403`; `422` | OL-13 |
| Phone order | All six channels; New and Confirmed | Saved; a custom channel gives `422` | MO-01 |
| Day shown before saving, new order and edit | A day on sale, full, closed, sold out, without capacity, outside every harvest, in a paused season and a paused harvest; more litres than are left; override on and off; season switch on and off | The litres left; the reason it would be refused, the same as saving gives; an exception with **Take this order anyway** | — |
| Berry a new order starts on | First berry without a harvest today and another with litres; none with litres; less left than the default package; choose a berry (also the one already chosen), package or day, take an exception or try to save before the litres arrive; computer and phone | The first berry that can be ordered today; the first berry; a package that fits; the choice stays; the same. Leaving the untouched form does not ask | — |
| Saved customers while typing, new and past order | "makela", "laine anna", `040…` and `+358 40…`, part of an email, in each of the four fields; more than five matches; a text in a note only; an erased customer; the server fails; the keyboard and a phone; write a number, an email or an address first, then choose; choose another customer; **Not this customer**; without `customers.read` | Found, the best match first and marked; five and how many more; not found, twice; **Try again**, and the order can still be saved; what was written stays, except the text searched with; what was filled in goes and what was there before comes back; plain fields. A past order fills only empty fields and the one searched from, and the profile stays (#1174) | MO-02 |
| Who is ordering, new and past order | Each row of [the questions](../product/orders.md#who-is-ordering-srcdomainorder-customerts-1176); "Matti V.", "virtanen matti" and "Matti"; save without answering, on computer and phone; the API without the answer; a customer changed after the question; without `customers.write` and without `customers.read`; keyboard and screen reader | Asked only when the name does not fit; nothing saved, `409 CUSTOMER_QUESTION_OPEN`; asked again; only answers that change no customer; no saved number; announced and usable | MO-08 |
| Who is ordering, website order | Each row of [the questions](../product/orders.md#customer-identity-review); **Confirm** before answering, also through the API; two people answer; the order or customer corrected while it waits; without `orders.transition`, `customers.write`, `customers.read`; on a phone, keyboard and screen reader | The receipt is the same with and without a match; focus on the question, `409`; the second is told it is answered; asked about what is true now; only the permitted answers and details | CI-04, CI-05 |
| Change customer | Open, finished and waiting website order, one with a review; with and without the tick; a customer without a number; the same and an erased customer; an old version; without `orders.update` or `customers.read`; computer and phone | The order and review move, profiles, money and litres stay; a waiting one can be confirmed; the order keeps its number; `422`, `404`; `409 STALE_VERSION`; `403` | MO-09 |
| Who is ordering, edit | Another name or number; choose a suggestion; save without answering, also through the API; only day, berries or address; a waiting website order; an erased customer's order; a past order | Asked before saving; only name and contact filled in; `409 CUSTOMER_QUESTION_OPEN`; no question in the last four, except a name on a past order | MO-10 |
| Way to reach on an edit | Remove the last of phone, email and Facebook name; replace it with another; an invalid email; an old order without any | `422`; saved; `422`; saved | — |
| Note that the web shop is paused, new order | Pause; close the note; open the form again; resume and pause again the same day | Stays closed during the first pause; shown again after the second (#928) | — |
| Confirmation of a phone order | For today, a later day and a historical one; on a phone; unknown or repeated `created` in the address; reload and Back | The orders list names and links the order whatever its filters show, once; a phone and a past order open the order; an unknown ID says nothing | MO-01 |
| Closed day | Staff; Manager without and with **Take this order anyway** | `403`; refused; saved | — |
| Override limits | Day closed by staff, paused harvest | Still refused; for the closed day staff read the reason and that reopening helps, customers only that it is closed (#934) | — |
| Historical | Status and method do not match | Refused; a valid one takes no litres | MO-05, MO-06 |
| Historical date | `not a date`, 31 June, tomorrow; today just before and after midnight in Helsinki; 29 February; years ago | Error on the date field, nothing saved; saved | — |
| Historical handover | Time untouched for a past day and for today, then changed and another date chosen; time cleared; in the future; a month ago with a 3-day refund window, then a refund by Staff and by a Manager; the same day | 12:00, the current time, the changed time stays; error on the field; error; the refund needs the override; no override | — |
| Historical retry | Connection lost after saving, then save again; the same with a changed amount; a new form with the same details; a page opened before the release | One order and payment; `409 IDEMPOTENCY_CONFLICT`; a second order; asks to reload, nothing saved | — |
| Historical delivery fee | Empty, 0, 5 €, with and without a payment | Error on the fee field; saved; saved. A new phone order may still leave it empty | — |
| Historical payment | Untouched; 12,50 and 12.50; empty, 0, -5, letters; total and 1 cent more; a method turned off; Staff without `orders.payment.write` | The total; 12.50 €; error on the field; saved, then refused; `409 PAYMENT_METHOD_DISABLED`; Paid is disabled, the order is saved unpaid | — |
| Agreed price after a change | 2 × 10 L for an agreed price, then 1; with and without `orders.pricing` | Both prices; saving waits for a choice; keeping needs a reason and the right | — |
| Price or litres changed under a staff form | New, past and edited order: a colleague changes the price or litres of the size, then save; with an agreed price; edit only the name; from a place in line; 2 × 10 L and the size becomes 8 L | `409 PACKAGE_CHANGED`, nothing saved, what was typed stays, old and new are shown, the next save takes the new ones; the agreed price stays; no refusal; the place stays open until the order is saved; asks for one package (#1367) | — |
| Lost answer | New, past and edited order: cut the connection while saving, then try again, also with a changed name | One order; a changed one is refused and points to Orders; an edit loads the newest version | — |
| Delivered without a fee (old record) | **Set delivery fee**, again; a fee that leaves the total below the money it holds; then pay | Saved, then `409 ORDER_LOCKED`; `409 PAYMENT_EXCEEDS_TOTAL`; paid | — |
| Archive | Open and closed order; handed over and unpaid, then paid; cancelled and unpaid | Only closed; an open one gives `400 INVALID_TRANSITION`; one still owed gives `409 PAYMENT_DUE` (a batch skips it and goes on) until paid; the cancelled one archives | OL-17, OP-09 |
| Bulk archive, and delete from the list, without an answer | Offline; a server failure; without the permission | "It is not known if the orders were archived", and the list loads again (a delete says it in its popup and keeps the typed text); the same; "Nothing was changed" | — |
| Delete | Unpaid; unpaid and handed over; paid; fully refunded | Deleted; deleted, the day gets its litres back; `400 PAYMENT_EXISTS`; `400 PAYMENT_EXISTS` | OL-18 |
| Test order | As Admin and as Manager; on a full or closed day; pay, hand over, delete | Only Admin can make it; it takes no litres, shows TEST, is in no number or report, and is deleted also when paid | — |
| Delete an order with a review | An approved, verified review linked to it; alone, and among several from the list | Deleted, and the others too; the review keeps its text, stars, state and badge, without the order | — |
| Delete, reason and number | No reason; another order's number; both right, from the order page and the list | Error on the field, nothing deleted (API: `422`); deleted, with the reason in the audit log | OL-18 |
| Packing slip | A day with an order in every status; a day with only closed orders; another day's order; two pickup places and a delivery; more orders than one sheet; print preview | Only open orders of the day, with the date; totals per berry and package; each order under its own pickup place, deliveries last; only the slip prints, on as many sheets as needed; "Nothing left to pack" without a print button | — |
| Message from the customer | Reserve with a message of two lines, of 1000 characters, with one long word, with `<b>`, with only spaces and without; a past order with a reason; 320 px and the keyboard | The whole text on the order page, in the preview and on the slip, a mark in the list, two lines and **Show all** on the boards; plain text; nothing extra for spaces, no message and the past order | — |
| Customer asks to cancel | A pickup and a delivery, in every status, fi and en; No, then Yes; twice; the page off; offline; staff cancel a new and a confirmed order, keep one with and without a way of contact; ask again after Keep; an order page opened before the request | Own words for each; only New to Ready can ask; one notification; status and litres stay until staff cancel; the page says it is cancelled; Keep needs the way of contact; the old page must load again before it can send out | — |
| Packing board | More than 100 orders today; a pickup and a delivery at each step; a missing fee; two people move one order; the keyboard; a phone | All of today's orders and litres; Send out asks first; Hand over opens the desk; **Set the fee**; the second person is told why; the focus goes to the next card; one step at a time | — |
| Search in the orders list | "äijälä" for "Äijälä", "matti_v" in an email, "0401234567" for `+358401234567`; the same in Unpaid and in the CSV | Found in every view; `_` and `%` match only themselves | — |
| Several statuses | Two ticked; a group's box; an old link with `status=FULFILLED`; a known and an unknown status in the address; CSV; To confirm, In progress and Ready; a phone | Rows and CSV hold only those; the whole group is ticked; Picked up, Delivered and Refunded are ticked; only the unknown one is left out; the CSV matches; no status filter; checkboxes inside the filter panel | OL-23 |
| Archived orders | All orders with them hidden, shown too and only; with a search; select only archived, then archived and others; click In progress from All orders | A line counts the hidden ones and shows them; each says "Archived"; **Take out of archive** only when all selected are archived; tab numbers leave them out; In progress opens today | OL-17 |
| Old Delivery links | `view=DELIVERY_TODAY` alone, with another day, with `preset=ALL` | Today; All orders with that day; All orders with any day; Pickup or delivery is Delivery in each | — |
| Nobody home on the order page | A delivery on its way, on a computer and a phone; without `orders.transition`; offline | One click, the order stays on its way and Activity has the entry; not offered; says to check the order first | — |
| Pickup desk and Deliveries | Search by name, order number and `040…`; pay and hand over; pay later; MobilePay off; without `orders.payment.write`; without payment access; **Nobody home** | Today's pickups in any state; one request; a confirmation before pay later; only turned-on methods; unpaid only; total only, a confirmation when unpaid; the order stays on its way and the activity log has the entry | — |

Button names for UI steps: **Confirm** (then **Confirm order** in its window), **Start picking**, **Mark ready**, **Hand over** or **Send out**, **Mark delivered**, More → **Cancel order**. The list and the boards use the same names.

## 8. Payments and refunds

**UI** order page → Payment: **Take payment**, **Set delivery fee**; More: **Change price**, **Return money**; pickup desk, Deliveries and the orders list → handover panel · **API** `/orders/{id}/payment`, `/handover`, `/refund`, `/pricing`, `/delivery-fee` · **Permissions** `orders.payment.*`, `orders.pricing`, `orders.refund`, `orders.refund.override` · **Tests** `refund-window`, `order-page`, `order-pricing-controls`, `order-api`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Payment | Half, rest, 1 cent more | `UNPAID`, `PAID`, `409 PAYMENT_EXCEEDS_TOTAL` | OP-01, OP-02 |
| Fee pending | Pay | `409 DELIVERY_FEE_PENDING` | OP-03 |
| Method off | Pay with it | `409 PAYMENT_METHOD_DISABLED` | OP-04 |
| Refund | Before handover, with nothing paid too much; part; rest; 1 cent more | Refused; `PARTIALLY_REFUNDED`; order `REFUNDED`; `409 REFUND_EXCEEDS_PAID` | OP-05, OP-06 |
| Ended without a handover | Pay part, then cancel, decline, reject or mark no-show; look in Unpaid; pay; refund part, then the rest, with a closed refund window | Not in the Unpaid view or count, **Nothing owed**; `409 INVALID_ORDER`; both refunds saved without the override, status kept, litres given back once | — |
| Retry | Go offline, confirm a part payment, go online, confirm again; the same for a refund; then open a new dialog with the same amount. At the Pickup desk, take payment and hand over offline, then again online | One row and one audit entry, also when the first request was saved; the order page reloads the balance; the new dialog records a second one | — |
| Extra money | Pay 10 L, change the order to 5 L: read the note before saving; return 1 cent too much, then the extra; change back to 10 L; the same without `orders.refund` and without payment access | "Return …" before saving; **… to return** on the page, list, Pickup desk and dashboard; refused; **Paid**, order status kept; the difference is owed again; note without the button; nothing about money | — |
| Money to return | Cancel a paid order; open it with and without `orders.refund`, without payment access, and on a phone | **Return 40 €** is the main button, on a phone at the bottom; not offered; an outlined **Return money**, because the amount is hidden | — |
| Handover without payment access | Order page, pickup desk, Deliveries and the orders list (preview, row menu, several orders), somebody with `orders.transition` but no `orders.payment.*`: an unpaid and a paid order for today | Unpaid: asks first, says it is not paid, no amount owed; paid: one click, in the list the usual question without the warning | — |
| Payment from the orders list | Preview, row menu and one selected order, unpaid, as somebody with `orders.payment.write`: hand over, mark delivered; pay later; an order for tomorrow; every method off; two orders together; offline, then again online; somebody else changes the order meanwhile | Payment and handover in one request; asks first, **Take payment first** is the main button; says the day; without a method, and for two orders, the question as before; one payment; says so, loads the newest version and can go on | — |
| Leaving the shop from the orders list | Preview, row menu and several orders: an unpaid delivery sent out with and without payment access; an order for tomorrow; one for tomorrow among orders for today; orders for different later days | Says how many are not paid, and "This order is for tomorrow." or how many are for a later day; confirming or packing them says neither | — |
| Payment and handover in one request | `/orders/{id}/handover` with a payment, without one, with 1 cent too much, with an old version, twice, and from two people at once | Both saved or neither; unpaid without a payment; the repeat changes nothing; the second person gets `409 STALE_VERSION` | — |
| Request without a retry key | `/payment` and `/refund` without `idempotencyKey`, with 15 and 65 characters; the same key with another amount or method | `422` asking to reload; `409 IDEMPOTENCY_CONFLICT`; nothing saved | — |
| Who may refund | Staff; Staff with `orders.refund`; Manager | `403`; saved; saved | OP-05 |
| Totals after a refund | Refund part; refund all; refund all of an order paid in part; then open Reports, Customers, Availability, the season and the dashboard | The litres and the order stay in every total; sales, spend, revenue, Booked and Collected drop by the refund, to 0 when all is refunded | — |
| Refund window | Last second of the last day; next second | Saved; `409 REFUND_WINDOW_CLOSED` without the override | OP-07, OP-08 |
| Refunded by a status change | `POST /orders/{id}/status` with `REFUNDED` on a picked-up or delivered order, as Admin, Manager and Staff | `409 INVALID_TRANSITION`; order, payments and audit unchanged | — |

The price form asks for an adjustment reason every time, also when staff set the first delivery fee.

## 9. Customers

**UI** `/admin/customers` · **API** `/customers`, `/customers/{id}`, `/customers/{id}/identity`, `/contact-confirmation`, `/retention-hold` · **Permissions** `customers.*` · **Rules** [customers](../product/customers.md) · **Tests** `customers-screen`, `record-conflicts`, `admin-customer-merge`, `customer-*`, `customers-ending`, `order-intake`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Match | Website order with a fitting name and the same phone, email or numeric Facebook ID | Linked to the profile, which stays unchanged | CI-03 |
| Conflict | Website order with a saved phone and another name, or with the phone of one profile and the email of another | Order saved without a customer; not confirmed before the answer | CI-04, CI-05 |
| Duplicate | Create with a known phone | `409 CUSTOMER_ALREADY_EXISTS` | CI-01 |
| Merge | Same versions, old version, different saved values; different names without `keepOtherName` | Merged; `409 STALE_VERSION`; asks which to keep; `422 VALIDATION_ERROR` | CI-08 |
| Merge protection | Duplicate with a later hold; duplicate with an active SMS confirmation and another phone | The merged profile has the hold; `409 CONFLICT_REVIEW`, and the other direction works | CI-13 |
| Possible duplicates | `040…` and `+358…`; an email in capitals; two forms of a Facebook address; "Keep both" from either side; then merge or erase one | Found with the reason; the kept pair is gone from the list, a third profile stays; a merge or erasing forgets the decision | — |
| Levels | 2, 3, 4 and 5 orders; 49,999 and 50 L; the first day of the period and the day before; each status; all time | Regular from 3, VIP from 5 or 50 L; only handed-over orders count; the count for an unsaved rule matches | — |
| Join on the screen | Different names, two people and one person; different language; swap the two; a profile changed meanwhile | Two keeps both names, one keeps the chosen one, second names stay; the choice and the tick are asked again after a swap; nothing joined until both are compared again | CI-15 |
| Second names | Add, correct, remove; the same name in other capitals; 1 letter; search each way; choose by the second name in a new order; an old version; somebody else adds a name meanwhile | Saved once; `422`; found, and the matching name is said; the order gets that name; `409 STALE_VERSION`; both names stay | CI-15 |
| Unsaved note | Reload, another customer, a colleague's note, erase | Kept; asks first; names them and shows their note before replacing it; gone (#807, #1118) | — |
| Two people | Both edit one profile; both save | The second person reads who changed which fields, and what they typed stays (#1118) | — |
| Level rule in Settings | Fewer VIP orders; regular not below VIP | New counts before saving; names the wrong number and asks for no count | — |
| Merge by phone | Identity route, both profiles without a phone | `409 CONFLICT_REVIEW`; both profiles unchanged | — |
| Edit after merge | Change the email, then order with the duplicate's old phone | Leads to the merged profile; no new profile | CI-14 |
| Hold | Reason of 2 and 3 characters | `422`; saved | CU-03, CU-04 |
| Totals | One 20 L order in each cancelled, declined, rejected and no-show status; a 10 L pickup next to a customer-cancelled 20 L delivery; as many pickups as deliveries | Ended orders add no litres or spend but stay in the history; the list and the profile show the same figures | — |
| Until when the data is kept | Handed over; cancelled, then archived and restored; no order; a confirmed contact; a hold; an open order; two joined profiles without an order; 29 February; the last day and the day after; Staff | 24 months after the order's day; the same, not moved; 24 months after the profile was added; 12 months after the contact; the day of the hold; no end; counted from the later profile; 28 February; kept, then found by the retention script; not shown (#1224) | — |
| Data ends soon | 3 months before the end and one day earlier; the day after the end; search, sort and pages; keep, hold on the current end and a day later, erase, a new order while erasing; an active hold; without `customers.anonymize`, `customers.read` or `customers.retention.manage`; a phone | In the list from 3 months before, nearest end first, the same people as the menu's number and the retention script; kept or erased customers leave the list; a day after the end is needed; nothing erased; no **Erase**; `403`, and no view or number (#1225) | — |
| Anonymize | Once; again through the API | Personal data gone, also second names and reviews, and a toast says so; no change, and the profile no longer offers it | CU-05 |
| Anonymize too early | Active hold; one order in each open status; hold that ended | `409 CUSTOMER_RETENTION_HOLD_ACTIVE`; `409 CUSTOMER_HAS_OPEN_ORDERS`; works | CU-08 |

## 10. Pickers

**UI** `/admin/pickers`, `/admin/pickers/trips`, `/admin/pickers/to-pay` · **API** `/pickers`, `/pickers/{id}`, `/picking-trips/{id}/purchases`, `/berry-purchases` · **Permissions** `pickers.read`, `pickers.manage`, `picking.write`, `picking.pay` · **Rules** [pickers](../product/pickers.md) · **Tests** `admin-picker-routes`, `admin-berry-purchase-routes`, `trips-screen`, `admin-portal-permissions`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Who sees it | Admin, Manager, Staff, Content creator; Manager without `pickers.manage` | Menu item and page for the first two; "You cannot open Pickers" and `403` for the others; the list with "You can look, but not change pickers" and no buttons | — |
| Adults in Finland | New picker without the tick; the API without `confirmedAdultInFinland` | Asks for the tick; `422`, nothing saved | — |
| Same number | Add `040 555 0141`, then `+358 40 555 0141`, `0405550141`; change another picker to it | `409 PICKER_PHONE_TAKEN` with "Open picker", which opens the first one | — |
| Statuses | Mark as called, Add to the team, Not now, Take out of the team; Called after In the team | Each saved with its toast, To decide in the menu drops; `409 INVALID_TRANSITION` | — |
| Two people | Both open Edit details; the first changes the town, the second the car | The second reads who changed the town, sees it, and keeps the car | — |
| Note | Write, reload, open another picker, a colleague's note | As the customer's note | — |
| Delete | Not now, then Delete for good; the API in another status | Asks first, then gone. `409 PICKER_HAS_UNPAID` while the shop owes them; once paid or cancelled, the records stay with the name, and the trip shows "Deleted picker" with the litres | — |
| Kept apart | A customer with the same number; change, delete the picker; erase the customer | The other record never changes | — |
| Audit | Add, change, note, status, delete | Five entries with the actor, without name, phone, town or note; hidden details without `pickers.read` | — |
| Record litres | Without the tick; no litres; `14` and `1,5` at 2,50 € and 2,00 €; the trip's day and the day before; a past trip; the same person twice; the price changed meanwhile; the connection lost, then Save again | Asks for both; 38 €; saved and `409 TRIP_NOT_YET`; saved; `409 PURCHASE_EXISTS`; "Load the latest version" keeps the litres and shows the new sum; one record (#1191) | — |
| Who pays | Staff with `picking.write` | Records litres without a payment choice; "You cannot open To pay" and `403` | — |
| Mark as paid | MobilePay; cash; a day before the berries; two people at once | Moves to Paid; the toast has the number for the receipt; refused; the second reads who did it | — |
| Cancel a record | Without a reason; a paid one; then record again | Asks for it; warns that the money moved and keeps the payment; saved with a new number | — |
| Download list | Paid, To pay, Cancelled and All of a year; a year without purchases; a name that starts with `=`; open the file in Excel in Finnish | One row for each purchase in its own columns, `å ä ö` right, no phone or reason; "There are no paid purchases in 2026."; shown as text; each download in the audit log (#1191) | — |
| Old purchases | Recorded, paid or cancelled 6 full years ago; the last day of the sixth year; unpaid; somebody else deleted them meanwhile | Yellow note in To pay, then gone; no note; never; "Close this and look at the list again." | — |
| Trip with litres | Change the trip; prices; cancel | Only the places; not offered, `409 TRIP_HAS_PURCHASES` | — |

## 11. Reviews

**UI** `/{locale}/reviews`, `/{locale}/reviews/write`, `/admin/reviews` · **API** `/api/public/reviews`, `/reviews`, `/reviews/visibility` · **Permissions** `reviews.*` · **Rules** [reviews](../product/reviews.md) · **Tests** `reviews`, `review-matching`, `reviews-api`, `review-conflicts`, `review-detail-permissions`, `reviews-screen`, `admin-list`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Text | 9, 10, 2,000, 2,001 characters | `422`, saved, saved, `422` | PRV-02 |
| Name | 1 character; none with anonymous on | `422`; saved | PRV-02, PRV-03 |
| Rating | 0, 1, 5, 6 | 1 to 5 | — |
| Consent to publish | Missing | `422` | — |
| Public answer | A contact of a buyer, then an unknown one | Both answer only `id` and `status`; the unknown one creates no customer | — |
| Which order | Order number, phone, email, Facebook username in each way to write it; order new, ready, picked up, delivered, refunded, cancelled; handed over 3 months ago, and a day more; two orders; a second review for one order; a contact of two customers; a person's name; an erased customer | Verified buyer only for a handed over order without a review, within 3 months (an order number: always). Otherwise Older order, Choose buyer or Not matched, with the reason | PRV-04 |
| Publish with an order | Two waiting reviews find one order: publish both; publish one from an old tab after its order was taken; take the tick away | The first gets it; `409 REVIEW_BUYER_CHANGED` and the list loads again; published without the badge and the order stays free | PRV-04 |
| Publish | Pending, approved, rejected, hidden | Only approved is public | RM-01, RM-03 |
| Feature | Staff; Manager on a pending review; on a published one with 4 and 5 stars; stop the only one | `403`; refused; no button and `422`; on the home page; that part of the home page is gone | RM-02 |
| Stars and words | Edit a published review; send other stars or another text through the API | Shown, but not as fields; `422` and nothing changes; the shop shows the customer's own words in both languages and every look | RM-12 |
| Decide | Publish or reject the first, a middle and the last review; the only one; on a phone | The next opens, else the one before; "All reviews are decided"; back to the list | — |
| Reject | Without a reason; with one, then edit the source | Asks for it; the reason stays | — |
| Choose the buyer (Link, Add, Edit) | "Ä", "&", "+", "040…", a Facebook address; fast typing; an API error; an order with a review or not handed over; a customer without an order; a content creator | Found; only the last search shows; says it did not work; cannot be chosen (`409` through the API); chosen; no search, and `403` through the API | CI-11 |
| Two people on one review | Open it in two sessions; reject it, or change its reply, source, name or buyer in the first; then publish, save, link or delete in the second | Nothing is overwritten: `409 STALE_VERSION`, who changed what, and the latest version; typed text stays | RM-11 |
| Show or hide reviews | Turn off, then open the audit log | One entry with the person, before and after | — |

## 12. Settings, theme and media

**UI** `/admin/settings` (Shop details, Pickup and delivery, Payment methods, Order sources, Refunds and cutoff, Customer levels, Customer data, Storefront), `/admin/theme`, `/admin/media` · **API** `/shop-settings`, `/fulfillment-locations`, `/payment-methods`, `/order-sources`, `/storefront-theme` · **Permissions** `settings.*`, `theme.manage`, `media.*` · **Rules** [settings](../product/settings-and-themes.md) · **Tests** `admin-shop-settings`, `settings-*`, `finnish-towns`, `photos-screen`, `storefront-theme*`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Cutoff time | `00:00`, `23:59`, `25:00` | Saved, saved, `422` | ST-01 |
| Count visits | Off (default), then on; open Cookies and the privacy notice in both languages | Off: nothing counted, neither text mentions counting. On: both do | ST-13 |
| Usual city | `po`, `aane`, a name in no list; `po` with another country | Up to six towns; Äänekoski; saved as typed; no suggestions | ST-12 |
| Old value | Send an `expected` value, or an `expectedUpdatedAt`, that changed | `409 STALE_VERSION` with the fields, the person and the time | ST-09 |
| Business ID | `1234567-1`, `1234567-8`, `12345-6`, empty | `422` with a field error for a wrong form or check digit; empty is saved | ST-01 |
| One save button | Change fields in two sections; make one wrong | Nothing is sent while a field is wrong; then both are saved | ST-10 |
| Leaving | Follow a menu link with a change | Leave and lose it, stay, or save and leave | ST-10 |
| Two people, different fields | Both save | Both saved | — |
| Refund window | 0, 1, 3, 7 and 2 days | `422` for 2 | OP-07 |
| Answer hours | No day; To not later than From | A message on the wrong field; nothing is saved | — |
| Payment methods | Turn off the last one | Refused | ST-03 |
| Channel key | Used twice; delete `WEBSITE` | `409 CONFLICT` | ST-05 |
| Default location | Delete it | Refused | ST-04 |
| Theme | Draft, publish, restore | The storefront changes only on publish and restore | ST-06 |
| Theme, first publish | Publish once, then Undo or go back in History | The theme from before is live again | ST-06 |
| Try in the shop | Choose a theme, press Try in the shop, open several pages in both languages, then Stop trying | Every page has the choice and the bar; another browser sees the live shop; after stopping, so does this one | ST-06 |
| Try in the shop, signed out | Sign out in the admin and load the shop again | The live shop, without the bar | ST-06 |
| New look | Publish Sato, open the pages, then History → The shop before the redesign → Go back | Sato is live; then the old shop again | — |
| Theme, two people | Choose a theme in two sessions, publish in the first | 409; nothing is published and the page shows the other choice | ST-06 |

## 13. Dashboard, notifications, reports and audit

**UI** `/admin`, `/admin/notifications`, `/admin/reports`, `/admin/audit` · **API** `/dashboard`, `/navigation-summary`, `/notifications`, `/reports/{report}`, `/audit`, `/automation/run` · **Permissions** `dashboard.read`, `notifications.read`, `reports.*`, `audit.*`; automation needs `orders.transition` · **Rules** [reports](../product/reports-and-dashboard.md), [notifications](../product/notifications-and-automation.md) · **Tests** `dashboard*`, `notifications*`, `reports`, `reports-screen`, `visits-report`, `audit*`

| Rule | Try | Expected | Case |
|---|---|---|---|
| Needs attention | A New order at 14 and 15 minutes; the dashboard | In the Orders view from 15 minutes; on the dashboard at once, yellow from 15 minutes | OPS-01 |
| Asks to cancel | A New order and a Confirmed one for next week whose customers ask to cancel; then keep one and cancel the other | "Asks to cancel" above the other orders, with Open and no Confirm; both in the Orders view and its count; gone after the decision | — |
| Finished day | Hand over and pay every order of today; then leave one unpaid; a day without orders | "Everything is handled" with See tomorrow and Plan capacity, each with its permission; the unpaid order; "Nothing needs you now." | — |
| Automation | Before and after 10:00 with a Confirmed order for today | Unchanged; Picking | OPS-03 |
| Automation | A Confirmed order for today that somebody changes during the run, with others beside it | The others move, reminders are created, and the dashboard names the order and the reason; the next run moves it | — |
| Automation | After 10:00 with Confirmed orders for today, one of which asks to cancel, before or during the run; then keep it; start another by hand | It stays Confirmed and under Needs you now, and the message says how many were left; after Keep, the next run moves it; by hand works | ALERT-11 |
| Automation | Before and after 19:00 with a Picking order for today | Nothing; a "Ready review" notification | — |
| Notifications | Open one; "Mark all as read" with and without a search; an order that is gone; a role without orders | Opens the order and reads it; the dialog says how many and that the orders still wait; no button; the message with "Mark as read" | — |
| Search everything (⌘K) | "äijälä", `040…`, a berry; each role; Enter and the arrow keys | Groups for the modules the role may open; the lists find the same | — |
| Read state | Two users | Each has their own | OPS-04 |
| Popups with a form | Change a value, then Escape, a click outside, the close button and Cancel; the same unchanged, and after a save | Asks first, starts on staying and keeps the text; closes at once | — |
| Report dates | Last day before first day, in the API and in the period dialog | `422`; the dialog says so and stays | OPS-05 |
| Report rights | Staff on sales, on capacity | `403`; `200` | OPS-06 |
| Season report | Order linked to another season | Counts in the linked season | — |
| Visits report | Count visits on; open shop pages signed out; reserve in the web shop; add an order as staff with the source Website; open Visits; then turn counting off | Openings beside one web shop reservation; no share or comparison for a period in which counting started; a note that visits are not counted now | OPS-11 |
| Payment day | Take cash today for an order for tomorrow; refund an old order today; payments report for today, then for tomorrow | Both today, under their method; nothing tomorrow | — |
| Payment report by outcome | API with `outcome` for picked-up, delivered, refunded and an outcome no order has; with dates and with a season; without `outcome` | Payments, refunds, net, counts, events and CSV cover only those orders; zeros and a header-only CSV when none match | — |
| Audit | Any change, then open its event | Who, what, when to the second by the shop's clock, before and after; the record opens while it exists | OPS-07 |
| Audit without access to customers or orders | Open an event about a customer or an order | "Hidden" in the row, the missing permission in the event, no stored details, no link | — |
| No names in new entries | Delete an order; edit, answer and delete a review; add and rename a user; then open each event and "Everything stored" | Who did it by name in the event; no name, email or review text in what is stored | — |
| Audit link | Open `/admin/audit?open=<id>` of an old event, then of an ID that does not exist | The event, although the list shows the last 7 days; "This event does not exist" | — |
| CSV | A name that starts with `=` | Starts with `'` | OL-19 |
