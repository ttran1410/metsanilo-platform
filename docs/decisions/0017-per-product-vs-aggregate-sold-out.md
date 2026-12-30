---
status: current
area: availability
code:
  - src/domain/availability.ts
  - src/app/admin/availability/day-model.ts
last_verified: 2026-12-30
---

# ADR-0017: Sold-out is decided per product

## Status

Accepted and in force.

## Context

The all-products view used to mark a date sold out when any one product sold out. That hid capacity that was still available for other products.

## Decision

- For each product and date: `remaining = max(0, capacity - reserved)`, and `soldOut = manualSoldOut || !acceptsOrders || remaining <= 0`. Nothing is left either on a day customers cannot order from, such as one of a paused harvest ([rules](../product/availability.md#availability-page-adminavailability-950), #1238).
- The admin page shows every product on its own row, with the litres left of all of them summed under each day (#950). Before that, an all-products view showed `Mixed availability` when only some were sold out.
- The storefront uses only the selected product's records. Aggregate admin figures never feed the storefront.

## Consequences

A closed or full product never hides what is left of another.

## Code evidence

- `src/app/admin/availability/day-model.ts`
- `tests/availability-screen.test.tsx`
