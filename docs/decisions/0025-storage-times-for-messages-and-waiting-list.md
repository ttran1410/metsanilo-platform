---
status: future
area: customers
code:
  - src/domain/customers.ts
  - scripts/customer-retention.ts
  - src/domain/data-cleanup.ts
last_verified: 2026-12-31
---

# ADR-0025: Storage times for messages and places in line

## Status

Accepted on 2026-12-30 by the repository owner. Built so far: the cleanup and the count of requests ([#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194)). Places in line, messages and bot questions are not built yet ([#1192](https://github.com/ttran1410/metsanilo-platform/issues/1192)). The legal check is open, together with [Q5](../roadmap/open-questions.md).

## Context

The website chat and the waiting list store names, phone numbers and text of people who may never place an order. [ADR-0018](0018-customer-retention-and-contact-confirmation.md) covers customers, and since #1224 also those without an order, but not messages. [ADR-0006](0006-manual-time-based-automation.md) says that nothing runs on a schedule.

## Decision

| What | Kept |
|---|---|
| Place in line | 7 days from the day it moves to the Archive, or from the day it was for |
| Message and note | 24 months from each message, and never longer than the customer |
| Customer | As ADR-0018: 24 months after the last activity. The last message counts too, and a customer without an order is covered |
| Question that the bot missed | 30 days, without digits and email addresses |
| Count of requests from one visitor | Until the next day, by the shop's date (the owner's words for Settings, 31 December 2026; before, 1 day) |

- ADR-0006 stays. What is too old is never shown. It is deleted when staff open the dashboard, the waiting list or the inbox, and by the retention script.
- An order keeps its own name and number ([ADR-0019](0019-order-snapshot-pii-retention.md)).
- A hold on a customer also keeps their messages. It does not keep a place in line.
- 30 days for a place in line was proposed and refused: staff contact people within days, so a week is enough.

## Consequences

- When nobody opens the admin for a while, the deletion itself comes later than the time above. The privacy text must be true for that case too.
- A database backup keeps what was deleted later until the backup is destroyed, 14 days after its change is verified ([backups](../engineering/operations.md#backups)). The privacy text must say so.
- ADR-0018 changes when messages count as activity ([#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201)).
- Messenger needs a timer. That needs a new decision.

## Code evidence

- `cleanUpOldData` in `src/domain/data-cleanup.ts`, started by `getDashboard` and `scripts/customer-retention.ts`.
- `limitRequests` in `src/domain/request-limits.ts`.

Not built: the last message as activity. Today's rule for customers: `customerDataEnd` in `src/domain/customer-data-periods.ts`, used by `findRetentionEligibleCustomers` in `src/domain/customers.ts`.
