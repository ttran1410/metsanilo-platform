---
status: current
area: orders
code:
  - src/domain/order-intake.ts
  - src/domain/operations.ts
  - src/app/api/admin/orders/external/route.ts
  - src/app/api/admin/orders/historical/route.ts
last_verified: 2026-12-19
---

# ADR-0012: Staff can record external and historical orders

## Status

Accepted (partly in force). The private decision's outbox and scheduler design is superseded by ADR-0006, which runs automation manually.

## Context

Some orders arrive by phone or other channels, and some past sales happened before the system existed. Both need records that follow the same rules as storefront orders.

## Decision

- External orders go through the same intake core as public orders (`intakeOrderCore`, channel `EXTERNAL`). The same product, price, quantity, capacity, and lifecycle rules apply. The order source is recorded.
- Historical completed orders create immutable snapshots. They do not change historical availability, and they require a reason or evidence note.
- Public order creation links the order to a customer. If the identifiers disagree, it opens an identity review instead of merging. No automatic customer email is sent.

## Consequences

Reports include historical orders in their original period.

## Code evidence

- `src/domain/order-intake.ts`
- `src/domain/operations.ts` (`createHistoricalOrder`)
- `tests/order-intake.test.ts`

Ported from private requirements decision 0012 on 2026-12-19.
