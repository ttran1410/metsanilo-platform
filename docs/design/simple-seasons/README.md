---
status: current
area: design
code:
  - src/app/admin/seasons
  - src/app/admin/products
  - src/domain/shared-seasons.ts
  - src/domain/harvest-litres.ts
  - src/domain/seasons.ts
  - src/domain/availability.ts
  - src/app/admin/ui/admin-calendar.tsx
  - src/app/admin/ui/calendar-limits.ts
last_verified: 2026-12-31
---

# Simple seasons

A simpler way for staff to connect a berry, its harvest and the season. **It is built** (#1245): the calendar that blocks wrong days (#1246), planning a harvest with its litres (#1247), selling a berry again (#1248) and the guided setup of a new season (#830). [availability.md](../../product/availability.md#season-and-harvest-days-calendar-1246) says how each part behaves. The owner asked for it and decided the rules on 30 December 2026, after the first real season was set up in the new admin.

[prototype.html](prototype.html) is the clickable prototype: download it and open it in a browser. Pick a case at the top, and switch between computer and phone. Berries, days and litres are made up. Never add pictures of the live admin or of real customers here.

## Why

- The owner could not find where to add a harvest. The buttons said "Add a berry" and "Add to a season", and led nowhere when every berry was already in the only season.
- A new season takes several jobs on two pages. Staff do it once a year and do not remember the order.

## The idea in one line

A **season** is the summer. A **harvest** is the days one berry can be sold in it. **Litres** decide on which of those days it is sold.

## Decided by the owner

1. **One harvest per berry per season.** The rule in the database stays.
2. **Days that cannot be chosen are grey, with the reason.** Staff do not wait for an error on save. The server still checks everything.
3. **"Sell again" makes the same harvest longer.** It never makes a second one. The page says "Harvest 1 Jul – 30 Aug" and "On sale 1–20 Jul and 10–30 Aug".
4. **The guided setup is offered only while seasons control sales** (decided 27 December 2026 in #830).

## Rules for every calendar

| Day | Looks | When pressed |
|---|---|---|
| Outside the season | Grey, struck through | "20 October is after the season. Summer 2027 ends on 16 October." and the link **Change the season's days** |
| In another harvest of the berry | Striped | "5 October is taken. Lingonberry is in Summer 2027 on 17 Aug – 16 Oct." |
| Between the first and last order of the harvest | Green, with a dot when it sold | "10 July has orders before and after it, so it stays in the harvest." |
| Already past, when selling again | Grey | "1 August has passed." |

- A new harvest starts with the season's first and last day, or its longest free part.
- The reason stands under the calendar and is read aloud. It is never only in a tooltip.
- A day that cannot be chosen can still be reached with the keyboard, so its reason can be read.

## Screens

| Picture | Shows |
|---|---|
| [Calendar1](screens/Calendar1.webp), [phone](screens/PhCalendar.webp) | A day after the season |
| [Calendar2](screens/Calendar2.webp) | Days another season uses |
| [Calendar3](screens/Calendar3.webp) | Days that already have orders |
| [EditSeason](screens/EditSeason.webp) | New season days, and the harvests that change with them |
| [Plan1](screens/Plan1.webp), [Plan2](screens/Plan2.webp), [phone](screens/PhPlan.webp) | Plan a harvest from the berry's page |
| [Plan3](screens/Plan3.webp) | No season to join: copy last summer |
| [Again1](screens/Again1.webp), [Again2](screens/Again2.webp), [Again3](screens/Again3.webp), [phone](screens/PhAgain.webp) | Sell again: before, the form, after |
| [Setup1](screens/Setup1.webp), [Setup2](screens/Setup2.webp), [Setup3](screens/Setup3.webp), [phone](screens/PhSetup.webp) | A new season in three steps |

## Where the built admin differs

Every case was compared with the prototype on a computer and a phone (#1249). The owner accepted these differences on 31 December 2026:

- On a phone, **Sell again** is only in the ⋮ menu.
- **Edit days** is in the ⋮ menu of each berry. The season's menu says **Edit dates**.
- The heading, message and litre total of Sell again also count days that never sold or that staff closed.
- The ⋮ menu closes again when Enter comes within about 0.1 seconds of Tab while the page moves.
- Some words differ, such as "Start season" for "Start selling" and "Add berries" for "Add a berry".

The owner also decided that **Start selling** starts every ticked berry, so one without litres sells as soon as it gets some (#1286).

## What the prototype leaves out

Pause, complete, archive, remove, targets, notes and permissions work as they do today, and the issues say where they stand. When the prototype and an issue disagree, the issue wins. The code and the domain rules win over both.
