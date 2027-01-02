---
status: future
area: design
code:
  - src/app/cookies-page.tsx
  - src/app/privacy-notice.tsx
  - src/lib/browser-storage.ts
  - src/domain/data-cleanup.ts
  - src/app/admin/reports/reports-workspace.tsx
  - src/app/admin/settings/settings-sections.tsx
  - src/app/api/public
last_verified: 2027-01-02
---

# Cookie popup: side effects

Found by reading the code of `main` at `cc5bcc2d` on 1 January 2027, with the plans of the other features. Check the files again before building a step.

## Every feature

| Feature | Effect |
|---|---|
| Shop looks (#1144, #1145, #1146, #1154) | Each look draws the popup, the box on pages with a form, and the switch, in all its themes. The Cookies pictures in their folders are older and say that we do not follow anybody |
| Sato | The first look that gets it |
| The shop before the redesign (`classic`) | Never shows the popup and saves no visits. Going back to it stops both. The switch on the Cookies page stays |
| Publishing Sato (#1148) | The popup stays off during the two weeks of comparison |
| Shop texts (#1147), area (#1159) | The popup's words cannot be edited. The shop name comes from Settings |
| Website chat (#1192, #1208, #1438) | On a phone the popup stands on top of the "Ask us" bar, which stays visible with its "1 new". On a computer an open chat is in front of it. The chat cookie stays Necessary and works after "Only necessary". The chat key and the statistics key reach the same routes and are never saved together |
| Reserving in the chat (#1210) | `api/public/chat/orders` marks "reserved in the chat" after the order is saved |
| Waiting list (#1192) | `api/public/waiting-list` marks "asked for a place" after every successful answer, never from what was really saved. Somebody who sees a full day and leaves looks like a leaver. An order that staff make later is not seen as that visitor's |
| Reservation | `api/public/orders` marks "reserved" after the order is saved. The same request twice counts once. Answering never reloads the page, so nothing typed is lost |
| Order page and reviews (#1214) | No popup and no saving on a private link. Write a review gets the box in the page |
| Pickers (#1182) | No popup on the private page. Become a picker gets the box, and is counted as a page; signing up is not an outcome |
| Customer data (#1267) | Visits are not connected to customers, so erasing and joining customers cannot reach them. Cleanup gets one more step with its audit words |
| Consent for offers | Another consent. The popup never reads or ticks it |
| Visits report (#1253) | Gets a second part. Today's numbers do not change |
| Sales, Capacity, Payments and Customers reports | Nothing. The visit source is never written into an order's Source: staff choose that, and it means something else |
| Seasons, availability, catalog, payments, matching customers | None found |
| Browser tests | The setting is off by default, so they do not meet the popup. New tests turn it on |

## Files that other work also changes

One writer at a time.

| File | Also changed by |
|---|---|
| `src/app/privacy-notice.tsx` | Chat (#1208, #1438), customer data (#1267), corrections of the notice |
| `src/app/cookies-page.tsx`, `src/lib/browser-storage.ts` | Chat (#1438) |
| `src/app/[locale]/_looks/show-look.tsx`, `look.ts` | Every look |
| `src/app/api/public/waiting-list/route.ts` | Waiting list (#1369) |
| `src/app/api/public/orders/route.ts` | Order rules |
| `src/db/schema.ts` and the next migration | Every step with a database change. Take the next free number when building |
| `src/domain/data-cleanup.ts`, `src/app/admin/audit/audit-words.ts`, `src/app/admin/settings/customer-data.tsx` | Customer data (#1267) |
| `src/domain/visits-report.ts`; `src/app/admin/reports/`: `reports-workspace.tsx`, `url-state.ts`, `reports.css` | Names in the reports |
| `src/app/admin/settings/`: `settings-sections.tsx`, `settings-model.ts`; `src/app/api/admin/shop-settings` | Every new setting |

## Texts that become untrue

They change in the pull request that shows the popup (#1458), not before.

| Text | Why |
|---|---|
| `cookies-page.tsx`: nothing else is stored, and we do not track you | Both are untrue after a yes |
| `privacy-notice.tsx`, Cookies: no cookies when you look around and reserve | The answer and the key are cookies |
| `settings-sections.tsx`, Visits and "Stored in browsers" | Says that nothing is stored about the person, and nothing for customers outside the chat |
| [Rules for every look](../storefront/rules.md#cookies-and-privacy): "There is no cookie banner" | |
| [ADR-0026](../../decisions/0026-staff-try-a-look-with-a-cookie.md), context, and [open question Q9](../../roadmap/open-questions.md) | Say that there is no banner |
| `tests/storefront-nav-visibility.test.tsx` and manual test SF-04 | Check today's words |
