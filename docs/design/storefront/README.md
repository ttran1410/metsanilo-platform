---
status: future
area: design
code:
  - src/app/[locale]
  - src/domain/storefront-themes.ts
  - src/app/admin/theme
last_verified: 2027-01-02
---

# Storefront looks (white label)

The agreed design for the shop's pages, for phone and computer. It is the target; [../current.md](../current.md) describes what the code does today. Approved by the owner on 30 December 2026. Of the new looks, Sato is built and can be published.

A **look** is the layout, the fonts and the shapes. Every look has one or two **themes**, which are its colours: only those that suit it. The owner chooses both in Storefront in the admin. The reservation, the order of the pages, the text sizes and the error messages are the same in every look.

| Folder | Holds |
|---|---|
| [classic/](classic/README.md) | The shop as it is before this work, kept unchanged as the way back |
| [sato/](sato/README.md) | Today's design with the new reservation. Theme: Forest harvest |
| [kirkas/](kirkas/README.md) | Clean and modern, white page, big photos. Theme: Metsä (green) |
| [avara/](avara/README.md) | Roomy, a wide photo, one large panel for each berry. Themes: Mustikka (blue), Havu (dark green) |
| [suora/](suora/README.md) | Direct, berry and size chosen right on the front page. Theme: Kivi (light grey and black) |
| [ruutu/](ruutu/README.md) | Tiles, every important fact has its own box. Theme: Puolukka (lingonberry red) |
| [admin/](admin/README.md) | Choosing a look and theme, publishing, going back, texts |
| [rules.md](rules.md) | What holds in every look: older customers, what must be shown, sizes, the reservation, every state |
| [shared.css](shared.css) | The styles several looks share |
| [source.tar.xz](source.tar.xz) | The clickable prototype (`proposal/index.html`, one page with everything in it), the admin pages inside it (`admin/`), and the scripts that check it and take the pictures. `README.txt` tells how. Unpack outside the repository: `tar -xf source.tar.xz -C <folder>` |

Each look's folder holds its pictures in `screens/` (Finnish for phone and computer, four pages on a tablet, and three pages in English), its colours in `README.md` and its styles in `look.css`. The code follows the same split: one folder per look, so a look can be changed or removed without touching another.

Never add screenshots of the real shop's reviews, customers or admin here. The repository is public.

## How to go back

Going back never needs a release. Three ways, from quick to slow:

| Situation | What to do | Who | How long |
|---|---|---|---|
| A look or theme does not look good | Storefront → History → **Go back** | Owner | Seconds |
| The new design as a whole does not work | Storefront → History → **The shop before the redesign** → Go back. It brings back the old pages and the old reservation | Owner | Seconds |
| A release is broken | First go back to the shop before the redesign, then follow [Roll back](../../engineering/release.md) | Owner | Minutes |

What makes this safe:

- After every release the shop still shows `classic`. Customers see a new look only when the owner publishes it.
- `classic` is always in History, however many versions came after it.
- The order API, prices, days and capacity do not change with the look, so an order started in one look can be sent after a switch.
- Database changes only add columns with a default. The release before still works with them.
- An unknown look or theme falls back to `classic` and `forest-harvest`, never to an error.
- `classic` is removed only when the owner says so in its own issue.

Going back does not restore texts. Every text has its own "Use the original text".

## Decided by the owner

| Decision | Date |
|---|---|
| Today's design stays as one look, Sato, with the new reservation | 2026-12-30 |
| On a computer Sato keeps today's hero; on a phone the hero is tidied | 2026-12-30 |
| Five looks: Sato, Kirkas, Avara, Suora and Ruutu. The first ideas Lappu, Hiljaisuus and Tori are dropped: they looked old, not modern | 2026-12-30 |
| Each look has one or two themes of its own, only those that suit it | 2026-12-30 |
| A design never leaves out information the customer needs | 2026-12-30 |
| This shop comes first; the brand fields are made ready for others | 2026-12-30 |
| 10 l is the largest bucket and leads. A customer can take as many 10 l buckets as there are berries for on that day | 2026-12-30 |
| Sizes under 10 l are what the staff set for each berry. They are small links, one per reservation | 2026-12-30 |
| Up to 7 days are buttons, more are a month calendar, as today. Full days count too, there are arrows between months, and a crossed-out day tells why | 2026-12-30 |
| The year follows the seasons in the admin, and the area and the slogan can be changed in Brand and texts, so another shop can use its own | 2026-12-30 |
| Most customers are older people: design for them first | 2026-12-30 |
| The customer can change the berry or size at any step, also after opening a direct link | 2026-12-30 |
| Each look is kept in its own folder, and there is always a way back | 2026-12-30 |
| Every look shows the same heading and introduction, starting with today's words. | 2026-12-30 |
| The old shop is kept until the 2027 season has ended, and removed only after the owner's yes | 2026-12-30 |
| A berry has one large photo and a button to the others; nothing moves by itself. The best-price mark stays | 2026-12-30 |
| "Questions? Call or send a message" is on the sent page, and Cookies stands beside Privacy at the bottom of every page | 2026-12-30 |
| The chat, when it comes, opens from the top menu on a computer and from the bottom bar on a phone | 2026-12-30 |
| Email and message are always visible in the reservation, and optional | 2026-12-30 |
| "How do I cancel?" says to call or send a message with the reservation number, name and phone number. While the order page is on, it also names that page (#1221) | 2026-12-30 |
| In the new reservation no day is chosen beforehand | 2026-12-31 |
| What was typed stays with Back and with a change of language, not after loading the page again | 2026-12-31 |
| For a delivery only the street is required | 2026-12-31 |
| Sato's Reviews page says what "Verified buyer" means and that other reviewers are not checked, because the Finnish consumer authority wants a shop to say whether it checks reviews. The pictures lack the line | 2026-12-31 |
| During a pause Sato keeps the berries and prices | 2026-12-31 |
| The home page shows only reviews with 5 stars that staff chose, and says so. With none that part is hidden. The Reviews page shows every published review, in the customer's own words (#1506) | 2027-01-02 |
| Whether a season is over follows the seasons and dates that staff set, never the calendar year | 2026-12-31 |

## Where the design gives way to the code

| The pictures show | The code does |
|---|---|
| "Porin tori", its address, the time and the instructions | They come from Settings and stay on the reservation and the receipt |
| Cash, bank transfer or MobilePay | The payment methods that are on in Settings |
| Shop name and logo under Brand and texts | They stay in Settings → Shop details, their only home. The tab links there |
| Example reviews, days, litres, phone and email | The shop's own data |
| All links at the bottom of the page | Only the pages that are on in Settings; Privacy notice and Cookies always |
| A paused shop without berries and prices | Sato keeps them, as today's shop does |
| A star filter with every number of stars | Only the stars that somebody gave |
| "A reservation number or Facebook username works too" under the review form's contact field | Names only the reservation number, until a username finds an order ([#1216](https://github.com/ttran1410/metsanilo-platform/issues/1216)) |
| "Tämän vuoden kausi on päättynyt", "Mitä myimme tänä vuonna" | No year: "Kausi on päättynyt", "Mitä myimme". Shown when the last season has ended and no season goes on or is planned |
| The privacy notice and the Cookies page | One text for every look, kept outside the looks. Its facts must match what the shop does on the day it is released ([#730](https://github.com/ttran1410/metsanilo-platform/issues/730)) |
