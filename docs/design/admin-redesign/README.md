---
status: current
area: design
code:
  - src/app/admin
last_verified: 2026-12-31
---

# Admin redesign

The agreed design for the whole admin portal, for computer and phone. **It is built**: every module follows it since 30 December 2026 (#939). [../current.md](../current.md) describes the parts in the code, and [../../product/](../../product/overview.md) how each screen behaves. The rules here also hold for new admin screens.

| File | Holds |
|---|---|
| [rules.md](rules.md) | The design rules, still in force: colour, buttons, messages, lists, forms, menu, phone |
| [screens.md](screens.md) | A record: every screen as a picture, with what it shows and the issue that built it |
| [api-changes.md](api-changes.md) | A record: what APIs, types and tables changed, and where the design gives way to the code |
| [orders-all.tar.xz](orders-all.tar.xz) | The clickable prototype of All orders and the status checkboxes (#1167, #1168) with made-up orders: one HTML file. Unpack it outside the repository and open it in a browser |
| [screens/](screens) | The pictures (WebP, example data only) |
| [quick-capacity.tar.xz](quick-capacity.tar.xz) | The clickable prototype of − and + that save at once (#1166): open `index.html`. It is the real page with a server that is only pretended; `build.mjs` makes it again. Unpack outside the repository: `tar -xf quick-capacity.tar.xz -C <folder>` |
| [shop-location.tar.xz](shop-location.tar.xz) | The clickable prototype of the shop's country, usual city, time zone and postcodes (#1172), and of the phone field (#1157, #1141): open `index.html`. `node bundle.mjs` makes that page again from the files beside it. Unpack outside the repository: `tar -xf shop-location.tar.xz -C <folder>` |
| [country-city.tar.xz](country-city.tar.xz) | The clickable prototype of the country list with flags and the town suggestions in Settings (#1229): serve the folder and open `index.html`. Its towns are examples; the real list is in `src/domain/finnish-towns`. Unpack outside the repository: `tar -xf country-city.tar.xz -C <folder>` |
| [customer-suggestions/](customer-suggestions/README.md) | Suggestions while typing in the order forms (#1174), second names (#1175) and who is ordering (#1176), all built, and **not built yet**: the question on a website order (#1177) and changing the customer of an order (#1178). Pictures and clickable prototype |
| [data-ends-soon/](data-ends-soon/README.md) | **Not built yet** (#1225): the list of customers whose personal data ends within 3 months. The rule and the end day on the customer's page are built (#1224). Plan, pictures and clickable prototype |
| [source.tar.xz](source.tar.xz) | The screens as HTML (`project/*.dc.html`) and the scripts that make them, for exact sizes and markup. Unpack outside the repository: `tar -xf source.tar.xz -C <folder>` |

## How to use it

1. Start from the GitHub issue.
2. Read [rules.md](rules.md) once, then the pictures of the screen you change in [screens.md](screens.md). The picture shows layout and words; the rules decide everything it does not show.
3. If the picture and the domain rules disagree, the code wins: see [Where the design gives way to the code](api-changes.md#where-the-design-gives-way-to-the-code).
4. Build every state: loading, empty, no match, failed, view only, saved, conflict.
5. Check at 1440 × 900, 1280 × 720 and 390 × 844, with the keyboard, and in a role that may only view.
6. If you build something differently on purpose, update the rule or the screen's line in the same PR.

Never add screenshots of the real admin or of customers here.

## Decided by the owner

| Decision | Date |
|---|---|
| Success messages leave after 10 seconds and have a close button; warnings and errors that block do not | 2026-12-28 |
| The left menu collapses and has quick-access sub-items | 2026-12-28 |
| Phone tabs: Today, Orders, Packing, Pickup, Menu | 2026-12-28 |
| Clicking a module's name opens its page, and on that page closes and opens the sub-items. Pointing anywhere at the module shows them beside the menu; clicking the arrow keeps them open without leaving the page | 2026-12-29 |
| The menu's open or closed state is kept per browser; no migration | 2026-12-28 |
| Taking the payment and handing over is one safe step (O7); "Hand over, pay later" stays | 2026-12-28 |
| VIP and regular customers follow a rule that can be changed in Settings, with the first values under [Customer levels](#customer-levels) | 2026-12-28 |
| A missing photo or text is advice and never stops a product from being sold | 2026-12-28 |
| Users show when they were last seen; only the time is stored (M3) | 2026-12-28 |
| The admin hides the banner, How it works and About us photos until the shop shows them, which is its own later feature | 2026-12-28 |
| The support ID in the audit log is the entry's own ID | 2026-12-28 |
| − and + on one day's capacity change 5 L and save at once, and the pressed button shows it. A day without a plan is typed and saved once first (#1166) | 2026-12-30 |
| The Orders tabs are Today, To confirm, In progress, Ready, Unpaid and All orders, in that order. Delivery is a filter; All orders can show archived orders too (#1168) | 2026-12-30 |
| Several statuses can be chosen at once, with checkboxes (#1167) | 2026-12-30 |

## Decisions needed

Each has a proposal. It counts as agreed only when the owner says so in the issue.

| # | Question | Proposal | Blocks |
|---|---|---|---|
| 1 | Show reviewers in the shop as "Aino L."? | Not in this redesign; needs its own decision (ADR-0014) | – |

## Customer levels

A customer has one level: VIP, regular or none. The rule lives in Settings → Customer levels.

| Part | First value | Can be |
|---|---|---|
| Period | Last 24 months | 12, 24 or 36 months, or all time |
| VIP | 5 orders **or** 50 litres | Any number from 1 |
| Regular | 3 orders, and not VIP | From 1, below the VIP orders |

- Only orders that were picked up or delivered count, by their fulfilment day. New, cancelled, declined and missed orders do not.
- The level is worked out when it is shown and never stored, so a new rule applies at once to everybody.
- Before saving, the page shows how many customers each level would have.
- A star badge marks a VIP and a repeat arrow marks a regular: see [rules.md](rules.md#colour).
- Levels are for staff only. They change no price and send no message.
- Why 24 months: berries sell for a few months a year, so 12 months can drop a loyal customer just before the new season. It also matches the retention period in ADR-0018.
- Why litres and not money: litres stay comparable when prices change, and people without payment access may see them.
