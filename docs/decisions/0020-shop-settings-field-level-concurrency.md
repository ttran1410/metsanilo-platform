---
status: current
area: settings
code:
  - src/domain/admin-settings-actions.ts
  - src/app/api/admin/shop-settings/route.ts
  - src/domain/settings-conflict.ts
  - src/app/admin/settings/settings-requests.ts
  - src/app/admin/settings/settings-model.ts
  - src/domain/products.ts
last_verified: 2026-12-29
---

# ADR-0020: Shop settings use per-field compare-and-set, not a row version

## Status

Accepted and in force. A deliberate exception to the `version`/`expectedVersion` convention.

## Context

Orders, availability, and customers detect concurrent edits with a row `version` and `expectedVersion`. Shop settings live on the `shops` row and have no version column. Since #580, `PUT /api/admin/shop-settings` takes `expected` field values and refuses the update with `409 STALE_VERSION` when any of them changed. #585 asked whether to switch to a `shops.version` column instead.

## Decision

Keep per-field compare-and-set for shop settings. There is no `shops.version` column; the 409 behavior is unchanged.

- The `shops` row has many writers that are not settings edits: review totals (`ratingAvg`, `reviewCount`) after each moderation, theme publishing (`storefrontTheme`), and logo and favicon uploads. A version bumped by every write would make a manager's contact-info save fail with 409 just because someone approved a review. A version bumped only by settings edits is really a "settings version", and every other writer of a settings field would have to remember to bump it, which is easy to miss.
- The settings screen has sections. Two managers editing different sections (for example contact info and the same-day cutoff) are not really conflicting. Per-field checks let both saves go through, and the client already keeps unsaved local edits after a save.

## Consequences

- Same-field edits from a stale session return `409 STALE_VERSION`, which since #960 names the fields, the person and the time; edits to different fields both succeed.
- Locations, payment methods and order channels are rows of their own with no other writers, so they compare the whole row with `expectedUpdatedAt` (#960).
- Products and packages use the same check and the same answer (#952), because theirs too can be changed by people with different rights, and their rows have no version.
- New settings fields must be added to the route's `expected` schema so the client can send their loaded values.
- Adding a `shops.version` later needs a new decision that supersedes this one.

## Code evidence

- `src/domain/admin-settings-actions.ts` (`updateAdminSettings`: `expected` preconditions in the `UPDATE ... WHERE`)
- `src/app/api/admin/shop-settings/schema.ts` (the fields of `expected`)
- `src/app/admin/settings/settings-requests.ts` (sends `expected` for the changed fields) and `settings-model.ts` (`takeIn` keeps unsaved local edits)
- Other `shops` writers: `src/domain/reviews.ts` (line 31, review totals), `src/domain/storefront-themes.ts` (line 118, publish), `src/domain/admin-media-actions.ts` (line 91, logo and favicon)
- `tests/admin-shop-settings.test.ts`
