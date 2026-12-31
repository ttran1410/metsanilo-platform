---
status: current
area: pickers
code:
  - src/domain/pickers.ts
  - src/domain/picker-values.ts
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

| Code | When |
|---|---|
| `PICKER_PHONE_TAKEN` (409) | Another picker has the number. `detail.pickerId` names them |
| `STALE_VERSION` (409) | Somebody saved first. `detail` names who and which fields |
| `INVALID_TRANSITION` (409) | The status cannot follow the current one |
| `VALIDATION_ERROR` (422) | Wrong input, a wrong phone number (`fieldErrors.mobile`), or no confirmation of age and home |

## Audit

`picker.created`, `picker.updated` (field names only), `picker.note_saved`, `picker.status_changed` (from and to) and `picker.deleted`, with the real actor. They never hold the name, phone, town, message or note. Their details show only to readers with `pickers.read`, the audit log's area Pickers filters them, and they are in the Personal data view.

## Release

Release #1185 together with #1187, so the privacy notice speaks about pickers when the first one is saved.
