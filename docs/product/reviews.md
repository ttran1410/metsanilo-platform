---
status: current
area: reviews
code:
  - src/domain/reviews.ts
  - src/domain/admin-review-actions.ts
  - src/domain/customer-link-eligibility.ts
  - src/domain/order-customer-change.ts
  - src/app/api/public/reviews/route.ts
  - src/app/api/admin/reviews
  - src/app/admin/reviews
  - src/app/[locale]/reviews
  - src/app/[locale]/_looks/classic/reviews-hub.tsx
  - src/app/[locale]/_looks/classic/review-modal.tsx
  - src/app/[locale]/_looks/classic/highlight-reviews.tsx
  - src/app/[locale]/_looks/sato/reviews-page.tsx
  - src/app/[locale]/_looks/sato/reviews-list.tsx
  - src/app/[locale]/_looks/sato/write-review.tsx
  - src/app/[locale]/_shop/review-form.tsx
  - src/app/[locale]/_shop/review-form-validation.ts
  - src/app/[locale]/_shop/review-words.ts
last_verified: 2026-12-31
---

# Reviews

Customers submit reviews on the storefront; staff can also import reviews manually. Every review keeps the original text unchanged for legal/audit purposes, while staff control a separate public text, publication status, featuring, buyer verification, and seller replies. Only approved reviews are public and count toward the rating shown on the storefront.

## Stored facts (`reviews` table)

