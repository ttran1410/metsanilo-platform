---
status: current
area: orders
code:
  - src/lib/private-link.ts
  - src/domain/order-links.ts
  - src/db/schema.ts
last_verified: 2027-01-01
---

# ADR-0028: Private links instead of accounts

## Status

Accepted on 2026-12-31 by the repository owner. Orders (#1217) and the [picker's own page](../product/pickers.md#the-pickers-own-page-1190) (#1190) use the same base. The picker link lasts while the person stays in the team or until staff replace it.

## Context

Customers and pickers have no account, and the shop cannot send email. A customer should still follow a reservation and review it, and a picker should see their trips. An order number is no protection: it is printed, read aloud and typed into the review form.

## Decision

- **A link has a secret of 128 random bits.** Whoever has the address may open the page. So the page shows as little as it can, and allows only what is harmless in the wrong hands: one review that staff read first.
- **The part that every link shares is `src/lib/private-link.ts`:** making the secret, reading it, keeping it out of texts, and the last day. It knows no table and no feature. It is the only way to make a private link (owner, 2027-01-01, #1415): ESLint refuses random secrets made elsewhere.
- **Each feature keeps the secret in its own table** and decides who may have a link, what the page shows and how it stops.
- **The secret is stored readable,** because staff send the same link again.
- **The secret has its own type, `PrivateLinkToken`.** It prints as `[private link]`. It comes out only in a query (`inQuery`) and in the address that is given away (`path`). A failed query names its values in its message, so `inQuery` replaces the error.
- **One answer for every link that does not work:** unknown, turned off, of another shop, or the page is off.
- **For orders** (owner, 2026-12-31): a link works while the order is open, and then 3 months after the handover, after staff made the link, or after they last asked for a review, whichever is latest. After a review is sent, only staff open the form again, also when they rejected or deleted it.

## Alternatives

| Alternative | Why not |
|---|---|
| One table for all links | It cannot point to an order and to a picker with a real foreign key, so deleting a person or an order is easier to forget. Orders need two more columns that pickers do not. |
| Store only a hash | Staff could never send the same link again. Every message would need a new link, and the old one in the customer's phone would stop. |
| Work the secret out from a key of the server | Nothing to steal from the database, but one more production secret, and changing it stops every link that was sent. |
| Order number with a phone number | Both can be guessed or seen by others, and a customer has to type them. |

## Consequences

- Somebody with a copy of the database can open the pages. That copy already holds the orders with names and numbers.
- The web host's request log has the address, as of every page. Our logs, errors and audit log never have it. A page must also keep it from other websites, search engines and caches ([private links](../architecture/system.md#private-links)).
- A new kind of link needs its own column with a unique index, its own check of the shop, and a row in `tests/customer-records.test.ts`.

## Code evidence

- `PrivateLinkToken` and `privateLinkEnd` in `src/lib/private-link.ts`; `privateLinkRule` in `eslint.config.mjs`; `tests/private-link.test.ts`.
- `getOrMakeOrderLink`, `readOrderLink` and `takeReviewRight` in `src/domain/order-links.ts`; `tests/order-links.test.ts`.
