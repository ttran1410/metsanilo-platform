---
status: current
area: reporting
code:
  - src/domain/reports.ts
  - src/domain/dashboard.ts
  - src/lib/permissions.ts
last_verified: 2026-12-19
---

# ADR-0015: Reporting v1 uses only records the system already stores

## Status

Accepted. Scope and permissions are in force. The date that each metric uses differs from the original decision: see open question Q1 in `docs/roadmap/open-questions.md`.

## Context

The shop stores orders, capacity, payments, refunds, and customers. It does not store costs, expenses, VAT, or staff earnings. Reports must not invent figures they have no source record for.

## Decision

- Report views: Overview (dashboard), Sales and fulfilment, Capacity and demand, Payments and refunds, Customer health.
- Out of scope: profit, expenses, picker cost, suppliers, VAT, and accounting-grade exports. These must never be derived from notes or current prices.
- Fulfilled means `PICKED_UP` or `DELIVERED` (`FULFILLED_STATUSES`). A later refund does not undo the physical handover.
- Permissions: `dashboard.read`, `reports.sales.read`, `reports.capacity.read`, `reports.payments.read`, `reports.customers.read`. Identifying a customer additionally requires `customers.read`. Staff get `dashboard.read` and `reports.capacity.read` by default.
- Capacity reports use the final configured capacity for each date.

## Current code behavior (differs from the original decision)

`getReport` filters and groups every order by `orders.fulfillmentDate`, and it loads payments for those orders only. The original decision attributed sales to the first `PICKED_UP` or `DELIVERED` completion time, and payments and refunds to their `recorded_at` time. Treat the code as current until Q1 is decided.

## Code evidence

- `src/domain/reports.ts`
- `tests/reports.test.ts`

Ported from private requirements decision 0015 on 2026-12-19.
