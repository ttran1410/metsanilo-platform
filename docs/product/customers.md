---
status: current
area: customers
code:
  - src/domain/customers.ts
  - src/domain/customer-records.ts
  - src/domain/customer-data-periods.ts
  - src/domain/inbox/retention.ts
  - src/domain/data-cleanup.ts
  - src/domain/customer-search.ts
  - src/domain/customer-second-names.ts
  - src/domain/customer-identity.ts
  - src/domain/order-customer.ts
  - src/domain/order-customer-change.ts
  - src/domain/phone-number.ts
  - src/domain/customer-link-eligibility.ts
  - src/domain/customer-duplicates.ts
  - src/domain/customer-levels.ts
  - src/domain/customer-data-periods.ts
  - src/domain/admin-customer-actions.ts
  - src/domain/order-customer-identity-review.ts
  - scripts/customer-retention.ts
  - src/app/api/admin/customers
  - src/app/admin/customers
  - src/app/admin/orders/detail/customer-link.tsx
  - src/app/admin/settings/customer-levels.tsx
last_verified: 2027-01-02
---

# Customers

A customer profile is the deduplicated record of a buyer, separate from the contact snapshot stored on each order. Profiles are matched from phone, email, and Facebook ID at order time; staff answer [who is ordering](orders.md#who-is-ordering-srcdomainorder-customerts-1176) before they save their own order or [an edit of it](orders.md#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178), and before they confirm an [unclear website order](orders.md#customer-identity-review). Profiles carry saved defaults (address, method, language), marketing consent, contact confirmation, retention holds, and can be merged or anonymized. Every audited customer mutation commits its change and audit entry in one shop-scoped transaction.

## Permissions

| Action | Endpoint | Permission |
| --- | --- | --- |
| List / profile | `GET /customers`, `GET /customers/{id}` | `customers.read` |
| Count levels for a rule | `GET /customers/level-counts` | `settings.operational` and `customers.read` |
| Create, edit profile and notes | `POST /customers`, `PATCH /customers/{id}` | `customers.write` |
| Merge or keep separate | `PATCH /customers/{id}` (merge) or `POST /customers/{id}/identity` | `customers.identity.resolve` |
| Marketing consent change | `PATCH /customers/{id}` | `customers.consent.write` |
| Anonymize | `POST /customers/{id}` | `customers.anonymize` |
| Contact confirmation, renew, retention hold | `/contact-confirmation`, `/renew`, `/retention-hold` | `customers.retention.manage` |
| Data ends soon | `GET /customers?view=ending`, and `summary.endingCount` and `dataEnd` in the list | `customers.read` and `customers.retention.manage` |

- A profile includes the customer's orders with totals but no payment state. Its review list needs `reviews.read`; New order, order, and review links show only with `orders.create`, `orders.read`, `reviews.read`. With `orders.read`, each order in the profile's answer has its [`customerLink`](orders.md#the-customers-private-link-srcdomainorder-linksts-1217). Each `audit` entry has `actorName`, the name of the staff member, or `null` for the customer, automation and people whose account is gone.
- The profile's `timelineBySeason` (#487) groups its orders by shared season, latest start date first, orders newest first. An order counts towards its reviewed season link, else the harvest season it was sold from ([orders](orders.md)); with neither, or when that harvest season has no shared season, it is in the last group, No season (`sharedSeasonId: null`), shown with its year only. Each group has `orderCount` (every status) and `fulfilledMl` (orders handed over: `PICKED_UP`, `DELIVERED`, `REFUNDED`). It covers the customer's whole history in this shop, as do the profile's orders and metrics, so a season's fulfilled litres match the Sales report (#756). The screen shows 20 orders of a season at a time.
- Completed orders, lifetime litres, total spend and preferred method, in the list and the profile, count every order except `CAPACITY_RELEASING_STATUSES`: cancelled by staff or customer, declined, rejected, and no-show (#719). Open and refunded orders count, but spend leaves out refunded money ([ADR-0022](../decisions/0022-refunded-orders-in-totals.md)). Reliability is completed orders out of completed orders and no-shows. Excluded orders stay in the history and in the total number of orders.
- The last order is the latest fulfilment day of those orders, not the day of the order entered last.
- A [test order](orders.md#test-orders) belongs to no customer and counts for none.
- `GET /customers` takes `q`, `field`, `view` (`all`, `vip`, `regulars`, `duplicates`, `ending`, `consent`), `productId`, `lastOrderFrom`, `lastOrderTo`, `sort`, `page` and `limit`; another value is `422`. `summary` counts the whole shop.
- `q` finds a customer when every word of it matches, in any order. Capital letters and the marks on letters do not matter (`makela` finds Mäkelä), and a phone number can be written without the country code (`040 123`). `q` also looks in the note, unless `field` is given.
- `field` (`name`, `mobile`, `email`, `facebookProfile`) says which form field somebody searches from (#1174). The best match then comes first, whatever `sort` says, and erased customers are left out. See [Suggestions in the order forms](#suggestions-in-the-order-forms-srcdomaincustomer-searchts-1174).
- Creating, editing or joining a customer answers the profile only with `customers.read`. Without it the answer is `id`, `version` and `consentVersion` (#1050).
- Outside the Orders module, customer name and contact are nulled for users without `orders.read` (dashboard items, availability workspace).

## Screens (`/admin/customers`, #951)

**List**

- Views: All, VIP, Regulars, Possible duplicates, [Data ends soon](#data-ends-soon-viewending-1225) (only with `customers.retention.manage`), Agreed to offers. Filters: last order (30, 90 or 365 days, or over a year ago) and berry. Name, volume and spent can be sorted. The address holds all of it, as in every shared list.
- A row opens a preview with contact, totals, the note and the three latest orders, and leads to a new order for this customer (`/admin/manual-orders?customer=ID`, which needs `customers.read` to fill the form). On a phone a row opens the profile, except in Possible duplicates and Data ends soon, where it opens the preview.
- In Possible duplicates the preview is "Same person?" with the reason, **Compare** and **Keep both**, or **Try again** when the two profiles did not load. On a phone the comparison is in the preview itself.
- Old links still work: `?customer=ID` leads to `/admin/customers/ID`, `filter=conflicts` to `?view=duplicates`, and other `filter=` values to the view of that name.

**Join two profiles**

- Both profiles are read again when it opens. The table marks what is added and what is not kept, and the two can be swapped.
- A reason is always needed. When the other profile's name is not on the kept one yet, staff answer **One person or two?**: two keeps it under **Also orders**, one drops it. A different address, handover method, language or answer about offers needs a tick (`confirmProfilePrecedence`).
- When one of the profiles changed, nothing is joined, the message names who changed what, and **Compare again** reads both. When the merge would lose a confirmed contact, the message says to keep the other one.

**Profile** (`/admin/customers/ID`)

- Orders by season, reviews and activity, with cards for contact, note, totals and personal data. A profile with a possible duplicate says so at the top.
- With `orders.read`, the orders have a **Review** column, shown only when some order has something to say: the review's stars and state, **Ask for a review** or **Ask again** (`orders.update` and `reviews.create`), or "After the handover". A narrow table shows it under the status, a phone under the order. The button opens the [message window](orders.md#the-card-on-the-order-1219) of that order.
- With `inbox.read`, the contact card shows **Website chat**, the time of the last message and **Open conversation** for each of their conversations (#1204).
- A note that is not saved survives a reload of the same customer (#807). Leaving, or opening another customer, asks first. If somebody else changed the profile meanwhile, the message names who changed what, and shows their note before it can be replaced. While a note is written, **Save note** is the only main button. Erasing the customer drops it.
- The edit form names who changed what, takes that in and keeps what was typed, then asks to save again.
- **Erase personal data** is replaced by what stands in the way: a hold, or open orders with a link to the first one. The dialog lists what is erased and what stays, how many places on the waiting list go, and how many conversations (`erasableConversationCount`, for everybody who may erase, also without `inbox.read`, because it is only a number and the erase cannot be undone, #1401), and of how many orders the private link goes (`erasableOrderLinkCount`, for the same people, #1479). The number counts what the erase deletes, so also a conversation that is only suggested for the customer. It warns when one of them is linked to the customer's conversation but has another number, because it may be for somebody else (`erasablePlaces`, only for somebody who may erase, #1207).

**View only:** without `customers.write` the screens say which permission is missing, and offer no changes. Without `customers.identity.resolve` duplicates are shown but cannot be joined, and the menu has no shortcut to them.

### Data ends soon (`view=ending`, #1225)

Customers whose [data ends](#retention-and-anonymization) within 3 months (`DATA_END_WARNING_MONTHS`), so staff keep or erase each one. Nothing is erased by itself: a customer whose time is over stays until somebody decides.

- **In the list** from the same day 3 months before the end, by the shop's date. Without `sort`, the nearest end comes first, and the screen keeps only the sort by name from another view. Each row shows orders, the last order (a cancelled one too, when the end counts from it) and how long is left: **Time is over**, **Today**, **Tomorrow**, days, or from 31 days weeks.
- **Number.** `summary.endingCount` and `endingCustomerCount` in the [menu's counts](reports-and-dashboard.md#navigation-counts-get-apiadminnavigation-summary) count the same people. On a phone, All shows a line that leads to the view.
- **Preview.** It says why the data ends, and shows contact, totals, the answer about offers, the note and the latest orders. When a hold is why, it shows the hold's reason.
- **Keep 12 months** confirms the contact. **Erase** also needs `customers.anonymize`. During a hold it is hidden, and somebody who may erase is told to release the hold in the profile. When the server refuses, the reason stays in the dialog, and the list is read again when it closes.
- **Keep until another day** sets a hold, on a day after the current end.
- Somebody who has left the list since, such as after a new order, gets the usual preview.
- Without `customers.retention.manage` there is no view, number or line, an old link shows All, and the API answers `403`.

### Suggestions in the order forms (`src/domain/customer-search.ts`, #1174)

With `customers.read`, Phone, Name, Email and Facebook name in New order, Record a past order and Edit order suggest saved customers while somebody types, from 2 letters or 3 digits. Each field finds a customer by any of the four.

- **Order.** A whole word counts 6 points, the start of a word 4 and the middle 1, and a match in the field somebody writes in gets 4 more. A second name counts as the name. Equal customers come by their latest order.
- **List.** It shows five customers with their level, orders, phone, city and last order, and says how many more match. What matched is marked. Second names are shown as **Also orders**. An email or Facebook name is shown when it is the reason for the match.
- **Keyboard.** The arrow keys and Enter choose, Escape closes, Tab goes on. Enter with nobody marked only closes the list and does not save the order.
- **New order.** Choosing fills in the contact details, language, method and address. What somebody already wrote stays, except the text they searched with, a number or email that is not complete, and the start of the same name ("Anna" becomes "Anna Laine"). An address stays or changes as a whole.
- **Past order.** Choosing fills in only empty fields and the one somebody searched from, and links the order. Choosing changes no profile.
- **Edit order.** Choosing moves the order and fills in only the name and contact details, also over what the order had. There is no **Not this customer**. The [Change customer](orders.md#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178) dialog searches the same way.
- **Who orders.** When the name somebody searched or wrote fits a second name, that name goes on the order; otherwise the first name does. **Who is ordering?** switches between a customer's names.
- **Another number or email.** What was written stays, the other saved details are filled in, and staff are [asked about the difference](orders.md#who-is-ordering-srcdomainorder-customerts-1176).
- **Not this customer** puts back what stood there before, where nobody changed it since.
- A failed search says so, offers **Try again**, and never stops the order.

## Second names (`src/domain/customer-second-names.ts`, #1175)

Other people who order as the same customer, such as a couple with one phone number (table `customer_second_names`). Staff see them as **Also orders**; the website never shows them. They have no contact details of their own.

- **Edit profile** corrects, removes and adds names; a new customer has none. The order answer "they share the number" [adds one](orders.md#who-is-ordering-srcdomainorder-customerts-1176). `PATCH /customers/{id}` takes `secondNames`, the whole list, with `expectedVersion`; left out, they stay. Each name has 2 to 120 characters, at most 20 in one request (`422`). When somebody else changed the list in the meantime, the form joins both changes before the next save.
- A name is on a customer once, counting the first name. Capital letters, the marks on letters and extra spaces make no other name. Renaming the customer to a second name takes it off the list.
- The customers list and profile answer `secondNames`; the answer to a change does not.
- The customers list, suggestions, **Link to a buyer** and Search everything find a customer by a second name. Suggestions always show second names; the others say **Also orders: name** when that name is why the customer was found. The audit log search matches the first name only, and order search matches the name on the order.
- The profile shows **Also orders** with the contact details, on a phone with the totals. An order row there and in the list preview names who ordered when it is not the first name. Old orders keep their name.
- The audit log and conflicts name the field `secondNames`, never a name.
- Erasing the customer deletes all of them, and the dialog says so.

## Customer levels (`src/domain/customer-levels.ts`, #951)

- A customer is `VIP`, `REGULAR` or neither (`metrics.level`). The first rule is: in the last 24 months, a VIP has 5 orders or 50 litres, and a regular has 3 orders.
- Only orders that were handed over count (`FULFILLED_STATUSES`; a refund does not undo a handover), by their fulfilment day. The first day is the same day of the month 12, 24 or 36 months ago in the shop's time zone. All time has no first day.
- The level is worked out when it is read and never stored, so a new rule applies to everybody at once. An erased profile has none.
- The rule is four columns on `shops`, read and saved as `customerLevels` in [shop settings](settings-and-themes.md#shop-settings-getput-apiadminshop-settings). `GET /customers/level-counts` counts the levels for a rule that is not saved yet; `periodMonths=all` is all time.
- **Settings → Customer levels** changes the rule (`settings.operational`) and shows how many customers each level would have before it is saved, which also needs `customers.read`.
- A VIP has a star badge and a regular a repeat badge after the name. The tooltip gives the rule with its current numbers.
- Levels are for staff. They change no price and send no message.

## Possible duplicates (`src/domain/customer-duplicates.ts`, #951)

- Two profiles are possible duplicates when they share a phone, an email or a Facebook profile in canonical form, so `040…` and `+358…` match. A Facebook username matches with or without the address, a last `/`, or capitals; it only suggests a duplicate and never links an order by itself. It does find the order of a [review](reviews.md#which-order-a-review-belongs-to-srcdomainreview-matchingts-1216). This is worked out on each read. `view=duplicates` lists them with `duplicate: { pairedWith, reasons }`, and the profile shows the same matches as `identityConflicts` with their `reasons`.
- "Keep both" (`KEEP_SEPARATE`) needs `duplicateId` and a reason. It saves the pair in `customer_distinct_pairs`, so the two are not shown as duplicates of each other again. A third profile with the same phone still is. Repeating the decision changes nothing.
- A merge or an anonymization of one of the two removes the saved decision.

## Identity matching (`src/domain/customer-identity.ts`)

- Phone and email are normalized; a phone follows the [phone number rule](orders.md#phone-numbers-srcdomainphone-numberts-1157). A number that is saved already is not checked again when something else changes. A numeric Facebook account ID in a `facebook.com` profile URL is a strong identifier.
- Strong identifiers are stored as hashed keys in `customer_identity_keys`, unique per shop + type, so concurrent writes resolve to one customer.
- Names, Facebook display names, and usernames are only suggestions. On a website order, an exact weak Facebook match with no strong identifier requires review.
- Editing a contact removes only the key of the value it replaced. Keys taken over in a merge stay until the profile is anonymized, so a merged duplicate's old phone or email still leads to the merged profile (#715). Orders treat it as that profile's detail; other lookups see a match, or a conflict when the profile has another value saved.
- Matching also checks customer rows directly so pre-existing duplicates stay visible.
- A website order that does not clearly belong to one customer [waits for staff](orders.md#customer-identity-review). The review stores candidate IDs, not a second copy of the identifiers. Staff orders [ask instead](orders.md#who-is-ordering-srcdomainorder-customerts-1176).
- Direct creation returns `CUSTOMER_ALREADY_EXISTS` for an unambiguous match.
- Anonymized profiles are never selectable and never matched; a returning customer gets a new profile.
- Storefront and manual review intake use the same lookup, and neither creates a profile (see [reviews.md](reviews.md#submission)).

## Profile defaults and versions

| Workflow | Can create a profile | Can change an existing profile |
| --- | --- | --- |
| Anonymous checkout | Yes, when nobody has its details (and records opt-in) | No; a match only links the order |
| Answer on a waiting website order | Yes, without opt-in | Only with `customers.write`: `SHARED` (second name) and `NEW_OWNER` (details move) |
| Staff order creation | Yes | Only with `customers.write`: by explicit save intent with a matching profile version, or by an [answer](orders.md#who-is-ordering-srcdomainorder-customerts-1176) (second name, new number, number moved) |
| Historical order entry | Yes | Only a second name (`customers.write`); contact stays in the order snapshot |
| Edit order | Yes, for somebody else than the order's customer | Only with `customers.write`: the [answers](orders.md#who-is-ordering-srcdomainorder-customerts-1176), a detail the customer has none of (not on a past order), and **Save to customer profile** |
| Change customer | No | No |
| Customer management | Yes | With the relevant permission |

- Automatic enrichment of an existing profile during staff order entry also needs `customers.write`.
- Every profile or note edit needs the current `version`; consent changes need the current `consentVersion` (`STALE_CONSENT` on mismatch).
- A new customer needs a phone number, email or Facebook profile. An edit cannot remove the last one, but a customer whose number moved to a new owner has none and can still be edited.
- A profile, note or merge refused as `STALE_VERSION` has the same `detail` as a settings conflict ([settings](settings-and-themes.md#conflicts)): the names of the changed fields, the person and the time, never a value. The client sends the `updatedAt` it loaded as `expectedUpdatedAt`, and for a merge `primaryUpdatedAt` and `duplicateUpdatedAt`; without it nobody is named. `contact` stands for phone, email and Facebook profile (#1118).
- An edit refused because another profile has the phone, email or Facebook profile (`409 CUSTOMER_IDENTITY_AMBIGUOUS`) names that profile in `detail.customerId` when it is one profile and the person has `customers.read`. The form then offers **Open profile**, as it does for a new customer (#921).
- PATCH keeps omitted fields, treats blank address strings as no change, and uses `null` to clear.
- Address components are filled together only when the saved address is empty. Explicit replacement through order intake needs a complete address; direct profile creation allows a partial one.
- The order's chosen fulfillment method controls pricing and capacity, not the saved preference.
- Audit entries list only fields whose stored value changed. Notes are stored in full only on the customer row (no note history).

## Merge (`mergeCustomers`)

- Needs `customers.identity.resolve` and a non-blank reason on both routes; self-merge rejected. The identity route also requires both profiles to have a valid mobile and the numbers to match in canonical form (`CONFLICT_REVIEW`, #770).
- Both reviewed profile versions are required (`VALIDATION_ERROR` if missing, `STALE_VERSION` if changed) and re-checked inside the transaction.
- One transaction reassigns orders and reviews, moves identity keys to the primary, and deletes the duplicate. Review content, moderation, replies, verification, and order links are preserved.
- `keepOtherName` is required on both routes when the duplicate's name is neither the primary's name nor one of its second names, else `422 VALIDATION_ERROR` (`keepOtherName: REQUIRED`). `true` adds it to the second names. The second names of both profiles stay either way.
- Primary keeps its defaults and consent; conflicting saved values need explicit confirmation. Notes: primary text, then the duplicate's under a `Merged Note` separator.
- Empty phone, email, and Facebook fields of the primary are filled from the duplicate; saved values are never overwritten.
- A merge never shortens a protection against anonymization (#714). The later active retention hold and the later unexpired contact confirmation are kept, each with its own metadata; the two can come from different profiles. So is the later day a profile was added, from which the data of a customer without an order is kept (#1224).
- A confirmation moves only with the contact it verified: the phone number for `WHATSAPP`, `SMS`, and `PHONE`, every contact of the duplicate for other channels. Otherwise the merge is refused (`CONFLICT_REVIEW`), and staff merge in the other direction, which keeps the confirmed profile.
- The removed profile's phone, email and numeric Facebook ID are claimed for the kept one, also when the removed profile had no claim to move (one saved before claims). What another profile holds a claim on stays theirs. So a later order with the old number still finds the customer (#921).
- Audit `customer.merged` records reason, actor, IDs, precedence, fields under review, retained consent, filled contact fields, which profile each kept protection came from, moved claim count, and the number of second names added. It holds no names, contact values, notes, or hold reasons.
- `KEEP_SEPARATE` saves the pair (see [Possible duplicates](#possible-duplicates-srcdomaincustomer-duplicatests-951)) and records its reason in `customer.identity_kept_separate`.

## Consent

- `marketingConsentStatus`: `NOT_CONSENTED`, `CONSENTED`, `REVOKED`; source `ORDER_FORM`, `ADMIN`, or `MANUAL`; actor and time recorded.
- Repeating the current decision keeps the original consent metadata.
- The tick in the reservation form is saved only for a new customer. For a saved one, or when staff first answered who is ordering, [the order's page](orders.md) tells staff, who ask and save it (#1499).

## One list for merge and anonymization (`src/domain/customer-records.ts`, #1194)

`CUSTOMER_RECORDS` says for every table about a customer what an anonymization and a merge do with it: private links of orders, orders, reviews, second names, kept-apart pairs, places in line, conversations, identity keys and candidate lists. A place in line has no customer: an anonymization deletes the places with the profile's number or a number it holds a claim on, and those linked to the customer's conversations (#1207), so that step runs before the identity keys are deleted ([waiting list](waiting-list.md)). Conversations ([inbox](inbox.md)) follow their contact: an anonymization deletes the contacts linked to the customer with their conversations, messages, read marks and order links. It also deletes a conversation that only the system suggested for one of the customer's numbers, when no other customer has that number. A conversation that staff unlinked is another person's and stays. A merge moves the contacts to the customer who stays. `anonymizeCustomer` and `mergeCustomers` run it in their transaction. A new table is added there and nowhere else. `tests/customer-records.test.ts` knows every table of the schema and fails for one that nobody has sorted, also when the table has no customer ID.

## Retention and anonymization

Settings → Customer data tells staff these periods as text (#1120). Customers are only erased when somebody starts it. What is deleted by itself is under [cleanup of old data](#cleanup-of-old-data-srcdomaindata-cleanupts-1194).

- Contact confirmation sets `contactConfirmationExpiresAt` to confirmation + 12 months. Renewal needs a previously verified channel (not `MIGRATION`).
- Confirmation notes and hold reasons are stored only on the profile. Their audit entries hold the channel and expiry, or the hold's end, never the free text (#771). Entries written before that keep it.
- **When the data ends** (`customerDataEnd` in `src/domain/customer-data-periods.ts`, #1224) is worked out each time and never stored. It is the latest of these days, and the data is kept through it, by the shop's date:

  | `because` | The last day |
  | --- | --- |
  | `ORDER` | 24 months after the day of the last order, however it ended. A cancelled or missed order counts by its planned day, and a refunded one by the day it was handed over, so archiving or refunding it later changes nothing |
  | `MESSAGE` | 24 months after the last customer message, reply or written-down call in a conversation linked to the customer, when it is later than the last order (#1201). A note does not count |
  | `ADDED` | 24 months after the profile was added, when there is no order and no message |
  | `CONTACT` | The day the contact confirmation ends |
  | `HOLD` | The day staff chose |

  A shorter month ends on its last day: 24 months after 29 February is 28 February. While an order is open, or one of the customer's numbers has an active place in line ([waiting list](waiting-list.md)), there is no end.
- The profile and each row of the list answer `dataEnd: { on, because, from }`, or `null` without an end, only with `customers.retention.manage`. Personal data on the customer's page shows it as **Kept until**, with the reason.
- Retention eligible (`findRetentionEligibleCustomers`): the end is over, and the customer is not anonymized yet. The earliest end first, then customer ID (#731).
- `scripts/customer-retention.ts` runs `--dry-run` or `--apply` (with `--batch-limit`, default 100) manually; nothing schedules it. Both modes select the same customers, and each `--apply` continues with the next ones. A remote database needs production mode (#792).
- A retention hold lasts through the day staff chose, by the shop's date, also when the shop's time zone changes. Only the day of `retentionHoldUntil` counts, not the time saved with it (#1157).
- Anonymization is refused with `409` while a retention hold is active (`CUSTOMER_RETENTION_HOLD_ACTIVE`) or any order is open (`CUSTOMER_HAS_OPEN_ORDERS`), checked in the same transaction (#819). There is no override: release the hold, and complete or cancel the orders. The profile shows the reason in place of the button. A manual request does not wait for the 24 months or for a contact confirmation to expire.
- Anonymization (`anonymizeCustomer`): name → "Anonymized customer", mobile → `ANONYMIZED-…`, clears email, Facebook, address, preferences, notes, the confirmation note and the hold reason; revokes consent; deletes every second name and identity key; removes the customer from identity-review candidate lists; deletes the private links of their orders (#1217). Re-running is a no-op. Order snapshots are not changed, but the profile no longer shows the address from them (`anonymized: true`).
- The same transaction clears the name, contact and name-consent note of the customer's reviews in every status, and makes them anonymous (#818). It covers reviews linked to the customer, and reviews without a customer linked to one of their orders. A review without either, whose contact is theirs (also a shared one, or the number of their order), loses only the contact (#1216). Rating, text, reply, product and moderation stay. Staff must check review text that names someone. Audit `customer.anonymized` records only how many reviews were changed, including those that lose only the contact. The profile's `erasableReviewCount` counts the reviews that lose their name, so the audit number can be higher.
- Staff see it as "erase personal data". After it, a toast says that it is done, and the profile says so in place of the action (#908).

## Cleanup of old data (`src/domain/data-cleanup.ts`, #1194)

`cleanUpOldData` deletes what is too old ([ADR-0025](../decisions/0025-storage-times-for-messages-and-waiting-list.md)). Nothing schedules it: it runs each time the [dashboard](reports-and-dashboard.md#dashboard-getdashboard-get-apiadmindashboard) loads its figures, when staff open the [waiting list](waiting-list.md) or the [inbox](inbox.md), and in `scripts/customer-retention.ts`.

| What | Too old | Built in |
| --- | --- | --- |
| Request counts and the key of their day ([request limits](../architecture/system.md#request-limits)) | From the next day, by the shop's date | #1194 |
| Places in line ([waiting list](waiting-list.md)) | 7 days after they move to the Archive: after staff archived them, or after the day they waited for. A place without a day: the day after its harvest ends, if that is sooner | #1195, #1209 |
| Messages and notes ([inbox](inbox.md)) | 24 months after each one came, from the start of that day by the shop's date. A customer with an active hold keeps theirs. A conversation left without messages goes too, with the name and number the visitor typed | #1201 |
| Website chat counts (`chat_daily_counts`): how often each topic was asked on a day, and how often the answer helped | 15 months after their day | #1199 |
| Questions the website chat did not understand (`chat_unknown_questions`), without numbers, addresses and words that look like names | 30 days after the day they were first asked, however often they are asked again. A name typed in lowercase can stay, which is why they go so soon. Staff who teach the chat from one keep single words of it, never the question (#1206) ([chatbot](../design/inbox-chat-waiting-list/chatbot.md)) | #1199 |

- The deletion and one audit entry are one transaction, so a run that stops in the middle changes nothing and can be started again. The entry `data.cleaned_up` is by `system` and holds what started the run (`DASHBOARD`, `WAITING_LIST`, `INBOX` or `SCRIPT`) and the counts. A run that deletes nothing writes no entry. Completing or deleting a harvest deletes its places without a day in its own transaction, with the same entry and `SEASON_COMPLETED` or `HARVEST_DELETED` as the start ([waiting list](waiting-list.md#storage-and-personal-data)).
- A trial run (`dryRun`, or `--dry-run` in the script) only counts.
- A new kind of old data is one step in `STEPS`. The type check then asks for its words in the audit log (`audit-words.ts`) and in Settings (`customer-data.tsx`).

> Open question: legal retention periods for order-snapshot PII, backups, audit records, and accounting documents are not defined in code and need owner/legal confirmation.
