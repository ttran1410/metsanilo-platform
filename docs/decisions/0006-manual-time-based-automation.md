---
status: current
area: decisions
code:
  - src/domain/operations.ts
  - src/app/api/admin/automation/run/route.ts
last_verified: 2027-01-02
---

# ADR-0006: Run time-based automation manually until a scheduler is chosen

## Status

Accepted on 2026-12-19 by the repository owner as an interim decision. Revisit
it before relying on automation for unattended operation (see "Revisit").

## Context

`runAutomation` in `src/domain/operations.ts` holds the shop's time-based
workflow rules. All times are in the shop's timezone:

- From 10:00, confirmed orders due today move to `PICKING`, except an order
  whose customer asked to cancel (#1505).
- A `NEW` order older than 15 minutes raises a "New order overdue" in-app
  notification.
- From 19:00, orders due today that are still `PICKING` raise a "Ready review
  required" notification.

The only trigger is `POST /api/admin/automation/run`, which the Dashboard's
**Run automation** button calls. The route requires `orders.transition`. The
repository has no scheduler, and the Vercel project has no cron jobs. The
project is on the Vercel Hobby plan, where cron jobs run at most once a day,
which cannot serve a 15-minute reminder. The other options are a GitHub
Actions schedule that calls a protected endpoint, a paid Vercel plan, or an
external scheduler. Each adds machine credentials or cost, and a GitHub
schedule that changes production conflicts with the
[CI/CD process](../engineering/release.md), where workflows never mutate
production.

## Decision

Time-based automation runs only when an operator starts it. No scheduler,
cron, or worker is configured.

- Staff with `orders.transition` click **Run automation** on the Dashboard
  during the working day: at least once after 10:00 to start picking today's
  confirmed orders, regularly while new orders arrive, and once after 19:00
  for the ready review.
- Each run writes an `automation.run_started` audit entry that names the
  operator. Transitions are executed by `system` and link back to the run
  (see [notifications and automation](../product/notifications-and-automation.md)).
- Runs are safe to repeat. Reminders are de-duplicated per order and event,
  and an order that already moved is not selected again. When two runs
  overlap, each order moves once; a run names the orders it could not move
  because the other one was first (#816).
- Without a run, nothing happens automatically: orders stay `CONFIRMED` and
  no overdue or ready-review reminder appears.

The application no longer writes `outbox_jobs` (#445), so no queued work is
waiting for a consumer. Durable media cleanup (#473) and retention also have
no scheduled execution under this decision.

## Consequences

- Workflow timing depends on staff running automation. A missed run delays
  picking and hides overdue orders until someone opens the Dashboard and runs
  it.
- No machine credentials, scheduler secrets, or extra hosting cost exist.
- Monitoring is manual: the Audit page lists `automation.run_started`
  entries, which show when automation last ran and who started it.

## Revisit

Choose a scheduler before any of these become true: the shop needs reminders
outside staffed hours, durable media cleanup (#473) is implemented, or
retention must run on a schedule. A scheduler integration needs machine
authentication, overlapping-run protection, bounded retries, failure
visibility, and timezone tests (#446), and its production rollout needs owner
approval under ADR-0002.

## Evidence

- `src/domain/operations.ts`
- `src/domain/admin-automation-actions.ts`
- `src/app/api/admin/automation/run/route.ts`
- `src/app/admin/dashboard/dashboard-workspace.tsx`
- `vercel.json` (no `crons`)
