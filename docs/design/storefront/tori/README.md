---
status: future
area: design
code:
  - src/domain/storefront-themes.ts
  - src/app/[locale]/page.tsx
last_verified: 2026-12-30
---

# Tori

Look key `tori`: the market square; a bold poster. Example data only. Rules for every look: [rules.md](../rules.md).

| Home on a computer | Home on a phone |
|---|---|
| ![Tori home on a computer](screens/home-laptop.webp) | ![Tori home on a phone](screens/home-phone.webp) |

## What makes it Tori

- Header, hero and footer are one full field of the theme's colour.
- The pickup facts sit in a box of the accent colour.
- Products are framed with a dark line, and the price is a filled block.

| Part | Value |
|---|---|
| Headings | Finlandica Headline |
| Text | Source Sans 3 |
| Corners | 0 px, square corners |

Exact sizes and rules: [look.css](look.css).

## Themes

The first one is the default.

| Theme | Key | page | surface | muted | ink | line | button | on-button | brand-text | accent | on-accent | Pictures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Kuusi | `kuusi` | `#ffffff` | `#ffffff` | `#eef2ec` | `#17201b` | `#cfd5cd` | `#14532d` | `#ffffff` | `#14532d` | `#ffcc66` | `#17201b` | [computer](screens/theme-kuusi-laptop.webp), [phone](screens/theme-kuusi-phone.webp) |
| Marja-aika | `marja-aika` | `#fff8f4` | `#fffdfb` | `#f3e6e3` | `#2b171e` | `#e0cbc9` | `#8b2f4c` | `#ffffff` | `#8b2f4c` | `#f6c9c4` | `#2b171e` | [computer](screens/theme-marja-aika-laptop.webp), [phone](screens/theme-marja-aika-phone.webp) |
| Lakka | `lakka` | `#fffaf0` | `#ffffff` | `#fbedc9` | `#2a1d05` | `#e0cc98` | `#f2b632` | `#2a1d05` | `#7a4b00` | `#2a1d05` | `#ffffff` | [computer](screens/theme-lakka-laptop.webp), [phone](screens/theme-lakka-phone.webp) |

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
