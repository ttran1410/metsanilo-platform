---
status: current
area: availability
code:
  - src/app/admin/availability/page.tsx
  - src/domain/availability.ts
last_verified: 2026-12-29
---

# ADR-0013: Admin availability uses calendar periods; the storefront uses a window that starts today

## Status

Accepted and in force.

## Context

Operators plan in calendar weeks and months. Customers can only order from today onward, and should not have to look at past or already-full days.

## Decision

- The admin availability page shows calendar weeks, from Monday (`getStartOfWeek`). The month and table views were removed in #950.
- "Today" comes from the shop timezone (`todayInTimezone`), not the browser.
- Storefront availability starts at the shop's today (`businessDate >= today`). It never uses calendar-week anchoring.

## Consequences

Deep links pass `?startDate=…`, any day of the week they want. Bringing calendar weeks to the storefront would be a product decision, not a refactor.

## Code evidence

- `src/app/admin/availability/page.tsx`
- `src/domain/availability.ts`
- `tests/availability-screen.test.tsx`
