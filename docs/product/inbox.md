---
status: current
area: customers
code:
  - src/domain/inbox/conversations.ts
  - src/domain/inbox/inbox-values.ts
  - src/domain/inbox/retention.ts
  - src/domain/inbox/waiting-link.ts
last_verified: 2026-12-31
---

# Inbox

Conversations between customers and staff (#1201). **Only the base is built:** the tables, the rights and the rules for each event. Nobody sees it yet. The staff API is [#1202](https://github.com/ttran1410/metsanilo-platform/issues/1202), the screen [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203), and writing to staff from the website [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205). Only the website chat exists; Messenger, WhatsApp, SMS, webhooks, files and the timer come in a later feature. The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/README.md).

## Who sees it

| Permission | Gives | Default |
|---|---|---|
| `inbox.read` | Conversations, and the details of their audit entries | Admin, Manager, Staff |
| `inbox.reply` | Answer, write a note or a call, give to a colleague, set for later, close and open again | Admin, Manager, Staff |

Content creators get neither. Only somebody with `inbox.reply` can be given a conversation. `inbox.manage` (block and delete) comes with its routes in #1202, because a right that nothing checks is not offered.

## Channels and contacts

- The website chat has one channel account per shop, made with its first message. The test channel (`FAKE`) works the same way and is refused in production with `CHANNEL_NOT_AVAILABLE`, also on a preview deployment.
- A contact is one visitor: the hash of the random key in their cookie. The number is not unique on the website: two people, or one person on two devices, each have a contact and a conversation of their own. The name and number they typed stay on the contact.
- A contact with a number always has a customer, found by `resolveCustomerIdentity` as for website orders, with `preserveExistingProfile`: a new number makes a customer without marketing consent (`customer.created` with `source: WEB_CHAT`), and a saved number joins that customer without changing the profile. When several customers fit, nobody is linked (`SUGGESTED`) and staff choose. A contact without a number is `UNLINKED`.
- `linked_by` says who decided the link last: `system`, or the user who checked it. So a link the system made is "nobody has checked it", and the list says whether the typed name fits the saved one (`nameFits`, #1176). A contact that staff unlinked is another person.
- A blocked contact's message is refused with `CONTACT_BLOCKED`, and the customer sees the shop's number.

## Events

One function per event changes a conversation, in one transaction (`src/domain/inbox/conversations.ts`). Each one bumps `version`, except a note.

| Event | Needs reply (`waiting_since`) | Status | Given to | Audit |
|---|---|---|---|---|
| Customer message (`receiveCustomerMessage`) | Set if empty | Open; a later time is cleared | Kept | – |
| Reply (`sendReply`) | Cleared | Open | The sender, if nobody | `message.sent` |
| Note (`writeNote` NOTE) | Kept | Kept | Kept | – |
| Phone call written down (`writeNote` CALL) | Cleared | Open | The writer, if nobody | – |
| Give to a colleague (`assignConversation`) | Kept | Kept | Chosen | `conversation.assigned` |
| Set for later (`snoozeConversation`) | Cleared | Later | The person, if nobody | – |
| The later time comes, when the list is read | Set to that time, also kept as `reminded_at` | Open | Kept | – |
| Close (`closeConversation`) | Cleared | Closed | Kept | `conversation.closed` |
| Open again (`reopenConversation`), also Undo of Close and Later | The first customer message after the last answer, or a later time that came back after it, whichever is first; else empty | Open | Kept | `conversation.reopened` after Close |

- The same idempotency key stores a message once. The key with other text, or from another visitor or conversation, is `IDEMPOTENCY_CONFLICT`.
- A reply is refused with `CONVERSATION_MOVED_ON` when a colleague answered or wrote down a call after `lastSeenMessageId`. The answer names those messages. Seeing them, or `sendAnyway` ("Send mine too"), lets it through. Your own earlier answer never stops you.
- The website chat collects a reply itself, so no provider is called and the reply is `SENT` at once.
- Changes by staff take `expectedVersion`; a changed conversation is `STALE_VERSION`.
- Audit entries hold IDs only: never the text, the name or the number. Without `inbox.read` their details are hidden. They are under Customers and Personal data.

## The list (`listConversations`)

- Views: **Needs reply** (open, and somebody waits), **Mine** (given to me, not closed), **Answered**, **Later**, **Closed**, **All** (without blocked contacts), each with its count.
- A website answer that is not `READ` 10 minutes after it was sent shows under Needs reply, marked `answerNotSeen`, until it is read or staff write down a call.
- Needs reply shows the longest wait first; the others the newest first.
- **New is personal.** `unread` counts the customer messages after your own mark and after the last answer, in a conversation that is not closed. Somebody without a mark sees only what nobody answered. `markSeen` moves the mark forward only, so an old tab cannot bring messages back. `markUnread` moves it to just before the customer's last message, only while the customer waits (`NOTHING_TO_MARK` otherwise). Reading writes no audit entry.
- Reading never clears Needs reply; only an answer, a call, Close or Later does.

## Storage and personal data

- Each message and note is deleted 24 months after it came, by the shop's date, unless the customer has an active hold ([ADR-0025](../decisions/0025-storage-times-for-messages-and-waiting-list.md)). A conversation left without messages goes too, with its contact. The [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) does it; until then a conversation past that time is never listed.
- The last customer message, reply or call keeps the customer like an order ([retention](customers.md#retention-and-anonymization)).
- Erasing a customer deletes their contacts, conversations, messages, read marks and order links, and a conversation that only the system suggested for one of their numbers when no other customer has it. Joining customers moves the contacts.
- Deleting an order removes its link to a conversation; the conversation stays.
- Deleting a conversation or a message empties the link of a place in line to it; the place stays (`waiting-link.ts`).
