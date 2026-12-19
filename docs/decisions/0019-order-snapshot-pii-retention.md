---
status: current
area: customers
code:
  - src/domain/customers.ts
  - src/db/schema.ts
last_verified: 2026-12-19
---

# ADR-0019: Order snapshots keep their personal data until legal retention periods are known

## Status

Accepted. The policy is in force; redacting order snapshots is future work.

## Context

Each order copies the customer's name, contact details, and address into its snapshot. Accounting law may require these records to be kept for a set period, but that period is not yet confirmed.

## Decision

- Anonymising a customer changes only the customer profile. Orders, totals, volumes, statuses, dates, and audit records are not touched.
- Personal data in order snapshots is kept, and the retention CLI never anonymises it.
- Future work: once the legal period is documented, add a separate, audited job that redacts snapshots, with a dry run and a batch limit (see the backlog and open question Q5).

## Code evidence

- `src/domain/customers.ts` (`anonymizeCustomer` updates `customers` only)

Ported from private requirements decision 0019 on 2026-12-19.
