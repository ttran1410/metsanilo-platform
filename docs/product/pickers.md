---
status: current
area: pickers
code:
  - src/domain/pickers.ts
  - src/domain/picker-links.ts
  - src/app/api/public/picker
  - src/app/[locale]/picker
  - src/app/[locale]/_shop/picker-own-page.tsx
  - src/domain/picker-values.ts
  - src/domain/picker-prices.ts
  - src/domain/picker-price-values.ts
  - src/app/api/admin/picker-prices
  - src/app/admin/settings/picker-prices.tsx
  - src/app/privacy-notice.tsx
  - src/app/api/admin/pickers
  - src/app/admin/pickers
  - src/app/admin/shared/record-note.tsx
  - src/app/api/public/picker-applications
  - src/app/[locale]/become-a-picker
  - src/app/[locale]/_shop/picker-sign-up.tsx
  - src/app/[locale]/_shop/picker-words.ts
  - src/domain/picking-trips.ts
  - src/domain/picking-trip-values.ts
  - src/app/api/admin/picking-trips
  - src/app/admin/pickers/trips
  - src/domain/berry-purchases.ts
  - src/domain/berry-purchase-values.ts
  - src/app/api/admin/berry-purchases
  - src/app/admin/pickers/to-pay
last_verified: 2026-12-31
---

# Pickers

