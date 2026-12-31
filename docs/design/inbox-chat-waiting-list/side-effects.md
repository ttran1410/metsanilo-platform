---
status: future
area: design
code:
  - src/domain/customers.ts
  - src/domain/order-intake.ts
  - src/domain/products.ts
  - src/domain/admin-navigation-actions.ts
  - src/app/privacy-notice.tsx
  - src/lib/permissions.ts
last_verified: 2026-12-31
---

# Side effects on what exists today

Built. Start with [README.md](README.md). On 30 December 2026 the plan was read again beside the code at `f29f3820`. This page lists what the three features change or could break elsewhere, and what we do about it. Each row is a case for the comparison in [#1211](https://github.com/ttran1410/metsanilo-platform/issues/1211).

## Customers and personal data

| What we found in the code | What could go wrong | What we do | Issue |
|---|---|---|---|
| The 24-month rule covers customers without an order since #1224, but does not know messages | A person who wrote in the chat last week could be erased, counted from the day the profile was added | The last message counts as activity | [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) |
| Customers without an order are possible already, but rare | More people in the customer list, in "Others", in the suggestions of [#1174](https://github.com/ttran1410/metsanilo-platform/issues/1174) and in the duplicate check | Accepted. The list must show a customer without a last order in a clear way. The customer report counts only fulfilled orders, so it does not change | [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) |
| Erasing and joining customers name each table by hand | Messages or a place in line could stay after an erase, or point to a customer who is gone | One place where new tables are added: **built**, `src/domain/customer-records.ts` | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194) |
| Permanent deletion needs a reason and an audit entry (ADR-0016) | "Delete now" would break that rule | A person gives a reason. The cleanup writes one entry with counts only | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194), [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197), [#1204](https://github.com/ttran1410/metsanilo-platform/issues/1204) |
| Nothing runs on a schedule (ADR-0006) | "Deleted after 7 days" would not be true | Too old is never shown, and is deleted when staff open the dashboard, the list or the inbox. In a quiet winter the deletion itself can come later | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194) |
| The privacy notice has a part for each subject, none for the chat or the waiting list, and says "no automated decisions" | It would be wrong on the first day | New text with each part that goes live, after [#730](https://github.com/ttran1410/metsanilo-platform/issues/730), and read by somebody who knows the law. **Waiting list and request counts: written in #1196. The chat: written in #1205**, and accepted by the owner | [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196), [#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208) |
| The admin has no export of one person's data | Somebody asks for a copy of their messages | Staff copy them from the conversation. An export stays an open question | [#1208](https://github.com/ttran1410/metsanilo-platform/issues/1208) |

### Two people, one phone number

[#1175](https://github.com/ttran1410/metsanilo-platform/issues/1175), [#1176](https://github.com/ttran1410/metsanilo-platform/issues/1176) and [#1177](https://github.com/ttran1410/metsanilo-platform/issues/1177) say that a couple with one number is one customer with two names, and that staff answer "who is it?" before anything is linked. The chat follows the same answers:

| Situation | What happens |
|---|---|
| The name fits the saved customer | The conversation joins the customer, marked "nobody has checked it". **Same person** or **Somebody else** |
| Another name, for example Pekka on the number of Aino Laine | **Aino Laine**, **Pekka, they share the number**, **Pekka, new owner of the number**, or **Wrong number** |
| "New owner of the number" | Asks once more. Old orders and conversations stay with Aino |
| Several customers fit | The conversation has no customer until staff choose one |
| An order from the chat | The question of [#1177](https://github.com/ttran1410/metsanilo-platform/issues/1177) comes before Confirm, as for every website order |
| Joining the waiting list | No question. A place has no customer. The question comes when the order is made |

## Orders, products and capacity

| What we found in the code | What could go wrong | What we do | Issue |
|---|---|---|---|
| Litres come free in many ways: cancel, decline, missed pickup, change, delete, more capacity | A message only after "cancel" would miss the others | "Who fits" is worked out on reading, so every way counts. The message comes after each of them | [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197) |
| The daily stock ignores the cutoff of today | Staff would offer berries for today that nobody can order | **Built:** today after the cutoff is never offered | [#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195) |
| A size or berry can be deleted when no order uses it | The database would answer with a raw error while somebody waits | **Built:** places count as use, so the delete is refused with the usual message | [#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195) |
| Pausing a berry or closing a day does not touch people who wait | They would stay under To contact | They are shown as "cannot be asked now" | [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197) |
| Deleting an order removes its rows by hand | A linked conversation would stop the delete | The link is removed, the conversation stays | [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) |
| New order reads only the customer from the address, and choosing a customer fills in method, address and language | The berry, day or language from the waiting list would be lost | The place in line is read by its ID, and wins | [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197) |
| Every website order has the source Website | Filters, reports and the export would change with a new source | The source stays. A new empty column says "from the chat", and shows on the order, the dashboard and the export | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| Every new order holds its litres at once and never expires | Somebody could fill a day through the bot | At most 3 chat orders an hour for one visitor. The website form has no limit today; that stays in the backlog | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| Nothing confirms an order by itself | – | Stays so. Staff confirm every order from the bot | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |

## Admin

| What we found in the code | What could go wrong | What we do | Issue |
|---|---|---|---|
| Rights are worked out at each request | Everybody sees an empty Inbox right after the release | **Built:** the Inbox shows only when the website chat is on or a conversation exists ([#1206](https://github.com/ttran1410/metsanilo-platform/issues/1206)). The switch for messages to staff is in Settings from [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205) | [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203) |
| Manager gets every right except a short list | Managers can delete conversations and edit the bot | Wanted: `inbox.manage` is for Admin and Manager | [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) |
| The menu numbers are asked every 30 seconds | More work for the free database plan | One query for each count, also when nobody waits: the inbox can only know that by asking | [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197), [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203) |
| "Needs you now" and the bell know only orders, days and reviews | Rows for people do not fit | **Built:** a new kind of row for both, and new kinds of alert without personal data | [#1197](https://github.com/ttran1410/metsanilo-platform/issues/1197), [#1203](https://github.com/ttran1410/metsanilo-platform/issues/1203) |

## Shop

| What we found | What could go wrong | What we do | Issue |
|---|---|---|---|
| `classic` gets no new features, and it is what customers see until a new look is published | The button and the chat would not be seen | Both come with the new looks. After going back to classic they are gone for customers, and staff finish what is open | [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196), [#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200) |
| A full day could not be pressed | No way to the waiting list | **Built:** with the tick on, a day that can be waited for is pressable in the new looks | [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196) |
| A paused shop still has its catalog, with `shop.active` false ([#917](https://github.com/ttran1410/metsanilo-platform/issues/917)) | The bot could offer berries that cannot be reserved | The bot checks `shop.active` first and says that reservations are paused | [#1199](https://github.com/ttran1410/metsanilo-platform/issues/1199) |
| Buttons are fixed at the bottom of a phone screen | The chat button could cover them | A line in the help box on reservation pages | [#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200) |
| The payment text is written by hand in several places ([#927](https://github.com/ttran1410/metsanilo-platform/issues/927)) | The bot and the shop would say different things | One function makes the text, from Settings | [#1198](https://github.com/ttran1410/metsanilo-platform/issues/1198) |
| The live shop has no private link for a reservation | The confirmation in the chat would lack it | **Built:** every order can have one private link ([#1214](https://github.com/ttran1410/metsanilo-platform/issues/1214)), and the chat shows the same one | [#1210](https://github.com/ttran1410/metsanilo-platform/issues/1210) |
| Only two public routes exist, with no limit and no check of the origin | Overload, or another website that writes in a customer's name | **Built:** limits, a check of the origin, small bodies, `no-store` | [#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194), [#1199](https://github.com/ttran1410/metsanilo-platform/issues/1199), [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205) |
| The free Vercel plan counts function calls | An open chat asks every 5 seconds | **Built:** slower after 2 and 10 minutes, and nothing while the page is hidden | [#1205](https://github.com/ttran1410/metsanilo-platform/issues/1205) |

## If something goes wrong after a release

1. Turn the part off in Settings. It takes seconds, needs no release, and loses nothing.
2. Every migration only adds, so the release before it works with the new database.
3. Staff can still call and write from the shop's phone, as today.
