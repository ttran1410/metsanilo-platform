---
status: future
area: design
code:
  - src/domain/reviews.ts
  - src/app/api/public/reviews
  - src/app/admin/reviews
  - src/app/[locale]/reviews
  - src/app/[locale]/_looks/classic/review-modal.tsx
  - src/app/[locale]/_shop/review-form.tsx
  - src/app/[locale]/_shop/review-form-validation.ts
last_verified: 2026-12-31
---

# How a review finds its order

**Not built yet.** For a review that does not come through the private link: the shop's own form, or a review that staff write down. Agreed with the owner on 30 December 2026. Issue: #1216. The form itself is built for the new looks (`_shop/review-form.tsx`, #1143). Until #1216, the words under its contact field name only the reservation number.

Try it: open the [prototype](README.md) and choose **The shop's review form** at the top. The rules really run there, so anything can be typed.

## Rules

| Way | How the order is found | Time limit |
|---|---|---|
| Private link | The link knows the order | As the link: 3 months |
| Shop's form: phone, email or Facebook username | The newest finished order that has no review yet | To the end of the day 3 months after the handover, in the shop's time zone |
| Shop's form: order number | That exact order, when it is finished | None |
| Staff add a review | They search by phone, email, Facebook username, name or order number, and choose from a list | None |

- **Finished** means picked up or delivered.
- **A Facebook username** is the last part of `https://www.facebook.com/example.user`. `@example.user` and `example.user` are the same, and capitals do not matter. A numeric Facebook ID counts too. An address without a username, such as `facebook.com/share/…`, is not one.
- **A person's name never finds an order by itself.** Two people can have the same name. Staff can search by name and choose.
- **A username only finds the order of a review.** It never joins two customers, and never connects an order to a customer: a username can move to another person.
- **The order is taken when staff publish the review,** not before. A typed number does not prove who is writing. Until then the private link still shows its form, and a review sent there gets the order and the badge.
- **The customer is never told** if an order was found. The page after sending is always the same.
- An erased customer is never found.

## What staff see

| What was found | Buyer in the list | In the preview |
|---|---|---|
| One order, or several | Verified buyer | Bought, and what found it. With several: "Choose another order" |
| Only an order older than 3 months | Older order | Whose it is and when, and **Connect this order** |
| Two customers with the same phone, email or username | Choose buyer | Their names, and **Choose the buyer** |
| The order already has a review | Not matched | Says so. **Open that review**, when it is in the list |
| The order is not handed over yet | Not matched | Says so. After the handover the buyer is verified by itself |
| Nothing, or the field was empty | Not matched | Nothing more. "Link to a buyer" stays under the three dots |

**Link to a buyer** and **Add a review** use the same list. The berry, litres and day come first, then the name and the order number. An order that has a review, or is not handed over, is shown but cannot be chosen. Customers without an order come last, for berries bought before the website.

## The field in the shop's form

One field, last in the form, optional. The phone number comes first, because few people remember an order number.

| | Finnish | English |
|---|---|---|
| Name of the field | Puhelinnumero tai sähköposti, jolla tilasit (valinnainen) | Phone number or email you ordered with (optional) |
| Under the name | Näin voimme merkitä sinut vahvistetuksi ostajaksi. Emme julkaise tätä. | We use it to mark you as a verified buyer. We do not publish it. |
| Under the field | Myös varausnumero tai Facebook-tunnus käy. | A reservation number or Facebook username works too. |
| Wrong phone number | The texts of `src/app/phone-text.ts` | The same |
| Wrong email | Tarkista sähköpostiosoite. | Please check the email address. |
| Address without a username | Tästä osoitteesta ei löydy Facebook-tunnusta. Tarkista se. | There is no Facebook username in this address. Please check it. |
| Only a name | Pelkkä nimi ei riitä. Kirjoita puhelinnumero tai sähköposti. | A name is not enough. Write a phone number or an email. |
| After each of these | Voit myös jättää kentän tyhjäksi. | You can also leave the field empty. |

The form checks only how it is written. A phone number that is right but unknown is sent like any other.

## Suggested in the prototype, for the owner to check

- In **Add a review** the list "Who bought the berries?" replaces the tick "Verified buyer". Choosing a buyer gives the badge, choosing nobody gives none.
- Choosing a buyer fills in the short name, "Riitta A.". It can be changed.
- The Finnish texts above.

## For the person who builds it

- No migration. The review keeps the contact as today; a phone number is saved in its international form.
- When exactly one customer matches, save the customer with the review at once, also when no order counts. Erasing a customer clears the reviews that are linked to them, so without this the contact would stay.
- Save the order when staff publish, connect or choose. Until then work out the match on each read, with one function for the list, the filter "Buyer", the preview and the publishing. Count the 3 months from the day the review was sent, not from today.
- Publishing checks once more, in the same transaction. If the order got a review meanwhile, answer with a conflict and show the review again.
- A list of 25 waiting reviews costs one set of queries, not 25.
- Two customers with one username: the review has no customer, so erasing one of them does not clear its contact. Decide this together with #730.