People who want to pick berries with the shop (#1182). Somebody signs up on the page "Become a picker" in the shop (#1186), and an admin or manager sees everybody who wants to pick, answers them, and adds a person who called (#1185). The team answers trips (#1189) through a private link (#1190). Staff record the litres the shop buys, and an admin or manager pays them (#1191).

## Who sees it

| Permission | Gives | Default |
|---|---|---|
| `pickers.read` | The Pickers area, its menu item and the number beside To decide | Admin, Manager |
| `pickers.manage` | New picker, Edit details, the note, the status and Delete for good | Admin, Manager |

Staff and Content creator have neither, and the server refuses them. Without `pickers.manage` the list says "You can look, but not change pickers." A picker is not a user: pickers never sign in.

## A picker (`pickers`)

| Field | Holds |
|---|---|
| `name`, `town` | As written, at least 2 characters |
| `mobile` | As [`readPhone`](customers.md) saves it, such as `+358405550141`. One number belongs to one picker in the shop, whatever way it was typed |
| `weekdays`, `evenings`, `weekends` | When the person can come. At least one |
| `hasCar`, `experience` | `OFTEN` (shown as "A lot"), `SOMETIMES` or `NEVER` |
| `message` | What the person wrote in the shop's form, if anything |
| `language` | `fi` or `en`: the language of the shop's form. Empty for a person added by hand |
| `pendingAnswersJson`, `pendingAt` | The answers of a later sign-up from the same number, and when it came: see [Signing up again](#signing-up-again) |
| `applicationKey` | The request key of the last sign-up from the form, so sending again never signs up twice. Never shown in the admin |
| `note` | Only for the admin. The picker never sees it |
| `status` | `NEW` (New), `CALLED` (Called), `TEAM` (In the team), `DECLINED` (Not now) |

Being 18 or over and living in Finland is a rule, not a field: New picker and the shop's form ask for it, and the server refuses a person without it (`confirmedAdultInFinland`).

## The page in the shop (#1186)

"Become a picker" (`/fi/become-a-picker`, `/en/become-a-picker`) says what the team is, which berries the shop buys, with the two quality texts from [Picker prices](#picker-prices-1188), and why it pays less than the shop price. Its form asks in three steps: name, phone with the country and town; when, car and experience; a message and the age and home. Back keeps what was typed, and so does a change of language. The page and form are shared by every look (`_shop/picker-sign-up.tsx`); each look gives only its frame and classes (`picker` in `Look`). The link stands at the bottom of every page, next to About us, never in the menu at the top.

**On and off.** The tick "Become a picker" in Settings, Storefront, Pages (`shops.pickersVisible`, off after the release). The page, its link and the route read it on the server through `getStorefrontShop`, also while the web shop is paused; only `true` counts as on. The [website chat](../design/inbox-chat-waiting-list/chatbot.md#what-it-answers-and-where-each-answer-comes-from) answers a question about becoming a picker with a button to the page while it is on, and without one while it is off (#1471).

| While it is off | What happens |
|---|---|
| Links in the shop | None, in either language and any look |
| The address | The shop's normal "page not found", without a title of its own |
| Somebody filling in the form | Sending answers `NOT_AVAILABLE`: "We take no new pickers now". What they typed stays |
| The team, and people who applied | Nothing changes |
| Pickers in the admin | A note says the page is hidden, with a button to Settings for readers of Settings |

**What a stranger can learn.** Nothing about who is a picker. A new number, a known number in any status, and a sign-up the trap field caught all get the same `201 { received: true }`. Only a number that is wrong in itself is told (`fieldErrors.mobile`: too short, too long, a service number). The same request key again changes nothing, whatever it carries. The browser makes the key each time the form opens, and keeps it for another try after a lost answer, also in the other language; so a second person on the same device has a key of their own (#1420). The route allows 5 sends in 15 minutes from one connection (`limitRequests`), and a hidden field named so that no browser fills it in (`PICKER_TRAP_FIELD`) catches robots.

### Signing up again

A sign-up from a known number keeps the details as they are. Its answers (name, town, times, car, experience, message, language) wait in `pendingAnswersJson`, and a later one replaces them. Somebody in Not now goes back to New, with `picker.status_changed` by `public`; that is the only way back to New. New, Called and In the team keep their status. The list shows "New answers" in place of the status, and the preview shows "Signed up again" with each changed answer, such as "**Pori**, was Nakkila". "Use new answers" or "Keep old" ends it.

### The notification

Every sign-up, from a new or a known number, makes one notification "New picker application", "Somebody signed up in the shop.", without a name. It opens the person (`/admin/pickers?open=`), and after the picker is deleted it stays without a link. Only readers with `pickers.read` see it: the list, its count, the bell, opening it and marking it read leave it out for everybody else ([notifications](notifications-and-automation.md)).

### Kept apart from customers

A picker who is also a customer is two records with nothing between them. Changing, deleting or erasing one never touches the other, so when somebody asks the shop to delete everything, look in both. `CUSTOMER_RECORDS` therefore has no step for `pickers`, and `tests/customer-records.test.ts` lists the table as kept apart.

## Statuses

| From | To |
|---|---|
| New | Called, In the team, Not now |
| Called | In the team, Not now |
| In the team | Not now ("Take out of the team", after a question) |
| Not now | In the team |

Nothing goes back to New, except a sign-up in the shop from somebody in Not now. A person added by hand starts as Called. Any other move answers `INVALID_TRANSITION`.

### Deleting

Delete for good asks first and removes the person. The screen offers it only in Not now, as in the prototype. The server allows it in any status, except while the shop owes the person money: `PICKER_HAS_UNPAID`, because staff need the phone to pay. Pay or cancel in To pay first.

The phone, the other details, the link and the answers to trips go. **What the shop bought from the person stays**, with the name on the record and without a connection to anybody (`picker_id` empty), because bookkeeping needs it. The trip then shows "Deleted picker" with the litres, without the name, and stays locked as before.

## Old pickers (#1187)

The privacy notice has a part "Pickers" (Poimijat) in Finnish and English. It shows whatever the settings say, because the shop holds the data also when nobody can sign up. Its times are the rules below, from `APPLICATION_KEPT_MONTHS` and `FORMER_TEAM_KEPT_MONTHS` in `picker-values.ts`.

| Who | Old when | Counted from |
|---|---|---|
| Never in the team (New, Called, Not now) | More than 12 months | The latest of the day they were added, their last status change ("our last answer") and their last sign-up in the shop (`pendingAt`). A note or a changed detail does not count |
| Former team member | More than 24 months, or 12 months after a later sign-up if that keeps them longer | The later of leaving the team and the date of the last trip they answered, including no, phone answers and cancelled trips |
| In the team | Never | |

Days are the shop's days, counted like customers (`addCalendarMonths`): kept on the last day, old the next. Who was ever in the team, and when they left, comes from the `from` and `to` of `picker.status_changed`, which nothing deletes. Nothing is deleted by itself.

- To readers with `pickers.manage`, the list shows a yellow note in All, To decide and Not now: "**2 applications are older than 12 months.** The privacy notice says that they are deleted." When some of them were in the team it says "3 pickers are past the time in the privacy notice." It is a warning that can wait ([rules](../design/admin-redesign/rules.md#messages)): it can be closed and comes back the next day. The picture has no close button.
- See and delete lists each name with the date and reason that determine when to delete it, including `LAST_TRIP` when a trip was later than departure. Delete for good sends the pickers shown with their versions. The server decides again in one transaction and deletes only those still old. If any of them changed meanwhile, for example joined the team, it deletes nothing and answers `STALE_VERSION`.
- Deletion removes the link and all trip answers. What the shop bought from them stays, as in [Deleting](#deleting). Whom the shop still owes money is not in the note or the list until it is paid, however old; To pay shows them. An unpaid purchase recorded while the dialog is open answers `STALE_VERSION`, and nobody is deleted.
- A purchase does not start the 24 months: selling needs somebody in the team or an answer to that trip, and a day that is not in the future, so its day is never later than the two that count.

## Screen (`/admin/pickers`)

It works like [Customers](customers.md): the same list, preview, note and dialogs.

- Pickers is in the menu under Daily work, after Customers, with To decide and its number (`pickersToDecideCount` from `/api/admin/navigation-summary`). On a phone it opens from Menu.
- Views: All, To decide (New and Called), In the team, Not now. Search by name, phone or town; filters Can come and Car. The counts are for the whole shop.
- Rows come New first, then Called, In the team and Not now, the newest first in each, as in the prototype.
- The preview has the phone with Call and Text message (only Call for a [landline](waiting-list.md)), the message, the note, the details, and the next step: Add to the team, and Mark as called for New. Its ⋮ menu and the row's have Edit details, Copy phone number, Not now, Take out of the team and Delete for good, by status. On a phone the preview is the whole page.
- A number that another picker has is refused with "Open picker".
- A change somebody else saved first says who changed what, keeps what was typed here, and shows the other change. The note works as the customer's note (`RecordNote`).

## API

| Route | Permission | Does |
|---|---|---|
| `GET /api/admin/pickers` | `pickers.read` | List: `q`, `view` (`all`, `decide`, `team`, `declined`), `canCome` (`weekdays`, `evenings`, `weekends`), `car` (`yes`, `no`), `page`, `pageSize`. Answers `items`, `total`, the page, `summary` with the count of each view, and `pageVisible`: whether people can sign up in the shop |
| `POST /api/admin/pickers` | `pickers.manage` | Adds a picker as Called. Needs `confirmedAdultInFinland: true` |
| `GET /api/admin/pickers/{id}` | `pickers.read` | One picker |
| `PATCH /api/admin/pickers/{id}` | `pickers.manage` | `action`: `update` (every detail), `note`, `status`, or `answers` with `choice` `use` or `keep`. Each needs `expectedVersion` and takes `expectedUpdatedAt` |
| `DELETE /api/admin/pickers/{id}?expectedVersion=N` | `pickers.manage` | Deletes for good |
| `GET /api/admin/pickers/old` | `pickers.manage` | `items`: the old pickers with `id`, `name`, `version`, `reason` (`ADDED`, `ANSWERED`, `SIGNED_UP_AGAIN`, `LEFT_TEAM`, `LAST_TRIP`) and `since`, the shop's day the time counts from |
| `POST /api/public/picker-applications` | None; same origin, 16 KB, 5 in 15 minutes | The shop's form. Answers `201 { received: true }`, `NOT_AVAILABLE` (404) while the page is off, or `VALIDATION_ERROR` (422) |
| `DELETE /api/admin/pickers/old` | `pickers.manage` | Body `pickers: [{ id, expectedVersion }]`, 1 to 500. Answers `deleted`, the number deleted |

| Code | When |
|---|---|
| `PICKER_PHONE_TAKEN` (409) | Another picker has the number. `detail.pickerId` names them |
| `STALE_VERSION` (409) | Somebody saved first. `detail` names who and which fields |
| `INVALID_TRANSITION` (409) | The status cannot follow the current one |
| `PICKER_HAS_UNPAID` (409) | Delete for good, but the shop still owes this person for berries |
| `NO_NEW_ANSWERS` (409) | Use or keep, but somebody already chose |
| `VALIDATION_ERROR` (422) | Wrong input, a wrong phone number (`fieldErrors.mobile`), or no confirmation of age and home |

## Audit

`picker.created`, `picker.applied` and `picker.applied_again` (by `public`, with the status), `picker.answers_used` (field names only), `picker.answers_kept`, `picker.updated` (field names only), `picker.note_saved`, `picker.status_changed` (from and to), `picker.deleted` and `picker.old_deleted` (`count`, `applications`, `formerTeam`, and no picker IDs), with the real actor. They never hold the name, phone, town, message or note. Their details show only to readers with `pickers.read`, the audit log's area Pickers filters them, and they are in the Personal data view.

## Picker prices (#1188)

What the shop usually pays a picker for one litre of each berry, by the two quality levels, and what the levels mean. Settings, [Picker prices](settings-and-themes.md#settings-workspace-adminsettings) shows them to readers with `settings.read` and `pickers.read`; `pickers.manage` changes them. Somebody with only `pickers.read` sees them read-only, with the usual note; `settings.operational` decides nothing here.

- **These are only starting values.** A trip (#1189) copies both prices when it is made, and a purchase (#1191) keeps its own, so changing a usual price never touches a trip or a purchase.
- `picker_prices` has one row for each berry that ever had a price: `cleanCents` and `needsCleaningCents`, cents for one litre, and a version. After the release there are no rows, so every price is empty.
- Each price is empty or more than 0 and at most 10000 cents (100 €). Needs cleaning may be empty, which means the shop buys only clean ones; it is never above Clean and never filled in without Clean. The page and the server check the same rules (`pickerPriceProblems`), and the table has the same check.
- The page shows a price as `2,50` and takes `2,50`, `2.50` or `2,5`. Emptying both keeps the row and counts up its version.
- The list has every berry that is not archived, hidden ones too, in the products' order. An archived berry keeps its row, so its price is back when it is restored. Deleting a berry deletes its row with it.
- What the two levels mean, in Finnish and English, are four columns of `shops` (`pickerCleanFi`, …), 1 to 200 letters. They start with the texts the owner approved with the plan. Pickers read them next to the price.
- The section has no search, so it has no "no match" state. Without berries it says to add one in Products, with a link for readers with `catalog.product.read`.
- Each berry and the texts are separate records of the one Save button. When only one berry was changed by somebody else meanwhile, the rest is saved and the message names that berry, the person and the time.

| Route | Permission | Does |
|---|---|---|
| `GET /api/admin/picker-prices` | `pickers.read` | Every berry not archived: `productId`, `nameFi`, `nameEn`, `color`, `cleanCents`, `needsCleaningCents`, `version` (0 without a row) and `updatedAt` |
| `PUT /api/admin/picker-prices/{productId}` | `pickers.manage` | Both prices, `expectedVersion` (0 for a berry without a price) and `expectedUpdatedAt`. An archived or unknown berry answers `NOT_FOUND` |
| `GET /api/admin/picker-prices/levels` | `pickers.read` | `cleanFi`, `cleanEn`, `needsCleaningFi`, `needsCleaningEn` |
| `PUT /api/admin/picker-prices/levels` | `pickers.manage` | The changed texts, and `expected` with the texts that were loaded. A text somebody else changed answers `STALE_VERSION` naming only that text |

`picker_price.changed` (entity `picker_price`, the berry's ID, its English name, and `before` and `after` cents of the prices that changed) and `picker_levels.changed` (entity `picker_levels`, `before` and `after` of the texts that changed) are in the audit log's area Pickers, and price changes also in the Money view. Neither holds any picker's data.

## The picker's own page (#1190)

In Pickers, open a team member and choose **Send the private link**. Edit the message in their language (Finnish by default), leaving `[linkki]` where the address belongs. Copy the message or open SMS or WhatsApp. Staff send it themselves. The shop stores no message. **Make a new link** invalidates the old one immediately after confirmation. Leaving the team clears the link, even if the person rejoins. There is no calendar expiry.

Anyone with the link can see the first name, trips from today onwards, places left, prices, quality descriptions and that person's answers. They can answer until the start time in the shop's timezone. Staff can still record a phone answer that day. A lower price or changed day, time or meeting place keeps the place and shows the old and new details. Only people holding a place see a cancelled trip. Neither pausing reservations nor hiding sign-up hides the private page.

**Your berries** (Marjasi, #1191) comes before the trips once the shop has bought something this calendar year, or still owes for an older day: the day, berry, litres, price and sum of each level, the number, and "We pay you soon", "Paid" or "Cancelled", never the reason. The total of the year leaves out cancelled records.

| Route | Access and result |
|---|---|
| `POST /api/admin/pickers/{id}/link` | `pickers.manage`. `{}` gets or creates the link, `{"renew":true}` replaces it. Returns `path`, `locale`, `shopName`. `PICKER_NOT_IN_TEAM` (409) outside the team. `picker.link_created` records the actor and whether this replaced a link, never the address. |
| `GET /api/public/picker/{token}` | Same data as `/{locale}/picker/{token}`. Together 120 opens per connection in 15 minutes. All unusable links give `NOT_FOUND` (404) in the API and the same anonymous help page in the shop. |
| `PUT /api/public/picker/{token}/trips/{id}` | Same origin, 1 KiB, 30 tries per connection in 15 minutes. Send `answer` (`COMING` or `NOT_COMING`) and `tripVersion`. Returns the updated page. `answerTrip` records source `PICKER`. On a conflict (409), including `STALE_VERSION` or `TRIP_STARTED`, reload before answering again. |

Both public limits return `TOO_MANY_REQUESTS` (429). The owner accepted the privacy text on 31 December 2026.

## Trips (#1189)

Pickers, Trips (`/admin/pickers/trips`) plans a day of picking for one berry and shows who is coming. It works like Seasons: every trip in a list beside the open one, `?open=<id>` names it, and the phone shows the list as a row of chips.

- **Who sees what.** `picking.read` opens the page and shows the trips, the names of the team and their answers, but never a phone number. `picking.write` writes a yes or a no that somebody said on the phone, and [records litres](#litres-and-payments-1191). `pickers.manage` makes, changes, prices and cancels trips, and copies the text for the group. Admin and Manager have all three; Staff get them only when an admin gives them. The menu shows Pickers to anybody with `pickers.read` or `picking.read`, with To decide, Trips and To pay (`picking.pay`) as shortcuts; somebody with only `picking.read` goes straight to Trips, and somebody with only `picking.pay` to To pay.
- **A trip** is a berry that is not archived, a day from today on, a start and an end (the end after the start), a meeting place (2 to 200 letters) and 1 to 99 places. It copies the usual prices when it is made, so changing them in Settings never touches it. Clean needs a price; Needs cleaning may be empty, which means only clean berries are bought. New trip fills in the usual prices of the berry and the meeting place of the latest trip, and pressing it twice makes one trip (idempotency key). Saving again with other details after a lost answer is refused, and the form sends staff to the list.
- **Answers.** Coming and Asked again hold a place; Can't come does not. A yes is written with one statement that counts the places of the others, so two people can never take the last place. A full trip refuses the yes, and the page says "This trip is full. Add a place first, then write the answer." with Change the trip. An answer never raises the trip's version, so two people writing answers for two pickers do not refuse each other.
- **Changes.** Another day, time or meeting place, or a lower price, asks everybody who said yes again in the same transaction: they become Asked again and keep their places. More places, or a higher price, asks nobody. Fewer places than are held is refused (`TOO_FEW_PLACES`, `fieldErrors.places`). The trip shows "Changed for this trip. Usually …" when its prices differ from the usual ones.
- **Cancelled and past trips** cannot change and take no answers; their answers stay. A past trip still takes litres. The list hides trips before today behind "Show N past".
- **Leaving the team.** Their places on trips still to come are free again in the same transaction (PICK-17, #1495): the answer becomes Can't come, and the audit log has an `answer_recorded` with the source `LEFT_TEAM`. Trips that have started, passed or were cancelled keep the answer. The row stays and says "Not in the team"; for such a person only a No by phone can be written. Coming back does not bring the places back. The questions before Take out of the team and Delete say how many coming trips the person holds a place on. Deleting a picker deletes their answers.
- **Copy a text for the group** puts the trip in Finnish and then English on the clipboard, for a group chat: the berry, day and time, meeting place, the prices, and the free places or "The trip is full". It has no names and no links.

| Route | Permission | Does |
|---|---|---|
| `GET /api/admin/picking-trips` | `picking.read` | `items` (berry, colour, day, times, meeting place, places, status, `coming`, `askedAgain`) oldest first, and the shop's `today` |
| `POST /api/admin/picking-trips` | `pickers.manage` | `productId`, `businessDate`, `startTime`, `endTime`, `meetingPlace`, `places`, `cleanCents`, `needsCleaningCents`, `idempotencyKey`. An archived berry answers `PRODUCT_ARCHIVED` |
| `GET /api/admin/picking-trips/{id}` | `picking.read` | The trip, the usual prices now (`usual`), the texts of the `levels`, `today`, and `people`: the team and anybody with an answer, each with `inTeam`, `answer`, `byPhone` and the `litres` bought, never the sum or whether they are paid |
| `PATCH /api/admin/picking-trips/{id}` | `pickers.manage` | `action`: `change` (day, times, place, places), `prices`, or `cancel`, each with `expectedVersion`. `change` and `prices` answer `askedAgain`, how many were asked again |
| `PUT /api/admin/picking-trips/{id}/answers/{pickerId}` | `picking.write` | `answer` `COMING` or `NOT_COMING`, and `expectedVersion`, the trip's version the person saw |

| Code | When |
|---|---|
| `TRIP_FULL` (409) | No place left for a yes |
| `TOO_FEW_PLACES` (409) | Fewer places than people holding one |
| `TRIP_CANCELLED`, `TRIP_PAST` (409) | The trip can no longer change or take answers |
| `TRIP_STARTED` (409) | The picker answers on their own page after the start time; staff may still write an answer that day |
| `PICKER_NOT_IN_TEAM` (409) | A yes, or a first answer, for somebody out of the team |
| `PRODUCT_ARCHIVED` (409) | A new trip for an archived berry |
| `IDEMPOTENCY_CONFLICT` (409) | The same key again with other details: an earlier try saved a trip, which the list shows |
| `STALE_VERSION` (409) | The trip changed since it was read |
| `TRIP_HAS_PURCHASES` (409) | Another day, time, place or price, or cancelling, while litres are recorded on the trip. Its places can change |

`picking_trip.created`, `.changed` (`before`, `after` and `askedAgain`), `.prices_changed` (also in the Money view), `.cancelled` and `.answer_recorded` (picker ID, from, to and source; also in Personal data) are in the audit log's area Pickers, with picker IDs only, never a name or phone. A trip keeps its berry: `getProductUsage` counts trips, so a berry with a trip cannot be deleted, only archived.

## Litres and payments (#1191)

The shop buys the berries that pass the quality check. A purchase (`berry_purchases`) is one record of what one picker sold on one day, and the shop's voucher for bookkeeping. The money moves outside the system: with MobilePay, cash or bank transfer. The admin only writes down that it moved.

- **Who may.** `picking.write` records litres on a trip. `picking.pay` (high risk) opens To pay, records berries without a trip, marks as paid, cancels, downloads the list and deletes old purchases. Admin and Manager have both; Staff get them only from an admin. Somebody with only `picking.write` sees the litres of each person and the sum in the dialog, but no payment choice and not what the shop owes.
- **On a trip.** "Record litres" stands beside everybody who is coming, and in the ⋮ menu of the others: from the trip's day on, without a last day, for the team and for anybody who answered the trip. One record that is not cancelled for each person and trip (`PURCHASE_EXISTS`). The price is the trip's own.
- **Without a trip.** "New purchase" in To pay: somebody in the team, a berry with a usual price, and a day from 31 days ago to today. The price is the usual one and cannot be changed there.
- **The quality check** must be ticked. The server refuses litres without it, too. The browser never sends a price: it sends the version it saw, and another version answers `STALE_VERSION`, so nobody saves a sum they did not see. "Load the latest version" keeps what was typed and shows the new sum.
- **Sum.** Litres are whole millilitres, at most 500 L for each level. Each level is rounded to a whole cent, half a cent up, and then added, so the lines always add up (`levelCents`, `purchaseCents`).
- **Number**, such as `2027-014`: counted for each year in which the record is written. A cancelled record keeps its number, and no number is used twice.
- **The name and the prices are copied** to the record, so a later change of the picker, the trip or Settings never changes it.
- **Paying.** Mark as paid takes the way and the day the money moved, from the day of the berries to today. Two people cannot mark one record in two ways (`PURCHASE_PAID` names who did it). It cannot be undone: a wrong one is cancelled and written again. After cash, the admin asks for a paper receipt signed by the picker with the number on it. The payment methods in Settings are for customers and decide nothing here.
- **Cancelling** needs a reason. The record leaves every sum and stays under Cancelled, also with its payment: the shop agrees about the money with the picker. The picker sees that it was cancelled, not why. Afterwards the right litres can be recorded again.
- **A trip with litres** changes only its places. Its berry and a berry bought without a trip cannot be deleted from Products, only archived.
- **To pay** (`/admin/pickers/to-pay`) has the views To pay (the oldest day first), Paid and Cancelled (the newest first), a search by the name on the record and a filter by berry. The foot of the list adds up every match, on all pages. The number beside it in the menu is `purchasesToPayCount`.
- **Saved once.** The form's idempotency key finds a record that was already saved before anything else is checked, so saving again after a lost answer is safe, also when the trip changed or somebody paid meanwhile.
- **The list for the accountant.** "Download list" (in the ⋮ menu on a phone) asks the year and Paid, To pay, Cancelled or All. The year is the calendar year of the day of the berries, as in the picker's own total. The file `metsanilo-poimijaostot-2027.csv` has one row for each purchase, by day and number: number, day, name, berry, litres and price of each level, sum, state, day and way of payment, and the day it was cancelled. Its words are Finnish, with semicolons, decimal commas and a byte order mark, because Excel in Finnish shows the other exports in one column. It never has the phone, who worked, or why a record was cancelled. The copies outside the system are for the shop and the accountant to delete.
- **Kept for 6 years** (`PURCHASE_KEPT_YEARS`), from the end of the latest year the purchase was recorded, paid or cancelled in: recorded in December 2027 and paid in January 2028, it is old from 1 January 2035. An unpaid one is never old. This expects the shop's financial year to be the calendar year. Nothing is deleted by itself: To pay shows a yellow note, and its dialog counts the old purchases of each year. The server counts again, and another number answers `STALE_VERSION`.
- **Not here:** Reports, Availability and orders do not know what was bought.

| Route | Permission | Does |
|---|---|---|
| `POST /api/admin/picking-trips/{id}/purchases` | `picking.write`; `paidMethod` also `picking.pay` | `pickerId`, `cleanMl`, `needsCleaningMl`, `qualityPassed: true`, `expectedVersion` of the trip, `idempotencyKey`, and `paidMethod` when it is paid at once. Answers `id` and `number` |
| `GET /api/admin/berry-purchases` | `picking.pay` | `view` (`to_pay`, `paid`, `cancelled`), `q`, `berry`, `page`, `pageSize`. Also `totalCents` of every match, `summary` with the count of each view, the `berries` to filter by, and the `years` with purchases |
| `GET /api/admin/berry-purchases/form` | `picking.pay` | For New purchase: names of the team without phones, berries with a usual price and its version, texts of the levels, `today` and `firstDay` |
| `POST /api/admin/berry-purchases` | `picking.pay` | As on a trip, with `productId`, `businessDate` and `priceVersion` in place of `expectedVersion` |
| `GET /api/admin/berry-purchases/{id}` | `picking.pay` | One purchase, with who recorded, paid and cancelled it |
| `PATCH /api/admin/berry-purchases/{id}` | `picking.pay` | `action`: `pay` with `method` and `paidOn`, or `cancel` with `reason` (2 to 500 letters), each with `expectedVersion` |
| `POST /api/admin/berry-purchases/export` | `picking.pay` | `year` and `which` (`paid`, `to_pay`, `cancelled`, `all`). Answers the file. A POST, because the same transaction writes the audit entry |
| `GET /api/admin/berry-purchases/old` | `picking.pay` | Old purchases: `count`, and `years` with `year`, `count` and `totalCents` without cancelled ones |
| `DELETE /api/admin/berry-purchases/old` | `picking.pay` | Deletes them. `count` is the number the person saw. Answers `deleted` |

| Code | When |
|---|---|
| `TRIP_NOT_YET` (409) | The trip's day has not come |
| `PURCHASE_EXISTS` (409) | The person already has litres on this trip |
| `PURCHASE_PAID`, `PURCHASE_CANCELLED` (409) | Somebody already did it. The message names them |
| `PRICE_MISSING` (409) | The berry has no usual price |
| `NO_PURCHASES` (404) | Nothing to download for this year and choice. The audit log then has no entry |
| `PICKER_NOT_IN_TEAM`, `TRIP_CANCELLED`, `PRODUCT_ARCHIVED`, `IDEMPOTENCY_CONFLICT`, `STALE_VERSION` (409) | As for [trips](#trips-1189) |

`berry_purchase.recorded`, `.paid` and `.cancelled` are in the audit log's area Pickers, in Money and in Personal data. They hold the picker's ID, the number, litres, prices, sum and way, never the name, the phone or the reason, which is on the record. Their details show only to readers with `picking.pay`. `.list_downloaded` (year, choice and number of rows) and `.old_deleted` (number and years) are about many purchases, so they open To pay.

The owner accepted on 31 December 2026 what the record holds, the 6 years, and the privacy sentences about them, the accountant and deleting the other details. Before the release the accountant confirms the record, the 6 years and the calendar year, and somebody opens one file in the accountant's Excel.

## Release

Release #1185 together with #1187, so the privacy notice speaks about pickers when the first one is saved. #1186 goes out with the page off; the owner accepted its three privacy sentences on 31 December 2026.
