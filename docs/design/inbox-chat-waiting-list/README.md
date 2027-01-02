---
status: future
area: design
code:
  - src/app/[locale]
  - src/app/admin
  - src/domain/orders.ts
  - src/domain/customers.ts
last_verified: 2027-01-01
---

# Waiting list, website chat and inbox

Approved by the owner on 30 December 2026. **Built**, with every part switched off until the owner turns it on in Settings ([#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208)). What it does today is in the product pages: the [waiting list](../../product/waiting-list.md) and the [inbox](../../product/inbox.md); the bot is in [chatbot.md](chatbot.md). Feature: [#1192](https://github.com/ttran1410/metsanilo-platform/issues/1192). Added on 1 January 2027 ([#1438](https://github.com/ttran1410/metsanilo-platform/issues/1438)): the unseen answer as a text message and the mark after 2 hours are built. Closing a quiet answered conversation by itself after 30 days is built ([#1515](https://github.com/ttran1410/metsanilo-platform/issues/1515)). Keeping the bot chat over a reload is not built.

**Not built yet**, and waiting until after the release, by the owner on 31 December 2026: a dashboard reminder when somebody asked has not answered in two hours, "Ask again" and a sound for a new message ([#1375](https://github.com/ttran1410/metsanilo-platform/issues/1375)). Giving a conversation to a colleague, the fourth of that ticket, is built. Small differences from the plan are in [#1376](https://github.com/ttran1410/metsanilo-platform/issues/1376). Where the pictures differ from what is built on purpose is in [compare.md](compare.md#where-the-pictures-are-out-of-date).

A customer who finds a full day or has a question reaches the shop from the website, and staff see messages, places in line and orders of one person together.

| File | Holds |
|---|---|
| [how-it-works.md](how-it-works.md) | How the three parts work together: who does what, special cases, switches, storage times |
| [chatbot.md](chatbot.md) | What the bot answers, how it makes a simple order, its API and limits |
| [inbox.md](inbox.md) | What staff see and do, and what "New" and "Needs reply" mean |
| [technical.md](technical.md) | Tables, rules for each event, API, rights. Also what Messenger and WhatsApp need later |
| [side-effects.md](side-effects.md) | What changes or could break in the parts that exist, and what we do about it |
| [limits-and-cleanup/](limits-and-cleanup/README.md) | What people see of the request limits and the cleanup (#1194): what is decided, pictures and its own prototype |
| [compare.md](compare.md) | Every case to try beside the prototype when a part is built |
| [screens/](screens) | The pictures. Names that start with `Ph` are the phone |
| [prototype.tar.xz](prototype.tar.xz) | The clickable prototype, its source and its checks. Unpack outside the repository: `mkdir -p <folder> && tar -xf prototype.tar.xz -C <folder>`, then open `index.html` |

All people, numbers and orders are made up. Where an issue and this folder disagree, the issue wins, and the folder is corrected in the same pull request. Where the plan and the domain rules of the code disagree, stop and ask.

## Decided by the owner on 30 December 2026

| Decision | Built in |
|---|---|
| Many days were full last season, so the waiting list comes first | [#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195) |
| Joining the waiting list makes no conversation ([ADR-0024](../../decisions/0024-waiting-list-and-inbox-linked-by-person.md)) | [#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207) |
| Staff may ask a waiting person in the chat, when the two are linked | [#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207) |
| A place in line is deleted 7 days after it moves to the Archive. Staff see who is contacted and who is not, and can archive or delete ([ADR-0025](../../decisions/0025-storage-times-for-messages-and-waiting-list.md)) | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194), [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197) |
| Each message is deleted after 24 months. A conversation makes a customer, and today's rule decides how long the customer stays (ADR-0025) | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194), [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) |
| No timer before Messenger | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194) |
| "New" is personal, "Needs reply" is shared, and the menu counts people who need a reply | [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203) |
| A phone number and a name are required to write to staff | [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205) |
| One named person watches the chat each day: "We usually answer the same day" | [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203), [#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208) |
| The bot makes a simple order after the customer confirms, and **staff still confirm it** | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| The chat shows the same confirmation and the same private link as the website | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| A question gets an answer and never starts an order. A full day leads to other days, the waiting list or staff. Complaints, allergies, changes and cancellations go to staff | [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198), [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| Orders in the chat have their own switch | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| Customers pay in cash, by bank transfer or with MobilePay, at pickup or delivery. It is changed in Settings, Payment methods | [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198) |
| Website chat first, then Messenger, then WhatsApp. SMS is decided later | – |

Told to the owner and not objected to: no AI in the first version, and no new features in the `classic` look.

## Order of work

| Group | Issues | Waits for |
|---|---|---|
| Base, built | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194) | this folder |
| Waiting list | [#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195), [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197), [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196) | [#1141](https://github.com/ttran1410/metsanilo-platform/issues/1141) and [#917](https://github.com/ttran1410/metsanilo-platform/issues/917) for the shop part |
| Chatbot | [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198), [#1199](https://github.com/ttran1410/metsanilo-platform/issues/1199), [#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200) | [#1139](https://github.com/ttran1410/metsanilo-platform/issues/1139), [#1141](https://github.com/ttran1410/metsanilo-platform/issues/1141), [#917](https://github.com/ttran1410/metsanilo-platform/issues/917) |
| Inbox | [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201), [#1202](https://github.com/ttran1410/metsanilo-platform/issues/1202), [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203), [#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204), [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205), [#1206](https://github.com/ttran1410/metsanilo-platform/issues/1206) | [#1176](https://github.com/ttran1410/metsanilo-platform/issues/1176) for writing to staff |
| Together | [#1207](https://github.com/ttran1410/metsanilo-platform/issues/1207), then [#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208) | [#730](https://github.com/ttran1410/metsanilo-platform/issues/730) |
| Orders in the chat, built | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) | [#1177](https://github.com/ttran1410/metsanilo-platform/issues/1177), and one private link per order ([#1214](https://github.com/ttran1410/metsanilo-platform/issues/1214), built) |
| Any new day, built | [#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209) | [#1142](https://github.com/ttran1410/metsanilo-platform/issues/1142) |
| Compare | [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211) | each part |

[#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194) and [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198) can start first, side by side. Building starts when the owner says that all prototypes are ready.

## Not part of this

Messenger, WhatsApp and SMS inside the inbox, files and photos in the chat, AI, changing or cancelling a reservation in the chat, and marketing.

## Not confirmed

- The storage times and the privacy text. Nobody who knows the law has read them.
- That customers notice an answer in the chat. That is why Call and text message are always offered.
- That the chat's one cookie needs no consent. It is set only when a customer writes to staff (#1205).
- The prototype was tested by a script, not by staff or customers.
