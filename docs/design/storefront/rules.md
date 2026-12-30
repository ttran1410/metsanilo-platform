---
status: future
area: design
code:
  - src/app/[locale]/reserve/page.tsx
  - src/app/[locale]/order-form.tsx
  - src/domain/order-intake.ts
last_verified: 2026-12-30
---

# Rules for every look

A look changes how things look, never these rules.

## Older customers first

- Normal text is 19 px, nothing is under 17 px, fields and main buttons use 20 px. Set sizes in `rem`, so they follow the text size chosen on the phone. Pages work at 200%.
- Everything to tap is at least 48 px high; main buttons are 60 px.
- Text has at least 4.5:1 contrast in every theme, also the secondary text.
- The phone number is on every step of the reservation. Calling comes before text message and WhatsApp.
- Buttons have words: "Valikko", not only an icon. Nothing is shown only by colour.
- One question at a time, short Finnish sentences, no time limit. What was typed is never lost.

## What every look must show

A look may move, group or enlarge these, never leave one out.

| Page | Always there |
|---|---|
| Home | Heading and introduction; the next pickup day, its place and the litres left; no prepayment; where the berries come from, how fresh they are and how they are packed; how reserving works; the review average, the number of reviews and some reviews; how to contact the shop |
| Each berry | Photo, name, description, its state, and every size with its price and price per litre |
| Reservation | The step; the chosen berry, size and price, and a way to change them; the total; each day with the litres left or why it cannot be chosen; the pickup place, address, time and instructions, or that the delivery price is agreed separately; that nothing is paid now; the privacy notice; the phone number |
| Sent | Reservation number, what was reserved, the day and place, the price, what happens next, and call, text and WhatsApp |

## Bucket sizes

| Size | How it is shown | How many |
|---|---|---|
| 10 l | The main button | Any number while that day has enough berries. Buttons 1 to 5, then "Enemmän" / "More" to type a number |
| Under 10 l (1 to 9 l) | Small links under the main button, those the staff set for that berry | One per reservation |
| The berry has no 10 l bucket | Its largest size is the main button | One per reservation |

- Never write sizes into the code or the texts: they come from the berry's packages.
- The page says how many buckets one day can take. Days with too few litres stay visible with the reason. The server decides, and refuses what no longer fits.
- The server already allows a quantity other than 1 only for the 10 l package, and at most 100. It needs no change.

## The reservation

| Step | Asks | Notes |
|---|---|---|
| 1 | Berry and size | On the home page, or on `/reserve` when no valid product came in the link |
| 2 | Day, number of buckets, pickup or delivery | Up to 7 days as buttons, more as a calendar: see [Choosing a day](#choosing-a-day) |
| 3 | Name and phone; address for a delivery | Email and message behind one link. The consent for offers is never ticked beforehand |
| – | Sent | Reservation number, what happens next, how to contact the shop. The heading gets the focus |

- `/reserve?product=&package=` opens step 2 with that choice. Old links keep working.
- **Changing the berry or size** opens the list in place, on step 2 and 3. Name, phone, address, method, the day and the number of 10 l buckets stay. If the day is too full for the new choice, only the day is asked again.
- One reservation holds one kind of berry. "Reserve something else too" starts a new one.
- Prices, days and litres come from the server. The same reservation is never made twice (idempotency key).

## Choosing a day

The same in every look. The limit of 7 is today's rule (`QUICK_SELECT_DATE_LIMIT` in `reservation-date-picker.tsx`).

| Days for the berry | How they are shown |
|---|---|
| 1 to 7 | One button per day, with the litres left, or why it cannot be chosen |
| 8 or more | A month calendar from Monday. Days that cannot be chosen are crossed out |

- **Count every day the berry is on sale from today on, also full days and days with too few litres.** Today's shop counts only the days that fit the order. Changing the number of buckets must never turn the calendar into buttons, or back.
- **Months.** The calendar opens on the month of the chosen day. When the days are in more than one month, there are arrows for the previous and the next month beside the month's name, at least 48 px, labelled in fi and en. They stop at the first and the last month with days.
- **Why a day is crossed out.** Pressing it shows the reason under the calendar and leaves the chosen day as it was: "täynnä" / "full", "vain 8 l jäljellä" / "only 8 l left", or for any other day "tälle päivälle ei voi varata" / "this day cannot be reserved". Before anything is pressed, a sentence there says that this is possible. It can be reached with the keyboard, and a screen reader hears the reason too. Picture: `calendar-why` in each look's folder.
- Under the calendar stands the chosen day with its weekday, date and litres left.

## Every state

| State | What the customer sees |
|---|---|
| Something is missing | The message at the field, and the focus on the first one |
| The day filled up meanwhile | Which day, that everything typed is kept, and the days that are free now |
| No answer after sending | That it is safe to send again |
| The link's product is gone | A sentence, and the list of berries |
| Full, coming, ask us | A word on the product, and the day the harvest starts when it is known |
| Shop paused | A message at the top with call and text buttons; the other pages still work |
| Season over | A message at the top; the products stay as information |
| No reviews yet | An invitation to write the first one |

A day is offered only when at least the smallest package on sale fits. "Next pickup" names the first day that fits a 10 l bucket.

## Area, season and slogan

The same in every look. No look and no page has its own year, area or slogan.

- **Area.** Every sentence that names it takes it from Brand and texts, never from the code. Finnish needs two forms, written by the staff because they cannot be worked out: whose forest ("Satakunnan", "Turun") and from where ("Satakunnasta", "Turusta", "Pohjanmaalta"). English has one name. Write new Finnish sentences so that one of the two forms fits: "Turun alueella", not "Turussa".
- **Season.** The year is the first year of the season that is on now; else of the next one; else of the last one; without any season, the calendar year. It is worked out in one place on the server, in the shop's time zone. The © year stays the calendar year.
- **Slogan.** "Satakunnan metsästä pöytään" / "From Satakunta forest to table", at the bottom of every page, followed by "· Kausi 2027" / "· Season 2027". Its words can be changed; the season is added by itself.
- **Pickup place.** Its name comes from Settings and stands after a colon ("Nouto: Porin tori"), because its Finnish ending cannot be worked out either.
- Check each look with the longest area name, "Pohjois-Pohjanmaan" / "Northern Ostrobothnia".

## Building a look

- One folder per look in the code. Shared: data loading, the reservation's logic, form checks, translations. A look holds only markup and styles.
- Load only the styles and fonts of the look on show, and serve the fonts from the shop itself, never from another company.
- Add the look to the contrast test with every theme, in the same PR.
- Check at 390 × 844, 768 × 1024 and 1280 × 800, in fi and en, with the keyboard and at 200% text.
- Check in both languages at 320, 360, 390, 820, 960, 1024 and 1180 px that no text runs over a box, a button or other text, and that no price, day or button text breaks in two. English and Finnish break in different places. Below 960 px every look uses its phone layout.
- Check one berry with many sizes, one without a 10 l bucket, and 1, 5 and 12 buckets.
- Check the days with 7, with 8 and with days in two months.
