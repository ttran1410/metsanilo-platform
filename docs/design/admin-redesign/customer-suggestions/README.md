---
status: current
area: design
code:
  - src/app/admin/orders/form
  - src/app/admin/orders/detail
  - src/app/admin/customers
last_verified: 2026-12-30
---

# Customer suggestions: design

Approved by the owner on 30 December 2026, not built yet. Feature: [#1173](https://github.com/ttran1410/metsanilo-platform/issues/1173). The issues hold the rules; where they and a picture disagree, the issue wins.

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
