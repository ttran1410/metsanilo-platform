---
status: current
area: orders
code:
  - src/domain/waiting-list.ts
  - src/domain/waiting-list-values.ts
  - src/app/api/public/waiting-list
  - src/app/[locale]/_shop/use-reservation-steps.ts
  - src/app/[locale]/_shop/waiting-words.ts
  - src/app/[locale]/_looks/sato/wait-step.tsx
  - src/app/[locale]/_looks/sato/days.tsx
  - src/app/privacy-notice.tsx
  - src/app/api/admin/waiting-list
  - src/app/api/admin/orders/external/route.ts
  - src/app/admin/waiting-list
  - src/app/admin/dashboard/needs-you-now.tsx
  - src/app/admin/availability
last_verified: 2026-12-31
---

# Waiting list

People who want litres of a full day leave a name and a number, and staff write to them when litres come free (#1195). Customers join from a full day in the shop (#1196), or from the website chat's "Tell me if Friday frees up" (#1200). Staff work through it at Orders, Waiting list, and are told when litres come free for somebody in line (#1197). **Not built yet:** the link to the inbox ([#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207)). The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/README.md).

## In the shop (#1196)

Settings, Storefront, Pages has the tick **Waiting list** (`shops.waiting_list_visible`, off by default; only `true` turns it on). Turning it off shows a note of what else changes. While it is off the shop offers nothing and the public route answers `NOT_AVAILABLE`; staff still see everybody and add people who call.

Every look except `classic` offers it, through the shared reservation (`_shop/use-reservation-steps.ts`, words in `_shop/waiting-words.ts`). A paused shop and a finished season show no reservation, so no offer, and the server refuses them too (`SHOP_PAUSED`, `DATE_CLOSED`).

| Where | What the customer sees |
|---|---|
| Day step, a day that can be waited for | It takes orders, is not marked sold out (`markedSoldOut` in the public catalog) and has fewer litres than the wish: "full" or "only 8 l". With the tick on it can be pressed, without `aria-disabled`, and keeps the chosen day. Under the days: why, and "Tell me if Friday 6 Aug frees up". A day marked sold out still says "Full" and offers nothing. With the tick off the days are as before |
| The website chat (#1200) | A question about one berry and a day that is not free answers "Nothing is free on Friday", with "Tell me if Friday frees up" for that day and the berry's main size. Only while the tick is on and the shop is not paused, for one clear berry, and never when a smaller bucket fits. Its link `/reserve?product=&package=&wait=DATE` opens the form; when the day is free again, marked sold out by staff or past, the day step opens instead. Back goes to the days |
| A berry whose every day is full | On the home page card and step 1, "Tell me when a day frees up" opens its days, when one can be waited for. The link's berry is kept (`waitFor` in the setup); `classic` keeps its sold-out notice |
| The form | "This is not a reservation yet", name and phone with the reservation's checks and messages (a landline is accepted). When no day takes even one 10 l bucket it asks "How many buckets?" (1 to 100); other sizes are always 1. Its own idempotency key, kept for "Send again" |
| Sent | "Your request has been sent", the wish, what happens next, and that one number waits for at most 5 days and a sixth is not added, the same for everybody |
| Refusals | `DAY_HAS_ROOM`: back to the days with that day chosen and "Good news". `DATE_CLOSED`, `SAME_DAY_CUTOFF`: back to the days with the usual note. `429`: the shop's number first. `NOT_AVAILABLE`, `SHOP_PAUSED`, no answer and others: a note. Name and number are always kept |

The deletion time is said as "7 days after the day you wanted, or soon after", because the cleanup runs when staff next open the dashboard or the list. The privacy notice has a part "Waiting list", and "When you open a page" says what the request counts of the public forms keep. The owner must accept these words before the release.

## Who sees it

| Permission | Gives | Default |
|---|---|---|
| `waiting_list.read` | The list, with names and numbers | Admin, Manager, Staff |
| `waiting_list.write` | Add a person, mark who was asked, archive, put back, delete; close a place with an order | Admin, Manager, Staff |

Content creators get neither. The saved customer with the same number shows only with `customers.read`. The menu item is a shortcut under Orders, so somebody without `orders.read` has no menu item and opens the list only by its address. "Make the order" needs `orders.create` too.

## A place in line

One place holds the berry, the size, the quantity, the day, a name, a number and the language. It has no customer: "saved customer" is worked out from the number when it is read. The number is saved as orders save it, so one number typed in any way is one person.

- **Full** is decided on the server, by the rules of an order without "Take this order anyway". The day takes orders and has a plan, and fewer litres are left than the person wants. A closed day, a day marked sold out by hand, a past day and today after the cutoff are refused (`DATE_CLOSED`, `SAME_DAY_CUTOFF`). A day with enough litres is refused with `DAY_HAS_ROOM`, because the person can reserve at once.
- A customer gets the rules of the website: the shop must not be paused (`SHOP_PAUSED`) and the berry must be on the reservation page (`NOT_AVAILABLE`). Staff get the rules of an order they type in, so they can add somebody while the shop is paused or for a berry that only staff sell.
- One number waits for at most 5 days at once. Only places that are not archived and whose day has not passed count.
- The same number, berry and day again changes the first place: the size, quantity, name and language. It keeps its turn and its question.
- The price is always today's.

## First in line

Nothing about the line is saved. It is worked out each time the list is read, per berry and day, with the litres free at that moment:

1. A person who was asked for this day keeps the offer, and their litres are taken first.
2. Then those who were not asked, oldest first. Somebody who was offered another day keeps their turn here.
3. Then those who did not answer.

The litres are read with the first size in the line that is still sold, so taking a size out of use closes no line. Walking the line, a person fits when their litres fit in what is left, and takes them. A person who wants more is passed over, and each person after them who fits carries `passedOver`, so the screen can say "Timo is before her but wants 20 L". Freed litres are never held: anybody can reserve them in the shop meanwhile. A place for "any new day" ([#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209)) comes after every exact day and never fits until #1209 is built.

| View | Who |
|---|---|
| To contact | Fits now, and nobody has asked |
| Contacted | Was asked or did not answer. Somebody offered another day comes back to To contact when their own day fits |
| Waiting | The rest |
| Archive | Archived, closed with an order, or the day has passed |

## What staff do

`PATCH /api/admin/waiting-list/{id}` takes one action and `expectedVersion`: `ASKED` (with `via`: `TEXT`, `WHATSAPP` or `PHONE`, and `otherDay`), `NO_ANSWER`, `KEEP_WAITING`, `ARCHIVE` and `PUT_BACK`. Putting back checks the 5 days, the one place per number, berry and day (`WAITING_PLACE_TAKEN`), and that the day has not passed. A place that ended with an order cannot be put back.

`POST /api/admin/orders/external` takes `waitingEntry {id, expectedVersion}` and needs `waiting_list.write` too. The place closes with the order in one transaction, also when the order is for another day. When the place changed meanwhile, or the question who orders (#1176) is not answered, no order is saved and the place stays open.

`DELETE /api/admin/waiting-list/{id}` with `expectedVersion` and a reason deletes a place in the Archive at once ("Delete now"). The audit entry keeps the reason.

## The screen

`/admin/waiting-list`, shortcut "Waiting list" under Orders with the number under To contact (`waitingListToContactCount` in the [navigation counts](reports-and-dashboard.md#navigation-counts-get-apiadminnavigation-summary)). The four views are tabs; a search finds a name or four digits of a number, and a filter takes the berry. Opening the list starts the [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194), as the dashboard does (`WAITING_LIST`).

| View | Buttons in the preview |
|---|---|
| To contact | Write, Make the order, Archive |
| Contacted | Make the order, then No answer, or Keep waiting after No answer; Archive |
| Waiting | Offer another day, Archive |
| Archive | Put back (not after an order), Delete now |

- The preview shows litres wanted, free now and the place in line, one note for the state, who is before but wants more, and the request. A day that cannot be asked for says why (`dayClosedBecause`: sold out by hand, closed, or the berry or size not sold).
- **Write** and **Offer another day** open a ready message in the person's language (`waitingMessage`). Offer another day names up to three days in the next two weeks that have enough litres now (`GET .../{id}/other-days`), and says the wanted day is still full only when it takes orders and has too few litres. Pressing Text message or WhatsApp opens the app and saves `ASKED` in the same click, with Undo (`KEEP_WAITING`) for somebody not contacted before; for anybody else Undo would also take back the first question, so there is none. The link opens also when the save fails; the preview then says so. "Copy the message" saves nothing.
- **More** has "Mark as asked by phone, by text message, by WhatsApp" for every number (somebody already asked keeps what they were asked about), Keep waiting, Copy phone number, and the Archive steps.
- Two hours after a question without an answer, the note says: "Two hours have passed. Press “No answer”, then write to the next in line." Nothing runs by itself (`noAnswerDue`, worked out on reading).
- **Make the order** opens New order with `?waiting=ID` ([orders](orders.md)). Saving it closes the place.
- **Archive** has Undo (Put back). Put back shows only for a place staff archived, without an order, whose day has not passed. **Delete now** asks for a reason and warns not to write names or numbers in it.

## When litres come free

The people under To contact are the same everywhere: the menu number, the dashboard rows and the alert all use `waitingToContact`.

- **The bell.** Inside the transaction that frees litres (an order cancelled, declined, rejected or a no-show; an order moved to another day or deleted; a day's litres raised, a day reopened or a plan applied), `noteFreedLitres` adds the notification `WAITING_LIST_FREE` when somebody on that berry and day is to be contacted now: "2 people on the waiting list can get bilberry for Fri 6 Aug." It holds no name or number. Its event key is made from the people, so the same people ring once however often the litres change; somebody new to contact rings again. Only people with `waiting_list.read` see it ([notifications](notifications-and-automation.md)).
- **The dashboard.** Needs you now starts with one row per person to contact, "Free on 6 Aug" (or today, tomorrow), with Where "Waiting list", the name, the berries and **Write** (or **Open** without `waiting_list.write`), which opens the place. The rows need `waiting_list.read` only ([dashboard](reports-and-dashboard.md)).
- **Availability.** A day with people waiting says "2 waiting" under its numbers, and on a phone "Waiting: 2 people, 30 L". The day panel has the line Waiting and **See who can get them** (to To contact, the main button) or **See who waits** (to Waiting) ([availability](availability.md)).
- **The message after a change.** After litres are saved or a day reopened in Availability, and after an order is cancelled or deleted on its page, the message adds "1 person who waits can get them" with **See who**, when somebody can. It asks `GET .../days` for that berry and day; without an answer the message stays as it was.

## API

| Method and path | Permission | Purpose |
|---|---|---|
| `POST /api/public/waiting-list` | Public | Join. Answers `201 {received: true}` |
| `GET /api/admin/waiting-list?view&productId&date&q&page&pageSize` | `waiting_list.read` | The list, with counts per view for the whole shop. Starts the cleanup |
| `POST /api/admin/waiting-list` | `waiting_list.write` | Add somebody who called or wrote, with `source` and `idempotencyKey` |
| `GET /api/admin/waiting-list/{id}` | `waiting_list.read` | One place |
| `GET /api/admin/waiting-list/{id}/other-days` | `waiting_list.read` | Days in the next 14 with enough litres for the wish now, besides its own day; none for a place in the Archive |
| `GET /api/admin/waiting-list/days?from&to&productId` | `waiting_list.read` | Per berry and day with open places: `people`, `wantedMl`, `toContact` and `freeMl`. At most 62 days |
| `PATCH /api/admin/waiting-list/{id}` | `waiting_list.write` | One action |
| `DELETE /api/admin/waiting-list/{id}` | `waiting_list.write` | Delete now, from the Archive |

The public route works only when `shops.waiting_list_visible` is on: the tick "Waiting list" in Settings ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196)). Staff use the list either way. The route refuses another website and a request without `Origin` (`403`), a body over 16 KB (`413`), and more than 5 sends an hour from one connection (`429`, [request limits](../architecture/system.md#request-limits)).

**Nobody can find out who waits.** The answer is the same for a new place, the same number again, a repeated key, another wish under a used key, and a sixth day. A sixth day and another wish under a used key are not saved. Staff get `409 TOO_MANY_PLACES` and `409 IDEMPOTENCY_CONFLICT` instead.

## Storage and personal data

- A place is deleted 7 days after it moves to the Archive: after staff archived it, or after the day it waited for, whichever is first ([ADR-0025](../decisions/0025-storage-times-for-messages-and-waiting-list.md)). The [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) does it. Until then a place past that day is never shown and cannot be changed.
- Erasing a customer deletes the places with the customer's number or a number the profile holds a claim on. Joining customers changes nothing, because a place has no customer.
- While one of a customer's numbers has an active place, that customer's data has no end ([customers](customers.md#retention-and-anonymization), #1201). An archived place, or one whose day has passed, does not count.
- `conversation_id` and `asked_message_id` are emptied when the conversation or message is deleted; the place stays (`src/domain/inbox/waiting-link.ts`). Nothing sets them before #1207.
- A product or size that a place uses, also an archived one, cannot be deleted.
- Audit actions `waiting_list.created`, `.updated`, `.asked`, `.no_answer`, `.kept_waiting`, `.archived`, `.put_back`, `.ordered` and `.deleted` (HIGH), under Orders and Personal data. They hold IDs, the berry, the day, litres and how staff asked, never the name or the number. Without `waiting_list.read` their details are hidden.
