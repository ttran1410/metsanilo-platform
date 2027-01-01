---
status: current
area: settings
code:
  - src/app/api/admin/storefront-theme/try
  - src/app/[locale]/_shop/try-look.ts
  - src/lib/browser-storage.ts
last_verified: 2026-12-31
---

# ADR-0026: Staff try a look with a cookie of their own

## Status

Accepted on 2026-12-31 by the repository owner ([#1140](https://github.com/ttran1410/metsanilo-platform/issues/1140)).

## Context

The owner wants to walk through the whole shop in a look before customers see it. The shop must remember that from page to page. The shop stores nothing for customers and shows no cookie banner, and that must stay true. Until now anybody could add `?theme-preview=` to the address and see another theme.

## Decision

- A session cookie, `metsanilo-try-look`, remembers that this browser tries the draft. It is set only for a signed-in person with `theme.manage`, only when they ask for it, and only the server can read it.
- The cookie is no permission. The server checks the session and `theme.manage` on every page, and shows the live shop when anything is wrong.
- It is on the public Cookies page under staff.
- Customers who test a new look before it is published ([#1148](https://github.com/ttran1410/metsanilo-platform/issues/1148)) use a separate test site with its own database. There is no public link to a try-out in the real shop.

Refused: carrying the look in every address. One forgotten link in any look would go back to the live shop without a word, and the address could be passed on.

## Consequences

- `tests/browser-storage.test.ts` allows this one route to set a cookie. Any other still fails it.
- Since #1205 the test allows one more: customers who write to staff in the website chat get `metsanilo-chat`. The shop still stores nothing for those who look around and reserve.
- A new look needs no work for try-outs.
- The test site must be set up before #1148 ([guide](../engineering/test-site.md)).

## Code evidence

`src/app/api/admin/storefront-theme/try/route.ts`, `tryOut` in `src/app/[locale]/_shop/try-look.ts`, `tests/storefront-try-look.test.tsx`.
