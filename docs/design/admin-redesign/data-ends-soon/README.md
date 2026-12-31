---
status: current
area: design
code:
  - src/app/admin/customers
  - src/domain/customer-data-periods.ts
  - scripts/customer-retention.ts
last_verified: 2026-12-31
---

# Data ends soon

**Built:** the rule and the end day on the customer's page (#1224), and the list, its number in the menu, Keep and Erase (#1225). [Customers](../../../product/customers.md#data-ends-soon-viewending-1225) says how they behave. Every situation was compared with the approved pictures on a computer and a phone on 31 December 2026 (#1226): [what differs](#where-the-build-differs-from-the-approved-pictures).

It is a list in Customers of the people whose personal data reaches its end within 3 months. Admin and Manager decide for each one: keep, or erase. Nothing is erased by itself. Agreed with the owner on 30 December 2026.

| File | Holds |
|---|---|
| This page | What is decided, the rule, what staff do, the technical design and the pictures |
| [prototype.tar.xz](prototype.tar.xz) | The clickable prototype with this plan. Unpack it outside the repository (`tar -xf prototype.tar.xz -C <folder>`) and open `data-ends-soon/index.html` |

It is the real Customers page with a server that is only pretended, on 10 April 2028, because the first real customers reach 24 months in summer 2028. `node build.mjs <folder of the repository>` makes it again from the real screens, so it shows what was built. The version approved before the build is in the history of this folder (#1223).

People, phone numbers and orders are made up. Never add pictures of real customers or of the live admin here. When this plan and the code's rules disagree, the code wins.

## Decided by the owner, 30 December 2026

1. **A customer appears 3 months before the end.** Summer orders then appear in March to June, before the season.
2. **When nobody decides in time, the customer stays first in the list** with a red "Time is over". Somebody must still press Keep or Erase. The privacy notice will say 24 months, so the list should be empty before the season.
3. **A customer who never ordered counts from the day the profile was added.** Before #1224 the system never found these people, so their data would have stayed for ever.
4. **An order that was cancelled or not picked up counts from its planned day.** Before #1224 it counted from the last change of that order, so only archiving an old cancelled order started the 24 months again.

## When the data ends

The latest of these days counts:

| Because of | The data is kept until |
|---|---|
| The last order | 24 months after its day |
| The last message in the inbox, when later than the last order | 24 months after it |
| No order and no message | 24 months after the profile was added |
| A confirmed contact | 12 months after staff spoke with the customer |
| A hold | The day staff chose, for example during a dispute |

A customer with an open order or an active place in the waiting list is never in the list. A new order takes a customer off the list by itself.

## What staff do

1. They see the number beside **Data ends soon** in the menu. On a phone, All shows a yellow line.
2. They open a customer. The panel says why the time ends, and shows the last orders, the note and whether the customer agreed to offers.
3. They call or write: does the customer want to stay?
4. Yes: **Keep 12 months**. No: **Erase**, which waits while a hold is active. In a dispute: **Keep until another day**.

When every customer is decided, the number is gone.

## Who sees it

Admin and Manager, through `customers.retention.manage` ("Keep customer data longer"). Erase also needs `customers.anonymize`. The list and the number also need `customers.read`. Staff see no list and no number.

## What to remember

- **Keep needs a real contact.** The 12 months count from the day staff spoke with the customer, not from the old end day.
- **The question must not be an offer.** Ask only if they want to stay. A message that sells something needs their permission for offers.
- **Erasing also ends their yes to offers.** The panel shows it before anybody decides.
- **Many people come at the same time.** Everybody who ordered only in summer 2026 appears in spring 2028. Customers are never erased in bulk, so staff decide one by one.
- **Recording an order older than 24 months** puts that customer in the list at once. That is correct, but it can surprise.
- **A forgotten open order** keeps the data as long as it stays open. Such orders are already under Needs attention.
- **Old orders still hold the name, phone and address after Erase.** This is a separate job that waits for [Q5](../../../roadmap/open-questions.md). It must be ready before summer 2028.

## Technical design

- **Database:** no change. The end day is worked out each time, never stored.
- **One rule:** one function in `src/domain/customer-data-periods.ts` gives the end day and the reason. The list, the number, the customer's page and `scripts/customer-retention.ts` all use it, so they never disagree.
- **Data type:** `dataEnd: { on, because: "ORDER" | "MESSAGE" | "ADDED" | "CONTACT" | "HOLD", from } | null`.
- **API:** `GET /api/admin/customers?view=ending`, nearest end first, and `summary.endingCount`. The profile and the list's rows answer `dataEnd`. The menu's summary answers `endingCustomerCount`. All only with `customers.retention.manage`; the view answers `403` without it.
- **Reused:** confirm contact, hold and erase stay as they are, with their checks and audit log.
- **Documents:** [customers](../../../product/customers.md), the text in Settings, the admin design, and [ADR-0018](../../../decisions/0018-customer-retention-and-contact-confirmation.md) for decisions 3 and 4.

## Tests

- The end day for each reason, the end of a month, and the shop's time zone.
- Three months before, one day earlier than that, the last day, and the day after.
- The list, the number and the erase script find the same people.
- No sign-in, no permission, and another shop's customers.
- An order that comes while somebody erases.
- Computer, phone, keyboard, and a Staff account.

## Building order

1. #1223: this plan, the prototype and the pictures.
2. #1224: the rule, and the end day on the customer's page. Decisions 3 and 4.
3. #1225: the list, its number in the menu, Keep and Erase. Decisions 1 and 2.
4. #1226: compare what was built with the pictures below, and write down every difference. The owner says yes at the end.

Not in these tickets: erasing by itself, erasing many at once, messages sent by the system, personal details inside old orders, and people in the waiting list, the inbox and the picker team.

## Where the build differs from the approved pictures

The pictures and the prototype below already show these differences:

- **Erase** is hidden during an active hold, and a sentence says to release the hold in the profile. The approved panel offered Erase, which the server refuses during a hold.
- When a hold is why the data ends, the panel shows the hold's reason.
- In All, somebody whose only order was cancelled or not picked up has "None" as last order, as before. In Data ends soon the day of that order is shown, because the end counts from it.

Not in a picture:

- **Keep until another day** needs a day after the current end.
- A new reason, "Last message on …", because messages count since #1201.

## Pictures

### The list

The nearest end first. Each row says how long is left.

<img src="screens/list-computer.webp" alt="The list, computer" width="620"> <img src="screens/list-phone.webp" alt="The list, phone" width="220">

### Keep a customer

The panel says why the data ends. **Keep 12 months** asks how staff reached the customer.

<img src="screens/keep-computer.webp" alt="Keep a customer, computer" width="620"> <img src="screens/keep-phone.webp" alt="Keep a customer, phone" width="220">

<img src="screens/keep-contact-computer.webp" alt="How did you reach them, computer" width="620"> <img src="screens/keep-contact-phone.webp" alt="How did you reach them, phone" width="220">

### The time is over

Nothing is erased by itself. The customer stays first until somebody decides. **Erase** says what goes and what stays.

<img src="screens/over-computer.webp" alt="The time is over, computer" width="620"> <img src="screens/over-phone.webp" alt="The time is over, phone" width="220">

<img src="screens/over-erase-computer.webp" alt="Erase personal data, computer" width="620"> <img src="screens/over-erase-phone.webp" alt="Erase personal data, phone" width="220">

### A customer who never ordered

The 24 months count from the day the profile was added. **Keep until another day** sets a hold.

<img src="screens/never-computer.webp" alt="Never ordered, computer" width="620"> <img src="screens/never-phone.webp" alt="Never ordered, phone" width="220">

<img src="screens/never-hold-computer.webp" alt="Keep until another day, computer" width="620"> <img src="screens/never-hold-phone.webp" alt="Keep until another day, phone" width="220">

### A customer with a hold

The panel says until when and why. Nobody can erase before that day without releasing the hold.

<img src="screens/hold-computer.webp" alt="A customer with a hold, computer" width="620"> <img src="screens/hold-phone.webp" alt="A customer with a hold, phone" width="220">

### A new order comes at the same moment

Nothing is erased, and the window says why. After it closes, the customer has left the list.

<img src="screens/meanwhile-computer.webp" alt="A new order comes at the same moment, computer" width="620"> <img src="screens/meanwhile-phone.webp" alt="A new order comes at the same moment, phone" width="220">

### Nothing to decide

The menu shows no number.

<img src="screens/empty-computer.webp" alt="Nothing to decide, computer" width="620"> <img src="screens/empty-phone.webp" alt="Nothing to decide, phone" width="220">

### From the menu

A number in the menu on a computer, a yellow line under All on a phone.

<img src="screens/all-computer.webp" alt="From the menu, computer" width="620"> <img src="screens/all-phone.webp" alt="From the menu, phone" width="220">

### On the customer's page

Personal data says until when the data is kept, and why.

<img src="screens/profile-computer.webp" alt="On the customer's page, computer" width="620"> <img src="screens/profile-phone.webp" alt="On the customer's page, phone" width="220">

### What Staff see

No list, no number and no yellow line.

<img src="screens/staff-computer.webp" alt="What Staff see, computer" width="620"> <img src="screens/staff-phone.webp" alt="What Staff see, phone" width="220">
