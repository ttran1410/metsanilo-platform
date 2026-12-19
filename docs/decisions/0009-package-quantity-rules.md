---
status: current
area: orders
code:
  - src/domain/order-input.ts
  - src/domain/order-intake.ts
  - src/domain/orders.ts
last_verified: 2026-12-19
---

# ADR-0009: Only the 10 L package accepts a quantity above 1

## Status

Accepted and in force.

## Context

Customers buy fixed berry packages. Large buyers want several 10 L boxes, but the smaller packages are always sold one at a time.

## Decision

- The 10 L package (`volumeMl === 10000`) accepts an integer quantity from 1 to 100.
- Every other package has quantity 1. The server rejects any other quantity with `INVALID_QUANTITY`.
- The server identifies the package by its stored volume, never by a label sent from the client.
- Reserved capacity = package volume × quantity. Item subtotal = package price × quantity. Both are copied into the order snapshot.

## Consequences

Order snapshots stay correct even if packages change later.

## Code evidence

- `src/domain/order-input.ts` (`max(100)`)
- `src/domain/order-intake.ts`, `src/domain/orders.ts` (10 L check)
- `tests/order-intake.test.ts`

Ported from private requirements decision 0010 on 2026-12-19.
