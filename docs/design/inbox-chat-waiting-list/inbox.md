---
status: future
area: design
code:
  - src/app/admin/ui
  - src/app/admin/inbox
  - src/app/admin/portal-auth.ts
last_verified: 2027-01-01
---

# The inbox: what staff see and do

Approved by the owner on 30 December 2026. Start with [README.md](README.md). **Built in [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203):** the list, reading, answering, Close, Later and watching, as [the product page](../../product/inbox.md#the-screen-admininbox-1203) says, and the rows on Today and the bell alert. Notes and calls came with [#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204). So did ready texts, orders, blocking and deleting. The questions to the bot, “Who is writing?”, and Call, “I called” and “Sent as text” came with [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205). Call and Text message beside the customer's number came with [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211). **Not built:** choosing a saved customer who is not suggested, without making an order, and, until after the release, giving a conversation to a colleague and a sound for a new message ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)).

Staff should reach the next waiting customer, see the order and answer without leaving one screen. The people in the prototype are made up. This file is about the website chat. Messenger and WhatsApp come later, in a feature of their own.

## Who uses it

| Person | When | What they need most |
| --- | --- | --- |
| Staff at packing or pickup | On the phone, in short breaks, hands busy | Who waits longest, big buttons, ready texts |
| Manager | At the computer, morning and evening | Everything that waits, orders beside the chat, give to a colleague (not built yet, [#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)) |
| Customer, often an older person | In the chat window on the website, with the phone number beside it | A clear answer in their language, nothing new to learn |

## The screens

| Screen | What it shows | Main action |
| --- | --- | --- |
| List | Name, first words, waiting time and how many messages are new to you. Views: Needs reply, Mine, Answered, Later, Closed, All | Open the longest wait |
| Conversation | Messages, notes and events in time order, and the writing box | Send |
| Customer | Contact, note, open and earlier orders, who has the conversation | New order |
| Find the customer | People who may match, or make a new customer | Choose one |
| Ready texts | Texts filled in from the order, in the customer’s language | Put one in the writing box |

On a computer the list, conversation and customer stand side by side. Below about 1,180 pixels the customer opens as a side panel. On a phone each one fills the screen. Inbox sits in Menu with its count, and its people are among the rows on Today, so the five approved tabs stay. The Today tab itself has no number.

## Where a conversation can be

| View | Meaning | How it gets there | How it leaves |
| --- | --- | --- | --- |
| Needs reply | The customer wrote last | A new message | Staff reply, write down a call, close it or set it for later |
| Answered | Staff wrote last | Staff reply | The customer writes, staff close it, or 30 quiet days pass |
| Later | Hidden until a chosen time | Staff choose a time | The time comes, or the customer writes |
| Closed | Nothing left to do | Staff close it, or 30 quiet days pass after an answer | The customer writes again (in the website chat within 30 days of their last message, else as a new conversation), or staff open it |
| Mine | Given to me | I take it or answer first. Giving it to somebody else is not built yet | Someone else takes it |
| All | Everything except blocked people | – | – |

## New messages and unread

Two different things are easy to mix up. **Needs reply** is shared: nobody has answered the customer yet. **New** is personal: you have not seen the message yet. Opening a conversation removes “New” for you, but it stays in Needs reply until somebody answers.

| What happens | New, for you | Needs reply, for everybody |
| --- | --- | --- |
| A customer writes | The row is bold and shows “1 new” | Yes, with the waiting time |
| They write once more | “2 new” | Yes. The waiting time still counts from the first message |
| You open the conversation | Gone. A line “New” stands above the first new message | Still yes |
| A colleague opens it | Stays for you | Still yes |
| You or a colleague answer or close it | Gone for everybody | No |
| You press “Mark as unread” | Back, only for you | Still yes |
| A message arrives in the conversation on your screen | Counts as seen at once | Yes |
| The customer has not seen your website answer in 10 minutes, or ended the chat on their device before they saw it | Nothing new | Comes back, marked “Answer not seen” |

- **The number in the menu counts people who need a reply**, not new messages. Decided on 30 December 2026. If it counted new messages, one look would make it zero and the customer could be forgotten.
- **Inbox opens with no conversation chosen.** Otherwise the first message would count as seen before anybody looked.
- **On a phone, a message counts as seen only when the conversation fills the screen**, not when the list is open.
- **Customers have the same help.** The chat button on the website shows “1 new” until they open it.

In the prototype, choose Staff, then “Mikko writes one more message” or “Juha answers Mikko”.

## Rules

1. **Oldest first.** Needs reply shows the person who has waited longest at the top, with the waiting time.
2. **New is not the same as Needs reply.** New is personal and goes away when you open the conversation. Needs reply is shared and stays until somebody answers.
3. **A reaction or a deleted message does not reopen a closed conversation.** A real message does.
4. **Replying gives the conversation to you** if nobody has it. Anyone with reply rights can still answer.
5. **No double answers.** If a colleague answered while you were typing, sending stops once, shows their reply and asks whether to send yours too.
6. **Customers are linked, never guessed.** One exact phone match joins the customer, marked “nobody has checked it”. Several matches wait for a person.
7. **A conversation with a phone number makes a customer.** If the number is saved already, the conversation joins that customer, as website orders do today.
8. **Marketing does not go through the inbox.** It needs the customer’s consent and stays outside this plan.
9. **No robot answers.** A person writes every reply in a conversation. The website bot answers common questions before a conversation starts, and only with the shop’s own facts.

## How the work goes

### Two people answer at once

1. A colleague’s reply arrives while you type.
2. Send stops once, shows their reply and keeps your text.
3. You choose **Send mine too** or **Delete my text**.

## How it should feel

- **Calm.** Only waiting time, new messages and trouble have a colour. A new message changes the count and never moves what you are reading.
- **Nothing is lost.** Text stays in the box after a failure, a lost connection or a change of page.
- **Safe to press.** Close, Later and unlinking a customer can be undone for 10 seconds. Send cannot, so blanks in a ready text stop it first.
- **Notes never look like replies.** They have a yellow box, their own button “Save note” and the words “only staff see it”.
- **Enter makes a new line.** Ctrl or ⌘ with Enter sends, so half a sentence never goes out by accident.
- **Plain words.** “Not sent” and “Try again”, never a code.

## What each moment shows

| Moment | What staff see |
| --- | --- |
| Loading | Grey rows in the list’s shape |
| Nobody waits | “Everybody has an answer” |
| Somebody has waited 2 hours when staff answer (#1438) | “Late, waiting …” with a clock in the row, and “Waiting over 2 hours” on Today |
| Nothing found | “Nothing matches” and a button to clear the search |
| Sending | “Sending…”, then “not seen yet” or “seen” |
| Not sent | A red message with “Try again” |
| No connection | A bar at the top; new messages are not shown |
| May only read | Messages without a writing box |

## What the customer notices

- The answer comes in the chat window. If they closed the page, staff call or text.
- After 2 hours without an answer, counted when staff answer, the open chat says that we call or text (#1438).
- The answer comes from Metsänilo, not from a named person, unless staff sign it.
- Ready texts are in Finnish or English, by the language in the customer’s details. Staff can change it.

## For everybody

- Every button works with the keyboard and has a name for screen readers. New messages are read out politely.
- Buttons are 36 px high on a computer and 44 px on a phone. The writing box uses 16 px text, so iPhones do not zoom.
- Colour is never the only sign: waiting, failed and paused also have words.
