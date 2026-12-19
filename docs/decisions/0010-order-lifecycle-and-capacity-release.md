---
status: current
area: orders
code:
  - src/domain/order-transitions.ts
  - src/domain/orders.ts
last_verified: 2026-12-19
---

# ADR-0010: Order lifecycle and when capacity is released

## Status

Accepted and in force. The private decision's scheduler and outbox parts are superseded by ADR-0006.

## Context

Staff fulfil orders by hand. The lifecycle has to record what physically happened, and it must never release the same capacity twice.

## Decision

- States: `NEW`, `CONFIRMED`, `PICKING`, `READY`, `OUT_FOR_DELIVERY`, `PICKED_UP`, `DELIVERED`, `CUSTOMER_DECLINED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`, `REFUNDED`.
- Allowed transitions are defined in the `TRANSITIONS` table in `order-transitions.ts`. `PICKED_UP` and `DELIVERED` can only move to `REFUNDED`.
- Declining, cancelling, rejecting, a no-show, or a refund each require a reason.
- Capacity is reserved once, when the order is created. A transition releases it only if the order is cancelled or declined while `NEW` or `CONFIRMED`. Once picking starts, the capacity stays used.
- Every transition is version-checked and audited. Replaying a transition does not change capacity a second time.

## Consequences

Permanent order deletion is a separate path. It releases the reservation for `NEW`, `CONFIRMED`, `PICKING`, and `READY` orders (see ADR-0016).

## Code evidence

- `src/domain/order-transitions.ts`
- `src/domain/orders.ts` (`transitionOrder`)
- `tests/order-transitions.test.ts`

Ported from private requirements decision 0011 on 2026-12-19.
