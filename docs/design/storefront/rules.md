---
status: future
area: design
code:
  - src/app/[locale]/_looks
  - src/app/[locale]/_shop
  - src/domain/storefront-looks.ts
  - src/domain/order-intake.ts
  - src/app/api/public/catalog/route.ts
  - src/domain/page-visits.ts
last_verified: 2027-01-02
---

# Rules for every look

A look changes how things look, never these rules.

## Older customers first

- Normal text is 19 px, nothing is under 17 px, fields and main buttons use 20 px. Set sizes in `rem`, so they follow the text size chosen on the phone. Pages work at 200%.
- Everything to tap is at least 48 px high; main buttons are 60 px.
- Text has at least 4.5:1 contrast in every theme, also the secondary text.
- The phone number is on every step of the reservation. Calling comes before text message and WhatsApp.
- Buttons have words: "Valikko", not only an icon. Nothing is shown only by colour.
- One question at a time, short Finnish sentences, no time limit. What was typed stays with Back and with a change of language. Loading the page again loses it.

## What every look must show

A look may move, group or enlarge these, never leave one out.

| Page | Always there |
|---|---|
| Home | Heading and introduction; the next pickup day, its place and the litres left; no prepayment; where the berries come from, how fresh they are and how they are packed; how reserving works; the reviews that staff chose, with the average and number of all reviews and the words in `_shop/highlight-words.ts` (hidden when none is chosen); how to contact the shop |
| Each berry | One large photo and a button to the others, name, description, its state, every size with its price and price per litre, and the best-price mark on the largest size when there is more than one |
| Reservation | The step; the chosen berry, size and price, and a way to change them; the total; each day with the litres left or why it cannot be chosen; the pickup place, address, time and instructions, or that the delivery price is agreed separately; that nothing is paid now, and how to pay; the links Privacy notice and Cookies; the phone number |
| Sent | Reservation number, what was reserved, the day and the place or the delivery address, the price, how to pay, what happens next, and "Kysyttävää? Soita tai laita viesti." / "Questions? Call or send a message." with call, text and WhatsApp. Right under what was reserved, the block with the reservation's own page (`_shop/own-page.tsx`: open it, or send the link to oneself), only when the answer has `linkPath` |
| Bottom of every page | Shop name, slogan and season, phone, email, and always Privacy notice and Cookies. The links to the other pages follow the page ticks in Settings |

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
| 2 | Day, number of buckets, pickup or delivery | No day is chosen beforehand, and going on waits for one. Up to 7 days as buttons, more as a calendar: see [Choosing a day](#choosing-a-day) |
| 3 | Name and phone; address for a delivery | Email and message are always visible and marked "(valinnainen)" / "(optional)", each with a help text. The consent for offers is never ticked beforehand. See [Contact details](#contact-details) |
| – | Sent | Reservation number, what happens next, how to contact the shop. The heading gets the focus |

- `/reserve?product=&package=` opens step 2 with that choice. Old links keep working.
- **Changing the berry or size** opens the list in place, on step 2 and 3. Name, phone, address, method, the day and the number of 10 l buckets stay. If the day is too full for the new choice, only the day is asked again.
- One reservation holds one kind of berry. "Reserve something else too" starts a new one.
- Prices, days and litres come from the server. The same reservation is never made twice (idempotency key).

## Contact details

- The phone field has the country with its flag and code in front, starting with the shop's country. Under it stands why the number is asked. A number that is too short is told at the field.
- For a delivery, the city starts as the shop's usual city, with "Vaihda, jos osoite on muualla." / "Change it if the address is elsewhere." under it. Without a usual city the field is empty and has no such line.
- For a delivery only the street is required. The postal code and the city can be left empty.
- The reservation number is `R-` and ten characters (`R-5B20C4E1D7`). It stays on one line, also at 320 px, and can be selected and copied.

## Photos of a berry

- One large photo. "Lisää kuvia (2)" / "More photos (2)" opens the others in place under it, and "Piilota kuvat" / "Hide photos" closes them. With one photo there is no button.
- Nothing moves by itself: no slideshow, no swiping needed.
- Picture: `photos` in each look's folder.

## How to pay

One sentence, made from Payment methods in Settings by `paymentText` (`src/domain/payment-method-names.ts`, #1198): "Sinun ei tarvitse maksaa mitään etukäteen. Voit maksaa käteisellä, tilisiirrolla tai MobilePaylla, kun noudat marjat tai kun tuomme ne sinulle." / "You don’t need to pay anything in advance. You can pay in cash, by bank transfer or with MobilePay when you collect your berries or when we deliver them." Other is never named. Every look says it on How it works, under the send button, on the sent page and on the page of an order that is not handed over yet and not paid, and the website chat says it too. A page says it once: no "No prepayment" or "You pay when you get the berries" beside it.

## Reviews

- No star is chosen beforehand.
- The name field shows "Esimerkiksi Aino E." / "For example Aino E.". Ticking "Julkaise ilman nimeä" / "Publish without a name" closes it and shows "Anonyymi asiakas" / "Anonymous customer".
- The permission to publish is a sentence above the send button, not a box to tick.
- The form does not offer to join the customer register, and a review never creates a customer.
- The Reviews page says what "Verified buyer" means and that the writers of other reviews are not checked.

## Choosing a day

The same in every look. The limit of 7 is today's rule (`QUICK_SELECT_DATE_LIMIT` in `_looks/classic/reservation-date-picker.tsx`).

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
| The day was closed meanwhile (`DATE_CLOSED`) | Which day cannot be reserved any more, that everything typed is kept, and the free days. The day itself says "Suljettu" / "Closed". Picture: `day-closed` |
| Too late for today (`SAME_DAY_CUTOFF`) | That today's reservations have closed, and the other days. Picture: `too-late-today` |
| No answer after sending | That it is safe to send again |
| The reservation may already be with us (`IDEMPOTENCY_CONFLICT`) | To call or send a message before sending a new one. Call and message buttons instead of the send button. Picture: `maybe-received` |
| The owner tries a look before publishing | A dark bar at the top: which look, that customers do not see it yet, that reservations are real, and "Lopeta kokeilu" / "Stop trying". Only a signed-in person with the right to change the look sees it. Picture: `trying` |
| The link's product is gone | A sentence, and the list of berries |
| Sold in advance: the harvest has not started, but a day can be reserved | Prices and Reserve as in season, with the day the harvest starts. Never "coming" (#1449) |
| Sold in advance, and every day is taken | "Full", with the day the harvest starts. The button without a day says "Tell me when there are new days" (#1475) |
| Full, coming, ask us | A word on the product, and the day the harvest starts when it is known. In the reservation a size says "Full" only when days take orders and none has room for it, otherwise "No days right now" (`isSizeFull`, #1402) |
| A day that staff closed, or with 0 litres | The day says "Suljettu" / "Closed" and offers no waiting list; it never makes the berry "Full" (#1521) |
| Shop paused | A message at the top with call and text buttons; the other pages still work |
| Season over | A message at the top; the products stay as information |
| No reviews yet | An invitation to write the first one |

A day is offered only when at least the smallest package on sale fits. "Next pickup" names the first day that fits a 10 l bucket.

## Cookies and privacy

- Cookies is a page of its own (`cookies`). It says that the shop stores no cookies when a customer looks around and reserves, and one, `metsanilo-chat`, when they write to staff in the chat (#1205). There is no cookie banner: the chat cannot show the answer without it.
- While visits are [counted](../../product/overview.md#visit-counts-1252), Cookies has a part about it and the privacy notice has a paragraph under "When you open a page". While the counting is off, neither mentions it.
- Both pages exist in every look and cannot be turned off in Settings.

## The cookie popup (planned)

Not built before [#1458](https://github.com/ttran1410/metsanilo-platform/issues/1458) is merged; until then the rules above hold. [Plan and pictures](../cookie-popup/README.md). Words, logic and state are shared in `_shop/`; a look gives the frame and the class names. That part of a look is optional: `classic` has none. `show-look.tsx` decides on the server whether it shows, so it does not flash.

| Where | Place |
|---|---|
| Phone and tablet, under 960 px | On top of the "Ask us" bar, which stays visible with its "1 new" |
| Computer | Bottom right, so the reserve button is free. In Suora bottom left. An open chat is in front of it |
| Every page with a form: reservation, Become a picker, write a review | A box in the page above the step. It covers no field, button or phone number |
| Private order and picker pages, privacy notice, Cookies page | Never |

- "Only necessary" and "Accept all" have the same size and weight. Text is 19 px, nothing under 17, and the two buttons are 60 px.
- With 200% text at 320 px both answers are easy to find. When the popup does not fit, it becomes a box in the page.
- It does not take the focus by itself, and the page behind it works. Answering never reloads the page: what was typed stays.
- The Cookies page has the switch in every look and in `classic`.

## Tell me if a day frees up

A full day on step 2 offers the waiting list while Settings has the tick "Waiting list" ([#1196](https://github.com/ttran1410/metsanilo-platform/issues/1196), [what it does](../../product/waiting-list.md#in-the-shop-1196)). The hook has the steps `wait` (the form) and `waiting` (sent), and the words are in `_shop/waiting-words.ts`; the look draws them (Sato: `wait-step.tsx`). Not in `classic`.

- A day that can be waited for (`canWait`) is pressable, with no `aria-disabled`, and its name says "full". Pressing it opens the offer under the days and keeps the chosen day. Days without an offer stay as before.
- The form is not a step of the reservation: no step number. Its name and phone are the reservation's fields, so they stay.
- A link with `wait=DATE` opens the form of that day (`waitFor.date`, from the chat's "Tell me if Friday frees up", #1200) while the day can still be waited for; otherwise the day step. Back goes to the days. The form's help box has the chat line, so no bar covers "Send my number".
- A berry with `newDaysOffer` has the outlined button of `newDaysLabel` on its home card and in step 1 ([#1209](https://github.com/ttran1410/metsanilo-platform/issues/1209), [what it does](../../product/waiting-list.md#without-a-day-1209)). It opens the same form without a day, as does a link with `wait=new`. The link to its full days, when there is one, stands below it.

## Become a picker

A link at the bottom of every page, only while Settings shows the page ([#1186](https://github.com/ttran1410/metsanilo-platform/issues/1186), [plan](../pickers/README.md)). The page and its form are shared (`_shop/picker-sign-up.tsx`, texts in `_shop/picker-words.ts`), in every look and in `classic`.

The private page (#1190) has no menu entry. Give `picker.OwnPage` the same frame and preserve `otherLanguage` when switching languages. `_shop/picker-own-page.tsx` owns answers and changed details. Keep text at least 17 px and targets at least 48 px, including the header and footer. Let price cards stack at narrow widths. Pass `opening: null` even for an unusable link.

## The page of an order

In every look and in `classic`, with no menu entry ([what it does](../../product/orders.md#the-customers-page-1218)). `_shop/order-page.tsx` owns the states and the review form. Give `order.Page` a private frame: `otherLanguage` is the same page in the other language, with the link in it. Pass `opening: null` even for an unusable link. Before the handover it shows the steps (`parts.steps`), day, place, price and how to pay; `parts.mainButton` is "Reserve berries" on a cancelled or missed order. `_shop/cancel-request.tsx` asks to cancel (#1221) with `parts.ask` (the question), `parts.yes`, `parts.refusal` and, after asking, `parts.note`. The sent step draws `OwnPage` with the look's class names.

## The website chat

Built for every new look ([#1200](https://github.com/ttran1410/metsanilo-platform/issues/1200), [plan](../inbox-chat-waiting-list/chatbot.md)); `classic` never shows it. Only while Website chat is on in Settings, or while staff try a look.

- "Kysy meiltä" / "Ask us" is a button in the top menu on a computer and a bar at the bottom of a phone. A reservation step with "Continue" or "Send" has it as a line in its help box instead, so nothing covers those buttons; the other steps, the sent page and the paused page keep the bar. The page leaves room under the bar and scrolls a focused field above it.
- The window's code loads with the first press (`import()` in the look's `chat.tsx`), never with the page. The conversation and its calls are `_shop/use-chat.ts`, the words `_shop/chat-words.ts`, and where it may open and whether it is open `_shop/chat-place.tsx`. The look draws the button and the window.
- On a phone the window fills the screen (a modal `<dialog>`); on a computer it is a panel at the top right, below the header (also when the bar for trying a look pushes the header down), and the page still works. Opening moves the focus to its heading; an open panel drawn again on the next page leaves the focus where it is; Escape, Close and Back on Android close it and give the focus back to the button. A link in an answer closes it, also on a computer, and the heading of the page it leads to takes the focus, also when the link changes only the query or leads to the same page.
- New answers are read aloud (`role="log"`), and the conversation scrolls to the question an answer belongs to. With large text the whole window scrolls as one; otherwise only the conversation scrolls and the field stays at the bottom. A list of days shows at most 7, from the first free one; "Reserve berries" leads to the rest. Enter sends. A failure keeps what was typed and says why in one line above the field.
- The conversation stays while the customer moves between pages and languages, and is gone after a reload: what they ask the assistant is not stored in the browser. Old answers keep their language.
- **Write to staff** (#1205) shows only while messages to staff are on, or in a try-out, where it sends nothing. The form asks for a message, a phone number and a name. After it is sent the window has two parts, Assistant and Messages, and the button says "1 new" when staff have answered. `_shop/use-conversation.ts` owns the messages, the key and how often it asks; the look draws them (Sato: `chat-staff.tsx`). The words that say what is saved are the owner's: change them only with the owner's yes.
- **Reserve in the chat** (#1210) shows only while it is on in Settings, or in a try-out, where the last button sends nothing. `_shop/use-chat.ts` owns the open reservation and its key, the server says each step, and `_shop/chat-order-words.ts` has the words; the form, refusals, payment text and confirmation use the reservation page's. The look draws them (Sato: `chat-order.tsx`, and `receipt.tsx` for both confirmations). The question field is hidden while the name is asked, so a name is never sent as a question. The price and the last button stay in view, also at 320 px and with 200 % text, and a refusal takes the focus above them. Name and number are never stored in the browser.

## Area, season and slogan

The same in every look. No look and no page has its own year, area or slogan.

- **Area.** Every sentence that names it takes it from Brand and texts, never from the code. Finnish needs two forms, written by the staff because they cannot be worked out: whose forest ("Satakunnan", "Turun") and from where ("Satakunnasta", "Turusta", "Pohjanmaalta"). English has one name. Write new Finnish sentences so that one of the two forms fits: "Turun alueella", not "Turussa".
- **Season.** The year is the first year of the season that is on now; else of the next one; else of the last one; without any season, the calendar year. It is worked out in one place on the server, in the shop's time zone. The © year stays the calendar year.
- **Slogan.** "Satakunnan metsästä pöytään" / "From Satakunta forest to table", at the bottom of every page, followed by "· Kausi 2027" / "· Season 2027". Its words can be changed; the season is added by itself.
- **Pickup place.** Its name comes from Settings and stands after a colon ("Nouto: Porin tori"), because its Finnish ending cannot be worked out either.
- Check each look with the longest area name, "Pohjois-Pohjanmaan" / "Northern Ostrobothnia".

## Building a look

- One private folder per look: `src/app/[locale]/_looks/<look>/`. It holds only markup and styles, and never imports from another look. `tests/storefront-looks.test.tsx` checks the imports, and that no page chooses a look or a theme.
- Shared, in `src/app/[locale]/_shop/`: data loading (`load.ts`), what can be ordered and the next pickup day (`catalog.ts`), form checks and their texts, sending (`send-reservation.ts`), the review form (`review-form.tsx`, `review-words.ts`), the words around the chosen reviews (`highlight-words.ts`). The look gives the form its class names and says what comes after sending.
- The reservation of every new look is `_shop/use-reservation-steps.ts`, with the days (`days.ts`) and the words (`reservation-words.ts`). The look draws the steps. `use-reservation.ts` is the one-page form of `classic`.
- What the hook needs from a look: one `ref` around all steps, `tabIndex={-1}` on each `h1`, `aria-invalid` on a wrong field and `data-refusal` on the refusal message, so the focus finds them. The reservation gets `key={reservation.idempotencyKey}`. The language link calls `keepStepForOtherLanguage`, keeps `product` and `package` in the address and replaces the history entry.
- A look exports the pages of the `Look` type (`_looks/look.ts`). They get their data and never load it. `WriteReviewPage` is optional: without it `/reviews/write` redirects to the look's Reviews page. `NotFoundPage` gets no `shop` when the shop could not be read, and `InfoPage` and the legal `Page` none when it is not configured.
- A look draws the berries from the hook's `products`, not from `setup.products`: after a refusal they are newer. `problem` says why nothing was sent, `lost` why the day or berry is asked again, and `changedSize` what changed about the price or litres: draw it on the details step and on the day step. The text of the privacy notice and Cookies is shared; the look gives `legal`: `Page`, `Section`, `linkClass`, `noteClass` and `quietClass`. Become a picker and the page of an order work the same way: the look gives `picker` and `order`, their frames and the class names in `parts`.
- `storefrontAppearance` (`src/domain/storefront-looks.ts`) decides the look and the theme of a shop, and an unknown look gives `classic`. Pages draw through `showLook`, which puts the look that staff try in its place, so no page chooses for itself. Every call passes `{ opening, preview }`: `opening` says how the page is [counted](../../product/overview.md#visit-counts-1252), and is `null` for a page that is never counted (private, not found, privacy notice, Cookies).
- To add a look: its key, name, one line about it and its themes in `STOREFRONT_LOOKS` (`src/domain/storefront-look-registry.ts`), its folder, and one line each in `show-look.tsx` and `look-styles.tsx`. **Staff can publish whatever is on that list, so mark a look `unfinished: true` until it is finished.**
- An unfinished look: staff can choose and try it, the admin shows "Not finished", and the server refuses to publish it (422). It may lack pages: take those from `classic` in `show-look.tsx` (`{ ...classic, ...look }`), which loads the styles of `classic` too. Remove the mark in the pull request that finishes the look.
- The admin lists a look by itself. History calls `classic` "The shop before the redesign". By hand: give the colour samples in the admin the colours of a new theme key (`src/app/admin/theme/storefront-theme.tsx`).
- The bar for trying a look is shared (`_shop/trying-bar.tsx`), so a look does not draw it.
- The styles and fonts of a look are loaded by its `styles.tsx`, through `next/dynamic` in the client component `look-styles.tsx`. A normal import sends the styles of every look to every page. The small client scripts of the other looks still load.
- Start each stylesheet with `@reference "tailwindcss";`. Without it the build leaves out what older browsers need, such as `-webkit-backdrop-filter`.
- Give each look its own class names: a stylesheet stays loaded while a person moves between pages.
- Serve the fonts from the shop itself, never from another company.
- In the same PR, test the contrast of every theme and the text sizes, as `tests/storefront-sato-style.test.ts` does. It cannot compute `color-mix()`.
- Check at 390 × 844, 768 × 1024 and 1280 × 800, in fi and en, with the keyboard and at 200% text.
- Check in both languages at 320, 360, 390, 768, 960, 1024 and 1180 px that no text runs over a box, a button or other text, and that no price, day or button text breaks in two. English and Finnish break in different places. Below 960 px every look uses its phone layout.
- Check one berry with many sizes, one without a 10 l bucket, and 1, 5 and 12 buckets.
- Check the days with 7, with 8 and with days in two months.
