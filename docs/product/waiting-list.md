---
status: current
area: orders
code:
  - src/domain/waiting-list.ts
  - src/domain/waiting-list-values.ts
  - src/domain/inbox/waiting-link.ts
  - src/domain/inbox/views.ts
  - src/app/api/public/waiting-list
  - src/app/[locale]/_shop/use-reservation-steps.ts
  - src/app/[locale]/_shop/waiting-words.ts
  - src/app/[locale]/_looks/sato/wait-step.tsx
  - src/app/[locale]/_looks/sato/days.tsx
  - src/app/[locale]/_looks/sato/berry-card.tsx
  - src/app/[locale]/_looks/sato/berry-list.tsx
  - src/domain/chat/answer.ts
  - src/app/privacy-notice.tsx
  - src/app/api/admin/waiting-list
  - src/app/api/admin/orders/external/route.ts
  - src/app/admin/waiting-list
  - src/app/admin/dashboard/needs-you-now.tsx
  - src/app/admin/availability
last_verified: 2027-01-02
---

# Waiting list

People who want litres of a full day leave a name and a number, and staff write to them when litres come free (#1195). Customers join from a full day in the shop (#1196), or from the website chat's "Tell me if Friday frees up" (#1200). While a berry has nothing free, or its harvest has not started, they can also wait without a day, for any new day of that harvest (#1209). Staff work through it at Orders, Waiting list, and are told when litres come free for somebody in line (#1197). A place can be [linked to a conversation](#the-conversation-of-the-same-person-1207), where staff then ask and make the order (#1207). The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/README.md).

## In the shop (#1196)

Settings, Storefront, Pages has the tick **Waiting list** (`shops.waiting_list_visible`, off by default; only `true` turns it on). Turning it off shows a note of what else changes. While it is off the shop offers nothing and the public route answers `NOT_AVAILABLE`; staff still see everybody and add people who call.

Every look except `classic` offers it, through the shared reservation (`_shop/use-reservation-steps.ts`, words in `_shop/waiting-words.ts`). A paused shop and a finished season show no reservation, so no offer, and the server refuses them too (`SHOP_PAUSED`, `DATE_CLOSED`).

| Where | What the customer sees |
|---|---|
| Day step, a day that can be waited for | It takes orders and has fewer litres than the wish: "full" or "only 8 l". With the tick on it can be pressed, without `aria-disabled`, and keeps the chosen day. Under the days: why, and "Tell me if Friday 6 Aug frees up". A day that staff closed, or with 0 litres, says "Closed" and offers nothing (#1521). With the tick off the days are as before |
| The website chat (#1200) | A question about one berry and a day that is not free answers "Nothing is free on Friday", with "Tell me if Friday frees up" for that day and the berry's main size. Only while the tick is on and the shop is not paused, for one clear berry, and never when a smaller bucket fits. Its link `/reserve?product=&package=&wait=DATE` opens the form; when the day is free again, marked sold out by staff or past, the day step opens instead. Back goes to the days |
| A berry whose every day is full | On the home page card and step 1, "Tell me when a day frees up" opens its days, when one can be waited for. The link's berry is kept (`waitFor` in the setup); `classic` keeps its sold-out notice |
| The form | "This is not a reservation yet", name and phone with the reservation's checks and messages (a landline is accepted). When no day takes even one 10 l bucket it asks "How many buckets?" (1 to 100); other sizes are always 1. Its own idempotency key, kept for "Send again" |
| Sent | "Your request has been sent", the wish, what happens next, and that one number waits for at most 5 days and a sixth is not added, the same for everybody |
| Refusals | `DAY_HAS_ROOM`: back to the days with that day chosen and "Good news". `DATE_CLOSED`, `SAME_DAY_CUTOFF`: back to the days with the usual note. `429`: the shop's number first. `NOT_AVAILABLE`, `SHOP_PAUSED`, no answer and others: a note. Name and number are always kept |

The deletion time is said as "7 days after the day you wanted, or soon after", because the cleanup runs when staff next open the dashboard or the list. The privacy notice has a part "Waiting list", and "When you open a page" says what the request counts of the public forms keep. The owner accepted these words, and those of #1209, on 31 December 2026.

### Without a day (#1209)

"Tell me when there are new days", or "Tell me when the harvest starts" before its first day while the harvest is not full already (#1475), shows while the tick is on, the shop is not paused, and **no size** of the berry fits any day (`newDaysOffer`). It needs one harvest that goes on or comes next (`newDayWindow`): none that is paused, and none that overlaps another, because a request belongs to one harvest and never moves. A berry without any harvest uses its own sale dates while shared seasons are not enforced.

| Where | What the customer sees |
|---|---|
| Home page card and step 1 | An outlined button. When a full day can be waited for too, the link "Tell me when a day frees up" stays below it |
| The website chat | The same button in answers about one clear berry, the season and the days. A day the customer named that can be waited for wins. The link has `wait=new` |
| The form | "Any new day" in place of the day, and "If we have enough berries for you, we may suggest a day". It promises no message |
| Sent | The wish, that nothing is reserved, and the limit: a request without a date also counts as one of the 5 places. The button leads to other berries |
| Refusals | `DAY_HAS_ROOM`, when any size fits a day now: the free days, with "Good news: there are free days now" and what was typed kept; the sizes are open when the asked one does not fit. `DATE_CLOSED`, when the harvest is no longer the one the page showed: "You cannot join the waiting list right now", without a send button |

The form says that name and number are deleted when the berry's season ends or 7 days after the place is archived, whichever comes first, or soon after.

## Who sees it

| Permission | Gives | Default |
|---|---|---|
| `waiting_list.read` | The list, with names and numbers | Admin, Manager, Staff |
| `waiting_list.write` | Add a person, mark who was asked, archive, put back, delete; close a place with an order | Admin, Manager, Staff |

Content creators get neither. The conversation of a place shows only with `inbox.read`. The saved customer with the same number shows only with `customers.read`. On a computer the menu item is a shortcut under Orders, so somebody without `orders.read` has none there and opens the list by its address. On a phone, whose menu leaves out Orders, Waiting list is an item of its own under Menu for everybody with `waiting_list.read`, with the number under To contact (#1211). "Make the order" needs `orders.create` too.

## A place in line

One place holds the berry, the size, the quantity, the day, a name, a number and the language. It has no customer: "saved customer" is worked out from the number when it is read. The number is saved as orders save it, so one number typed in any way is one person.

- **Full** is decided on the server, by the rules of an order without "Take this order anyway". The day takes orders and has a plan, and fewer litres are left than the person wants. A closed day, a day marked sold out by hand, for customers also a day with 0 litres (#1521), a past day and today after the cutoff are refused (`DATE_CLOSED`, `SAME_DAY_CUTOFF`). A day with enough litres is refused with `DAY_HAS_ROOM`, because the person can reserve at once.
- A customer gets the rules of the website: the shop must not be paused (`SHOP_PAUSED`) and the berry must be on the reservation page (`NOT_AVAILABLE`). Staff get the rules of an order they type in, so they can add somebody while the shop is paused or for a berry that only staff sell.
- One number has at most 5 places at once. A place without a day counts too. Only places that are not archived and whose day, or harvest, has not passed count.
- The same number, berry and day again changes the first place: the size, quantity, name and language. It keeps its turn and its question.
- **Without a day** (#1209) the place keeps its harvest in `harvest_id`, or, for a berry without a harvest, the last sale date in `waits_through`. It never moves to a later harvest. One number has one such place per berry and harvest. SQLite cannot check that with a unique index, because it treats empty days as different, so `savePlace` and Put back check it inside their transaction. Only the shop makes these places: staff add people for a day.
- The price is always today's.

### When staff change the litres of a size (#1369)

- The place keeps what the person asked for in `requested_ml` (migration 0084). A place from before that has none, and counts as asking for the size as it is now.
- **Who fits** and the bell use the size as it is now, because that is what can be sold. A changed size rings [the bell](#when-litres-come-free) when somebody in line can get a day: after a smaller size they fit themselves, after a larger one the person ahead may no longer fit.
- The preview says "Asked for 20 L. This size is now 8 L." New order from the place says it too. Only a 10 l size can be ordered in a number, so a place for several of a size that is not 10 l any more fills in one, and the note says to choose another size or agree on it with the person.
- The shop's form sends the litres it showed (`shownVolumeMl`). When the size has others, nothing is saved (`PACKAGE_CHANGED`): the form says so with the reservation form's words, shows the new size, and the person sends again. This is answered before the place is looked for, so it tells nothing about who waits. A page opened before this change sends none and is saved as before.

## First in line

Nothing about the line is saved. It is worked out each time the list is read, per berry and day, with the litres free at that moment:

1. A person who was asked for this day keeps the offer, and their litres are taken first.
2. Then those who were not asked, oldest first. Somebody who was offered another day keeps their turn here.
3. Then those who did not answer.

The litres are read with the first size in the line that is still sold, so taking a size out of use closes no line. Walking the line, a person fits when their litres fit in what is left, and takes them. A person who wants more is passed over, and each person after them who fits carries `passedOver`, so the screen can say "Timo is before her but wants 20 L". Freed litres are never held: anybody can reserve them in the shop meanwhile.

People who wait without a day come after everybody who wants exactly that day (#1209). Each gets the first day of their harvest that takes a customer's order and still has their whole amount left; an amount is never split over days. That day is `suggestedDate`. It is worked out on reading like the rest, so it can change, and it holds nothing.

| View | Who |
|---|---|
| To contact | Fits now, and nobody has asked |
| Contacted | Was asked or did not answer. Somebody offered another day comes back to To contact when their own day fits |
| Waiting | The rest |
| Archive | Archived, closed with an order, or the day has passed |

## What staff do

`PATCH /api/admin/waiting-list/{id}` takes one action and `expectedVersion`: `ASKED` (with `via`: `TEXT`, `WHATSAPP` or `PHONE`, and `otherDay`), `NO_ANSWER`, `KEEP_WAITING`, `ARCHIVE` and `PUT_BACK`. Putting back checks the 5 days, the one place per number, berry and day (`WAITING_PLACE_TAKEN`), and that the day has not passed. A place that ended with an order cannot be put back.

`POST /api/admin/orders/external` takes `waitingEntry {id, expectedVersion}` and needs `waiting_list.write` too. The place closes with the order in one transaction, also when the order is for another day. When the place changed meanwhile, or the question who orders (#1176) is not answered, no order is saved and the place stays open.

### When the customer reserves the berries themselves (#1414)

`closePlacesOfOwnOrder` runs inside the transaction of every order from the reservation page and the website chat:

| The customer's own order has | What happens |
|---|---|
| The same number, berry and day, and at least the litres they wait for | The place closes with the order (`orderId`), and the audit log says `waiting_list.reserved_by_customer` |
| The same number and berry, at least the litres, and they wait for any new day of the harvest the order is in | The same |
| The same number and berry, but another day or fewer litres | The place stays open |
| Another berry or another number | Nothing |

On an open place staff with `orders.read` see every order still to come of the same number and berry, whoever made it: "Anna also ordered 5 L for Sat 7 Aug" (`alsoOrdered`). A cancelled order does not open the place again; the customer can join again. A [test order](orders.md#test-orders) never closes a place and is not shown on one. The customer's answer never says that the number was waiting.

`DELETE /api/admin/waiting-list/{id}` with `expectedVersion` and a reason deletes a place in the Archive at once ("Delete now"). The audit entry keeps the reason.

## The screen

`/admin/waiting-list`, shortcut "Waiting list" under Orders with the number under To contact (`waitingListToContactCount` in the [navigation counts](reports-and-dashboard.md#navigation-counts-get-apiadminnavigation-summary)). The four views are tabs; a search finds a name or four digits of a number, and a filter takes the berry. Opening the list starts the [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194), as the dashboard does (`WAITING_LIST`).

| View | Buttons in the preview |
|---|---|
| To contact | Write, Make the order, Archive |
| Contacted | Make the order, then No answer, or Keep waiting after No answer or an answer in the chat; Archive |
| Waiting | Offer another day (not without a day: a day that fits moves them to To contact), Archive |
| Archive | Put back (not after an order), Delete now |

Somebody who waits without a day has "Any new day" as the day, and "Suggested day" when one fits. The list, its date filter, Write, Make the order, the bell, the dashboard and Availability all use the suggested day.

- The preview shows litres wanted, free now and the place in line, one note for the state, who is before but wants more, [their other orders](#when-the-customer-reserves-the-berries-themselves-1414) of the berry, and the request. A day that cannot be asked for says why (`dayClosedBecause`: sold out by hand, closed, or the berry or size not sold).
- **Write** and **Offer another day** open a ready message in the person's language (`waitingMessage`). Offer another day names up to three days in the next two weeks that have enough litres now (`GET .../{id}/other-days`), and says the wanted day is still full only when it takes orders and has too few litres. Somebody with a linked chat can be [asked there](#asking-in-the-chat-1207). Pressing Text message or WhatsApp opens the app and saves `ASKED` in the same click, with Undo (`KEEP_WAITING`) for somebody not contacted before; for anybody else Undo would also take back the first question, so there is none. The link opens also when the save fails; the preview then says so. "Copy the message" saves nothing.
- **A landline** (a Finnish number that is no mobile, `isLandline`) gets neither a text message nor WhatsApp, so Write and Offer another day have **Call** and **Mark as asked by phone** (#1211). Call only opens the phone and saves nothing, because nobody may answer; the second button saves `ASKED` with `via: PHONE`, with the same Undo. The words to say stand in the dialog. A number of another country never counts as a landline, because it does not show it.
- **More** has "Mark as asked by phone, by text message, by WhatsApp" for every number (somebody already asked keeps what they were asked about), Keep waiting, Copy phone number, and the Archive steps.
- Two hours after a question without an answer, the note says: "Two hours have passed. Press “No answer”, then write to the next in line." Nothing runs by itself (`noAnswerDue`, worked out on reading).
- **Make the order** opens New order with `?waiting=ID` ([orders](orders.md)). Saving it closes the place, and links the order to the place's [conversation](#one-order-for-both-1207).
- **Archive** has Undo (Put back). Put back shows only for a place staff archived, without an order, whose day has not passed. **Delete now** asks for a reason and warns not to write names or numbers in it.

## The conversation of the same person (#1207)

A place has at most one conversation, in `conversation_id`. `src/domain/inbox/waiting-link.ts` is the only file that knows both; the list works without the inbox ([ADR-0024](../decisions/0024-waiting-list-and-inbox-linked-by-person.md)).

| What happens | Link |
|---|---|
| A customer joins from the shop in the browser of their own chat, **with the same number**, and the place is new | By itself |
| The same browser, another number: a shared computer | None, and no suggestion |
| Staff press "Add to waiting list" in a conversation | At once, also with another number |
| Only the number is the same | A suggestion. Staff press **Same person** or **Somebody else** |

- **The shop's form never tells anything.** The server reads the chat's cookie; the page sends no conversation. The answer is the same with a working key, an old one, an ended chat, a blocked visitor, another number and no cookie, and only the first links. A lookup that fails links nothing and never stops the request.
- **A place that was there before is never linked by the form.** Otherwise somebody who types another person's number in a chat and in the form could turn that person's messages to themselves.
- **Somebody else** and **Unlink** are remembered for that place and that conversation (`waiting_list_refused_links`), so nobody is asked again; another conversation with the number is still suggested. Both have Undo for 10 seconds (`UNDO_LINK`): only the person's own last answer, and only while nobody changed the place since (`NOTHING_TO_UNDO`).
- `LINK` and `REFUSE_LINK` need the same number on both sides, an open place without a link (`WAITING_PLACE_LINKED` otherwise) and a visitor who is not blocked.
- **In the preview**, "Conversation" stands above Request: Waits for your reply, Answered, Later or Closed, with **Open conversation**, or the suggestion. The part is left out when there is neither. In the inbox the place stands [beside the conversation](inbox.md#the-waiting-list-beside-a-conversation-1207).
- **Rights.** Seeing it needs `inbox.read`; a suggestion also needs `customers.read`, because it says that the number is known. Changing needs `waiting_list.write` and `inbox.reply`, and an answer to a suggestion `customers.read` too, checked before anything is looked up.

### Asking in the chat (#1207)

Write and Offer another day, here and in the inbox, have **Send in the chat** as the main button when the place is linked and the person has `inbox.reply`. Text message and WhatsApp stay beside it, or Call for a landline.

- **The message and "asked" are saved together or not at all** (`askInChat`): `asked_via = CHAT` and `asked_message_id`. The place must be open, unchanged and linked to that conversation. The same key again sends and changes nothing. There is no Undo, because the customer may have read it; asking another way later forgets the message.
- **A newer message stops it**, from a colleague *or the customer* (`CONVERSATION_MOVED_ON`), and the text stays. A plain reply stops only for a colleague.
- **A question that waits is read first.** While the customer waits for an answer, the list's main button is **Open conversation**, because a reply would take their question out of Needs reply unread. In the inbox it is on the screen already.
- **Nobody is asked where they could not answer.** When messages to staff are off (`CHAT_OFF`), the customer ended the chat, it is older than 30 days, or they are blocked, the dialog says so and offers the other two. The server checks again when staff press Send. Whether the waiting list itself is on in the shop does not matter.
- **Afterwards** the place says "Asked at 14.10, in the chat", with "Not seen yet" or "Seen", and "Has answered" once the customer wrote after the question. That wins over the two hours. Somebody without `inbox.read` sees only that they were asked in the chat, and is told to ask a colleague.

### One order for both (#1207)

New order opened from a linked place closes the place and links the order in one transaction, and one reply waits in the conversation, as for [any order from there](inbox.md#orders-in-a-conversation-1204). The server finds the conversation from the place; `conversation=ID` in the address only says where Cancel goes. The place says who orders: the conversation's saved customer is filled in only when the place's number and name are theirs. When the link changed meanwhile, no order is saved (`STALE_VERSION`). Without `inbox.reply` the order closes the place, and nothing is linked or promised.

## When litres come free

The people under To contact are the same everywhere: the menu number, the dashboard rows and the alert all use `waitingToContact`.

- **The bell.** Inside the transaction that frees litres (an order cancelled, declined, rejected or a no-show; an order moved to another day or deleted; a day's litres raised, a day reopened or a plan applied; a harvest activated that has free days; litres planned with Sell again or with a berry added to an active season, #1401; the litres of a size changed, #1369), `noteFreedLitres` adds the notification `WAITING_LIST_FREE` when somebody on that berry and day is to be contacted now: "2 people on the waiting list can get bilberry for Fri 6 Aug." It holds no name or number. Its event key is made from the people, so the same people ring once however often the litres change; somebody new to contact rings again. Only people with `waiting_list.read` see it ([notifications](notifications-and-automation.md)).
- **The dashboard.** Needs you now starts with one row per person to contact, "Free on 6 Aug" (or today, tomorrow), with Where "Waiting list", the name, the berries and **Write** (or **Open** without `waiting_list.write`), which opens the place. Somebody who also waits for an answer in the linked conversation has only the inbox's row, "Wrote, and berries are free" (#1207), or "Answer not seen" or "Waiting over 2 hours" with ", and berries are free". The rows need `waiting_list.read` only ([dashboard](reports-and-dashboard.md)).
- **Availability.** A day with people waiting says "2 waiting" under its numbers, and on a phone "Waiting: 2 people, 30 L". The day panel has the line Waiting and **See who can get them** (to To contact, the main button) or **See who waits** (to Waiting) ([availability](availability.md)).
- **The message after a change.** After litres are saved or a day reopened in Availability, and after an order is cancelled or deleted on its page, the message adds "1 person who waits can get them" with **See who**, when somebody can. It asks `GET .../days` for that berry and day; without an answer the message stays as it was.
- **How many wait in all** (#1209). After a day is saved or reopened, or a plan applied, in Availability, the message first says "3 people are waiting": everybody in line for the berry, also those no day fits yet. On a phone the open day sheet repeats it, because the message stands behind the sheet.

## API

| Method and path | Permission | Purpose |
|---|---|---|
| `POST /api/public/waiting-list` | Public | Join. Answers `201 {received: true}`. `fulfillmentDate: null` waits for any new day and needs `waitWindow`, the harvest or sale dates the page showed (`newDays.window` of the public catalog); with a day, `waitWindow` is refused. `shownVolumeMl`, the litres of the whole wish as the page showed them, refuses a changed size with `409 PACKAGE_CHANGED` |
| `GET /api/admin/waiting-list?view&productId&date&q&page&pageSize` | `waiting_list.read` | The list, with counts per view for the whole shop. Starts the cleanup |
| `POST /api/admin/waiting-list` | `waiting_list.write`; with `conversationId` also `inbox.reply` | Add somebody who called or wrote, with `idempotencyKey` and `source`, or with `conversationId` in its place: then the source is Website |
| `GET /api/admin/waiting-list/{id}` | `waiting_list.read` | One place |
| `GET /api/admin/waiting-list/{id}/other-days` | `waiting_list.read` | Days in the next 14 with enough litres for the wish now, besides its own or suggested day; none for a place in the Archive. Without a day, only days of its harvest, with what the line leaves |
| `GET /api/admin/waiting-list/days?from&to&productId` | `waiting_list.read` | `days`: per berry and day with open places, `people`, `wantedMl`, `toContact` and `freeMl`; somebody without a day counts on their suggested day. `waiting`: everybody in line per berry (`productId`, `people`). At most 62 days |
| `PATCH /api/admin/waiting-list/{id}` | `waiting_list.write`; to link also `inbox.reply`, and `customers.read` for `LINK` and `REFUSE_LINK` | One action. `LINK` and `REFUSE_LINK` take `conversationId`; `UNLINK` and `UNDO_LINK` need none |
| `DELETE /api/admin/waiting-list/{id}` | `waiting_list.write` | Delete now, from the Archive |

The public route works only when `shops.waiting_list_visible` is on: the tick "Waiting list" in Settings ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196)). Staff use the list either way. The route refuses another website and a request without `Origin` (`403`), a body over 16 KB (`413`), and more than 5 sends an hour from one connection (`429`, [request limits](../architecture/system.md#request-limits)).

**Nobody can find out who waits.** The answer is the same for a new place, the same number again, a repeated key, another wish under a used key, and a sixth day. A sixth day and another wish under a used key are not saved. Staff get `409 TOO_MANY_PLACES` and `409 IDEMPOTENCY_CONFLICT` instead.

## Storage and personal data

- A place is deleted 7 days after it moves to the Archive: after staff archived it, or after the day it waited for, whichever is first ([ADR-0025](../decisions/0025-storage-times-for-messages-and-waiting-list.md)). The [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) does it. Until then a place past that day is never shown and cannot be changed.
- A place without a day (#1209, migration 0075) is deleted the day after its harvest's last day, or 7 days after staff archived it, whichever is first. Completing the harvest or its season, or deleting the harvest, deletes all its places without a day at once, also archived ones, in the same transaction (`forgetPlacesIn`). The audit entry `data.cleaned_up` then has `startedBy` `SEASON_COMPLETED` or `HARVEST_DELETED`. Staff see [how many people still wait](availability.md) before they complete (#1464).
- Erasing a customer deletes the places with the customer's number or a number the profile holds a claim on, and the places linked to their conversations (#1207). A linked place can have another number and be for somebody else, so the erase dialog says how many before the person confirms. Joining customers changes nothing, because a place has no customer.
- While one of a customer's numbers has an active place, that customer's data has no end ([customers](customers.md#retention-and-anonymization), #1201). An archived place, or one whose day has passed, does not count.
- `conversation_id` and `asked_message_id` are emptied when the conversation or message is deleted; the place stays (`src/domain/inbox/waiting-link.ts`). A row of `waiting_list_refused_links` (migration 0079) goes with its place or its conversation.
- A product or size that a place uses, also an archived one, cannot be deleted.
- Archiving a product keeps its places, but no day of it is free for anybody in line until it is brought back. Products says how many people still wait before it archives ([catalog](catalog-and-media.md#screens-adminproducts-952), #1504).
- Audit actions `waiting_list.created`, `.updated`, `.asked`, `.no_answer`, `.kept_waiting`, `.archived`, `.put_back`, `.ordered`, `.reserved_by_customer` (by `public`), `.linked`, `.unlinked`, `.link_refused`, `.refusal_undone` and `.deleted` (HIGH), under Orders and Personal data. A link that nobody pressed is by `system`. They hold IDs, the berry, the day, litres and how staff asked, never the name or the number. Without `waiting_list.read` their details are hidden.
