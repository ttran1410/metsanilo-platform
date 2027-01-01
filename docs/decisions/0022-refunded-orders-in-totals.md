---
status: current
area: reports
code:
  - src/domain/order-transitions.ts
  - src/domain/order-payment-summary.ts
  - src/domain/reports.ts
  - src/domain/customers.ts
  - src/domain/availability.ts
  - src/domain/dashboard.ts
last_verified: 2026-12-28
---

# ADR-0022: Refunded orders keep their litres and lose their money

## Status

Accepted by the owner on 28 December 2026. It answers open question Q16.

## Context

A full refund sets an order to `REFUNDED`. The sales report then dropped the whole order, while customer totals and Availability kept its litres and its full price. A partial refund changed no total anywhere except in the payment report.

## Decision

Count the litres but not the refunded money, on every screen.

- A refund does not undo the handover, so a `REFUNDED` order is fulfilled: its litres and the order itself count.
- An order adds its total less its refunds to sales, customer spend, revenue, and the dashboard's Booked and Collected. This includes partial refunds.
- Returned extra money is not taken off (#600): the order already costs less, so the shop never earned it.
- A `REFUNDED` order adds no money, also when the customer had paid only part of it.

The alternatives were to count neither, which makes a season's harvest look smaller than it was, or to count both and show refunds only in the payment report, which shows money the shop did not keep.

## Consequences

- A refund changes past figures, because sales use the order's fulfillment date. The refund itself counts on its own day in the payment report ([ADR-0023](0023-payments-on-the-day-recorded.md)).
- A refunded order lowers the average order value: it counts as an order with no sales.
- The payment report and an order's own price are unchanged: they show what was paid, refunded and agreed.
- Totals after refunds let staff without payment access infer that something was refunded. No screen gives them the refund of one order.

## Code evidence

- `FULFILLED_STATUSES` in [order-transitions](../../src/domain/order-transitions.ts) and `orderRevenueCentsSql` in [order-payment-summary](../../src/domain/order-payment-summary.ts) hold the rule.
- `tests/refunded-order-totals.test.ts` checks every screen against the same orders.
