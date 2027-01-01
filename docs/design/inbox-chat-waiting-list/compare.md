---
status: future
area: design
code:
  - src/app/admin
  - src/app/[locale]
last_verified: 2027-01-01
---

# Compare what was built with the plan

Use this with [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211). Open the prototype beside the built app: unpack [prototype.tar.xz](prototype.tar.xz) outside the repository and open `index.html`. The first column is the text under "Try a situation", or what to press.

Try each case at 1440 × 900 and 390 × 844. Try the shop in Finnish and English, in every look except classic. Write each difference in [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211), not here. If the plan changes, change it in this folder in the same pull request.

## Waiting list in the shop ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196))

| In the prototype | What we agreed | Picture |
|---|---|---|
| A full day is pressed | Free days first, then "Tell me if Friday frees up" | [PhFull1](screens/PhFull1.webp) [Full1](screens/Full1.webp) |
| The form | "This is not a reservation yet", a name and a number, how long it is kept | [PhFull2](screens/PhFull2.webp) [Full2](screens/Full2.webp) |
| Sent | "Waiting. Nothing is reserved yet", and what happens next | [PhFull3](screens/PhFull3.webp) [Full3](screens/Full3.webp) |
| The day frees up while the form is open | The customer can reserve at once | only in the prototype |
| Shop paused, or season over | No button | only in the prototype |
| Waiting list off in the shop, or on | The button is gone; staff still see everybody | [Set2](screens/Set2.webp) |
| Shop state: some berries full or coming | "Tell me when there are new days", or "when the harvest starts" before it ([#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209)) | [PhSoon](screens/PhSoon.webp) |

## Waiting list in the admin ([#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197))

| In the prototype | What we agreed | Picture |
|---|---|---|
| 1. Kaisa joins the waiting list | She is under Waiting, 2nd in line. No conversation is made | [Wait1](screens/Wait1.webp) |
| Offer another day | The text names only days with enough litres. The place in line stays | [Wait2](screens/Wait2.webp) |
| 2. Somebody cancels 10 L for Friday | "1 person can get them. See who", and a row on the dashboard | [Free1](screens/Free1.webp) [PhToday1](screens/PhToday1.webp) |
| To contact | Kaisa fits. The screen says that Timo is before her but wants 20 L | [Wait3](screens/Wait3.webp) [PhWait1](screens/PhWait1.webp) [PhWait2](screens/PhWait2.webp) |
| Write | A ready text in her language, by WhatsApp or text message. A landline gets a call | [Wait4](screens/Wait4.webp) |
| 3. Two hours pass, no answer | "No answer" keeps her on the list, after the others. The dashboard row and "Ask again" are not built yet ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)) | only in the prototype |
| Make the order | Filled in, with a choice of day, and the place closes with it | [Wait5](screens/Wait5.webp) |
| Contacted | Who was asked, how and when | [Wait6](screens/Wait6.webp) |
| Archive, Undo, Put back, Delete now | The day each record is deleted, 7 days later | [Wait7](screens/Wait7.webp) |
| Availability shows who waits | People and litres for each day; + finds who fits now | [Avail1](screens/Avail1.webp) [Avail2](screens/Avail2.webp) [PhAvail1](screens/PhAvail1.webp) |

## The bot and the chat window ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200))

| In the prototype | What we agreed | Picture |
|---|---|---|
| Open the chat | Says that it is automatic, and shows a way to call | [PhChat1](screens/PhChat1.webp) [Chat1](screens/Chat1.webp) |
| "Do you have bilberries on Friday?" | Live prices and days, and never an order | [PhChat2](screens/PhChat2.webp) [Chat2](screens/Chat2.webp) |
| "How do I make a pizza?" | A polite no | [PhChat3](screens/PhChat3.webp) |
| "The berries were mouldy" | Goes to a person at once | [PhChat4](screens/PhChat4.webp) |
| Connection lost, or back | The text is kept | only in the prototype |
| "How can I pay?" after a change in Settings | The bot, How it works and the confirmation say the same | [Set3](screens/Set3.webp) |

## The inbox ([#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203))

