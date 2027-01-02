---
status: current
area: engineering
code:
  - src/app
last_verified: 2027-01-02
---

# Manual end-to-end test plan

This page is the catalogue of case IDs and the run log. The [test guide](../testing/README.md) explains the test levels and how to change a plan; whole flows across roles are in [End-to-end flows](../testing/e2e-flows.md), and links between modules in [Integration tests](../testing/integration.md).

This plan lists the end-to-end flows a maintainer verifies in a browser before a release. The automated tests in `e2e/` cover only the money rules of an order, and whether each main page fits the screen ([Testing](testing.md#end-to-end-tests)), so these flows are the release-level check of behaviour that unit and contract tests cannot prove: page wiring, permission-gated UI, multi-step workflows, and cross-module effects.

Expected results come from current source and tracked docs. Where source and the expected product behaviour differ, the case points to an entry in [Known issues](#known-issues) instead of asserting one side.

## How to run

- Run against a local environment only (`TURSO_DATABASE_URL=file:local.db`, `npm run dev`). Never run these flows against production or a shared database.
- For a clean run that leaves `local.db` alone, start a throwaway database on another port as described in [End-to-end test data](e2e-test-data.md#start-each-run-on-its-own-database).
- Drive the browser with `playwright-cli` in headed mode, one named session per role, for example `playwright-cli -s=admin open --headed http://localhost:3000/admin/login`. `playwright-cli show` opens the dashboard.
- Verify each result in the UI first, then in the database or API response when the UI does not show it (status, version, audit row, capacity).
- Record the outcome in the [Run log](#run-log): `PASS`, `FAIL` (with a short reason), `BLOCKED`, or `NOT RUN`.

## Test data and roles

Create test data through the admin UI or API and name it by the convention in [End-to-end test data](e2e-test-data.md), which also covers users, roles, parallel runs, cleanup, and reporting. Keep generated passwords out of this file and out of the repository.

| Actor | Role | Notes |
|---|---|---|
| Admin | `ADMIN` | Bootstrap admin created by `npm run db:seed` from `BOOTSTRAP_ADMIN_*` |
| Manager | `MANAGER` | Created through Users & Permissions |
| Staff | `STAFF` | Has `availability.sold_out`; lacks capacity planning (`availability.write`), review moderation, refunds, archive, delete, export, `delivery.override`, consent write, identity resolve ([access control](../product/access-control.md)) |
| Content creator | `CONTENT_CREATOR` | Reviews and content only; no dashboard or orders |
| Public | none | Separate browser session with no admin cookie |

Data each run needs:

- An active product with a 5 L and a 10 L package and open availability for at least the next 7 days, with free capacity.
- Customer profiles with distinct phones and emails, plus one pair sharing a phone (a pre-existing duplicate) for merge and review cases.
- Orders in each status: NEW, CONFIRMED, PICKING, READY, OUT_FOR_DELIVERY, PICKED_UP, DELIVERED, and one cancelled order.

## Flow map

```text
Storefront (fi/en) ──reserve──► Public order intake ──► NEW order + capacity reserved
                                        │                     │
                       identity match / review                ▼
                                        ▼              Admin orders: confirm → picking → ready
                               Customer profiles          → picked up / out for delivery → delivered
                                                               │ payments, refunds, fees, notes
Products / packages / seasons ──► Availability ──────────────►─┘
Reviews (public submit) ──► Moderation ──► Storefront reviews
Users & permissions ──► every admin route
Dashboard, notifications, reports, audit ◄── all of the above
```

## 1. Storefront (SF)

| ID | Flow | Steps | Expected |
|---|---|---|---|
| SF-01 | Root redirect | Open `/` | Redirects to `/fi` |
| SF-02 | Unknown locale | Open `/de` | 404 |
| SF-03 | Locale switch | On `/fi/reserve` choose English | `/en/reserve` with English copy; same on home, reviews, info pages |
| SF-04 | Privacy notice and Cookies | Open `/en/privacy`, `/fi/tietosuoja`, `/en/cookies` and `/fi/evasteet`; follow the links at the bottom of every page and from the reserve form; look at the browser's cookies and storage after a sent order | All render in the published theme and link to each other and to the other language; the reserve form links to the notice of its locale; the browser has no cookies or storage from the shop (#1251). Only a message to staff in the chat sets one, `metsanilo-chat` (#1205) |
| SF-05 | Info page visibility | Turn off About / How it works in Settings; open both pages | 404; header, mobile menu and footer on every storefront page drop the hidden links |
| SF-06 | Home package deep link | Click an orderable package card on home | Reserve opens with that product and package selected |
| SF-07 | Sold-out deep link | `/en/reserve?product=<id>` where no date fits | Sold-out notice |
| SF-08 | Invalid selection link | `/en/reserve?package=<id>` without a product | Invalid-selection notice |
| SF-09 | Closed shop | No orderable product | Closed card with phone and email in place of the form |
| SF-09b | Paused web shop | Open and fill in `/fi/reserve`; pause public reservations in Settings; send the form; then open `/fi`, `/en`, `/fi/reserve` and `/en/reserve` | The form says that reservations are paused, has buttons to call and to send a message, shows Call instead of Send and keeps the details; no order is made. Every page says it at the top with the same buttons, and has its menu and contact details but nothing to reserve. The home page keeps the berries with all their sizes and prices, also more than three, each berry marked as paused, without next pickup or litres left (#917) |
| SF-10 | Quantity stepper | Switch between 5 L and 10 L packages | Stepper only for 10 L; switching resets quantity and date. Pressing the word Quantity changes nothing; typing 1.5 gives 1, never 15 (#747) |
| SF-11 | Capacity-aware dates | Raise 10 L quantity beyond remaining capacity | Dates that cannot fit disappear or a reduce-quantity hint shows |
| SF-11b | Refused day or berry in `classic` | Fill in `/fi/reserve` and `/en/reserve`; before sending close the day, fill it, or archive the berry or the size; send | The message, the days and berries as they are now, no other one chosen, Send off until the customer chooses; typed text kept (#922) |
| SF-12 | Client validation | Submit empty name and phone | Banner "check the highlighted fields", field errors, focus on first field |
| SF-13 | Delivery address rules | Choose Delivery; empty street; postal `123` | Street required; postal code must be 5 digits. In a shop outside Finland `0155` and `SW1A 1AA` are fine and `01` is not (#1172) |
| SF-14 | Phone formats | Try `040 123 4567`, `40 123 4567`, `+358401234567`, `+358 (0)40 123 4567`, `00358401234567`, `358401234567`; then `040 555`, `040 123 45` and `0600 123 456` | The first six are saved as `+358401234567`; the next two say that the number is too short, the last one that it is a service number |
| SF-14b | City of a delivery | Choose Delivery; click City and type; reload and let the browser fill in a saved address in another town (Chrome and Safari) | The usual city is filled in and typing replaces it; the city of the saved address replaces it too |
| SF-15 | Pickup reservation | Submit a valid pickup order | The page moves to the receipt heading, which has focus, at 390, 768 and 1280 px (#918). Receipt with `R-` reference, "pending confirmation", pickup details; capacity reserved |
| SF-16 | Delivery reservation | Submit a valid delivery order | Receipt shows address and pending delivery fee; admin total is empty until a fee is set |
| SF-17 | Marketing opt-in | Submit with the opt-in ticked | Customer consent granted with source `ORDER_FORM` |
| SF-18 | Double submit | Double-click submit | Exactly one order |
| SF-19 | Finnish receipt | Complete an order on `/fi/reserve` | Finnish receipt; no identity or internal data shown |
| SF-20 | Front page only | Turn off "Show on the reservation page" for a product with litres; open `/en` and `/fi`, click a package | "Ask us" on the card; the click shows the phone and email at the bottom of the page |
| SF-21 | Visit counts | Turn on Count visits (ST-13). In a headed browser with no staff sign-in, open `/?from=facebook`, `/?from=instagram`, `/?from=whatsapp` and `/?from=sms`; follow a link to reserve a berry, then change the berry and the step; open the privacy notice, Cookies and an unknown address. Sign in as staff and open the home page. Read `page_visit_counts` in the local database | Each `?from=` address redirects to `/fi` with it and adds one `HOME` of that source; the reserve link adds one `RESERVE` / `INSIDE` with the berry's id; nothing else adds anything. A headless browser counts as a robot |
| SF-22 | Write to staff in the chat | With the look Sato, turn on both boxes in Settings, Website chat. On a phone and a computer, in fi and en: open "Ask us", ask something, press "Write to our staff", send it empty, then filled in. Answer in the Inbox. Open the shop again and read the answer. Turn the second box off and write again. Turn it on and end the chat on this device | Each missing field says so and the first one has the focus; the message comes to the Inbox under Needs reply; the button says "1 new" until the answer is read; while the box is off nothing is sent and the shop's number shows; after the end the cookie `metsanilo-chat` is gone and staff still have the conversation (#1205) |
| SF-23 | Who is writing, and an answer not seen | As SF-22, with a saved customer. Write from three browsers: with the saved name and number, with another name and the same number, and with a new number. In the Inbox answer "Who is writing?" for each, press Somebody else and Undo, and give the number to a new owner. Answer one, close its page and wait 10 minutes; end the chat on the device of another before an answer | The bot's questions stand above the first message; the new number asks nothing; the profile changes only after "Yes, new owner"; the unseen answer comes back with Call, "I called" and "Sent as text"; after the end Reply says why it cannot be used and the three buttons show at once; pressing "I called" or "Sent as text" takes the conversation out of Needs reply, and the customer never sees it (#1205) |
| SF-24 | An order from a conversation | As SF-22. In the Inbox begin a reply, press New order, save it; do the same with Create and confirm for a visitor whose name does not fit. Then Link an order with a wrong number and a right one, Unlink, and Undo. Open the order and the customer | The form has the name and number, and asks who is ordering when the name does not fit; it returns to the conversation, where the reply waits under the begun text and nothing was sent; a wrong number says so and links nothing; the linked order stands first; the order and the customer show "Website chat" with Open conversation (#1204) |
| SF-25 | The waiting list and the chat | With the look Sato, turn on Waiting list and both boxes of Website chat, and fill a day. In one browser write to staff, then join the list with the same number, and again for another day with another number. In a second browser join with the first number for a third day. Open the conversation in the Inbox and the places in the Waiting list; press Somebody else, Undo, Same person, Unlink and Undo. Press Add to waiting list. Then erase the customer | The form answers the same each time. Only the first place is linked, with a grey line in the conversation, which does not move to Needs reply; the second shows nothing; the third is asked about on both screens. Undo brings back what was there. The erase dialog says how many places go (#1207) |
| SF-26 | Teach the website chat | With the look Sato, turn on Show the chat in Settings, Website chat, and press Open bot answers. Ask the chat something it does not know. In Not understood choose an answer and a word, and ask again. Write a new answer from another missed question. Add a sentence with a price to "What do the berries cost?". Turn an answer off and on. Change one answer in two browsers. Do the same as Staff | The question is counted beside Bot answers in the menu and goes away when it is handled; the bot then gives the chosen answer; the form of the new answer is empty; the price is refused; a turned-off answer offers a person; the second save keeps the typed text and shows the other one; Staff can only look and try a question (#1206) |
| SF-27 | Asking in the chat | After SF-25, before the erase, with the first place linked. Give the full day litres. Look at the Dashboard. In the Waiting list press Write; answer the customer in the Inbox; press Write again and Send in the chat. Read it as the customer and answer yes. Turn off messages to staff and press Write for another linked place. Then Make the order from the Inbox | The Dashboard has one row, "Wrote, and berries are free". Write first says to read the question, and later offers Send in the chat. The place goes to Contacted: not seen, seen, has answered. With messages off only Text message and WhatsApp are offered, and it says why. The order closes the place, is linked to the conversation, and one reply waits there unsent (#1207) |
| SF-28 | Reserve in the chat | With the look Sato, turn on the chat and Customers can reserve in the chat in Settings, Website chat. On a phone and a computer, in fi and en: write "I would like 10 litres of bilberries for Friday", choose Home delivery, send the form empty and then filled in, press Change on a line, ask "How do I pay?" in the middle, type "yes", then press Send reservation request. Do it again and change the price of the size before the last button; again with the network off at the last button, then change the day and send; again and press Stop reserving. Fill the day and ask for it. Turn the box off in the middle | Nothing is saved before the last button. The confirmation and its link are those of the website, and staff see "from the chat" and Website chat. A new price is shown, and only Send again reserves. After a lost answer there is one order at most, and the chat never says that nothing was saved. The full day offers other days, the waiting list and staff. With the box off it leads to the reservation page (#1210) |

## 2. Public order intake API (OI)

| ID | Flow | Steps | Expected |
|---|---|---|---|
| OI-01 | Idempotent replay | POST the same payload and key twice | Same receipt both times; one order |
| OI-02 | Idempotency conflict | Same key, different name | 409 `IDEMPOTENCY_CONFLICT` |
| OI-03 | Capacity changed | Order 10 L where 5 L remains | 409 `CAPACITY_CHANGED`; no reservation |
| OI-04 | Sold out | Order on a manually sold-out date | 409 `DATE_CLOSED` (sold out also stops the date accepting orders) |
| OI-05 | Closed date | Order on a date with `acceptsOrders=false` or outside the product window | 409 `DATE_CLOSED` |
| OI-06 | Same-day cutoff | Order for today after the cutoff time; then set cutoff override `OPEN` | 409 `SAME_DAY_CUTOFF`; succeeds after override |
| OI-07 | Quantity rule | Quantity 2 on a non-10 L package | 422 `INVALID_QUANTITY` |
| OI-08 | Invalid phone | Mobile `12` | 422 `VALIDATION_ERROR` with `mobile: PHONE_TOO_SHORT` |
| OI-09 | Payload limits | 17 KB body; malformed JSON | 413 `PAYLOAD_TOO_LARGE`; malformed JSON 422 `VALIDATION_ERROR` |
| OI-10 | Product not for customers | Unknown product or package id; a product hidden from the reservation page | 404 `NOT_AVAILABLE` |
| OI-11 | Idempotency key length | Keys of 15, 16, 64, and 65 characters | 16 and 64 succeed; 15 and 65 return 422 `VALIDATION_ERROR` with `fieldErrors.idempotencyKey` |

## 3. Public reviews (PRV)

| ID | Flow | Steps | Expected |
|---|---|---|---|
| PRV-01 | Submit review | Send the review modal (`classic`) or `/fi/reviews/write` (Sato) empty, then fill it in and submit | No star is chosen beforehand, and the missing rating is said at the stars (#930). Accepted; status `PENDING`; not shown publicly until approved |
| PRV-02 | Review validation | Text of 9 characters; name of 1 character | Client error; API 422 |
| PRV-03 | Anonymous review | Tick anonymous, leave name empty | Accepted; published name is anonymous |
| PRV-04 | Verified buyer | Use the reference of a picked up order as contact, then publish the review in Admin | Admin shows **Verified buyer** and what found it; after publishing the shop shows it too (`DIGITAL_ORDER`) |
| PRV-05 | Reviews hidden | Hide reviews in admin; open `/fi/reviews` and `/fi/reviews/write`; POST a review | 404 pages; API 404 |

## 4. Authentication and session (AU)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| AU-01 | Sign in | Admin | Sign in | Lands on `/admin` |
| AU-02 | Wrong password | — | Sign in with a known, then an unknown email, each with a strong wrong password and with `abc` | The same "Email or password is wrong." all four times; the email stays, the password is emptied |
| AU-03 | Return to requested page | Admin | Open `/admin/users` signed out, then sign in | Redirect to login with `next`; lands on `/admin/users` |
| AU-04 | Open redirect blocked | — | Sign in with `?next=//example.org` | Lands on `/admin` |
| AU-05 | API without session | — | GET `/api/admin/users` | 401 `UNAUTHORIZED` |
| AU-06 | Disabled auth endpoints | — | POST `/api/auth/better/sign-up/email` | 404 `ENDPOINT_DISABLED` |
| AU-07 | Forced password change | New user | Sign in with the temporary password | `/admin/change-password` without the menu; every other admin page leads back to it; admin APIs return 403 `FORBIDDEN` with `detail.reason` `PASSWORD_CHANGE_REQUIRED` |
| AU-08 | Password rules | New user | Type a weak password, then a good one; save with a wrong current password; save the current password as the new one | A tick for each rule that is met, and saving only with all four; the current password is asked again and the new one stays; another new password is asked for |
| AU-09 | Password change success | New user | Change password | Sign-in page says "Password saved." with the email filled in, and the address does not hold the email; all sessions revoked; audit `user.password_changed` |
| AU-10 | Suspended user | Staff (suspended) | Sign in with the right, then a wrong password | Right: says the account is suspended. Wrong: same message as for an unknown email |
| AU-11 | Sign out | Admin | Sign out from navigation | Login page; `/admin` redirects to login |
| AU-12 | Sign out all other devices | Admin, three browsers | My profile → Sign out all other devices | Both others signed out, this one stays; audit `user.sessions_revoked` |
| AU-13 | Profile name | Any role | Change the name; change it again and open another page without saving | Saved, and the menu shows it at once; the page asks before the change is lost; audit `user.profile_updated` |
| AU-14 | Session expiry warning | Admin | Shorten idle time locally or wait | "You will be signed out soon"; "Stay signed in" extends the session. After the end the page is covered and says why; "Sign in again" returns to it |
| AU-15 | First password too old | New user | Sign in more than 24 hours after the first password was made, with the right, then a wrong password | Right: says the first password is too old and to ask an admin. Wrong: same message as for an unknown email |
| AU-16 | Sign out one device | Any role, two browsers | My profile → Sign out the other device; then DELETE `/api/auth/session` with `scope` `single` and the same session ID | Only the other browser is signed out, audit `user.session_revoked`; the second time 404 `NOT_FOUND` |
| AU-17 | Sign out without a connection | Any role, computer and phone | Turn the network off; Sign out from the account menu, the phone menu and My profile on a phone; turn it on and choose "Try again" | The page stays and says "You may still be signed in"; after "Try again" the sign-in page opens |
| AU-18 | Sign out from the session warning without a connection | Any role, two tabs | Wait for "You will be signed out soon", turn the network off and choose Sign out; turn it on and choose "Try again" | The page stays and says "You may still be signed in", and the other tab stays signed in; after "Try again" the sign-in page opens |

## 5. Users and permissions (US)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| US-01 | Create user | Admin | Create a Staff user | No password to type; the server's one-time password is shown once, after creation; a click outside and Escape do not close it; audit `user.created` without it |
| US-02 | Duplicate email | Admin | Create a user with an existing email | 409; the form names who has it |
| US-03 | Manager creates Admin | Manager | Create an Admin user | 403 |
| US-04 | Self-protection | Admin | Change own role; suspend self; edit own permissions | 403 each |
| US-05 | Manager hierarchy | Manager | Edit another Manager or an Admin | 403 |
| US-06 | Role change | Admin | Change Staff to Manager | Target signed out; audit `user.role_updated` |
| US-07 | Change permission | Admin | Revoke Staff `availability.sold_out`; grant Staff `orders.refund` | Staff signed out each time; after sign-in the sold-out lock is 403 and refunds work |
| US-08 | Reset permissions | Admin | "Same as Staff", then save | Defaults restored; audit |
| US-09 | Password reset | Admin | Reset Staff password | Temporary password shown; Staff must change it at next sign-in |
| US-10 | Users page as Staff | Staff | Open `/admin/users` | Permission message |
| US-11 | Manager effective permissions | Admin, Manager | Revoke a permission from a Manager; use it; try `orders.delete` and `audit.export` without a grant | 403 each |
| US-12 | Two admins change one person | Admin, two windows | Tick a permission in one; save another in the second; save the first | The first says somebody else changed the person, shows both changes, and saves on the next try |

## 6. Order lifecycle (OL)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| OL-01 | Confirm | Staff | NEW order → Confirm without an answer, then with Text message | A message at the question and still NEW; then CONFIRMED with contact time and channel; audit `order.status_changed` |
| OL-02 | Pickup path | Staff | CONFIRMED → PICKING → READY → PICKED_UP | Each timestamp set; order closed |
| OL-03 | Delivery fee gate | Staff | READY delivery order without fee → dispatch | 409 `DELIVERY_FEE_PENDING`; blocked reason shown |
| OL-04 | Delivery path | Admin | Set fee; READY → OUT_FOR_DELIVERY → DELIVERED | Total = items + fee; DELIVERED |
| OL-05 | Cancel releases capacity | Staff | Cancel a NEW order with a reason | CANCELLED; capacity released; audit `capacity.released` |
| OL-06 | Cancel later | Staff | Cancel a READY order | CANCELLED; capacity released; audit `capacity.released` |
| OL-07 | Reason required | Staff | Reject / no-show with a 1-character reason | 422 |
| OL-08 | Illegal transition | API | DELIVERED → PICKING | 409 `INVALID_TRANSITION` |
| OL-09 | Stale version | Staff, two tabs | Transition in tab A, then tab B | 409 `STALE_VERSION` message |
| OL-10 | Cancel out for delivery | Staff | Detail → Cancel on OUT_FOR_DELIVERY, pick an outcome, enter a reason | Outcomes are customer-cancelled, rejected and no-show (no staff cancel); the chosen one is saved |
| OL-11 | Edit order | Staff | Change date and quantity on an open order | Capacity moves from old date to new; audit `order.updated` |
| OL-12 | Edit closed order | Staff | Open edit on PICKED_UP | Core fields locked; API 409 `ORDER_LOCKED` |
| OL-13 | Price override | Staff | Change price without a reason | 422 |
| OL-14 | Notes | Staff | Add an order note | Note listed; audit `order.note_added` |
| OL-15 | Delivery exception | Staff | Record "customer unavailable" on a delivery order | Audit entry; status unchanged |
| OL-16 | Bulk transition | Staff | Select CONFIRMED orders → PICKING | A dialog lists the orders, then all move. If one fails, a red note names it and the reason, the others move, and the failed one stays selected (#663, #945) |
| OL-17 | Archive | Admin | Bulk archive one active and one closed, paid order. Open All orders, then **Show it** (**Show them** for several) | Closed archived; active skipped. The line counts it, and its row says "Archived" |
| OL-18 | Delete | Admin | Delete an unpaid order, first without a reason and with a wrong number; try an order that was paid and fully refunded; delete a paid test order | The fields name what is missing; then the unpaid one is deleted, its capacity released and the reason is in the audit log; the refunded one cannot be deleted (`PAYMENT_EXISTS`); the test order is deleted |
| OL-19 | Export | Admin | Export selected orders | CSV with headers; formula-like cells prefixed with `'`; City empty for orders without a city |
| OL-20 | Views and counts | Staff | Click each orders view | Tab counts match the rows shown |
| OL-21 | Packing, pickup desk, deliveries | Staff | Use the step buttons on Packing; take payment and hand over at the pickup desk; on Deliveries record **Nobody home**, then mark delivered | Status and payments update; Nobody home leaves the order on its way |
| OL-22 | Staff restrictions | Staff | Look for archive, delete, export, refund; set a pending delivery fee; change a set fee after dispatch | Archive, delete, export, refund and the later fee change hidden or 403; setting a pending fee works (`orders.update`, see [delivery fee changes](../product/orders.md#delivery-fee-changes-assertdeliveryfeechangeallowed)) |
| OL-23 | Several statuses and Delivery | Staff | In All orders, tick Cancelled and No-show, then the Handed over group box; set Pickup or delivery to Delivery | Only orders with the ticked statuses show; the group box ticks Picked up and Delivered; only deliveries remain |

## 7. Payments and refunds (OP)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| OP-01 | Partial payments | Staff | Pay half, then the rest | Payment status `PAID`; Take payment disappears |
| OP-02 | Overpayment | Staff | Pay more than the outstanding amount | 409 `PAYMENT_EXCEEDS_TOTAL` |
| OP-03 | Payment before fee | Staff | Open a delivery order without a fee; call the payment API directly | Take payment is hidden (`PENDING_FEE`); the API returns 409 `DELIVERY_FEE_PENDING` |
| OP-04 | Disabled method | Admin | Disable MobilePay; try paying with it | Refused |
| OP-05 | Refund | Manager | On a DELIVERED paid order, More → Return money for part, then the rest | Partial: payment status `PARTIALLY_REFUNDED`, no balance due. Full: order and payment status REFUNDED, the same in the detail, the list row ("Refunded") and the CSV export; Return money disappears |
| OP-06 | Refund too large | API | Refund more than paid | 409 `REFUND_EXCEEDS_PAID` |
| OP-07 | Refund window | Admin, Manager | Settings → Refunds and cutoff: set Refund window to 3 days and save; open a paid order picked up today | The setting saves and is audited; the order shows "Money can be returned until <day+3>, 23.59." and More has Return money |
| OP-08 | Late refund | Manager, Staff with `orders.refund` | On a paid order completed before the window: as Staff, look for Return money and POST a refund; as Manager, record one with a reason | Staff: button hidden and 409 `REFUND_WINDOW_CLOSED`. Manager: Return money late, the dialog says it is recorded as a late return, and the audit entry has `outsideWindow: true` |
| OP-09 | Archive while owed | Admin | Hand over an order without payment; bulk archive it with a paid closed one; take the payment and archive again | The unpaid one is skipped (money is still owed) and stays in Unpaid; the paid one is archived; after payment it archives |

## 8. Manual and historical orders (MO)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| MO-01 | Manual order | Staff | Create a pickup order from New order for a day after today | NEW order; capacity reserved; the orders list opens with a message that names the order and its date and links to it; reload does not repeat it |
| MO-02 | Saved customers while typing | Admin | Type part of a phone number, name, email or Facebook name on New order and choose the customer; the same on Record a past order | Contact details and saved defaults filled in, what was written before stays; a past order fills only empty fields and the one searched from |
| MO-03 | Save to profile | Admin | Delivery order for a saved customer with **Save to customer profile** | Profile address and preference updated; version bumped |
| MO-04 | Pickup and delivery | Admin | Choose Delivery, then Pickup | Address and fee show, then go |
| MO-05 | Historical order | Staff | Record a completed historical order with its handover day and time | `H-` reference; no capacity change; the refund window counts from the handover |
| MO-06 | Historical status mismatch | Staff | DELIVERED with Pickup | Refused |
| MO-07 | Past date warning | Staff | Pick a past date on New order | Suggestion to record a past order |
| MO-08 | Who is ordering | Staff | On New order write a saved number with another name; press **Create order** before answering; answer "they share the number"; repeat with "new owner" | No order before the answer; second name under **Also orders**; then a new customer has the number and the old one keeps its orders |
| MO-09 | Change customer | Staff | On a finished order with a review, **Change customer** to another saved customer, with the tick | Order and review under the new customer, their name and number on the order; both profiles unchanged; Activity says from whom to whom |
| MO-10 | Who is ordering in Edit order | Staff | Change the name of a saved order and press **Save changes**; then choose another customer from the suggestions and save | Nothing saved before the answer; the order moves; only name and contact details change |

## 9. Customer identity resolution (CI)

Verified in detail on branch `feature/customer-identity-resolution`; repeat these on any change to order intake or customers.

| ID | Flow | Expected |
|---|---|---|
| CI-01 | Duplicate profile create | Refused with "View existing customer" |
| CI-02 | Versioned profile edits | `STALE_VERSION` / `STALE_CONSENT` on stale data |
| CI-03 | Website order with a saved phone and a fitting name, also with a new email | Order linked; profile unchanged |
| CI-04 | Website order with a saved phone and another name, or with the details of two profiles | Waits without a customer; no internal data on receipt |
| CI-05 | Staff answer **Who is ordering?** on the order page | Needs `orders.transition`, for sharing or a new owner also `customers.write`; no reason; **Confirm** leads to the question until answered |
| CI-06 | **Create and confirm** with a number two profiles have | Asks which one; after the choice the order is Confirmed, also for Staff |
| CI-07 | Historical with a number two profiles have | Staff choose one; audit records the choice; no contact detail changes |
| CI-08 | Merge with conflicting defaults | Requires confirmation and both versions |
| CI-09 | Anonymized profile | Hidden from picker; cannot be linked |
| CI-10 | Review linked to an order that waits for who is ordering | `ORDER_NOT_HANDED_OVER`; the search shows the order as not handed over |
| CI-11 | Add a review; search a phone used on several orders | The orders, newest first. One with a review or not handed over cannot be chosen; the chosen one fills in the short name and links |
| CI-12 | Public review with an anonymized customer's old phone | Not linked to the old order or profile; no new profile |
| CI-13 | Merge a duplicate that has a retention hold or contact confirmation | The later one stays on the merged profile; refused when the confirmed contact would be dropped |
| CI-14 | Merge, edit the merged profile's email, website order with the duplicate's old phone | A name that fits the merged profile: linked; another name: waits. No new profile |
| CI-15 | Join two profiles with different names as two people, then find the profile by the other name and choose it in a new order | **Also orders** on the profile; the order has that name |

## 10. Customers (CU)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| CU-01 | Search and filter | Staff | Search by name, second name, phone; filter VIP, consent | Matching rows |
| CU-02 | Contact confirmation | Manager | Confirm via SMS; renew | Expiry about one year ahead; audit |
| CU-03 | Retention hold | Manager | Add a hold; release it | Badge shown then removed; audit both |
| CU-04 | Hold validation | Manager | Reason of 2 characters | 422 |
| CU-05 | Anonymize | Admin | Danger zone → confirm | Personal data cleared, also second names; consent revoked; reviews show as anonymous; the success message is in view; the Danger zone says the customer is already anonymized; repeating it through the API is a no-op |
| CU-06 | Notes | Staff | Edit the staff note | Saved with version check |
| CU-07 | Staff limits | Staff | Consent change; anonymize; merge | Hidden or 403 |
| CU-08 | Anonymize refused | Admin | Customer with an active hold, then with an open order | The reason replaces the button; API `409`; works after the hold is released and the order closed |

## 11. Products, packages, seasons (PR)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| PR-01 | Create product | Admin | **New product** with both names and a package | Its page opens and says what is missing before it can sell; audit `product.created` |
| PR-02 | Validation | Admin | Lower-case code with spaces; bad slug | 422 with field errors |
| PR-03 | Duplicate code | Admin | Reuse an existing code | 409 `DUPLICATE_PRODUCT` |
| PR-04 | Window conflict | Admin | On a product without harvests, switch off, shrink the sale dates past a date with orders | 409 `PRODUCT_WINDOW_CONFLICT` |
| PR-05 | Delete in use | Admin | Delete a product with orders; archive instead | 409 `PRODUCT_IN_USE`; archive works and hides it from the storefront |
| PR-06 | Default package | Admin | Deactivate the default package | 409 `DEFAULT_PACKAGE_REQUIRED` |
| PR-07 | Price change | Admin | Change a package price | New orders use the new price; existing orders keep theirs |
| PR-08 | Images | Admin | Upload images; a fifth image; delete the primary | 409 `MEDIA_LIMIT`; 409 `PRIMARY_MEDIA_REQUIRED` |
| PR-09 | Product harvests | Admin | In a product's Harvest section, **Plan harvest**, change its days with **Edit days**, pause and resume it | Its state in the list follows; it has no sale dates of its own |
| PR-10 | Harvest in use | Admin | Remove a harvest with orders or capacity | The dialog says why and offers no confirm button |
| PR-11 | Ordering | Admin | Move a product up or down | Storefront order follows |
| PR-12 | Shared season | Admin | On Seasons, create a season, add two products, pause one harvest, pause and resume the season, duplicate it | The paused harvest stays paused; the copy is upcoming with moved dates and no orders or capacity |
| PR-13 | Shared season blockers | Admin | Complete a season with an unfinished order; delete one with products | The dialog names the products and offers no confirm button |

### Seasons and harvests (SE)

Run with `SHARED_SEASONS_ENFORCED` off and on. The [selling table](../testing/functional.md#5-seasons-and-harvests) shows what differs.

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| SE-01 | Season dates | API | Last day before the first day | 422 |
| SE-02 | Harvest outside its season | Manager, API | Press a day before the season in the calendar; send such a harvest to the API | The day cannot be chosen and says why; API 409 `SEASON_OUTSIDE_PARENT` |
| SE-03 | Same product twice | Manager | Add a product that is already in the season | 409 `SEASON_ASSIGNMENT_EXISTS` |
| SE-04 | Harvests that touch | Manager, API | A second harvest of the product, in another season, starts on the last day of the first; then one day later | The calendar refuses the first and the API gives 409 `SEASON_WINDOW_CONFLICT`; the later day saves |
| SE-05 | Default status | API | Add a harvest without a status | `UPCOMING` |
| SE-06 | Pause | Manager | Pause a harvest, then its season, with an open order; leave the reason empty once | 422 without a reason; both reasons shown until resumed; new public and phone orders, and more litres on the open order, 409 `DATE_CLOSED`; the edit form shows the pause; the open order can be lowered and finished |
| SE-07 | Complete with an open order | Manager | Complete the harvest, then the season | 409 `SEASON_HAS_UNFINISHED_ORDERS` |
| SE-08 | Delete a used season | Manager | Delete a season with products | 409 `SEASON_IN_USE` |
| SE-09 | Archive too early | Manager | Archive a season that is not completed | 409 `SEASON_NOT_COMPLETED` |
| SE-10 | Next harvest, switch off | Manager | Start the next harvest during the current one | Sale dates stay; the current harvest keeps selling |
| SE-11 | Archive the current harvest, switch off | Manager | Product → Harvest → **Archive harvest** | Sale dates move to the next harvest; a day frozen by staff stays frozen |
| SE-12 | Review orders | Manager | Link an order to a season with a reason | Counts in that season's report; reserved litres unchanged; audit `order.season_link_changed` |
| SE-13 | What a product still needs | Manager | Create a season, add a product, start the season without it, start the harvest, plan a day; open the product's bar after each step | It lists what is missing with its button; after starting, the message names it; On sale once the shop offers the day |
| SE-14 | Start a season with its products | Manager | Season with an upcoming, a paused and an unplanned product → **Start season** | Upcoming ones ticked, the paused one not; a warning for the unplanned one; the ticked ones become active with the season |
| SE-15 | Add several products | Manager | Season that overlaps another one → **Add a berry**, tick three, one of them with a harvest in the other season; open its days; save | It starts with the longest free part and the taken days cannot be chosen; all three are added together |
| SE-16 | Plan a harvest with litres | Manager | Switch on, running season. Product → Harvest → **Plan harvest**; give litres per day, choose Mon–Fri, leave **Start it at once** ticked | The form counts days and litres; the shop offers exactly those weekdays from today on |
| SE-17 | No season to join | Manager | Complete or archive every season, then **Plan harvest**; try **Copy** and **Start an empty season** | Neither old season is offered; each button opens its form on Seasons |
| SE-18 | Sell again | Manager | Switch on, running season. A harvest that sold and has no open day with litres left → **Sell again** (season row, phone menu, or product → Harvest); choose later days, litres per day, Mon–Fri | The dialog names the harvest's new days and the closed days between; after saving it is one harvest with two selling periods on the bar, and the shop offers exactly the new weekdays |

## 12. Availability (AV)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| AV-01 | Edit capacity | Manager | Change one day's capacity | Saved; storefront dates reflect it; audit `capacity.updated` |
| AV-02 | Stale edit | Manager, two tabs | Save in both tabs | Second gets 409 `STALE_VERSION` |
| AV-03 | Below reserved | Manager | Set capacity under reserved | 409 `BELOW_RESERVED` |
| AV-04 | Sold out | Manager | Mark sold out with and without a reason | Without reason 422; with reason the storefront hides the date |
| AV-05 | Staff availability | Staff | Mark a date sold out; change its capacity | Sold out saved; capacity 403 |
| AV-06 | Cutoff override | Manager | Set today's cutoff to OPEN, then clear it | Storefront accepts today after the cutoff time only while OPEN |
| AV-07 | Past date | Manager | Edit yesterday | 409 `HISTORICAL_DATE` |
| AV-08 | Plan | Manager | Preview a weekly plan; apply | Rows created/updated; audit `availability.planned` |
| AV-09 | Atomic batch | Manager | Apply a two-product batch with one stale row | 409; nothing changed |
| AV-10 | One day | Manager | Choose a day without litres, type 50 L, save; choose days with the arrow keys; the same on a phone | Planned at 50 L; the panel follows; the day opens from the bottom |
| AV-11 | Plan from the harvest | Manager | Season page → **Plan capacity** for a product; **Whole harvest**; set the last day five days past it; **See what changes**; **Leave out these 5 days** | Rest of the harvest suggested; five days blocked as one range; the plan is checked again without them |
| AV-12 | Change by 5 L | Manager | On a planned day press − once, then + three times quickly, then − and at once choose another day; press − until it stops; the same on a phone, with **Done** right after a press | Every press counts and saves without Save day; the button turns, then shows a check; it stops at the reserved litres and says why; audit `capacity.updated` with source `QUICK_ADJUST` |

## 13. Review moderation (RM)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| RM-01 | Approve | Manager | Approve a pending public review | Appears on the storefront reviews page |
| RM-02 | Feature | Manager | Feature an approved review with 5 stars | On the home page; featuring a non-approved review, or one with fewer stars, is refused |
| RM-03 | Reject and hide | Manager | Reject one; hide another | Neither shown publicly |
| RM-04 | Bulk moderation | Manager | Bulk reject three | All rejected in one action |
| RM-05 | Manual review | Manager | Create without publication acknowledgement; approve | `PENDING_CONFIRMATION`; approve refused until confirmed |
| RM-06 | Seller reply | Manager | Reply | Reply shown under the public review |
| RM-07 | Publication identity | Manager | Change anonymous to named | Back to `PENDING_CONFIRMATION`; unfeatured |
| RM-08 | Visibility toggle | Admin | Hide reviews | Storefront page 404; admin indicator reads hidden |
| RM-09 | Content creator | Content creator | Moderate a review; open orders | Moderation works; orders and dashboard not available; `/admin` opens the first permitted module |
| RM-10 | Edit verified review | Manager | Edit the source of a `HISTORICAL_MATCH` review and leave the buyer alone; then **Change** the buyer and save without choosing | First save keeps `HISTORICAL_MATCH`; the second takes the badge away |
| RM-11 | Two people | Manager | Open one pending review in two sessions; reject it in the first, publish it in the second | Not published; the second session names the first person and shows the rejection |
| RM-12 | The customer's own words | Manager | Open Edit review; send `rating` or `displayText` through the API | Stars and words are shown, not as fields; `422`, and the shop shows the same as before |

## 14. Settings (ST)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| ST-01 | Contact settings | Admin | Change phone and hours; invalid email; business ID with a wrong check digit | Valid change shows on the storefront; the wrong field is named and gets the focus |
| ST-02 | Page visibility | Admin | Toggle About, How it works | Storefront pages follow |
| ST-03 | Payment methods | Admin | Turn off all methods and save | Refused: one must stay in use |
| ST-04 | Fulfillment locations | Admin | Add a pickup location; make it default; delete the old default | New default used on new pickup orders; deleting a default refused; each change writes one `settings.fulfillment_location.*` audit |
| ST-05 | Order sources | Admin | Add a source; delete WEBSITE | New source selectable in manual orders; WEBSITE delete refused; the add writes one `settings.order_source.created` audit |
| ST-06 | Theme lifecycle | Admin | Save draft; preview; publish; roll back | Storefront theme changes on publish and rollback; history updated |
| ST-07 | Logo and favicon | Admin | Upload then delete a logo | The logo appears on How it works and About us, then the leaf |
| ST-08 | Staff settings access | Staff | Open settings | Read-only or refused per permissions |
| ST-09 | Settings conflict | Admin ×2 | Both open Shop details; A saves new hours; B changes hours and phone and saves; B loads the latest version | B's save names hours, A and the time; then B sees A's hours and still has the new phone to save |
| ST-10 | One save button | Admin | Change hours and a payment note, follow a menu link; Stay here; Save changes | The header counts 2 changes; leaving asks first; both are saved |
| ST-11 | Location | Admin | Choose Sweden, read the note, write a city and save; open New order from the menu and use the postcode `0155`; change back; edit that order without touching the postcode | The note names Stockholm and the postcodes; New order starts with +46 and the new city without a reload; the audit log names the country, city and time zone; saved numbers and order days did not change; the edit is saved |
| ST-12 | Country and city search | Admin, also on a phone | Type a new usual city, open the country list and press Enter; open it again and search. In Usual city type `po`, then `aane`, then a name in no list, and save. Choose Sweden and type again. On a phone, also open a phone field's list | The list shows flags, has the chosen country marked and is fully visible; Enter alone changes nothing and the typed city stays. Up to six towns, municipalities first; `aane` finds Äänekoski; the unknown name is saved as typed; no suggestions for Sweden |
| ST-13 | Visit counting switch | Admin | Open Settings, Storefront; open Cookies and the privacy notice in fi and en; turn on Count visits, save and open them again; then turn it off | Off at first; the two texts mention counting only while it is on; each change writes `shop.settings_updated` |

## 15. Dashboard, notifications, reports, audit, health (OPS)

| ID | Flow | Role | Steps | Expected |
|---|---|---|---|---|
| OPS-01 | Dashboard | Staff | Open `/admin` | "Needs you now" counts the orders at `/admin/orders?view=TRIAGE` plus the new orders younger than 15 minutes |
| OPS-02 | Confirm from the dashboard | Staff | Confirm, say how the customer was contacted | Order CONFIRMED |
| OPS-03 | Run automation | Manager | Run automation after 10:00 with a CONFIRMED order for today, and go on after reading what it does | Order moves to PICKING with actor `system`; overdue NEW orders raise notifications |
| OPS-04 | Notifications | Staff | Open one; **Mark all as read**, also with a search | It leads to the order; the question says how many; counts update; another user's read state unchanged |
| OPS-05 | Reports | Manager | Sales, capacity, payments, customers; CSV; empty CSV; `from` after `to` | Each loads; CSV downloads with column headers, litres and euros, and no customer names; empty exports contain headers; formula-like text is neutralized; 422 for the bad range |
| OPS-06 | Report permissions | Staff | Open the sales and Visits reports | 403 for both; the capacity report returns only capacity data |
| OPS-07 | Audit log | Admin | Change the view, period, person and area; search by order number; open an event | Only matching events; the event shows who, when, before and after, and opens its record |
| OPS-08 | Audit export | Admin, Manager | **Export**; `GET /api/admin/audit/export?format=json` | CSV with the events of the list; JSON; the Manager has no button and gets 403 |
| OPS-09 | Health | Public | GET `/api/health` | 200 `{status: "ok"}` |
| OPS-10 | Search everything | Staff | ⌘K, then an order number, a name and a local phone number | Results in groups; Enter opens the first |
| OPS-11 | Visits report | Manager | After SF-21, reserve in the web shop and add an order with the source Website; open Reports, Visits; **Export CSV**; turn counting off (ST-13) and reload | Openings by day, berry, source and page; one web shop reservation; "–" per 100 openings because counting started in the period; the CSV has a header row; a note that visits are not counted now |

## Known issues

Problems found by runs that are not fixed yet. Remove a row when its fix is verified in a run. None are open.

## Run log

Record each run with date, branch, and environment. Use the case IDs above.

### 2026-12-30 · Admin redesign, last check (#963) · `main` at `6964b14d`, then `chore/963-final-check` · local, throwaway database

Every admin module after the redesign (#939), against `next dev` with Staff, Manager, Admin, Content creator, a Staff user with five rights taken away, and a view-only user (Staff with only the `*.read` permissions). API cases ran from a script with one session per role, screens with `playwright-cli`.

| Case | Result | Notes |
|---|---|---|
| Every admin page, no case ID | PASS | 32 addresses, each of the six people at 1440 × 900 and 390 × 844. No page error, no server error, no sideways scrolling, no control without a name. In the background, some pages ask for a list the person may not read and get a 403 that the screen handles: `order-sources` on Reviews (Content creator, limited Staff) and on New and Past order (limited Staff), `reports/filters` on Reports (Content creator) |
| View-only role, no case ID | PASS | No screen offered a change. Every write route answered 403, except the person's own profile and read marks. Every admin route answered 401 without a session |
| Keyboard, no case ID | PASS (partial) | Visible focus in the menu, search, a list preview, ticking rows, the day grid, and Escape back to the button in dialogs. No screen reader |
| AU-02 … AU-13, AU-16 | PASS (partial) | AU-05 and AU-06 through the API; audit entries not checked; AU-16 without the second request |
| US-01 … US-12 | PASS (partial) | US-04 without the own permissions; US-03 to US-09, US-11 and US-12 through the API; US-01 without the audit entry |
| OL-01 … OL-20, OL-22 | PASS (partial) | Mostly API. By screen: OL-10, OL-12, OL-16 with one order failing (#663, KI-02 confirmed fixed), OL-18, OL-20 |
| OL-21 | PASS | **Nobody home** and the delivery on the order page, not on Deliveries |
| OP-01 … OP-08 | PASS (partial) | OP-01, OP-07 and OP-08 also by screen; OP-05 without the list row and the CSV; OP-07 saved through the API |
| MO-01 … MO-07 | PASS (partial) | MO-02 with a phone number; MO-01 on a computer and a phone; MO-03, MO-05 and MO-06 through the API |
| CI-01, CI-02, CI-04, CI-05 | PASS (partial) | API |
| CU-01 … CU-08 | PASS (partial) | CU-01 by screen, without the filters; the rest through the API, CU-02 without renewing |
| PR-01, PR-02, PR-03, PR-05 … PR-08, PR-11 … PR-13 | PASS (partial) | PR-01: empty form only; PR-05 without archiving; PR-08: a damaged file and one photo; PR-12: pause, resume and duplicate, a berry paused on its own stayed paused; PR-13: finishing a season only |
| SE-01 … SE-09 | PASS (partial) | API with the switch off. SE-06 without more litres on the open order. With the switch on: a berry in the season sells, a paused harvest and a berry without a harvest do not |
| AV-01 … AV-08, AV-10 | PASS (partial) | AV-10 without saving; the rest through the API |
| OI-01 … OI-11, PRV-01, PRV-02, PRV-05 | PASS | API |
| RM-01 … RM-09, RM-11 | PASS (partial) | RM-01 on a phone and RM-09 by screen, the rest through the API; RM-03 without hiding; RM-06 not checked in the shop; RM-08 without the note in the admin |
| ST-01 … ST-10 | PASS (partial) | ST-01: the wrong email only; ST-02 with How it works; ST-04: adding two places, no default; ST-07: a new logo, not seen in the shop; audit entries not checked |
| OPS-01 … OPS-10 | PASS (partial) | OPS-03 by hand at another time than after 10.00; OPS-04 with a search; OPS-10 with a name; reports by screen on a phone |
| **Change price** for Staff | FAIL, fixed in this branch | Offered where Staff could change neither amount, so nothing could be saved |
| Audit title of featuring a review | FAIL, fixed in this branch | It said "Published the review" |
| Audit log on a computer | FAIL, fixed in this branch | An arrow back that no other list has |
| Edit order without `orders.read` | FAIL, fixed in this branch | It showed the raw permission message with **Try again**; now the usual page that says it cannot be opened. No standard role is affected |
| Not run | NOT RUN | AU-14, AU-15, AU-17, AU-18, CI-03, CI-06 … CI-15, PR-04, PR-09, PR-10, SE-10 … SE-15, AV-09, AV-11, RM-10, PRV-03, PRV-04, SF-*; a real phone and a screen reader |

### 2026-12-30 · PR #1127 (`bugfix/1112-review-conflicts`) at `cdb67066` · local, throwaway database

Targeted run of #1112 against `next dev`, with two Managers signed in side by side in separate browser sessions.

| Case | Result | Notes |
|---|---|---|
| RM-11 | PASS | Publish after the other person's rejection is refused, names them and shows the rejection. The same for the published text, the reply, the details and a deletion; typed text stays, and saving the text and the details again works. A review the other person deleted is said to be gone. Not tried live: conflicts on the public name and the buyer link, and a phone |

### 2026-12-27 · PR #856 (`bugfix/744-listed-after-sale-dates`), merged to `main` as `2f4c3a8` · local, throwaway database

Targeted run of #744 against `next dev`, on the branch at `1ac89db` and on `main` before the fix (`fb3b152`), with copies of one database. Products, days and sale dates were set through the admin API; two days after the sale dates were then reopened in the database, so that only the sale dates could hide them. The season switch was off unless a note says otherwise.

| Case | Result | Notes |
|---|---|---|
| Ended sale dates with later days, no case ID | PASS | Home and reserve list the product in both languages, with "Seasonal availability ended" on home; the reserve form shows it as unavailable. Before the fix it was missing from both pages. Switch on: also listed |
| Future sale dates with earlier days, no case ID | PASS | Listed with "Season starts 26/01"; missing before the fix |
| Sale dates that end between planned days, no case ID | PASS | The English reserve form offers only the days inside the sale dates |
| SF-07 | PASS | Link to the ended product, both languages: sold-out notice. Before the fix, the English page showed the invalid-selection notice |
| OI-05 | PASS (partial) | An open day after the sale dates gives `DATE_CLOSED`, before and after the fix; a day inside them is accepted. A day with `acceptsOrders=false` not ordered |

### 2026-12-27 · `main` at `796dde1` · local, throwaway database

Run while writing the [test guide](../testing/README.md): nine flows, limits and the role matrix through the API, screens and one delivery order in the browser. Coverage per flow is in [What was checked](../testing/e2e-flows.md#what-was-checked).

| Case | Result | Notes |
|---|---|---|
| OI-01, OI-02, OI-03, OI-06 … OI-11 | PASS | A full day gives `SOLD_OUT`; a day with too few litres gives `CAPACITY_CHANGED` |
| OL-01 … OL-05, OL-09, OL-11 | PASS | Staff; delivery path also in the browser |
| OP-01 … OP-03, OP-05, OP-06 | PASS (partial) | OP-01 with one full payment; refunds through the API only |
| US-01 … US-05, US-07, AU-07, AU-09, AU-10 | PASS (partial) | AU-10 checked with an open session; US-04 without the permission edit |
| PRV-01 … PRV-04, RM-01 | PASS (partial) | API only |
| PR-02, PR-03, PR-05, AV-01, AV-03 … AV-06, AV-08 | PASS (partial) | API only; PR-05 without archiving the same product |
| SE-01 … SE-03, SE-06, SE-07 | PASS (partial) | SE-06 and SE-07 for the season; new orders by public intake |
| SE-10, SE-11 | PASS | Browser |
| OPS-03, OPS-06, OPS-08, OPS-09 | PASS (partial) | OPS-03 without an overdue order |
| ST-01, ST-02, ST-05 | PASS (partial) | ST-01 for an invalid cutoff time; ST-05 for adding, a duplicate key, and default channels created on the first API call (#666, KI-05 fixed) |
| Known issues KI-03, KI-04 | PASS | The list's Delete accepts a fully refunded order (#664); an unverified review shows "Public review" and the count says "published reviews" (#665). Fee-pending order not checked |
| Mobile width, no case ID | PASS (partial) | Finnish home and English reserve page at 375 px: right language, no sideways scrolling |
| Media upload with a body that is not a form | FAIL | 500 instead of 422 (#751) |

### 2026-12-20 · PR #671 (`bugfix/662-reviews-hidden-page-links`), merged to `main` as `ff69ece` · local, copy of `local.db`

Targeted run of SF-05 on the reviews page against `next dev`, once with the page from `af18db5` and once with the fix. Visibility was switched in the database, not through Admin → Settings.

| Case | Result | Notes |
|---|---|---|
| SF-05 | PASS | `/en/reviews` and `/fi/reviews`, with About hidden, How it works hidden, both hidden, and both visible: header, mobile menu and footer link only the visible pages; hidden pages return 404. Before the fix, all three regions linked both pages in every case (KI-01 fixed) |

### 2026-12-20 · `main` at `af18db5` · local, throwaway database

`npm run verify:release -- origin/main` passed on a clean worktree: typecheck, lint, 1361 tests in 139 files, production build, all 51 migrations on a fresh database, and every migration hash pin. The flows below ran against `next dev` on a freshly migrated and seeded database: API cases from a script that signs in each role through Better Auth, browser cases with `playwright-cli`. Roles ran one after another (no parallel workers); data used a plain `QA` prefix without a run ID, and Staff was granted `orders.refund` for OP-08.

| Case | Result | Notes |
|---|---|---|
| SF-01, SF-02 | PASS | `/` → `/fi`; `/de` 404; every storefront page renders in both locales |
| SF-05 | FAIL | Hidden About and How it works return 404 and disappear from home, reserve, info and privacy pages, but the reviews page still links to them (KI-01) |
| SF-11 … SF-16, SF-18 | PASS | Full dates and sold-out dates not offered; empty submit shows the banner, both field errors and focus on Name; `00358…` and `358…` accepted by the form; delivery total stays empty until a fee is set; double-click created one order |
| OI-01 … OI-11 | PASS | Includes same-day cutoff with and without override, malformed JSON 422, key lengths 15/16/64/65 |
| PRV-01, PRV-02, PRV-05 | PASS | New review pending and not public; hidden reviews give page 404 and API 404 |
| AU-01 … AU-03, AU-05 … AU-09, AU-11, AU-13 | PASS | AU-08 checked for a wrong current password only. Expired cookie keeps the requested page; forced change returns 403 with reason `PASSWORD_CHANGE_REQUIRED`; Staff and Content creator save their own profile |
| US-01 … US-05, US-07, US-09 … US-11 | PASS | Permission change signs the target out; Manager refused `orders.delete`, `audit.export`, and edits to the Admin |
| OL-01 … OL-10, OL-17 … OL-19, OL-22 | PASS | Cancel releases capacity from NEW, READY and OUT_FOR_DELIVERY; the detail Cancel dialog on OUT_FOR_DELIVERY offers only customer-cancelled, reject and no-show and saves the choice; export has headers, neutralizes formulas and leaves City empty; Staff sets a pending fee but not a fee after dispatch |
| OP-01 … OP-03, OP-05 … OP-08 | PASS | Full refund shows REFUNDED in detail, list and CSV; Staff late refund 409 `REFUND_WINDOW_CLOSED`; Refund window saves (its audit entry not checked); Admin sees Record Late Refund with the closed date; Manager late refund audited with `outsideWindow: true` |
| MO-05, MO-06 | PASS | `H-` reference; DELIVERED with Pickup refused |
| PR-02 | PASS | Invalid code and slug 422; English storefront shows the English package label |
| AV-01 … AV-07 | PASS | Staff can lock a date sold out but not change capacity |
| RM-01, RM-02, RM-08, RM-09 | PASS | Content creator approves; Staff cannot feature (403); featuring a pending review refused; visibility API reports hidden (admin badge not checked in the browser); Content creator `/admin` opens Products |
| ST-01, ST-02, ST-05 | PASS | Duplicate source key 409; WEBSITE delete 409 |
| OPS-01, OPS-03, OPS-04 | PASS (partial) | Dashboard, automation run and notifications respond for their roles; the attention count, the after-10:00 automation case and read-state counts were not compared |
| OPS-05 … OPS-10 | PASS | Capacity report has only capacity data for Staff; report CSV has headers; audit search and category filter; audit CSV and JSON export |
| SI-01 … SI-21 from the 2026-12-18 run | PASS except SI-01 | Verified fixed: phone formats (SI-02), malformed JSON (SI-03), own profile (SI-04), Manager limits (SI-05), cancel from READY (SI-06) and OUT_FOR_DELIVERY (SI-07), refund status and UI (SI-10), visibility badge (SI-11), Content creator landing (SI-12), report scoping (SI-13), feature permission (SI-14), duplicate source (SI-15), export city (SI-17), idempotency key length (SI-19), expired-session deep link (SI-20), English label (SI-21). SI-09 is intended (`orders.update` may set a pending fee). SI-18 dismissed: nobody can demote or suspend the last Admin. SI-01 remains on the reviews page (KI-01); SI-08 and SI-16 confirmed (KI-02, KI-03) |
| New | FAIL | Review highlights call every review verified (KI-04); order-source defaults depend on a first list (KI-05) |
| Not run | NOT RUN | SF-03, SF-04, SF-06 … SF-10, SF-17, SF-19, PRV-03, PRV-04, AU-04, AU-10, AU-12, AU-14, US-06, US-08, OL-11 … OL-16, OL-20, OL-21, OP-04, MO-01 … MO-04, MO-07, CI-*, CU-*, PR-01, PR-03 … PR-11, AV-08 … AV-10, RM-03 … RM-07, RM-10, ST-03, ST-04, ST-06 … ST-08, OPS-02 |

### 2026-12-18 · `feature/customer-identity-resolution` · local

Run by driving `playwright-cli` sessions per role (Admin, Manager, Staff, Content creator, Public). API checks were made from the signed-in browser session of the role under test.

| Case | Result | Notes |
|---|---|---|
| SF-01 … SF-04 | PASS | Root redirects to `/fi`; `/de` 404; locale switch keeps the page; privacy links follow locale |
| SF-05 | FAIL | Hidden pages return 404, but home, reserve and reviews still link to them in header, mobile menu and footer (SI-01) |
| SF-10, SF-11 | PASS | Stepper only for 10 L; dates without room drop out; reduce-quantity hint at 300 L |
| SF-12, SF-13 | PASS | Banner, field errors, focus on name; street required; postal code 5 digits |
| SF-14 | FAIL | `+358…` and `040…` accepted; `358…` and `00358…` rejected by the form while the server accepts them (SI-02) |
| SF-15, SF-17 | PASS | `R-` receipt, 5 L reserved, consent `CONSENTED` / `ORDER_FORM` |
| SF-16, SF-18 | PASS | Delivery fee and total left empty; double-click created one order |
| SF-19 | PASS | Verified in the identity-resolution rounds |
| OI-01 … OI-08, OI-10 | PASS | Replay, conflict, capacity, sold out, closed, same-day cutoff (and override), quantity, phone, unknown product |
| OI-09 | FAIL | 17 KB → 413 as expected; malformed JSON → 500 `INTERNAL_ERROR` (SI-03) |
| OI-11 | FAIL | 80-character key → 422 with a misleading 1–64 message (SI-19) |
| AU-02 … AU-09 | PASS | Wrong password, deep link without cookie, open redirect blocked, 401/404 API guards, forced change, password rules, change success with session revocation and audit |
| AU-03 (expired session) | FAIL | Deep link lost when an expired cookie is present (SI-20) |
| AU-13 | FAIL | Staff profile save → 403 `shop_users.read` (SI-04) |
| US-11 | FAIL | Manager without an `audit.export` grant exported the audit log (SI-05) |
| OL-01, OL-02 | PASS | Staff UI: confirm (contact time and channel), picking, ready, pickup confirmed; all timestamps set |
| OL-03, OL-04 | PASS | Dispatch without fee → 409 `DELIVERY_FEE_PENDING`; with fee → out for delivery → delivered |
| OL-05 | PASS | Cancel from NEW released 5 L and wrote `capacity.released` |
| OL-06 | FAIL | Cancel from READY released nothing (SI-06; code releases only from NEW/CONFIRMED, the old invariants doc said cancellation releases; see open questions) |
| OL-07, OL-08 | PASS | One-character reason → 422; DELIVERED → PICKING → 409 `INVALID_TRANSITION` |
| OL-10 | FAIL | Detail Cancel on OUT_FOR_DELIVERY always fails with "OUT_FOR_DELIVERY cannot transition to CANCELLED" (SI-07) |
| OL-19 | PASS | CSV headers, formula-escaped phone, Staff 403; empty city exported as "Pori" (SI-17) |
| OL-22 | FAIL | Staff set a delivery fee through `/pricing` while `/delivery-fee` returns 403 (SI-09) |
| OP-01 … OP-03 | PASS | Partial then full payment → PAID; overpayment and pay-before-fee refused |
| OP-05, OP-06 | FAIL / PASS | Refund works by API only; no admin UI action; list and CSV show `PAID` for a refunded order (SI-10). Over-refund → 409 |
| CI-01 … CI-10 | PASS | Verified across several fix rounds on this branch |
| PR-09 | PASS | Extend +1 week twice moved season end and product window to 2027-01-08; audit written |
| AV-01 … AV-08 | PASS | Plan preview/apply (9 days), manual edit, stale, below reserved, sold-out reason and permission, cutoff override, past date |
| RM-08 | FAIL | Storefront page 404 while hidden, but the admin badge still says "Reviews visible" (SI-11) |
| RM-09 | PASS | Content creator can moderate; orders page and API refused. Lands on a dashboard dead end after sign-in (SI-12) |
| OPS-06 | FAIL | Staff refused sales, payments and customers reports, but the capacity report returns all of those sections (SI-13) |
| ST-05 | FAIL | WEBSITE delete refused (409); duplicate key → 500 (SI-15) |
| SI-14 | CONFIRMED | Staff featured and unfeatured a review through the API | #391 |
| OPS-09 | PASS | `/api/health` 200 |
| Not run | NOT RUN | SF-06 … SF-09, AU-10 … AU-12, AU-14, US-01 … US-10, OL-09, OL-11 … OL-18, OL-20, OL-21, OP-04, MO-*, CU-*, PR-01 … PR-08, PR-10, PR-11, AV-09, AV-10, PRV-*, RM-01 … RM-07, ST-01 … ST-04, ST-06 … ST-08, OPS-01 … OPS-05, OPS-07, OPS-08, OPS-10; SI-08, SI-16, SI-18 unverified |
