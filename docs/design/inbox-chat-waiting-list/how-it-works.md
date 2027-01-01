---
status: future
area: design
code:
  - src/app/[locale]/_looks/classic/order-form.tsx
  - src/app/[locale]/_shop/use-reservation.ts
  - src/app/admin/orders
  - src/domain/orders.ts
last_verified: 2027-01-01
---

# How the three parts work together

Built. Approved by the owner on 30 December 2026. Start with [README.md](README.md), which says what waits until after the release.

The three belong in one plan, but they stay three parts with one link between them. A place in line lives only in the waiting list. A conversation lives only in the inbox. The person connects them, so nothing is saved twice. The chatbot is a door to both.

Joining the waiting list does not create a conversation. Nobody has asked anything yet, so there is nothing to answer.

In the prototype, open “Try a situation” and choose the steps 1, 2 and 3 in order.

```mermaid
flowchart LR
  Full[Full day in the shop] --> List[Waiting list: one place in line]
  Bot[Chatbot answers] -->|day is full| List
  Bot -->|write to staff| Inbox[Inbox: one conversation]
  Bot -->|confirms a simple order| Order[Order]
  List <-->|same person, checked| Inbox
  List -->|says yes| Order
  Order -->|shown beside the chat| Inbox
```

## What goes where

| What happens | Waiting list | Inbox |
| --- | --- | --- |
| A customer asks the chatbot something | – | – |
| A customer presses “Tell me if Friday frees up” | New place in line | – |
| The same, after writing to staff in the same browser with the same number | New place, linked to the conversation | The conversation shows the place. It does not move to “Needs reply” |
| A customer writes “Can I get 10 litres on Friday?” | – | New conversation, and a new customer if the number is not saved yet. Staff can press “Add to waiting list” |
| Staff ask in the chat | Asked | The message is in the conversation |
| Staff ask by text message or WhatsApp from the shop’s phone | Asked | Only a small line, if the person has a conversation |
| The customer answers in the chat | Still Asked | Needs reply |
| Staff make the order | Reserved | The order is linked, and a ready reply waits to be sent |
| Nobody answers | No answer, under Contacted, and the next person is asked | – |
| A customer confirms an order in the chat | – | No conversation. The order is under To confirm, and the customer is in Customers. If that browser already has a conversation, the order is linked to it |

## Four ways we compared

| Idea | Good | Problem |
| --- | --- | --- |
| Only in the waiting list, no link | The simplest | Staff write to a person without seeing that the person asked a question an hour ago |
| Everything in the inbox | One place to look | A conversation has no berry, day, litres or place in line. People who wait would look like people who need an answer |
| Copy it to both | Seen in both places | Two copies soon disagree: “Asked” in one, “Waiting” in the other |
| **One record each, linked by person (chosen)** | Seen in both places, true in both | One more thing to build: the link |

## How we know it is the same person

