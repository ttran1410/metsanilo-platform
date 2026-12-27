---
status: current
area: orders
code:
  - src/domain/availability-resolver.ts
  - src/domain/order-intake.ts
  - src/domain/orders.ts
  - src/domain/season-reconciliation.ts
last_verified: 2026-12-27
---

# ADR-0021 — Pause sales across channels and preserve harvest assignments

## Status

Accepted by the owner in [#476](https://github.com/ttran1410/metsanilo-platform/issues/476). Enforcement remains incomplete in both rollout modes.

## Context

Staff can override a closed day for a phone order. Extending that exception to a pause would let one channel sell berries while the operator believes sales have stopped. Moving a booking to another harvest would also change which stock backs the promise to the customer.

## Decision

A pause on either the shared season or the product harvest blocks every new order, including staff overrides. Resume the affected level to sell again. Pausing the parent preserves each product's state. This decision leaves the separate Upcoming exception unchanged.

Keep the original reservation assignment for the lifetime of an order. Reject transfers between assignments, including within a shared season. To book another harvest, cancel the original where permitted and place a separate order. A reporting correction changes attribution only.

## Consequences

Existing fulfillment, cancellation and metadata edits remain possible during a pause. A permitted date edit stays within the original assignment. A replacement order must pass its own capacity checks. Cancellation does not guarantee replacement stock.

## Code evidence

- [#757](https://github.com/ttran1410/metsanilo-platform/issues/757) tracks both gaps in [intake](../../src/domain/order-intake.ts). Compatibility mode uses date matching and the [enforced resolver](../../src/domain/availability-resolver.ts) still admits paused staff overrides.
- [#760](https://github.com/ttran1410/metsanilo-platform/issues/760) tracks [order edits](../../src/domain/orders.ts). Enforced mode protects regular assignments, while compatibility mode can resolve a different destination. [Reconciliation](../../src/domain/season-reconciliation.ts) keeps the reservation intact.
