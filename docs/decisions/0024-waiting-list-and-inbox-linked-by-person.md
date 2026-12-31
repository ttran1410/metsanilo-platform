---
status: future
area: customers
code:
  - src/domain/inbox/waiting-link.ts
  - src/domain/waiting-list.ts
last_verified: 2026-12-30
---

# ADR-0024: The waiting list and the inbox are separate and linked by the person

## Status

Accepted on 2026-12-30 by the repository owner. The link is built; asking in the chat from the list and the shared order come with part 2 of [#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207).

## Context

A person can wait for a full day and also write to staff in the website chat. Staff must see both. Four ways were compared: no link, everything in the inbox, a copy in both, and one record each with a link.

## Decision

- A place in line lives only in the waiting list. A conversation lives only in the inbox. Nothing is copied.
- Joining the waiting list never makes a conversation, because nobody has asked anything yet.
- The link is one column on the place in line. It is set only when it is the same person: a new place from the same browser with the same phone number, or staff say so. The browser alone is not enough, because a family can share a computer (decided by the owner on 31 December 2026). The same phone number alone only suggests, because anybody can type any number.
- The waiting list does not import the inbox. One small file knows both.

## Consequences

- People who only wait never fill "Needs reply".
- "Asked" and "Waiting" cannot disagree between two copies.
- The waiting list can be released first, and each part works when the other is off.
- The link is one more thing to build and test, also when a conversation, a place or a customer is deleted.

## Code evidence

`src/domain/inbox/waiting-link.ts` ([#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207), part 1) and `tests/waiting-link.test.ts`. The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/how-it-works.md).