- `originalText` (never editable) vs `displayText` (public wording staff may change).
- `status`: `PENDING`, `PENDING_CONFIRMATION`, `APPROVED`, `REJECTED`, `HIDDEN`, `ARCHIVED`.
- Publication identity: `isAnonymous`, `displayName`, `publicNameConsent*`; publication acknowledgement and source.
- Verification: `verifiedBuyer` + `verificationType` (`DIGITAL_ORDER`, `HISTORICAL_MATCH`, `STAFF_MANUAL`, `UNVERIFIED`). The admin API sends only `verifiedBuyer` (#963).
- Moderation actor/time/reason, `rejectionReason` (`SPAM`, `PROFANITY`, `UNRELATED`, `COMPETITOR`, `OTHER`), `featured`, seller reply text/actor/time.
- Links: optional `customerId`, `orderId`, `productId`, and `fulfillmentDate` (cleared when the order link is removed). Deleting the order removes the link too, and the review keeps the rest ([orders](orders.md#delete-archive-batches)).
- `featuredUntil` is an old column that nothing sets or reads (#750). Dropping it waits for a later migration.
- The admin list and detail also return `season`, the season the linked order counts towards ([season figures](reports-and-dashboard.md#season-figures-srcdomainseason-reportingts-488)), or `null`. It is read, never stored on the review.

## Submission

| Source | Endpoint | Initial status | Rules |
| --- | --- | --- | --- |
| Public form | `POST /api/public/reviews` | `PENDING` | Publication acknowledgement required; rating 1–5; name 2–80 chars unless anonymous; text 10–2000 chars |
| Manual import | `POST /api/admin/reviews` (`reviews.create`) | `PENDING` with acknowledgement, else `PENDING_CONFIRMATION` | Staff record the acknowledgement source |

- The contact a reviewer (public form) or staff (manual import, edit) enters resolves through one order rule: an exact order ID or reference links that order; a phone, email, or numeric Facebook ID links an order only when exactly one order matches. Orders of anonymized profiles never match a contact, even though their snapshots keep it.
- Several matching orders are never resolved by picking one: staff get `REVIEW_ORDER_AMBIGUOUS` (409) and enter the order reference; a public review falls back to customer matching.
- Without an order, the contact matches a customer only through the shared CRM identity lookup ([customers.md](customers.md#identity-matching-srcdomaincustomer-identityts)): normalized phone or email, or a numeric Facebook ID. Names and other Facebook values never match. Anonymized profiles never match.
- Conflicting profiles are never chosen: a public review stays unlinked for staff to link with **Link to a buyer**; manual import returns `CUSTOMER_IDENTITY_AMBIGUOUS`. A term matching nothing returns `NOT_FOUND` for manual import.
- Verification: a linked order → `DIGITAL_ORDER`; a matched customer who has an order in this shop → `HISTORICAL_MATCH`; otherwise unverified. Staff may still set verification explicitly under the rules below.
- A review never creates a customer. A contact that matches nothing is kept with the review, which stays unlinked. `crmConsent` from an old page is ignored.
- The public `POST` answers only `{ id, status }`, so it never tells whether an order or a customer was found.

### The shop's form

| Page | Rules |
| --- | --- |
| `classic`: popup on `/{locale}/reviews` | Five stars are chosen beforehand and the permission to publish is a ticked box (#748, #930). `/{locale}/reviews/write` redirects to the Reviews page |
| Sato: `/{locale}/reviews/write`, the shared form `_shop/review-form.tsx` | No star is chosen beforehand. Sending is the permission, said above the button. **Publish without a name** replaces the name field, and the typed name is not sent. Contact is optional |

The shared form checks only how the contact is written (order number, Facebook address or username, email, phone number), never whether it is found. A phone number is sent in its international form and an order number in capitals, as orders save them. The look gives the class names and what comes after sending; what was typed stays after a failure, with Back and with a change of language, until it is sent or the page is loaded again.

## Permissions

| Command | Permission |
| --- | --- |
| Read list/detail | `reviews.read` |
| Feature / unfeature only | `reviews.feature` |
| Status, display text, verification, publication identity, linking, replies, consent confirmation, delete | `reviews.moderate` |
| Show/hide the storefront Reviews page | `reviews.visibility` |
| **Link to a buyer** in the UI | also `orders.read` and `customers.read` (it searches both) |

Permissions are checked per operation before any write.

## Two people on one review (#1112)

- Every change of an existing review (`PUT`, `PATCH`, `DELETE`) needs `expectedUpdatedAt`, the `updatedAt` of the copy the person saw. `DELETE` takes it in the address, and `bulk_moderate` one per review in `reviews: [{ id, expectedUpdatedAt }]`. Without it the answer is `422`.
- It is compared inside the transaction. When the review changed since, nothing is written, for `bulk_moderate` on none of the reviews, and the answer is `409 STALE_VERSION` with the same `detail` as [settings](settings-and-themes.md#conflicts): `{ changedFields, updatedBy, updatedAt }`. They come from the audit entries of the review; without one, such as after an anonymization, the name and time are `null`.
- A change always gives a later `updatedAt` than the one before it, also within one millisecond, so it tells any two versions apart.
- Joining two customer profiles moves their reviews without a new version, because nothing that staff decide changes.

The detail (`GET /api/admin/reviews?id=`) also returns the linked customer and order, each only to people who may read them (#966): the customer's `id` and `name` with `customers.read`; the order's `id`, `publicReference`, `status`, `fulfillmentDate`, `productNameEn` and `volumeMl` with `orders.read`. Each row of the list carries the same `order` (#955). Without the permission, or without a link, the value is `null`.

## Admin list

`/admin/reviews` is the [shared admin list](../design/current.md#list-943) with a preview beside it.

- Views, in the address as `status`: To decide (`PENDING` and `PENDING_CONFIRMATION`, the default), Published, Featured, Rejected and All. Hidden and archived reviews are only in All. The numbers count the whole shop, not the search.
- Search, one rating and **Buyer** (verified or not matched; `verified=true` or `false`, else `422`) narrow the view. A link with `open=<id>` shows that review even when it is not on the page.
- **Publish** stays off, with the reason beside it, until the reviewer's agreement to publish is recorded.
- **Bought** names the berry, litres and day of the linked order and opens it. People without `orders.read` see only whether the buyer is verified.
- **Publish** asks first and shows the text, name, buyer label and stars as visitors will see them. **Reject** needs a reason; nothing is chosen for the person. A rejected review shows its reason.
- After any refusal the list and the open review load again. After a conflict the message says who changed what and when. A decision or a deletion is then asked again; text being written, the forms and the buyer search stay open with what was typed, and the next save is made on the latest version. In the forms, what the person had not changed follows the other person's change.
- While text is being written its **Save** is the one main button.
- The popup of a deletion advises to reject instead only while the review is published or waits for a decision.
- After either decision the next review of the list opens, else the one before, and its name gets the focus. On a phone the list returns.
- **Link to a buyer** asks the server for the first five orders and customers that match (#808). A search that fails says so, instead of reporting no match.
- While a published text or a reply is not saved, opening another review, closing the preview, Back, a change of view, search, filter or page, or a link to another page asks first. **Keep writing** returns to the same address. Before the tab closes or loads again, the browser asks in its own words. Signing out, and Back to the page before Reviews, do not ask (#1012). **Publish** and **Reject** stay off, with the reason in the preview, until the text is saved or cancelled.
- **Came through** names the source with the shop's own label. A deleted source shows its code in plain words, and so does a source the shop added when the person has neither `orders.read` nor `settings.sources.read`, such as a content creator.
- Someone with only `reviews.read` sees everything and a note that names the permission to ask for. A note also says when reviews are hidden in the shop, for people with `reviews.visibility`.

## Rules

- A rejection keeps its reason while only the text or another field changes; a new reason replaces it, and leaving `REJECTED` clears it. The API records `OTHER` for a rejection sent without one.
- A review stays featured until staff stop it or it is no longer published. There is no end date (#750, owner decision of 27 December 2026).
- Turning reviews on or off, here or in Settings, is one audited settings change with before and after (#743).
- Review edits cannot change `originalText`; the API rejects it with a field error.
- Publication identity changes need a consent source and note (≥ 2 chars); a named review needs a public name (≥ 2 chars). Making a named review anonymous needs no re-moderation; switching from anonymous to named, or changing the public name, moves the review to `PENDING_CONFIRMATION` and unfeatures it.
- Buyer verification needs evidence: marking verified without a linked order or customer returns `VALIDATION_ERROR` (`verifiedBuyer: EVIDENCE_REQUIRED`). With an order → `DIGITAL_ORDER`; with a customer only → keeps an earlier `HISTORICAL_MATCH`/`STAFF_MANUAL` for that customer, else `STAFF_MANUAL`; unverified → `UNVERIFIED`. Reviews verified without a link before this rule keep that state through unrelated edits.
- Linking and editing share one association rule: the order/customer must exist in this shop, the customer must not be anonymized, and order and customer must belong to the same profile. While the linked order has a pending identity review, the link cannot change (`CUSTOMER_IDENTITY_PENDING`). Linking an order without a customer adopts the order's customer. Review contact data is never copied onto an existing customer profile.
- Every single-review mutation commits the review change, audit entry, and rating rollup together; bulk moderation runs all reviews in one transaction.
- The audit entry of a change names the changed fields (`changedFields`), of a reply also whether there is one (`replied`). A deletion keeps only the rating. None of them holds the name or the text (#742).
- Every read/update/delete matches review ID + shop ID; another shop's review is "not found".
- Customer merges move reviews to the surviving profile (see [customers.md](customers.md#merge-mergecustomers)).
- Moving an order to another customer moves its linked review too, and gives the review a new `updatedAt` ([orders](orders.md#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178)).
- Anonymizing a customer makes their reviews anonymous and erases the stored name, contact and name-consent note; rating, text and status stay (see [customers.md](customers.md#retention-and-anonymization)). Publishing a name again needs a new name from staff.

## Public display

- Rollup (`shops.ratingAvg`, `reviewCount`, `starDistributionJson`) counts only `APPROVED` reviews. With none, count and average are 0 and the storefront shows a localized empty state with no score or filled stars.
- The home and reserve pages show up to 3 featured approved reviews with the published review count.
- On every public page, a review with `verifiedBuyer` shows "Verified buyer" ("Vahvistettu ostaja"); any other review shows "Public review" ("Julkinen arvostelu"). Public counts never call reviews verified.
- Sato's Reviews page shows the average, how many gave each number of stars, and the reviews ten at a time, newest or highest first. The filter offers only stars that somebody gave. Under it stands: "Verified buyer means that we have checked that the person bought from us. We have not checked who wrote the other reviews." / "Vahvistettu ostaja tarkoittaa, että olemme tarkistaneet hänen ostaneen meiltä. Muiden arvostelujen kirjoittajia emme ole tarkistaneet."
- `shops.reviewsVisible = false` hides the Reviews page and `/{locale}/reviews/write` (404). This setting, the page's menu and footer links, and the shop's phone and email work the same while the web shop is paused (#1158).
