---
status: future
area: design
code:
  - src/app/admin/orders/detail
  - src/app/admin/reviews
  - src/app/[locale]
  - src/domain/reviews.ts
last_verified: 2027-01-01
---

# Private order link

**Built:** how a review from the shop's form finds its order (#1216, [open-form.md](open-form.md)), the base of the link (#1217), the customer's page with its review form and tick in Settings (#1218, [orders](../../product/orders.md#the-customers-page-1218)), the staff screens that make and send the link (#1219, [orders](../../product/orders.md#the-card-on-the-order-1219)), the link with each website reservation and the page before the handover (#1220), and [asking to cancel](../../product/orders.md#asking-to-cancel-1221) (#1221). Comparing it with the prototype (#1215) is left. Each order gets one private link. The customer follows the reservation with it. After pickup or delivery the same page asks for a review, and the buyer is already verified. Agreed with the owner on 30 December 2026. Main issue: #1214.

| File | Holds |
|---|---|
| [plan.md](plan.md) | What it does, what is decided, the words, the build order and the risks |
| [open-form.md](open-form.md) | How a review without the link finds its order: rules, words and screens |
| [technical.md](technical.md) | Table, functions, API, refusals, rules for the cases around it, tests |
| [side-effects.md](side-effects.md) | What it changes in today's system, and which other plans it meets |
| [compare.md](compare.md) | Every case to put beside the prototype after building |
| [screens.md](screens.md) | The pictures |
| [prototype.tar.xz](prototype.tar.xz) | The clickable prototype. Unpack it outside the repository (`tar -xf prototype.tar.xz -C <folder>`) and open `private-order-link/index.html`. `build.mjs` puts the real admin styles in again, `check.mjs test` and `check.mjs form` try every case |

People, prices and orders are made up. Never add pictures of real customers or of the live admin here.

## When something disagrees

1. The code and the domain rules win over every document here.
2. The rules in `plan.md` and `technical.md` win over a picture.
3. The words and the cases come from the prototype. The five pictures per look in [screens.md](screens.md#the-shop-in-all-five-looks) only show colours and shapes: they are older, and miss how to pay.

## The most important rules

- Staff read every review before it shows in the shop.
- Staff contact the customer before they confirm an order, and say how: phone, text message, WhatsApp or Facebook. Not by email (changed on 31 December 2026, #1263; the pictures still show three choices).
- One order has one link and verifies one review. Only a picked up or delivered order gives the badge.
- The page never shows a full name, phone number, email, address or note.
- The link is never written to logs, errors or the audit log.
- "I can't come", or "I can't take the delivery", only asks. Staff decide, and until then the berries stay reserved.
- An answer from a chat is published only after the customer said yes.
