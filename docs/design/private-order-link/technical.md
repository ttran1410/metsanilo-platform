---
status: future
area: design
code:
  - src/db/schema.ts
  - src/domain/orders.ts
  - src/domain/reviews.ts
  - src/domain/order-intake.ts
  - src/domain/order-links.ts
  - src/domain/order-link-values.ts
  - src/domain/order-message.ts
  - src/lib/private-link.ts
  - src/app/api/admin/orders
  - src/app/api/public
last_verified: 2027-01-01
---

# Private order link: technical design

The code examples show the shape. Names may change while building; the rules may not. Built in #1217: the table, the shared part (`src/lib/private-link.ts`, [ADR-0028](../../decisions/0028-private-links.md)), `order-links.ts`, both admin calls, the longer review call, `customerLink` and erasing. Built in #1218: the customer's page and the tick in Settings. Built in #1219: the staff card, the message window, Add their answer and the Review column, with no new table or call. Built in #1220: the link with a website reservation, the page before the handover, the block after sending, and the link in the messages of Confirm, Mark ready and Send out. Built in #1221: asking to cancel, with one column, `orders.cancel_asked_at` (migration 0081). What it does now: [orders](../../product/orders.md#the-customers-private-link-srcdomainorder-linksts-1217).

## One new table, one row per order
**src/db/schema.ts**

```ts
/** The customer's private link to one order: the reservation first, then the review form. The audit log keeps the history. */
export const orderLinks = sqliteTable("order_links", {
  id: text("id").primaryKey(),
  shopId: text("shop_id").notNull().references(() => shops.id),
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  /** 32 hex characters from randomBytes(16). Never logged or audited. */
  token: text("token").notNull(),
  createdAt: text("created_at").notNull(),
  /** A user id, or "public" when the customer's own reservation made it. */
  createdBy: text("created_by").notNull(),
  /** Last time staff asked for a review. Starts the three months again and clears reviewSentAt. */
  reviewAskedAt: text("review_asked_at"),
  /** Set together with the review, and closes the form. */
  reviewSentAt: text("review_sent_at"),
}, (table) => [
  uniqueIndex("order_links_token_unique").on(table.token),
  uniqueIndex("order_links_shop_order_unique").on(table.shopId, table.orderId),
]);

// reviews.source gets one more value. Text enums are checked in TypeScript only: no SQL change.
source: text("source", { enum: ["PUBLIC_FORM", "MANUAL_IMPORT", "ORDER_LINK"] })
```

