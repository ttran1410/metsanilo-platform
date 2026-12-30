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
last_verified: 2026-12-30
---

# Notifications and automation

Notifications are in-app alerts for staff (there is no email, SMS, or push). They are shared shop events, while read/unread state is personal per staff user. Time-based automation — moving today's confirmed orders to picking and raising overdue reminders — runs only when an operator clicks **Run automation** on the dashboard; nothing runs on a schedule.

## Notification events (`notifications`)

| Category | Created by | Severity | Event key |
| --- | --- | --- | --- |
| `NEW_ORDER` | Public order intake | standard | `order:{id}:new:v1` |
| `NEW_ORDER_OVERDUE` | Automation: order `NEW` ≥ 15 minutes | high | `order:{id}:new-overdue:v1` |
| `READY_REVIEW` | Automation: today's order still `PICKING` at/after 19:00 shop time | high | `order:{id}:ready-review:v1` |

- Event keys are unique per shop; re-creating the same event is a no-op.
- Events are kept independently of linked orders.
- `outbox_jobs` exists in the schema but nothing writes or reads it.

## Read state

- Read state is stored per shop + notification + user in `notification_reads`. The page, the unread count on the bell and bulk actions all use the current user's rows.
- There is no shared read state. Migration 0045 created no read rows, so every notification started unread for every user; migrations 0048 and 0049 removed the legacy shared `notifications.read_at` index and column without copying its values into anyone's personal read state.
- Single read/unread (`POST /notifications/{id}/read|unread`): reads the event and the user's row, changes only that row, writes the audit — one transaction. Already in the requested state → no-op, keeps `readAt`, no audit. A concurrent change that breaks the precondition → `409 CONFLICT`, no audit.
- Bulk mark-read inserts rows only for the user's matching unread events with one summary audit; zero matches → no-op without audit. The audit says whether a search was used (`searched`), not what was searched, which can be a customer's name (#742).
- For users with `orders.read`, a notification whose order no longer exists stays in All history as historical, but is excluded from Unread/Read views, unread counts, and bulk actions, with no read-state or order action. Without `orders.read`, order availability is unknown and not exposed.

## Notifications page (`/admin/notifications`, `notifications.read`)

- The bell in the header leads here. It has a dot while something is unread, and its name says how many (#961).
- Two views: **Unread** and **All**. A row says what happened, and the order's number, customer, berry and litres. An order that was deleted says so.
- Opening a row or its button leads to the order and marks the notification read. The button says **Open and confirm** when the order is new and the person has `orders.transition`. A row that leads nowhere, such as every order row without `orders.read`, has **Mark as read** instead.
- **Mark all as read** marks what the current search and type show. It asks first and says how many; the orders do not change.
- When marking fails, the page says so and the dot stays. The page has no way back to unread; only the API has it.

### Search and filters

- Search matches the title and body and, with `orders.read`, the order's number, customer and phone, for both list and filtered bulk actions. It follows the same rules as the [order list](orders.md#order-list).
- With `orders.read` each item has `order` (number, customer, status, berry, litres); it is `null` without the permission or when the order is gone. `allCount` counts every notification of the shop, whatever is searched or filtered. `pageSize` is 25, 50 or 100 (20 when absent); another number → `422`.
- Shared normalization: category and search trimmed; empty or `ALL` = no filter; state/severity case-normalized; category > 80 or search > 160 chars → `422` (no truncation), the same limit as the search field of every list.
- A page past the last match is clamped to the last valid page (page 1 if none) and returned.

## Automation runner (`runAutomation`, `src/domain/operations.ts`)

- Trigger: `POST /api/admin/automation/run` (`orders.transition`) from the dashboard's **Run automation** ([decision 0006](../decisions/0006-manual-time-based-automation.md)). No cron, scheduler, or worker exists.
- Steps, using the shop timezone:
  1. If hour ≥ 10: each of today's `CONFIRMED` orders → `PICKING`.
  2. Each `NEW` order older than 15 minutes → `NEW_ORDER_OVERDUE` notification.
  3. If hour ≥ 19: each of today's `PICKING` orders → `READY_REVIEW` notification.
- First writes `automation.run_started` (trigger `MANUAL` or `SCHEDULED`, business date); a manual run records the operator as actor.
- Transitions run as actor `system`; their `order.status_changed` details carry `automationRun` (run ID, trigger, initiator).
- Returns run ID, date, hour, and counts.
