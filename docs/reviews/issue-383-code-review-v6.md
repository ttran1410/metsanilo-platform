# Issue #383 code review, version 6

## Review result

The core #383 implementation is approaching merge readiness. Previous customer profile, consent, identity, merge, retry, and review-preservation findings are addressed in the current branch.

The focused verification run passed with 188 tests across nine suites. Full repository verification, migration rehearsal with existing data, and authenticated browser testing remain outstanding.

## Previous findings and current status

| Finding | Status | Assessment |
|---|---|---|
| Customer notes bypass version checks | Fixed | Notes require `expectedVersion`. |
| Notes and audit writes are not atomic | Fixed | The shared customer transaction writes both together. |
| Customer merges fail with associated reviews | Fixed | Reviews are reassigned during the merge transaction. |
| Database retry detection is too broad | Fixed | Specific SQLite codes and lock messages are recognized. |
| Staff-note audit retains full personal text | Fixed | Note audits store changed-field metadata only. |
| Anonymous review display | Preserved | Public review output uses localized anonymous labels. |
| Reviews bypass centralized identity handling | Outstanding | Reviews still have separate matching and customer-enrichment logic. |

## Remaining findings

### Medium priority

#### Save note button can send duplicate requests

The customer workspace resets `savingNote` before awaiting the save request. Multiple clicks can therefore start concurrent requests.

The backend version check protects the data, but the operator may see an unnecessary stale-version error after one request succeeds.

Recommendation

Keep the saving state active for the whole request and reset it in a `finally` block. Preserve unsaved text when a stale-version conflict occurs.

Relevant path

- `src/app/admin/customers/customers-workspace.tsx`

#### Customer audits can list unchanged fields

The profile audit builds `changedFields` from submitted profile keys. The customer form can submit existing address and preference values even when the operator changes only a name or note.

The audit can therefore suggest changes that did not occur.

Recommendation

Compare normalized submitted values against the existing database row and record only fields whose stored values changed. Add a regression test for a name-only and note-only update.

Relevant path

- `src/domain/customers.ts`

## Reviews integration findings

### High priority

#### Review association can retain an unvalidated customer ID

The review-linking workflow initializes the target customer from submitted input. A later shop-scoped lookup does not clearly reject every unresolved or ineligible identifier before the review association is written.

This creates a potential cross-shop association and conflicts with shop-isolation requirements.

Recommendation

Reject unresolved or ineligible customer and order identifiers before any review update. Scope the final review mutation by shop as well.

Relevant path

- `src/domain/reviews.ts`

#### Review linking can bypass customer profile protections

Manual review linking can populate missing customer contact fields directly. This bypasses the shared identity and profile rules for versioning, identity claims, anonymized-customer eligibility, atomic auditing, and customer-write authorization.

Recommendation

Track Reviews identity integration as a separate linked issue. Route CRM enrichment through the shared identity policy and require the appropriate customer permission. Keep buyer verification separate from CRM customer identification.

### Anonymous review display remains correct

The public review projection returns a localized anonymous label when `isAnonymous` is true. Internal customer association can remain available for moderation and merge handling.

Customer anonymization and anonymous publication should remain separate policies. An anonymized CRM profile must not be reconnected through old identity claims, while a customer who only wants their review name hidden may retain an internal review association where retention policy allows it.

Relevant path

- `src/domain/reviews.ts`

## Additional regression scenarios

- Repeated clicks on Save note result in one active request and one successful update.
- A note-only or name-only change records only the fields that actually changed.
- An unresolved cross-shop customer ID is rejected by review linking.
- An anonymized customer cannot be reconnected through old review contact data.
- Manual review linking uses the shared customer eligibility and authorization rules.
- Review buyer verification remains false when only a CRM customer record is found.
- Migration 0046 preserves customers, consent history, orders, reviews, and identity relationships.

## Verification

Focused command

```bash
npx vitest run \
  tests/admin-customer-merge.test.ts \
  tests/customer-facebook-profile.test.ts \
  tests/order-api.test.ts \
  tests/order-intake.test.ts \
  tests/orders-counts-parity.test.ts \
  tests/order-triage.test.ts \
  tests/database-busy-error.test.ts \
  tests/reviews.test.ts \
  tests/reviews-api.test.ts
```

Result

- Nine test files passed.
- 188 tests passed.
- Note version and audit rollback regressions passed.
- Customer merge review-preservation regressions passed.
- Busy-error classification regressions passed.
- Anonymous review display tests passed.
- Note duplicate-request behavior was not verified with a dedicated test.
- Changed-field audit accuracy was not verified with a dedicated test.
- Review-linking shop-isolation and profile-protection paths were not verified with dedicated tests.
- Full repository verification was not run.
- Migration upgrade with existing data was not verified.
- Authenticated browser workflows were not verified.
- `git diff --check` passed.

## Recommended follow-up order

1. Keep the Save note button busy until its request finishes.
2. Record only genuinely changed profile fields in customer audits.
3. Enforce shop-scoped and eligibility-checked review associations.
4. Route review customer enrichment through shared identity and authorization rules.
5. Add the proposed linked issue for Reviews identity integration.
6. Rehearse migration 0046 with representative existing data.
7. Run full repository verification and authenticated browser tests.

## Review history

| Review | Focused tests passed | Assessment |
|---|---:|---|
| V1 | 131 | Authorization and data integrity gaps |
| V2 | 147 | Core architecture established |
| V3 | 151 | Identity and workflow refinements |
| V4 | 156 | Notes, merge reviews, and retry handling findings |
| V5 | 156 | Review integration gap added |
| **V6** | **188** | **Core findings resolved, review-linking and small UI and audit refinements remain** |

## Review scope

This was a read-only review of the current working tree. No implementation, GitHub issue, migration, or deployment was changed during this review. The review used the current implementation branch, the agreed requirements and acceptance criteria for issue #383, and the focused test result of 188 passing tests.

## Implementation follow-up

- Save note stays busy and disabled until its request finishes. The text
  remains in the editor when the server rejects a stale edit.
- Customer update audits list only fields whose stored values changed.
  Resubmitted address, preference, and language values are no longer listed.
- Manual review linking rejects an order or customer that does not resolve in
  the current shop, and rejects an explicitly selected anonymized customer,
  before changing the review. The review update and read are shop-scoped.
  Contact enrichment skips anonymized profiles.
- Routing review CRM enrichment through the shared identity, version, claim,
  and authorization rules remains in issue #519.

Regression tests cover name-only and partial default changes, plus cross-shop,
unknown-order, and anonymized review links. An authenticated browser check
recorded one PATCH request after a repeated Save note click. Full local
verification passed with 920 tests and the production build. This follow-up
adds no migration and made no production changes.
