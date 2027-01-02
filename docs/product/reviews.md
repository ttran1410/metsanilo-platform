---
status: current
area: reviews
code:
  - src/domain/reviews.ts
  - src/domain/admin-review-actions.ts
  - src/domain/review-contact.ts
  - src/domain/review-matching.ts
  - src/domain/review-buyers.ts
  - src/domain/order-links.ts
  - src/domain/order-message.ts
  - src/app/admin/orders/detail/customer-link.tsx
  - src/lib/short-name.ts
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
  - src/app/[locale]/_shop/highlight-words.ts
  - src/app/[locale]/_looks/sato/reviews.tsx
  - src/app/[locale]/_shop/order-page.tsx
  - src/app/[locale]/order
last_verified: 2027-01-02
---

# Reviews

Customers submit reviews on the storefront; staff can also import reviews manually. The stars and the text are the customer's own: nobody changes them, and the shop shows exactly them (#1506, owner decision of 2 January 2027). Staff control the publication status, featuring, buyer verification, and seller replies. Only approved reviews are public and count toward the rating shown on the storefront.

## Stored facts (`reviews` table)

- `originalText` and `rating`: never editable. To correct a mistake in a review that staff added, delete it and add it again.
- `displayText` is an old column with the text that staff wrote before #1506. Nothing sets, shows or returns it. Dropping it waits for a later migration.
- `status`: `PENDING`, `PENDING_CONFIRMATION`, `APPROVED`, `REJECTED`, `HIDDEN`, `ARCHIVED`.
- `source`: `PUBLIC_FORM`, `MANUAL_IMPORT` or `ORDER_LINK`.
- Publication identity: `isAnonymous`, `displayName`, `publicNameConsent*`; publication acknowledgement and source.
- Verification: `verifiedBuyer` + `verificationType` (`DIGITAL_ORDER`, `HISTORICAL_MATCH`, `STAFF_MANUAL`, `UNVERIFIED`). The admin API sends only `verifiedBuyer` (#963).
- Moderation actor/time/reason, `rejectionReason` (`SPAM`, `PROFANITY`, `UNRELATED`, `COMPETITOR`, `OTHER`), `featured`, seller reply text/actor/time.
- Links: optional `customerId`, `orderId`, `productId`, and `fulfillmentDate` (cleared when the order link is removed). Deleting the order removes the link too, and the review keeps the rest ([orders](orders.md#delete-archive-batches)). A [test order](orders.md#test-orders) cannot be linked (`409 TEST_ORDER`) and is never matched.
- `featuredUntil` is an old column that nothing sets or reads (#750). Dropping it waits for a later migration.
- The admin list and detail also return `season`, the season the linked order counts towards ([season figures](reports-and-dashboard.md#season-figures-srcdomainseason-reportingts-488)), or `null`. It is read, never stored on the review.

## Submission

| Source | Endpoint | Initial status | Rules |
| --- | --- | --- | --- |
| Public form | `POST /api/public/reviews` | `PENDING` | Publication acknowledgement required; rating 1–5; name 2–80 chars unless anonymous; text 10–2000 chars |
| Private link | `POST /api/public/reviews` with `linkToken` | `PENDING` | Same field rules as the public form. The order gives the customer, berry and day, `contact` and `productId` are not read, and the buyer is verified (`DIGITAL_ORDER`) |
| Manual import | `POST /api/admin/reviews` (`reviews.create`) | `PENDING` with acknowledgement, else `PENDING_CONFIRMATION` | Staff record the acknowledgement source |

- A review never creates a customer. A contact that matches nothing is kept with the review, which stays unlinked. `crmConsent` from an old page is ignored.
- A `productId` that is not a product of this shop is refused with `404 NOT_FOUND`, and nothing is saved (#751).
- The public `POST` answers only `{ id, status }`, so it never tells whether an order or a customer was found.
- The public form without a link saves the contact (a phone number in its international form, an order number in capitals) and, when the contact belongs to exactly one customer, that customer. It never saves an order or a verified buyer: see below.
- Staff send the order they chose as `orderId` (its ID or number), or a saved customer without one as `customerId`. A phone number or an email is not accepted there: `NOT_FOUND`.
- **Add their answer** (#1219), on the [card of an order](orders.md#the-card-on-the-order-1219), is **Add a review** for a customer who answered in a message or by phone. The order is fixed as the buyer, the short name is filled in and **Came through** starts at WhatsApp when the shop has that source. Above the fields it asks "Did they agree to publish it?", with a question to copy, in the order's language, that also asks for stars (`publishQuestion`). An answer only for the shop goes to the order's Notes.
- **Private link** ([orders](orders.md#the-customers-private-link-srcdomainorder-linksts-1217)): one review for each order, saved in one transaction with closing the form, so two presses save one. Refused with `ORDER_LINK_NOT_FOUND` (404), `ORDER_LINK_ENDED` (410), `ORDER_NOT_HANDED_OVER`, `REVIEWS_HIDDEN` or `ORDER_LINK_REVIEW_SENT` (409).
- **Limits of `POST /api/public/reviews`:** a body of at most 16 KB (`413`), and 10 reviews an hour from one connection, with and without a link together (`429`, [request limits](../architecture/system.md#request-limits); owner, 31 December 2026). A request that fails the field schema is not counted; its `422` names the fields. With Reviews hidden, a request without a link answers `404`.

### Which order a review belongs to (`src/domain/review-matching.ts`, #1216)

For a review that waits or was rejected, has a contact, and has no order or verified buyer yet, `matchReviews` works out the order each time somebody looks. The list, the filter **Buyer**, the preview and the publishing all ask it. One set of queries serves a whole page.

| Contact | Finds | Limit |
| --- | --- | --- |
| Phone number, email, Facebook username or numeric ID | The customer who has it, in the profile, in an order, or from a joined profile; then the newest finished order without a review | To the end of the day 3 months after the handover, in the shop's time zone, counted to the day the review was sent |
| Order number | That order | None |
| A person's name, or a Facebook address that does not lead straight to somebody's page | Nothing | |

- **Finished** is `PICKED_UP`, `DELIVERED` or `REFUNDED`: money returned later does not undo the handover (ADR-0022). A past order that staff typed in counts from its own day.
- **One order verifies one review.** An order is taken by a review in any status but `REJECTED`. A rejected review gives its order back; it cannot leave `REJECTED` with an order that another review has now (`ORDER_ALREADY_REVIEWED`), also not through a new public name, unless the same save gives it another buyer.
- Never found: an erased customer and their orders, and an order that waits for the answer to [who is ordering](orders.md#customer-identity-review).
- A username finds only the order of a review. It never joins customers or connects an order to one.

| `match.kind` | Buyer in the list | In the preview, while the review waits |
| --- | --- | --- |
| `FOUND` | Verified buyer | **Bought** and **Found by**. With several orders: **Choose another order** |
| `OLDER` | Older order | Whose it is and when, and **Connect this order** |
| `SEVERAL_CUSTOMERS` | Choose buyer | Their names, and **Choose the buyer** |
| `NOT_HANDED_OVER` | Not matched | Says so. The buyer is verified by itself after the handover |
| `TAKEN` | Not matched | Says so, and **Open that review** |
| `NONE` | Not matched | Nothing |

- **The order is saved when staff publish**, because a typed number does not prove who writes. The publishing looks once more in its transaction, so of two reviews that find one order only the first gets it. The screen sends the order it showed as `foundOrderId`, or `null`; when that is not what is found now, nothing is saved and the answer is `409 REVIEW_BUYER_CHANGED`. Without `foundOrderId`, as in `bulk_moderate`, what is found now counts.
- `verifiedBuyer: false` with the publishing leaves the review without the order and the badge: the tick **Show as a verified buyer** in the popup.
- A published review is not matched again. Badges from before #1216 stay.

### The shop's form

| Page | Rules |
| --- | --- |
| `classic`: popup on `/{locale}/reviews` | No star is chosen beforehand: sending without one shows an error beside the stars, before any other check. Sending is the permission, said above the button in the words of the shared form (#930). **Publish this review anonymously** shows "Anonymous customer" in place of the name field, and the typed name is not sent; unticking brings it back. Every field has its label, and each star button says its rating and whether it is chosen (#748). `/{locale}/reviews/write` redirects to the Reviews page |
| Sato: `/{locale}/reviews/write`, the shared form `_shop/review-form.tsx` | No star is chosen beforehand. Sending is the permission, said above the button. **Publish without a name** replaces the name field, and the typed name is not sent. Contact is optional |
| Every look: the [page of an order](orders.md#the-customers-page-1218), the same shared form | No contact field. The name is filled in with the short name and can be changed. When the send is refused because the review was sent already, the form or the link is gone, or the order is not handed over, the page changes to say so |

The shared form checks only how the contact is written (order number, Facebook address or username, email, phone number), never whether it is found. It reads it with `src/domain/review-contact.ts`, as the server does. A phone number is sent in its international form and an order number in capitals, as orders save them. The look gives the class names and what comes after sending; what was typed stays after a failure, with Back and with a change of language, until it is sent or the page is loaded again. The shop's form and the form of each order keep their own.

## Permissions

| Command | Permission |
| --- | --- |
| Read list/detail | `reviews.read` |
| Feature / unfeature only | `reviews.feature` |
| Status, verification, publication identity, linking, replies, consent confirmation, delete | `reviews.moderate` |
| Show/hide the storefront Reviews page | `reviews.visibility` |
| Choosing who bought the berries: `orderId` or `customerId` in `POST`, `PUT` or `PATCH`, and `GET /api/admin/reviews/buyers` | also `orders.read` and `customers.read`; the search needs `reviews.create` or `reviews.moderate` |

Permissions are checked per operation before any write. A content creator can add and publish reviews without choosing a buyer: a found order counts, and they see only that there is one.

## Two people on one review (#1112)

- Every change of an existing review (`PUT`, `PATCH`, `DELETE`) needs `expectedUpdatedAt`, the `updatedAt` of the copy the person saw. `DELETE` takes it in the address, and `bulk_moderate` one per review in `reviews: [{ id, expectedUpdatedAt }]`. Without it the answer is `422`.
- It is compared inside the transaction. When the review changed since, nothing is written, for `bulk_moderate` on none of the reviews, and the answer is `409 STALE_VERSION` with the same `detail` as [settings](settings-and-themes.md#conflicts): `{ changedFields, updatedBy, updatedAt }`. They come from the audit entries of the review; without one, such as after an anonymization, the name and time are `null`.
- A change always gives a later `updatedAt` than the one before it, also within one millisecond, so it tells any two versions apart.
- Joining two customer profiles moves their reviews without a new version, because nothing that staff decide changes.

The detail (`GET /api/admin/reviews?id=`) also returns the linked customer and order, each only to people who may read them (#966): the customer's `id` and `name` with `customers.read`; the order's `id`, `publicReference`, `status`, `fulfillmentDate`, `productNameEn` and `volumeMl` with `orders.read`. Each row of the list carries the same `order` (#955) and `customer`. Without the permission, or without a link, the value is `null`. `match` says how the buyer of a waiting review stands, or is `null`; the order's details and the customers' names in it need both permissions.

## Admin list

`/admin/reviews` is the [shared admin list](../design/current.md#list-943) with a preview beside it.

- Views, in the address as `status`: To decide (`PENDING` and `PENDING_CONFIRMATION`, the default), Published, Featured, Rejected and All. Hidden and archived reviews are only in All. The numbers count the whole shop, not the search.
- Search, one rating and **Buyer** (verified, which includes a found order, or not matched; `verified=true` or `false`, else `422`) narrow the view. A link with `open=<id>` shows that review even when it is not on the page.
- **Publish** stays off, with the reason beside it, until the reviewer's agreement to publish is recorded.
- **Bought** names the berry, litres and day of the linked or found order and opens it. People without `orders.read` see only whether the buyer is verified.
- **Publish** asks first and shows the text, name, buyer label and stars as visitors will see them. With a found order it has the tick **Show as a verified buyer**, on at first; with an older one it says so. **Reject** needs a reason; nothing is chosen for the person. A rejected review shows its reason.
- After any refusal the list and the open review load again. After a conflict the message says who changed what and when. A decision or a deletion is then asked again; a reply being written, the forms and the buyer search stay open with what was typed, and the next save is made on the latest version. In the forms, what the person had not changed follows the other person's change.
- **Edit review** shows the stars and the words, but not as fields.
- **Feature** is offered only for a published review with 5 stars. One that was featured with fewer stars before #1506 says "Not on the home page." and can be stopped.
- While a reply is being written its **Save** is the one main button.
- The popup of a deletion advises to reject instead only while the review is published or waits for a decision.
- After either decision the next review of the list opens, else the one before, and its name gets the focus. On a phone the list returns.
- **Link to a buyer**, **Add a review** and **Edit review** choose the buyer from one list (`review-buyer.tsx`, `GET /api/admin/reviews/buyers?q=`): by phone, email, Facebook username, name or order number. It shows the five newest orders, then five customers without an order, for berries bought before the website. An order that has a review or is not handed over is shown but cannot be chosen; cancelled orders are left out. A search that fails says so, instead of reporting no match.
- In **Add a review** the choice fills in the short name, "Riitta A.", which can be changed (`src/lib/short-name.ts`). Without a choice the review has no "Verified buyer". The stars start empty.
- While a reply is not saved, opening another review, closing the preview, Back, a change of view, search, filter or page, or a link to another page asks first. **Keep writing** returns to the same address. Before the tab closes or loads again, the browser asks in its own words. Signing out, and Back to the page before Reviews, do not ask (#1012). **Publish** and **Reject** stay off, with the reason in the preview, until the text is saved or cancelled.
- **Came through** names the source with the shop's own label; a review from a private link says "Order link". A deleted source shows its code in plain words, and so does a source the shop added when the person has neither `orders.read` nor `settings.sources.read`, such as a content creator.
- Someone with only `reviews.read` sees everything and a note that names the permission to ask for. A note also says when reviews are hidden in the shop, for people with `reviews.visibility`.

## Rules

- A rejection keeps its reason while only another field changes; a new reason replaces it, and leaving `REJECTED` clears it. The API records `OTHER` for a rejection sent without one.
- Only a published review with 5 stars can be featured; else `422`, for the stars with `featured: FIVE_STARS_ONLY` (#1506).
- A review stays featured until staff stop it or it is no longer published. There is no end date (#750, owner decision of 27 December 2026).
- Turning reviews on or off, here or in Settings, is one audited settings change with before and after (#743).
- `PUT` and `PATCH` refuse `rating`, `originalText` and `displayText` with `422` and a field error, also when the value is the same, and change nothing.
- Publication identity changes need a consent source and note (≥ 2 chars); a named review needs a public name (≥ 2 chars). Making a named review anonymous needs no re-moderation; switching from anonymous to named, or changing the public name, moves the review to `PENDING_CONFIRMATION` and unfeatures it.
- Buyer verification needs evidence: marking verified without a linked order or customer returns `VALIDATION_ERROR` (`verifiedBuyer: EVIDENCE_REQUIRED`). With an order → `DIGITAL_ORDER`; with a customer only → keeps an earlier `HISTORICAL_MATCH`/`STAFF_MANUAL` for that customer, else `STAFF_MANUAL`; unverified → `UNVERIFIED`. Reviews verified without a link before this rule keep that state through unrelated edits.
- Adding, linking and editing share one association rule: the order/customer must exist in this shop, a newly chosen order must be handed over (`409 ORDER_NOT_HANDED_OVER`) and have no other review (`409 ORDER_ALREADY_REVIEWED`), the customer must not be anonymized, and order and customer must belong to the same profile. While the linked order has a pending identity review, the link cannot change (`CUSTOMER_IDENTITY_PENDING`). Linking an order without a customer adopts the order's customer. An empty `orderId` takes the order away, and with a `customerId` puts the customer in its place. Review contact data is never copied onto an existing customer profile.
- Every single-review mutation commits the review change, audit entry, and rating rollup together; bulk moderation runs all reviews in one transaction.
- The audit entry of a change names the changed fields (`changedFields`), of a reply also whether there is one (`replied`). A deletion keeps only the rating. None of them holds the name or the reply (#742). Entries from before #1506 can also name `rating` and `displayText`.
- Every read/update/delete matches review ID + shop ID; another shop's review is "not found".
- Customer merges move reviews to the surviving profile (see [customers.md](customers.md#merge-mergecustomers)).
- Moving an order to another customer moves its linked review too, and gives the review a new `updatedAt` ([orders](orders.md#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178)).
- Anonymizing a customer makes their reviews anonymous and erases the stored name, contact and name-consent note; rating, text and status stay (see [customers.md](customers.md#retention-and-anonymization)). A review without a buyer whose contact is theirs loses the contact. Publishing a name again needs a new name from staff.

## Public display

- Rollup (`shops.ratingAvg`, `reviewCount`, `starDistributionJson`) counts only `APPROVED` reviews. With none, count and average are 0 and the storefront shows a localized empty state with no score or filled stars.
- Every page shows `originalText`. The Reviews page shows every published review, also the bad ones.
- The home page, and the reserve page of `classic`, show up to 3 featured reviews with 5 stars, picked at random from all of them, with the average and count of every published review. Nothing fills up the places: with none featured that part is hidden. Above them stands "Customer reviews" and "Picked by us", and under them one button, "See all reviews" ("Asiakkaiden arvosteluja", "Valitsimme nämä itse", "Katso kaikki arvostelut"), for every look in `_shop/highlight-words.ts`. The owner has not confirmed these words yet.
- Sato's reserve page shows only the average and count, also when no review is featured.
- On every public page, a review with `verifiedBuyer` shows "Verified buyer" ("Vahvistettu ostaja"); any other review shows "Public review" ("Julkinen arvostelu"). Public counts never call reviews verified.
- Sato's Reviews page shows the average, how many gave each number of stars, and the reviews ten at a time, newest or highest first. The filter offers only stars that somebody gave. Under it stands: "Verified buyer means that we have checked that the person bought from us. We have not checked who wrote the other reviews." / "Vahvistettu ostaja tarkoittaa, että olemme tarkistaneet hänen ostaneen meiltä. Muiden arvostelujen kirjoittajia emme ole tarkistaneet."
- `shops.reviewsVisible = false` hides the Reviews page and `/{locale}/reviews/write` (404). This setting, the page's menu and footer links, and the shop's phone and email work the same while the web shop is paused (#1158).
