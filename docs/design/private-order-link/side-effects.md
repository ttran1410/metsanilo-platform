---
status: future
area: design
code:
  - src/domain/orders.ts
  - src/domain/order-intake.ts
  - src/domain/reviews.ts
  - src/app/admin/dashboard
  - src/app/admin/orders
  - src/app/admin/settings
  - src/app/api/admin/orders
last_verified: 2027-01-01
---

# Private order link: side effects

Found by reading the code of `main` at `3fb5c00f` on 30 December 2026. Tick a row in [#1215](https://github.com/ttran1410/metsanilo-platform/issues/1215) when it was checked after building.

## Today's system

| What exists | What changes | Step |
|---|---|---|
| Confirm on the order page (`orders/[id]/order-detail-view.tsx`), in the orders list for one or several, and on the dashboard (`dashboard-workspace.tsx`). The day board has no new orders | One press becomes a small window with a question. All of them use the same window | #925 |
| "Create and confirm" for an order that staff type | Nothing. The source of the order is already saved as the way of contact (`order-intake.ts`) | #925 |
| `contactChannel` in the status call takes PHONE, SMS, EMAIL, OTHER, and may be missing | WHATSAPP and FACEBOOK are added, OTHER and EMAIL are gone, and staff must send one to confirm. Old orders keep what they have | #925, #1263 |
| Old browser tabs that are open during the release | Confirm answers `CONTACT_REQUIRED` with a clear message. Reloading helps | #925 |
| The question who is ordering, on an unclear website order (#1177) | It comes first. The confirm window opens when it is answered | #925 |
| The automatic step that starts picking (`operations.ts`) | Nothing. It never confirms an order | |
| Deleting an order that has a linked review fails | The review stays and loses its order | #738 |
| Deleting an order (`deleteManagerOrder`) | Deletes the link in the same transaction | #1217 |
| Erasing a customer | Deletes the links of their orders | #1217 |
| Orders in every channel are made in `intakeOrderCore` | The link of a website order is made there, once, also when the same request is repeated | #1220 |
| Open review form: a new or cancelled order counts as bought | Only a finished order counts. Badges already given stay | #1216 |
| A Facebook username never matches by itself (`customer-identity.ts`) | It finds the order of a review. Joining customers and connecting orders stay as they are | #1216 |
| Several orders for one contact: staff get `REVIEW_ORDER_AMBIGUOUS` | They choose from a list | #1216 |
| "Link to a buyer" lists every order | Orders with a review, or not handed over, cannot be chosen | #1216 |
| Erasing a customer leaves their contact in a review without a buyer | The contact goes, also from a review that two customers could have written | #1216 |
| A content creator ties a review to an order by typing its number | Only people who may read orders and customers choose a buyer | #1216 |
| The filter "Buyer" in Reviews reads a saved value | For a waiting review it is worked out | #1216 |
| Reviews, "Came through" and its filter know two sources | "Came through" shows "Order link", and `GET /api/admin/reviews?source=ORDER_LINK` finds them | #1217 |
| The public review call has no limit | 16 KB, and 10 an hour from one connection, open form and links together | #1217 |
| Add a review (window and `POST /api/admin/reviews`) | The same window also opens from an order, already filled in | #1219 |
| The messages in "Confirm the order" and after Mark ready and Send out | They get the link. Without a link the message comes as before | #1220 |
| Settings, Storefront, Pages | One more tick, off at first | #1218 |
| `orders.read` without `reviews.read` | The card shows the state, but not the stars | #1219 |
| The audit log | New words for: link made, link turned off, review asked, and the way of contact | #1217, #925 |
| An order page that staff opened before the customer asked | Every step answers `STALE_VERSION`, and the page loads the newest version | #1221 |
| The note about an order that waits 15 minutes | Hidden while a request to cancel waits | #1221 |
| Notifications | One more type, "Customer asks to cancel" | #1221 |

## Other plans

| Plan | How they meet |
|---|---|
| The new shop (#1137) | The order page must work in every look and in the old design. The link block on the "sent" page belongs to #1141, the shared review form is `_shop/review-form.tsx` (#1143) |
| "How do I cancel?" on the new How to reserve page | Has one more sentence while the order page is on (#1221) |
| Website chat and inbox (#1192) | After #1210 the chat shows this link for its own order. The order is still New: staff contact the customer. Ready texts of #1204 and the messages here must use the same words |
| Waiting list (#1192) | "I can't come" does not free the litres. They come free, and the list is told, when staff cancel |
| A picker's own page (#1190) | Needs the same kind of link. The shared part is `src/lib/private-link.ts` |
| Customer suggestions (#1173, #1178) | When an order moves to another customer, its review moves too |
| Cookies and visit counting | The order page is never counted, and sets no cookie |
| Privacy notice (#730) | One sentence about the page, and one about the review |

## The shop's address

A sent link holds the address of the shop. If the shop gets its own domain, the old address must keep sending people to the new one, as long as links may be in use.

## The way back

The tick in Settings turns the page off without a release. Going back to the release before the page makes sent links fail until it is released again; the rows stay in the database.
