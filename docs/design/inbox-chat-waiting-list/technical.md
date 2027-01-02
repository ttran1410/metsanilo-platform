---
status: future
area: design
code:
  - src/db/schema.ts
  - src/lib/permissions.ts
  - src/domain/customer-identity.ts
  - src/domain/customers.ts
last_verified: 2027-01-01
---

# Technical design

Built for the waiting list, the website chat and the inbox. Approved by the owner on 30 December 2026. Start with [README.md](README.md).

The inbox is one new domain module with a small adapter per channel, inside the existing Next.js app and Turso database. Messenger and WhatsApp can share one Meta app, one signature check and most of one adapter, so the second channel is a small step. No new service or queue is needed; the website chat needs no timer and no files, and Messenger needs both.

**Built:** the waiting list, the website chat and the inbox. **Later, in a feature of its own:** everything about Messenger, WhatsApp, SMS, webhooks, files, providers and the timer. Those parts are kept here so that the first tables fit them, and nobody builds them now.

## Structure

| Path | Owns |
| --- | --- |
| `src/lib/channels/{whatsapp,messenger,sms,fake}.ts` | Check the signature, turn a provider’s data into our events, send, fetch a file |
| `src/domain/inbox/` | Conversations, messages, reply window, customer link, retention, transactions, audit |
| `src/app/api/webhooks/{whatsapp,messenger,sms}/route.ts` | Raw body in, `200` out. No session; the signature is the authorization |
| `src/app/api/admin/inbox/` | Staff API through `executeAdminRoute` |
| `src/app/api/cron/inbox/route.ts` | From Messenger on: repair and cleanup, protected by `CRON_SECRET` |
| `src/app/admin/inbox/` | The screen: list, conversation, customer panel |

`src/proxy.ts` matches only `/fi`, `/en`, `/admin` and `/api/admin`, so webhooks pass without a session. A test must fix that in place.

### Adapter contract

```typescript
type Channel = "WEB_CHAT" | "MESSENGER" | "WHATSAPP" | "SMS";

type ChannelEvent =
  | { kind: "message"; contact: ContactRef; message: ProviderMessage; sentBy: "CUSTOMER" | "PHONE_APP" | "META_INBOX" | "INBOX"; clientRef?: string }
  | { kind: "status"; providerMessageId: string; clientRef?: string; status: "SENT" | "DELIVERED" | "READ" | "FAILED"; errorCode?: string; at: string }
  | { kind: "reaction"; providerMessageId: string; emoji: string | null; at: string }
  | { kind: "edited" | "deleted"; providerMessageId: string; text?: string; at: string }
  | { kind: "contact_changed"; oldExternalId: string; newExternalId: string; phone?: string };

type ContactRef = { externalId?: string; phone?: string; displayName?: string };

type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; outcome: "REJECTED" | "UNKNOWN"; errorCode: string };

interface ChannelAdapter {
  verify(rawBody: string, request: Request): boolean;
  parse(rawBody: string): ChannelEvent[];
  send(input: OutgoingMessage): Promise<SendResult>;
  fetchMedia(providerMediaId: string): Promise<{ stream: ReadableStream; mimeType: string; sizeBytes?: number }>;
}
```

## Tables

IDs are text and times are ISO text, as in `src/db/schema.ts`. Every table has `shop_id`. Tables that staff edit have `version`.

