# Issue #383 code review

## Review result

The implementation follows most of the agreed plan, but it needs changes before merge. The four focused suites passed with 131 tests passing. Full repository verification, migration rehearsal, and authenticated browser testing remain outstanding.

## Findings

### High priority

#### Marketing consent permission can be bypassed

The customer POST and PATCH routes authorize `customers.write`, but do not require `customers.consent.write` when marketing consent changes. The permission already exists in `src/lib/permissions.ts`.

Require `customers.consent.write` for explicit consent changes, update the UI controls, and add authorization tests. Decide whether ordinary staff should receive this permission.

#### Explicit profile saving through staff order creation lacks a customer-write check

The external order route accepts `profileSaveIntent: "SAVE"` under `orders.create`. This gives an order creator a path to change saved customer defaults without a corresponding `customers.write` check.

Require `customers.write` when replacing existing customer defaults while keeping ordinary order creation separately authorized.

#### Public checkout can change consent on a matched customer

Public order intake converts a checked marketing-consent field into a `GRANT` operation for an existing matched customer. A person using another customer's contact information could restore consent on that profile.

Require stronger identity assurance for changes to an existing profile. A public opt-in can be recorded as pending confirmation, or public checkout can update consent only for a newly created customer.

### Medium priority

#### Address components can be combined incorrectly

Profile fields are filled independently. A new street address can be combined with an old city or postal code, producing an invalid saved address.

Treat the address as one logical unit. Initialize it only when no saved address exists. Require explicit confirmation before replacing or combining a partial address.

#### Public checkout has no explicit profile-save choice

The staff order flow supports `SAVE` and `ORDER_ONLY`, but the public storefront does not expose an equivalent choice. The agreed requirement calls for explicit confirmation before replacing an existing default.

Add a customer-facing save-default choice only where the product can safely verify the profile identity. Do not expose saved profile data through public responses.

#### Merge review needs a full comparison and version checks

The merge modal confirms that the operator reviewed both records, but does not show the new saved defaults and consent side by side. The merge operation also needs customer version preconditions to prevent decisions based on stale profiles.

Show both profiles, require review of conflicting address, preference, language, and consent values, and validate both versions inside the merge transaction.

#### Pending identity reviews are hard to discover

Pending reviews appear on order details, but there is no dedicated Orders filter, attention count, or centralized review queue.

Add an Identity review filter and count, include unresolved orders in Needs attention, and provide direct navigation to resolution.

#### Pending staff orders reserve capacity

Ambiguous manual orders can be created as real orders with pending identity resolution and reserved capacity. This is acceptable for genuine submitted orders, but the state must be visible and cancellation must release the reservation through the existing workflow.

#### Marketing channel wording is inconsistent

Public checkout describes SMS or WhatsApp consent. The admin form describes SMS or email consent. The database stores one general consent value.

Align the wording now. If channel-specific marketing is required later, introduce separate consent fields and audit transitions per channel.

## Requirement coverage

| Requirement | Status | Notes |
|---|---|---|
| Separate pending identity review for public conflicts | Implemented | Orders can remain unlinked with a pending review record. |
| Centralized matching and normalized identifiers | Implemented | Phone, email, and stable Facebook identifiers are handled centrally. |
| Database-backed concurrent duplicate prevention | Implemented | Identity claims and concurrent submission coverage exist. |
| Saved address, fulfillment preference, and language | Implemented | Migration 0046 and customer profile logic add these fields. |
| Order snapshots remain unchanged | Implemented | Profile updates do not rewrite order snapshots. |
| Explicit profile-save intent | Partial | Staff order creation supports it. Public checkout does not. |
| Consent version and stale-write handling | Partial | Admin edit protection exists. Public matched-customer consent remains a concern. |
| Consent permission boundary | Missing | `customers.consent.write` is not enforced by customer create/update routes. |
| Historical orders do not update defaults | Implemented | Historical entry supplies no profile defaults. |
| Merge precedence and review | Partial | Primary precedence and confirmation exist. Comparison and concurrency are incomplete. |
| Anonymization of new profile PII | Implemented | Saved defaults and identity claims are cleared. |
| Review queue visibility | Missing | No list filter or attention count was found. |

## Test gaps

Add coverage for:

- Consent authorization for customer creation, editing, and staff order creation.
- Public checkout attempting to change consent on an existing customer.
- Partial-address replacement and preservation.
- Concurrent profile edits and customer merges.
- Pending identity-review authorization and stale order versions.
- Duplicate identifiers present before migration 0046.
- Anonymization of customers referenced by pending reviews.
- Migration 0046 preservation of existing customers, consent history, and order snapshots.
- Authenticated browser workflows for matching, merging, and resolving identity reviews.

## Recommendation

Keep the current architecture and address authorization and consent integrity first, followed by address consistency, review visibility, merge comparison, migration rehearsal, and the remaining regression tests.

The most important unresolved product rule is whether anonymous checkout may modify an existing customer's saved information or marketing consent based only on matching contact details. The safer behavior is to require stronger identity assurance for those changes.

## Review scope

This was a read-only review of the current working tree. No code, GitHub issue, migration, or deployment was changed as part of the review. The review was based on the implementation branch, the agreed requirements and acceptance criteria for issue #383, and the focused test run covering 131 passing tests.

## Implementation follow-up

- Customer POST and PATCH require consent-write permission for explicit consent input. Manual order requests that explicitly save profile defaults require customer-write permission. Existing role grants remain in effect.
- Anonymous checkout can record opt-in for a new customer. A matching existing profile stays read-only. Checkout offers no save-default control because it has no verified customer identity.
- Automatic default initialization treats the saved address as a group. Staff can explicitly save an order's address over saved defaults.
- The merge dialog shows both saved profiles and submits both versions. The merge transaction checks those versions and requires explicit confirmation of conflicting saved values.
- The Orders workspace has an Identity review filter, a count, row links, and a Needs attention reason. Cancelling a pending manual order uses the ordinary reservation release path.
- Staff and storefront consent copy describe SMS or WhatsApp seasonal offers.

Release verification passed with 896 tests, a production build, and the full
migration chain on a disposable database. Authenticated browser checks passed
for the merge comparison, the review filter, and resolution with snapshot
preservation. An anonymous resolution request was denied. The follow-up adds
no migration and makes no production changes.
