---
status: current
area: reviews
code:
  - src/domain/reviews.ts
  - src/domain/admin-review-actions.ts
  - src/app/api/admin/reviews/route.ts
last_verified: 2026-12-19
---

# ADR-0014: Reviews can be published anonymously, separately from purchase verification

## Status

Accepted and in force.

## Context

Customers want to review without showing their name. Staff still need the real identity for moderation and support.

## Decision

- Whether a review is anonymous (`isAnonymous`) is independent of whether the purchase is verified.
- Anonymous reviews show a localized label on the storefront ("Anonyymi asiakas" / "Anonymous customer"). Public responses use a dedicated projection that leaves out private identity, contact, order, moderation, and consent fields.
- Staff keep the private `reviewerName` for moderation, verification, and audit.
- Consent to publish a review does not imply consent to store the person in the CRM.
- Changing the publication identity uses `updateReviewPublicationIdentity`, is audited, and is gated by `reviews.moderate`. `reviews.write` is only a COMING_SOON placeholder.

## Consequences

Editing display text and confirming publication are still future work (placeholder permissions `reviews.edit_display` and `reviews.confirm_publication`).

## Code evidence

- `src/domain/reviews.ts`
- `tests/reviews.test.ts`, `tests/reviews-api.test.ts`

Ported from private requirements decision 0014 on 2026-12-19.
