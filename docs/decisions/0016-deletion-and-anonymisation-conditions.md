---
status: current
area: data-lifecycle
code:
  - src/domain/orders.ts
  - src/domain/order-deletion.ts
  - src/domain/products.ts
  - src/domain/customers.ts
  - src/app/api/admin/orders/batch-delete/route.ts
last_verified: 2027-01-02
---

# ADR-0016: Prefer archiving or anonymising over permanent deletion

## Status

Accepted.

## Context

Permanent deletion destroys audit, finance, and capacity history. The UI-redesign decision set conditions for each record type and listed capabilities it deferred. Those deferred capabilities now live in `docs/roadmap/backlog.md`.

## Decision

- Product or package: may be deleted only when nothing references it. Otherwise archive it.
- Order: a test order may always be deleted. A real order may be deleted only when nobody ever paid for it, also when the money was returned; a paid one stays in the sales, so cancel or archive it (#1509). An unpaid order that was entered or handed over by mistake can be deleted.
- Customer: anonymise direct identifiers instead of deleting.
- Every hard delete must check dependencies, record a reason, and leave an audit entry.

## Current code behavior

- Products and packages: deletion of a product is blocked by any day, order, harvest, image or review (`PRODUCT_IN_USE`), and of a package by any order (`PACKAGE_IN_USE`). This matches the intended rule.
- Customers: there is no hard delete. `anonymizeCustomer` is gated by `customers.anonymize`. That closes the gap recorded in the private decision.
- Orders: this matches the rule. The details are in [orders: delete](../product/orders.md#delete-archive-batches).

## Code evidence

- `src/domain/orders.ts` (`deleteManagerOrder`)
- `src/domain/admin-order-batch.ts`
- `tests/admin-order-batch-routes.test.ts`
- `tests/rules/test-orders.test.ts`
