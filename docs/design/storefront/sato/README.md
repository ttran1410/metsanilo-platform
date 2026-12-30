---
status: future
area: design
code:
  - src/domain/storefront-themes.ts
  - src/app/[locale]/page.tsx
last_verified: 2026-12-30
---

# Sato

Look key `sato`: today's design, with the new reservation and larger text. Example data only. Rules for every look: [rules.md](../rules.md).

| Home on a computer | Home on a phone |
|---|---|
| ![Sato home on a computer](screens/home-laptop.webp) | ![Sato home on a phone](screens/home-phone.webp) |

## What makes it Sato

- The green hero with photo, seal and strip stays on a computer; the text on the photo sits on a dark strip.
- On a phone the hero is tidied: heading, one line with the next pickup, one button, the photo. No chips, seal or text on the photo.
- Three rounded product cards, a promise strip under the hero, reviews in cards, a dark footer.
- How it works, Reviews and About keep the layout and the words they have today.

| Part | Value |
|---|---|
| Headings | Iowan Old Style, Baskerville, Georgia (as today) |
| Text | Avenir, system fonts (as today) |
| Corners | 12 px, main buttons fully round |

Exact sizes and rules: [look.css](look.css).

## Themes

The first one is the default.

| Theme | Key | page | surface | muted | ink | line | button | on-button | brand-text | accent | on-accent | footer | Pictures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Forest Harvest | `forest-harvest` | `#f7f7f2` | `#ffffff` | `#eef2ec` | `#17201b` | `#d8d5cd` | `#14532d` | `#ffffff` | `#14532d` | `#343a75` | `#ffffff` | `#10281d` | [computer](screens/theme-forest-harvest-laptop.webp), [phone](screens/theme-forest-harvest-phone.webp) |
| Nordic Ink | `nordic-ink` | `#ffffff` | `#ffffff` | `#f1f1ef` | `#111111` | `#dcdcdc` | `#111111` | `#ffffff` | `#111111` | `#2d5948` | `#ffffff` | `#111111` | [computer](screens/theme-nordic-ink-laptop.webp), [phone](screens/theme-nordic-ink-phone.webp) |
| Berry Season | `berry-season` | `#fff8f4` | `#fffdfb` | `#f3e6e3` | `#2b171e` | `#e4d2d0` | `#3f1e2c` | `#ffffff` | `#3f1e2c` | `#8b3f5c` | `#ffffff` | `#321a25` | [computer](screens/theme-berry-season-laptop.webp), [phone](screens/theme-berry-season-phone.webp) |
| Arctic Mist | `arctic-mist` | `#f3f7f8` | `#ffffff` | `#e6eff1` | `#172a30` | `#cbdde1` | `#24596a` | `#ffffff` | `#24596a` | `#506770` | `#ffffff` | `#16343d` | [computer](screens/theme-arctic-mist-laptop.webp), [phone](screens/theme-arctic-mist-phone.webp) |
| Midnight Spruce | `midnight-spruce` | `#101715` | `#18221e` | `#223029` | `#f2f5f1` | `#405148` | `#1f4a39` | `#ffffff` | `#a6c6b2` | `#7a5417` | `#ffffff` | `#0a100d` | [computer](screens/theme-midnight-spruce-laptop.webp), [phone](screens/theme-midnight-spruce-phone.webp) |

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