**Built** ([#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201)): `channel_accounts` (without the three columns for a quiet channel), `channel_contacts`, `conversations`, `messages`, `conversation_orders` and `conversation_reads`; `inbox_watch` ([#1202](https://github.com/ttran1410/metsanilo-platform/issues/1202), migration 0073); `shops.chat_staff_enabled`, the switch for messages to staff ([#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205)). `channel` and `provider` have no CHECK, so Messenger can add values without rebuilding a table; the other fixed lists have one. `linked_by` says who decided the link last, so `system` means that nobody has checked it, and a contact that staff unlinked is told apart from one the system could not link. The rest comes with the issue that uses it: `message_attachments` and `webhook_events` with Messenger, `orders.entry_point` with #1210. What it does today: [inbox](../../product/inbox.md).

### `channel_accounts`

| Column | Type | Note |
| --- | --- | --- |
| `channel` | `WEB_CHAT, MESSENGER, WHATSAPP`, `SMS` |  |
| `provider` | OWN (website chat), `META, FAKE; a partner is added only if chosen` | `FAKE` is refused in production |
| `external_id` | text | Phone number ID, page ID or phone number |
| `display_name` | text |  |
| `status` | `CONNECTED`, `PAUSED`, `ERROR` |  |
| `last_event_at`, `last_error_code`, `last_error_at` | text, null | Drives the “channel is quiet” warning |

Unique: shop + channel + external ID. Keys stay in environment variables, never in this table.

### `channel_contacts`

| Column | Type | Note |
| --- | --- | --- |
| `channel_account_id` | reference |  |
| `external_id` | text, null | Hash of the website visitor’s key (emptied when they end the chat on their device), WhatsApp user ID, Messenger page-scoped ID, or the phone number for SMS |
| `phone` | text, null | Normalized with `normalizeMobile`. WhatsApp can leave it out |
| `display_name` | text, null | From the provider or typed by staff |
| `customer_id` | reference, null |  |
| `link_status` | `UNLINKED`, `SUGGESTED`, `LINKED` |  |
| `linked_by`, `linked_at` | text, null | A user ID, or `system` for an exact match |
| `blocked_at`, `blocked_by` | text, null |  |

Unique where not null: account + external ID. Account + phone is unique for WhatsApp and SMS only: on the website two people, or one person on two devices, may give the same number, and each has a conversation of their own.

### `conversations`

| Column | Type | Note |
| --- | --- | --- |
| `contact_id` | reference, unique | One lasting conversation per contact |
| `status` | `OPEN`, `SNOOZED`, `CLOSED` |  |
| `assigned_user_id` | reference, null |  |
| `waiting_since` | text, null | First unanswered customer message; null after a reply. This is “Needs reply” |
| `snoozed_until`, `closed_at`, `closed_by` | text, null |  |
| `last_inbound_at` | text, null | The reply window is counted from this, never stored |
| `last_message_at`, `last_message_id` | text | Sorting and preview; the text is not copied |

Indexes: shop + status + waiting since, and shop + status + last message.

### `messages`

| Column | Type | Note |
| --- | --- | --- |
| `conversation_id`, `channel_account_id` | reference |  |
| `direction` | `IN`, `OUT`, `INTERNAL` |  |
| `type` | `TEXT`, `IMAGE`, `AUDIO`, `VIDEO`, `DOCUMENT`, `STICKER`, `LOCATION`, `CONTACT`, `NOTE`, `CALL`, BOT_SUMMARY, `UNSUPPORTED` |  |
| `body` | text, null | Up to 4,000 characters |
| `meta_json` | text, null | Location, contact card, reactions. Validated with Zod. **Built:** what the customer asked the bot, on their first message: `{ asked: [{ question, topic }], madeCustomer }`, with the ID of the customer that the message made, and on a call that was sent as a text message: `{ via: "TEXT" }` (#1205) |
| `reply_to_message_id` | text, null |  |
| `provider_message_id` | text, null |  |
| `idempotency_key` | text, null | From the client, for sending |
| `sent_via` | `INBOX`, `PHONE_APP`, `META_INBOX`, null |  |
| `actor` | text, null | Real user ID; null for the phone app |
| `status` | `RECEIVED`, `SENDING`, `SENT`, `DELIVERED`, `READ`, `FAILED`, `UNKNOWN` |  |
| `error_code` | text, null |  |
| `sent_at`, `created_at`, `edited_at`, `deleted_at` | text | `sent_at` is the provider’s time and gives the order |

Unique: account + provider message ID, and shop + idempotency key. Index: conversation + sent at + ID.

### Smaller tables

| Table | Main columns | Unique |
| --- | --- | --- |
| `message_attachments` | message, `mime_type`, `file_name`, `size_bytes`, `storage_path`, `provider_media_id`, `status` (`PENDING`, `STORED`, `FAILED`, `TOO_LARGE`, `REMOVED`), `attempts` | Message + provider media ID |
| `conversation_orders` | conversation, order, `linked_by`, `created_at` | Conversation + order |
| conversation_reads | shop, conversation, user, last_read_message_id, read_at; deleted with the conversation or the user | Conversation + user |
| `webhook_events` | account, `payload_json`, `status` (`PENDING`, `DONE`, `FAILED`), `attempts`, `received_at`, `processed_at` | Account + hash of the raw body |
| inbox_watch | shop, date in Finland, user, created_at; who watches the chat that day. No row means nobody | Shop + date |

All of it is new tables, and one new column on orders that can be empty (entry_point, for orders made in the chat), so the live code keeps working during the release. `outbox_jobs` stays unused; open question Q3 is still separate.

### The waiting list and the link

The waiting list and the inbox each keep their own tables. The link is three columns, and no table holds a copy. **Built** ([#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207)): the link, asking in the chat, and one order for both.

| Table | New | Meaning |
| --- | --- | --- |
| `waiting_list_entries` | `conversation_id`, can be empty | The conversation of the same person. Emptied if the conversation is deleted |
| `waiting_list_entries` | `asked_via`, can be empty | `CHAT`, `TEXT`, `WHATSAPP` or `PHONE` |
| `waiting_list_entries` | `asked_message_id`, can be empty | The message in the chat, so “seen” and “not seen” can be shown |
| `waiting_list_refused_links` | place, conversation, `refused_by`, `created_at` | “Somebody else” and Unlink (migration 0079), so nobody is asked again. A row goes with its place or its conversation |
| `conversation_orders` | No change | Already links an order to a conversation |
| `request_limits` | Used by both | **Built** ([#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194)): [request limits](../../architecture/system.md#request-limits). The random key of each day is in `request_limit_keys` |
| waiting_list_entries | asked_other_day, archived_at | Whether staff offered another day, and when the record was archived. A passed day is worked out from the date, never saved. The day of the order is read from the order |

- “Same number” is worked out when a screen opens, with an index on shop and phone number. It is not saved.
- The place in line, “Write now” and the grey lines are also worked out, never saved.
- Both plans save phone numbers with one shared function. #1157 changes that function, so it goes first.

### `waiting_list_entries`

**Built** ([#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195), migration 0065), with `updated_at` and the switch `shops.waiting_list_visible`. What it does today: [waiting list](../../product/waiting-list.md).

| Column | Note |
| --- | --- |
| `shop_id`, `product_id`, `package_id`, `quantity` | What they want. Who fits is worked out from these, in the size as it is now |
| `requested_ml` | The litres they asked for (#1369, migration 0084). Empty for a place from before it |
| `fulfillment_date` | Empty only for "any new day" |
| `harvest_id`, `waits_through` | Only without a day (#1209, migration 0075): the harvest it waits in, or the last sale date of a berry without a harvest |
| `name`, `phone`, `language` | The number is normalized with the shared function. There is no `customer_id`: "Saved customer" is worked out from the number |
| `asked_at`, `no_answer_at`, `asked_via`, `asked_other_day`, `asked_message_id` | The last question to this person |
| `archived_at`, `order_id` | Closed, with or without an order |
| `conversation_id` | Set only for the same person: a new place from the same browser with the same number, or staff say so |
| `source`, `created_by`, `created_at`, `idempotency_key`, `version` | `created_by` is empty for a customer |

Unique: shop + idempotency key, and one active place for shop + number + product + day. At most 5 active places for one number.

- SQLite treats empty values as different, so the unique index on number + product + day, where `archived_at` is empty, does not stop two open places for "any new day". **Built in [#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209):** the code checks it inside the transaction that saves, one place per number, berry and harvest.
- **Built in [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196):** the shop's form gets the same `201` for a sixth day, and nothing is saved, so nobody learns who waits. After sending, everybody sees the same text: one number can wait for at most 5 days, and a sixth is not added.
- **Built in [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196):** the server takes a day as full when it takes orders and has fewer litres than wanted, and refuses a day marked sold out by hand. The public catalog has `markedSoldOut` beside `soldOut`, so the shop offers the waiting list only on days the server takes.

## Logic

One function per event changes a conversation, always inside a transaction. The screen never sets these fields by itself.

| Event | waiting_since | status | assigned_user_id | Also |
| --- | --- | --- | --- | --- |
| Customer message | Set if empty | OPEN; snoozed_until cleared | Kept | last_inbound_at moves |
| Reply from the inbox | Cleared | OPEN | Set to the sender if empty | Audit |
| Reply from the phone app or Meta’s inbox | Cleared | OPEN | Kept | sent_via says where |
| Reply that ends as FAILED | Put back, if no later reply went out | OPEN | Kept | Error shown on the message |
| Note | Kept | Kept | Kept | direction is INTERNAL |
| Phone call written down | Cleared | OPEN | Set to the person if empty | direction is INTERNAL. It counts as an answer |
| Reaction, edit, deletion | Kept | Kept | Kept | Message updated |
| Set for later | Cleared | SNOOZED | Set to the person if empty | snoozed_until |
| Later time comes | Set to that time | OPEN | Kept | When the list is read |
| Close | Cleared | CLOSED | Kept | closed_at, closed_by |
| Answered and nothing happened for 30 days | Cleared | CLOSED | Kept | closed_at, no closed_by. When the list is read |
| Message from a blocked contact | Kept | Kept | Kept | Website chat: refused, and the customer sees the phone number. Other channels: stored, no alert |

The views come from these fields: **Needs reply** is OPEN with waiting_since, **Answered** is OPEN without it, **Later** is SNOOZED, **Closed** is CLOSED, and **Mine** is given to me and not closed. One exception: a website answer that nobody has seen in 10 minutes shows under Needs reply, not Answered.

### Unread

Unread is personal and worked out on reading. It is the number of IN messages that arrived after your own mark and after the last OUT message, in an open conversation. The order is the time of arrival, created_at, because Messenger can deliver an old message late.

- **Marking as seen.** The screen sends the newest message it really shows, and only while the page is visible. The mark moves forward only, so an old tab cannot bring messages back.
- **Mark as unread** moves your own mark to just before the customer’s last message. It shows only while the customer waits for an answer.
- **A new colleague** has no mark. They see only unanswered messages as new, never the whole history.
- **waiting_since does not change** when somebody reads. Only an answer, Close or Later clears it.
- **Answer not seen.** A website chat also counts as Needs reply when it is OPEN, the last OUT message is older than 10 minutes and not READ, and staff have not written down a call or text. After the customer ended the chat on their device it counts at once (#1205). This is worked out on reading, so it needs no timer.
- **Late (#1438).** A customer who has waited 2 hours, counted in the shop's answer hours from `unanswered_since`, has `lateSince`. Worked out on reading ([inbox](../../product/inbox.md#waiting-too-long-1438)).
- **No audit entry** for reading. The mark says only how far a person has read, and it is not used to follow staff.

## Receiving

1. Read the raw body and check the signature with a constant-time comparison. Wrong: `401`, nothing stored.
2. Insert into `webhook_events`. A duplicate returns `200` at once.
3. In one transaction per event: find or create the contact, try the customer link, find or create the conversation, insert the message, update `waiting_since` and status.
4. Mark the event `DONE` and return `200`. If step 3 fails, keep the event as `PENDING` and still return `200`; the timer repeats it.
5. Files are fetched after the response with `after()`. The attachment is `PENDING` until then, and the timer repeats a failed fetch.

No provider is called before the response. Messenger expects an answer [within 5 seconds](https://developers.facebook.com/docs/messenger-platform/webhooks) and disconnects a webhook that fails for an hour.

**Rules the tests must cover**

- Events can come twice, late or in the wrong order. Status only moves forward: sent, delivered, read. A late “sent” never replaces “failed”.
- A status can arrive before our send call has returned. It is matched by `clientRef`, or kept and tried again.
- A reply from the phone app arrives as [`smb_message_echoes`](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users). It clears `waiting_since` but does not open the 24-hour window.
- A Messenger echo of our own message updates that row and creates no second one.
- [A WhatsApp phone number can be missing](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids), and the user ID changes with the phone number. Look up by user ID first, then by phone.
- A blocked contact’s message is stored but opens nothing and alerts nobody.

### Messenger, the first outside channel

| Part | Detail |
| --- | --- |
| Check of the address | `GET /api/webhooks/messenger` returns `hub.challenge` only when `hub.verify_token` matches |
| Subscribed fields | `messages`, `message_echoes`, `message_edits`, `message_reactions`, `message_deliveries`, `message_reads` |
| Sending | `POST /{page-id}/messages` with our message ID as `metadata`, so the echo finds its row |
| Echo with another `app_id` | Somebody answered in Meta’s own inbox: stored as META_INBOX |
| Name | Empty until Meta approves profile access; the screen shows “Messenger customer” |
| “Seen” | Sent when staff open the conversation, never when the message arrives |

WhatsApp adds three things: a phone number for linking, a charge per reply, and `smb_message_echoes` if a partner keeps the phone app connected.

### Linking a customer

| Case | Result |
| --- | --- |
| The phone matches exactly one active customer through `customer_identity_keys` | `LINKED` by `system` |
| Several matches, or `CONFLICT_REVIEW` | `SUGGESTED`; staff choose |
| A phone with no match: a new customer is made in the same transaction, LINKED. No phone: | `UNLINKED` |
| Messenger | Always by hand the first time. The page-scoped ID cannot be compared with `customers.facebook_profile` |

Decided on 30 December 2026: a conversation with a phone number always has a customer. It uses `resolveCustomerIdentity`, the same function as website orders, with `preserveExistingProfile`, so a chat never changes a saved profile. No marketing consent is given.

**Storage.** `customerDataEnd` in `src/domain/customer-data-periods.ts` works out the last day, also for a customer without any order (#1224). The last message becomes one more day in it: the latest of the last order, the last message and, if there is neither, the day the customer was made. An active place in line also protects the customer. **Built** in [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201), with ADR-0018 and `docs/product/customers.md`. Only a customer message, a reply or a written-down call counts as the last message, not a note. The script is still run by hand. Messages and notes older than 24 months are deleted also when the customer stays, by the cleanup that runs when staff open the inbox.

Erasing and joining have one list of tables, **built** in `src/domain/customer-records.ts` (#1194); the tables here are added to it (#1201). `mergeCustomers` moves contacts to the primary. `anonymizeCustomer` deletes contacts, conversations and messages in its transaction, and the places in line that have one of the customer’s numbers. It also deletes a conversation that only the system suggested for one of the customer’s numbers, when no other customer has that number; one that staff unlinked stays. A conversation left without messages by the 24 months goes with its contact, unless the customer has a hold. Stored files are removed after it, with a repeat by the timer.

## Sending

1. The client sends an `idempotencyKey` and `lastSeenMessageId`.
2. In a transaction: check that no colleague has replied since, that the channel works, that the contact is not blocked and that the window is open, then insert the message as `SENDING`.
3. Call the provider once, with a 10-second limit and our message ID as reference.
4. Save `SENT` or `FAILED`. After a timeout save `UNKNOWN`.

`UNKNOWN` is never sent again automatically, because that could double the message. A later status settles it. After 5 minutes the screen asks staff to check and choose. The same key always returns the same message.

| Window | last_inbound_at age | Result |
| --- | --- | --- |
| Website chat | Any | Always open. The page collects the reply; no provider is called |
| Messenger | Under 24 h | `RESPONSE` |
| Messenger | 24 h to 7 days | `HUMAN_AGENT` tag, only when `MESSENGER_HUMAN_AGENT=true` |
| Messenger | Over 7 days | `REPLY_WINDOW_CLOSED` |
| WhatsApp | Under 24 h | Free text |
| WhatsApp | Over 24 h | `REPLY_WINDOW_CLOSED`; template only |

The provider’s own refusal has the last word and is shown as `FAILED` with its reason.

## API

Everything is under `/api/admin/inbox`, uses `success` and `failure`, and is never cached.

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /conversations?view&channel&q&page&pageSize` | `inbox.read` | List with counts per view |
| `GET /conversations/{id}` | `inbox.read` | Header, window, contact, customer and orders the person may see |
| `GET /conversations/{id}/messages?before&limit` | `inbox.read` | 50 at a time, newest first |
| `GET /updates?view&q&page&pageSize&conversationId&since` | `inbox.read` | The list and the open conversation, with a fingerprint `token`; nothing more while `since` is that token. Catches what does not change `updated_at` and wakes later times |
| `POST /conversations/{id}/messages` | `inbox.reply` | Send |
| `POST /conversations/{id}/notes` | `inbox.reply` | Note or phone call. A call can have `via: "TEXT"`, an answer sent as a text message |
| `PATCH /conversations/{id}` | `inbox.reply` | Status, later, assign; needs `expectedVersion`. The screen assigns only to yourself; giving it to a colleague has no button yet ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)) |
| PUT /conversations/{id}/read | inbox.read | Your own mark: seen up to a message, or unread again |
| `PUT /conversations/{id}/customer` | `inbox.reply` and `customers.read`; `SHARED` and `NEW_OWNER` also `customers.write` | The answers of website orders, `NOT_THEM` and `UNDO`; `expectedVersion` is the contact's |
| `GET`, `POST`, `DELETE /conversations/{id}/orders` | `inbox.reply` and `orders.read`; the suggestions of `GET` also `customers.read`, else none | Orders with the typed number; link one by `orderId` or `publicReference`; unlink |
| `POST /conversations` | `inbox.reply` | Later: start one with a WhatsApp template |
| `POST /attachments`, `GET /attachments/{id}` | `inbox.reply`, `inbox.read` | Upload; download through our server |
| `POST`, `DELETE /contacts/{id}/block` | `inbox.manage` | Block or unblock; `expectedVersion` is the contact's |
| `DELETE /conversations/{id}` | `inbox.manage` | Delete with a reason |
| `GET /channels` | `inbox.read` | State without keys |
| `PATCH /channels/{id}` | `inbox.channels.manage` | Pause or resume |
| PUT, DELETE /watch | inbox.reply | “I’m watching today”, Take over, Stop. The person is the one logged in, never a name from the page. Take over sends who was shown (`{ shown }`: null or a user ID); if that has changed, 409 `WATCH_CHANGED` with who watches now. The list carries `watcher` |

What the screen receives. These are read models; database rows are never sent.

```ts
type InboxView = "needs_reply" | "mine" | "answered" | "later" | "closed" | "all";

type ConversationRow = {
  id: string;
  channel: Channel;
  name: string;                 // customer name, else the channel's name for them
  preview: { kind: MessageType; text: string | null; from: "CUSTOMER" | "STAFF" | "NOTE" };
  waitingSince: string | null;
  lateSince: string | null;     // when they started to wait, once it is too long
  snoozedUntil: string | null;
  status: "OPEN" | "SNOOZED" | "CLOSED";
  assignee: { id: string; name: string } | null;
  lastMessageAt: string;
};

type ConversationDetail = ConversationRow & {
  version: number;
  reply:
    | { allowed: true; until: string | null }
    | { allowed: false; reason: "WINDOW_CLOSED" | "PAUSED" | "BLOCKED" | "NO_PERMISSION" };
  customer: { id: string; name: string; phone: string | null; language: "fi" | "en"; note: string | null } | null;
  suggestedCustomers: number;
  linkedOrders: OrderSummary[]; // left out without orders.read
  openOrders: OrderSummary[];   // left out without orders.read and customers.read
};

type MessageView = {
  id: string;
  direction: "IN" | "OUT" | "INTERNAL";
  type: MessageType;
  body: string | null;
  sentAt: string;
  sender: string | null;        // staff name, "Phone app" or "Meta inbox"
  status: MessageStatus;
  errorText: string | null;
  attachments: { id: string; mimeType: string; name: string | null; status: "PENDING" | "STORED" | "FAILED" | "TOO_LARGE" | "REMOVED" }[];
};
```

Example of sending:

```json
{
  "idempotencyKey": "5f0c1f0e-6f0b-4a53-9a5e-2f6d1f7f8a11",
  "type": "TEXT",
  "body": "Hei! 10 litraa mustikkaa on varattu perjantaille.",
  "lastSeenMessageId": "msg_123",
  "sendAnyway": false
}
```

| New error code | Status | When |
| --- | --- | --- |
| `REPLY_WINDOW_CLOSED` | 409 | Free text after the window |
| `CONVERSATION_MOVED_ON` | 409 | Somebody replied after `lastSeenMessageId` |
| `CONTACT_BLOCKED` | 409 | Sending to a blocked contact |
| `CHANNEL_NOT_AVAILABLE` | 409 | Paused, not connected or in error, the customer ended the website chat on their device, or last wrote in it more than 30 days ago |
| `ATTACHMENT_NOT_ALLOWED` | 422 | Wrong type or too large |

A provider’s refusal is not an API error: the message is saved, and the answer carries `status: "FAILED"`.

### The waiting list and the link

| Call | What changes | Rights |
| --- | --- | --- |
| `POST /api/public/waiting-list` | The server reads the chat’s cookie, and links a new place when the number is the same too. The page never sends a conversation ID | Public, with limits |
| `POST /api/public/chat/questions` | An answer can hold a button of kind `wait` with the berry and day | Public, with limits |
| `GET /api/admin/inbox/conversations/{id}` | Adds `waiting`: the linked places, one suggestion and the grey lines | `inbox.read`, and `waiting_list.read` for that part; the suggestion also `customers.read` |
| `GET /api/admin/waiting-list` and `/{id}` | Adds `conversation` to each row: `linked` and `suggested`, each with `id` and `state` | `waiting_list.read`, and `inbox.read` for that part; `suggested` also `customers.read` |
| `POST /api/admin/waiting-list` | Can take `conversationId`, for “Add to waiting list” | `waiting_list.write`, and `inbox.reply` with a conversation |
| `PATCH /api/admin/waiting-list/{id}` | `ASKED` takes `via` and otherDay. New actions KEEP_WAITING, ARCHIVE, PUT_BACK, `LINK`, `REFUSE_LINK`, `UNLINK` and `UNDO_LINK` | `waiting_list.write`; to link also `inbox.reply`, and `customers.read` for the first two |
| DELETE /api/admin/waiting-list/{id} | Only for an archived record. The audit list says that it happened, without the name or number | waiting_list.write |
| `POST /api/admin/inbox/conversations/{id}/messages` | Can take `waitingEntry {id, expectedVersion}`. The message and “Asked” are saved together or not at all | `inbox.reply` and `waiting_list.write` |
| `POST /api/admin/orders/external` | `waitingEntry` closes the place, and `conversationId` links the order to the conversation, in the same transaction | `orders.create`; `waiting_list.write` for the place, `inbox.reply` for the conversation |

The code has one direction. `src/domain/waiting-list.ts` works without the inbox. A small file, `src/domain/inbox/waiting-link.ts`, knows both. So the list can go live first and the link comes later.

| New error code | Status | When |
| --- | --- | --- |
| `DAY_HAS_ROOM` | 409 | The day has enough litres again, so the customer can reserve at once |
| `DATE_CLOSED` | 409 | The day is closed or past |
| `NOT_AVAILABLE` | 404 | The berry is not sold, or the list is off |
| `IDEMPOTENCY_CONFLICT` | 409 | The same key with other data |
| `TOO_MANY_REQUESTS` | 429 | A limit was reached |
| `SAME_DAY_CUTOFF` | 409 | Today, after the cutoff. Built as for orders |
| `SHOP_PAUSED` | 409 | The shop is paused; customers only. Built as for orders |
| `TOO_MANY_PLACES` | 409 | Staff only: the number already waits for 5 days. The shop's form answers `201` and saves nothing |
| `WAITING_PLACE_LINKED` | 409 | Linking a place that is linked to another conversation |
| `WAITING_PLACE_TAKEN` | 409 | Put back, while the same number waits for the same berry and day again |

## Permissions

| Permission | Admin | Manager | Staff | Content creator |
| --- | --- | --- | --- | --- |
| `waiting_list.read`, `waiting_list.write` | Yes | Yes | Yes | No |
| `inbox.read` | Yes | Yes | Yes | No |
| `inbox.reply` | Yes | Yes | Yes | No |
| `inbox.manage` | Yes | Yes | No | No |
| `inbox.channels.manage` (high risk) | Yes | No | No | No |

Manager gets every permission except a short list, so `inbox.channels.manage` must be added to that list. **Built**: `inbox.read` and `inbox.reply` ([#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201)), `inbox.manage` ([#1202](https://github.com/ttran1410/metsanilo-platform/issues/1202)). `inbox.channels.manage` comes with Messenger, because a permission that no code checks is not offered. The order panel follows `orders.read`, and the customer panel `customers.read`.

## Screen

What staff see and do is in [inbox.md](inbox.md). This is how it is built. **Built in [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203)** in `src/app/admin/inbox/`: `inbox-workspace.tsx` with the shared list, `use-inbox.ts` (refreshing), `conversation.tsx`, `composer.tsx`, `customer-panel.tsx` and `later-dialog.tsx`. Its rows on the dashboard are in `needs-you-now.tsx`, and `receiveCustomerMessage` writes the bell alert. Ready texts are in the code, in `src/domain/order-message.ts` and `ready-texts.tsx`: there is no table, because nobody edits them yet. Block and Delete are in `problem-dialogs.tsx`. Notes and calls are in `composer.tsx`, and orders in `conversation-orders.tsx` ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)). The other parts come with [#1206](https://github.com/ttran1410/metsanilo-platform/issues/1206).

| Part | Built from |
| --- | --- |
| `inbox-list.tsx` | The shared list pattern in `src/app/admin/ui/admin-list.tsx`: views, search, filter, keyboard |
| `conversation.tsx`, `message.tsx` | New. Messages, notes, events and marks |
| `composer.tsx` | New. Reply or note, time left, ready texts, photo, draft |
| `customer-panel.tsx` | New. Uses the order and customer read models that exist |
| `find-customer.tsx`, `ready-texts.tsx` | The shared dialog, from the bottom on a phone |
| `settings/` | Channels, storage times |

- The address holds the view, the search and the conversation. The search words stay out of logs.
- `/updates` is asked every 5 seconds with a conversation open and every 15 seconds on the list, never while the page is hidden. Each row carries your own number of new messages. The menu count is Needs reply, never unread, and joins `navigation-summary`.
- Drafts stay in the tab for that person until sent, and are removed at sign-out and when the session ends.
- New order opens `/admin/manual-orders?conversation=ID`; the server finds the customer and the source from the conversation. Messenger and WhatsApp will give their own source.
- `contactChannel` on order status accepts PHONE, SMS, WHATSAPP and FACEBOOK (#925, #1263). "Website chat" can be added later, for when staff agreed the order in the chat (#1192).

## Security and personal data

- **Signatures:** Meta sends `X-Hub-Signature-256` (HMAC-SHA256 of the raw body) for both Messenger and WhatsApp. A partner must confirm in writing how it signs its calls before we connect it.
- **Files:** a private Blob store and an authorized route. `storeMedia` writes public files and must not be reused. Allow JPEG, PNG, WebP, common audio, MP4 and PDF. Other files download only, with `nosniff`; SVG and HTML are never shown.
- **Limits:** incoming files up to 16 MB, outgoing photos and PDFs up to 4 MB. Vercel functions accept request bodies up to 4.5 MB.
- **Message text is untrusted.** Show it as plain text. Never put it in logs, errors, audit entries, notifications or web addresses.
- **Search:** the search words can be a customer’s name, so log that a search ran, not what it was.
- **Audit:** `conversation.assigned`, `.closed`, `.deleted`, `.customer_linked`, `contact.blocked`, `message.sent`, `channel.paused`, each with `actor.userId` and IDs only.
- **Environment:** `INBOX_MESSENGER_ENABLED`, `INBOX_WHATSAPP_ENABLED`, `MESSENGER_HUMAN_AGENT`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_PAGE_ID`, `META_PAGE_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TOKEN`, `CRON_SECRET`. A channel that is on without its keys fails the preflight.

## Timer

There is no timer until Messenger. Until then, conversations set for later come back when the list is read. Old data is removed when staff open the inbox or the waiting list, and by the retention script. From Messenger on, the timer does this:

Every 5 minutes: repeat `PENDING` events and files (5 tries, then `FAILED` and a warning), wake snoozed conversations, and mark a quiet channel. Once a night: delete in batches by the storage times, with one audit entry that holds counts only.

Providers keep incoming files for a short time: [7 days for WhatsApp](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media). Overlapping runs are safe, because each row is claimed with a conditional update.

The timer changes ADR-0006, which says that nothing runs on a schedule. Before Messenger, a new decision must allow the inbox timer and leave order automation manual.

## Tests

| Area | Must prove |
| --- | --- |
| Webhooks | Wrong signature, repeated body, wrong order, unknown type, missing phone number |
| Sending | Same key twice, timeout, window edge at 24 h, colleague replied first, blocked, paused |
| Admin routes | Not signed in, no permission, bad input, version conflict, another shop’s ID |
| Customer | Exact match, several matches, merge, erase with files, hold |
| Retention | Each storage time, dry run, repeat after a stopped run |
| Screen | Finnish and English ready texts, keyboard, 390 × 844, view only, failed and offline |

The `FAKE` channel and recorded example data make all of this work without an account. No real customer message goes into a fixture.
