---
status: current
area: customers
code:
  - src/domain/inbox/conversations.ts
  - src/domain/inbox/views.ts
  - src/domain/inbox/contacts.ts
  - src/domain/inbox/watch.ts
  - src/domain/inbox/visitor.ts
  - src/app/api/public/chat
  - src/app/api/admin/inbox
  - src/app/admin/inbox
  - src/domain/chat/staff-answers.ts
  - src/lib/browser-storage.ts
  - src/domain/inbox/inbox-values.ts
  - src/domain/inbox/retention.ts
  - src/domain/inbox/waiting-link.ts
  - src/domain/inbox/conversation-orders.ts
  - src/domain/inbox/order-start.ts
  - src/domain/order-message.ts
  - src/domain/answer-hours.ts
last_verified: 2027-01-02
---

# Inbox

Conversations between customers and staff (#1201). The base, the staff API ([#1202](https://github.com/ttran1410/metsanilo-platform/issues/1202)) and [the screen](#the-screen-admininbox-1203) are built. **Staff see it once the website chat is on or a conversation exists**, and customers can write while Settings, Website chat has both boxes on ([the customer's side](#the-customers-side-1205)). [The dashboard and the bell](#the-dashboard-and-the-bell-1203) say when somebody waits. Staff write notes and calls there, use ready texts, make and link orders, block a visitor and delete a conversation ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)). Only the website chat exists; Messenger, WhatsApp, SMS, webhooks, files and the timer come in a later feature. The plan is in [design/inbox-chat-waiting-list](../design/inbox-chat-waiting-list/README.md).

## Who sees it

| Permission | Gives | Default |
|---|---|---|
| `inbox.read` | Conversations, and the details of their audit entries | Admin, Manager, Staff |
| `inbox.reply` | Answer, write a note or a call, give to a colleague, set for later, close and open again, say who is writing; with `orders.read` link an order, with `orders.create` make one | Admin, Manager, Staff |
| `inbox.manage` | Block and unblock a visitor, delete a conversation for good, change the [bot's answers](#bot-answers-admininboxbot-answers-1206) | Admin, Manager |

Content creators get none. Only somebody with `inbox.reply` can be given a conversation. Saying who is writing also needs `customers.read`, and sharing a number or giving it to a new owner `customers.write`, as for website orders.

**Without `customers.read`** a conversation shows the name the visitor typed, never the saved customer: no `customerId`, `nameFits`, customer, question or open orders, and the search never matches the saved name or number, because a hit would reveal it. Linked orders need only `orders.read`, because somebody chose them. Link an order suggests nothing, and **no answer, warning or error says whether an order's name or number fits the visitor, or whether the number is saved**.

## Channels and contacts

- The website chat has one channel account per shop, made with its first message. The test channel (`FAKE`) works the same way and is refused in production with `CHANNEL_NOT_AVAILABLE`, also on a preview deployment.
- A contact is one visitor: the hash of the random key in their cookie. The number is not unique on the website: two people, or one person on two devices, each have a contact and a conversation of their own. The name and number they typed stay on the contact.
- A contact with a number always has a customer, found by `resolveCustomerIdentity` as for website orders, with `preserveExistingProfile`: a new number makes a customer without marketing consent (`customer.created` with `source: WEB_CHAT`), and a saved number joins that customer without changing the profile. When several customers fit, nobody is linked (`SUGGESTED`) and staff choose. A contact without a number is `UNLINKED`.
- `linked_by` says who decided the link last: `system`, or the user who checked it. So a link the system made is "nobody has checked it", and the list says whether the typed name fits the saved one (`nameFits`, #1176). A contact that staff unlinked is another person.
- A blocked contact's message is refused with `CONTACT_BLOCKED`, and the customer sees the shop's number.

## The customer's side (#1205)

A customer writes from the [website chat](../design/inbox-chat-waiting-list/chatbot.md) of the new looks: a message, a phone number and a name, all required. `src/domain/inbox/visitor.ts` is the only way in, and it takes the visitor's key, never a conversation's ID.

- **The key.** The browser makes 32 random bytes and sends them with the first message. The server puts them in the cookie `metsanilo-chat`, which page scripts cannot read, and saves only a hash. The key works for 30 days after the customer's last message (`VISITOR_KEY_DAYS`), and staff can answer in the chat as long.
- **The language** of the page is sent with each message and kept in `meta_json` (`locale`). The conversation's language is that of the newest customer message that has one (#1376): the inbox header, the ready texts, a new order and a place in line from the conversation use it before the saved customer's language.
- **Same answer for everybody.** No key, a wrong one, an old one and one from another shop all get `404 CONVERSATION_ENDED`. The answer to the first message never says whether the number is saved.
- **One conversation per device.** A browser that has one gets `409 CONVERSATION_OPEN` for a second first message. A key that is in use refuses any other first message. The same message sent again after a lost answer is saved once.
- **What they see.** Their own messages and staff's answers, the newest 100, as "Our staff". Never notes, calls or who answered. An answer shown on the screen is marked `READ`. An address of the shop's own website in an answer is a link; any other stays text (#1376).
- **Slow answer (#1438).** A customer who has [waited too long](#waiting-too-long-1438) reads "We have not answered yet. You can close the page: we call or text you." ("Emme ole vielä vastanneet. Voit sulkea sivun: soitamme tai lähetämme tekstiviestin."). It takes the place of "Your message has been sent".
- **What they asked the bot** comes with the first message: at most ten questions and the topic each reached, in `meta_json`. The bot's answers are not taken from the browser. The inbox shows the questions above the first message, in the customer's words, with the English name of the topic, or "No answer". An answer of the shop's own shows its question, or "A deleted answer" (#1206).
- **After the 30 days** nothing that staff write can reach the customer, so a reply is refused with `CHANNEL_NOT_AVAILABLE` and `reply.reason` is `TOO_OLD` (#1360). Staff call or text, and can still write a note. `chatClosedToVisitor` is the one rule for this and for a chat the customer ended.
- **End the chat on this device** empties the contact's `external_id`, so also a copy of the key stops working. Staff keep the conversation. An answer the customer never saw is under Needs reply at once, and staff can no longer reply there (`reply.reason` `ENDED`, and `CHANNEL_NOT_AVAILABLE` for a reply that is sent anyway): they call or text.
- **Turned off, or blocked.** Customers read what they have and cannot write (`canWrite`); they see the shop's number. Staff can still answer. The switch is `shops.chat_staff_enabled`.
- **Asking for answers.** Every 5 seconds while the window is open and the page visible, 15 seconds after 2 minutes and 60 seconds after 10. A closed window asks once on each page, only with the cookie.

## Events

One function per event changes a conversation, in one transaction (`src/domain/inbox/conversations.ts`). Each one bumps `version`, except a note.

| Event | Needs reply (`waiting_since`) | Status | Given to | Audit |
|---|---|---|---|---|
| Customer message (`receiveCustomerMessage`) | Set if empty | Open; a later time is cleared | Kept | – |
| Reply (`sendReply`) | Cleared | Open | The sender, if nobody | `message.sent` |
| Note (`writeNote` NOTE) | Kept | Kept | Kept | – |
| Phone call, or an answer sent as a text message, written down (`writeNote` CALL) | Cleared | Open | The writer, if nobody | – |
| Give to a colleague (`assignConversation`) | Kept | Kept | Chosen | `conversation.assigned` |
| Set for later (`snoozeConversation`) | Cleared | Later | The person, if nobody | – |
| The later time comes, when the list is read | Set to that time, also kept as `reminded_at` | Open | Kept | – |
| Close (`closeConversation`) | Cleared | Closed | Kept | `conversation.closed` |
| Answered, and no message, note, change of who has it, later time or opening for 30 days; when the list is read (`closeQuiet`) | Cleared | Closed, by nobody | Kept | – |
| Open again (`reopenConversation`), also Undo of Close and Later | The first customer message after the last answer, or a later time that came back after it, whichever is first; else empty | Open | Kept | `conversation.reopened` after Close |
| Block the visitor (`blockContact`) | Cleared | Closed | Kept | `contact.blocked` |
| Unblock (`unblockContact`) | Kept | Kept (closed until they write) | Kept | `contact.unblocked` |

- A website chat that closed by itself does not open again by a message: the visitor's key ended in the same 30 days, so their next message starts a new conversation. Only a channel whose contact stays the same would open the old one. Linking an order, saying who is writing and a place in line do not restart the 30 days.
- An answer sent from a phone as a text message is a CALL with `via: "TEXT"` in `meta_json`, so everything that counts calls counts it. `via` with a note is refused (`ONLY_CALL`).
- The same idempotency key stores a message once. The key with other text, another `via`, or from another visitor or conversation, is `IDEMPOTENCY_CONFLICT`.
- A reply is refused with `CONVERSATION_MOVED_ON` when a colleague answered or wrote down a call after `lastSeenMessageId`. The answer names those messages. Seeing them, or `sendAnyway` ("Send mine too"), lets it through. Your own earlier answer never stops you.
- The website chat collects a reply itself, so no provider is called and the reply is `SENT` at once.
- Changes by staff take `expectedVersion`; a changed conversation is `STALE_VERSION`.
- Audit entries hold IDs only: never the text, the name or the number. Without `inbox.read` their details are hidden. They are under Customers and Personal data.

## Who is writing (`answerWhoIsWriting`, `contacts.ts`)

- The question and the answers are those of website orders (#1177): `askWhoOrdered` with the typed name and number, and `CUSTOMER`, `SHARED`, `NEW_OWNER` or `NEW_CUSTOMER`, each about the customer's version. The question is asked again in the transaction; an answer to an older one gets `CUSTOMER_QUESTION_OPEN` with the new question. `NEW_CUSTOMER` is refused while somebody else has the number.
- `NOT_THEM` unlinks: no customer, `UNLINKED`, `linked_by` the person. `UNDO` by the same person right after brings back the earlier link exactly as it was, also a link nobody had checked; the earlier link is kept in the audit entry, so the browser sends nothing. Anything that changed the contact since ends the undo (`NOTHING_TO_UNDO`).
- The question is shown while nobody has checked the link, and whenever the conversation has no customer, also after "somebody else", so staff can then say who it is (`NEW_OWNER`, `SHARED`). A new number made its customer with the first message, so there is nothing to compare and nothing is asked (`madeHere`, from the customer's ID in that message's `meta_json`). `canChangeCustomers` says whether the person may share the number or give it to a new owner. A checked link is not asked again, because the question reads every customer of the shop.
- A visitor who left no number cannot be linked here (`NO_NUMBER`): the order rules need a number to look up. They get a customer when staff make an order from the conversation ([orders](#orders-in-a-conversation-1204)). Choosing a saved customer without an order is not built.
- The contact has its own `version`; these changes and blocking take it as `expectedVersion`. Audit: `conversation.customer_linked`, `conversation.customer_unlinked`.

## Orders in a conversation (#1204)

`conversation-orders.ts` links orders. A link changes nothing in the order, and it stays when the order moves to another customer. A [test order](orders.md#test-orders) is never suggested or linked.

- **New order** opens the order form with `?conversation=ID` (`orders.create` and `inbox.reply`). It starts with the saved customer when somebody checked who is writing or the name fits. Otherwise it has the typed name and number, so the form asks [who is ordering](orders.md#who-is-ordering-srcdomainorder-customerts-1176). The source is Website and can be changed.
- **The order and its link are saved together or not at all.** A conversation without a customer gets the order's (`conversation.customer_linked`); one that has a customer keeps it. The form then returns to the conversation.
- **A reply waits in the writing box** (`newOrderReply`): the berries, the day, the place and the price, whether the order is confirmed, and last the address of [the order's own page](orders.md), when the shop has the page on and the person may change orders (#1376). The order and the reply are in [the conversation's language](#the-customers-side-1205). Staff send it. It stands under what was already written, and an unfinished note stays a note. It never holds the customer's address, or a saved name that nobody checked. No reply waits for somebody without `orders.read`, or when nobody can answer there now.
- **An order that the customer made in the chat** (#1210) is linked by itself, after it was saved, when it came from the same browser with the same number. A blocked visitor, an ended chat and one older than 30 days get no link. `linked_by` and the audit entry say `system`. It never changes whose conversation it is, and a repeat of the same order never brings back a link that staff removed.
- **Link an order** suggests at most ten orders with the typed number, only with `customers.read`, and takes any whole order number. Linking the same order twice changes nothing.
- **Unlink** can be undone for 10 seconds. The audit entries `conversation.order_linked` and `conversation.order_unlinked` hold IDs only.
- **The order and the customer** show "Website chat", the time of the last message and **Open conversation**. The server leaves them out without `inbox.read`, and when the messages are past their storage time.

## The waiting list beside a conversation (#1207)

With `waiting_list.read`, `getConversation` adds `waiting` (`waitingBeside`, [the link](waiting-list.md#the-conversation-of-the-same-person-1207)). Without it the field, the card and the lines are left out.

- **The card "Waiting list"** stands under Orders: the open places linked to this conversation, with the day, the place in line and the state, each opening in the waiting list, and **Unlink**. With `customers.read` it also asks about one place with the same number at a time.
- **Write, Make the order and Offer another day** stand on a card as in the list for the same state, with `waiting_list.write` and `inbox.reply`. Write can [send in this chat](waiting-list.md#asking-in-the-chat-1207), and Make the order [does both](waiting-list.md#one-order-for-both-1207). No answer, Keep waiting and Archive stay in the list.
- **Add to waiting list** opens the list's own form with the name, number and language filled in, and links at once. **A conversation of a blocked visitor has no buttons here.**
- **Grey lines** stand between the messages by time: joined or added, asked, no answer, order made, left. They are read from the place and never saved, so they go when the place is deleted or unlinked, and a place keeps only its last question. They are no messages: they never count as new, and the customer never sees them.
- Joining the waiting list never moves a conversation to Needs reply.

## Blocking and deleting

- Blocking closes the conversation, so the visitor leaves Needs reply and the menu count. It is found under Closed, and opening it again, setting it for later and replying are refused with `CONTACT_BLOCKED`. A call can still be written down, and the conversation stays closed. Unblocking leaves it closed until the visitor writes.
- Deleting (`deleteConversation`) takes a reason of 2 to 500 characters, kept in the audit entry `conversation.deleted`. It removes the messages, marks, order links and the contact, **so a block ends too**, as when the visitor clears the browser. Places in line lose the link; the customer and orders stay. It is refused with `CUSTOMER_RETENTION_HOLD_ACTIVE` while the linked customer has a hold.

## The dashboard and the bell (#1203)

Both need `inbox.read`, and they show nothing while the shop has no conversation.

- **The dashboard** lists the people under Needs reply, the longest wait first, as "Wrote to you", "Waiting over 2 hours" or "Answer not seen", and as its last row "Nobody watches today" until somebody watches, only while customers can write to staff. **I'm watching** saves it from there; when a colleague was first, nothing changes and the row leaves. The rows are described with [Needs you now](reports-and-dashboard.md#dashboard-getdashboard-get-apiadmindashboard).
- **The bell** gets `NEW_CONVERSATION`, "Somebody wrote in the website chat.", saved with the message that starts a conversation or opens a closed one again. Further messages ring nothing. It never has the name, the number or the text, because notifications are not deleted, and it opens the inbox ([notifications](notifications-and-automation.md)).

## Waiting too long (#1438)

A customer who has waited 2 hours (`LATE_ANSWER_HOURS`) is late. Only the hours when staff answer count (`src/domain/answer-hours.ts`): the days and the times in [Settings, Website chat](settings-and-themes.md#shop-settings-getput-apiadminshop-settings), by the shop's clock, also when the clocks change. Until somebody changes them it is every day from 8:00 to 20:00, so a message at 23:00 is late at 10:00 the next day, and one at 19:00 at 9:00. It is worked out on reading, so no timer runs, and new hours change at once who is late.

Staff and the customer share one clock, `unanswered_since`: the first message that nobody has answered. A reply, a written-down call or text, and Close end it. Later keeps it, unlike `waiting_since`, which starts again at the chosen time. A reminder about a customer who has an answer is never late.

- **Staff** see it in the inbox row ("Late, waiting 3 h 5 min") and on the dashboard ("Waiting over 2 hours"), not while the conversation is set for later.
- **The customer** reads it in the open chat, also while staff set the conversation for later, but not when they cannot write.

## Watching today (`watch.ts`)

- One person watches the chat on each day of the shop, by the shop's date, so the name is gone the next morning without a timer. The person is the one logged in; the page sends only who it showed (`shown`: nobody, or the colleague for Take over), never a name.
- "I'm watching today" counts only while nobody watches, so of two presses the first counts. Take over counts only while the colleague shown still watches. Otherwise nothing changes, and `WATCH_CHANGED` names who watches now. Stop ends only your own watch.
- It needs `inbox.reply`. Everybody in the inbox sees the name in the list (`watcher`), and `/updates` brings a change. Watching locks nothing. It writes no audit entry, and a press forgets earlier days.

## The list (`listConversations`, `views.ts`)

- Views: **Needs reply** (open, and somebody waits), **Mine** (given to me, not closed), **Answered**, **Later**, **Closed**, **All** (without blocked contacts), each with its count.
- A website answer that is not `READ` 10 minutes after it was sent shows under Needs reply, marked `answerNotSeen`, until it is read or staff write down a call or a text message. After the customer ended the chat on their device it shows there at once.
- Needs reply shows the longest wait first; the others the newest first. A row that has [waited too long](#waiting-too-long-1438) says "Late, waiting …", with a clock and a tinted mark.
- **New is personal.** `unread` counts the customer messages after your own mark and after the last answer, in a conversation that is not closed. Somebody without a mark sees only what nobody answered. `markSeen` moves the mark forward only, so an old tab cannot bring messages back. `markUnread` moves it to just before the customer's last message, only while the customer waits (`NOTHING_TO_MARK` otherwise). Reading writes no audit entry.
- Reading never clears Needs reply; only an answer, a call, Close or Later does.
- **The name** in a row is the saved customer's for a reader of customers. While nobody checked the link and the typed name does not fit, it is the typed one, so nobody greets the wrong person. The preview says who wrote the last words.
- **The menu count** (`countNeedingReply`) is the number under Needs reply. The menu asks every 30 seconds, so it is one query that writes nothing. A later time that has come counts already; opening the inbox wakes the conversation.
- The search matches the typed name and number, the saved customer's name and number for a reader of customers, and words of messages that are still kept. The search words stay in the address, as on every admin list, and never go to logs, errors or the audit log.
- `getConversation` adds the contact, whether the person may answer (`reply`), for readers of customers the customer and the question, for readers of orders the linked orders (`linkedOrders`), and for readers of both the customer's open orders (`openOrders`). `listMessages` gives 50 at a time, newest first.
- `inboxUpdates` returns the list and the open conversation with a short fingerprint of them. While the fingerprint is the one the screen sent, it returns nothing more. It also says whether the person may still answer (`canReply`), and block and delete (`canManage`). So it also catches what does not change the conversation: an answer not seen after 10 minutes, a customer who became late, a link or block on the contact, a renamed customer or colleague, a deleted conversation, a later time that ended, which it wakes, and a quiet conversation, which it closes.

The routes are listed in [technical.md](../design/inbox-chat-waiting-list/technical.md#api). `PUT /read` and `DELETE /conversations/{id}` answer 200 with no data.

## The screen (`/admin/inbox`, #1203)

- **Menu.** Inbox stands under Daily work after Orders, for somebody with `inbox.read`, once the website chat is on, or the shop has a conversation from before it was turned off (`inboxInUse`). Under it are **Needs reply**, with the number of the inbox, and **Bot answers**, with the number of missed questions for somebody with `inbox.manage` (#1206). While they show, the number stands only beside Needs reply. On a phone Inbox is in Menu, and the Menu tab shows the inbox's number.
- **Three parts.** The list, the conversation and the customer stand side by side. Under 1180 px the customer opens over the conversation; on a phone each fills the screen. It opens with nobody chosen. The address holds the view, the search, the page and the conversation.
- **Refreshing.** It asks `/updates` every 5 seconds with a conversation open and every 15 seconds on the list. It asks nothing while the page is hidden or the connection is lost, and at once afterwards. It stops when the session ends, or when the right to read goes; the customers then leave the screen.
- **Seen.** Opening a conversation marks it, and so does a message that arrives while it is on the screen. A hidden page marks nothing, nor does a phone while the customer covers the messages. A line "New" stands above the first new message. Somebody who reads further up stays there and gets a button "New message". Screen readers hear new messages, and the focus stays where it is.
- **Answering.** Enter makes a new line, and Ctrl or ⌘ with Enter sends. When a colleague answered meanwhile, Send stops once and offers "Send mine too" or "Delete my text"; the keyboard cannot pass that choice. A lost answer keeps the text, and "Try again" uses the same key, so the customer gets one message.
- **Note and Call** (#1204) are chosen beside Reply, above the writing box, which is yellow for both. The customer never receives them. A note changes nothing; a call counts as an answer and may be saved without text. The text moves along when the choice changes, but a failed try does not: "Try again" goes away, and each kind has its own key. After saving, the box is back on Reply. A colleague's newer answer stops neither. Both work also while the visitor is blocked, the chat is paused, or the customer ended it or can no longer open it, when Reply only says why it cannot be used.
- **Ready texts** (#1204) are three texts in `src/domain/order-message.ts`: we call today, the pickup place and time, and cancelled. They are in the conversation's language, else the saved customer's, else in Finnish, and staff can switch. One goes under what is already written, and nothing is sent. The greeting has the typed name until somebody checked who is writing, and only "Hei!" or "Hello!" without a name. The place and time are those of Settings now. A missing place shows as `[paikka]` or `[place]`, and Send stops until it is filled in; other brackets stop nothing. No ready text holds the facts of an order, because anybody can type any number in the chat. The one exception is the reply that waits after [New order](#orders-in-a-conversation-1204), because staff agreed that order with this visitor.
- **Drafts** stay in the tab (`sessionStorage`) for one person: at most 20, only the text, the conversation's ID and whether it is a note or a call, so a note never comes back as a reply. A draft goes when it is sent, saved or emptied and when its conversation is gone. All go at sign-out, at the end of the session and when the sign-in page opens.
- **Close and Later** put the conversation away and can be undone for 10 seconds. Undo uses the saved version: when somebody changed the conversation meanwhile, it changes nothing and says so. Later offers 3 hours, tomorrow at 8, Monday at 8 or a chosen time, by the shop's clock.
- **Not seen** (#1205). While an answer is not seen, a yellow note above the writing box offers **Call**, which opens the phone, and **I called** and **Sent as text**, which write it down. **Write as text message** (#1438) opens a text message on the phone with the unseen answers in it, the oldest first, leaving out what came before the last written-down call or text. It writes nothing down. A landline has neither it nor **Sent as text**. After the customer ended the chat the note shows at once, also when they still wait for the first answer. It shows too when they still wait and the chat is too old to open. Pressing twice, or again after a lost answer, writes it down once.
- **Who is writing?** (#1205) stands in the customer's part, with the box of the order forms. When the name fits: Same person or Somebody else. When the number belongs to somebody else: that customer, they share the number, new owner of the number, or Wrong number. When several customers have it: one button for each. When nobody has it any more: Save as a new customer. Nothing changes before an answer. A new owner is asked once more in a dialog, because the number leaves the earlier profile. Somebody else and Wrong number can be undone for 10 seconds.
- **Call and text message** (#1211) stand beside each number in the customer's part, with only Call for a [landline](waiting-list.md). They open the phone and write nothing down: that is **Call** above the writing box. The same number has them once. Without `customers.read` only the number the visitor typed shows, so only that has them.
- **The customer.** While the link is unchecked and the person cannot answer the question, "Nobody has checked that this is the customer" stands above the saved details. The panel has the note, the orders, "Take it" and "Mark as unread", which shows only while the customer waits.
- **Orders** (#1204): the linked ones first, marked "Linked to this conversation", then the customer's other open ones. [New order and Link an order](#orders-in-a-conversation-1204) stand below them.
- **Problems** (#1204), under the customer, for `inbox.manage`: Block, which asks first, Unblock, and Delete conversation. Deleting takes one of three fixed reasons, so no name gets into the audit log. What did not work is said in the dialog.
- **View only.** Without `inbox.reply` there is no writing box, no change of the conversation and no "I'm watching today". If the right goes while somebody writes, their text stays to read.
- Whether a message is "yours" is decided by the shown name, because messages carry only that. Two people with the same name both read "You".

## Storage and personal data

- Each message and note is deleted 24 months after it came, by the shop's date, unless the customer has an active hold ([ADR-0025](../decisions/0025-storage-times-for-messages-and-waiting-list.md)). A conversation left without messages goes too, with its contact. The [cleanup](customers.md#cleanup-of-old-data-srcdomaindata-cleanupts-1194) does it, also each time somebody opens the inbox; until then such a message is never shown, in the list, the conversation, its messages or the search, and a conversation with only such messages is not found.
- The last customer message, reply or call keeps the customer like an order ([retention](customers.md#retention-and-anonymization)).
- Erasing a customer deletes their contacts, conversations, messages, read marks and order links, and a conversation that only the system suggested for one of their numbers when no other customer has it. Joining customers moves the contacts.
- Deleting an order removes its link to a conversation; the conversation stays.
- Deleting a conversation or a message empties the link of a place in line to it; the place stays (`waiting-link.ts`).

## Bot answers (`/admin/inbox/bot-answers`, #1206)

What the [website chat](../design/inbox-chat-waiting-list/chatbot.md#how-staff-improve-it) answers, and the questions it did not know. Everybody with `inbox.read` can look and try a question. Changing needs `inbox.manage`; the page says so to the others. It works also while the chat is off, and Settings, Website chat has a button to it.

- **The list** has all answers at once, at most some tens: All, From shop data, Texts, Turned off and Not understood. It shows where the answer comes from, how often it was asked in 30 days and how many said that it helped. Search and pages work in the browser.
- **The preview** shows what customers read now in both languages, or would read when the answer is turned off, and the words that lead there. The shop's facts have a name of the place to change them, such as Products.
- **Edit.** A live answer has only an extra sentence after the facts. Questions that come with the program cannot be changed; only the shop's own can. When only one language changed, the form says to check the other.
- **A colleague saved first.** What was typed stays, theirs stands under a field that both changed, and the next save goes on top of it.
- **New answer.** It can be saved unfinished when "The bot uses this answer" is not ticked. The list then says which language is missing. The key of the form makes sure that another try after a lost answer makes no second one.
- **Turn off.** The bot still recognises the question, says that it cannot answer and offers a person.
- **More** has "Use the original text" for a changed text, and "Delete" for an own answer. Both ask first.
- **Not understood.** Choose the answer that fits and the words that decide, or write a new answer, or ignore the question. All three delete it. A new answer shows the customer's question only to read, so it is not saved again by accident. When the question still leads elsewhere after teaching, a note says where. A change that fails after the person opened something else says so above the list. A chosen answer or typed words that are not saved are kept until the person says to discard them: another question, view or page asks first (#1518).
- **Try a question** shows the answer in Finnish or English, the words that found it and the buttons under it. Nothing is counted or kept.
