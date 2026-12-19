---
status: current
area: availability
code:
  - src/domain/availability.ts
  - src/app/admin/availability/availability-workspace.tsx
  - src/app/admin/availability/planning/batch-planner-panel.tsx
last_verified: 2026-12-19
---

# ADR-0017: Sold-out is decided per product; an all-products view can show "Mixed availability"

## Status

Accepted and in force.

## Context

The all-products view used to mark a date sold out when any one product sold out. That hid capacity that was still available for other products.

## Decision

- For each product and date: `remaining = max(0, capacity - reserved)`, and `soldOut = manualSoldOut || !acceptsOrders || remaining <= 0`.
- In the all-products admin view, capacity, reserved, and remaining are summed. A date is `Sold out` only when every visible product is sold out. When only some are, it shows `Mixed availability`.
- The storefront uses only the selected product's records. Aggregate admin figures never feed the storefront.
- When a product has no capacity set, the batch planner may suggest 50 L. A capacity that already exists is kept as the default.

## Consequences

Changing the product filter reloads the same date window before summaries are drawn.

## Code evidence

- `src/app/admin/availability/availability-workspace.tsx` ("Mixed availability")
- `tests/availability-workspace.test.ts`

Ported from private requirements decision 0017 on 2026-12-19.