| In the prototype | What we agreed | Picture |
|---|---|---|
| Open Inbox | No conversation chosen, longest wait first | [Inbox1](screens/Inbox1.webp) [PhInbox1](screens/PhInbox1.webp) |
| Open Mikko | "New" is gone for you, and he stays under Needs reply | [Inbox2](screens/Inbox2.webp) [PhInbox2](screens/PhInbox2.webp) [PhInbox3](screens/PhInbox3.webp) |
| Mikko writes one more message | The row is bold with the number of new messages | only in the prototype |
| Juha watches the chat today | Everybody sees the name. Take over, Stop | only in the prototype |
| Juha answers while you write | His answer shows, and your text stays | [Inbox8](screens/Inbox8.webp) |
| Somebody who may only read | No writing box and no buttons that change something | [Inbox9](screens/Inbox9.webp) |
| Write down a call | Counts as an answer, only for staff ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)) | [Inbox3](screens/Inbox3.webp) |
| Ready texts | In the language of the customer ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)) | [Inbox4](screens/Inbox4.webp) |
| New order, Link an order | Linked to the conversation, and a reply waits ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)) | [Inbox5](screens/Inbox5.webp) |
| Block, Delete conversation | Delete asks for a reason. The customer and orders stay ([#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204)) | [Inbox6](screens/Inbox6.webp) |

## Write to staff ([#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205))

| In the prototype | What we agreed | Picture |
|---|---|---|
| Customer writes to staff | Message, number and name are required | [PhStaff1](screens/PhStaff1.webp) [PhStaff2](screens/PhStaff2.webp) |
| Two people, one phone number | Four answers in the yellow box of the order forms; nothing changes before one is given | [Inbox7](screens/Inbox7.webp) |
| 10 minutes pass, answer not seen | Back under Needs reply, with Call, Write as text message, "I called" and Sent as text | [Inbox10](screens/Inbox10.webp) |
| Customer closes the page | The same, after 10 minutes. At once only after "End the chat on this device" | only in the prototype |

## Bot answers and settings ([#1206](https://github.com/ttran1410/metsanilo-platform/issues/1206))

Built. The differences that stay are in [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211).

| In the prototype | What we agreed | Picture |
|---|---|---|
| Bot answers | Where each answer comes from, how often it was asked and helped | [Bot1](screens/Bot1.webp) |
| Not understood | Teach the bot with words from the question | [Bot2](screens/Bot2.webp) |
| Try a question | Saves and counts nothing | [Bot3](screens/Bot3.webp) |
| Settings, Website chat | Three switches, built in #1199, #1205 and #1210, and the promised reply time (#1206) | [Set1](screens/Set1.webp) |

## The list and the inbox together ([#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207))

| In the prototype | What we agreed | Picture |
|---|---|---|
| 1. Kaisa writes to staff, then joins | Linked by itself. She does not move to Needs reply because of the list | [Link1](screens/Link1.webp) |
| Write | "Send in the chat" is first | [Link2](screens/Link2.webp) |
| 3. Kaisa answers yes | Needs reply, and one row on the dashboard | only in the prototype |
| The same number on another device | "Same number", and staff decide | only in the prototype |

## Orders in the chat ([#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210))

Built. The differences that stay are in [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211).

| In the prototype | What we agreed | Picture |
|---|---|---|
| Customer reserves in the chat | It reads the words and asks only for what is missing | [PhOrder1](screens/PhOrder1.webp) |
| The summary | Every fact can be changed, and the price and Confirm are always in view | [PhOrder2](screens/PhOrder2.webp) |
| Confirm | The same confirmation as on the website, with the private link | [PhOrder3](screens/PhOrder3.webp) [PhOrder4](screens/PhOrder4.webp) |
| The day fills before they confirm | No order. Other days, the waiting list, or staff | [PhOrder5](screens/PhOrder5.webp) |
| For staff | "To confirm, from the chat" | [Today1](screens/Today1.webp) |
| Customer opens the link: confirmed, ready, review | The page follows the order | only in the prototype |

## Limits and cleanup ([#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194))

These have [a prototype of their own](limits-and-cleanup/README.md). The owner approved its four proposals on 31 December 2026.

| In the prototype | What we agreed | Picture |
|---|---|---|
| Settings, after 1194 | "Deleted by itself" names request counts. A profile is never erased by itself | [Settings](limits-and-cleanup/screens/settings-computer.webp) |
| Audit log, one cleanup | By System, with what started it and counts only | [List](limits-and-cleanup/screens/audit-list-computer.webp) [Entry](limits-and-cleanup/screens/audit-entry-computer.webp) |
| Waiting list form, too many requests ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196)) | The shop's number comes first, and the name and number stay | [English](limits-and-cleanup/screens/waiting-form-en-phone.webp) [Finnish](limits-and-cleanup/screens/waiting-form-fi-phone.webp) |
| Chat, too many messages ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200)) | One line with the shop's number, and the message stays | [Chat](limits-and-cleanup/screens/chat-fi-phone.webp) |

## Where the pictures are out of date

Found in the comparison of 31 December 2026 ([#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211)). What is built stays; the pictures were not made again.

- The chat does not start with "Reserve here", and its first questions have "How do I pay?" in place of "How do I change or cancel?". For a free day the bot says how many litres are left, not the prices.
- Days in the admin have no weekday, as in the rest of the admin. The Today tab on a phone has no number. The inbox does not show the customer's level.
- The preview of the waiting list leaves out Conversation when the person has none. After Make the order, nothing reminds staff to tell a customer without a linked chat.
- Moving an order to another day does not say "1 person can get them". The bell and the dashboard tell staff.
- For a landline, Write offers a call, not a text message or WhatsApp.
- The pictures have no "Write as text message", no late mark and no hours in Settings (#1438).

**Not built yet** ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)): the row "No answer in 2 hours" on the dashboard, "Ask again", the sound for a new message, and giving a conversation to a colleague. Smaller differences that will be fixed are in [#1376](https://github.com/ttran1410/metsanilo-platform/issues/1376).

## Not in the prototype

These are only in the text, so check them against the rules:

- The privacy notice, and the conversation shown on the order page and the customer page.
- Erasing and joining customers, and the retention script.
- Every row of [side-effects.md](side-effects.md).
- The other parts of the dashboard, New order and Settings. They stay as they are.
