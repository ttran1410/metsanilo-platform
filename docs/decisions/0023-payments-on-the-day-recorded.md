---
status: current
area: reports
code:
  - src/domain/reports.ts
  - src/app/admin/reports
  - src/app/admin/dashboard
last_verified: 2026-12-29
---

# ADR-0023: Payments count on the day the money is taken

## Status

Accepted by the owner on 29 December 2026. It answers open question Q1.

## Context

The payment report chose payments by the pickup or delivery day of their order. Most people pay at handover, so the two days are usually the same. When somebody paid earlier or later, or got money back later, the report of a day did not match the cash drawer (#929).

## Decision

- By dates, a payment or refund counts on the shop day it was recorded, whatever day its order is for.
- Sales, litres and customers stay on the order's pickup or delivery day. The alternative, the moment of handover, is the same day unless an order is handed over late, and it would change past sales figures.
- A season report has all payments of the season's orders, because a season is a set of orders and not a period.

## Consequences

- Payments less refunds and sales of the same dates can differ.
- Payment figures of past dates change where the money moved on another day.
- The dashboard's money card still counts the orders planned for today, because it shows what is left to collect. It links to the payment report of today.

## Code evidence

- `getReport` in [reports](../../src/domain/reports.ts) selects the payments.
- `tests/reports.test.ts`, "payments by dates", checks both edges of the shop's day.
