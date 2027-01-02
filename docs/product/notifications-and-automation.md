---
status: current
area: notifications
code:
  - src/domain/notifications.ts
  - src/domain/notification-filters.ts
  - src/domain/notification-filter-limits.ts
  - src/domain/admin-notification-actions.ts
  - src/domain/operations.ts
  - src/domain/admin-automation-actions.ts
  - src/domain/order-intake.ts
  - src/app/api/admin/notifications
  - src/app/api/admin/automation/run/route.ts
  - src/app/admin/notifications
  - src/domain/waiting-list.ts
  - src/domain/inbox/conversations.ts
last_verified: 2027-01-02
---

# Notifications and automation

Notifications are in-app alerts for staff (there is no email, SMS, or push). They are shared shop events, while read/unread state is personal per staff user. Time-based automation — moving today's confirmed orders to picking and raising overdue reminders — runs only when an operator clicks **Run automation** on the dashboard; nothing runs on a schedule.

## Notification events (`notifications`)

| Category | Created by | Event key |
| --- | --- | --- |
| `NEW_ORDER` | Public order intake | `order:{id}:new:v1` |
| `NEW_ORDER_OVERDUE` | Automation: order `NEW` ≥ 15 minutes | `order:{id}:new-overdue:v1` |
| `READY_REVIEW` | Automation: today's order still `PICKING` at/after 19:00 shop time | `order:{id}:ready-review:v1` |
| `NEW_PICKER` | The "Become a picker" form, also new answers from a known number (#1186) | `picker:{id}:applied:{random}`, one per sign-up |
| `WAITING_LIST_FREE` | A change that frees litres, or a harvest activated with free days, when somebody on the waiting list is to be contacted now (#1197, #1209). `{date}` is the day they wait for, or the one found for "any new day" | `waiting-list:{productId}:{date}:{hash of the people}`, one per group of people |
| `NEW_CONVERSATION` | A message in the website chat that starts a conversation, or opens a closed one again (#1203) | `conversation:{id}:{messageId}` |
| `CANCEL_ASKED` | The customer asks on the order's page to cancel (#1221). The title says "Customer can't come", or "Customer can't take the delivery" | `order:{id}:cancel-asked:{version}`, one per request |

- Event keys are unique per shop; re-creating the same event is a no-op.
- Events are kept independently of linked orders.
- `outbox_jobs` exists in the schema but nothing writes or reads it.
- `NEW_PICKER` is shown, counted and marked read only for users with `pickers.read`. It names no person; its link opens the picker at `/admin/pickers?open={id}`. When the picker is deleted, the notification stays without a link ([pickers](pickers.md)).
- `WAITING_LIST_FREE` is shown, counted and marked read only for users with `waiting_list.read`. It says how many people can get which berry on which day, never who; its link opens `/admin/waiting-list` ([waiting list](waiting-list.md#when-litres-come-free)).
- `NEW_CONVERSATION` is shown, counted and marked read only for users with `inbox.read`, and only while the shop has a conversation. It names no person and quotes nothing; its link opens `/admin/inbox` ([inbox](inbox.md#the-dashboard-and-the-bell-1203)).
- `CANCEL_ASKED` names the order number and no person. It opens the order, where staff [cancel or keep it](orders.md#asking-to-cancel-1221).

## Read state

- Read state is stored per shop + notification + user in `notification_reads`. The page, unread counts, the bell and bulk actions all use the current user's rows.
- There is no shared read state. Migration 0045 created no read rows, so every notification started unread for every user; migrations 0048 and 0049 removed the legacy shared `notifications.read_at` index and column without copying its values into anyone's personal read state.
- Single read/unread (`POST /notifications/{id}/read|unread`): reads the event and the user's row, changes only that row, writes the audit — one transaction. Already in the requested state → no-op, keeps `readAt`, no audit. A concurrent change that breaks the precondition → `409 CONFLICT`, no audit.
- Bulk mark-read inserts rows only for the user's matching unread events with one summary audit; zero matches → no-op without audit. The audit says whether a search was used (`searched`), not what was searched, which can be a customer's name (#742).
- For users with `orders.read`, a notification whose order no longer exists stays in All history as historical, but is excluded from Unread/Read views, unread counts and bulk actions, with no read-state or order action. Without `orders.read`, order availability is unknown and not exposed.

## The page (`/admin/notifications`, `notifications.read`)

- The bell in the header opens it; a blue dot on the bell means that something is unread (#961).
- Two views with counts, Unread and All, then search (order or customer) and the type. It is the shared list, so all of it stays in the address; `state` and `category` keep the names older links use.
- A row says what happened, the order's number, customer and berry, and when: the time today, Yesterday, or the day, in the shop's timezone. On a phone the number is left out.
- A new order that still waits for the answer to [who is ordering](orders.md#customer-identity-review) says **New order, choose the customer**, until somebody answers or the order is no longer new (#921). This needs `orders.read`.
- It loads again every 30 seconds, like the bell, and when the tab is looked at again.
- A click reads it and opens its order. The order opens also when marking it as read fails. The button says **Open and confirm** when the order is still new and the person has `orders.transition`, else **Open**. A request to cancel always says **Open**.
- Without a page the person may open, the row shows the message and **Mark as read**. A notification whose order is gone stays under All, without a button.
- **Mark all as read** asks first, with the number, and says that the orders still wait. With a search or a type it covers only those that match, and says so.
- Marking one as unread again is only in the API; the page does not offer it.

## Search and filters

- Search matches the title and body and, with `orders.read`, the order's number, customer and phone, for both list and filtered bulk actions. It follows the same rules as the [order list](orders.md#order-list).
- With `orders.read` each item has `order` (number, customer, status, berry, litres, and `needsCustomer: true` while a `NEW` order waits for staff to say who ordered); it is `null` without the permission or when the order is gone. `allCount` counts every notification of the shop, whatever is searched or filtered. `pageSize` is 25, 50 or 100 (20 when absent); another number → `422`.
- Shared normalization: category and search trimmed; empty or `ALL` = no filter; state case-normalized; category > 80 or search > 120 chars → `422` (no truncation). The search input enforces 120.
- A page past the last match is clamped to the last valid page (page 1 if none) and returned; the page shows that page number.

## Automation runner (`runAutomation`, `src/domain/operations.ts`)

- Trigger: `POST /api/admin/automation/run` (`orders.transition`) from the dashboard's **Run automation** ([decision 0006](../decisions/0006-manual-time-based-automation.md)). The button first says what the run does, and it starts only when the person goes on (#938). No cron, scheduler, or worker exists.
- Steps, using the shop timezone:
  1. If hour ≥ 10: each of today's `CONFIRMED` orders → `PICKING`, except an order whose customer [asked to cancel](orders.md#asking-to-cancel-1221). It stays until staff cancel or keep it; after Keep, the next run moves it (#1505). A request that comes during the run counts too.

  No step touches a [test order](orders.md#test-orders), and a test order makes no notification.
  2. Each `NEW` order older than 15 minutes → `NEW_ORDER_OVERDUE` notification.
  3. If hour ≥ 19: each of today's `PICKING` orders → `READY_REVIEW` notification.
- First writes `automation.run_started` (trigger `MANUAL` or `SCHEDULED`, business date); a manual run records the operator as actor.
- Transitions run as actor `system`; their `order.status_changed` details carry `automationRun` (run ID, trigger, initiator).
- An order that the shop refuses to move (a 4xx, such as one somebody changed during the run) does not stop the others or the reminders (#816). The next run takes it again if it is still confirmed. An unexpected failure stops the run with `500`; orders moved before it stay moved. A locked database is tried again first.
- Returns run ID, date, hour, counts (`picking`, `askedToCancel`, `overdueReminders`, `readyReminders`), and `notMoved`: `{ id, publicReference, code, reason }` for each order that was refused. The dashboard then shows "2 being picked, 1 not." with each number and reason, in the words of the [bulk status change](orders.md#delete-archive-batches), and a link when it is one order. Orders left because the customer asked to cancel are not among these: the message after the run says how many, and they stay under Needs you now.
