---
status: current
area: orders
code:
  - src/domain/orders.ts
  - src/domain/payment-methods.ts
  - src/app/api/admin/orders/[id]/delivery-fee/route.ts
  - src/app/api/admin/orders/[id]/refund/route.ts
last_verified: 2026-12-19
---

# ADR-0011: Payments, refunds, notes, and a manually entered delivery fee

## Status

Accepted and in force. Google-based delivery pricing (private decision 0004) is future work.

## Context

There is no online payment provider and no routing provider. Staff take payment in person or by transfer, and agree the delivery fee with each customer.

## Decision

- The storefront shows delivery as "Delivery to be agreed". A user with `orders.update` enters the fee on the order: non-negative integer cents, version-checked. Once the order is dispatched or its first payment is recorded, changing the fee also requires `delivery.override` (`assertDeliveryFeeChangeAllowed`).
- No payment can be recorded on a delivery order until its fee is set (`DELIVERY_FEE_PENDING`).
- Internal notes and payment records are append-only and audited. Amounts are positive integer cents.
- Payment methods: `CASH`, `BANK_TRANSFER`, `MOBILEPAY`, `CARD`, `OTHER`. At least one must stay enabled. Payments in a disabled method are rejected.
- Refunds need `orders.refund` and apply only to `PICKED_UP`, `DELIVERED`, or `REFUNDED` orders. A refund cannot exceed what was paid. A partial refund leaves the status unchanged. A refund that covers the full payment moves the order to `REFUNDED`.

## Consequences

The delivery fee depends on staff judgement until a pricing provider is approved.

## Code evidence

- `src/domain/orders.ts` (`setDeliveryFee`, `recordPayment`, `recordRefund`)
- `src/domain/payment-methods.ts`
- `tests/payment-methods-persistence.test.ts`

Ported from private requirements decisions 0008 and 0005 (delivery section), plus the refund rules of 0012, on 2026-12-19.