| Decision | Why |
|---|---|
| Own table, not columns on orders | Making a link must not raise the order's version and refuse somebody else's open edit. |
| The end date is worked out, not stored | It follows the handover by itself. No change to the handover code, and changing 3 months later is one constant. |
| Token stored readable | Staff must be able to send the same link again. Who has it sees one reservation without contact details, and can send one review, which staff still check. |
| Turning off deletes the row | No extra state to handle. The audit log says who did it and when. |
| Deleted together with the order | The database does it, so it also works if the previous release is brought back. |
| The order's delete also removes it in code | Whether Turso enforces foreign keys is not proven (#738), so `deleteManagerOrder` deletes the row itself too. |
| One column on the shop: `order_page_visible`, off by default | The tick in Settings. Saved by the same call as the other page ticks. |
| No table for “how did you contact” | `orders.contact_channel` exists. The status call gets two more allowed values, `WHATSAPP` and `FACEBOOK`, and loses `OTHER` and `EMAIL` (#1263). No SQL change. |
| No link to the review in the table | The review already stores its order. |

### When the link ends

| Order | Last day |
|---|---|
| Open | None. It works as long as the order is open. |
| Picked up, delivered or refunded | 3 months after the latest of: the handover, the day the link was made, and the day staff last asked for a review |
| Cancelled, declined, rejected or not picked up | The same, with the planned day instead of the handover |

Always the end of that day in the shop's time zone (`shops.timezone`). If the month is shorter, its last day.

**src/domain/order-links.ts**

```ts
export const ORDER_LINK_MONTHS = 3; // src/domain/order-link-values.ts, so screens can read it

/** What the order page and the customer's history show for one order. */
export type CustomerLink = {
  link:
    | { state: "NONE" }
    | { state: "OPEN"; path: string | null; endsAt: string | null; reviewAskedAt: string | null; formClosed: boolean }
    | { state: "ENDED"; path: string | null; endedAt: string };
  review: { id: string; rating: number; status: ReviewStatus } | null;
  reviewRejected: boolean;
  /** Null when staff may ask for a review now. */
  cannotAsk: null | "NOT_HANDED_OVER" | "HAS_REVIEW" | "REFUNDED" | "REVIEWS_HIDDEN" | "CUSTOMER_ERASED" | "PAGE_OFF" | "CUSTOMER_UNCLEAR";
};
// path is null without orders.update; review is null without reviews.read.

/** All the shop's page may know. No full name, phone, email, address, note or staff name. */
export type OrderLinkPage =
  | { state: "NOT_FOUND" | "ENDED" }
  | { state: "OPEN";
      stage: "RECEIVED" | "CONFIRMED" | "READY" | "ON_THE_WAY" | "HANDED_OVER" | "CANCELLED" | "NOT_PICKED_UP";
      review: "NOT_YET" | "FORM" | "SENT" | "HIDDEN";
      firstName: string; shortName: string; publicReference: string;
      productName: Localized; quantity: number; volumeMl: number;
      fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
      handedOverOn: string | null;
      /** Null when the order is over (#1220). */
      coming: null | {
        pickup: { name: Localized; address: string; instructions: Localized; time: string } | null;
        itemsCents: number; deliveryFeeCents: number | null; totalCents: number | null;
        payment: { state: "OPEN" | "PAID" | "NONE" } | { state: "PART"; leftCents: number };
        /** Asking to cancel (#1221). Null when the berries are on their way. */
        cancel: "CAN_ASK" | "ASKED" | null;
        steps: { stage: Stage; done: boolean; at: { day: string; time: string } | null }[];
      } };

export function createOrderLink(tx, input: { orderId; publicReference; actor; now }): Promise<PrivateLinkToken>;
export function customerLinks(db, orderIds: string[], access, now?): Promise<Map<string, CustomerLink>>;
export function getOrMakeOrderLink(db, input: { orderId; askForReview; actor; access }, now?): Promise<CustomerLink>;
export function turnOffOrderLink(db, input: { orderId; actor; access }, now?): Promise<CustomerLink>;
export function readOrderLink(db, token: PrivateLinkToken | null, now?): Promise<OrderLinkPage>;
export function takeReviewRight(tx, token: PrivateLinkToken | null, now): Promise<{ orderId; customerId; productId; fulfillmentDate }>;
```

`customerLinks` takes many orders at once, so a customer with 80 orders costs one set of queries, not 80.

## Two new admin calls, two longer public calls

| Call | Does | Permission |
|---|---|---|
| `POST /api/admin/orders/{id}/link` | Returns the link, or makes one. With `askForReview: true` it also starts the 3 months again. Safe to repeat. Refused while the page is off or the customer is erased, also when a link exists. | `orders.update`; asking also needs `reviews.create` |
| `DELETE /api/admin/orders/{id}/link` | Turns the link off. Safe to repeat. | `orders.update` |
| `GET /api/admin/orders/{id}` | Adds `customerLink` | `orders.read` |
| `GET /api/admin/customers/{id}` | Adds `customerLink` to each order | `customers.read`; the field also needs `orders.read` |
| `POST /api/public/orders` | Makes the link with the order while the page is on, and adds `linkPath` to the answer (#1220) | None |
| `POST /api/public/reviews` | Takes an optional `linkToken` | None; the token |
| `POST /api/public/orders/cancel-request` | The customer asks to cancel (#1221). Safe to repeat | None; the token |
| `POST /api/admin/orders/{id}/keep` | Staff keep the order (#1221) | `orders.transition` |
| `POST /api/admin/orders/{id}/status` | To confirm, staff must send `contactChannel`: PHONE, SMS, WHATSAPP or FACEBOOK | orders.transition, as today |
| `POST /api/admin/reviews` | Changed in #1216: `orderId` is the ID or number of a handed over order without a review, and `customerId` a saved customer. “Add their answer” sends `orderId` | `reviews.create`; with `orderId` or `customerId` also `orders.read` and `customers.read` |
| `PUT /api/admin/shop-settings` | Takes `orderPageVisible` (#1218) | As today |

Admin, Manager and Staff have these permissions by default. No new permission is needed. The customer's page reads the order on the server, so there is no public call that returns a reservation.

**Staff ask for a review**

```ts
POST /api/admin/orders/9b1c…/link
{ "askForReview": true }

200
{ "data": {
    "link": {
      "state": "OPEN",
      "path": "/fi/order/7c1e…(32)",
      "endsAt": "2027-11-14T22:00:00.000Z",
      "reviewAskedAt": "2027-08-14T07:20:11.000Z",
      "formClosed": false
    },
    "review": null,
    "reviewRejected": false,
    "cannotAsk": null
  }, "correlationId": "…" }
```

The server returns a path. The browser adds its own address in front, so test and production links are always right.

**Customer sends the review**

```ts
POST /api/public/reviews
{ "linkToken": "7c1e…(32)",
  "rating": 5,
  "reviewText": "Hyviä ja puhtaita marjoja.",
  "displayName": "Päivi M.",
  "isAnonymous": false,
  "publicationAcknowledgement": true,
  "locale": "fi" }

201
{ "data": { "id": "…", "status": "PENDING" }, "correlationId": "…" }
```

With a token the server ignores `contact` and `productId`. The order decides.

The name. The page's answer has `firstName` for the greeting and `shortName` for the name field: first word, then the first letter of the last word; one word stays as it is. The full name is never sent to the page, because a link can be forwarded. With `isAnonymous: true` the form sends no `displayName`; staff still see the customer through the order. On the open form staff then see a name only when the contact matches a customer.

### Refusals

| Code | Status | When |
|---|---|---|
| `ORDER_NOT_HANDED_OVER` | 409 | A review is asked for or sent before Picked up or Delivered, or sent while the order waits for who is ordering |
| `ORDER_ALREADY_REVIEWED` | 409 | Staff ask, but the order has a review |
| `ORDER_REFUNDED` | 409 | Staff ask about a refunded order |
| `REVIEWS_HIDDEN` | 409 | Reviews are hidden in the shop |
| `CUSTOMER_ERASED` | 409 | The customer's personal data was erased |
| `CUSTOMER_IDENTITY_PENDING` | 409 | Staff ask while the order waits for who is ordering |
| `ORDER_LINK_REVIEW_SENT` | 409 | The customer sends a second review |
| `ORDER_LINK_ENDED` | 410 | The last day has passed |
| `ORDER_LINK_NOT_FOUND` | 404 | Wrong or turned-off link, another shop's, an erased customer's, or the page is off; the answer does not say which |
| `CANCEL_REQUEST_CLOSED` | 409 | The customer asks to cancel after the berries left, or staff keep an order without a request |
| `CONTACT_REQUIRED` | 422 | Staff confirm, or keep an order the customer asked to cancel, without saying how they contacted the customer |
| `ORDER_PAGE_OFF` | 409 | Staff make a link while the page is off in Settings |
| `VALIDATION_ERROR` | 422 | A field is missing or wrong, with the field's name |
| `PAYLOAD_TOO_LARGE` | 413 | The review request is over 16 KB |
| `TOO_MANY_REQUESTS` | 429 | More than 10 reviews, or 10 requests to cancel, in an hour from one connection |

**The one step that must be right**

```ts
// takeReviewRight, inside the same transaction as the insert of the review.
const row = await loadByToken(tx, token);   // this shop, page on, customer not erased
// Then: not ended, handed over, customer clear, reviews shown, no review yet.
const taken = await tx.update(orderLinks).set({ reviewSentAt: now.toISOString() })
  .where(and(eq(orderLinks.shopId, SHOP_ID), eq(orderLinks.id, row.link.id), isNull(orderLinks.reviewSentAt)))
  .returning({ id: orderLinks.id });
if (!taken.length) throw new DomainError("ORDER_LINK_REVIEW_SENT", "This order already has a review.", 409);
```

Only one request can change an empty “sent” to a time, so two taps at the same moment can never save two reviews.

## Rules for the cases around it

| Case | What happens |
|---|---|
| Staff change the day, amount or price | The page shows the new values at once. An old text message can be wrong; the page cannot. |
| Order made by staff, by phone or message | The link is made together with the order, as for a reservation in the shop (owner, 1 January 2027, #1415). |
| Past orders added by staff | Ask for a review makes the link, and the 3 months start that day. |
| The same reservation is sent twice after a lost connection | One order, one link. The repeated answer has the same link. |
| Money returned after the handover | The page and an open review form still work. The person did buy, and hiding unhappy buyers would make the rating false. Staff are not offered to ask. |
| The order already has a review from way 2, or a published one from way 1 | The page thanks for the review instead of showing the form. |
| A review from way 1 waits, and found this order | The page still shows the form. A review sent there gets the order; the waiting one stays without it ([open-form.md](open-form.md)). |
| Staff reject or delete a review sent through the link | The page still says it was sent. The form opens again when staff ask again (owner, 31 December 2026), or with a new link after the old one was turned off. The card says so and offers Ask again. |
| The order waits for who is ordering | No review through the link, and staff cannot ask. |
| Two customer profiles are joined | Nothing to do. The customer is read from the order when the review is sent. |
| Customer's data is erased | Links of their orders are deleted in the same transaction. |
| Reviews are hidden in the shop | The reservation part keeps working; only the form disappears. |
| The shop is paused or the season is over | The page keeps working. |
| The page is turned off in Settings | Links answer “This link does not work” with the shop's phone number. The card on the order says Off. Turning it on brings every link back. |
| The website chat makes the order (#1210) | The link is made in the same place in the code as for every order, `intakeOrderCore`, so the chat can show it. The order is New, and staff contact the customer as always. |
| The order is archived | Nothing changes. The page keeps working. |
| The order moves to another customer (#1178) | The review goes with the order. The page shows the name on the order. |
| The customer answered in the chat | Add their answer saves a review tied to the order. The page then thanks for it, and nobody is asked again. |
| The confirm message is open, but Confirm is not pressed yet | For a moment the message says confirmed and the page says received. Staff confirm right after. If they cancel, they must tell the customer. |

### Safety and privacy

- 128 random bits: the link cannot be guessed, unlike an order number. Every lookup is also limited to this shop.
- The page shows a first name, never the full name, phone, email or delivery address, because a link can be passed on.
- The page asks search engines not to list it, is never stored by caches, and does not pass its address on to other sites. Link previews show only the shop's name.
- Opening it uses nothing up: WhatsApp may open links to make a preview.
- The token appears in the web host's request log, as every address does. It never goes into our own logs, errors or audit log.
- Audit entries `order.link_created`, `order.link_turned_off` and `order.review_asked` name the signed-in person.
- The public review call takes at most 16 KB, and 10 reviews an hour from one connection, from the open form and links together (owner, 31 December 2026).
- The privacy notice (#730) needs a sentence about this page.
- Visits to this page are never [counted](../../product/overview.md#visit-counts-1252): it passes `opening: null` to `showLook`.
- The address of a picker's own page (#1190) needs the same protection, and uses `src/lib/private-link.ts` ([private links](../../architecture/system.md#private-links)).

## How we check both features

| When | What |
|---|---|
| Every pull request | Its own tests, the usual reviewers, and the docs it changes. |
| Step 2 | The strictest security review, because both features stand on it. |
| After step 3b | By hand: ask about a past order, review it on a phone, publish it. |
| After step 4 | By hand: one order from reservation to published review, for pickup and for delivery, on a phone and a computer. |
| Release | The review part goes live first. A problem in one part does not hold back the other. |

### Domain and API

- Two sends at the same moment save one review; the other gets `ORDER_LINK_REVIEW_SENT`.
- If saving the review fails, the form still works.
- Confirming without a way of contact is refused, and the order stays New. Each way is saved.
- With the page off, every link gives the same answer as an unknown one.
- Each of the 13 order statuses gives the right page, and only the finished ones the form.
- The last day is right for open, finished, asked-again and cancelled orders, at the end of a short month and when summer time ends.
- The same reservation sent twice gives one link.
- Ended, unknown, turned-off and another shop's links are refused.
- The review has the right order, customer, berry and day. A sent `contact` or `productId` changes nothing.
- Both admin calls: signed out, each permission missing, order not found.
- Erasing the customer and deleting the order remove the link.
- Step 6: a request to cancel changes neither the status nor the reserved litres.
- The page's data has no full name, phone, email, address or note, and the token is in no audit entry.
- Open form: a match verifies, no match does not, an unfinished order does not, a second review for the same order does not. A phone, email and username within and after 3 months; an order number after 3 months.
- A waiting review from the open form does not close the link. A published one does.
- A staff review for a past order, or for a saved customer without an order, is verified.

### Screens

- Every stage of the page in fi and en, for pickup and delivery.
- The card with no link, open, asked, ended and reviewed; hidden buttons without the permission.
- Each missing field gives a message at the field, and the focus moves there. Typed text stays after a failed send.
- 320, 390, 768 and 1280 px wide, text at 200%, keyboard and screen reader.
- By hand on a real iPhone and a real Android phone: Text message and WhatsApp open with the whole message. Phones differ here, so a test in the browser is not enough.

### Commands

```ts
npm run verify                          # every step
npm run verify:release -- origin/main   # step 2, with the migration
```

### Docs that change
`reviews.md`, `orders.md`, `customers.md`, `overview.md`, `system.md`, `access-control.md`, the glossary, and a new decision record.
