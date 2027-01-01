---
status: future
area: design
code:
  - src/app/admin/orders/detail
  - src/app/admin/reviews
  - src/app/[locale]
last_verified: 2027-01-01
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
| | Just reserved | The card says that Päivi got the link with the reservation | [computer](screens/staff-order-new-computer.webp), [phone](screens/staff-order-new-phone.webp) | #1219, #1220 |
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

### Built differently in #1219

- Add their answer shows the order as a fixed "Who bought the berries?".
- After the handover, a turned-off link is replaced by pressing Ask for a review. There is no separate Make a link.
- A delivery that failed has its own words.
- The message window stays open after a press.
- The question to copy also asks for stars.
- After a rejection the card says so and offers Ask again.

### Built differently in #1220

- The day has the latest time, not a time range. How to pay is the sentence that the shop uses everywhere.
- A part payment says what is left to pay. The pickup's instructions stand under its address.
- The heading leaves out the day when it has passed. A cancelled or missed order shows no price and no steps.
- While the web shop is paused, a cancelled or missed order does not lead to reserving again.
- "Send the link to myself" copies the link on a computer and says so.
- When there is no link, the messages of Confirm and Mark ready come without it.

### Built differently in #1221

- A delivery has its own words: "I can't take the delivery" (owner, 1 January 2027).
- The page says beside the button that changing the day is a call or a message.
- **Keep the order** asks how the customer was contacted, and the server refuses it without that.
- After staff keep the order, the customer can ask again.
- The Orders list, Packing, the pickup desk and Deliveries mark the order with **Asks to cancel**.
- Cancelling a new order is saved as "Customer declined", because that is the step the order has. The customer's page says that the reservation is cancelled.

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

## The shop's review form, and finding the order

Choose **The shop's review form** at the top of the prototype. Rules: [open-form.md](open-form.md).

| ✓ | Case in the prototype | What we agreed | Picture | Step |
|---|---|---|---|---|
| | The form | Phone number or email first. Order number and Facebook username under the field | [computer](screens/shop-open-form-computer.webp), [phone](screens/shop-open-form-phone.webp), [English](screens/shop-open-form-en-phone.webp) | #1143 |
| | Wrong phone number | The message is at the field, says that it can be left empty, and what was typed stays | [computer](screens/shop-open-form-wrong-computer.webp), [phone](screens/shop-open-form-wrong-phone.webp), [English](screens/shop-open-form-en-wrong-phone.webp) | #1143 |
| | Only a name | A name is not enough | [phone](screens/shop-open-form-name-phone.webp), [English](screens/shop-open-form-en-name-phone.webp) | #1143 |
| | After sending | The same words every time. Never if an order was found | [phone](screens/shop-open-form-thanks-phone.webp) | #1143 |
| | Phone number, email or Facebook username | The newest finished order without a review is found. The preview says what found it | [computer](screens/staff-match-found-computer.webp), [phone](screens/staff-match-found-phone.webp) | #1216 |
| | Order number | That order, also when it is older than 3 months |  | #1216 |
| | Several orders | The newest is chosen, and staff can choose another | [computer](screens/staff-match-several-computer.webp), [phone](screens/staff-match-several-phone.webp) | #1216 |
| | Older than 3 months | No badge by itself. One press connects the order | [computer](screens/staff-match-older-computer.webp), [phone](screens/staff-match-older-phone.webp) | #1216 |
| | Username of two customers | Nothing is chosen. Staff choose from the list | [computer](screens/staff-match-two-computer.webp), [phone](screens/staff-match-two-phone.webp), list: [computer](screens/staff-match-two-choose-computer.webp), [phone](screens/staff-match-two-choose-phone.webp) | #1216 |
| | The order already has a review | The review arrives without the badge, and says why | [computer](screens/staff-match-taken-computer.webp), [phone](screens/staff-match-taken-phone.webp) | #1216 |
| | Order not handed over yet | No badge, and says why | [computer](screens/staff-match-not-yet-computer.webp), [phone](screens/staff-match-not-yet-phone.webp) | #1216 |
| | Nothing found, or left empty | Not matched. It can still be published | [computer](screens/staff-match-none-computer.webp), [phone](screens/staff-match-none-phone.webp) | #1216 |
| | The private link comes later | The review from the link has the order. The other one says so | [computer](screens/staff-match-link-later-computer.webp), [phone](screens/staff-match-link-later-phone.webp) | #1216 |
| | Publish | Shows what visitors will see, with or without verified buyer | [computer](screens/staff-match-publish-computer.webp), [phone](screens/staff-match-publish-phone.webp) | #1216 |
| | Staff add a review | The order is found by name and chosen. The name is filled in | [computer](screens/staff-match-add-search-computer.webp), [phone](screens/staff-match-add-search-phone.webp), chosen: [computer](screens/staff-match-add-chosen-computer.webp), [phone](screens/staff-match-add-chosen-phone.webp) | #1216 |
| | Staff add one, no order | A saved customer can be chosen | [computer](screens/staff-match-add-customer-computer.webp), [phone](screens/staff-match-add-customer-phone.webp) | #1216 |

## Also try, because the prototype cannot show it

- Two waiting reviews with the same phone number. The first one that is published gets the order.
- The last day of the 3 months, and the day after.
- Two people press Confirm at the same moment. One gets "Order changed".
- Confirm several orders at once in the orders list.
- Send the same review twice, and on two phones at the same time. Only one is saved.
- Open the link in WhatsApp on a real iPhone and a real Android phone. The preview shows only the shop's name.
- A long message in Text message and in WhatsApp on both phones. Nothing is cut.
- The link in every look of the shop, and in the old design.
- Staff without the right to change orders: no button and no link.
- Text at 200 %, keyboard only, and a screen reader.
- The web page's source and our logs: no full name, phone number, email or link.
