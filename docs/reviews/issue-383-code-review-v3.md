# Issue #383 code review, version 3

## Review result

The implementation now follows the agreed design closely. The previous six findings have been addressed, including authorization for explicit profile saving, historical profile preservation, complete explicit address replacement, dashboard and Orders identity-review parity, save-intent reset when switching customers, and removal of weak Facebook identifiers from unique claims.

The focused test run passed with 151 tests across six suites. Full repository verification, migration rehearsal with existing data, and authenticated browser testing remain outstanding.

## Previous review findings

| Finding | Status | Evidence |
|---|---|---|
| Automatic enrichment authorization | Fixed | Existing profile enrichment is protected by customer-profile write authorization. |
| Historical orders modify existing contacts | Fixed | Historical intake uses `preserveExistingProfile`. |
| Mixed addresses during explicit replacement | Fixed | Explicit replacement requires all three address fields. |
| Dashboard and Orders attention parity | Fixed | Pending identity reviews are included in both paths and have regression coverage. |
| Save intent survives customer switching | Fixed | Selecting or clearing a customer resets save intent and customer-dependent defaults. |
| Weak Facebook identifiers become unique claims | Fixed | Unique claims use stable numeric Facebook identifiers. |

## Remaining findings

### High priority

#### Anonymized customers can still be selected during order creation

Identity-review resolution rejects anonymized customers, but the shared customer resolver's direct customer selection path checks only whether the customer exists. A manual or historical order could therefore use an anonymized customer ID and link a new order to it. An authorized enrichment path could also repopulate personal information.

Recommendation

Use one domain-level eligibility check for every customer selection and linking operation. An anonymized customer should receive a new profile when ordering again.

Relevant paths

- `src/domain/customer-identity.ts`
- `src/domain/order-customer-identity-review.ts`

#### Anonymous checkout policy should be documented explicitly

The current implementation protects existing profiles during anonymous checkout. A returning customer cannot update saved defaults or restore consent using contact matching alone.

This is a sound privacy boundary, but it differs from the earlier broad requirement that an order may fill missing customer values. Document the current policy clearly.

| Workflow | Create profile | Update existing profile |
|---|---|---|
| Anonymous public checkout | Yes | No |
| Authorized staff order | Yes | With `customers.write` |
| Historical order | Yes | No |
| Customer management | Yes | With the relevant permission |
| Future verified account | Yes | With verified ownership |

### Medium priority

#### Direct customer creation inherits order-specific address validation

The resolver requires a complete address whenever `profileSaveIntent` is `SAVE`. Direct customer creation also uses `SAVE`, so a customer created with only partial address information is rejected with a message referring to order details.

Recommendation

Allow partial address information for direct customer creation and profile editing. Require a complete address only when replacing a saved delivery address through order creation.

Relevant paths

- `src/domain/customers.ts`
- `src/domain/customer-identity.ts`

#### Historical customer creation uses a hardcoded audit actor

Historical entry preserves existing profiles, but a newly created customer receives the hardcoded actor `manager`. The authenticated operator is available in the admin action context and should flow through the transaction.

Recommendation

Pass the authenticated actor through historical order creation and use it in customer, order, payment, and audit records.

Relevant paths

- `src/domain/operations.ts`
- `src/domain/admin-order-operations-actions.ts`

#### Duplicate customer detection lacks a recovery workflow

The backend returns `CUSTOMER_ALREADY_EXISTS` for an unambiguous duplicate. The customer save adapter currently exposes only the error text and does not provide a direct action to open or select the existing profile.

Recommendation

Offer a recovery action such as “View existing customer” while respecting customer-read permission. This completes the acceptance requirement that direct creation offers the existing profile instead of leaving the operator with an opaque error.

Relevant paths

- `src/app/admin/customers/actions/use-customer-record-action-controller.ts`
- customer creation modal and workspace components

## Additional regression scenarios

Add or verify coverage for the following cases.

- Selecting an anonymized customer during manual order creation is rejected.
- Selecting an anonymized customer during historical entry is rejected.
- A direct customer creation with partial address data follows the agreed profile policy.
- Historical customer creation records the authenticated operator.
- Duplicate customer creation offers the existing profile.
- A merged customer referenced by a pending identity review keeps valid candidate references.
- Cancelling a pending identity order releases capacity and removes it from active attention queues.
- Two operators resolving the same order concurrently produce one success and one conflict.
- A customer changed by another operator after selection requires fresh profile confirmation.
- Migration 0046 preserves existing customers, consent history, and order snapshots.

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
- 151 tests passed.
- Consent authorization regressions passed.
- Explicit profile-save authorization regressions passed.
- Anonymous checkout protection passed.
- Partial-address automatic enrichment regression passed.
- Merge stale-version regression passed.
- Dashboard and Orders identity-review parity passed.
- Full repository verification was not run.
- Migration upgrade with existing data was not verified.
- Authenticated browser workflows were not verified.

## Recommended follow-up order

1. Prevent anonymized customer reuse in every linking path.
2. Make historical customer creation record the authenticated actor.
3. Separate direct customer address validation from order address replacement.
4. Add a useful existing-customer recovery action to duplicate creation errors.
5. Document the anonymous checkout profile-update policy.
6. Rehearse migration 0046 with representative existing data.
7. Run full repository verification and authenticated browser tests.

## Review scope

This was a read-only review of the current working tree. No implementation, GitHub issue, migration, or deployment was changed during this review. The review used the current implementation branch, the agreed requirements and acceptance criteria for issue #383, and the focused test result of 151 passing tests.

## Implementation follow-up

- Order selection and review resolution share the anonymized-profile
  eligibility check. A returning customer can receive a new profile.
- Direct customer creation accepts a partial address. Saving an order address
  still requires all of its components.
- Historical customer creation, order recording, and payment recording use the
  authenticated operator for attribution.
- A duplicate-create response offers a link to the existing profile when the
  operator has customer-read permission. The API omits the profile ID for
  operators who lack that permission.
- Concurrent identity resolution commits a single order link and audit event.
  The losing request returns a conflict. Stale customer selection also has
  regression coverage.

The domain invariants document the anonymous checkout and staff profile policy.
A disposable application of migration 0046 preserved the existing customer and
consent data, order snapshots, and audit history. Authenticated browser checks
covered partial customer creation, duplicate recovery, historical attribution,
and rejection of an anonymized profile.

The release gate passed all 905 tests, the production build, and the complete
migration chain. This follow-up adds no migration and made no production changes.
