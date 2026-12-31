---
status: current
area: design
code:
  - src/app/[locale]/page.tsx
  - src/app/[locale]/reserve/page.tsx
  - src/app/[locale]/_looks/classic/order-form.tsx
  - src/app/[locale]/_shop/use-reservation.ts
  - src/app/[locale]/_looks/classic/paused-notice.tsx
  - src/app/[locale]/_looks/sato
  - src/domain/availability.ts
  - src/domain/order-intake.ts
last_verified: 2026-12-31
---

# Paused shop message

What customers see while staff have turned off "The web shop takes orders" in Settings. For [#917](https://github.com/ttran1410/metsanilo-platform/issues/917), in today's shop design. Chosen by the owner on 30 December 2026; all sizes during a pause on 31 December 2026.

[prototype.html](prototype.html) is the clickable prototype: download it and open it in a browser. It shows the pages before the change, the chosen version, and the versions that were not chosen. Berries, prices, reviews and contact details are made up. Never add pictures of the live shop's reviews or customers here.

## Decided by the owner

| Question | Chosen | Not chosen |
|---|---|---|
| Do berries and prices stay on the front page? | **Yes, but nothing can be reserved.** Staff still take orders by phone during a pause, so a customer who calls needs the prices | Hiding them |
| Does a berry with more than three sizes show them all? | **Yes, during a pause** (31 December 2026). The link to the rest is hidden then, and a customer who calls needs every price. On other days three sizes and the link stay | Three sizes only |
| What does a customer see who sends a form opened before the pause? | **The reason, with buttons to call and to send a message.** Call takes the place of Send | A sentence only, with a Send button that fails again |
| Does the message tell why the shop is paused? | **No** | A reason written by staff. It would need both languages and a new field in Settings |

## Front page

- The message is at the top, under the menu, with the two buttons.
- Heading of the berries: "Marjat ja hinnat" / "Berries and prices". Beside it: "Tästä näet marjat ja hinnat. Verkossa ei voi juuri nyt varata." / "Here are our berries and prices. You cannot reserve online right now."
- Every berry says "Varaukset tauolla" / "Reservations paused" instead of its usual state. Photos, description, sizes, prices and price per litre stay.
- All sizes of a berry are shown, also when it has more than three. Sizes are not links, and none has the best-price mark. A link to more sizes on the reservation page is not shown.
- Not shown: the next pickup, the litres left, and the button "Varaa marjoja" / "Reserve berries" in the top picture. "Katso valikoima" / "Explore harvest" stays.

## Reserve page

The same message takes the place of the form. The menu, the reviews and the contact details stay.

## A form opened before the pause

- No order is saved, and everything typed stays.
- The page moves to the message, and the message gets the focus.
- Under the form, "Soita" / "Call" with the number takes the place of the send button.

## Words

| Where | Finnish | English |
|---|---|---|
| Heading | Verkkovaraukset ovat tauolla | Online reservations are paused |
| Front and reserve page | Emme ota juuri nyt uusia varauksia verkossa. Jo tehdyt varaukset eivät muutu. Soita tai laita viesti, niin autamme. | We are not taking new reservations online right now. Reservations already made do not change. Call or send a message and we will help. |
| After sending | Varaustasi ei lähetetty. Soita tai laita viesti, niin autamme. Kirjoittamasi tiedot ovat yhä tällä sivulla. | Your reservation was not sent. Call or send a message and we will help. What you typed is still on this page. |
| Buttons | Soita (number), Lähetä viesti | Call (number), Send a message |

Without a phone number the message offers email instead, and without either it has no button. The email texts were added when this was built: "Lähetä sähköpostia, niin autamme." / "Send us an email and we will help.", with the button "Lähetä sähköpostia" / "Send an email".

## A shop that does not exist

"Kauppaa ei ole määritetty." / "Shop is not configured." stays for this case only.

## The new looks

The pictures of the paused shop in [../storefront/](../storefront/README.md) hide the berries. This decision is for today's shop. Sato, as built, also keeps the berries and prices. For the other looks it is not decided; ask before building [#1142](https://github.com/ttran1410/metsanilo-platform/issues/1142).

## Screens

| Screen | Phone | Computer | English |
|---|---|---|---|
| Front page | [top](screens/front-phone.webp), [berries](screens/front-berries-phone.webp) | [whole page](screens/front-laptop.webp) | [top](screens/english-front-phone.webp), [berries](screens/english-front-berries-phone.webp), [computer](screens/english-front-laptop.webp) |
| Reserve page | [phone](screens/reserve-phone.webp) | [computer](screens/reserve-laptop.webp) | The same layout |
| After sending | [phone](screens/form-refused-phone.webp) | [computer](screens/form-refused-laptop.webp) | [phone](screens/english-form-refused-phone.webp), [computer](screens/english-form-refused-laptop.webp) |
| Before, for comparison | [phone](screens/today-front-phone.webp) | | |
