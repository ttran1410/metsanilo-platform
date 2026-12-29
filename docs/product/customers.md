---
status: current
area: customers
code:
  - src/domain/customers.ts
  - src/domain/customer-identity.ts
  - src/domain/customer-link-eligibility.ts
  - src/domain/customer-duplicates.ts
  - src/domain/customer-levels.ts
  - src/domain/admin-customer-actions.ts
  - src/domain/order-customer-identity-review.ts
  - scripts/customer-retention.ts
  - src/app/api/admin/customers
  - src/app/admin/customers
last_verified: 2026-12-29
---

# Customers

A customer profile is the deduplicated record of a buyer, separate from the contact snapshot stored on each order. Profiles are matched from phone, email, and Facebook ID at order time; ambiguous matches go to staff review. Profiles carry saved defaults (address, method, language), marketing consent, contact confirmation, retention holds, and can be merged or anonymized. Every audited customer mutation commits its change and audit entry in one shop-scoped transaction.

## Permissions

| Action | Endpoint | Permission |
| --- | --- | --- |
| List / profile | `GET /customers`, `GET /customers/{id}` | `customers.read` |
| Count levels for a rule | `GET /customers/level-counts` | `settings.operational` and `customers.read` |
| Create, edit profile and notes | `POST /customers`, `PATCH /customers/{id}` | `customers.write` |
| Merge or keep separate | `PATCH /customers/{id}` (merge) or `POST /customers/{id}/identity` | `customers.identity.resolve` |
| Marketing consent change | `PATCH /customers/{id}` | `customers.consent.write` |
| Anonymize | `POST /customers/{id}` | `customers.anonymize` |
| Contact confirmation, renew, retention hold, retention review | `/contact-confirmation`, `/renew`, `/retention-hold`, `/customers/retention-review` | `customers.retention.manage` |

