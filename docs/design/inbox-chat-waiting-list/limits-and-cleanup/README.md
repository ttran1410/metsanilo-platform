---
status: future
area: design
code:
  - src/app/admin/settings/customer-data.tsx
  - src/app/admin/audit/audit-words.ts
  - src/domain/audit-actions.ts
  - src/domain/data-cleanup.ts
last_verified: 2026-12-31
---

# Request limits and cleanup: what people see

**Built:** Settings and the audit log ([#1194](https://github.com/ttran1410/metsanilo-platform/issues/1194)), and what the shop says after too many requests, in the waiting list form ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196)) and the chat ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200)). The owner asked for this prototype on 31 December 2026 and approved its four proposals the same day. #1194 is mostly server work that nobody sees. People see it in three places: Settings, the audit log and the shop.

| File | Holds |
|---|---|
| This page | What each place shows, when it comes, what is decided and the pictures |
| [prototype.tar.xz](prototype.tar.xz) | The clickable prototype with its plan and source. Unpack it outside the repository (`tar -xf prototype.tar.xz -C <folder>`) and open `limits-and-cleanup/index.html` |

The admin screens are the repository's own components with a server that is only pretended. The shop screens are the waiting list form and the chat of the [inbox prototype](../README.md) with the limit added. `source/README.txt` in the archive says how to make the page again. The patch in it shows the screens only: it has no server part and no tests. People, numbers and orders are made up.

## What comes when

| Place | With #1194 | Added later |
|---|---|---|
| Settings, Customer data | A new block, "Deleted by itself", with request counts | [#1195](https://github.com/ttran1410/metsanilo-platform/issues/1195) adds places in line (built), [#1201](https://github.com/ttran1410/metsanilo-platform/issues/1201) adds messages (built) |
| Audit log | The words for a cleanup. The first entry comes when a form counts requests | The same two issues add their numbers to the same entry |
| Shop | Nothing | The waiting list form ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196)), then the chat ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200)), both built |
| Dashboard | No change. The cleanup runs unseen | The waiting list and the inbox start it too |

## Rules

- A day ends at midnight in the time zone of the shop's settings. The first opening of the dashboard on a new day deletes the counts of earlier days, so there is at most one entry a day for them.
- The entry is by System and says what started the cleanup, never who. It holds counts only.
- The shop says "your connection", because people behind one network share a limit. What they typed stays, and the shop's number comes first.

## Decided by the owner on 31 December 2026

1. Settings says that request counts are deleted "the next day", not "after 1 day".
2. The text in Settings comes with #1194.
3. The shop says why sending failed: too many from your connection.
4. One connection may send the waiting list form 5 times an hour. This is built with the form in [#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196).

## Pictures

### Settings, after #1194

<img src="screens/settings-computer.webp" alt="Deleted by itself in Settings, computer" width="620"> <img src="screens/settings-phone.webp" alt="Deleted by itself in Settings, phone" width="220">

### Settings, after the waiting list and the inbox

<img src="screens/settings-later-computer.webp" alt="Deleted by itself with places in line and messages, computer" width="620"> <img src="screens/settings-later-phone.webp" alt="Deleted by itself with places in line and messages, phone" width="220">

### Audit log

<img src="screens/audit-list-computer.webp" alt="Cleanups in the audit log, computer" width="620"> <img src="screens/audit-list-phone.webp" alt="Cleanups in the audit log, phone" width="220">

<img src="screens/audit-entry-computer.webp" alt="One cleanup, computer" width="620"> <img src="screens/audit-entry-phone.webp" alt="One cleanup, phone" width="220">

<img src="screens/audit-entry-later-computer.webp" alt="A cleanup with more kinds, computer" width="620"> <img src="screens/audit-entry-later-phone.webp" alt="A cleanup with more kinds, phone" width="220">

### Waiting list form, after too many requests (#1196)

<img src="screens/waiting-form-en-computer.webp" alt="The form in English, computer" width="620"> <img src="screens/waiting-form-en-phone.webp" alt="The form in English, phone" width="220">

<img src="screens/waiting-form-fi-computer.webp" alt="The form in Finnish, computer" width="620"> <img src="screens/waiting-form-fi-phone.webp" alt="The form in Finnish, phone" width="220">

### Chat, after too many messages (#1200)

<img src="screens/chat-fi-computer.webp" alt="The chat in Finnish, computer" width="620"> <img src="screens/chat-fi-phone.webp" alt="The chat in Finnish, phone" width="220">
