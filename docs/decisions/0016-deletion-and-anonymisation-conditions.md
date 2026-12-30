---
status: current
area: data-lifecycle
code:
  - src/domain/orders.ts
  - src/domain/order-deletion.ts
  - src/domain/products.ts
  - src/domain/customers.ts
  - src/app/api/admin/orders/batch-delete/route.ts
last_verified: 2026-12-30
---

# ADR-0016: Prefer archiving or anonymising over permanent deletion

## Status

Accepted (partly in force). The intended order-deletion rule is stricter than the code. See open question Q2.

## Context

Permanent deletion destroys audit, finance, and capacity history. The UI-redesign decision set conditions for each record type and listed capabilities it deferred. Those deferred capabilities now live in `docs/roadmap/backlog.md`.

## Decision (intended)

- Product or package: may be deleted only when nothing references it. Otherwise archive it.
- Order: may be deleted only if it is a test order or an unsubmitted admin draft with no lifecycle, capacity, payment, note, or audit dependencies. Otherwise cancel or archive it.
- Customer: anonymise direct identifiers instead of deleting.
- Every hard delete must check dependencies, record a reason, and leave an audit entry.

## Current code behavior

- Products and packages: deletion of a product is blocked by any day, order, harvest, image or review (`PRODUCT_IN_USE`), and of a package by any order (`PACKAGE_IN_USE`). This matches the intended rule.
- Customers: there is no hard delete. `anonymizeCustomer` is gated by `customers.anonymize`. That closes the gap recorded in the private decision.
- Orders: `deleteManagerOrder` (single delete and `batch-delete`, permission `orders.delete`, Admin-only by default) blocks only when net payments are above zero (`PAYMENT_EXISTS`). It deletes notes and payments, unlinks reviews (#738) and writes an `order.permanently_deleted` audit entry. Since #1120 it needs the order's number and a reason, and the entry keeps the reason. It releases the reservation for active orders (`NEW`–`OUT_FOR_DELIVERY`). There is no test or draft classification, so it does not enforce the intended rule.

## Code evidence

- `src/domain/orders.ts` (`deleteManagerOrder`)
- `src/domain/admin-order-batch.ts`
- `tests/admin-order-batch-routes.test.ts`
