# Issue #383 code review, version 7

## Review result

The customer identity implementation has improved and the focused regression suite passes. Merge should remain blocked by two review-linking integrity issues and one staff-note draft race.

## Findings

### High priority — order-derived review links bypass final customer validation

`src/domain/reviews.ts` resolves a customer from an order, but eligibility is checked only for an explicitly supplied customer ID. This can reconnect a review to an anonymized customer through an old order. Relinking a review can also retain customer A while assigning customer B's order, producing an inconsistent customer/order pair and `DIGITAL_ORDER` verification.

Recommendation

Validate the final resolved customer regardless of its source, reject inconsistent customer/order pairs before writing, and keep anonymous public display independent of internal CRM association.

### High priority — review linking bypasses CRM identity safeguards

Manual review linking directly fills missing customer contact fields. This bypasses customer-write authorization, identity conflict and duplicate checks, version checks, and shared audit handling. The review, customer, and audit writes are not one transaction, so partial completion is possible.

Recommendation

Remove implicit CRM enrichment from review linking, or move it into an explicitly authorized shared identity action with one transaction and regression coverage.

### Medium priority — staff-note drafts can be overwritten after save

The duplicate-submit guard now covers the request with `try/finally`, but the editor remains writable while the profile refresh is in flight. A newer draft can be replaced by the older saved value when the refresh callback updates the textarea.

Recommendation

Preserve newer local text when applying a refreshed profile, or disable editing until save and refresh complete.

### Separate follow-up — public review matching remains too permissive

The existing public review fallback can match or create a CRM customer without purchase evidence and mark the review as a historical verified match. A customer record alone is insufficient proof of a completed order.

Recommendation

Track Reviews identity integration separately. Require order evidence for automatic verified-buyer status while preserving anonymous public names.

## Resolved findings

- Customer audit `changedFields` now records normalized values that actually changed.
- Explicit invalid, cross-shop, unknown-order, and anonymized customer references are rejected.
- Review reads and writes are shop-scoped.
- Staff-note saves prevent duplicate submissions and retain stale-edit handling.
- Anonymous review display remains independent from CRM anonymization.

## Verification

Focused command covered customer merge, Facebook profiles, order intake and APIs, order triage, busy-error handling, reviews, review APIs, and admin review actions.

- 10 test files passed.
- 192 tests passed.
- `git diff --check` passed.
- Full repository verification was not run.
- Migration upgrade with existing data was not rehearsed.
- Authenticated browser workflows were not re-run.
- No code, migration, GitHub issue, or deployment was changed during this review.

## Recommended follow-up order

1. Validate the final customer/order pair in review linking.
2. Remove or secure implicit CRM enrichment in review linking.
3. Protect newer staff-note drafts during profile refresh.
4. Add regression tests for each failure path.
5. Re-run full verification, migration rehearsal, and authenticated browser workflows.

## Review scope

This was a read-only review of the current working tree against the agreed issue #383 requirements, acceptance criteria, and implementation plan. Findings are based on source inspection and the focused test run above. The remaining review-linking scenarios were not independently reproduced through a browser test.

## Implementation follow-up

- Review linking validates the final customer, whether staff select it or it
  comes from a newly linked order. Anonymized profiles are rejected. A customer
  and order that belong to different profiles return a validation error before
  any write. Linking a new order without choosing a customer adopts the order's
  customer.
- Review linking no longer copies contact data onto customer profiles. The
  review update and its audit commit in one transaction. Any CRM enrichment
  from reviews belongs to issue #519 through the shared identity workflow.
- The staff note stays read-only until both the save and the profile reload
  finish, so a reload cannot replace a newer draft.
- Public review matching and automatic verified-buyer status remain in #519.

A regression test covers anonymized order-derived customers, mismatched pairs,
order relinking, and unchanged customer profiles; it fails on the previous code.
An authenticated browser check delayed the reload after save: the editor stayed
read-only during the reload, and a draft typed afterwards was kept. Full local
verification passed with 921 tests and the production build. This follow-up adds
no migration and made no production changes.
