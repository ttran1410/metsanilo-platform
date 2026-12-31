---
status: future
area: design
code:
  - src/db/schema.ts
  - src/lib/permissions.ts
  - src/domain/availability.ts
  - src/domain/notifications.ts
  - src/domain/page-visits.ts
  - src/domain/products.ts
  - src/domain/phone-number.ts
  - src/app/phone-field.tsx
  - src/app/privacy-notice.tsx
  - src/app/api/admin/shop-settings/route.ts
  - src/app/api/public
last_verified: 2026-12-31
---

# Picker team: technical design

The list, sign-up, retention, prices, trips and private links (#1185–1190) are built and described in [pickers](../../product/pickers.md). Purchases, the download, the 6 years and removing details are built in #1191. What people see and why is in [plan.md](plan.md).

## New tables

| Table | Holds |
|---|---|
| `pickers` | Built in #1185: name, mobile, town, times (`weekdays`, `evenings`, `weekends`), car, experience, message, note, status `NEW` `CALLED` `TEAM` `DECLINED`, version. The mobile is unique in the shop. Language, the new answers from a known number in `pending_answers_json` and `pending_at`, and the request key `application_key` came with #1186. Migration 0074 adds nullable `link_token` with a unique index (#1190) |
| `picker_prices` | Built in #1188 and described in [pickers](../../product/pickers.md#picker-prices-1188): one row per product, usual clean price and needs-cleaning price in cents per litre, the second may be empty, version. Only a starting value: #1189 must copy both prices into the trip, so a later change never touches a trip |
| `picking_trips` | Built in #1189 and described in [pickers](../../product/pickers.md#trips-1189): product, day, start and end time, meeting place, places, its own copy of the two prices, status `PLANNED` `CANCELLED`, version, idempotency key |
| `picking_trip_answers` | Built in #1189: one row per trip and picker: `COMING`, `NOT_COMING` or `ASKED_AGAIN`, with the time, the day, place and prices the person said yes to, and who wrote it: the picker, or the staff member who took the call |
| `berry_purchases` | Built in #1191 and described in [pickers](../../product/pickers.md#litres-and-payments-1191): number, picker and their name, trip or none, product, day, millilitres and price for each level, total in cents, who recorded, paid and cancelled it and when, way, day of payment, reason, idempotency key. One purchase that is not cancelled for each trip and picker |

The short texts about each level are four columns of `shops`, in Finnish and English (#1188). They are read and saved through `/api/admin/picker-prices/levels` with the pickers' permissions, not through the shop settings, so `settings.operational` does not decide what pickers read. Two levels are two columns, which is the simplest. A third level would need a migration.

## The page setting

- New column `shops.pickersVisible`, default `false`. It joins `howItWorksVisible`, `aboutUsVisible` and `reviewsVisible` in the settings route, the audit log and the conflict message. It needs `settings.operational`, like the others.
- The page and `POST /api/public/picker-applications` both check it on the server. The private page `/picker/[token]` never does.
- Add it to `getStorefrontShop`, which How it works, About us and Reviews use since #1160. It also works while the web shop is paused. Do not use `getPublicCatalog`, which reads the whole catalog. The three pages count a value that cannot be read as on. This one must count it as off.
- Add the new link and flag to `tests/storefront-nav-visibility.test.tsx`, for every page, and to the shared rules for the five looks. “The shop before the redesign” in History needs the link too.
- The help text in Settings changes to “A page that is off has no links in the shop and cannot be opened”, because this link is at the bottom of the page and not in the menu.
- [Visit counts](../../product/overview.md#visit-counts-1252): the public page (#1186) passes `opening: { page: "BECOME_A_PICKER", from }` to `showLook`, with `from` from the address. The private page (#1190) must pass `opening: null`.

## Permissions

`pickers.read` and `pickers.manage` are in use since #1185, in their own group Pickers, and `picking.read` and `picking.write` since #1189 (see the trips and write an answer by phone; Staff do not get them). `picking.pay` (#1191) keeps recording litres and paying separate. Admin and Manager get all of them. Changing prices, usual or for one trip, needs `pickers.manage`, not `picking.write`. Cancelling a record and downloading the list need `picking.pay`, which is in `HIGH_RISK_PERMISSIONS`.

## API

| Route | Does |
|---|---|
| `POST /api/public/picker-applications` | Send the form. The answer never tells whether a phone number is already known |
| `POST /api/admin/pickers/[id]/link` | Get or make the private link, `renew: true` replaces it. Requires `pickers.manage` |
| `GET /api/public/picker/[token]` | First name, quality levels, trips, own answers, places left, and own purchases (#1191) |
| `PUT /api/public/picker/[token]/trips/[id]` | Coming or not coming and the version seen. Refuse old versions and answers from the start time onwards |
| `/api/admin/pickers` | List, open, add, change details and note, use or keep new answers, change status, new link, delete one or all that are too old |
| `/api/admin/picker-prices` | Built in #1188: read the usual prices, save one berry with `expectedVersion`, and read and save the texts of the levels under `/levels` |
| `/api/admin/picking-trips` | Built in #1189: list, create, change, change prices, cancel, write an answer for somebody who called |
| `/api/admin/picking-trips/[id]/purchases` | Built in #1191: record litres on a trip, with `picking.write` |
| `/api/admin/berry-purchases` | Built in #1191: list, record without a trip, mark as paid, cancel with a reason, `/export` for the accountant, `/old` for purchases past the 6 years |

## Deleting old pickers

`findOldPickers` compares the latest departure from `picker.status_changed` with the latest trip date across all answers, including phone answers and cancellations. A later application can extend retention. Staff delete the records after the reminder ([rules](../../product/pickers.md#old-pickers-1187)). The notice includes the changes through #1190.

| Issue | Deletion rule | Privacy text |
|---|---|---|
| #1186 the form | A new application from a known number restarts the 12 months, as a status change does (`pending_at`, or a `picker.status_changed` back to New). The 12 months then count from the later of the application, the new answers and our last answer | Add the free message, the language, and that the form asks the age and home. Say that sending is refused while the page is off. The part stays when the page is off |
| #1189 trips | Nothing changes: deleting a picker deletes their answers | Added in #1189 and accepted by the owner: the trips a picker said yes or no to, with the day, time, place and price they accepted (what), and that staff with the right to trips see the name and the answers but not the phone (who sees) |
| #1190 trips and the link | The 24 months count from the later of leaving the team and the last trip they answered | Add the private link: who can open it, and that a new link stops the old one |
| #1191 part A | A picker with purchases was never deleted. Part B replaced this | Added and accepted by the owner on 31 December 2026: the litres, prices and payments, the account number that is asked for but not stored, who sees them, and that the name stays on the purchase for bookkeeping. It names no number of years |
| #1191 part B | After the same 24 months, or when the person asks, everything but the name on the purchases is deleted, unless the shop owes them money. The day of a purchase is never later than leaving the team and the last trip they answered, so it needs no rule. `findOldPurchases`: a purchase is deleted 6 years after the end of the latest year it was recorded, paid or cancelled in | Added and accepted by the owner on 31 December 2026: the 6 years, the accountant who gets the list, and deleting the other details once everything is paid or cancelled |

## Safety

- Every query is limited to this shop. Every admin route checks its permission on the server.
- The last place on a trip is counted inside one transaction, so two people cannot both take it.
- Pressing Save twice records the litres once, and pressing Send twice signs up once. Both carry an idempotency key.
- Changing the day, time or place and asking people again happen in one transaction. Fewer places than people who said yes is refused.
- A purchase without `qualityPassed: true` is refused on the server, not only in the dialog.
- A trip that has started takes no more answers from the private page.
- `notifications.read` opens every notification today, whatever it is about. The list, the count, opening one and marking it as read must leave out `NEW_PICKER` for anybody without `pickers.read`. The text has no personal data, because notifications are never deleted.
- `getProductUsage` counts trips and purchases, so `deleteProduct` refuses. Trips are built (#1189). The usual price of a berry is deleted with it (built in #1188).
- The phone goes through `readPhone` and the shared `PhoneField`, in the shop and in the admin.
- The list for Excel uses `csvTextCell` and has a header row. Each download is in the audit log.
- Lowering a price and asking people again happen in one transaction. An answer given to an old price is refused, and the page shows the new one.
- The server takes the price from the trip, never from the browser.
- Every price change is in the audit log with the old and the new price.
- `src/lib/private-link.ts` makes the secret. The link has no fixed last day. Leaving the team or replacing it stops it ([private links](../../architecture/system.md#private-links)).
- The form has a hidden trap field and a request limit. The private page and GET share 120 opens per 15 minutes per connection; answers have a separate limit of 30.
- The audit log records who accepted, recorded, paid and cancelled, without the picker's name or phone.
- A picker the shop owes money cannot be deleted. The refusal, emptying `picker_id` and the delete are one transaction, and the foreign key refuses an unpaid purchase that slips past. The name stays on the purchase as long as bookkeeping keeps it.
