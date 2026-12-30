---
status: future
area: design
code:
  - src/domain/storefront-themes.ts
  - src/app/[locale]/page.tsx
last_verified: 2026-12-30
---

# Hiljaisuus

Look key `hiljaisuus`: silence; one wide photo leads. Example data only. Rules for every look: [rules.md](../rules.md).

| Home on a computer | Home on a phone |
|---|---|
| ![Hiljaisuus home on a computer](screens/home-laptop.webp) | ![Hiljaisuus home on a phone](screens/home-phone.webp) |

## What makes it Hiljaisuus

- The heading comes first, then a photo from edge to edge, then the pickup facts in one quiet row.
- No boxes around products: space and thin lines separate them.
- One font for everything and very little colour.

| Part | Value |
|---|---|
| Headings | Instrument Sans |
| Text | Instrument Sans |
| Corners | 8 px |

Exact sizes and rules: [look.css](look.css).

## Themes

The first one is the default.

| Theme | Key | page | surface | muted | ink | line | button | on-button | brand-text | accent | on-accent | Pictures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Muste | `muste` | `#ffffff` | `#ffffff` | `#f1f1ef` | `#111111` | `#d6d6d3` | `#111111` | `#ffffff` | `#111111` | `#2d5948` | `#ffffff` | [computer](screens/theme-muste-laptop.webp), [phone](screens/theme-muste-phone.webp) |
| Sumu | `sumu` | `#f3f7f8` | `#ffffff` | `#e2edf0` | `#172a30` | `#c3d6db` | `#24596a` | `#ffffff` | `#24596a` | `#24596a` | `#ffffff` | [computer](screens/theme-sumu-laptop.webp), [phone](screens/theme-sumu-phone.webp) |
| Yö | `yo` | `#101715` | `#18221e` | `#223029` | `#f2f5f1` | `#405148` | `#a6c6b2` | `#101715` | `#a6c6b2` | `#d7aa63` | `#101715` | [computer](screens/theme-yo-laptop.webp), [phone](screens/theme-yo-phone.webp) |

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
