---
status: current
area: design
code:
  - src/app/admin/orders/form
  - src/app/admin/orders/detail
  - src/app/admin/customers
last_verified: 2026-12-31
---

# Customer suggestions: design

Approved by the owner on 30 December 2026. Feature: [#1173](https://github.com/ttran1410/metsanilo-platform/issues/1173). The issues hold the rules; where they and a picture disagree, the issue wins.

**Built:** suggestions while typing (Find1 to Find4, PhFind1 and PhFind2, [#1174](https://github.com/ttran1410/metsanilo-platform/issues/1174); [how they behave](../../../product/customers.md#suggestions-in-the-order-forms-srcdomaincustomer-searchts-1174)) and second names (Names1 to Names3, PhNames1, PhNames2, Join1, Join2, PhJoin1, [#1175](https://github.com/ttran1410/metsanilo-platform/issues/1175); [how they behave](../../../product/customers.md#second-names-srcdomaincustomer-second-namests-1175)) and the question who is ordering (Ask1 to Ask6, PhAsk1, [#1176](https://github.com/ttran1410/metsanilo-platform/issues/1176); [how it behaves](../../../product/orders.md#who-is-ordering-srcdomainorder-customerts-1176)) and the question on a website order (Web1 to Web3, PhWeb1, [#1177](https://github.com/ttran1410/metsanilo-platform/issues/1177); [how it behaves](../../../product/orders.md#customer-identity-review)) and changing the customer of an order (Change1, Change2, PhChange1, PhChange2, [#1178](https://github.com/ttran1410/metsanilo-platform/issues/1178); [how it behaves](../../../product/orders.md#the-customer-of-a-saved-order-srcdomainorder-customer-changets-1178)).

All parts were compared with the pictures on a computer and a phone on 31 December 2026 ([#1181](https://github.com/ttran1410/metsanilo-platform/issues/1181)). The owner keeps the differences below; three others were fixed in [#1308](https://github.com/ttran1410/metsanilo-platform/issues/1308).

The built suggestions differ from the pictures in four ways:

- A phone number is shown as `+358 40 …`, as everywhere in the admin.
- When nobody matches, it says only "No saved customer matches."
- Under a past order it also says that the contact details on the profile do not change.
- On a phone the list pushes the fields below it down and covers none of them.

The built second names differ from the pictures in one way:

- The table for joining two profiles has more rows, such as the money spent and the note, and says what is added and what is not kept.

The built question differs from the pictures in five ways:

- On a computer the answers stand beside the text when there is room, not below it.
- After staff choose one of two customers with one number, a written name that is neither's stays and is asked about next.
- Several customers with the same full name each get a button, beside "No, a new customer".
- Without `customers.write`, only the answers that change no customer are shown.
- Without `customers.read`, no saved number is shown.

Since [#921](https://github.com/ttran1410/metsanilo-platform/issues/921), two answers that would read the same also say the day of the customer's last order, or the day the profile was saved. No picture shows it.

The built website question differs from the pictures in one way:

- When the order or a customer was corrected while the order waited, one button saves it under that customer, or as a new one.

The built change of customer differs from the pictures in one way:

- The tick says "name and contact details", not "name and phone number", and writes the email and Facebook name too.

**Prototype:** unpack [prototype.tar.xz](prototype.tar.xz) outside the repository (`tar -xf prototype.tar.xz -C <folder>`) and open `index.html`. The styles are the admin's own; the people, numbers and orders are made up. `node build.mjs <folder of the repository>` makes the page again from `page.html`.

| Pictures in [screens/](screens) | Show |
|---|---|
| Find1 to Find4, PhFind1, PhFind2 | Suggestions while typing, the filled-in form, a failed search, a past order |
| Names1 to Names3, PhNames1, PhNames2 | A second name on one customer: found, shown, corrected |
| Join1, Join2, PhJoin1 | Joining two profiles and keeping both names |
| Ask1 to Ask6, PhAsk1 | Who is ordering? Each question and what follows |
| Web1 to Web3, PhWeb1 | The question on a website order |
| Change1, Change2, PhChange1, PhChange2 | Changing the customer of a saved order |

Names that start with `Ph` are the phone.
