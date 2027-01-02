---
status: future
area: design
code:
  - src/app/[locale]/_looks/classic
  - src/domain/storefront-look-registry.ts
last_verified: 2027-01-02
---

# Classic: the shop before the redesign

Look key `classic`. It is the way back, not a new design: the pages and the reservation as they are on the day the work on the looks starts. They were read on 30 December 2026 at commit [`da65994`](https://github.com/ttran1410/metsanilo-platform/tree/da6599457126b7d94a856ad5d9c5d8d55e4a894d), with today's five themes from `src/domain/storefront-look-registry.ts`.

- Repairs made to the shop after that commit are part of it, for example #1160, #1161, #1163, #1170, #1212 and #746 (the front page offers no day where not even the smallest package fits). Start from the newest `main`, never from the old commit.
- Its code is in `src/app/[locale]/_looks/classic/` ([#1139](https://github.com/ttran1410/metsanilo-platform/issues/1139)). The data loading, the form checks and the sending are shared with the other looks; its one-page form is `_shop/use-reservation.ts`, used by no other look: see [Building a look](../rules.md#building-a-look).
- The code is its design. There are no pictures here, because the real shop shows real reviews.
- It gets repairs for security, wrong orders, wrong prices and the paused-shop message (#917). It gets no new features.
- Another exception: the Become a picker page and its footer link (#1186), because the issue asks for it in every look. The page and form are shared with the other looks; `classic` gives only its frame and class names (`picker-page.tsx`).
- One exception to "unchanged": its review popup no longer offers the customer register, because a review never creates a customer (#1143). It also chooses no stars beforehand and has no permission box, as the owner decided for every review form (#930). Its home and reservation pages show only the reviews that staff chose, with the same words above them as every look (#1506).
- In the admin it is called "The shop before the redesign". It is always the last line of History, and is not offered under Look.
- It is removed in its own issue, after the owner's yes.
