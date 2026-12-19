---
status: current
area: availability
code:
  - src/app/admin/availability/page.tsx
  - src/domain/availability.ts
last_verified: 2026-12-19
---

# ADR-0013: Admin availability uses calendar periods; the storefront uses a window that starts today

## Status

Accepted and in force.

## Context

Operators plan in calendar weeks and months. Customers can only order from today onward, and should not have to look at past or already-full days.

## Decision

- The server owns view dates. The admin availability page anchors `WEEK` to Monday (`getStartOfWeek`), `MONTH` to the first of the month (`getStartOfMonth`), and `TABLE` to the requested start date. The client takes `startDate` from the server instead of recomputing it from the browser clock.
- "Today" comes from the shop timezone (`todayInTimezone`), not the browser.
- Storefront availability starts at the shop's today (`businessDate >= today`). It never uses calendar-week anchoring.

## Consequences

Deep links should pass `?view=…&startDate=…` and let the server normalize them. Bringing calendar weeks to the storefront would be a product decision, not a refactor.

## Code evidence

- `src/app/admin/availability/page.tsx`
- `src/domain/availability.ts`
- `tests/availability-url-state.test.ts`

Ported from private requirements decision 0013 on 2026-12-19.
