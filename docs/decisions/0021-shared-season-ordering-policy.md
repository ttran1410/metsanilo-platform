---
status: current
area: orders
code:
  - src/domain/availability-resolver.ts
  - src/domain/order-intake.ts
  - src/domain/orders.ts
  - src/domain/season-reconciliation.ts
last_verified: 2026-12-28
---

# ADR-0021 — Pause sales across channels and preserve harvest assignments

## Status

Accepted by the owner in [#476](https://github.com/ttran1410/metsanilo-platform/issues/476). Both rollout modes enforce it.

## Context

Staff can override a closed day for a phone order. Extending that exception to a pause would let one channel sell berries while the operator believes sales have stopped. Moving a booking to another harvest would also change which stock backs the promise to the customer.

## Decision

A pause on either the shared season or the product harvest blocks every new order, including staff overrides. Resume the affected level to sell again. A pause also stops more litres on an existing order: a larger quantity or package, also together with a move (owner, 28 December 2026, [#880](https://github.com/ttran1410/metsanilo-platform/issues/880)). An order without a harvest follows any paused harvest that covers its product and date, also one archived while paused, which nobody can resume. Pausing the parent preserves each product's state. Pausing either level needs a short reason, which staff see while the pause lasts (#779); resuming and completing need none. This decision leaves the separate Upcoming exception unchanged.

Keep the original reservation assignment for the lifetime of an order. Reject transfers between assignments, including within a shared season. To book another harvest, cancel the original where permitted and place a separate order. A reporting correction changes attribution only.

## Consequences

Existing fulfillment, cancellation, metadata edits and changes that add no litres remain possible during a pause. A permitted date edit stays within the original assignment. A replacement order must pass its own capacity checks. Cancellation does not guarantee replacement stock.

## Code evidence

- [Intake](../../src/domain/order-intake.ts) refuses a paused harvest or season in both rollout modes, through the [resolver](../../src/domain/availability-resolver.ts) ([#757](https://github.com/ttran1410/metsanilo-platform/issues/757)). A staff override can still use an Upcoming one.
- [Order edits](../../src/domain/orders.ts) keep the reservation assignment in both rollout modes ([#760](https://github.com/ttran1410/metsanilo-platform/issues/760)) and refuse more litres during a pause ([#880](https://github.com/ttran1410/metsanilo-platform/issues/880)). [Reconciliation](../../src/domain/season-reconciliation.ts) keeps the reservation intact.
