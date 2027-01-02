---
status: current
area: orders
code:
  - src/domain/order-input.ts
  - src/domain/phone-number.ts
  - src/domain/postcode.ts
  - src/app/phone-field.tsx
  - src/app/country-list.tsx
  - src/domain/order-intake.ts
  - src/domain/order-customer.ts
  - src/domain/order-customer-change.ts
  - src/domain/pickup-details.ts
  - src/domain/orders.ts
  - src/domain/order-deletion.ts
  - src/domain/test-orders.ts
  - src/domain/order-payment-summary.ts
  - src/domain/payment-retry.ts
  - src/domain/order-transitions.ts
  - src/domain/order-message.ts
  - src/domain/order-links.ts
  - src/domain/order-source.ts
  - src/domain/order-link-values.ts
  - src/lib/private-link.ts
  - src/domain/refund-window.ts
  - src/domain/shop-time.ts
  - src/domain/shop-location.ts
  - src/app/[locale]/_looks/classic/customer-address-fields.tsx
  - src/app/[locale]/_looks/sato
  - src/app/[locale]/_shop/use-reservation-steps.ts
  - src/app/[locale]/_shop/use-reservation.ts
  - src/app/[locale]/_shop/days.ts
  - src/domain/storefront-offer.ts
  - src/app/[locale]/_shop/reservation-words.ts
  - src/app/[locale]/_shop/send-reservation.ts
  - src/app/[locale]/order
  - src/app/[locale]/_shop/order-page.tsx
  - src/app/[locale]/_shop/cancel-request.tsx
  - src/app/[locale]/_shop/order-words.ts
  - src/app/[locale]/_looks/classic/order-page.tsx
  - src/domain/operations.ts
  - src/domain/order-day-check.ts
  - src/domain/season-reconciliation.ts
  - src/domain/season-reporting.ts
  - src/domain/admin-order-actions.ts
  - src/domain/admin-order-batch.ts
  - src/domain/admin-order-sort.ts
  - src/domain/admin-order-status-filter.ts
  - src/domain/admin-search.ts
  - src/domain/text-search.ts
  - src/domain/order-triage.ts
  - src/domain/order-customer-identity-review.ts
  - src/app/api/public/orders/route.ts
  - src/app/api/public/catalog/route.ts
  - src/app/api/admin/orders
  - src/app/api/admin/seasons/reconciliation
  - src/app/admin/seasons/reconciliation
  - src/app/admin/orders/[id]
  - src/app/admin/orders/actions
  - src/app/admin/orders/detail
  - src/app/admin/orders/form
  - src/app/admin/manual-orders
  - src/app/admin/orders/list
last_verified: 2027-01-02
---

# Orders

