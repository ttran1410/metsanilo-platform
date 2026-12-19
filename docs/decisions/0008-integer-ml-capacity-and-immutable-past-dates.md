---
status: current
area: availability
code:
  - src/domain/availability.ts
  - src/domain/capacity.ts
  - src/db/schema.ts
last_verified: 2026-12-19
---

# ADR-0008: Capacity is stored in integer millilitres, and past dates cannot be edited

## Status

Accepted and in force.

## Context

Daily harvest capacity sets the limit on customer orders. Editing capacity must never oversell the day or rewrite history.

## Decision

- Daily capacity is stored per product and business date as integer `capacity_ml` and `reserved_ml`. Customer orders are measured in litres only.
- Staff can edit today and future dates inside the product window. Earlier dates are rejected with `HISTORICAL_DATE`. "Today" is the shop's local date.
- Capacity can never be set below the reserved amount. Editing capacity does not clear a manual sold-out lock.
- A manual sold-out lock needs an internal reason and is audited. The storefront shows it exactly like a day that sold out naturally. Reports still use the actual orders.
- Every row mutation is version-checked. Batch plans across several products are atomic (ADR-0005).

## Consequences

Kilogram units are future work (see backlog). Reports read the final configured capacity. They cannot reconstruct the plan as it looked at an earlier time.

## Code evidence

- `src/domain/availability.ts` (`HISTORICAL_DATE` guards)
- `tests/availability-adjustment.test.ts`

Ported from private requirements decision 0007 on 2026-12-19.
