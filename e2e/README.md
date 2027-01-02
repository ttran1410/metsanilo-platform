# End-to-end tests

API and browser tests for the finished Metsänilo shop. `npm test` builds the checkout it is in the way production does, starts it on a new SQLite database, signs in one person per role, and runs the tests side by side.

## Run it

You need Node.js 24, Git, Google Chrome, and the shop's own packages (`npm ci` in the main folder). From the main folder:

```bash
npm --prefix e2e ci     # once
npm --prefix e2e test
```

In this folder:

| Command                     | What it does                                                |
| --------------------------- | ----------------------------------------------------------- |
| `npm test`                  | Build your files as they are now, and run everything        |
| `npm run test:again`        | Run without building. Only when nothing in the shop changed |
| `npm test -- --project=api` | API tests only. `--project=ui` for the browser              |
| `npm test -- --grep @money` | Tests with one tag                                          |
| `npm run report`            | Open the report of the last run                             |
| `npm run check`             | Types, lint and format                                      |

Two checkouts can run at the same time when one has another port: `SHOP_PORT=3178 npm test`. `npm run verify` in the main folder runs these tests too and chooses a free port itself.

## Screen sizes

| Where                                      | Size                    | What runs                                                    |
| ------------------------------------------ | ----------------------- | ------------------------------------------------------------ |
| Phone                                      | 412 px                  | Every browser test                                           |
| Laptop                                     | 1280 px                 | Every browser test                                           |
| Small phone, tablet, small laptop, desktop | 360, 820, 1024, 1920 px | The layout check of every main page                          |
| iPhone, in Safari's engine                 | as the phone            | Every browser test: on GitHub, or with `npm run test:iphone` |

On GitHub only the laptop blocks a merge. The phone and the iPhone show their result. The iPhone runs two tests at a time there, not four: with four, Safari's engine crashed while closing pages and stalled the test shop.

The layout of the shop and the admin changes at 640, 900 and 1100 px. The sizes are in `data/screens.ts`. Before the first `npm run test:iphone`, download the engine with `npx playwright install webkit`. It is not a real iPhone: try an important change on one too.

On a phone a button may be in another place. Put that in the page object, such as `openTakePayment`, so a test reads the same on every size. A test of something that a phone does not have gets the tag `@wide-screen`, and the phones leave it out; do not skip it inside the test.

## It never touches real data

- Each run makes a new database in `.run`.
- The shop gets only the variables listed in `environment/settings.ts`. Nothing else from your shell.
- Next.js reads `.env` files by itself, so the shop is built and started in a copy of your files, `.shop`, without them. They are skipped by name, never opened, moved or changed.
- The shop does not start next to an `.env` file.

GitHub sets `E2E_BUILT_CHECKOUT=true`: the shop then starts in the checkout itself, from the build that is already there.

## Folders

| Folder                  | What belongs there                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/api`, `tests/ui` | The tests, by area of the shop                                                                                                                                                          |
| `tests/setup`           | Creates the people and signs them in, once per run                                                                                                                                      |
| `api`                   | One client per area of the API, and the shape of its answers                                                                                                                            |
| `pages`, `components`   | Page objects, and the parts a page is made of                                                                                                                                           |
| `data`                  | People and orders for the tests, and what a workflow needs first (`shopIsReady.ts`)                                                                                                     |
| `fixtures`              | What a test can ask for: `managerApi`, `staffApi`, `contentApi`, `guestApi`, `orderBuilder`, `orderDetailPage`, and for a flow between people `customer`, `staff`, `manager`, `content` |
| `helpers`               | Checks that many tests share                                                                                                                                                            |
| `environment`           | Builds and starts the shop                                                                                                                                                              |

## Rules

- **Test a rule at the lowest level that can prove it.** A new rule gets a Vitest test. Here belong whole flows and what only a screen can show ([which test goes where](../docs/testing/README.md#the-three-levels)).
- **Every test makes its own data.** `orderBuilder` gives each order its own product, so the tests can run in any order. Most orders have the same date, so never count a whole day. A test that must do that, such as one that reads the dashboard, takes `test` from `fixtures/ownShopTest.ts`: it starts a second shop from the same build, with no orders and only the berry from the first start.
- **A refusal has two parts:** the right error (`expectApiError`) and nothing changed (`expectMoneyUnchanged`).
- **A whole workflow is one test** in `tests/ui/workflows`, with a `test.step` for each thing a person does. The words are the ones the owner approved ([approved examples](../docs/testing/README.md#approved-examples)). `customer`, `staff`, `manager` and `content` each have their own browser.
- **No second try.** A test that fails sometimes is a problem to fix.
- **Prove a new test.** Break the rule in the shop, see the test fail, and undo it.
- **Find elements by role and label,** as a person using a screen reader would.

## What is covered

| Area         | Rules                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Payments     | Full and part payments, too much, sent twice, two people at once, missing delivery fee, cancelled order, wrong input, rights                                |
| Refunds      | Part and full, too much, sent twice, two at once, open order, reason, cancelled order, rights                                                               |
| Delivery fee | New total, free delivery, old copy of the order, pickup, wrong input, rights after a payment or after the order left                                        |
| Handover     | Paid or unpaid in one step, all or nothing, sent several times                                                                                              |
| Workflows    | A pickup from the reservation to the review, and a delivery to a part refund                                                                                |
| Reservation  | The price changed while the page was open                                                                                                                   |
| Look Sato    | A whole reservation in fi and en: pickup, delivery, several 10 l, under 10 l, berry changed, day filled up before sending, the number to call on every step |
| Order page   | Take a payment, and hand over berries that are paid later                                                                                                   |
| Order list   | Beside the preview, from 1,100 px up, the customer's name is still whole                                                                                    |
| Every page   | Opens and fits the screen on six sizes: the shop, the look Sato, the admin                                                                                  |
