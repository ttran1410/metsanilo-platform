---
status: current
area: pickers
code:
  - src/domain/pickers.ts
  - src/domain/picker-values.ts
  - src/domain/picker-prices.ts
  - src/domain/picker-price-values.ts
  - src/app/api/admin/picker-prices
  - src/app/admin/settings/picker-prices.tsx
  - src/app/privacy-notice.tsx
  - src/app/api/admin/pickers
  - src/app/admin/pickers
  - src/app/admin/shared/record-note.tsx
last_verified: 2026-12-31
---

# Pickers

People who want to pick berries with the shop (#1182). An admin or manager sees everybody who wants to pick, answers them, and adds a person who called. This is the first step of the [picker team plan](../design/pickers/plan.md) (#1185). The page in the shop, the private link, trips and purchases come in later issues.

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
| `message` | What the person wrote in the shop's form. Empty until the form exists (#1186) |
| `note` | Only for the admin. The picker never sees it |
| `status` | `NEW` (New), `CALLED` (Called), `TEAM` (In the team), `DECLINED` (Not now) |

Being 18 or over and living in Finland is a rule, not a field: New picker asks for it, and the server refuses a person without it (`confirmedAdultInFinland`). Language, the answers of somebody who signs up again, and the private link come with #1186 and #1190.

### Kept apart from customers

A picker who is also a customer is two records with nothing between them. Changing, deleting or erasing one never touches the other, so when somebody asks the shop to delete everything, look in both. `CUSTOMER_RECORDS` therefore has no step for `pickers`, and `tests/customer-records.test.ts` lists the table as kept apart.

## Statuses

| From | To |
|---|---|
| New | Called, In the team, Not now |
| Called | In the team, Not now |
| In the team | Not now ("Take out of the team", after a question) |
| Not now | In the team |

Nothing goes back to New: only the shop's form will give it. A person added by hand starts as Called. Any other move answers `INVALID_TRANSITION`.

### Deleting

Delete for good asks first and removes the person. The screen offers it only in Not now, as in the prototype. The server allows it in any status, because nothing blocks it yet: when purchases exist, #1191 must refuse a picker with purchases there (`deletePicker`).

## Old pickers (#1187)

The privacy notice has a part "Pickers" (Poimijat) in Finnish and English. It shows whatever the settings say, because the shop holds the data also when nobody can sign up. Its times are the rules below, from `APPLICATION_KEPT_MONTHS` and `FORMER_TEAM_KEPT_MONTHS` in `picker-values.ts`.

| Who | Old when | Counted from |
|---|---|---|
| Never in the team (New, Called, Not now) | More than 12 months | The later of the day they were added and their last status change ("our last answer"). A note or a changed detail does not count |
| Was in the team, now Not now | More than 24 months | The last day they left the team |
| In the team | Never | |

Days are the shop's days, counted like customers (`addCalendarMonths`): kept on the last day, old the next. Who was ever in the team, and when they left, comes from the `from` and `to` of `picker.status_changed`, which nothing deletes. Nothing is deleted by itself.

- To readers with `pickers.manage`, the list shows a yellow note in All, To decide and Not now: "**2 applications are older than 12 months.** The privacy notice says that they are deleted." When some of them were in the team it says "3 pickers are past the time in the privacy notice." It is a warning that can wait ([rules](../design/admin-redesign/rules.md#messages)): it can be closed and comes back the next day. The picture has no close button.
- See and delete lists the names with the day they were added, last answered or left the team. Delete for good sends the pickers shown with their versions. The server decides again in one transaction and deletes only those still old. If any of them changed meanwhile, for example joined the team, it deletes nothing and answers `STALE_VERSION`.
- Until trips and purchases exist, nobody has anything that must be kept, so old pickers are deleted. #1190 and #1191 change this: see [technical design](../design/pickers/technical.md#deleting-old-pickers).

## Screen (`/admin/pickers`)

It works like [Customers](customers.md): the same list, preview, note and dialogs.

- Pickers is in the menu under Daily work, after Customers, with To decide and its number (`pickersToDecideCount` from `/api/admin/navigation-summary`). On a phone it opens from Menu.
- Views: All, To decide (New and Called), In the team, Not now. Search by name, phone or town; filters Can come and Car. The counts are for the whole shop.
- Rows come New first, then Called, In the team and Not now, the newest first in each, as in the prototype.
- The preview has the phone with Call and Text message, the message, the note, the details, and the next step: Add to the team, and Mark as called for New. Its ⋮ menu and the row's have Edit details, Copy phone number, Not now, Take out of the team and Delete for good, by status. On a phone the preview is the whole page.
- A number that another picker has is refused with "Open picker".
- A change somebody else saved first says who changed what, keeps what was typed here, and shows the other change. The note works as the customer's note (`RecordNote`).

## API

| Route | Permission | Does |
|---|---|---|
| `GET /api/admin/pickers` | `pickers.read` | List: `q`, `view` (`all`, `decide`, `team`, `declined`), `canCome` (`weekdays`, `evenings`, `weekends`), `car` (`yes`, `no`), `page`, `pageSize`. Answers `items`, `total`, the page, and `summary` with the count of each view |
| `POST /api/admin/pickers` | `pickers.manage` | Adds a picker as Called. Needs `confirmedAdultInFinland: true` |
| `GET /api/admin/pickers/{id}` | `pickers.read` | One picker |
| `PATCH /api/admin/pickers/{id}` | `pickers.manage` | `action`: `update` (every detail), `note`, or `status`. Each needs `expectedVersion` and takes `expectedUpdatedAt` |
| `DELETE /api/admin/pickers/{id}?expectedVersion=N` | `pickers.manage` | Deletes for good |
| `GET /api/admin/pickers/old` | `pickers.manage` | `items`: the old pickers with `id`, `name`, `version`, `reason` (`ADDED`, `ANSWERED`, `LEFT_TEAM`) and `since`, the shop's day the time counts from |
| `DELETE /api/admin/pickers/old` | `pickers.manage` | Body `pickers: [{ id, expectedVersion }]`, 1 to 500. Answers `deleted`, the number deleted |

| Code | When |
|---|---|
| `PICKER_PHONE_TAKEN` (409) | Another picker has the number. `detail.pickerId` names them |
| `STALE_VERSION` (409) | Somebody saved first. `detail` names who and which fields |
| `INVALID_TRANSITION` (409) | The status cannot follow the current one |
| `VALIDATION_ERROR` (422) | Wrong input, a wrong phone number (`fieldErrors.mobile`), or no confirmation of age and home |

## Audit

`picker.created`, `picker.updated` (field names only), `picker.note_saved`, `picker.status_changed` (from and to), `picker.deleted` and `picker.old_deleted` (`count`, `applications`, `formerTeam`, and no picker IDs), with the real actor. They never hold the name, phone, town, message or note. Their details show only to readers with `pickers.read`, the audit log's area Pickers filters them, and they are in the Personal data view.

## Picker prices (#1188)

What the shop usually pays a picker for one litre of each berry, by the two quality levels, and what the levels mean. Settings, [Picker prices](settings-and-themes.md#settings-workspace-adminsettings) shows them to readers with `settings.read` and `pickers.read`; `pickers.manage` changes them. Somebody with only `pickers.read` sees them read-only, with the usual note; `settings.operational` decides nothing here.

- **These are only starting values.** A trip (#1189) must copy both prices when it is made, and a purchase (#1191) keeps its own, so changing a usual price never touches a trip or a purchase.
- `picker_prices` has one row for each berry that ever had a price: `cleanCents` and `needsCleaningCents`, cents for one litre, and a version. After the release there are no rows, so every price is empty.
- Each price is empty or more than 0 and at most 10000 cents (100 €). Needs cleaning may be empty, which means the shop buys only clean ones; it is never above Clean and never filled in without Clean. The page and the server check the same rules (`pickerPriceProblems`), and the table has the same check.
- The page shows a price as `2,50` and takes `2,50`, `2.50` or `2,5`. Emptying both keeps the row and counts up its version.
- The list has every berry that is not archived, hidden ones too, in the products' order. An archived berry keeps its row, so its price is back when it is restored. Deleting a berry deletes its row with it.
- What the two levels mean, in Finnish and English, are four columns of `shops` (`pickerCleanFi`, …), 1 to 200 letters. They start with the texts the owner approved with the plan. Pickers will read them next to the price.
- The section has no search, so it has no "no match" state. Without berries it says to add one in Products, with a link for readers with `catalog.product.read`.
- Each berry and the texts are separate records of the one Save button. When only one berry was changed by somebody else meanwhile, the rest is saved and the message names that berry, the person and the time.

| Route | Permission | Does |
|---|---|---|
| `GET /api/admin/picker-prices` | `pickers.read` | Every berry not archived: `productId`, `nameFi`, `nameEn`, `color`, `cleanCents`, `needsCleaningCents`, `version` (0 without a row) and `updatedAt` |
| `PUT /api/admin/picker-prices/{productId}` | `pickers.manage` | Both prices, `expectedVersion` (0 for a berry without a price) and `expectedUpdatedAt`. An archived or unknown berry answers `NOT_FOUND` |
| `GET /api/admin/picker-prices/levels` | `pickers.read` | `cleanFi`, `cleanEn`, `needsCleaningFi`, `needsCleaningEn` |
| `PUT /api/admin/picker-prices/levels` | `pickers.manage` | The changed texts, and `expected` with the texts that were loaded. A text somebody else changed answers `STALE_VERSION` naming only that text |

`picker_price.changed` (entity `picker_price`, the berry's ID, its English name, and `before` and `after` cents of the prices that changed) and `picker_levels.changed` (entity `picker_levels`, `before` and `after` of the texts that changed) are in the audit log's area Pickers, and price changes also in the Money view. Neither holds any picker's data.

## Release

Release #1185 together with #1187, so the privacy notice speaks about pickers when the first one is saved.
