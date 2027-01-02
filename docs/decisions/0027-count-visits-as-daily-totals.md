---
status: current
area: reports
code:
  - src/domain/page-visits.ts
  - src/app/[locale]/_shop/count-opening.ts
last_verified: 2027-01-02
---

# ADR-0027: Visits are counted as daily totals, without cookies

## Status

Accepted on 2026-12-30 by the repository owner ([#1252](https://github.com/ttran1410/metsanilo-platform/issues/1252)). Since 2027-01-01 [ADR-0030](0030-statistics-only-after-a-yes.md) adds statistics for visitors who say yes (not built). The daily totals stay as they are here, for everybody.

## Context

The owner wants to know how often the shop is opened, from where and for which berry, also to compare the shop before and after the redesign ([#1148](https://github.com/ttran1410/metsanilo-platform/issues/1148)). There are no ads. The shop stores nothing in a customer's browser and asks nothing with a cookie banner, and that must stay true. (Since #1205 a customer who writes to staff in the website chat gets one cookie. Visits are still counted without any.)

## Decision

- The server adds one to a total when a shop page is opened. A total has a day in the shop's time zone, a page, a source, the berry in the link to the reservation, and a number. Nothing else is saved.
- **Source.** Counted once, when somebody arrives from outside: `?from=facebook`, `instagram`, `whatsapp` or `sms` in a link the shop shares, else the site that the browser names. Going on inside the shop is `INSIDE`.
- **Counted pages.** Home, reservation, how it works, reviews, write a review, about us, and "Become a picker".
- **Not counted.** Known robots and link previews; pages that a browser loads before anybody opens them; browsers with a staff sign-in, which try-outs of a look also need; private pages of orders and pickers; pages that do not exist; the privacy notice and Cookies.
- **Never saved.** The network address, the browser type, the full link, or anything that connects two visits or a visit and an order.
- Counting has a switch in Settings and is off until the owner turns it on. While it is on, the Cookies page and the privacy notice say so.
- Counting happens after the page is sent. When it fails, only the count is missing.

Refused: a statistics service of another company, and following one visitor over several pages. Both would need a consent. Following a visitor after a yes, in our own database, was accepted later ([ADR-0030](0030-statistics-only-after-a-yes.md)).

## Consequences

- The numbers are openings, not people. Loading a page again can count again, and some robots slip in.
- A visit from Facebook cannot be connected to a reservation. The report ([#1253](https://github.com/ttran1410/metsanilo-platform/issues/1253)) shows the two side by side.
- Days before the switch is turned on can never be added.
- Every page that uses `showLook` must say how it is counted; `opening: null` means never.
- The totals hold nothing about a person, so they have no time limit.

## Code evidence

`visitSource` and `countVisit` in `src/domain/page-visits.ts`, `countOpening` in `src/app/[locale]/_shop/count-opening.ts`, `page_visit_counts` and `shops.visit_counting_enabled` in `src/db/schema.ts`, `tests/page-visits.test.tsx`.
