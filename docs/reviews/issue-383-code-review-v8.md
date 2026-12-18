# Issue #383 code review, version 8

## Review result

The three principal v7 findings are addressed in their original workflows. Merge should remain blocked until every workflow that changes review identity uses the same safeguards.

## Latest findings

### High priority — editing a review bypasses identity safeguards

`src/domain/reviews.ts` uses separate association logic in `updateFullReview()`. Editing a review can change its order while retaining a different customer, accept an anonymized customer through an order, ignore an unknown order reference, and write the review audit separately.

Recommendation

Use one shared review-association domain function for both editing and identity linking. Apply shop isolation, customer eligibility, customer/order consistency, verification rules, and transactional auditing in both paths.

### High priority — pending order identity resolution can leave review links inconsistent

Orders with conflicting customer identities can temporarily have no customer. A review may be linked to such an order and later remain attached to customer A when staff resolve the order to customer B. The order-resolution transaction does not reconcile associated reviews.

Recommendation

Reject new review associations with orders that have a pending identity-resolution record. Allow linking after staff resolve the order identity. This avoids silently transferring review ownership.

### Medium priority — anonymized customer validation has an edge case

When a review already references an anonymized customer, linking an order belonging to that same customer can skip the eligibility check because the customer ID has not changed.

Recommendation

Run eligibility validation whenever a new order association is requested, even when the resolved customer ID equals the existing review customer ID.

### Medium priority — manual review creation still has independent identity matching

Manual review creation can match customers by name, mobile, email, or Facebook profile and assign `HISTORICAL_MATCH` without purchase evidence. It does not consistently use the shared customer eligibility policy.

Recommendation

Include manual review creation in the Reviews identity integration work tracked in issue #519. Require order evidence for automatic verified-buyer status.

### Low priority — generated declaration file is unrelated

`next-env.d.ts` contains generated Next.js path changes unrelated to the customer identity feature.

Recommendation

Exclude the generated change from the feature commit unless it is intentionally required by the current Next.js toolchain.

## Resolved findings

- Review linking no longer copies contact information into customer profiles.
- Review linking and its audit are committed in one transaction.
- Explicit mismatched customer/order combinations are rejected.
- Newly linked eligible orders adopt the order's customer when staff do not select one.
- Staff-note editing is read-only while save and profile refresh are active.
- Customer audit fields represent normalized values that actually changed.
- Anonymous publication remains separate from internal CRM anonymization.

## Verification

The focused review suite passed.

- 10 test files passed.
- 193 tests passed.
- `git diff --check` passed.
- Full repository verification was not rerun.
- Authenticated browser workflows were not rerun.
- Migration upgrade with existing data was not rehearsed.
- The new pending-identity and review-editing scenarios were identified by source inspection and lack dedicated regression tests.
- No code, migration, GitHub issue, or deployment was changed during this review.

## Recommended follow-up order

1. Share identity validation between review editing and identity linking.
2. Block linking orders with pending customer identity resolution.
3. Close the anonymized customer edge case.
4. Add regression tests for all three paths.
5. Keep manual and public review identity matching in issue #519.
6. Remove unrelated generated-file changes.
7. Run full verification, migration rehearsal, and authenticated browser workflows.

## Review scope

This was a read-only review of the current working tree against the agreed issue #383 requirements, acceptance criteria, and implementation plan. Findings are based on source inspection and the focused test run. No implementation changes were made.

## Implementation follow-up

- Review editing and identity linking share one association function covering
  shop isolation, known orders, customer eligibility, matching customer/order
  pairs, and pending identity resolution (`CUSTOMER_IDENTITY_PENDING`).
- Neither side of a link to an order with a pending identity review can change
  until staff resolve it. Unrelated edits keep the existing link.
- A combined publication-identity and content edit runs in one transaction. A
  rejected order leaves identity, consent, moderation, content, and audits unchanged.
- One verification rule sets `verifiedBuyer`, `verificationType`, order,
  customer, and fulfillment date in both workflows.
- Manual and public review matching remain in #519.

Regression tests cover the combined-edit rollback through the real edit route,
the pending-order customer change, and verification states; each fails on the
previous code. A route-level before/after run with a signed-in session reproduced
every finding on the previous code. Typecheck, lint, 924 tests, and the
production build passed. No migration and no production changes.
