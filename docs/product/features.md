---
status: current
area: product
code:
  - scripts/verify-repository-policy.ts
  - src/app/admin
  - src/app/[locale]
  - src/domain/order-intake.ts
  - src/domain/orders.ts
  - src/domain/order-links.ts
  - src/domain/customer-records.ts
  - src/domain/waiting-list.ts
  - src/domain/reviews.ts
  - src/domain/chat
  - src/domain/inbox
last_verified: 2027-01-02
---

# All features on one page

**Main line:** Catalog → Seasons → Availability → Reservation → Orders → Payments → Reports. Details: [product docs](overview.md#business-areas).

## Features

"Where" is the folder of the screen; `npm run verify:policy` fails when one is missing. "Switch" is the tick in Settings; no switch means always on.

| Feature | What it is for | Where | Switch |
|---|---|---|---|
| **Sell** | | | |
| Catalog and photos | Berries, sizes, prices, pictures | `/admin/products`, `/admin/media` | |
| Seasons | When each berry is sold | `/admin/seasons` | |
| Availability | Litres for sale each day | `/admin/availability` | |
| Storefront | The shop's pages and look | `/`, `/how-it-works`, `/about`, `/admin/theme` | How it works; About us |
| Reservation | A customer, or staff, orders berries | `/reserve`, `/admin/manual-orders` | The web shop takes orders (staff always can) |
| **Operate** | | | |
| Orders | Confirm, pack, hand over, cancel | `/admin/orders` | |
| Payments and refunds | Money for each order | `/admin/orders` | |
| Customers | Who buys, and their history | `/admin/customers` | |
| **Supply** | | | |
| Pickers | Sign-up, trips, litres bought, payment | `/become-a-picker`, `/picker`, `/admin/pickers` | Become a picker (sign-up only) |
| **Support** | | | |
| Waiting list | A place in line for a full day | `/admin/waiting-list` | Waiting list (joining in the shop, new looks only) |
| Chatbot | Answers in the shop, new looks only | `/admin/inbox` | Show the chat on the website |
| Inbox | Staff and customers write to each other | `/admin/inbox` | Customers can write to staff (needs chat) |
| Private order page | A customer follows one order | `/order` | Customers can follow their order |
| Reviews | Customers rate, staff publish | `/reviews`, `/admin/reviews` | Reviews |
| **Control** | | | |
| Users and permissions | Who may do what | `/admin/users`, `/admin/login`, `/admin/profile`, `/admin/change-password` | |
| Settings | Shop details, rules and switches | `/admin/settings` | |
| Dashboard and notifications | What needs staff now | `/admin/dashboard`, `/admin/notifications` | |
| Reports and visits | Sales, money, litres, page visits | `/admin/reports` | Count visits (visits only) |
| Audit log | Who changed what | `/admin/audit` | |
| Privacy and data cleanup | Says what is kept; deletes old data | `/privacy`, `/tietosuoja`, `/cookies`, `/evasteet` | |

## Connections

| From | To | What happens |
|---|---|---|
| Catalog | Reservation | An archived berry is not offered. Old orders keep their price |
| Seasons | Availability, Reservation | Only days in an active season are sold |
| Reservation | Availability | An order takes litres from its day |
| Orders | Availability | Cancelling gives the litres back. So does deleting an order that holds them |
| Test order | Availability, Customers, Reports | Only an admin makes one, to try the shop. It takes no litres and counts nowhere ([rules](orders.md#test-orders)) |
| Reservation | Customers | Finds or makes the customer, or asks staff |
| Orders, Availability, Seasons | Waiting list | Free litres alert staff |
| Catalog | Waiting list | Archiving a berry keeps the places, but nobody can be asked until it is back. Staff see how many wait first. A size made smaller alerts staff when somebody now fits a day; staff see the litres the person asked for |
| Seasons | Waiting list | Ending a season deletes places waiting for any new day |
| Waiting list | Reservation | An order that staff make from the list closes the place. So does the customer's own order with enough litres of that berry for that day |
| Chatbot | Reservation | Makes the same order, if "Customers can reserve in the chat" is on |
| Chatbot | Inbox, Waiting list | Hands over to staff, or offers a place |
| Inbox | Customers, Orders, Waiting list | A conversation can link to all three |
| Reservation | Private order page | If switched on, every new order gets a link, also one that staff make |
| Private order page | Orders | The customer asks to cancel; staff decide. Until then, Run automation leaves the order |
| Private order page | Reviews | After handover, the link allows one review |
| Orders | Reviews | Without a link, a review finds its order by contact or order number |
| Reviews | Storefront | Published reviews and the average show. The home page shows only the 5-star ones that staff feature |
| Customers | Orders, Reviews, Inbox, Waiting list | Merging joins everything |
| Customers | Reviews, Inbox, Waiting list, Private order page | Erasing makes reviews anonymous and deletes chats, places in line and order links. Orders keep name and contact details |
| Waiting list, Inbox | Customers | Open places and recent messages keep customer data longer |
| Orders, Waiting list, Inbox, Pickers, Private order page | Dashboard and notifications | New work for staff shows there |
| Orders, Payments, Seasons | Reports | Handed-over orders count; a refund lowers only the money |
| Catalog | Pickers | Each berry has its picker price and trips |
| Pickers | Nothing in Sell or Reports | Litres bought never change litres for sale, on purpose |
| Settings | Reservation, Payments | Cutoff, pickup places, ways to pay, refund window |
| Settings | Inbox, Dashboard, Chatbot | The hours when staff answer decide when a waiting customer is late |
| Settings | Pickers, Chatbot | The chat links to Become a picker only while that page is on |

Users and permissions guard every admin action. The Audit log records every change by staff.
