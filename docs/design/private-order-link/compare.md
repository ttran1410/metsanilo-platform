---
status: future
area: design
code:
  - src/app/admin/orders/detail
  - src/app/admin/reviews
  - src/app/[locale]
last_verified: 2026-12-30
---

# Private order link: compare after building

Open the [prototype](README.md), choose the moment, and put the built page beside it. Try each case at 1440 × 900 and 390 × 844, the customer's pages in Finnish and English. Use a throwaway database and made-up people. Write what differs in [#1215](https://github.com/ttran1410/metsanilo-platform/issues/1215).

## Staff: confirm

| ✓ | Case in the prototype | What we agreed | Picture | Step |
|---|---|---|---|---|
| | Just reserved | Confirm asks how the customer was contacted. Nothing is chosen beforehand | [computer](screens/staff-confirm-computer.webp), [phone](screens/staff-confirm-phone.webp) | #925 |
| | Just reserved, press Confirm order at once | A message at the question, and the order stays New |  | #925 |
| | Just reserved, choose WhatsApp | The ready message has berry, day, time, place, price and the link. Any word can be changed | [computer](screens/staff-confirm-computer.webp), [phone](screens/staff-confirm-phone.webp) | #925 |
| | Confirmed | Activity says how the customer was contacted, and who confirmed | [computer](screens/staff-link-menu-computer.webp), [phone](screens/staff-link-menu-phone.webp) | #925 |
| | Ready | The success message offers Write to Päivi |  | #925 |

## Staff: the customer’s link

| ✓ | Case in the prototype | What we agreed | Picture | Step |
|---|---|---|---|---|
| | Just reserved | The card says that Päivi got the link with the reservation | [computer](screens/staff-order-new-computer.webp), [phone](screens/staff-order-new-phone.webp) | #1219 |
| | Confirmed, press the three dots | Open the page, Copy the link, Turn off the link | [computer](screens/staff-link-menu-computer.webp), [phone](screens/staff-link-menu-phone.webp) | #1219 |
| | Confirmed, Turn off the link | Asks first. The old address stops at once | [computer](screens/staff-turn-off-computer.webp), [phone](screens/staff-turn-off-phone.webp) | #1219 |
| | Link turned off | No link, and a button that makes a new one with a new address | [computer](screens/staff-link-off-computer.webp), [phone](screens/staff-link-off-phone.webp) | #1219 |
| | Picked up | Ask for a review, and Add their answer under it | [computer](screens/staff-done-computer.webp), [phone](screens/staff-done-phone.webp) | #1219 |
| | Picked up, Ask for a review | Neutral words, no reward, and “you can also just answer this message” | [computer](screens/staff-ask-window-computer.webp), [phone](screens/staff-ask-window-phone.webp) | #1219 |
| | Answered in WhatsApp | The window is filled in, and first asks if the customer agreed | [computer](screens/staff-add-answer-computer.webp), [phone](screens/staff-add-answer-phone.webp) | #1219 |
| | Answered in WhatsApp, Add review | The review waits in Reviews with WhatsApp and the note | [computer](screens/staff-answer-added-computer.webp), [phone](screens/staff-answer-added-phone.webp) | #1219 |
| | Review sent | The review waits under To decide, already verified | [computer](screens/staff-review-computer.webp), [phone](screens/staff-review-phone.webp) | #1219 |
| | Customer page | A Review column, and the same button for each finished order | [computer](screens/staff-customer-computer.webp), [phone](screens/staff-customer-phone.webp) | #1219 |
| | Order from before the website | Asking makes the link | [computer](screens/staff-old-order-computer.webp), [phone](screens/staff-old-order-phone.webp) | #1219 |
| | Three months later | Asking opens the same link again |  | #1219 |
| | Money returned | Nobody is asked, but the form still works |  | #1219 |
| | Customer’s data erased | No link and no button |  | #1219 |
| | Reviews hidden in Settings | No question about a review |  | #1219 |
| | Settings | One tick for the order page, with what “off” means | [computer](screens/staff-settings-computer.webp), [phone](screens/staff-settings-phone.webp) | #1218 |

## Customer

| ✓ | Case in the prototype | What we agreed | Picture | Step |
|---|---|---|---|---|
| | Just reserved, the last page | The link right under the reservation: open it, or send it to oneself | [phone](screens/shop-sent-phone.webp) | #1220 |
| | Just reserved, the order page | “Saimme varauksesi”, and that the shop will be in contact | [phone](screens/shop-new-phone.webp) | #1220 |
| | Confirmed | Steps, day, time, place, price and how to pay | [phone](screens/shop-confirmed-phone.webp) | #1220 |
| | Ready | “Marjasi ovat valmiina” | [phone](screens/shop-ready-phone.webp) | #1220 |
| | Home delivery, every step | Packed, on the way, delivered. The delivery price is in the sum when it is known |  | #1220 |
| | Picked up | The form, no stars chosen, the name filled in short | [phone](screens/shop-review-form-phone.webp) | #1218 |
| | Picked up, send it empty | A message at each field, and what was typed stays |  | #1218 |
| | Picked up, Julkaise ilman nimeä | The name field becomes “Anonyymi asiakas” |  | #1218 |
| | Review sent | Thank you, and that it is read before it shows | [phone](screens/shop-thanks-phone.webp) | #1218 |
| | Reviews hidden | Thank you, no form | [phone](screens/shop-reviews-hidden-phone.webp) | #1218 |
| | Cancelled | Says so, and leads back to reserving | [phone](screens/shop-cancelled-phone.webp) | #1220 |
| | Not picked up | Says so, and asks to call | [phone](screens/shop-not-picked-up-phone.webp) | #1220 |
| | Three months later | The link has ended, with the phone number | [phone](screens/shop-ended-phone.webp) | #1218 |
| | Link turned off, unknown, or page off | The same answer for all three, with the phone number | [phone](screens/shop-link-off-phone.webp) | #1218 |
| | I can’t come | Asks once more, and says the reservation stays until the shop confirms | [phone](screens/shop-cannot-come-phone.webp) | #1221 |
| | I can’t come, sent | Staff see a yellow note and decide. The litres stay reserved | [computer](screens/staff-cannot-come-computer.webp), [phone](screens/staff-cannot-come-phone.webp) | #1221 |
| | English | Every page above, after pressing English |  | #1218 |

## Also try, because the prototype cannot show it

- Two people press Confirm at the same moment. One gets "Order changed".
- Confirm several orders at once in the orders list.
- Send the same review twice, and on two phones at the same time. Only one is saved.
- Open the link in WhatsApp on a real iPhone and a real Android phone. The preview shows only the shop's name.
- A long message in Text message and in WhatsApp on both phones. Nothing is cut.
- The link in every look of the shop, and in the old design.
- Staff without the right to change orders: no button and no link.
- Text at 200 %, keyboard only, and a screen reader.
- The web page's source and our logs: no full name, phone number, email or link.
