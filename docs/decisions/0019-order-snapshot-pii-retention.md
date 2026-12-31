---
status: current
area: customers
code:
  - src/domain/customers.ts
  - src/db/schema.ts
last_verified: 2026-12-31
---

# ADR-0019: Order snapshots keep their personal data until legal retention periods are known

## Status

Accepted. The policy is in force; redacting order snapshots is future work.

## Context

Each order copies the customer's name, contact details, and address into its snapshot. Accounting law may require these records to be kept for a set period, but that period is not yet confirmed.

## Decision

- Anonymising a customer changes the customer profile and the identity on their reviews. Orders, totals, volumes, statuses, dates, and existing audit records are not touched.
- Their reviews keep the rating and text, but the name and contact are erased and the review is shown as anonymous (owner decision, 27 December 2026, #818).
- Personal data in order snapshots is kept, and the retention CLI never anonymises it.
- Future work: once the legal period is documented, add a separate, audited job that redacts snapshots, with a dry run and a batch limit (see the backlog and open question Q5).

## Code evidence

- `src/domain/customers.ts` (`anonymizeCustomer` updates `customers`, `reviews`, and identity matching data, deletes second names, never changes `orders`)
