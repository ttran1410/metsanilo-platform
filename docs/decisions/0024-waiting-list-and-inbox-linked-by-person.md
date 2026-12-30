---
status: future
area: customers
code:
  - src/domain/orders.ts
  - src/domain/customer-identity.ts
last_verified: 2026-12-30
---

# ADR-0024: The waiting list and the inbox are separate and linked by the person

## Status

Accepted on 2026-12-30 by the repository owner. Not built yet: [#1192](https://github.com/ttran1410/metsanilo-platform/issues/1192).

## Context

A person can wait for a full day and also write to staff in the website chat. Staff must see both. Four ways were compared: no link, everything in the inbox, a copy in both, and one record each with a link.

## Decision

- A place in line lives only in the waiting list. A conversation lives only in the inbox. Nothing is copied.
- Joining the waiting list never makes a conversation, because nobody has asked anything yet.
- The link is one column on the place in line. It is set only when it is certain that it is the same person: the same browser, or staff say so. The same phone number only suggests, because anybody can type any number.
- The waiting list does not import the inbox. One small file knows both.

## Consequences

- People who only wait never fill "Needs reply".
- "Asked" and "Waiting" cannot disagree between two copies.
- The waiting list can be released first, and each part works when the other is off.
- The link is one more thing to build and test, also when a conversation, a place or a customer is deleted.

## Code evidence

None yet. The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/how-it-works.md).
