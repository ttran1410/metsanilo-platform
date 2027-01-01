---
status: future
area: design
code:
  - src/app/[locale]
  - src/domain/availability.ts
  - src/domain/payment-methods.ts
  - src/domain/payment-method-names.ts
  - src/domain/storefront-offer.ts
  - src/domain/chat
  - src/app/api/public/chat
  - src/app/[locale]/_shop/use-chat.ts
  - src/app/[locale]/_shop/chat-order-words.ts
  - src/app/[locale]/_looks/sato/chat-order.tsx
  - src/app/api/admin/chat
  - src/app/admin/inbox/bot-answers
  - src/domain/inbox/visitor.ts
  - src/app/[locale]/_shop/use-conversation.ts
  - src/domain/visits-report.ts
last_verified: 2027-01-01
---

# Website chatbot

Approved by the owner on 30 December 2026. A sound for new messages is not built ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)). **Built:** the answers without a screen (`src/domain/chat`, [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198)), the one payment text, and the customers' API with its limits, counts and the switch in Settings ([#1199](https://github.com/ttran1410/metsanilo-platform/issues/1199): `/start`, `/questions` and `/feedback`). The chat window of the new looks ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200)), and writing to staff in it, with its part of the privacy notice ([#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205)), with its part in the inbox. Staff's own version of the answers, its page Bot answers and the promised reply time ([#1206](https://github.com/ttran1410/metsanilo-platform/issues/1206)). Orders in the chat, with their own switch ([#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210)). All three switches are off until the owner turns them on ([#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208)).

A chat on the shop’s own website. It answers by word lists and the shop’s own data, without AI, so it can never invent a price. A person is always one press away, and the phone number is always visible.

## What it will not do

- It does not replace the phone. Many of your customers are older and prefer to call, so the number stays visible in the chat at all times.
- It does not change or cancel a reservation. It only makes a new, simple one.
- It does not tell anyone about a reservation, because it cannot check who is asking.
- Going live is planned before summer 2027, when the season starts.

## Ideas we compared

| Idea | Good | Problem | Extra cost |
| --- | --- | --- | --- |
| A. Buttons only | Never misunderstands | Customers cannot ask in their own words | €0 |
| **B. Buttons and typed questions, matched by word lists** | Every fact comes from the shop’s data. It cannot invent a price | Misses unusual wording. Staff add words over time | €0 |
| C. B, with AI choosing the topic | Understands more wording. Facts still come from the shop | Customers’ text goes to another company, so the privacy notice must name it | About $0.30 to $12 for 1,000 questions, depending on the model |
| D. AI writes the answers | Sounds the most natural | Can promise a wrong price or day | Similar to C or more |
| E. Buy a ready chat, such as Tidio or Crisp | Quick to start | A second inbox and its own cookies. Does not know free days | Their monthly fee |

We recommend B now, and C only if the list of missed questions shows that words are not enough. The cost of C is an estimate: 1,500 tokens in and 300 out for each question, at Claude’s list prices on 30 December 2026.

## What it answers, and where each answer comes from

There are two kinds of answer. A **live** answer is built from the shop’s data at that moment, so a new price or a full day changes it by itself. A **text** answer is a sentence that staff can edit. The text answers are the shop’s knowledge base: a small list inside the admin, not a separate system.

| Question | Kind | Comes from |
| --- | --- | --- |
| Which berries are there now? | Live | Products and Availability |
| What do they cost? | Live | Products: each size, its price and the price per litre |
| Which days are free? | Live | Availability: litres left on each day |
| Is there bilberry on Saturday? | Live | Availability, for that berry and day |
| Where and when do I collect? | Live | Settings: pickup place, instructions and time |
| When does the season start? | Live | Sale periods of each product |
| What is your phone number? | Live | Settings: contact details and hours |
| Do you deliver? | Text | How it works page |
| How do I reserve? | Text | How it works page |
| How do I pay? | Live | The payment methods in use in Settings, see How customers pay |
| How do I change or cancel? | Text, offers a person. While “Customers can follow their order” is on, it also names the page of the order (#1402). A text by staff stays as they wrote it | How it works page |
| Are the berries cleaned? | Text | About page |
| Where do they come from? | Text | About page |
| How do I become a picker? (#1471) | Live: the sentence and a button to the page Become a picker while it is on. While it is off, no link, and it offers a person | Settings, Storefront, Pages |
| Can I order a large amount? | Text, offers a person | New text for you to check |
| Is my reservation confirmed? | Always a person | – |
| Allergy, mould, bad quality, missing or wrong order, refund | Always a person | – |

The picker answer, approved by the owner on 1 January 2027:

| “Become a picker” | Finnish | English |
| --- | --- | --- |
| On, with the button “Tule poimijaksi” / “Become a picker” | Voit tulla mukaan poimijatiimiimme. Tarkistamme marjojen laadun ja ostamme ne, jotka kelpaavat. Ilmoittaudu, niin soitamme sinulle. | You can join our picking team. We check the quality and buy the berries that pass. Sign up and we will call you. |
| Off | Emme ota nyt uusia poimijoita. Jos haluat kysyä lisää, kirjoita viesti tai soita meille. | We are not taking new pickers now. If you want to ask more, write a message or call us. |

Only words about working as a picker lead there. “Poimijat”, “picked” and “Kuka poimii marjat?” ask where the berries come from.

When online reservations are paused or the season is over, the bot says so first and never shows days that cannot be reserved. During a pause no answer or button says “Available”; “When does the season start?” then adds only when a coming harvest starts.

### How it understands a typed question

1. It looks for a word that must go to a person, such as “home” (mould) or “allergia”. If it finds one, it stops there.
2. It looks for a berry and a day. “Lauantaina”, “keskiviikoksi”, “tomorrow”, “5.8.”, “5. elokuuta” and “5 August” become dates. Times, prices, weights and several days together do not. A question that is only about the time of day, such as “What time is it?” or “Paljonko kello on?”, is not about the shop; “What time is pickup?” is (#1471). A date only says when: “Can I pick up on 5 August?” is still about picking up.
3. It gives each topic points for the words it finds. Finnish endings are covered: `puhd*` finds puhdas and puhdistettu. Small typing mistakes in long words are accepted, but a berry’s name or a word that starts with “poimi” is never read as a mistake for another word. A typing mistake that this does not find, such as “bluberries”, is in the word lists.
4. One clear winner gives the answer. Two equal topics give “Do you mean one of these?” with buttons.
5. No winner gives “I cannot answer that”, what the bot can answer, three common questions and the way to staff. It never asks the customer to try again and again.

In the prototype, 78 of 79 test sentences in Finnish and English reached the expected answer. The other one, “Mitä mustikat maksaa”, shows the price together with the free days. The sentences were made up, so real customers will find more gaps. They are in `tests/chat-answers.test.ts`, which the built answers pass, together with the questions below that are not about the shop.

The words of a berry come from its names in the shop: “Mustikka” finds mustikkaa and mustikoita. A few other names, such as “blueberry” and “sieni”, are in the word lists.

### Questions that are not about the shop

| The customer asks | The bot says | Staff see it |
| --- | --- | --- |
| Clearly something else: “How to make a pizza?”, weather, jokes | “This is not about our berry shop, so I do not answer it”, and what it can help with | No |
| Unknown, but maybe about the shop: “Do you have gift cards?” | “I cannot answer that”, what it can help with, and “Write to our staff” | Yes, under Not understood |

The bot knows the first kind from a short list of words that staff can add to. It also stops when it finds only a general word, such as “how much”, beside a word it does not know. So “How much is a car?” does not get the price of berries.

In a test with 30 such questions, 27 got no shop answer. The other three were a sum and “What time is it?” in two languages; the time of day has had its own rule since #1471. AI would catch more of these, but it is not needed to start.

## The bot makes a simple order

The bot collects the facts, shows a summary and makes the order only after the customer presses the last button, “Send reservation request”, called Confirm below. It uses the same order function as the reservation page, so the same rules decide.

1. The customer writes “I would like 10 litres of bilberries for Thursday”, or presses “Reserve here” under an answer.
2. The bot reads the berry, the litres and the day from the words. It asks only for what is missing, one question at a time, with buttons.
3. It asks for pickup or home delivery.
4. It asks for a name and phone number. For delivery it also asks for the address.
5. It shows everything with the price. Each fact has a Change button. The price stands right above the last button, and both stay in view while the rest scrolls.
6. The customer presses “Send reservation request”. The server checks the litres again and makes the order.
7. The customer sees the same confirmation as on the website: number, status, berry, day, place, price and how to pay. Under it is the private link to the reservation page, with a button to send or copy it. The customer follows the order there and writes the review there later.
8. Staff see “To confirm, from the chat” on the dashboard, and confirm it like any other website order.

Before step 6 nothing is saved and no litres are held. The bot says so if the customer stops. After a lost answer nobody knows, so it says “We may already have your reservation” instead, with the ways to contact the shop.

| When | What the bot does |
| --- | --- |
| The words are a question, such as “Is there bilberry on Friday?” | Answers it from the live days and never starts an order. The buttons are “Reserve here” and “Write to staff”, which opens a conversation in the Inbox |
| The customer asks something in the middle of an order | Answers, then continues the order |
| The day is full | Offers the free days, and “Tell me if Friday frees up” |
| Somebody else takes the last litres before Confirm | Makes no order, keeps all details and offers other days. If the customer still asks for that day, it offers the waiting list, or staff get a message with the berry, litres and day filled in |
| An amount we do not sell, such as 7 litres | Says which bucket sizes there are |
| More than any day has left | Offers a smaller amount or “Write to our staff” |
| Home delivery | Makes the order and says that staff agree on the delivery fee |
| Allergy, mould, a complaint, or a person is asked for | Stops the order and hands over to staff in the Inbox |
| Changing or cancelling an order | Hands over to staff in the Inbox. “I can’t come” is also on the reservation page, and staff approve it |
| Two berries | One order for each berry, as on the website today. “Reserve another berry” keeps the name and number |
| The shop is paused or the season is over | No order |
| Confirm is pressed twice | One order |
| The price changed after the summary was shown | No order. The summary comes again with the new and the old price, also when it is lower, and the customer sends again |
| The size has other litres now | No order. When the same litres can still be made, as above. Otherwise the bot says what the size was and is now, and that no reservation has been made (#1402). Then it says which sizes there are and asks how much. The name and number stay |
| The connection breaks after Confirm | “Send again” makes no second order, also after a change |

An order from the chat makes a customer, or joins the one with that number, as website orders do today. It makes no conversation, because nobody waits for an answer. When the same browser has a conversation with the same phone number, the order is linked to it, as for the waiting list; the owner accepted this on 31 December 2026.

### How it is built

| Part | Detail |
| --- | --- |
| Reading the facts | `POST /questions` also takes the draft: berry, litres, day, pickup or delivery. It returns the draft and the next question. The draft stays in the browser. The server side is built ([system](../../architecture/system.md#website-chat-answers)) |
| Name, phone and address | Sent only with Confirm, never with a question |
| Making the order | `POST /api/public/chat/orders` checks the switch and the limit, then calls `submitOrder` (built). It needs `shownSubtotalCents` and `shownVolumeMl`, the price without delivery and the litres in the summary. `409 PACKAGE_CHANGED` means that they are no longer right: show the new summary and ask again (#1365). `INVALID_QUANTITY` is handled the same way |
| One order only | One `idempotencyKey` for the whole reservation, also after “Change”, as on the reservation page. If a request was saved but its answer was lost, a changed one gets `IDEMPOTENCY_CONFLICT`: the customer is asked to contact the shop, and there is no second order. A reservation started again in the same open chat after a lost answer keeps the key too. A new key comes after a confirmed reservation, or once the customer has read that conflict and stopped. Decided on 31 December 2026 |
| Where it came from | The order source stays `WEBSITE`. A new empty-by-default column, `orders.entry_point`, holds `CHAT` (built, migration 0080) |
| Visits report | Leaves chat orders out (built). The chat uses `submitOrder`, so their history has the actor `public`, like a web shop reservation. `src/domain/visits-report.ts` leaves out every order with an `entry_point` |
| Switch | Settings, Website chat, “Customers can reserve in the chat” (built, `shops.chat_orders_enabled`). Off by default, and shown while the chat is on |
| Private link | Made together with the order, as in the reservation link plan. The answer to Confirm carries `linkPath` (built) |
| Same confirmation | `Receipt` of the look draws both, so they cannot say different things (built) |

The reservation page stays the main way to reserve. “Open the reservation page” is always beside “Reserve here”.

## How customers pay

Decided on 30 December 2026: cash, bank transfer or MobilePay, at pickup or delivery. With these three in use, customers read:

- **English:** You don’t need to pay anything in advance. You can pay in cash, by bank transfer or with MobilePay when you collect your berries or when we deliver them.
- **Finnish:** Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, tilisiirrolla tai MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle.

You change this in one place: Settings, Payment methods. That page already exists, so no new setting is needed. The text is made from the methods in use there by one function, `paymentText`. The bot, How it works, the confirmation, the reservation page and Settings all use it.

Card and Other are in use by default. Turn Card off if you do not take it, or customers will read that they can pay by card. Other is for staff only and is never shown to customers. The last method in use cannot be turned off.

## Who watches the chat today

Decided on 30 December 2026: one named person each day, and “We usually answer the same day”.

The person who watches answers the messages that day. The name is only an agreement between staff. Customers never see it.

1. In the morning the dashboard and the Inbox say that nobody watches today.
2. The person whose turn it is presses “I’m watching today”. The name comes from the login, and everybody in the Inbox sees it.
3. That person opens Needs reply during the day and answers. The menu number shows how many people wait.
4. Before going home, the person checks that Needs reply is empty.
5. The next day, by Finnish time, the name is gone and step 1 starts again. No timer is needed, because the name is saved with its date.

| What happens | What the system does |
| --- | --- |
| The person has to leave | They press “Stop”, or a colleague presses “Take over”. Everybody sees the change |
| Nobody presses the button | Messages still arrive in Needs reply and in the menu number, for everybody. The dashboard keeps the row “Nobody watches today” |
| Two people press at the same time | The first press counts. The other person sees that name and can press “Take over” |
| A colleague wants to answer too | They can. Watching locks nothing |
| Nobody can answer today | Turn off messages to staff in Settings, Website chat. The bot still answers, and customers see the phone number |
| A message comes late in the evening | It waits in Needs reply for the next morning |

The page never sends a name. The server already knows who is logged in (`actor.userId`), and takes the display name from Users. Watching does not lock anything: everybody with the right to answer can still answer.

### How staff improve it

A page called **Bot answers**, a view inside the Inbox, lets a manager:

- edit a text, add a sentence to a live answer, or turn a question off;
- add a new question and answer in both languages;
- type a question and see what the bot would say and which words it used;
- see the questions it did not know, and choose which words should lead to which answer;
- turn off the whole chat, or only the messages to staff or the orders, in Settings under Website chat.

**What staff can never change (built in #1206).** A live answer always comes from the shop's data at that moment. Staff's sentence is one more line after the facts. It is left out while the shop is paused, after the season, when the bot asks which berry, and while the shop takes no new pickers.

- A sum of money is refused in the sentence of a live answer, and in any text that names a berry of the shop. The program cannot understand a sentence, so “Friday is full” could still be written; the real days stand first.
- A word is refused when it leads to another answer, names a berry, is an everyday word, or always goes to a person.
- `matchQuestion` first finds the topic without staff's words. Complaints and asking for a person stay as they are. When the question fits another answer too, the bot asks “Do you mean one of these?”, and the berry stays with the choice. A berry that is only named is not a question about it: “Säilyykö mustikka jääkaapissa?” gets the answer that staff taught.
- Words that are not about the shop count only when the bot would not know the question otherwise.
- A turned-off answer is still recognised. The bot says “I cannot answer that” and offers a person, its buttons go, and the question is counted but not kept as missed.

## How it looks and behaves

It follows the rules of the approved storefront looks: normal text 19 px, nothing under 17 px, buttons with words, and touch areas of at least 48 px. It takes its colours, fonts, buttons and fields from the look the shop uses.

| Part | Behaviour |
| --- | --- |
| Button | “Kysy meiltä” or “Ask us”. On a phone it is a bar at the bottom that covers nothing. On a computer it is a button in the top menu. On a reservation step with “Continue” or “Send” it is a line in the help box, so it never covers them. |
| Phone | The chat fills the screen. |
| Computer | A panel in the corner. The page behind it still works. |
| Top bar | The name, “Automatic assistant”, a Call button and Close. |
| First message | Says that it is automatic, not a person, and what it can answer. Six common questions are buttons: berries now, prices, free days, pickup, payment and delivery. A question that staff turned off is left out. |
| Answers | Short. Prices, days and berries are shown as rows, not long sentences. |
| After an answer | Up to three useful next steps, and “Did this help?” |
| Write to staff | Always visible, at the bottom or as the main button. |
| Long answers | The page stops at the start of the answer, so nobody has to scroll back up. |
| Lost connection | Says so and keeps the text the customer typed. |
| Keyboard and screen reader | Enter sends, Escape closes, and new answers are read aloud. |

It never opens by itself, plays no sound and does not pretend to type.

## How it connects to the inbox

The website chat is one more channel in the same inbox, beside Messenger and WhatsApp. Staff learn one screen, and the bot never writes in a conversation with staff.

If a day is full, the bot’s answer has the button “Tell me if Friday frees up”. It opens the waiting form and creates no conversation. See All three together.

1. The customer presses a button or types a question.
2. The bot finds the topic and reads the price, day or place from the shop. Only a daily count is kept.
3. The customer writes to staff: message, phone number and name, all required. From here the bot is silent.
4. The conversation is in the inbox under Needs reply, with what the bot was asked before.
5. The answer appears in the chat. If the page is closed, staff see "Not seen yet", and call or text.

| Moment | What the inbox does |
| --- | --- |
| The customer writes to staff | A conversation opens under Needs reply, marked “Website chat”. A short summary shows what they asked the bot and which topic each question reached. |
| The phone number is new, or belongs to a customer | A new number makes a new customer. A saved number joins that customer, marked “nobody has checked it”. Staff say who is writing, see [side-effects.md](side-effects.md#two-people-one-phone-number). The chat never changes what is saved about the customer. |
| The customer asks about a reservation | Staff give order details only by calling or texting the number on the order, never in the chat. Anyone could type someone else’s number. |
| Staff answer | The chat button shows “1 new”. The mark changes from “Not seen yet” to “Seen” when the customer reads it. |
| Not seen after 10 minutes, or the page is closed | After 10 minutes the conversation comes back to Needs reply, marked “Answer not seen”, at once if the customer ended the chat on their device. The inbox then offers Call, “Write as text message” with the unseen answers, “I called” and “Sent as text”, so staff write down how they answered. A landline has only Call and “I called”. |
| No answer in 2 hours, counted in the hours when staff answer (#1438) | Staff see it as late in the inbox and on the dashboard, and a customer with the chat open reads that we call or text. See [inbox](../../product/inbox.md#waiting-too-long-1438). |
| The customer writes again within 30 days on the same device | The same conversation opens again. |
| The customer writes later from Messenger | It is a separate conversation. Both are linked to the same customer once staff confirm who it is. |

There is no 24-hour limit here, because the channel is our own.

### How staff notice a new message

The menu number and the bell show it. A sound while the admin is open is not built: the owner decided on 31 December 2026 that it waits until after the release ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)). Nothing reaches a phone that is locked. Phone alerts are possible later as their own step; on an iPhone they work only after the admin is added to the Home Screen.

## Data types and tables

The chat is a new channel, `WEB_CHAT`, in the tables of the Technical design tab. A question to the bot is not saved as a conversation. A conversation starts only when the customer writes to staff.

### New tables

| Table | Holds | Kept |
| --- | --- | --- |
| `chat_topics` | Only what staff changed or added (#1206): the two texts, of an own answer also its question, added words, on or off, version. `off` holds words that are not about the shop, `custom:<id>` an own answer | Always. An own answer until staff delete it |
| `chat_daily_counts` | Number of questions per day and topic, and how many said it helped | 15 months |
| `chat_unknown_questions` | The question without numbers, email and web addresses and words that look like names, language, how many times, the day it was first asked | 30 days from the first time |
| `request_limits` | A hash of the visitor’s network address, made with a random value that is new each day and deleted with the row, and a count. The waiting list uses the same table | 1 day |

The first texts live in the code. “Use the original text” only removes the staff version; added words and on or off stay, and so does the row with its version, so an old open form is always noticed.

There is no table for settings. Chat on or off (`chat_enabled`, #1199), messages to staff (`chat_staff_enabled`, #1205), orders in the chat (`chat_orders_enabled`, #1210) and the promised reply time (`chat_promise_fi`, `chat_promise_en`, #1206) and the hours when staff answer (`chat_answer_days`, `chat_answer_from`, `chat_answer_to`, #1438) are columns of `shops`, saved with the shop's other settings.

### The answer

The server sends parts, not ready HTML, so the same answer fits every shop look.

```ts
type TopicKey = "now" | "price" | "days" | "berry" | "pickup" | "season" | "contact"
  | "delivery" | "reserve" | "pay" | "change" | "clean" | "origin" | "picker" | "large" | `custom:${string}`;

type ChatAnswer = {
  topic: TopicKey | null;       // null: not understood, or only a person answers it
  blocks: ChatBlock[];
  next: ChatButton[];           // three at most; every free berry for “Which berry would you like?”
  staff: boolean;               // offers to write to staff and to call, beside the next steps
  askHelped: boolean;
};

type ChatBlock =
  | { kind: "text"; text: string }
  | { kind: "berries"; items: { productId: string; name: string; imageUrl: string | null; priceCents: number; volumeMl: number;
      state: "available" | "full" | "upcoming" | "ask" | "over"; from?: string }[] }   // from: only while the harvest has not started, also when sold in advance (#1449)
  | { kind: "prices"; items: { productId: string; name: string; sizes: { volumeMl: number; priceCents: number }[] }[] }
  | { kind: "days"; productId: string; name: string; items: { date: string; remainingMl: number; reason?: "full" | "few" | "closed" }[] }
  | { kind: "place"; name: string; address: string; time: string; note: string | null }
  | { kind: "contact"; phone: string | null; email: string | null; hours: string | null };

type ChatButton =
  | { kind: "topic"; topic: TopicKey | "mine" | "list"; productId?: string; label: string }
  | { kind: "link"; page: "reserve" | "how" | "about" | "picker"; productId?: string; label: string };

type StartConversation = {      // built in #1205
  visitorKey: string;           // 64 hex letters that the browser made; the server moves it to the cookie
  idempotencyKey: string;
  name: string;
  phone: string;
  message: string;              // 1,000 characters at most
  trail: { question: string; topic: TopicKey | null }[];   // ten at most
};
```

The trail holds only the customer’s questions and topic names. The server writes the summary for staff from it, so nobody can make it look as if the bot promised a price.

## API

### For customers, under `/api/public/chat`

| Method and path | Purpose |
| --- | --- |
| `GET /start?locale` | First message, a notice when the shop is paused or the season is over, six common questions and the shop's contact. `writeToStaff` has the country of a phone number while customers can write to staff, else null |
| `POST /questions` | A typed question or a chosen topic; returns `ChatAnswer` |
| `POST /feedback` | “Did this help?” |
| `POST /conversations` | Write to staff with a message, a name and a phone number, all required; sets the cookie with the visitor’s key |
| `GET /conversation` | The newest 100 messages of the visitor’s own conversation, how many answers are new, and whether they can write |
| `POST /conversation/messages` | Write more |
| `POST /conversation/seen` | The browser showed the replies |
| `DELETE /conversation` | End the chat on this device; staff keep the messages |
| `POST /orders` | Make the order after Confirm; returns the same confirmation as the website, with linkPath |

No address holds a conversation ID. The server finds the conversation from the visitor’s key, so nobody can try another number and read someone else’s chat.

### For staff, under `/api/admin/chat`

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /topics` | `inbox.read` | All answers with staff's changes, the original texts, and how often each was asked and helped in the last 30 days |
| `GET /topics/{key}` | `inbox.read` | One answer, and what customers read now in both languages |
| `POST /topics` | `inbox.manage` | Add an own answer. `idempotencyKey` is a UUID; `unknownQuestionId` deletes the missed question with the same save |
| `PATCH /topics/{key}` | `inbox.manage` | Change it, turn it on or off, or `original: true`. `expectedVersion` is 0 while nobody has changed it |
| `DELETE /topics/{key}` | `inbox.manage` | Delete an own answer; needs `expectedVersion` |
| `POST /try` | `inbox.read` | Try a question; counts and keeps nothing |
| `GET /unknown-questions` | `inbox.read` | The missed questions of the last 30 days |
| `POST /unknown-questions/{id}` | `inbox.manage` | `TEACH` words to an answer, or `IGNORE`. Both delete the question. Teaching says where the question leads now |

Built in #1206, in `src/domain/chat/staff-answers.ts`. The page is `/admin/inbox/bot-answers` ([how it works](../../product/inbox.md#bot-answers-admininboxbot-answers-1206)). The chat's switches and the promised reply time are in `GET`/`PUT /api/admin/shop-settings` ([settings](../../product/settings-and-themes.md#shop-settings-getput-apiadminshop-settings)), read with `settings.read` and changed with `settings.operational`.

Staff answer customers through the inbox API that is already planned.

| New error code | Status | When |
| --- | --- | --- |
| `TOO_MANY_ANSWERS` | 409 | The shop has 50 answers of its own already |
| `CHAT_OFF` | 409 | The chat, messages to staff or orders in the chat were turned off while the page was open |
| `TOO_MANY_REQUESTS` | 429 | A limit below was reached; the customer sees the phone number |
| `CONVERSATION_ENDED` | 404 | No key, or one that is wrong, older than 30 days, ended or from another shop. The same answer for all |
| `CONVERSATION_OPEN` | 409 | A first message from a browser that has a conversation, for example in another tab. The page shows that one and keeps the text |

### Where the code goes

| Path | Owns |
| --- | --- |
| `src/domain/chat/` | Topics, word matching, building answers, the switches. Uses the catalog and availability functions that the shop pages use |
| `src/domain/inbox/` | The conversation, as for every other channel |
| `src/app/api/public/chat/`, `src/app/api/admin/chat/` | Check the input, call the domain |
| Storefront component | Button and chat window. Takes colours, fonts and buttons from the shop look |
| `src/app/admin/inbox/`, `src/app/admin/settings/` | Bot answers, and the Website chat section |

## Limits and personal data

The shared limit is built ([request limits](../../architecture/system.md#request-limits), [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194)). The chat routes must call it with these values.

| Limit for one visitor | Value |
| --- | --- |
| Questions to the bot | 30 a minute (built, #1199) |
| “Did this help?” | 30 a minute (built, #1199) |
| New conversations | 3 an hour (built, #1205) |
| Messages to staff | 20 in 10 minutes (built, #1205). A wrong form and a repeat of a saved message do not count |
| Orders in the chat | 3 an hour (built, #1210) |
| Content | Plain text only; no files or links that open by themselves |

- **Asking for replies.** The page asks every 5 seconds, only while the chat is open, visible and waiting. It slows to 15 seconds after 2 minutes and to 60 seconds after 10 minutes. The free Vercel plan includes one million function calls a month.
- **Cookie.** One cookie with a random key, set only when the customer writes to staff. It lasts 30 days and page scripts cannot read it. We believe it needs no consent banner, because the chat cannot work without it. The Cookies page lists it (#1205).
- **Privacy notice.** It must say what the chat stores, why and for how long. Written in #1205; the owner accepted the words on 31 December 2026.
- **Bot questions.** They are not linked to a person, and only those the bot did not understand are kept. Before one is kept, `cleanQuestion` takes out numbers and words with digits, email and web addresses, @names, capitalised words the bot does not know, and up to two unknown words after “olen”, “nimeni on”, “terveisin”, “I am”, “my name is” and similar, or before “täällä”, “tässä” or “here”. At the start or after a greeting also after “tässä”, “täällä” and “it’s”: “hei tässä maija” (#1423). When nothing is left, nothing is kept, but the question is still counted.
- **Taught words.** A single word that staff teach from a missed question stays in the word list, without the question or who asked. The privacy notice says so; the owner accepted the words on 31 December 2026 (#1206). A new answer is never filled in with the customer's own sentence.
- **Known limit.** A name typed in lowercase away from those words, as in “voiko maija hakea”, stays. No rule finds every name without a list of all names. That is why missed questions are removed 30 days after they were first asked, however often they come again.
- **Automatic assistant.** The chat says at the start that it is not a person. It is clear for everybody, and EU rules ask for it from AI systems.

## Tests

| Area | Must prove |
| --- | --- |
| Matching | The Finnish and English test sentences; complaint and allergy words always reach a person |
| Facts | Price, day and litres equal the reservation page; paused, full and closed season |
| Writing to staff | Same key twice, wrong phone number, no name, limits, chat turned off in the middle |
| Privacy | No key, a wrong key, another shop’s key; notes and staff names never reach the customer |
| Linking | A new number makes one customer, also when sent twice at once. A saved number joins that customer and changes nothing in the profile. Several matches wait for staff |
| Orders in the chat | No order without Confirm. Confirm twice makes one order. A day that fills in between makes none, and asking for it again offers the waiting list and staff. The chat and the website show the same confirmation and the same link. Questions never start an order. The switch and a paused shop are checked on the server |
| Screen | Five looks, both languages, 320 px to 1,280 px, keyboard, text at 200% |