An order reserves one package × quantity of one product for a fulfillment date, by pickup or delivery. Orders come from the public storefront, from staff entry of phone/SMS/social orders ("external"), or as completed historical records. Every order reserves capacity in millilitres (except historical and [test orders](#test-orders)), keeps a snapshot of customer and catalog facts, and moves through a fixed lifecycle. All mutations are versioned, audited, and transactional.

## Intake channels

| Channel | Endpoint | Permission | Initial status | Capacity |
| --- | --- | --- | --- | --- |
| Public | `POST /api/public/orders` (body ≤ 16 KB) | none | `NEW` | reserved |
| Website chat (#1210, while Settings, Website chat allows it) | `POST /api/public/chat/orders` (body ≤ 4 KB) | none; 3 an hour for one visitor | `NEW` | reserved |
| External (staff) | `POST /api/admin/orders/external` | `orders.create`; `CONFIRMED` also `orders.transition`; [some answers](#who-is-ordering-srcdomainorder-customerts-1176) also `customers.write`; `waitingEntry`, which closes a [place in line](waiting-list.md) in the same transaction, also `waiting_list.write`; `conversationId`, which links the order to a [conversation](inbox.md#orders-in-a-conversation-1204) in the same transaction, also `inbox.reply` | `NEW` or `CONFIRMED` | reserved |
| Historical | `POST /api/admin/orders/historical` | `orders.create` | `PICKED_UP` or `DELIVERED` | none |

Rules (`src/domain/order-intake.ts`):
- Input is normalized and validated before persistence (`src/domain/order-input.ts`). A phone number follows the [phone number rule](#phone-numbers-srcdomainphone-numberts-1157).
- Product and package must be active, else `NOT_AVAILABLE`. A customer's order also needs `showOnReserve`: a product hidden from the reservation page is refused with `NOT_AVAILABLE`, while staff can still enter orders for it (#745). `shops.active = false` pauses the web shop: a customer's order is refused with `SHOP_PAUSED` (#917), while staff can still enter external orders, within every other limit (#928).
- Quantity is 1–100; only the 10 L package (10000 ml) allows quantity > 1 (`INVALID_QUANTITY`).
- A customer never reserves at a price or litres that the page did not show (#1365, #1366). The page sends what it showed for the whole order, without delivery: `shownSubtotalCents` and `shownVolumeMl`. When either differs from the shop's own total, also when the new price is lower, the order is refused with `409 PACKAGE_CHANGED` before any litres are held. The saved price and litres always come from the shop's catalog. A web shop page that was open before this check sends neither and is not compared; the website chat must send both. Staff are held to the [same rule](#a-price-or-litres-that-changed-under-the-form-1367).
- Date must be orderable: availability row resolved per [availability.md](availability.md), not closed (`DATE_CLOSED`), not full (`SOLD_OUT`), enough remaining capacity (`CAPACITY_CHANGED`), and today's same-day cutoff unless the row has `cutoffOverride = OPEN` (`SAME_DAY_CUTOFF`).
- A pause of the shared season or the product's harvest refuses every new order on its days, on every channel and with the season switch on or off: `DATE_CLOSED` with `reason` `SEASON_NOT_ACTIVE` or `ASSIGNMENT_NOT_ACTIVE` (#757, [ADR-0021](../decisions/0021-shared-season-ordering-policy.md)). A replay of an accepted order still returns its receipt.
- Staff take an external order on a closed, unplanned or past day, and for today after the cutoff, only by ticking **Take this order anyway** for that order (`allowDateOverride`). The box shows only with `orders.override_closed_date` and only when the exception would be accepted, starts off for each order, berry and day, and the server checks the permission (`403`); holding the permission alone overrides nothing (#712). It never passes a day that staff closed, missing capacity or a pause. For a day that staff closed, new orders and edits say that it is closed, the reason, and that reopening it in Availability helps, with and without the exception; customers never see the reason (#934). With `SHARED_SEASONS_ENFORCED=true` the date still needs a harvest season that is active or upcoming ([availability.md](availability.md)).
- An override on a day without a row creates one with exactly the order's litres and `acceptsOrders: false`, so nothing goes on public sale, also after a cancellation. For another order that day, staff first add capacity in Availability; planning keeps the day closed until they reopen it. The `order.created` audit entry records `closedDateOverride: true`.
- Capacity is reserved with a conditional update; a failed conditional update is a conflict, not a blind retry.
- Each public order creates one `NEW_ORDER` notification (event key `order:{id}:new:v1`) and an audit entry.
- Public receipts omit identity match and review information.

### Phone numbers (`src/domain/phone-number.ts`, #1157)

One rule reads a number for saving, searching and WhatsApp links, in the shop, the admin and the API. Numbers are saved in the international form, such as `+358401234567`. Every page and packing list shows them with spaces, `+358 40 123 4567` (`formatPhone`); calls, messages, copying and exports use the saved form (#1308).

- A number without a country code belongs to the shop's country, which is a [setting](settings-and-themes.md#location-1157), with or without the first zero. In Finland `040 123 4567` and `40 123 4567` are the same, and so are `+358 40…`, `+358 (0)40…`, `00358 40…` and `358 40…`.
- It is read with the shop's country where it comes in (orders, customers, reviews, settings). From there on it has its code, so another country in Settings never changes a saved number.
- Another country needs `+` or `00` in front. Its first zero is left out, except where it is a part of the number, as in Italy.
- Spaces, dashes, dots, slashes, brackets and the invisible marks of a pasted number do not matter.
- A wrong number is refused with `422 VALIDATION_ERROR` and one of these codes in `fieldErrors.mobile`: `PHONE_TOO_SHORT`, `PHONE_TOO_LONG`, `PHONE_UNKNOWN_COUNTRY`, or `INVALID_PHONE` when it has anything but digits. The forms check the same rule first and say the same in Finnish and English (`src/app/phone-text.ts`).
- A number that is saved already is not checked again when another detail of the order changes, so an order with an old wrong number can still be edited. Typing the number again corrects it.
- The length is checked with the country's own limits where they are listed, else with those of any number. The rule does not check that a number is in use.
- A Finnish mobile number (`040`–`048`, `050`) has 8–10 digits after its first zero, a landline 7–10, as in [Traficom's numbering plan](https://www.traficom.fi/sites/default/files/media/file/Suomen_numerointisuunnitelma.pdf). A few very old mobile numbers are shorter and are refused.
- Service numbers, such as `0600`, `0700` and `0800`, are refused with the code `PHONE_SERVICE_NUMBER`.
- A number that starts with the shop's own country code, such as `358`, is read with it as the code. A number in Häme that starts so, such as `03 581 2345`, needs its first zero.
- Some countries write numbers without a first zero, so a whole number can start with the same digits as the code: `47 12 34 56` in Norway, `393 123 4567` in Italy. There it is read as a number without its code when what follows the code is too short to be one. The countries are listed in `CODE_OR_NUMBER` (#1172).
- A form sends the number with its code, so it stays the same number when somebody changes the shop's country while the form is open (#1172).
- A search with at least three digits finds a part of a number too: `040 12` and `40 12` find `+3584012…`.

New order, Past order, Edit order, the customer form and Settings have the same phone field (`src/app/phone-field.tsx`): a button with the flag and the country code, then the number.

- The button opens a list of countries with a search by name, in Finnish and English, or by code. The shop's country, Finland and its neighbours come first. The list opens with the number's country marked, so Enter alone changes nothing. Arrow keys and Enter choose, and Escape closes only the list.
- A number typed or pasted with a code, such as `+46…` or `0046…`, changes the country by itself. Leaving the field puts spaces in the number. A first zero that somebody typed stays visible, and is left out when saving.
- In Edit order, the customer form and Settings, a number that nobody touched is not changed or checked when the rest is saved. A new order is checked as a whole.
- In New order the field also takes a name, so on a phone it opens the keyboard with letters.

New order and Past order take no typing until the page works (the server draws the form first, and what was typed into it was erased, #1489).

## Idempotency

- Every intake request carries an `idempotencyKey`, trimmed and unique per shop (`orders_shop_idempotency_unique`). Public orders take 16–64 characters (the storefront sends a UUID); staff external orders take 1–64, historical orders 16–64. The limits are the constants in `src/domain/order-input.ts`, shared by the public schema, the external route, and intake. A key outside the limit returns `422 VALIDATION_ERROR` with a `fieldErrors.idempotencyKey` entry.
- Same key + same payload fingerprint returns the original receipt with no new order or capacity effect.
- Same key + different payload returns `409 IDEMPOTENCY_CONFLICT`.
- The shown price and litres are not in the fingerprint. After `PACKAGE_CHANGED` the customer sends again with the same key, and a saved order still returns its receipt after a later change.
- After a refusal the storefront form keeps the customer's details, moves to the message and says what to do in Finnish or English: choose another date (`SAME_DAY_CUTOFF`, `SOLD_OUT`, `CAPACITY_CHANGED`), another date or berry (`DATE_CLOSED`, also after a pause of the season or harvest), another berry or size (`NOT_AVAILABLE`), or contact the shop because it may already have the reservation (`IDEMPOTENCY_CONFLICT`). It never shows the server's own message (#729). When the web shop is paused (`SHOP_PAUSED`), the message has buttons to call and to send a text message, and the send button goes (in `classic` the call button takes its place); a shop without a phone number offers email instead (#917).
- In `classic` the one-page form then reads the berries, sizes and days again after `DATE_CLOSED`, `SOLD_OUT`, `CAPACITY_CHANGED`, `SAME_DAY_CUTOFF` or `NOT_AVAILABLE` (#922). It chooses no other day, berry or size: Send is off until the customer does. The refused day stays chosen only while it still has room, also after the number is lowered. The form stays when the berry is gone. When the berries cannot be read, the message and the choices stay as they were. [The new looks](#reservation-in-steps-1141) go back a step instead.
- After `PACKAGE_CHANGED` or `INVALID_QUANTITY` the page reads the catalog again, shows the new price and litres next to the old ones, says that no reservation has been made, and keeps the customer's details. The customer sends again to accept. Several buckets of a size that is no longer 10 l become one. When the chosen day has no room for the new litres, the customer chooses another day first; in `classic` Send is off until then (#1365, #1366).
- After a sent reservation the storefront moves to the heading of the confirmation, with the reservation code right under it, and puts the focus there (#918).
- A concurrent insert race is resolved by re-reading the winner.
- Keys are stored on the order forever; there is no expiry or cleanup.

### Reservation in steps (#1141)

The reservation of every look after `classic` (`src/app/[locale]/_shop/use-reservation-steps.ts`). Today only Sato draws it; `classic` keeps its one-page form. Design: [rules](../design/storefront/rules.md#the-reservation).

- Steps: berry and size, day, details, sent. A link with a product opens the day step. Each step is one in the browser's history.
- Going back from a step, also after a refusal, starts the earlier step at its top, with the message in sight. Coming back from another page, such as the privacy notice, keeps the place (#1371).
- No day is chosen beforehand, and Continue is off until one is. Pickup is chosen beforehand.
- Every day the berry is on sale from today is shown: up to 7 as buttons, more as a calendar. A day that cannot be chosen says why.
- Several can be reserved only of the 10 l size, at most 100 and what one day has room for.
- Name and phone are required, and for a delivery only the street of the address.
- What was typed stays with Back, a change of language and a look at another page. It is kept in the page's memory only, so loading the page again loses it.
- A change of berry, size or number keeps the day when it has room, else asks for the day again.
- When the shop refuses the day or the berry, the customer goes back to that step with the reason, and what was typed stays (#1142). The days are read again from `GET /api/public/catalog`; when that fails, the refused day is still marked.

  | Code | What the customer is told |
  |---|---|
  | `SOLD_OUT`, `CAPACITY_CHANGED` | The day filled up |
  | `DATE_CLOSED` | The day can no longer be reserved |
  | `SAME_DAY_CUTOFF` | Reservations for today are closed |
  | `NOT_AVAILABLE` | The berry or size can no longer be reserved |

- `PACKAGE_CHANGED`, `INVALID_QUANTITY`: the customer stays on the details step with what changed, and the button says "Send again". Without room on the chosen day the day step opens with what changed and that the day has too little left. A day refused for another reason also shows a changed price or size.
- No answer: the button says "Send again". It sends the same idempotency key, so it never makes a second order.
- `IDEMPOTENCY_CONFLICT`: buttons to call and to send a message take the place of Send, until the page is loaded again.
- Season over (`seasonOver`, [public catalog](catalog-and-media.md)): the home page says so at the top and links to no reservation, and the reserve page says so in place of the steps. During a pause the message of the pause shows instead.
- A link to a berry or size that is gone, or has no days, says so until a day is chosen.

## Pricing and totals

- `itemSubtotalCents = package.priceCents × quantity` unless an agreed price is set.
- Pickup: `deliveryFeeCents = 0`. Delivery: fee is `null` (pending) unless staff enter it at creation. The storefront says "Delivery to be agreed" because there is no routing or pricing provider; staff agree the fee with the customer (distance pricing is in the [backlog](../roadmap/backlog.md)).
- `finalTotalCents = itemSubtotal + deliveryFee`, or `null` while the fee is pending. Every amount and the sum must be a safe non-negative integer (`orderTotalCents`).
- An agreed item price other than the catalog price or the current price needs `orders.pricing` and a reason (≥ 2 chars), on `PUT /orders/{id}/pricing`, `PATCH /orders/{id}` and, as `agreedItemSubtotalCents` with `adjustmentReason`, `POST /orders/external` (#947). For a new order the agreed price is part of what a repeated idempotency key must match, and `order.created` keeps the catalog price, the agreed price and the reason.
- `PATCH /orders/{id}` also takes `locale`, which puts the order's own pickup place in that language, and `profileSaveIntent: "SAVE"` (`customers.write`) with `expectedCustomerVersion`, which writes the address, handover method and language to the customer's profile as a new order does (#947). The order and the profile are saved together or not at all: a changed profile gives `409 STALE_VERSION`, and an order without a clear profile `409 CUSTOMER_IDENTITY_AMBIGUOUS`.

### Delivery fee changes (`assertDeliveryFeeChangeAllowed`)

| Change | Needs |
| --- | --- |
| Set a pending fee (`null` → value) | `orders.update` |
| Change/clear a set fee while status is `NEW`–`READY` and no payment exists | `orders.update` |
| Change a set fee after dispatch or first payment; clear it after the first payment, before dispatch | `delivery.override` |
| Change a paid delivery order to pickup, which removes its agreed fee (a fee of 0 is not removed) | `delivery.override` |
| Clear a set fee after dispatch | Nobody: `409 INVALID_ORDER`; enter another amount or 0 |
| Fee unchanged | nothing extra |
| Fee entered at creation | `orders.create` |
| Set the missing fee of a handed-over delivery, once | `orders.update`, only `PUT /orders/{id}/delivery-fee` |

- Applies to `PUT /orders/{id}/delivery-fee`, `PUT /orders/{id}/pricing`, `PATCH /orders/{id}`; refusal is `403 FORBIDDEN` with no change.
- Switching pickup → delivery without a fee leaves it pending (pickup's `0` is not a fee). Switching delivery → pickup is free for an unpaid order that is not dispatched (#767).
- An `OUT_FOR_DELIVERY` order cannot become a pickup, whatever the permission (`409 INVALID_ORDER`), because it would fit neither handover path (#767). The edit form turns **Pickup** off and gives the reason, for this and for a protected fee, and requires a fee once a priced order is dispatched.
- A delivered order without a fee has no total, so it takes no payment. Historical entry allowed this before #717. **Set delivery fee** on the order page sets the fee once (`isMissingFeeOpen`); the item price stays locked, and so does the fee afterwards (`409 ORDER_LOCKED`). When the order holds more money (payments less refunds) than the new total, the fee is refused with `409 PAYMENT_EXCEEDS_TOTAL`: correct the fee, or refund the difference first.
- `order.delivery_fee_set`, `order.pricing_updated`, and `order.updated` record the signed-in user. Every order domain function that writes an actor requires one; there is no literal fallback.

## Payments and refunds

- Payment (`POST /orders/{id}/payment`, `orders.payment.write`): positive cents, enabled payment method, an order that did not end without a handover (`INVALID_ORDER` on `CAPACITY_RELEASING_STATUSES`: cancelled, customer-cancelled, declined, rejected, no-show; #718), total resolved (`DELIVERY_FEE_PENDING`), and no more than is outstanding (`PAYMENT_EXCEEDS_TOTAL`).
- A historical order with total 0 gets its subtotal recalculated from the package price on first payment.
- Extra money (#600): a paid order can get smaller or cheaper, so the customer has then paid too much. `toReturnCents` = payments − refunds − total, floored at 0; it is 0 while the total is unresolved and on an order that ended without a handover, which returns all it holds. The payment status stays `PAID`. Staff see **35 € to return** on the order page, in the list, at the Pickup desk and under Needs attention, and the edit form and **Change price** say the amount before saving. It never stops a handover, and it stays visible until the money goes back.
- Returning extra money before the handover: the same refund request, on an open order, for at most `toReturnCents` (`REFUND_EXCEEDS_PAID`; `INVALID_ORDER` when nothing was paid too much). The order keeps its status, and the audit details add `beforeHandover: true`. Such an early return lowers what was paid towards the order, so if the order grows again the balance is open again. To return more, change or cancel the order first.
- Refund (`POST /orders/{id}/refund`, `orders.refund`) of a closed order: enabled method and reason required; refunds ≤ payments (`REFUND_EXCEEDS_PAID`). The order total does not matter, so money can go back while the delivery fee is pending. On a completed order (`PICKED_UP`, `DELIVERED`, `REFUNDED`) it must be inside the refund window unless the user has `orders.refund.override` (`409 REFUND_WINDOW_CLOSED`), and a full refund moves the order to `REFUNDED`.
- Money on an order that ended without a handover (cancelled, customer-cancelled, declined, rejected, no-show) can be refunded at any time (#716): no refund window, no `orders.refund.override`, never marked late. The order keeps its status, even after a full refund, and its capacity is not released again. Nothing refunds a no-show automatically.
- Refund window (#654, `src/domain/refund-window.ts`): the shop setting `refundWindowDays` is Off (`0`, no limit, the default), 1, 3 or 7 days. The window runs from `orders.completedAt` until the end of day N by the shop's clock (`shops.timezone`, #1157), where day 0 is the shop's calendar day of `completedAt` (picked up 21.9. 14:00 with 3 days: open until 24.9. 23:59:59), following DST. If the shop's time zone changes, a window that is open then can end at another hour. A completed order without `completedAt` counts as outside the window. `recordRefund` checks it in its transaction with the shop's own setting; `isWithinRefundWindow` is the rule the order detail uses too.
- Late refund: outside the window, `orders.refund.override` (default Admin and Manager, not Staff) still records the refund with a reason, and the `order.refund_recorded` audit details add `outsideWindow: true` and `windowClosedAt` (when the window closed, or `null` without `completedAt`).
- `orders.payment.write` records payments only, never refunds.
- Retry key (#791, `src/domain/payment-retry.ts`): every payment and refund request carries an `idempotencyKey` of 16–64 characters, unique per shop in `order_payments` (`order_payments_shop_idempotency_unique`). The same key with the same order, kind, amount, method and reference or reason returns the row it recorded, with no second row, audit or status change, even after the method was turned off. Any other content returns `409 IDEMPOTENCY_CONFLICT`. Without a valid key the request returns `422` with a `fieldErrors.idempotencyKey` entry, writes nothing, and asks staff to reload the page, which is what a page opened before this rule shows. Rows from before it, and payments entered with a historical order, have no key; the key of the historical order covers its payment.
- Handover (`POST /orders/{id}/handover`, `orders.transition`, #948) takes a payment and hands the order over in one transaction: both are saved or neither. A pickup becomes `PICKED_UP`, a delivery on its way `DELIVERED`. The body is `{ expectedVersion, idempotencyKey, payment?: { amountCents, method, reference? } }`. Without `payment` the order is handed over unpaid; with it the request also needs `orders.payment.write`. The rules and error codes are those of `/status` and `/payment`. The answer is `{ order, payment }`, with `payment: null` when there was none. The `order.status_changed` audit entry keeps the key as `handoverKey`, so a repeated request returns the same answer and writes nothing, and the same key with other payment details returns `409 IDEMPOTENCY_CONFLICT`. The order page uses it when a handover asks first; the [pickup desk and Deliveries](#packing-pickup-desk-and-deliveries) always use it.
- The payment, return and handover dialogs of the order page make one key when they open and keep it for every attempt. After a lost connection or a server failure they reload the order and say that trying again will not record it twice. If the reloaded order no longer allows the action, the dialog on the order page closes and says so. A newly opened dialog has a new key, so it can record an identical payment on purpose. The handover panel of the pickup desk and Deliveries makes one key each time it opens an order; after a lost answer it says that trying again records nothing twice.
- The order page offers **Take payment** to users with `orders.payment.write` only while the order is owed: payment status `UNPAID` and not ended without a handover (`isOrderOwed`, #718). It is hidden for `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`, and `PENDING_FEE`.
- The order page offers **Change price** with `orders.update`, while the order is open and the person can change at least one amount: the berries with `orders.pricing`, or the delivery fee by the [fee rules](#delivery-fee-changes-assertdeliveryfeechangeallowed) (#963).
- The order page offers **Return money** (amount, method, reason) to users with `orders.refund` on a closed order that still has money to refund, or on any order with extra money: in the payment card when there is extra money or the order ended without a handover (on a phone at the bottom when it is the next step), else under More. With a refund window it says until when ("Money can be returned until 24 Sep, 23.59."). After that the action is hidden without `orders.refund.override`; with it, it is **Return money late** and the dialog says so. The detail response carries `refundWindowDays`.
- Payment status (`summarizeOrderPayments` in `src/domain/order-payment-summary.ts`) is the same for the detail `paymentSummary`, the list `paymentStatus` and payment sort, and the CSV export. In order: `PENDING_FEE` (total unresolved), `REFUNDED` (refunds ≥ payments, with a later refund), `UNPAID` (outstanding > 0), `PARTIALLY_REFUNDED` (a later refund took some of the price back), else `PAID`. Outstanding is total − (payments − early returns), floored at 0. An early return is a refund recorded before `completedAt`, or on an order that is still open (#600); a later refund does not reopen a balance. A cancelled, customer-cancelled, declined, rejected or no-show order is never a debt (#718): it keeps its stored payment status, but the order page, list, preview and Pickup desk show **Nothing owed** instead of Unpaid, and the Unpaid view and count leave it out. The CSV export and payment sort keep `UNPAID`.
- Payment, refund, note, delivery-exception, status-change, and `capacity.released` audit entries record the signed-in user's ID; `order_notes.actor`, `order_payments.actor`, `orders.contactedBy` (on `CONFIRMED`), and `orders.pickupConfirmedBy` (on `PICKED_UP`) record the same value. Automation transitions record `system`. Older rows keep the email (before #914) or `manager` they were written with. The entry of a deleted order keeps its number and total, not the customer's name (#742).
- The order detail adds `actorName` to each note, payment and activity entry: the person's name in this shop, or `null` for automation and removed users. `order.updated` keeps the product and package names, litres and quantity before and after. A handover that leaves money open is marked `handedOverUnpaid: true` in its `order.status_changed` entry (#946). Older entries stay as they are.
- Payment visibility: without `orders.payment.read` or `orders.payment.write`, order detail/edit omit `payments` and `paymentSummary`; the list omits `paidCents`, `refundedCents`, `outstandingCents`, `toReturnCents`, `paymentStatus`, ignores the `unpaid` filter and payment sort; triage skips `PAYMENT_DUE` and `MONEY_TO_RETURN`; activity-log payment/refund/pricing/fee events keep action, actor, time but empty details.

## Lifecycle (`src/domain/order-transitions.ts`)

Pickup path: `NEW → CONFIRMED → PICKING → READY → PICKED_UP`. Delivery path: `… READY → OUT_FOR_DELIVERY → DELIVERED`.

| From | Allowed to |
| --- | --- |
| `NEW` | `CONFIRMED`, `CUSTOMER_DECLINED`, `CANCELLED` |
| `CONFIRMED` | `PICKING`, `CANCELLED`, `CANCELLED_BY_CUSTOMER` |
| `PICKING` | `READY`, `CANCELLED`, `CANCELLED_BY_CUSTOMER` |
| `READY` | `PICKED_UP` (pickup), `OUT_FOR_DELIVERY` (delivery), `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW` |
| `OUT_FOR_DELIVERY` | `DELIVERED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW` |
| `PICKED_UP`, `DELIVERED` | `REFUNDED`, only by a recorded full refund |
| all others | terminal |

- Endpoint `POST /api/admin/orders/{id}/status` (`orders.transition`) with positive `expectedVersion`; `PATCH /orders/{id}` is for edits, not status.
- The status endpoint refuses `REFUNDED` for every role with `409 INVALID_TRANSITION` and changes nothing (#768). Only `POST /orders/{id}/refund` sets it, in the same transaction as the refund that returns the last of the money.
- An order that waits for the answer to [who is ordering](#customer-identity-review) cannot be confirmed (`CUSTOMER_IDENTITY_AMBIGUOUS`).
- `PICKED_UP`, `OUT_FOR_DELIVERY` and `DELIVERED` are blocked while `finalTotalCents` is null (`DELIVERY_FEE_PENDING`; #794). The order page then offers **Set delivery fee** as its main button, and the list says why instead of offering the step.
- A reason (≥ 2 chars) is required for `CUSTOMER_DECLINED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`. A refund has its own required reason.
- A [test order](#test-orders) holds no litres, so nothing is released for it. Every cancellation exit (`CUSTOMER_DECLINED`, `CANCELLED`, `CANCELLED_BY_CUSTOMER`, `REJECTED`, `NO_SHOW`) from an active status (`NEW`–`OUT_FOR_DELIVERY`) releases the order's capacity, with a `capacity.released` audit entry in the same transaction (`releasesCapacity` in `src/domain/order-transitions.ts`, #528). Released volume can be ordered again for that date; there is no write-off prompt. `reservedMl` therefore equals the volume of active orders for the date.
- Releasing litres, by a cancellation exit, a move to another day or a delete, also checks the [waiting list](waiting-list.md#when-litres-come-free) in the same transaction and rings the bell when somebody there can get them now (#1197). On the order page, the message after a cancel or delete says so to a reader of the list, with **See who**.
- Release does not reopen a date: a past date, the same-day cutoff (unless the date has an `OPEN` override), `manualSoldOut`, and `acceptsOrders: false` still block new public orders.
- A replayed or concurrent transition fails the version check, so capacity is never released twice.

- Staff contact the customer before they confirm, and say how (#925): `CONFIRMED` needs `contactChannel`, one of `PHONE`, `SMS`, `WHATSAPP`, `FACEBOOK` (`CONTACT_CHANNELS`), else `422 CONTACT_REQUIRED` and the order stays New. Every order offers all four. Email is not one of them (#1263): it is an optional field, and `EMAIL` gets `422 VALIDATION_ERROR`. It is stored with `contactedAt` and `contactedBy`, and in the audit entry. Any other step ignores it. Older orders can have no channel, `EMAIL` or `OTHER`, and until #1001 every confirmation without a channel was stored as `PHONE`, so an old `PHONE` does not prove a call. An order that staff create as confirmed is not asked about: its source is stored instead.
- Transitions stamp `contactedAt`, `fulfillmentStartedAt`, `readyAt`, `dispatchedAt`, `completedAt`, `pickupConfirmedAt`.
- A pickup is confirmed only by handing the order over. The separate stamp for a `CONFIRMED` order, `POST /orders/{id}/pickup-confirm`, is gone (#963); old orders keep it, with its `order.pickup_confirmed` entry.

## Edits and locking

An order keeps its reservation context for life ([ADR-0021](../decisions/0021-shared-season-ordering-policy.md)).

- Mutations use `orders.version`/`expectedVersion`; stale writes return `409 STALE_VERSION`.
- The stored `seasonId` is the reservation context (null = legacy row). Edits, cancellation, and deletion release from that context; only edits on the same row reuse the volume. A missing or insufficient original reservation blocks the change (`CAPACITY_CHANGED`).
- Only a change to the reservation (date, product, package, or quantity) is date-checked: not in the past, and inside the product window before the shared-seasons cutover. Contact, source, and other details stay editable on an open order whose date has passed or is months ahead (#688). The edit form takes "today" from the shop's timezone (`shopToday` in the edit data), has no 7-day limit, and checks the day only when the day or the berries change.
- Volume, product and package names, item price and pickup or delivery-origin location are what was sold. Only a changed product, package or quantity takes them from today's catalog (and then needs an active product and package), and only a changed method takes today's location: a change to pickup stores the pickup name, address, instructions and time as a new order would, and a change to delivery clears them (#804). A details-only edit moves no capacity, whatever happened to the package since (#713, #720).
- An order in a harvest season moves only to another date of that same harvest season, with the season switch on or off (#760). A date in another harvest season, which includes any other product, is `SEASON_MISMATCH` with `reason: "DIFFERENT_ASSIGNMENT"`: cancel the order and create a new one. An order without a harvest season (`seasonId` null) moves only to a date that has a season-less row; a date that only a harvest season covers is `DATE_CLOSED` with `reason: "NO_LEGACY_AVAILABILITY"`. A refused move changes no balance, version or audit entry.
- With `SHARED_SEASONS_ENFORCED=true` (#483), staff may move an order to `UPCOMING` or `PAUSED` dates of its harvest season but never to `COMPLETED` or archived ones (`DATE_CLOSED` with the sale `reason`), and the product's `availableFrom`/`availableThrough` no longer limit edits. A pause never blocks fulfillment, cancellation, or detail edits.
- While the order's harvest season or shared season is paused, an edit may not raise its litres, by quantity, package or together with a move, with the season switch on or off: `DATE_CLOSED` with `reason` `ASSIGNMENT_NOT_ACTIVE` or `SEASON_NOT_ACTIVE`, and nothing is saved (#880, [ADR-0021](../decisions/0021-shared-season-ordering-policy.md)). An order without a harvest season is refused the same way while a paused one covers its product and new date. Fewer or equal litres, and such a move, are allowed. A harvest archived while paused still blocks them; it cannot be resumed, so the message then offers only to keep or lower the litres. The edit form shows the same refusal before saving, from `external/check`.
- When a save is refused, by the form or by the server, the edit form shows the reason at its top, brings it into view and moves the focus to the first wrong field, or to the reason when no field is wrong, and keeps the entered values (#884).
- The edit form locks the berry of an order from a harvest season and says between which days it can move (`moveScope` in the edit data). The other berries still show their litres left on the chosen day.
- On a closed or sold-out day, staff may lower an order or keep its litres; the difference is released and the day stays closed. More litres, or a move to a closed day, is refused (#787). On a day closed at the [season cutover](../engineering/operations.md#season-cutover) package and quantity cannot change at all (`DATE_CLOSED`, `reason: "CLOSED_AT_CUTOVER"`): cancel the order and create a new one on a harvest day. With the switch on, every sold-out season-less day counts as closed at the cutover. Past days stay locked.
- Closed orders lock items, quantity, date, method, and pricing (`ORDER_LOCKED`, no version or audit change). Source, Facebook profile, contact details and [the customer](#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178) stay editable; the UI labels the link "Edit details".
- An edit cannot remove the last of phone, email and Facebook name (`422`, `fieldErrors` `REQUIRED` on the removed field), and refuses an invalid email (`INVALID_EMAIL`; #805). An old order without any of the three stays editable.
- Notes (1–2000 chars) and delivery exceptions are separate audited operations that record the signed-in user.

## Test orders

An order that an admin makes to try the shop (`orders.is_test`, #1509).

- **Who makes one.** Only a person with the role Admin; no permission gives it (`403 FORBIDDEN`). On New order the tick is **This is a test order** (`isTest` on `POST /api/admin/orders/external`). An order for somebody from the waiting list or a conversation is never a test (`422`). Web shop, chat and past orders are always real.
- **The mark never changes.** An edit ignores `isTest`. The same idempotency key with the other mark is `409 IDEMPOTENCY_CONFLICT`.
- **The day.** It needs a product and package that the shop sells, today or later. It takes no litres and no harvest season, so a full, closed, unplanned or paused day does not matter, also when it moves to another day.
- **No customer.** It saves none, asks nobody [who is ordering](#who-is-ordering-srcdomainorder-customerts-1176), and cannot be put under one or get a review (`409 TEST_ORDER`). After the handover its customer page only says thank you.
- **It counts nowhere:** not in the tab and menu numbers, Needs attention, Unpaid, Customer to choose, the dashboard, reports, season figures, customer figures, the orders CSV (also when selected), the waiting list, chat links or review matching. It makes no notification, and **Run automation** leaves it.
- **Staff still see it**, marked **TEST**, in the Orders list and its preview, on the order page, Packing, the pickup desk and Deliveries. The packing slip writes TEST before the name and leaves it out of the totals.
- **Otherwise it is an ordinary order:** status steps, payments, refunds, notes and the private link work. While it exists, its product and package count as used.
- **Code rule.** A query that counts orders, adds up money or litres, or says something about a customer uses `realOrder` (`src/domain/test-orders.ts`).

## Delete, archive, batches

- Delete (`orders.delete`): a [test order](#test-orders) can always be deleted. A real order only when nobody ever paid for it: with any payment or refund, or the status `REFUNDED`, it is `400 PAYMENT_EXISTS`, and staff cancel or archive it instead. An unpaid order can be deleted in any status, also after the handover.
- Deleting gives back the litres that the order holds, also after the handover. A cancelled, declined, rejected, no-show, historical or test order holds none. When the day of a closed order no longer has them, the order is deleted and nothing is given back; for an open order that is `409 CAPACITY_CHANGED`. The audit entry records `returnedMl` and `isTest`.
- Deleting needs the order's number and a reason of 2–500 characters (#1120): `DELETE /orders/{id}` takes `{ publicReference, reason }`. The number is compared without spaces around it and in any letter case. A missing or wrong one is `422 VALIDATION_ERROR` and changes nothing. The reason is stored in the `order.permanently_deleted` audit entry, which is never purged, so the dialog asks staff not to write customer details there. The order page and the Orders list use the same dialog (`detail/delete-order-dialog.tsx`).
- A review linked to the order stays, with its text, stars, state and verified badge, but without the order and its day (#738). A review that knew its customer only through the order keeps that customer, so erasing the customer still clears it. The audit entry counts them as `unlinkedReviews`.
- The order's [private link](#the-customers-private-link-srcdomainorder-linksts-1217) is deleted with it (#1217).
- A conversation linked to the order stays, without the link (#1201). The audit entry counts the links as `unlinkedConversations`.
- Archive (`orders.archive`): only closed orders; active ones return `INVALID_TRANSITION`. An order in Unpaid is refused too (`409 PAYMENT_DUE`, #1169), because Unpaid leaves archived orders out; the answer names no amount. So is an order with extra money to return (`409 MONEY_TO_RETURN`, #600). Archived orders still count in totals.
- Batch archive/unarchive/delete (`/orders/batch-archive`, `/orders/batch-delete`): 1–100 unique non-empty IDs, unknown fields rejected. Not atomic — each order has its own transaction. Returns one outcome per ID (`succeeded`, `already_done`, `skipped`, `failed`, `not_processed`) plus counts; continues past expected business rejections, stops at an unexpected failure and marks the rest `not_processed`. Failure text never reveals cross-shop existence. `batch-delete` takes `{ orders: [{ id, publicReference }], reason }`: every order needs its own number, and the one reason goes to each entry. The Orders list sends one order at a time.
- The client clears only succeeded/no-op selections and refreshes only if an order changed.
- Bulk status change (#945) has no batch endpoint: the browser sends one status request per order (`actions/move-orders.ts`). Only orders with the same next step move together. A dialog lists them first, and for Confirm asks once how the customers were contacted, then the list counts "Confirming 2 of 4". It follows the batch rule: a 4xx rejection (stale version, illegal transition, missing fee) names that order and the reason, and the next order follows; a 5xx or network failure stops, and the rest are named as not tried. Orders that did not move stay selected. Cancelling and other steps that need a reason stay on the order page.

## Historical orders (`createHistoricalOrder`, `src/domain/operations.ts`)

- Completed status must match method (`PICKED_UP` ↔ pickup, `DELIVERED` ↔ delivery); reason required; phone or Facebook profile required.
- The fulfillment date must exist and be today or earlier in the shop's timezone (`422` with `fieldErrors.fulfillmentDate`; #813).
- `completedAt` is when the customer received the order: an ISO date and time with an offset, stored in UTC, not in the future (`422` with `fieldErrors.completedAt`). The refund window runs from it, so a refund of an old handover needs `orders.refund.override`. `createdAt` and the audit entries keep the time of entry (#765).
- The form asks for one day and its time, in the shop's timezone, and sends the day as both `fulfillmentDate` and the day of `completedAt`. The API still accepts two different days. The form fills in 12:00 for a past day and the current time for today when staff choose the date; once they change the time, it stays. So 12:00 may mean that nobody knew the time; it does not affect the refund window, which counts days. The API has no default. In the hour that a daylight saving change repeats, the second one is meant; a time in the hour it skips is saved one hour later.
- A payment entered with the order is recorded at `completedAt`: the form assumes that the customer paid at the handover. For a payment at another time, record the order as **Not paid**; a payment added later carries the time it is recorded.
- Every request carries an `idempotencyKey` (#766). The same key and content returns the original order with no second order, payment, customer change or audit, whatever the spelling of the phone number or offset; permissions are checked again. Other content returns `409 IDEMPOTENCY_CONFLICT`. Without a valid key the request returns `422` with `fieldErrors.idempotencyKey`, writes nothing and asks staff to reload, which is what a page opened before this rule shows. The order keeps a SHA-256 hash of the content, not a copy.
- The form makes one key when it opens and keeps it for every attempt, also after edits, so one form saves at most one historical order. After a lost connection it says that nobody knows if the order was saved and that trying again will not save it twice. A newly opened form has a new key, so staff can record an identical sale on purpose.
- A delivery needs its fee, and 0 is allowed (`422` with `fieldErrors.deliveryFeeCents`; #717), because the order is closed from the start. External orders may still leave the fee pending.
- A payment is optional and follows the ordinary rules (#754): `orders.payment.write` on top of `orders.create` (`403`), positive cents, an enabled method (`PAYMENT_METHOD_DISABLED`), at most the total with the fee (`PAYMENT_EXCEEDS_TOTAL`). It is saved with the order in one transaction and writes its own `order.payment_recorded` audit; a refusal writes nothing. The form offers only enabled methods (#926). Without the permission it records the order as **Not paid** and says why.
- In the form, the amount follows the calculated total until staff edit it. After that the typed amount is sent exactly, with a decimal comma or point. An empty, zero, negative or unreadable amount, or one above the total, shows an error on the field and sends nothing (#815).
- Reference prefix `H-`, `seasonId = null`, no capacity reservation, `historicalEntry = true`, audit `order.historical_created`. Past availability is never changed; reports include the order in its original period.
- When the details point to somebody else, staff answer [who got the order](#who-is-ordering-srcdomainorder-customerts-1176) before it is saved. A past order never changes a profile's contact details; the answer "they share the number" adds a second name.

## Season links (`src/domain/season-reconciliation.ts`, #486)

A reviewed season link (`orders.reportingAssignmentId`) says which harvest season an order counts towards in reports. Without one, the order counts towards the harvest season it was sold from (`seasonId`). A link never changes `seasonId`, capacity, payments, prices, or status, so a later cancellation still releases the original reservation. The customer timeline ([customers](customers.md), #487), reports, the season filter, and season figures read links ([season figures](reports-and-dashboard.md#season-figures-srcdomainseason-reportingts-488), #488).

- Staff with `orders.season_link` review orders at `/admin/seasons/reconciliation`. `GET /api/admin/seasons/reconciliation/preview?group=&page=&productId=&from=&to=` returns one group, 25 orders a page, with counts for all groups, the litres of the whole group (`totalVolumeMl`) and the shop's products for the filter. It contains no customer details.
- The product and the first and last fulfillment day are optional and narrow every group, its count and its litres; the database applies them, and the range has no maximum length. An unknown product gives an empty result; an impossible date or a last day before the first is `422` (#789). The page keeps the group, page, filters and open order in its address. The two days are under **More**, or under the one filter button on a phone. A half-typed date leaves the filter as it was, and a day in the address that does not exist filters nothing. A last day before the first loads no orders and says why. A new group, page or filter clears the selection, and a new group or filter starts at page 1. It shows the litres of the group and of what is being saved.
- On a computer, staff tick orders in `SUGGESTED` and choose a harvest in the row in the other groups, then save from the selection bar. A phone has no selection: it saves one order from its preview (#1119). `MISSING` offers no choice. Saving asks for a reason.

| Group | Orders |
| --- | --- |
| `SUGGESTED` | No season, and one harvest season covers the date |
| `AMBIGUOUS` | No season, and several cover the date (only possible in data from before shared seasons) |
| `CONFLICT` | The date is outside the order's harvest season, or its linked harvest season left its shared season |
| `MISSING` | No season, and no harvest season in a shared season covers the date |
| `LINKED` | Already reviewed |

- An order inside the harvest season it was sold from needs no review and is not listed. Open, completed, and cancelled orders are included.
- A link needs a harvest season of the same product that covers the fulfillment date and belongs to a shared season (`SEASON_MISMATCH` with `reason`). Archived and completed ones are allowed for finished orders. An unfinished order cannot join a completed or archived harvest season, or one in a completed or archived shared season (`SEASON_HAS_UNFINISHED_ORDERS`, naming the order); the page does not offer it and `finishFirst` says why (owner decision, 27 December 2026, #778). Links saved earlier stay, and removing one is always possible. Staff may also confirm the harvest season the order was sold from when the date is outside it.
- `POST /api/admin/seasons/reconciliation/apply` takes a `reason` and 1–25 `choices` with the reviewed order and harvest season versions; `assignmentId: null` removes a link. It saves all or nothing: any change since the review is `STALE_VERSION`. An order that already has the requested link is skipped, so a retry is safe. Each change audits `order.season_link_changed` with the previous and new link.
- Changing a linked order's product or date removes the link and records it as `removedReportingAssignmentId` in `order.updated`.

## Who is ordering (`src/domain/order-customer.ts`, #1176)

New order, Record a past order and [Edit order](#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178) ask one question at a time when the details point to somebody else: first who owns the detail, then the name, then what differs from the profile. A detail is a phone number, email or Facebook name. A Facebook name that is not a numeric ID counts only when the order has no phone or email.

| Situation | Answers |
| --- | --- |
| The detail belongs to a customer and the name does not fit | The customer; they share it (`SHARED`); new owner of it (`NEW_OWNER`, new orders only) |
| Several customers have the detail | One of them |
| Chosen customer, and the detail belongs to another one | Use the other one; put the saved detail back, or remove this one |
| Chosen customer, and the name does not fit | The customer's name; `SHARED`; somebody else |
| Chosen customer, another detail than saved (new orders only) | Save it (`SAVE`); only for this order (`ONCE`); put the saved one back |
| The same full name is a customer with other details, or the same Facebook name with a name that fits | That customer; a new customer (`NEW_CUSTOMER`). Several such customers each get a button |

- A name fits when each of its words starts a word of the customer's name or of one second name. A detail whose owner's name fits, or with no name written, goes to the owner without a question. The same-name question needs a first name and a surname.
- `SHARED` adds the written name as a second name (2–120 characters; at most 20, else `422` `TOO_MANY_NAMES`).
- `NEW_OWNER` takes the detail off the old customer, also one that came with a joined profile (#715), and creates a new one, in the order's transaction. The old customer may be left without contact details; old orders stay.
- `POST /api/admin/orders/external` and `/orders/historical` take `customerAnswers`. Without the answer that is needed, or when that customer changed since, they save nothing and return `409 CUSTOMER_QUESTION_OPEN` with `detail.question`.
- `POST /api/admin/orders/external/customer` (`orders.create`) returns that question, or an offer to fill in the customer the order would go to, and saves nothing.
- `SHARED`, `NEW_OWNER` and `SAVE` need `customers.write` (`403`). Without it the form offers only the other answers.
- A question names the customers it is about, with how many orders they have, to everybody who may create or edit orders. Without `customers.read` it shows no saved detail, and there is no offer.
- Choosing between two customers needs no `customers.identity.resolve`.
- Choosing another customer, or none, forgets the answers given before.
- The order's audit entry keeps the answers in `customerAnswers`, with IDs and field names only.
- A website order is asked about on the order page instead ([below](#customer-identity-review)).

## Customer identity review

The customer on the website is never asked, and neither the receipt nor the staff alert says anything about a match (`src/domain/order-customer-identity-review.ts`, #1177). A name "fits" as [above](#who-is-ordering-srcdomainorder-customerts-1176).

| Website order | Result |
| --- | --- |
| Nobody has its contact details | A new customer, also when somebody has the same name |
| One customer has them and the name fits | Linked at once. A phone number or email that the customer does not have stays on the order only |
| Anything else | It waits for staff |

A waiting order keeps its snapshot and reservation, has `customerId = null`, and gets a `PENDING` row in `order_customer_identity_reviews` with candidate IDs and the reason `ANOTHER_NAME` (one customer, another name) or `AMBIGUOUS_IDENTIFIERS`. A marketing opt-in on it is not saved. It can be edited, declined and cancelled, but not confirmed. Choosing a saved customer for it, with [Change customer or in Edit order](#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178), also answers the question. Staff orders never wait here.

The question is worked out from the order and the customers as they are now, also for an older waiting order:

| Question | When | Answers |
| --- | --- | --- |
| `OWNER` | One customer has the details and the name does not fit | The customer (`CUSTOMER`); `SHARED`; `NEW_OWNER` |
| `CHOOSE` | The details belong to several customers | One of them (`CUSTOMER`) |
| `SAME_NAME` | The only detail is a Facebook name without a numeric ID, and the name fits | That customer (`CUSTOMER`); `NEW_CUSTOMER` |
| `FITS` | The order or a customer was corrected, and they now fit | That customer (`CUSTOMER`) |
| `NEW` | No customer has the details any more | `NEW_CUSTOMER` |

- `CUSTOMER` links the order, keeps the name on it and saves nothing on the customer, so the next order with that name waits again.
- `SHARED` and `NEW_OWNER` do to the customers what they do in a staff order. **New owner** asks once more before it saves.
- `NEW_OWNER` and `NEW_CUSTOMER` make the customer from the order, without marketing consent.
- `POST /orders/{id}/customer-identity` takes `expectedVersion` and `answer`: `{ answer, customerId, version }`, or `{ answer: "NEW_CUSTOMER", customerIds }`. It needs `orders.transition`, and `SHARED` and `NEW_OWNER` also `customers.write`. No reason is asked.
- The customer changes, the link and the audit entry `order.customer_identity_resolved` are saved together. The entry holds the answer and IDs, and for `NEW_OWNER` the moved field names. The order's contact details stay.
- It refuses with `409`: `IDENTITY_REVIEW_NOT_PENDING` (already answered), `STALE_VERSION` (the order changed or is no longer new), or `CUSTOMER_QUESTION_OPEN` with `detail.question` (the answer is not to the current question, or that customer changed).
- The order page shows **Who is ordering?** at the top. `GET /orders/{id}` returns the question as `whoOrders` only for a new order and somebody with `orders.transition`; others read which permission is needed. Without `customers.write`, only answers that change no saved customer are offered. Without `customers.read`, no saved detail is shown.

## The customer of a saved order (`src/domain/order-customer-change.ts`, #1178)

Any saved order can move to another customer, also a finished one. The order's review moves with it. Payment, price, status, litres and address stay. A move is audited as `order.customer_changed` with the two customer IDs.

**Change customer** (customer card on a computer, More on a phone; `orders.update` and `customers.read`):

- Staff search saved customers and choose one. No reason is asked, and neither profile changes.
- The tick, on at the start, also writes the customer's name, phone, email and Facebook name on the order. A customer without a number leaves the order's own number, and one without any contact detail leaves all of them.
- `PUT /api/admin/orders/{id}/customer` takes `expectedVersion`, `customerId` and `writeDetails`. The same customer is `422`, an erased or unknown one `404`.

**Edit order:**

- Phone, Name, Email and Facebook name [suggest saved customers](customers.md#suggestions-in-the-order-forms-srcdomaincustomer-searchts-1174). Choosing one moves the order and fills in only the name and contact details, with the same two exceptions as the tick.
- A changed name or contact detail that does not fit asks [who is ordering](#who-is-ordering-srcdomainorder-customerts-1176) before saving. After a choice of another customer, everything on the order is checked against them; otherwise only what changed. A past order counts as a past order there too.
- Changing the day, berries or address asks nothing. So does the order of an erased customer, unless staff choose another one. A waiting website order is [asked on its own page](#customer-identity-review).
- `PATCH /orders/{id}` takes `customerId` (`null` means somebody else; left out, the customer stays) and `customerAnswers`. Without the answer that is needed it saves nothing and returns `409 CUSTOMER_QUESTION_OPEN` with `detail.question`. `POST /api/admin/orders/{id}/customer/check` (`orders.update`) returns that question and saves nothing.
- Without `customers.read`, `customerId` can only be a customer who has a contact detail or the full name on the order, as in the questions. Another one is `403`.
- A saved customer gets a phone, email or Facebook name from the edit only when they have none, the editor has `customers.write` and the order is not a past one.

## The customer's private link (`src/domain/order-links.ts`, #1217)

One link for each order, for the reservation and later the review ([ADR-0028](../decisions/0028-private-links.md)). The customer opens it as [their page](#the-customers-page-1218). Every new order makes it in the same transaction (`intakeOrderCore`), once, also when the request is repeated: a reservation in the shop or the chat (#1220), and an order that staff make (#1415). A past order that staff add, and an order from before this or from while the page was off, gets one when staff first write to the customer or ask for a review, from [the card on the order](#the-card-on-the-order-1219) or [a ready message](#contacting-the-customer-925). Links work only with `shops.orderPageVisible`: Settings, Storefront, **Customer's order page**, off by default.

| Call | Does | Permission |
|---|---|---|
| `POST /api/admin/orders/{id}/link` | Gives the link, or makes it. `askForReview: true` also opens the review form and starts the 3 months again. Safe to repeat | `orders.update`; asking also `reviews.create` |
| `DELETE /api/admin/orders/{id}/link` | Turns the link off. Safe to repeat | `orders.update` |

Both answer with `customerLink`, which `GET /api/admin/orders/{id}` and each order in `GET /api/admin/customers/{id}` (with `orders.read`) also carry:

- `link.state`: `NONE`, `OPEN` or `ENDED`. `OPEN` and `ENDED` carry `path`, which is `null` without `orders.update`. `endsAt` is `null` while the order is open. `formClosed` (`OPEN`): a review was sent through the link and then rejected or deleted.
- `review`: the order's review that is not rejected (`id`, `rating`, `status`), or `null`; always `null` without `reviews.read`.
- `reviewRejected`: a review of the order was rejected; always `false` without `reviews.read`.
- `cannotAsk`: why staff cannot ask for a review, or `null`.

| `cannotAsk` | Refusal (`409`) | Also stops the link |
|---|---|---|
| `PAGE_OFF` | `ORDER_PAGE_OFF` | Yes |
| `CUSTOMER_ERASED` | `CUSTOMER_ERASED` | Yes |
| `TEST_ORDER` ([test order](#test-orders)) | `TEST_ORDER` | No |
| `REVIEWS_HIDDEN` | `REVIEWS_HIDDEN` | No |
| `REFUNDED` | `ORDER_REFUNDED` | No |
| `HAS_REVIEW` | `ORDER_ALREADY_REVIEWED` | No |
| `NOT_HANDED_OVER` | `ORDER_NOT_HANDED_OVER` | No |
| `CUSTOMER_UNCLEAR` (the [identity review](#customer-identity-review) is open) | `CUSTOMER_IDENTITY_PENDING` | No |

- **Last day** (`ORDER_LINK_MONTHS`, 3). The link of an open order has none. The link of a closed order works to the end of the day, by the shop's clock, 3 months after the latest of: the handover (without one, the planned day), the day the link was made, and the day staff last asked for a review.
- **The review form** opens after the handover, when nobody has to answer who is ordering, Reviews are shown, and the order has no review. A review sent through the link closes it. When staff reject or delete that review, it stays closed until they ask again (owner, 31 December 2026). A new link, after the old one was turned off, starts with an open form.
- `POST /api/public/orders` and `/api/public/chat/orders` answer with `linkPath` beside the receipt. It is missing while the page is off, and when staff turned the link off. It is private: never log it.
- **The page's data** (`readOrderLink`) has the first name, the short name, the order number, berry, size, quantity, day, method and, after the handover, the day of the handover. Until the order is over it also has `coming` (#1220): the pickup place in both languages, the price, what is left to pay, the steps with their times by the shop's clock, and `cancel`: `CAN_ASK`, `ASKED` or `null` (#1221). Never the full name, phone, email, address or note. A wrong or turned-off link, another shop's, an erased customer's and a switched-off page all answer `NOT_FOUND`.
- Erasing the customer and deleting the order delete the link.
- Audit: `order.link_created`, `order.link_turned_off`, `order.review_asked`, with the order number and never the link's secret.

### The card on the order (#1219)

**Customer's link** (`detail/customer-link.tsx`) stands under Payment, on a phone after it.

| The order | The card says | Button |
|---|---|---|
| Page off in Settings | **Off** | None, also no menu |
| Customer erased | **No link** | None |
| Has a review | Stars and state; without `reviews.read` only that there is one, or why staff cannot ask | **Open the review** (`reviews.read`) |
| New, with the link from the customer's own reservation | That they got it with the reservation | **Write to** the customer |
| Not handed over, cancelled or not collected | What the page says now | **Write to** the customer. After the link was turned off: **Make a link**. Link ended: none |
| Handed over, staff cannot ask (refunded, Reviews hidden, who is ordering open) | Why | **Copy the link** while the link is open, else none |
| Handed over, staff can ask | **Not asked**, **Asked** (who and when), **Rejected**, **Ended** or **No link** | **Ask for a review**, or **Ask again** after asking or a rejection |

- **Write to** and **Make a link** need `orders.update`; asking also needs `reviews.create`.
- With an open link and `orders.update`, a menu has **Open the page**, **Copy the link** and, until there is a review, **Turn off the link**, which asks first.
- **Add their answer** stands under the button when staff can ask (`reviews.create`, `customers.read`): see [reviews](reviews.md#submission).

**The message window** (**Write to**, **Ask for a review**) has a ready message in the order's language for the order's state. It goes by text message or WhatsApp, or by email or Facebook when the order has no phone number, or is copied.

- Staff see `[linkki]` where the address goes. The window warns when it is deleted.
- Opening the window makes the link if there is none. That is not yet asking.
- **Asked** means that staff pressed a send button or **Copy the message** in the review window (owner, 31 December 2026): the call with `askForReview`. The system cannot know if the message was sent. A failed call is said, with **Try again**; without an answer from the server the window and the card say that the result is not known.
- From the customer's page the window reads the order first. When nobody may ask any more (a review came, the money was returned), it says why and offers no message.
- The window stays open after a press. On a phone the first send button that takes text is the main one, on a computer **Copy the message**.

### The customer's page (#1218)

`/{locale}/order/{token}`. One shared page (`_shop/order-page.tsx`, words in `_shop/order-words.ts`); each look gives the frame and class names. It works while the web shop is paused, is [never counted](overview.md#visit-counts-1252) and follows the rules of [private pages](../architecture/system.md#private-links).

| The order | The page shows |
|---|---|
| Review form open | Thanks by first name, the berries, the day of the handover, "Verified buyer" and the [review form](reviews.md#the-shops-form) |
| Review sent | Thanks for the review, the berries, the day and the order number |
| Not handed over (#1220) | A heading for the stage (a delivery that is ready says "packed") and when, the steps with their times, berries, day, place, price, how to pay, order number, and [the button to ask to cancel](#asking-to-cancel-1221) until the berries leave |
| Cancelled or not collected | That, the berries, the day and the order number, and **Reserve berries**. While the web shop is paused, without the button and the words about reserving again. After the season has ended (`seasonOver`), also without "Call or send a message if you still want berries" (#1402) |
| Handed over without a form | Thanks, the berries, the day of the handover and the order number |
| Link ended | "This link has ended" |
| Unknown or turned-off link, or the page is off | One identical "This link does not work" |

- Every row answers HTTP 200 and has the shop's contact: call, text message and WhatsApp, or email when the shop has no phone number.
- After the planned day the heading leaves out the day. A pickup has the latest time ("klo 20.00 mennessä"), because the shop stores only that.
- A pickup shows the name, address, instructions and a map link. A delivery says only "To the address you gave".
- The price of a delivery is the berries' until the fee is agreed, then the total with the fee named. Under it stand **Paid**, or what is left after a part payment, and the payment sentence of Settings (`paymentText`). After a refund, and for a free order, it says nothing about paying.
- Until the handover the page loads again when the customer comes back to it, and only with a connection (owner, 31 December 2026).
- Before the handover the day is the planned one. After it, the page says when the berries were collected or delivered, with the year when it is another one.

**After sending a reservation** (`_shop/own-page.tsx`, #1220) the last step has **Your reservation page** right under the reservation: open it, or **Send the link to myself**, which opens the share menu of a phone and copies the link on a computer. Without `linkPath` it is not there.

### Asking to cancel (#1221)

On their page the customer presses **I can't come** for a pickup, or **I can't take the delivery** for a delivery (owner, 1 January 2027), and answers one more question. It is only a request: the status and the litres stay until staff decide. Changing the day stays a call or a message, and the page says so beside the button.

| Order | The page shows |
|---|---|
| New, Confirmed, Picking or Ready | The button |
| The same, already asked | "You asked to cancel", and that the reservation stays until the shop confirms. No button, and no way to take it back there |
| Kept by staff | The button again, so the customer can ask once more |
| Cancelled | "Your reservation is cancelled" |
| On its way, or over | No button |

| Call | Does | Needs |
|---|---|---|
| `POST /api/public/orders/cancel-request` with `{ linkToken }` | Saves when the customer asked (`orders.cancel_asked_at`), raises the version, and adds one [notification](notifications-and-automation.md). Asking again while a request waits changes nothing | The link, from the shop's own pages; 10 an hour from one connection |
| `POST /api/admin/orders/{id}/keep` with `{ expectedVersion, contactChannel }` | Keeps the order and empties the time | `orders.transition` |

- Refusals of the public call: `404 ORDER_LINK_NOT_FOUND` (also while the page is off), `410 ORDER_LINK_ENDED`, `409 CANCEL_REQUEST_CLOSED` (the berries left, or the order is over), `429`. Keep answers `422 CONTACT_REQUIRED` without a way of contact, `409 STALE_VERSION`, and `409 CANCEL_REQUEST_CLOSED` when no request waits.
- The version goes up on purpose: staff who still see the order without the request get `STALE_VERSION` instead of sending the berries out.
- The order page has a yellow note with **Cancel order** and **Keep the order** (`orders.transition`; others see the note only). Cancel opens the usual window with "Customer cancelled", or "Customer declined" for a new order, and the reason filled in. Keep asks how the customer was contacted, as [Confirm](#contacting-the-customer-925) does. While a request waits, the note about a long wait is hidden.
- **Asks to cancel** marks the order on Packing, the pickup desk, Deliveries and in the preview of the Orders list. In the list it is a clock with that name, on a phone the words. Nothing is blocked: staff can still pack, send out or hand over. Only [Run automation](notifications-and-automation.md#automation-runner-runautomation-srcdomainoperationsts) leaves such an order until staff decide (#1505).
- **Needs attention and the dashboard** hold the order from any day until staff decide ([dashboard](reports-and-dashboard.md), #1401).
- **Confirm** warns in its window, wherever it was opened: "Aino can't come." for one order, and for several how many ask and which ("R-b, Customer b"). Staff can still confirm; the request stays open (#1401).
- Audit: `order.cancel_asked` (actor `public`, with pickup or delivery) and `order.cancel_request_kept` (the staff member, with the way of contact).

## Order page

`/admin/orders/{id}` (`orders.read`, #946) answers where the order is, what is next and what is owed.

- One main button takes the next step. While [who is ordering](#customer-identity-review) is open, it is still **Confirm**, which moves the focus to the question and says to answer it. A delivery without a fee that should leave has **Set delivery fee** instead. An order handed over unpaid has **Take payment**; a finished one has **Back to orders**. An order that ended without a handover and still holds money has **Return 40 €** (`orders.refund`): in the payment card, on a phone at the bottom (#1114). Everything rare is under More.
- The progress line shows each step with its time. An order that ended without a handover shows how, when and why instead.
- **Confirm** opens a window that asks how the customer was contacted ([below](#contacting-the-customer-925)).
- A new order that has waited 15 minutes (`TRIAGE_NEW_MINUTES`) says for how long.
- A delivery without a fee says **Fee missing** and **Not known yet**, never paid or 0 € (#923).
- **Send out**, **Hand over** and **Mark delivered** ask first when the day is later than today, and the last two also when money is owed (#924). With `orders.payment.write` the dialog offers **Take 40 € and hand over** in one request, or **Hand over, pay later**. Without payment access it says that the order is not paid, but no amount: the detail response then has `handoverUnpaid: true`, only for somebody with `orders.transition`, and only for an unpaid order that is ready (a delivery also needs its fee) or on its way. A paid order for today takes one click.
- **Nobody home** stands beside **Mark delivered** on a delivery on its way (`orders.transition`, #1114). One click records the same exception as in [Deliveries](#packing-pickup-desk-and-deliveries), and the order stays on its way. After a lost answer the page says to check the order first, because a repeat would be recorded twice. Other problems are under More → **Delivery problem**.
- This page and Edit order show grey shapes while they load. After a failed load they offer **Try again**, except when the order does not exist.
- Payment and refund offer only the enabled methods. `GET /orders/{id}` returns them as `paymentMethods` to everybody who reads the order (#926).
- `customerHistory` (`customers.read`, only with a profile) counts the customer's earlier orders without those that ended without a handover, and says whether most were pickup or delivery. When the name on the order does not fit the customer's own name, the card also says **Saved under** and the customer (`savedUnder`, `customers.read`). [Change customer](#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178) moves the order.
- `wantsOffers: true` (`customers.read`, #1499): a customer who was saved already ticked the box for offers in the shop. The order never changes their profile, so the card says **Ticked “I want offers”** and asks staff to talk to the customer; adding them on the profile needs `customers.consent.write`. Without `customers.read` the activity leaves the tick out too. It is left out when the customer is on the list, and after any newer answer about offers. `order.created` keeps the tick, so older orders say nothing.
- `conversations` (`inbox.read`, #1204) are the linked ones: the card says **Website chat** with the last message's time and **Open conversation**.
- Activity lists every entry with the person, day and time, and each old and new value in words (`detail/order-activity.ts`, #936). Without payment access it shows no amounts. A change of customer names both only with `customers.read`.
- After a saved change the message comes at once, and the page loads the newest version. Until that is there, no step can be sent: the step buttons wait, and a window that somebody asks for opens with the newest order. Notes still work. When the load fails, the page says that it is old, and the next press loads the order instead of changing it.
- When somebody else changed the order, the page loads the newest version and says so. The edit form keeps what was typed, lists those changes and offers **Load newest version**, which loses them; until that version has loaded they stay (#936).

## Contacting the customer (#925)

The order page, the orders list and the dashboard open the same window before Confirm (`detail/contact-customer.tsx`). The system sends nothing: staff write from their own phone or app.

- Nothing is chosen beforehand, and without an answer nothing is confirmed. The choices are Phone, Text message, WhatsApp and Facebook, the same for every order. Email is not one of them (#1263).
- Every choice except Phone shows a ready message in the order's language (`src/domain/order-message.ts`): berries, day, pickup place and time or delivery, and the price, or that the delivery fee comes later. Staff can change it, copy it, or open it in the chosen app. Facebook takes no text, so there staff copy it first, and **Open Facebook** shows only when the order has a profile. The text is not stored.
- The dashboard loads the order before it asks. When it is no longer new, or waits for the answer to who is ordering, no window opens and the list loads again.
- Several orders get one question and no message.
- After **Mark ready** and **Send out**, from the order page, the list or the boards, the success message offers **Write to** the customer, which opens a ready message for that step, by text message or WhatsApp, or by email or Facebook when the order has no phone number. Nothing opens by itself, and several orders at once do not offer it. After the planned day every message leaves out the day and the time. The window has one main button, as in [the card](#the-card-on-the-order-1219).
- Every ready message here has the order's [private link](#the-customers-private-link-srcdomainorder-linksts-1217), and opening it makes one if there is none (`detail/order-link-request.ts`, #1220). When there is no link (page off, link ended, no `orders.update`, no answer in 5 seconds) the message comes without it, and confirming never waits for it.

## Message from the customer

What the customer writes in the reservation form is saved in `orders.notes` (at most 1000 characters) and shown to everybody with `orders.read`, always as **Message from the customer** and as plain text (#1156). Staff notes are separate, in `order_notes`.

- The order page shows all of it in its own card above the berries, on a phone after the customer. The preview of the Orders list shows all of it too, and the list marks the order: an icon with that name, on a phone with the word "Message".
- The cards of Packing, the pickup desk and Deliveries show two lines, then **Show all**. The packing slip prints all of it under the customer's name.
- An order without a message, or with only spaces, shows nothing extra.
- A past order keeps the reason staff gave in the same field, so it never shows a message (`customerMessage` in `list/customer-message.tsx`).
- The message is not in the CSV export, notifications or the audit log.

## The city of a delivery (#1157)

| Where | What happens |
| --- | --- |
| Staff, new delivery | The [usual city](settings-and-themes.md#location-1157) is filled in |
| Staff, saved customer | The customer's own city, or the usual one when none is saved |
| Staff, pickup | No city is saved (#741). A past pickup, and any pickup order that is edited, keeps no street address, postcode or city, also when a request sends one. So a delivery that becomes a pickup loses its address, and an older pickup that still has one loses it at its next edit (#1282). The address on the customer's profile stays |
| Customer, home delivery | The usual city is filled in, with a short text that it can be changed |
| No usual city | Nothing is filled in |

Clicking the field selects the city, so typing replaces it. The city field in the shop has the usual city as its placeholder too: Chrome fills in a saved address only over an empty field or over a value that is also the placeholder, and would otherwise keep "Pori" with a street in another town.

## The postcode of a delivery (`src/domain/postcode.ts`, #1172)

One rule for the forms and the server, on every way in: the web shop, staff orders, past orders and edits.

| Shop's country | Rule | Message |
| --- | --- | --- |
| Finland | Five digits | Staff: "Write five digits." Customers: "Anna viisinumeroinen postinumero." / "Enter a five-digit postal code." |
| Another country | 3 to 10 letters and numbers, with spaces or hyphens between them, such as `0155` or `SW1A 1AA` | Staff: "Check the postcode." Customers: "Tarkista postinumero." / "Check the postal code." |

- It may be left out, except when staff save the address to the customer's profile.
- The server refuses another one with `422 VALIDATION_ERROR` and `fieldErrors.postalCode` `INVALID_POSTAL_CODE`.
- A postcode that is saved already is not checked again, so an order from before the shop moved can still be edited.
- The rule does not check that a postcode exists. The customer form takes any text, as before.

## Order forms

New order (`/admin/manual-orders`), Edit order (`/admin/orders/{id}/edit`) and Record a past order (`/admin/manual-orders/past`) share the parts in `src/app/admin/orders/form` (#947). On a computer everything stands beside a summary with the total and the button, which stay in view. A phone asks in three steps.

- While the web shop is paused, the new order form says so at the top and still saves (#928). Somebody who closes this note sees it again the next day, or at once after a new pause.
- The customer comes first (#937). With `customers.read`, Phone, Name, Email and Facebook name [suggest saved customers](customers.md#suggestions-in-the-order-forms-srcdomaincustomer-searchts-1174), in a new order, a past one (#1174) and Edit order (#1178). In a new order the customer fills in the contact details, language, method and address, and what somebody already wrote stays. In a past order only empty fields and the one somebody searched from are filled in. `?customer=ID` opens the form with that customer filled in (#951). `?waiting=ID` opens it from a place in line (#1197), with `waiting_list.write`: the name, number, language, berry, size, quantity, day and how they came in are filled in, a saved customer chosen afterwards keeps the language, and the order closes the place (`waitingEntry`). A place in the Archive, gone or unreadable opens an empty form. `?conversation=ID` opens it from [a conversation](inbox.md#orders-in-a-conversation-1204) (#1204), with `inbox.read` and `inbox.reply`; the order is linked to it, and saving or Cancel goes back there.
- [The question about the customer](#who-is-ordering-srcdomainorder-customerts-1176) stands below the name while staff type, and is announced to a screen reader. **Create order**, **Create and confirm**, **Record order**, **Save changes** and a phone's **Next** move the focus to it until it is answered. Another name or detail asks again, and **Undo** takes back "new owner".
- A chosen customer with second names has **Who is ordering?** (**Who got them?** in a past order), which sets the name on the order. After "they share the number" (or email or Facebook name) or "same customer" it also has the name that was written, so staff can switch before they save; the profile gets that name only when it is on the order (#1308). On a phone, the check step of a new order shows **Saved under** when the name does not fit the customer's first name.
- New order starts on the first berry, in the shop's order, that can be ordered today, with its default package or else one that fits what is left (#1151). When none can, it starts on the first berry. The berry is set once, when the litres arrive, and never after somebody chose berries, a package, an amount, a day or a price, took an exception, tried to save, or went past that step on a phone.
- Every berry and each of seven days shows its litres left, or why the day takes no order (`external/days`). The summary answers for exactly the chosen berries and day (`external/check`). It asks again after each change and when somebody comes back to the page, and is green only after the server's answer to that question (#825, #920). A refusal disables saving; a slow or failed check says so and does not, because saving decides again.
- **Create and confirm** needs `orders.transition`.
- **Change price** needs `orders.pricing` and a reason. An agreed price belongs to the berries it was agreed for: after another berry, package or quantity the form shows both prices, and cannot be saved until somebody keeps the agreed one, with a reason, or uses the normal one (#933). Without the permission only the normal one is offered.
- **Save to customer profile** (`customers.write`) starts on for a new order with a saved customer, and off for an edit.
- One opened form has one idempotency key. After a lost answer, trying again returns the same order. If details were changed in between, the server refuses and the form says to find the order in Orders.
- Leaving asks first when something was entered: a link, Cancel, Discard, the back arrow and Back in the browser. For closing or reloading the tab the browser asks. On a phone, Back in the browser goes to the step before, and each step starts at its heading.
- An edit needs `orders.read` and `orders.update`; without one of them the page says that it cannot be opened (#963). It lists old and new of everything that changes and sends only that. An order that has ended offers the contact details, the source and, for a delivery, the address.

### A price or litres that changed under the form (#1367)

No order of staff is saved at a price or with litres that the form did not show. The forms send what they show, and another one in the catalog refuses the save with `409 PACKAGE_CHANGED`: no order is made or changed, no litres move, and a place in line or conversation stays as it was.

| Form | Sends | Compared |
|---|---|---|
| New order | `shownSubtotalCents`, `shownVolumeMl` | Both. With an agreed price only the litres: that price is saved whatever the normal one is |
| Edit order | The same, only after another berry, package or quantity | The same. Berries that stay keep what they were sold for (#713) |
| Record a past order | `shownVolumeMl` | The litres. The price it shows is the one it sends and saves |

The form then loads the berries and prices again, keeps what was typed, and says the old and the new price or litres. Staff save again to accept. A size that is no longer 10 l and was ordered more than once asks for one package. A page that was open before this check sends nothing and is not compared.

## Packing, pickup desk and deliveries

`/admin/orders?mode=KANBAN|TERMINAL|DELIVERIES` (#948, `order-day-board.tsx`) show today's orders in the shop's timezone, archived ones left out, every page of them. They reload after a change and when the browser tab becomes visible again; a failed reload keeps the old orders and says they may be out of date. Without `orders.transition` they show no step.

- Packing: litres still to pick per berry (Confirmed and Picking), and the Confirmed, Picking and Ready orders; a phone shows one of the three at a time. Above them it says how many orders of today are still New, with a link to them under To confirm (#931). Start picking and Mark ready run at once. Send out asks first. Hand over opens the order on the pickup desk. A delivery without a fee offers **Set the fee** (`orders.update`) in place of its step.
- Pickup desk: the Ready pickups. Search matches a name, an order number or part of a phone number among today's pickups in any state. It links to Deliveries.
- Deliveries: the orders on their way, then the Ready ones, each with call and map links.
- The handover panel takes the whole outstanding amount and hands over in one request, and stays open until the answer is there. **Hand over, pay later** (**Mark delivered, pay later**) asks first, with **Take payment first** as the main button when the payment can be taken (#1113), and is the only handover of an unpaid order without `orders.payment.write` or a turned-on method. It offers the turned-on methods among MobilePay, Cash and Card, and the other methods only when those three are off. Without payment access it shows the total, and asks before an unpaid handover without naming the amount owed: each order in the list response then has `handoverUnpaid: true`, by the same rule as the [order page](#order-page) (#924).
- The panel warns about an order for a later day, which can be opened from the Orders list.
- **Nobody home**, on a delivery on its way, records a `CUSTOMER_UNAVAILABLE` delivery exception (`orders.transition`); the order stays `OUT_FOR_DELIVERY`.
- The packing slip has its date, totals per berry and package, and one list per pickup place as saved on the order, deliveries last. The list scrolls, also with the keyboard, while **Close** and **Print** stay in view; Escape closes it (#991).

## Order list

- Views (#945, #1168): Today, To confirm, In progress, Ready, Unpaid and All orders. The day filter starts on today, except in To confirm, Unpaid and All orders, which cover every day. Another day in Today opens All orders with that day; All orders stays open with its day on today. Older links to Delivery open Today, or All orders for another day, with Pickup or delivery set to Delivery. Lists of one day follow the stages of the work (`sort=stage`); To confirm starts with the nearest day, other lists with the latest.
- The tab numbers come from `/orders/counts`. In progress and Ready keep the chosen day when they are clicked and count it (`from`, `to`; every day without them), or today when no day was chosen (#1019), also after All orders (#1168). Today counts all of today's orders, finished ones too; To confirm, Unpaid and All orders open and count every day. Archived orders are in no number. A click on a tab clears the other filters, and the numbers do not follow them. Unpaid needs payment access.
- Status takes several choices (#1167): checkboxes in the groups Open, Handed over (Picked up, Delivered) and Ended (which has Refunded), where a group's own box ticks all of it. To confirm, In progress and Ready have no status filter. Pickup or delivery is its own filter, because it says how the customer gets the berries and the status how far the order is.
- Archived orders are hidden until the filter shows them too, or only them. In All orders that filter stands in the row, and a line says how many archived orders are hidden, or match the search and filters too, with a button that shows them. Every archived order says "Archived" in its row. **Take out of archive** is offered when every selected order is archived (#1168).
- The print button prints the day of the list, or today when the list covers more days; its name says which.
- A row opens a preview with the customer, berries, handover, money and next step; on a phone it opens the order. Start picking and Mark ready run at once. Confirm asks [how the customer was contacted](#contacting-the-customer-925). Send out, hand over and delivered ask first, and warn about an unpaid order and about a day later than today, also when several orders move together. One unpaid order handed over or marked delivered, from the preview, the row menu or a selection of one, opens the [handover panel](#packing-pickup-desk-and-deliveries) instead for somebody with `orders.payment.write` while a payment method is on: payment and handover are one request, and pay later stays possible (#1113). Without payment access the unpaid warning comes from `handoverUnpaid` and names no amount owed (#924).
- A bulk archive, or a delete from the list, that the shop refuses says that nothing was changed. Without a clear answer (lost connection, server failure) it says that the result is not known, and the list loads again (#1113).
- When none of the selected orders can move, the selection bar says what they wait for, such as a missing delivery fee. A list with From after To says so (#993).
- Every view, the CSV export and Search everything match the number, name, phone and email the same way (#721, `src/domain/text-search.ts`): capital letters do not matter, also in Ä, Ö and Å; `%`, `_` and `\` are ordinary characters; `040…`, `+358…`, `358…` and `00358…` find the same number.
- A search that finds nothing in the view counts the matches among all orders and offers to show them (#931).
- Without `orders.transition` the list shows no step; without any right to change or export, no checkboxes either.
- `status` takes one status or alias, or several with commas between (#1167); the screen leaves out the unknown ones in an address. Aliases: `IN_PROGRESS` = `CONFIRMED` + `PICKING`; `FULFILLED` = `PICKED_UP` + `DELIVERED` + `REFUNDED`, the orders reports count as fulfilled; `READY_STAGE` = `READY` + `OUT_FOR_DELIVERY` (`src/domain/admin-order-status-filter.ts`). Applied before pagination and totals; quick-view counts (`/orders/counts`) ignore the selected filter.
- `GET /api/admin/orders/external/check?productId=&packageId=&quantity=&fulfillmentDate=` (`orders.create`) returns `season`, `status`, `remainingMl` (`null` without planned capacity, 0 when staff closed the day), `refusal` and `overrideRefusal`. It decides with `resolveSale`, the rules saving uses, reserves nothing, and holds no customer details.
- The same endpoint with `orderId` (`orders.update` instead) answers for a change to that order (#920). Saving an edit follows other rules than a new order, so both use `planOrderChange` and `planReservation` in `src/domain/orders.ts`; the order's own litres count as free, and there is no closed-day override.
- `GET /api/admin/orders/external/days?from=&days=` (1–14 days, 7 unless given; same permissions and `orderId`) returns `remainingMl` and `refusal` for every product on sale on each day (#947). `refusal` says why not even the product's smallest package can go there; `external/check` answers for the chosen package and quantity.
- After staff create an order on a computer, the list opens with `?created=<id>&open=<id>`, the order in the preview, and a message that names the order, its date and a link, whatever the view and filters show (#824). The page looks the order up in this shop, shows the message once and removes `created` from the address; an unknown ID shows nothing. On a phone a new order opens itself instead, and so does every past order.
- Season filter (#488): `sharedSeasonId` on the list and `/orders/queue` keeps orders that count towards that season, or towards none with `UNASSIGNED`. `seasonId` still means the harvest season an order was sold from. Product, harvest season and season filters narrow every view, including Needs attention, Unpaid and Identity review. In the list every filter is part of the address, and choosing a view clears them. `GET /api/admin/orders/filters` (`orders.read`) lists the seasons.
- The packing slip loads every order of the day (from Packing, always today), or takes the selected orders or one packing card. The slip lists only open orders, so handed-over, refunded, cancelled, declined, rejected and no-show orders are left out; with none left it says **Nothing left to pack** and cannot be printed (#719). Export CSV exports every order that matches the current view, search and filters, across all pages and in the list's order (#701). Export selected ignores filters and exports exactly the selection.
- Default sort `fulfillment DESC` (missing dates last), then `createdAt DESC`, Finnish customer name (case-insensitive, accent-distinct), source rank, `id ASC`. Sorting compares all matching rows before slicing. Sort state is not persisted.
- Triage reasons (`src/domain/order-triage.ts`): `OVERDUE_NEW`, `OVERDUE_FULFILLMENT`, `ADDRESS_MISSING`, `PAYMENT_DUE`, `MONEY_TO_RETURN`, `IDENTITY_REVIEW`, `DELIVERY_FEE_MISSING`, `EXCEPTION_REVIEW`, ranked by score.
- Creating or changing an order (edit, status, handover, price, delivery fee, new and past order) answers the order only with `orders.read`. Without it the answer is `id`, `publicReference`, `status` and `version`; a handover adds the payment it recorded (#1052).
- Search everything (⌘K, #961) asks the lists of customers, orders, reviews and products with the same `q`, only those the person may open, and shows five of each with a link to the rest.
- Order sources load from `GET /api/admin/order-sources` (`orders.read` or `settings.sources.read`); on failure screens fall back to `DEFAULT_ORDER_SOURCES` (`src/lib/order-sources.ts`).
- CSV export needs `orders.export`; cells go through `csvTextCell` (`src/lib/csv-text-cell.ts`). The City column is empty when the order has no recorded city (every pickup order); the export never fills in a default. Volume (L) is the order's whole volume in litres with a decimal point and every millilitre, so 250 ml is `0.25` and 10,000 ml is `10` (#773). Created At and the date in the file name are the shop's (#740). The last columns are Berry, the product's Finnish name, and Came In By, the name of the order source or "Website chat" (#1210).
- A new order and a past order take a built-in source, or an active one that the shop added in Settings; another one is `422` with `fieldErrors.source`, shown on **Came in by** (`src/domain/order-source.ts`, #1430). A built-in source works also when it is switched off, because the form starts with Phone. An order confirmed at once from the shop's own source says that the customer was contacted another way. `PATCH /orders/{id}` does not check the source.
