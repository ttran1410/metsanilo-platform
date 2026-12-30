---
status: future
area: design
code:
  - src/app/[locale]/page.tsx
  - src/app/[locale]/info-page.tsx
  - src/app/[locale]/order-form.tsx
  - src/app/[locale]/reservation-date-picker.tsx
  - src/app/[locale]/reviews
  - src/domain/storefront-themes.ts
last_verified: 2026-12-30
---

# Classic: the shop before the redesign

Look key `classic`. It is the way back, not a new design: the pages and the reservation as they are on the day the work on the looks starts. They were read on 30 December 2026 at commit [`da65994`](https://github.com/ttran1410/metsanilo-platform/tree/da6599457126b7d94a856ad5d9c5d8d55e4a894d), with today's five themes from `src/domain/storefront-themes.ts`.

- Repairs made to the shop after that commit are part of it, for example #1160, #1161, #1163, #1170 and #1212. Start from the newest `main`, never from the old commit.
- The code is its design. There are no pictures here, because the real shop shows real reviews.
- It gets repairs for security, wrong orders, wrong prices and the paused-shop message (#917). It gets no new features.
- In the admin it is called "The shop before the redesign". It is always in History and is not offered under Look.
- It is removed in its own issue, after the owner's yes.