| Case | What the admin does |
| --- | --- |
| They joined in the browser where they already have a chat, with the same phone number | Links by itself, only a new place |
| They joined in that browser with another number | No link and no suggestion: a family can share a computer. Staff write to the number they gave (decided by the owner on 31 December 2026) |
| Staff press “Add to waiting list” in a conversation | Links by itself |
| The phone number is the same, and the name on the conversation is another one | Asks who is writing, with the same answers as on orders (#1176). See [side-effects.md](side-effects.md#two-people-one-phone-number) |
| Only the phone number is the same | Shows “Same number as a conversation” and asks staff: “Same person” or “Somebody else”. The answer is remembered. Anybody can type any number |
| Nothing is the same | No link. The list works as usual |

A message goes into the website chat only when the place is linked: by the same browser and number, or by staff. The shop never tells a customer who is on the list.

## The workflow

1. A day is full. The customer leaves a name and number. No conversation is made.
2. Somebody cancels, or staff add litres. The admin finds the first in line whose litres fit.
3. **Staff press Write**: in the chat if the two are linked, or by text message or WhatsApp from the shop's phone.
4. The customer answers where the question came. A chat answer is in Needs reply.
5. No: staff press Archive. Nothing in two hours: No answer, and the next person is asked.
6. Yes: **staff press Make the order**. New order opens, already filled in.
7. The place in line closes, the order is linked to the chat, and a ready reply waits. Staff send it. Without a linked chat nothing reminds staff to tell the customer.

The two steps in bold are the ones only staff can do. The admin finds the person and prepares the texts, but it never sends a question or makes an order alone.

## What staff see

| Screen | What is new |
| --- | --- |
| Menu | Inbox is its own item with the number of people who need a reply. Waiting list is under Orders with the number of people to write to. A phone's menu leaves out Orders, so there Waiting list is its own item |
| Dashboard, “Needs you now” | Two kinds of rows: “Free on 6 Aug, Kaisa wants 10 L” and “Kaisa wrote to you”. One person is never in both. If they wrote and berries are free, the inbox row says both. After they answer in the chat, only the inbox row stays |
| Orders, Waiting list | “Conversation” shows if the person has one, with “Open conversation”, and is left out if not. “Write” offers In the chat, Text message and WhatsApp. For a landline it offers a call in place of the last two |
| Inbox, customer panel | A “Waiting list” card beside the open orders: berry, day, litres, place in line and status, with Write and Make the order |
| Inbox, conversation | Small grey lines: joined, asked, no answer, reserved. They are read from the waiting list, not saved as messages |
| After a cancellation | “10 L free on Friday. 1 person can get them. See who”. Moving an order to another day does not say it; the bell and the dashboard then tell staff |

The waiting list stays under Orders because it ends as an order and uses the day’s litres. The inbox is for words, so it does not get a second list inside it.

## Staff work through the waiting list

Every person is in exactly one of four views, so staff see at once who is contacted and who is not.

| View | Who is there | What staff can do |
| --- | --- | --- |
| To contact | Berries are free on the day they want, and nobody has asked yet | Write, Make the order, Archive |
| Contacted | Staff have asked, or the person did not answer | Make the order, No answer or Keep waiting, Archive |
| Waiting | The day is still full, or no new day fits yet, and nobody has contacted them | Offer another day (only with a day), Archive |
| Archive | An order was made, there was no order, or the day has passed | Put back, Delete now |

1. Staff open To contact, or offer another day to somebody under Waiting. The message is ready and names only days with enough litres.
2. After sending, the person moves to Contacted. They keep their place in line for the day they wanted.
3. If they say yes, staff press Make the order and choose the day: the one they wanted or another one.
4. If they say no, staff press Archive. “Undo” and “Put back” repair a mistake.
5. When the day has passed, the person moves to the Archive by itself. It also says if nobody contacted them.
6. Everybody stays in the Archive for 7 days and is then deleted. “Delete now” does it at once, after a question. Orders and conversations stay.

## What the customer sees

| Place | What happens |
| --- | --- |
| A full day in the shop | The free days first, then “Tell me if Friday frees up” |
| The chatbot | Says which days are free, and can make a simple order. If a day is full, the same button opens the same form. The bot asks for a name and number only for an order |
| The form | Name and mobile number. “This is not a reservation yet” |
| The chat window | Only messages. It does not show “You are on the list”, because a computer can be shared |
| When berries free up | A message in the chat, a text message or WhatsApp |

The system never decides that “yes” means yes. “Yes, but only 5 litres” is also an answer, so staff read it and press the button.

## Special cases

| Case | Rule |
| --- | --- |
| The message in the chat is not seen in 10 minutes | The conversation comes back to Needs reply, marked “Answer not seen”. The inbox offers “Write as text message”, with the same words; a landline gets only Call |
| No answer in about two hours | Contacted says so. Staff press “No answer” and write to the next person. **Not built yet** ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)): a row on the dashboard, and “Ask again” for somebody marked “No answer” when litres are free |
| They say yes, but the berries are gone | The order is refused as today. The place stays, and staff can offer another day |
| They wait for two days | Two places, two cards, one conversation |
| They want to stop waiting | Staff press “Archive”. The conversation stays |
| Staff delete the conversation | The place in line stays, without the link |
| Staff press “Delete now” in the Archive, or the 7 days are over | The place, its name and its number are deleted. The grey lines go too. Messages stay for their own time |
| A customer is merged or erased | Orders, places in line and conversations follow in the same step |
| Two staff handle the same person | The second gets “Somebody else changed this”, and no second order is made |
| Staff offered another day, and then the day they wanted frees up | The person moves back to To contact, because staff can now offer the day they wanted |

## Each part works alone

There are three switches. Any mix is safe. A fourth, “Customers can reserve in the chat”, belongs to the chatbot and does not change this table.

| Waiting list | Chatbot | Messages to staff | Result |
| --- | --- | --- | --- |
| On | Off | Off | Button on full days. Staff write by text message or WhatsApp |
| Off | On | Off | The bot answers. A full day is only full. Customers get the phone number |
| On | On | Off | The bot opens the waiting form. No conversations |
| Off | On | On | Bot and inbox. No waiting cards and no waiting button |
| On | On | On | Everything on this page |

Turning a part off hides its buttons in the shop. Staff still see what is already there and can finish it.

## Built once, used by both

| Part | Used for |
| --- | --- |
| Phone number rules (#1157, done) and the phone field with a country | One person, one number, in the list, the chat, orders and customers |
| Request limits | The waiting form, bot questions and messages to staff |
| Ready texts | In the code, in one file for the list, the orders and the inbox (`src/domain/order-message.ts`) |
| Cleanup | One function removes what is too old. It runs when staff open the dashboard, the list or the inbox, and in the retention script. What is too old is never shown, also when the cleanup has not run |
| Erase and merge | One place that covers orders, places in line and conversations |
| Dashboard rows and menu numbers | One shared shape for rows that are not orders |

## How long things are kept

| What | How long |
| --- | --- |
| Name and number on the waiting list | 7 days in the Archive, so at the latest 7 days after the day they wanted (decided on 30 December 2026: 7 days, counted from the Archive). Without a day: until the harvest ends, or 7 days in the Archive, whichever is first ([#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209), 31 December 2026). An order keeps its own name and number |
| Conversation of a customer | Each message 24 months. The customer 24 months after the last closed order or message (decided on 30 December 2026) |
| Messenger conversation of a person we never identify | 3 months |
| Counts without a person | Stay, for the reports |

Each has its own time, and the link does not make one longer. A chat message can say “10 litres on Friday” after the place in line is deleted. The privacy notice must say both times. Somebody who knows the law should read the times and the text before the first part goes live.

## What the tests must prove

- Joining the list never creates a conversation and never changes “Needs reply”.
- The same number alone never links, and never sends anything into a chat.
- The message and “Asked” are saved together. The order, the closed place and the linked order are saved together.
- A person without `waiting_list.read` sees no card in the inbox, and without `inbox.read` no conversation in the list.
- Every mix of the three switches works, also when a switch is turned off in the middle.
- Erasing a customer leaves no name or number in orders, places in line or conversations. A record older than 7 days in the Archive is never shown, even if the cleanup has not run yet.
