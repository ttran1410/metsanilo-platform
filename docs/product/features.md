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
last_verified: 2027-01-01
---

# All features on one page

Details: [product docs](overview.md#business-areas).

**Main line:** Catalog → Seasons → Availability → Reservation → Orders → Payments → Reports

## Features

"Where" is the folder of the screen. "Switch" is the tick in Settings; no switch means always on.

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
| Waiting list | A place in line for a full day | `/admin/waiting-list` | Waiting list (joining in the shop) |
| Chatbot | Answers in the shop, new looks only | `/admin/inbox` | Show the chat on the website |
| Inbox | Staff and customers write to each other | `/admin/inbox` | Customers can write to staff (needs the chat) |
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
| Seasons | Availability, Reservation | Days outside an active season are not sold |
| Reservation | Availability | An order takes litres from its day |
| Orders | Availability | Cancelling gives the litres back |
| Reservation | Customers | The order finds or makes its customer, or asks staff |
| Orders, Availability, Seasons | Waiting list | When litres come free, staff get an alert |
| Seasons | Waiting list | Ending a season deletes places that wait for any new day |
| Waiting list | Reservation | An order that staff make from a place closes it; a customer's own order does not |
| Chatbot | Reservation | Makes the same order as the reservation page, if "Customers can reserve in the chat" is on |
| Chatbot | Inbox, Waiting list | Hands the customer to staff, or offers a place in line |
| Inbox | Customers, Orders, Waiting list | A conversation can be linked to all three |
| Reservation | Private order page | Each web order gets a link; staff can make others |
| Private order page | Orders | The customer asks to cancel; staff decide |
| Private order page | Reviews | After the handover, the link gives the right to one review |
| Orders | Reviews | A review without a link finds its order by contact or order number. Staff publishing it links them |
| Reviews | Storefront | Published reviews and the average show in the shop |
| Customers | Orders, Reviews, Inbox, Waiting list | Merging joins everything |
| Customers | Reviews, Inbox, Waiting list, Private order page | Erasing hides the name in reviews and deletes the rest. Orders keep their contact details |
| Orders, Waiting list, Inbox, Pickers | Dashboard and notifications | New work for staff shows there |
| Pickers | Nothing in Sell or Reports | Litres bought do not change litres for sale, on purpose |
| Settings | Reservation, Payments | Cutoff, pickup places, ways to pay, refund window |

Users and permissions guard every admin action. The Audit log records every change by staff.

## Keep it true

Add each new screen under "Where", or `npm run verify:policy` fails.
