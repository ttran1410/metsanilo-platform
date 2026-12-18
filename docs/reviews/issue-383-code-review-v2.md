# Issue #383 code review, version 2

## Review result

The implementation now follows most of the agreed plan. The main architecture is in place, including saved customer defaults, identity claims, pending order identity reviews, profile and consent versions, merge review, and order-list visibility.

The focused test run passed with 147 tests across six suites. Full repository verification, migration rehearsal with existing data, and authenticated browser testing remain outstanding.

## Previous findings and current status

| Finding | Status | Assessment |
|---|---|---|
| Marketing consent permission bypass | Fixed | Customer create and update routes enforce `customers.consent.write`. |
| Staff order creation bypasses customer-write permission | Partial | Explicit profile saving requires `customers.write`. Automatic enrichment can still update existing profiles. |
| Anonymous checkout changes existing consent | Fixed | Matched public customers return without profile or consent mutations. |
| Incorrect address component combination | Partial | Automatic filling is protected. Explicit replacement can still preserve old address components. |
| Public checkout profile-save choice | Deferred | Existing profiles are protected. Public self-service profile updates are not implemented. |
| Merge comparison | Fixed | The merge UI shows defaults and consent for both profiles. |
| Merge concurrency | Fixed | Both customer versions are checked. |
| Pending identity review visibility | Partial | Orders filter, count, triage reason, and row link exist. Dashboard parity still needs verification. |
| Pending orders reserve capacity | Addressed | Reservations remain and confirmation requires identity resolution. |
| Marketing channel wording | Fixed | Admin and public forms describe SMS or WhatsApp consent. |

## Findings requiring action

### High priority

#### Automatic profile enrichment can bypass customer-write authorization

The external order route checks `customers.write` when `profileSaveIntent` is `SAVE`. The shared identity resolver can still fill missing contact data, address fields, and preferences during `ORDER_ONLY` intake.

An operator with `orders.create` could therefore change an existing customer profile through automatic enrichment.

Recommendation

Apply the authorization consistently. `orders.create` should create orders, while existing-profile changes require `customers.write`. Automatic creation of a genuinely new customer can remain part of order intake.

Relevant paths

- `src/app/api/admin/orders/external/route.ts`
- `src/domain/customer-identity.ts`

#### Historical orders can enrich current contact data

Historical entry uses the shared identity resolver without default profile fields, but it can still fill missing mobile, email, or Facebook values. An imported old order may therefore populate a current profile with obsolete contact data.

Recommendation

Add a historical matching mode that links to an existing customer or creates a new one while preserving all existing profile values.

Relevant paths

- `src/domain/operations.ts`
- `src/domain/customer-identity.ts`

### Medium priority

#### Explicit address replacement can create a mixed address

The resolver protects automatic enrichment when an address already exists. Explicit `SAVE` still uses partial profile input, so an omitted postal code can remain from the old address while street and city are replaced.

Recommendation

Treat address replacement as one logical operation. Require a complete address for replacement through order creation. Keep partial PATCH behavior only for intentional profile edits.

Relevant path

- `src/domain/customer-identity.ts`

#### Dashboard and Orders attention counts need parity verification

Orders now includes pending identity reviews in its filter, count, row indicator, and triage reason. Dashboard candidate selection still uses its existing attention query and needs to be checked against this new condition.

Recommendation

Include pending identity reviews in dashboard attention selection and add a regression test that compares dashboard and Orders counts for a newly created pending identity review.

Relevant paths

- `src/domain/dashboard.ts`
- `src/domain/admin-order-actions.ts`
- `src/domain/order-triage.ts`

#### Staff profile-save intent can survive customer switching

The manual order workspace populates a selected customer but does not clearly reset `saveProfile` when the operator switches or clears a customer. A prior confirmation could therefore carry into a different customer.

Recommendation

Reset save intent and customer-dependent defaults whenever the selected customer changes or is cleared.

Relevant path

- `src/app/admin/manual-orders/manual-orders-workspace.tsx`

#### Weak Facebook identifiers should not become unique identity claims

Stable numeric Facebook IDs are handled correctly. Identity-key generation still falls back to raw Facebook profile text when no stable numeric ID exists. Identical display names or weak handles can therefore produce unnecessary identity conflicts.

Recommendation

Use only normalized phone numbers, emails, and stable Facebook IDs for unique identity claims. Keep weak Facebook values as staff suggestions.

Relevant path

- `src/domain/customer-identity.ts`

## Public profile update decision

The current implementation protects existing profiles during anonymous checkout. A returning customer cannot update saved defaults or restore consent through a public order based only on matching contact details.

This is a sound privacy boundary. Treat customer self-service profile updates as a future verified-identity capability and document that public checkout initializes new profiles while existing profiles require staff or stronger verification for changes.

## Additional regression scenarios

- Two family members share a phone number.
- An existing customer changes phone number and obsolete identity claims are released.
- A customer who withdrew consent submits a new order.
- An anonymized customer submits a later order and cannot be reconnected through old claims.
- A merged customer is referenced by a pending identity review.
- A pending identity order is cancelled and releases capacity.
- Two operators resolve the same order concurrently.
- A customer changes after staff selects the profile and before profile saving.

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
- 147 tests passed.
- Consent authorization regressions passed.
- Explicit profile-save authorization regressions passed.
- Anonymous checkout protection passed.
- Partial-address automatic enrichment regression passed.
- Merge stale-version regression passed.
- Full repository verification was not run.
- Migration upgrade with existing data was not verified.
- Authenticated browser workflows were not verified.

## Recommended order of follow-up work

1. Protect automatic customer enrichment with the correct authorization.
2. Prevent historical entries from changing existing customer data.
3. Make explicit address replacement atomic across all address components.
4. Verify and restore dashboard and Orders attention-count parity.
5. Reset profile-save intent when switching customers.
6. Remove weak Facebook values from unique identity claims.
7. Rehearse migration 0046 with representative existing data.
8. Run full repository verification and authenticated browser tests.

## Review scope

This was a read-only review of the current working tree. No implementation, GitHub issue, migration, or deployment was changed during this review. The review used the current implementation branch, the agreed requirements and acceptance criteria for issue #383, and the focused test result of 147 passing tests.

## Implementation follow-up

Existing-profile enrichment now requires customer-write permission. Historical
entry and anonymous checkout link without applying changes to existing profiles.
When staff explicitly save an order address, the resolver requires all address
components. Switching or clearing the selected customer clears the save choice.

Dashboard and Orders share the pending-review condition. A regression test
checks their attention counts for a new pending order. Only phone, email, and
stable Facebook IDs receive identity claims. Weak Facebook text can suggest
a profile when no strong identifier is supplied. Merging profiles replaces
duplicate customer references in pending reviews with the primary reference.

A disposable upgrade of migration 0046 preserved existing customer, order,
and audit records and left new defaults unset. Authenticated browser checks
covered switching and clearing the selected customer, Dashboard and Orders
attention parity, and navigation to pending review.
The browser also confirmed that clearing the city rejects the replacement and
preserves the saved address. The final release gate passed all 900 tests, the
production build, and the complete migration chain. This follow-up adds no
migration and changes no production data.
