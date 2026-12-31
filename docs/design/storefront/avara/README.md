---
status: future
area: design
code:
  - src/domain/storefront-themes.ts
  - src/app/[locale]/_looks
  - src/app/[locale]/_shop
last_verified: 2026-12-31
---

# Avara

Look key `avara`: roomy; a wide photo and one large panel for each berry. Example data only. Rules for every look: [rules.md](../rules.md).

| Home on a computer | Home on a phone |
|---|---|
| ![Avara home on a computer](screens/home-laptop.webp) | ![Avara home on a phone](screens/home-phone.webp) |

## What makes it Avara

- The front photo goes from edge to edge, and the heading, button and next pickup lie on a white card over it.
- Each berry is one wide panel: photo on one side, facts and prices on the other.
- Light grey-blue page, white panels, soft corners, a dark footer.

| Part | Value |
|---|---|
| Font | Figtree |
| Corners | 20 to 28 px for panels, main buttons fully round |

Exact sizes: [look.css](look.css), and [shared.css](../shared.css) for what several looks share.

## Themes

The first one is the default.

| Theme | Key | page | surface | muted | ink | line | button | on-button | brand-text | accent | on-accent | footer | Pictures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Mustikka | `mustikka` | `#f3f4f8` | `#ffffff` | `#e9ebf5` | `#171a2e` | `#dadde9` | `#2b3674` | `#ffffff` | `#2b3674` | `#2b3674` | `#ffffff` | `#171d42` | All below |
| Havu | `havu` | `#f3f4f1` | `#ffffff` | `#eaeee9` | `#1b221e` | `#dcdfd9` | `#1f4d3a` | `#ffffff` | `#1f4d3a` | `#1f4d3a` | `#ffffff` | `#17362a` | Home: [computer](screens/theme-havu-home-laptop.webp), [phone](screens/theme-havu-home-phone.webp). Day: [computer](screens/theme-havu-day-laptop.webp), [phone](screens/theme-havu-day-phone.webp) |

## Screens

**Reservation**

| Screen | Phone | Computer |
|---|---|---|
| Home and buckets | [phone](screens/home-phone.webp) | [computer](screens/home-laptop.webp) |
| More photos of a berry | [phone](screens/photos-phone.webp) | [computer](screens/photos-laptop.webp) |
| Other sizes set by the staff | [phone](screens/many-sizes-phone.webp) | [computer](screens/many-sizes-laptop.webp) |
| Menu on the phone | [phone](screens/menu-phone.webp) | – |
| Choose a day | [phone](screens/day-phone.webp) | [computer](screens/day-laptop.webp) |
| Three buckets | [phone](screens/three-buckets-phone.webp) | [computer](screens/three-buckets-laptop.webp) |
| More than five buckets | [phone](screens/many-buckets-phone.webp) | [computer](screens/many-buckets-laptop.webp) |
| A size under 10 l, only one | [phone](screens/small-size-phone.webp) | [computer](screens/small-size-laptop.webp) |
| More than seven days | [phone](screens/calendar-phone.webp) | [computer](screens/calendar-laptop.webp) |
| Why a day is crossed out | [phone](screens/calendar-why-phone.webp) | [computer](screens/calendar-why-laptop.webp) |
| Change the berry | [phone](screens/change-berry-phone.webp) | [computer](screens/change-berry-laptop.webp) |
| Opened directly, no berry yet | [phone](screens/direct-link-phone.webp) | [computer](screens/direct-link-laptop.webp) |
| Name and phone | [phone](screens/details-phone.webp) | [computer](screens/details-laptop.webp) |
| Something is missing | [phone](screens/details-missing-phone.webp) | [computer](screens/details-missing-laptop.webp) |
| Home delivery | [phone](screens/delivery-phone.webp) | [computer](screens/delivery-laptop.webp) |
| Reservation sent, pickup | [phone](screens/sent-phone.webp) | [computer](screens/sent-laptop.webp) |
| Reservation sent, home delivery | [phone](screens/sent-delivery-phone.webp) | [computer](screens/sent-delivery-laptop.webp) |

**When something is wrong**

| Screen | Phone | Computer |
|---|---|---|
| Full, coming, ask us | [phone](screens/not-available-phone.webp) | [computer](screens/not-available-laptop.webp) |
| Season over | [phone](screens/season-over-phone.webp) | [computer](screens/season-over-laptop.webp) |
| Shop paused | [phone](screens/paused-phone.webp) | [computer](screens/paused-laptop.webp) |
| Day too full for the new berry | [phone](screens/no-fit-phone.webp) | [computer](screens/no-fit-laptop.webp) |
| Old product link | [phone](screens/old-link-phone.webp) | [computer](screens/old-link-laptop.webp) |
| The day filled up meanwhile | [phone](screens/day-taken-phone.webp) | [computer](screens/day-taken-laptop.webp) |
| The day was closed meanwhile | [phone](screens/day-closed-phone.webp) | [computer](screens/day-closed-laptop.webp) |
| Too late for today | [phone](screens/too-late-today-phone.webp) | [computer](screens/too-late-today-laptop.webp) |
| No answer after sending | [phone](screens/no-answer-phone.webp) | [computer](screens/no-answer-laptop.webp) |
| The reservation may already be with us | [phone](screens/maybe-received-phone.webp) | [computer](screens/maybe-received-laptop.webp) |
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
| Cookies | [phone](screens/cookies-phone.webp) | [computer](screens/cookies-laptop.webp) |
| Trying the look before publishing: only the owner sees the bar | [phone](screens/trying-phone.webp) | [computer](screens/trying-laptop.webp) |

**In English**

| Screen | Phone | Computer |
|---|---|---|
| Home and buckets | [phone](screens/english-home-phone.webp) | [computer](screens/english-home-laptop.webp) |
| Three buckets | [phone](screens/english-three-buckets-phone.webp) | [computer](screens/english-three-buckets-laptop.webp) |
| Name and phone | [phone](screens/english-details-phone.webp) | [computer](screens/english-details-laptop.webp) |

**On a tablet (768 px)**

The phone layout, wider. [Home](screens/home-tablet.webp), [Choose a day](screens/day-tablet.webp), [Name and phone](screens/details-tablet.webp), [Sent](screens/sent-tablet.webp).
