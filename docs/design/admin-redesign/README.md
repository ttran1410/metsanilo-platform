---
status: future
area: design
code:
  - src/app/admin
last_verified: 2026-12-28
---

# Admin redesign

The agreed design for the whole admin portal, for computer and phone. It is the target; [../current.md](../current.md) describes what the code does today. When a module is rebuilt, move its facts there and mark it done below.

| File | Holds |
|---|---|
| [rules.md](rules.md) | The design rules: colour, buttons, messages, lists, forms, menu, phone |
| [screens.md](screens.md) | Every screen as a picture, with what it shows and the issue that builds it |
| [api-changes.md](api-changes.md) | What APIs, types and tables must change, and where the design gives way to the code |
| [screens/](screens) | The pictures (WebP, example data only) |
| [source.tar.xz](source.tar.xz) | The screens as HTML (`project/*.dc.html`) and the scripts that make them, for exact sizes and markup. Unpack outside the repository: `tar -xf source.tar.xz -C <folder>` |

## How to use it

1. Start from the GitHub issue. It names its screens, API rows and rules.
2. Read [rules.md](rules.md) once, then the issue's screens. The picture shows layout and words; the rules decide everything it does not show.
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

## Decisions needed

Each has a proposal. It counts as agreed only when the owner says so in the issue.

| # | Question | Proposal | Blocks |
|---|---|---|---|
| 1 | Take the payment and hand over as one safe step? | Yes, one new request (O7) | Pickup desk |
| 2 | Who is a "regular" customer? | Three or more completed orders | Customers |
| 3 | Does a missing photo or English text stop a product from being sold? | No, it is only advice, as today | Products |
| 4 | Keep the menu's open or closed state per browser or per person? | Per browser, as today; no migration | Menu |
| 5 | Store when a user was last seen? | Yes, time only (M3) | Users |
| 6 | Show reviewers in the shop as "Aino L."? | Not in this redesign; needs its own decision (ADR-0014) | – |
| 7 | Show the banner, How it works and About us photos in the shop? | Later, as its own feature; the admin hides these slots until then | Photos |
| 8 | What is the support ID in the audit log? | The entry's own ID | Audit log |
