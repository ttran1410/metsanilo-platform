---
status: current
area: customers
code:
  - src/domain/customers.ts
  - src/domain/customer-data-periods.ts
  - scripts/customer-retention.ts
  - src/app/api/admin/customers/[id]/contact-confirmation/route.ts
  - src/app/api/admin/customers/[id]/retention-hold/route.ts
last_verified: 2026-12-31
---

# ADR-0018: Customer data can be anonymised 24 months after the last order

## Status

Accepted and in force. Scheduled runs are future work.

## Context

GDPR requires limits on how long personal data is kept. The shop still needs to keep regular customers whom staff have recently contacted.

## Decision

- A customer becomes eligible for anonymisation when all of the following hold:
  - the 24 months after their last order are over. An order counts from its fulfilment day, and one that ended without a handover from its planned day (owner decision, 30 December 2026, #1224; before, from its last update, so archiving an old cancelled order started the 24 months again). A refund does not move the day ([ADR-0022](0022-refunded-orders-in-totals.md));
  - the 24 months after their last message in the inbox are over: a customer message, a reply or a written-down call in a conversation linked to them, not a note (owner decision, 30 December 2026, ADR-0025, #1201);
  - without any order or message, the 24 months after the profile was added are over (owner decision, 30 December 2026, #1224; before, these customers were never found);
  - they have no open orders;
  - none of their numbers has an active place in line (#1201);
  - there is no active retention hold;
  - there is no unexpired contact confirmation.
- A manual request (the Anonymize action) does not wait for the 24 months or for a contact confirmation to expire. Like a retention run, it is refused while a retention hold is active or an order is open. There is no override, because releasing a hold is already a separate, audited action (owner decision, 27 December 2026, #819).
- Staff are asked 3 months before the end whether to keep the customer. Nothing is erased when nobody decides: the customer stays in [Data ends soon](../product/customers.md#data-ends-soon-viewending-1225) until somebody keeps or erases them (owner decision, 30 December 2026, #1225).
- Merging two profiles never shortens a hold or an unexpired confirmation, and keeps the later day a profile was added; see [customers](../product/customers.md#merge-mergecustomers).
- Staff can record a contact confirmation (channel, actor, time, optional note). It is valid for 12 months and is not renewed automatically. It is not marketing consent.
- Permissions: `customers.retention.manage` and `customers.anonymize`, both high-risk. Admin has both by default, and Manager inherits them through its defaults.
- Retention runs from an operator CLI: `scripts/customer-retention.ts` with exactly one of `--dry-run` or `--apply`. It processes a limited batch, is idempotent, and is audited.
- Orders, financial totals, and audit records are kept. The customer profile and the identity on its reviews are anonymised (ADR-0019).

## Consequences

Staff must renew contact confirmations themselves. Scheduled daily runs are in the backlog.

## Code evidence

- `src/domain/customer-data-periods.ts` (`customerDataEnd`)
- `src/domain/customers.ts` (`findRetentionEligibleCustomers`, `anonymizeCustomer`)
- `scripts/customer-retention.ts`
