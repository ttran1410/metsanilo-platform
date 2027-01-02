---
status: future
area: reports
code:
  - src/domain/page-visits.ts
  - src/lib/browser-storage.ts
  - src/app/cookies-page.tsx
last_verified: 2027-01-02
---

# ADR-0030: Visits of one person are saved only after a yes

## Status

Accepted on 2027-01-01 by the repository owner ([#1455](https://github.com/ttran1410/metsanilo-platform/issues/1455)). Not built. It adds to [ADR-0027](0027-count-visits-as-daily-totals.md), which stays for the daily totals.

## Context

The daily totals count openings, not people. They cannot say which source brings reservations, where visitors give up, who comes back or how many people visit. The owner wants to know this, and wants a cookie popup like other websites have.

To answer, the shop must recognise a browser on its next page, and that needs a cookie that the shop can work without. Under Finnish and EU rules such a cookie needs a yes first.

## Decision

- **A popup asks.** Necessary is always on. Visit statistics is off until the visitor says yes. No answer means no. Both answers are equally easy to give, and a yes can be taken back on the Cookies page.
- **Saved after a yes:** a random key, the day, the page, the source, the berry, the look, the language, and whether the visitor reserved or asked for a place on the waiting list.
- **Never saved with it:** a time, a name, a phone number, an email, an order number, the order's request key, a private link, the chat key or the network address. A time or a key could match a visit with an order.
- **How long:** the answer 6 months, the key 30 days after the last visit, the visits 15 months. That is long enough to compare a July to September season with the one before.
- **Saved visits are personal data,** although no name is in them. Texts never call them anonymous.
- **In the shop's own database.** No other company gets the visits.
- **The daily totals go on for everybody,** also for people who say no. They are never added to the numbers of those who agreed.
- **A setting turns it on,** and it is off at first. The shop before the redesign (`classic`) never asks.

## Alternatives

| Alternative | Why not |
|---|---|
| Only the daily totals | They cannot answer the owner's questions |
| Google Analytics or another service | Another company gets the visits, and the popup is needed anyway |
| Recognise browsers without a cookie, by network address and browser type | It follows people who were not asked |
| Save every visitor and ask later | The yes must come first |
| Connect visits with orders, for euros by source | It tells what a named customer looked at |

## Consequences

- The numbers are smaller than the real ones, because many people say no or do not answer. The report says so.
- One person with two devices counts as two.
- The shop can no longer say "we do not track you". All such texts change in the pull request that shows the popup ([side effects](../design/cookie-popup/side-effects.md#texts-that-become-untrue)).
- The popup covers a part of the first page. It is tried with older customers before it is turned on ([#1460](https://github.com/ttran1410/metsanilo-platform/issues/1460)).
- Saved visits cannot be found by a person's name. A visitor deletes them on the Cookies page, in the same browser and within 30 days of the last visit.

## Code evidence

None yet. Plan and pictures: [docs/design/cookie-popup/](../design/cookie-popup/README.md).
