---
status: current
area: decisions
code:
  - src/domain/availability.ts
  - src/app/api/admin/availability/plan/batch/route.ts
last_verified: 2026-12-19
---

# ADR-0005: Make multi-product availability plan batches atomic

## Status

Accepted on 2026-12-16 for the admin availability workspace.

## Context

The batch planner previewed several products and then sent a separate apply
request per product. Each product plan was transactional, but the overall
multi-product operation was not: a later product error could leave earlier
products committed while the UI reported a batch failure without per-product
outcomes or a refreshed workspace.

The issue required choosing one explicit multi-product policy rather than
silently changing atomicity or leaving partial commits ambiguous.

## Decision

Multi-product availability plan application uses an authorized server-side
atomic batch through `POST /api/admin/availability/plan/batch`. The request
contains one reviewed plan per product, including the per-date row
identity/version snapshot returned by preview.

The domain applies every product plan in one database transaction. Per-product
validation, season resolution, product-window checks, live reservation checks,
expected-version comparisons, conditional updates, and audit inserts are
retained. If any date or product fails, the transaction rolls back all products'
availability rows, versions, and audits. A retry requires a current reviewed
snapshot; stale snapshots return `STALE_VERSION` without changes.

The UI keeps read-only preview requests per product, sends one apply request for
the reviewed batch, and refreshes after that request succeeds. The selected
season is scoped to its owning product when building preview and apply requests,
so changing the planner target never sends another product's season. Inputs are
disabled while a request is pending, and preview responses invalidated by an
input change are discarded before they can replace the preview state. Known 4xx
validation/conflict failures are reported as unapplied; stale-preview failures
require re-previewing before retry. Network failures, 5xx/gateway failures, or
unreadable responses are treated as uncertain: the UI clears the stale preview,
refreshes availability, and asks the operator to review current state before
retrying instead of claiming nothing changed.

A plan can give single days their own capacity (`capacityOverrides`, #950).
They are part of the same product plan and the same transaction, so a day with
its own capacity never saves apart from the rest.

Batch requests are bounded before database processing: at most 20 products (100 until #842),
366 dates/reviewed rows per product, and 1000 planned rows per batch. Domain
planning also bounds generated date ranges, so oversized requests return
`422 VALIDATION_ERROR` without opening a transaction. Both the domain and the
browser validate supported calendar dates (including custom dates) and stop
date generation at the selected end date, including `9999-12-31`, without
advancing beyond the supported range. The browser enforces the same per-plan
date limit while generating target dates, so oversized ranges are rejected
before rendering a full date list. The browser also checks aggregate product
and total-row limits before requesting any preview, so oversized selections do
not complete previews only to be rejected on apply.

## Consequences

- Operators either see the whole documented batch applied or no availability
  rows and audits changed.
- One conflicting product can block the batch until the operator corrects it or
  re-previews, instead of silently applying a subset.
- Batch items must identify distinct products and include explicit reviewed
  snapshots; apply still requires `availability.write`, plus
  `availability.sold_out` when any product sets `manualSoldOut`.
- The existing single-product `/api/admin/availability/plan` contract remains
  available for preview and single-product apply.

## Evidence

- `src/domain/availability.ts`
- `src/domain/admin-availability-actions.ts`
- `src/app/api/admin/availability/plan/batch/route.ts`
- `src/app/api/admin/availability/plan/schema.ts`
- `src/app/admin/availability/planning/batch-planner-panel.tsx`
- `src/app/admin/availability/planning/batch-plan-request.ts`
- `src/app/admin/availability/planning/batch-plan-dates.ts`
- `src/domain/availability-plan-limits.ts`
- `tests/admin-availability-action-contract.test.ts`
- `tests/availability-batch-plan-request.test.ts`
- `tests/availability-batch-plan-dates.test.ts`