- A profile includes the customer's orders with totals but no payment state. Its review list needs `reviews.read`; New Order, order, and review links show only with `orders.create`, `orders.read`, `reviews.read`.
- The profile's `timelineBySeason` (#487) groups its orders by shared season, latest start date first, orders newest first. An order counts towards its reviewed season link, else the harvest season it was sold from ([orders](orders.md)); with neither, or when that harvest season has no shared season, it is in the last group, Unassigned (`sharedSeasonId: null`), shown with its year only. Each group has `orderCount` (every status) and `fulfilledMl` (orders handed over: `PICKED_UP`, `DELIVERED`, `REFUNDED`). It covers the customer's whole history in this shop, as do the profile's orders and metrics, so a season's fulfilled litres match the Sales report (#756). The screen shows 20 orders of a season at a time.
- Completed orders, lifetime litres, total spend and preferred method, in the list and the profile, count every order except `CAPACITY_RELEASING_STATUSES`: cancelled by staff or customer, declined, rejected, and no-show (#719). Open and refunded orders count, but spend leaves out refunded money ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)). Reliability is completed orders out of completed orders and no-shows. Excluded orders stay in the history and in the total number of orders.
- The last order is the latest fulfilment day of those orders, not the day of the order entered last.
- `GET /customers` takes `q`, `view` (`all`, `vip`, `regulars`, `duplicates`, `consent`), `productId`, `lastOrderFrom`, `lastOrderTo`, `sort`, `page` and `limit`; another value is `422`. `q` also finds a phone number written the Finnish way (`040 123`). `summary` counts the whole shop.
- Outside the Orders module, customer name and contact are nulled for users without `orders.read` (dashboard items, availability workspace).

## Customer levels (`src/domain/customer-levels.ts`, #951)

- A customer is `VIP`, `REGULAR` or neither (`metrics.level`). The first rule is: in the last 24 months, a VIP has 5 orders or 50 litres, and a regular has 3 orders.
- Only orders that were handed over count (`FULFILLED_STATUSES`; a refund does not undo a handover), by their fulfilment day. The first day is the same day of the month 12, 24 or 36 months ago in the shop's time zone. All time has no first day.
- The level is worked out when it is read and never stored, so a new rule applies to everybody at once. An erased profile has none.
- The rule is four columns on `shops`, read and saved as `customerLevels` in [shop settings](settings-and-themes.md#shop-settings-getput-apiadminshop-settings). `GET /customers/level-counts` counts the levels for a rule that is not saved yet; `periodMonths=all` is all time.
- Levels are for staff. They change no price and send no message.

## Possible duplicates (`src/domain/customer-duplicates.ts`, #951)

- Two profiles are possible duplicates when they share a phone, an email or a Facebook profile in canonical form, so `040…` and `+358…` match. A Facebook username matches with or without the address, a last `/`, or capitals; it only suggests a duplicate and never links an order by itself. This is worked out on each read. `view=duplicates` lists them with `duplicate: { pairedWith, reasons }`, and the profile shows the same matches as `identityConflicts` with their `reasons`.
- "Keep both" (`KEEP_SEPARATE`) needs `duplicateId` and a reason. It saves the pair in `customer_distinct_pairs`, so the two are not shown as duplicates of each other again. A third profile with the same phone still is. Repeating the decision changes nothing.
- A merge or an anonymization of one of the two removes the saved decision.

## Identity matching (`src/domain/customer-identity.ts`)

- Phone and email are normalized. A numeric Facebook account ID in a `facebook.com` profile URL is a strong identifier.
- Strong identifiers are stored as hashed keys in `customer_identity_keys`, unique per shop + type, so concurrent writes resolve to one customer.
- Names, Facebook display names, and usernames are only suggestions. An exact weak Facebook match with no strong identifier requires review.
- Editing a contact removes only the key of the value it replaced. Keys taken over in a merge stay until the profile is anonymized, so a merged duplicate's old phone or email still leads to the merged profile (#715): as a match, or as a conflict for review when the profile has another value saved.
- Matching also checks customer rows directly so pre-existing duplicates stay visible.
- Conflicts create an order identity review (see [orders.md](orders.md#customer-identity-review)). The review stores candidate IDs, not a second copy of the identifiers.
- Direct creation returns `CUSTOMER_ALREADY_EXISTS` for an unambiguous match.
- Anonymized profiles are never selectable and never matched; a returning customer gets a new profile.
- Storefront and manual review intake use the same lookup, and the review form creates profiles only through it (see [reviews.md](reviews.md#submission)).

## Profile defaults and versions

| Workflow | Can create a profile | Can change an existing profile |
| --- | --- | --- |
| Anonymous checkout | Yes (and records opt-in) | No; a match only links the order |
| Staff order creation | Yes | Only with `customers.write`, explicit save intent, and matching profile version |
| Historical order entry | Yes | No; contact stays in the order snapshot |
| Customer management | Yes | With the relevant permission |

- Automatic enrichment of an existing profile during staff order entry also needs `customers.write`.
- Every profile or note edit needs the current `version`; consent changes need the current `consentVersion` (`STALE_CONSENT` on mismatch).
- PATCH keeps omitted fields, treats blank address strings as no change, and uses `null` to clear.
- Address components are filled together only when the saved address is empty. Explicit replacement through order intake needs a complete address; direct profile creation allows a partial one.
- The order's chosen fulfillment method controls pricing and capacity, not the saved preference.
- Audit entries list only fields whose stored value changed. Notes are stored in full only on the customer row (no note history).

## Merge (`mergeCustomers`)

- Needs `customers.identity.resolve` and a non-blank reason on both routes; self-merge rejected. The identity route also requires both profiles to have a valid mobile and the numbers to match in canonical form (`CONFLICT_REVIEW`, #770).
- Both reviewed profile versions are required (`VALIDATION_ERROR` if missing, `STALE_VERSION` if changed) and re-checked inside the transaction.
- One transaction reassigns orders and reviews, moves identity keys to the primary, and deletes the duplicate. Review content, moderation, replies, verification, and order links are preserved.
- Primary keeps its defaults and consent; conflicting saved values need explicit confirmation. Notes: primary text, then the duplicate's under a `Merged Note` separator.
- Empty phone, email, and Facebook fields of the primary are filled from the duplicate; saved values are never overwritten.
- A merge never shortens a protection against anonymization (#714). The later active retention hold and the later unexpired contact confirmation are kept, each with its own metadata; the two can come from different profiles.
- A confirmation moves only with the contact it verified: the phone number for `WHATSAPP`, `SMS`, and `PHONE`, every contact of the duplicate for other channels. Otherwise the merge is refused (`CONFLICT_REVIEW`), and staff merge in the other direction, which keeps the confirmed profile.
- Audit `customer.merged` records reason, actor, IDs, precedence, fields under review, retained consent, filled contact fields, which profile each kept protection came from, and moved claim count. It holds no contact values, notes, or hold reasons.
- `KEEP_SEPARATE` saves the pair (see [Possible duplicates](#possible-duplicates-srcdomaincustomer-duplicatests-951)) and records its reason in `customer.identity_kept_separate`.

## Consent

- `marketingConsentStatus`: `NOT_CONSENTED`, `CONSENTED`, `REVOKED`; source `ORDER_FORM`, `ADMIN`, or `MANUAL`; actor and time recorded.
- Repeating the current decision keeps the original consent metadata.

## Retention and anonymization

- Contact confirmation sets `contactConfirmationExpiresAt` to confirmation + 12 months. Renewal needs a previously verified channel (not `MIGRATION`).
- Confirmation notes and hold reasons are stored only on the profile. Their audit entries hold the channel and expiry, or the hold's end, never the free text (#771). Entries written before that keep it.
- Retention eligible (`findRetentionEligibleCustomers`): all orders closed, last activity (fulfillment date for fulfilled orders, else last update) ≥ 2 years ago, contact confirmation expired or absent, no active retention hold, not anonymized yet. Oldest activity first, then customer ID (#731).
- `scripts/customer-retention.ts` runs `--dry-run` or `--apply` (with `--batch-limit`, default 100) manually; nothing schedules it. Both modes select the same customers, and each `--apply` continues with the next ones. A remote database needs production mode (#792).
- Anonymization is refused with `409` while a retention hold is active (`CUSTOMER_RETENTION_HOLD_ACTIVE`) or any order is open (`CUSTOMER_HAS_OPEN_ORDERS`), checked in the same transaction (#819). There is no override: release the hold, and complete or cancel the orders. The profile shows the reason in place of the button. A manual request does not wait for the 24 months or for a contact confirmation to expire.
- Anonymization (`anonymizeCustomer`): name → "Anonymized customer", mobile → `ANONYMIZED-…`, clears email, Facebook, address, preferences, notes, the confirmation note and the hold reason; revokes consent; deletes identity keys; removes the customer from identity-review candidate lists. Re-running is a no-op. Order snapshots are not changed, but the profile no longer shows the address from them (`anonymized: true`).
- The same transaction clears the name, contact and name-consent note of the customer's reviews in every status, and makes them anonymous (#818). It covers reviews linked to the customer, and reviews without a customer linked to one of their orders. Rating, text, reply, product and moderation stay. Staff must check review text that names someone. Audit `customer.anonymized` records only how many reviews were cleared. The profile's `erasableReviewCount` gives that number beforehand.
- After a successful anonymization the profile page moves to the success message. An anonymized profile says so instead of offering the action (#908).

> Open question: legal retention periods for order-snapshot PII, backups, audit records, and accounting documents are not defined in code and need owner/legal confirmation.
