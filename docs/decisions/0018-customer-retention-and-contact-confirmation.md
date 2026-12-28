---
status: current
area: customers
code:
  - src/domain/customers.ts
  - scripts/customer-retention.ts
  - src/app/api/admin/customers/[id]/contact-confirmation/route.ts
  - src/app/api/admin/customers/[id]/retention-hold/route.ts
last_verified: 2026-12-28
---

# ADR-0018: Customer data can be anonymised 24 months after the last closed order

## Status

Accepted and in force. Scheduled runs are future work.

## Context

GDPR requires limits on how long personal data is kept. The shop still needs to keep regular customers whom staff have recently contacted.

## Decision

- A customer becomes eligible for anonymisation when all of the following hold:
  - their latest closed order is at least 24 months old (fulfilment date for fulfilled orders, last update for other closed orders);
  - they have no open orders;
  - there is no active retention hold;
  - there is no unexpired contact confirmation.
- A manual request (the Anonymize action) does not wait for the 24 months or for a contact confirmation to expire. Like a retention run, it is refused while a retention hold is active or an order is open. There is no override, because releasing a hold is already a separate, audited action (owner decision, 27 December 2026, #819).
- Merging two profiles never shortens a hold or an unexpired confirmation; see [customers](../product/customers.md#merge-mergecustomers).
- Staff can record a contact confirmation (channel, actor, time, optional note). It is valid for 12 months and is not renewed automatically. It is not marketing consent.
- Permissions: `customers.retention.manage` and `customers.anonymize`, both high-risk. Admin has both by default, and Manager inherits them through its defaults.
- Retention runs from an operator CLI: `scripts/customer-retention.ts` with exactly one of `--dry-run` or `--apply`. It processes a limited batch, is idempotent, and is audited.
- Orders, financial totals, and audit records are kept. The customer profile and the identity on its reviews are anonymised (ADR-0019).

## Consequences

Staff must renew contact confirmations themselves. Scheduled daily runs are in the backlog.

## Code evidence

- `src/domain/customers.ts` (`findRetentionEligibleCustomers`, `anonymizeCustomer`)
- `scripts/customer-retention.ts`
