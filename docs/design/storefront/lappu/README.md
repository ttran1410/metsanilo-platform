---
status: future
area: design
code:
  - src/domain/storefront-themes.ts
  - src/app/[locale]/page.tsx
last_verified: 2026-12-30
---

# Lappu

Look key `lappu`: the label on a berry crate; prices come first. Example data only. Rules for every look: [rules.md](../rules.md).

| Home on a computer | Home on a phone |
|---|---|
| ![Lappu home on a computer](screens/home-laptop.webp) | ![Lappu home on a phone](screens/home-phone.webp) |

## What makes it Lappu

- A small photo with a white label over its lower edge: next pickup, place and payment on dotted lines.
- Prices are rows with a dotted line from the size to the price, like a price list.
- The first price is higher on a phone than in any other look (about 740 px from the top, against about 1,220 px in Sato).
- Light header and footer, thin lines, almost no shadows.

| Part | Value |
|---|---|
| Headings | Finlandica Headline |
| Text | Source Sans 3 |
| Corners | 4 px |

Exact sizes and rules: [look.css](look.css).

## Themes

The first one is the default.

| Theme | Key | page | surface | muted | ink | line | button | on-button | brand-text | accent | on-accent | Pictures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Metsä | `metsa` | `#f7f7f2` | `#ffffff` | `#eef2ec` | `#17201b` | `#cfccc2` | `#14532d` | `#ffffff` | `#14532d` | `#343a75` | `#ffffff` | [computer](screens/theme-metsa-laptop.webp), [phone](screens/theme-metsa-phone.webp) |
| Mustikka | `mustikka` | `#f7f5f1` | `#ffffff` | `#e9e6f0` | `#1b1c33` | `#c9c5d6` | `#343a75` | `#ffffff` | `#343a75` | `#14532d` | `#ffffff` | [computer](screens/theme-mustikka-laptop.webp), [phone](screens/theme-mustikka-phone.webp) |
| Kaarna | `kaarna` | `#f1ebe1` | `#fffdf9` | `#e4d9c8` | `#2a1f16` | `#c4b49d` | `#5a3a22` | `#ffffff` | `#5a3a22` | `#8a2b1d` | `#ffffff` | [computer](screens/theme-kaarna-laptop.webp), [phone](screens/theme-kaarna-phone.webp) |

## Screens

**Reservation**

| Screen | Phone | Computer |
|---|---|---|
| Home and buckets | [phone](screens/home-phone.webp) | [computer](screens/home-laptop.webp) |
| Menu on the phone | [phone](screens/menu-phone.webp) | – |
| Choose a day | [phone](screens/day-phone.webp) | [computer](screens/day-laptop.webp) |
| More than seven days | [phone](screens/calendar-phone.webp) | [computer](screens/calendar-laptop.webp) |
| Change the berry | [phone](screens/change-berry-phone.webp) | [computer](screens/change-berry-laptop.webp) |
| Opened directly, no berry yet | [phone](screens/direct-link-phone.webp) | [computer](screens/direct-link-laptop.webp) |
| Name and phone | [phone](screens/details-phone.webp) | [computer](screens/details-laptop.webp) |
| Something is missing | [phone](screens/details-missing-phone.webp) | [computer](screens/details-missing-laptop.webp) |
| Home delivery | [phone](screens/delivery-phone.webp) | [computer](screens/delivery-laptop.webp) |
| Reservation sent | [phone](screens/sent-phone.webp) | [computer](screens/sent-laptop.webp) |

**When something is wrong**

| Screen | Phone | Computer |
|---|---|---|
| Full, coming, ask us | [phone](screens/not-available-phone.webp) | [computer](screens/not-available-laptop.webp) |
| Season over | [phone](screens/season-over-phone.webp) | [computer](screens/season-over-laptop.webp) |
| Shop paused | [phone](screens/paused-phone.webp) | [computer](screens/paused-laptop.webp) |
| Day too full for the new berry | [phone](screens/no-fit-phone.webp) | [computer](screens/no-fit-laptop.webp) |
| Old product link | [phone](screens/old-link-phone.webp) | [computer](screens/old-link-laptop.webp) |
| The day filled up meanwhile | [phone](screens/day-taken-phone.webp) | [computer](screens/day-taken-laptop.webp) |
| No answer after sending | [phone](screens/no-answer-phone.webp) | [computer](screens/no-answer-laptop.webp) |
| Page not found | [phone](screens/not-found-phone.webp) | [computer](screens/not-found-laptop.webp) |

**Other pages**

| Screen | Phone | Computer |
|---|---|---|
| How to reserve | [phone](screens/how-phone.webp) | [computer](screens/how-laptop.webp) |
| Reviews | [phone](screens/reviews-phone.webp) | [computer](screens/reviews-laptop.webp) |
| No reviews yet | [phone](screens/reviews-empty-phone.webp) | [computer](screens/reviews-empty-laptop.webp) |
| Write a review | [phone](screens/write-review-phone.webp) | [computer](screens/write-review-laptop.webp) |
| Review not complete | [phone](screens/review-errors-phone.webp) | [computer](screens/review-errors-laptop.webp) |
| Review sent | [phone](screens/review-sent-phone.webp) | [computer](screens/review-sent-laptop.webp) |
| About us | [phone](screens/about-phone.webp) | [computer](screens/about-laptop.webp) |
| Privacy notice | [phone](screens/privacy-phone.webp) | [computer](screens/privacy-laptop.webp) |
