---
status: future
area: design
code:
  - src/app/cookies-page.tsx
  - src/app/privacy-notice.tsx
  - src/lib/browser-storage.ts
  - src/app/[locale]/_looks/show-look.tsx
  - src/domain/page-visits.ts
  - src/domain/visits-report.ts
last_verified: 2027-01-02
---

# Cookie popup and visitor statistics

**Not built.** Visitors choose whether the shop may remember their visits. "Necessary" is always on, and "Visit statistics" is off until the visitor says yes. The owner then sees which source brings reservations, how far visitors get, who comes back and how many people visit. Approved by the owner on 1 January 2027. Main issue: [#1455](https://github.com/ttran1410/metsanilo-platform/issues/1455). Why: [ADR-0030](../../decisions/0030-statistics-only-after-a-yes.md).

| File | Holds |
|---|---|
| [side-effects.md](side-effects.md) | What it changes in every other feature, and the files that other work changes too |
| [screens.md](screens.md) | The pictures |
| [prototype.tar.xz](prototype.tar.xz) | The clickable drawings of every look, in both languages, with their source. Unpack outside the repository (`tar -xf prototype.tar.xz -C <folder>`) and open `cookie-popup/index.html`. `source/README.txt` tells how to make them again |

People, orders and numbers are made up. Never add pictures of real customers or of the live admin here.

When something disagrees: the code wins over this folder, the issue of the step wins over the plan, and the plan wins over a picture.

## What visitors see

- **The popup** has "Vain välttämättömät" / "Only necessary" and "Hyväksy kaikki" / "Accept all", the same size and weight. Under them "Valitse itse" / "Choose yourself" and "Lue lisää" / "Read more", which opens the Cookies page.
- **Choose yourself** shows "Necessary", always on, and "Visit statistics", off.
- **The Cookies page** has the same switch for everybody who has answered: in every look, in `classic`, and also while the setting is off. So a yes can always be taken back. The bottom of every page already links there.
- The answer is remembered for 6 months. Then the popup asks again.
- The words are fixed in the code and not in Brand and texts, because they must match what is saved.

Where the popup stands, and what every look must do, is in the [rules for every look](../storefront/rules.md#the-cookie-popup-planned).

## What is saved

| | Without a yes | After a yes |
|---|---|---|
| Daily totals ([ADR-0027](../../decisions/0027-count-visits-as-daily-totals.md)) | Yes, as today | Yes, as today |
| Cookie with the answer, 6 months | After a no | Yes |
| Cookie with the statistics key, random, 30 days after the last visit | No | Yes |
| The visit: statistics key, day, page, source, berry, look, language and what happened | No | Yes, for 15 months |

- **What happened** is one of: reserved on the website, reserved in the chat, asked for a place on the waiting list. Each is yes or no for the visitor, never a number. It is marked after the order or the place is saved, and a mark that fails never stops them.
- **Never saved with a visit:** a time, name, phone number, email, order number, the order's request key, a private link, the chat key or the network address. Steps in order need a counter, not a time. Only pages on the list in `src/domain/visit-names.ts` are saved.
- **Saved visits are personal data** with a random key. Never call them anonymous: on a quiet day, the day and the berry can point to one order. Only the daily totals are anonymous.
- **Turning it off** deletes the key and its visits. That works only in the same browser and within 30 days of the last visit. After that nobody can find them, and they go after 15 months or soon after, because cleanup runs when staff open the admin. The texts must say both.
- **Not saved:** signed-in staff, try-outs of a look, `classic`, private order and picker pages, and everybody while a switch is off.
- Yes and no answers are counted as anonymous daily totals. People who do not answer cannot be counted.

## What staff see

- **Settings, Storefront, Visits:** "Ask visitors about statistics", off at first. It shows only while Count visits is on, with a note that the shop before the redesign has no popup.
- **Reports, Visits:** one choice, "All visits" or "Visitors who agreed". All visits is today's report. The new part shows where visitors came from, how far they came, who came back, each berry and each look. Under 20 visitors there is "–" and no percentage.
- The two parts are never added together: one counts openings of everybody, the other people who agreed. Export CSV gives the part on the screen.
- The report says what it leaves out: people who did not agree, and orders by phone, message or staff. It shows no euros or litres by source.

## Order of building

| Step | Issue | Waits for |
|---|---|---|
| This plan | [#1456](https://github.com/ttran1410/metsanilo-platform/issues/1456) | |
| Saving visits, with the database change and the setting | [#1457](https://github.com/ttran1410/metsanilo-platform/issues/1457) | |
| The popup in Sato, the switch on the Cookies page, all texts | [#1458](https://github.com/ttran1410/metsanilo-platform/issues/1458) | #1457, and part 4 of [#1438](https://github.com/ttran1410/metsanilo-platform/issues/1438) |
| The report | [#1459](https://github.com/ttran1410/metsanilo-platform/issues/1459) | #1457 |
| The popup in Kirkas, Avara, Suora and Ruutu | [#1144](https://github.com/ttran1410/metsanilo-platform/issues/1144), [#1145](https://github.com/ttran1410/metsanilo-platform/issues/1145), [#1146](https://github.com/ttran1410/metsanilo-platform/issues/1146), [#1154](https://github.com/ttran1410/metsanilo-platform/issues/1154) | The look itself |
| Try it with older customers, then turn it on | [#1460](https://github.com/ttran1410/metsanilo-platform/issues/1460) | The two weeks of comparing Sato with the old shop ([#1148](https://github.com/ttran1410/metsanilo-platform/issues/1148)) |

## Still open

- With 200 % text on a phone the buttons are below the edge of the popup and need scrolling ([picture](screens/sato-large-text-phone.webp)). #1458 must do better, for example with a box in the page.
- At 1180 × 1060 px the popup in Ruutu covers one berry button. The page can be scrolled.
- When a visitor comes from two sources, which one counts? Suggested in #1459: the first one in the chosen period.
