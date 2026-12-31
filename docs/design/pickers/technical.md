---
status: future
area: design
code:
  - src/db/schema.ts
  - src/lib/permissions.ts
  - src/domain/availability.ts
  - src/domain/notifications.ts
  - src/domain/products.ts
  - src/domain/phone-number.ts
  - src/app/phone-field.tsx
  - src/app/privacy-notice.tsx
  - src/app/api/admin/shop-settings/route.ts
  - src/app/api/public
last_verified: 2026-12-31
---

# Picker team: technical design

For the person or tool that builds it. The `pickers` table, `pickers.read`, `pickers.manage` and `/api/admin/pickers` are built (#1185) and described in [pickers](../../product/pickers.md); everything else is not built yet, and its names are proposals. What people see and why is in [plan.md](plan.md).

## New tables

| Table | Holds |
|---|---|
| `pickers` | Built in #1185: name, mobile, town, times (`weekdays`, `evenings`, `weekends`), car, experience, message, note, status `NEW` `CALLED` `TEAM` `DECLINED`, version. The mobile is unique in the shop. Still to add: language and the new answers from a known number, which wait in `pending_answers_json` and `pending_at` until somebody chooses (#1186), and the link token (#1190) |
| `picker_prices` | One row per product: usual clean price and needs-cleaning price in cents per litre. The second may be empty. Version |
| `picking_trips` | Product, day, start and end time, meeting place, places, its own copy of the two prices, status `PLANNED` `CANCELLED`, version |
| `picking_trip_answers` | One row per trip and picker: `COMING`, `NOT_COMING` or `ASKED_AGAIN`, with the time, the day, place and prices the person said yes to, and who wrote it: the picker, or the staff member who took the call |
| `berry_purchases` | Picker, trip (empty when there was none), product, day, millilitres and price for each level, total in cents as it was that day, paid time, way and person, who checked and recorded it, cancelled time, person and reason, idempotency key. One purchase that is not cancelled for each trip and picker |

The short texts about each level live with the shop settings, in Finnish and English. Two levels are two columns, which is the simplest. A third level would need a migration.

## The page setting

- New column `shops.pickersVisible`, default `false`. It joins `howItWorksVisible`, `aboutUsVisible` and `reviewsVisible` in the settings route, the audit log and the conflict message. It needs `settings.operational`, like the others.
- The page and `POST /api/public/picker-applications` both check it on the server. The private page `/picker/[token]` never does.
- Add it to `getStorefrontShop`, which How it works, About us and Reviews use since #1160. It also works while the web shop is paused. Do not use `getPublicCatalog`, which reads the whole catalog. The three pages count a value that cannot be read as on. This one must count it as off.
- Add the new link and flag to `tests/storefront-nav-visibility.test.tsx`, for every page, and to the shared rules for the five looks. “The shop before the redesign” in History needs the link too.
- The help text in Settings changes to “A page that is off has no links in the shop and cannot be opened”, because this link is at the bottom of the page and not in the menu.

## Permissions

`pickers.read` and `pickers.manage` are in use since #1185, in their own group Pickers. The code still reserves `picking.read` and `picking.write`. Add `picking.pay`, so that recording litres and paying are separate. Admin and Manager get all of them. Changing prices, usual or for one trip, needs `pickers.manage`, not `picking.write`. Cancelling a record and downloading the list need `picking.pay`, which belongs in `HIGH_RISK_PERMISSIONS`. Move the two `picking` names out of `COMING_SOON_PERMISSIONS` when something checks them.

## API

| Route | Does |
|---|---|
| `POST /api/public/picker-applications` | Send the form. The answer never tells whether a phone number is already known |
| `GET /api/public/picker/[token]` | The picker's own page: first name, trips, places left, own purchases |
| `PUT /api/public/picker/[token]/trips/[id]` | Coming or not coming |
| `/api/admin/pickers` | List, open, add, change details and note, use or keep new answers, change status, new link, delete one or all that are too old |
| `/api/admin/picker-prices` | Read and save the usual prices, with `expectedVersion` |
| `/api/admin/picking-trips` | List, create, change, change prices, cancel, write an answer for somebody who called |
| `/api/admin/berry-purchases` | Record, mark as paid, cancel with a reason, export |

## Safety

- Every query is limited to this shop. Every admin route checks its permission on the server.
- The last place on a trip is counted inside one transaction, so two people cannot both take it.
- Pressing Save twice records the litres once, and pressing Send twice signs up once. Both carry an idempotency key.
- Changing the day, time or place and asking people again happen in one transaction. Fewer places than people who said yes is refused.
- A purchase without `qualityPassed: true` is refused on the server, not only in the dialog.
- A trip that has started takes no more answers from the private page.
- `notifications.read` opens every notification today, whatever it is about. The list, the count, opening one and marking it as read must leave out `NEW_PICKER` for anybody without `pickers.read`. The text has no personal data, because notifications are never deleted.
- `getProductUsage` counts trips and purchases, so `deleteProduct` refuses. The usual price of a berry is deleted with it.
- The phone goes through `readPhone` and the shared `PhoneField`, in the shop and in the admin.
- The list for Excel uses `csvTextCell` and has a header row. Each download is in the audit log.
- Lowering a price and asking people again happen in one transaction. An answer given to an old price is refused, and the page shows the new one.
- The server takes the price from the trip, never from the browser.
- Every price change is in the audit log with the old and the new price.
- The link is long and random, hidden from search engines, and never written to logs.
- The form has a hidden trap field and a limit on sending. Public forms have no limit today, so this one must bring it.
- The audit log records who accepted, recorded, paid and cancelled, without the picker's name or phone.
- A picker with purchases cannot be deleted, only made nameless when the time has passed.
