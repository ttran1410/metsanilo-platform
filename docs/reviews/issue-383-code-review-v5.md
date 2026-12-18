# Issue #383 code review, version 5

## Review result

The implementation follows the agreed customer profile and identity-resolution design closely. The V4 findings remain unresolved, and the review identified one additional integration gap in storefront review customer handling.

The focused test run passed with 156 tests across six suites. Full repository verification, migration rehearsal with existing data, and authenticated browser testing remain outstanding.

## V4 findings and current status

| Finding | Status | Priority |
|---|---|---|
| Customer notes bypass version checks | Unresolved | High |
| Customer notes and audit writes are not atomic | Unresolved | High |
| Customer merge can fail with associated reviews | Unresolved | High |
| Database busy-error detection is too broad | Unresolved | Medium |
| Staff-note audit may retain personal information | Requires policy review | Medium |

## Remaining findings

### High priority

#### Customer notes bypass concurrency protection

The dedicated notes action directly updates the customer and then inserts an audit record. It does not require `expectedVersion`, increment the customer profile version, or wrap the update and audit in one transaction.

The customer PATCH route also requires a version only for address and preference fields. Contact-only, name-only, and notes updates can bypass the version requirement.

This can allow an old profile form to overwrite newer staff notes or other changes.

Recommendation

Require the current customer version for every mutable profile operation. Increment the version and commit the profile update with its audit record in one transaction. Add regression tests for concurrent notes and profile edits and for audit failure rollback.

Relevant paths

- `src/domain/admin-customer-actions.ts`
- `src/app/admin/customers/actions/use-customer-record-action-controller.ts`
- `src/app/api/admin/customers/[id]/route.ts`

#### Customer merges do not reassign associated reviews

The merge transaction reassigns orders and pending identity-review candidates before deleting the duplicate customer. Customer reviews remain linked to the duplicate.

The reviews foreign key uses `ON DELETE NO ACTION`, so deleting a duplicate with associated reviews can fail. If foreign-key enforcement is not active in every environment, deletion could instead leave inconsistent review ownership.

Recommendation

Reassign the duplicate customer's reviews to the primary customer inside the merge transaction. Preserve review text, moderation state, seller replies, verification data, and order associations. Add tests for published and pending reviews.

Relevant paths

- `src/domain/customers.ts`
- `src/db/schema.ts`
- `drizzle/0018_reviews_and_visibility.sql`

### Medium priority

#### Busy-error retry detection is too broad

The database retry helper treats any error message containing `busy` as SQLite contention. This can retry unrelated errors and obscure their original failure.

Recommendation

Match recognized SQLite or libSQL error codes and specific lock messages. Preserve unrelated errors without retrying them.

Relevant path

- `src/db/busy-error.ts`

#### Staff-note audit retention needs a policy decision

Staff note updates write the full note text into audit details. Notes can contain personal information, and the audit record may outlive customer anonymization.

Recommendation

Confirm whether full note history is required. If it is not required, record the changed field, actor, and timestamp without duplicating the full note text. Align the decision with retention and anonymization policy.

## New integration finding

### Storefront reviews bypass centralized customer identity handling

The storefront review domain has its own customer matching and creation logic. It searches by phone, email, Facebook profile, or customer name, selects the first result, and can create a customer directly.

This bypasses the shared identity resolver and can cause inconsistent behavior.

| Behavior | Orders | Reviews |
|---|---|---|
| Centralized matching | Yes | No |
| Strong identifier handling | Yes | Partial |
| Names treated as suggestions | Yes | No |
| Ambiguous identity review | Yes | No |
| Identity claims | Yes | No |
| Anonymized profile eligibility | Yes | Incomplete |

The manual review-association path also checks that a customer exists without applying the shared anonymized-customer eligibility rule.

Recommendation

Track review integration as a separate linked issue because it extends beyond the core order and customer scope. Keep review reassignment during customer merges within #383. When the linked work is implemented, route review customer matching and creation through the shared identity policy. Keep buyer verification separate from CRM customer identification. Creating a customer record must not establish that the person purchased an item.

Relevant paths

- `src/domain/reviews.ts`
- `src/domain/customer-identity.ts`
- `src/domain/customer-link-eligibility.ts`

## Additional regression scenarios

- Concurrent note and profile editing preserves the newest valid version.
- Audit insertion failure rolls back a note change.
- Merging customers with published and pending reviews preserves review ownership and metadata.
- An unrelated error containing `busy` is not retried as database contention.
- Review submission with conflicting identifiers enters the approved identity behavior.
- Manual review association rejects an anonymized customer.
- Migration 0046 preserves existing customers, consent history, orders, reviews, and identity relationships.

## Verification

Focused command

```bash
npx vitest run \
  tests/admin-customer-merge.test.ts \
  tests/customer-facebook-profile.test.ts \
  tests/order-api.test.ts \
  tests/order-intake.test.ts \
  tests/orders-counts-parity.test.ts \
  tests/order-triage.test.ts
```

Result

- Six test files passed.
- 156 tests passed.
- Previous identity, authorization, consent, anonymization, merge-version, address, and dashboard-parity regressions passed.
- Customer notes concurrency and audit rollback were not verified by new tests.
- Customer review reassignment during merge was not verified.
- Busy-error classification was not verified with targeted tests.
- Full repository verification was not run.
- Migration upgrade with existing data was not verified.
- Authenticated browser workflows were not verified.
- `git diff --check` passed.

## Recommended follow-up order

1. Add version checks and atomic auditing to every customer profile and notes mutation.
2. Reassign customer reviews during profile merges and add preservation tests.
3. Narrow database busy-error detection and test retry boundaries.
4. Decide whether note audit records may contain full personal note text.
5. Create a linked issue for centralized customer identity handling in Reviews.
6. Rehearse migration 0046 with representative existing data.
7. Run full repository verification and authenticated browser tests.

## Review history

| Review | Focused tests passed | Assessment |
|---|---:|---|
| V1 | 131 | Authorization and data integrity gaps |
| V2 | 147 | Core architecture established |
| V3 | 151 | Remaining identity and workflow issues |
| V4 | 156 | Notes, merge reviews, and retry handling still unresolved |
| V5 | 156 | V4 findings remain, with review integration added |

## Review scope

This was a read-only review of the current working tree. No implementation, GitHub issue, migration, or deployment was changed during this review. The review used the current implementation branch, the agreed requirements and acceptance criteria for issue #383, and the focused test result of 156 passing tests.

## Implementation follow-up

Profile and note edits require the current customer version. The dedicated note
action uses the shared profile transaction, so the profile, version increment,
and audit write commit together. New general audits contain changed field names,
actor, timestamp, and customer reference. A regression verifies that note content
is absent, stale forms are rejected, and an audit failure rolls back the edit.
Existing audit history requires a separate retention decision before cleanup.

Customer merges now reassign associated reviews in the merge transaction.
Regression fixtures cover approved and pending reviews and compare all stored
fields, preserving moderation, seller replies, buyer verification, and order links.
Busy-error classification now recognizes SQLite contention codes and specific
lock messages while preserving unrelated errors containing the word busy.

Reviews identity integration is tracked in
[issue #519](https://github.com/ttran1410/metsanilo-platform/issues/519), related
to #383. Review reassignment during merges remains in #383.

A disposable application of migration 0046 preserved customers and consent
data, orders, reviews, and audit history.

Authenticated browser verification passed for saving a note and rejecting a
stale note edit. The release gate passed 918 tests, the production build, and the
complete migration chain. This follow-up adds no migration and made no production
changes.
