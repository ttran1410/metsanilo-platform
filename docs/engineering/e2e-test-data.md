---
status: current
area: engineering
code:
  - scripts/seed.ts
  - scripts/migrate.ts
  - src/lib/permissions.ts
  - src/lib/media-storage.ts
  - src/domain/orders.ts
  - src/app/api/admin/availability/plan
  - src/domain/order-intake.ts
  - src/domain/products.ts
  - src/domain/seasons.ts
  - src/domain/admin-order-source-actions.ts
  - src/app/api/public/orders/route.ts
  - src/app/api/admin/users/route.ts
  - src/app/api/auth/better/[...all]/route.ts
last_verified: 2026-12-31
---

# End-to-end test data

Run the [manual end-to-end test plan](e2e-manual-test-plan.md) and the [end-to-end flows](../testing/e2e-flows.md) against a fresh throwaway database that you delete afterwards. That is the only cleanup that removes everything, because the product can only suspend users, anonymize or merge customers, and remove availability rows with an unused season, and it never removes audit entries. This page describes how to prepare users, sessions, and data, how to run roles side by side, how to name data when a run must share a database, and how to record results and file issues.

## Start each run on its own database

Every run gets a run ID, `QA<yyyymmdd><letter>`, for example `QA20261220A`. Use it in the database path and in every name the run creates.

Export the variables in the shell. The `db:*` scripts read only the shell. `next dev` also loads `.env.local`, but a variable set in the shell wins, so these values replace the local ones and the run never touches `local.db`. Any variable you leave unset still comes from `.env.local`; for full isolation run from a worktree that has no `.env.local` (below).

```bash
RUN=QA20261220A
mkdir -p /tmp/$RUN && umask 077
export TURSO_DATABASE_URL=file:/tmp/$RUN/e2e.db SHOP_ID=shop-main SHOP_SLUG=metsanilo
export BETTER_AUTH_URL=http://localhost:3100 BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export BOOTSTRAP_ADMIN_EMAIL=qa-admin@example.com BOOTSTRAP_ADMIN_PASSWORD="$(openssl rand -base64 18)"
export MEDIA_STORAGE=local
# plus SHOP_NAME_*, PICKUP_*, CONTACT_*, and SEED_* (see environment.md); .env.example
# lists the names but leaves the values blank, and the seed refuses blank ones
npm run db:migrate && npm run db:seed && npm run db:status
npm run dev -- -p 3100
```

- Uploaded images go to the git-ignored `public/uploads`, the only folder served under `/uploads/`. A different `MEDIA_LOCAL_DIR` saves files that then do not render. Delete the run's uploads afterwards.
- Keep the generated password in the shell, or in a mode-600 file under `/tmp/$RUN`; never print it or write it into the repository or the run log.
- When another dev server already uses the checkout, run from a separate `git worktree add --detach ../metsanilo-e2e HEAD` with its own `npm ci`, so the two servers do not share `.next`.
- Afterwards stop the server, then `rm -rf /tmp/$RUN` and remove the worktree.

`npm run db:status` must report every migration applied.

## Standard users

How many users to create depends on what you test:

| Plan | Users | Which |
|---|---|---|
| Smoke | 2 | Admin, Staff |
| One module | 4 | Admin, Manager, Staff, Content creator |
| Full, with permissions | 10 | All rows below |

| User | Role | Extra setup | Needed for |
|---|---|---|---|
| `qa-admin@example.com` | `ADMIN` | Created by `npm run db:seed` | Setup, delete, audit export, self-protection (US-04) |
| `qa-admin2@example.com` | `ADMIN` | — | A target nobody but an Admin may change (US-05) |
| `qa-manager@example.com` | `MANAGER` | — | Seasons, capacity, prices, refunds, reports |
| `qa-manager2@example.com` | `MANAGER` | — | A Manager may not change another Manager (US-05) |
| `qa-staff@example.com` | `STAFF` | — | Orders, payments, freezing a day; every "Staff may not" case |
| `qa-staff-refund@example.com` | `STAFF` | Grant `orders.refund` | Refund with a grant, late refund refused (OP-05, OP-08) |
| `qa-staff-limited@example.com` | `STAFF` | Revoke `dashboard.read`, `orders.read`, `orders.payment.read`, `orders.payment.write`, `notifications.read` | Hidden menu items, first page without a dashboard, no link to the orders in Availability |
| `qa-content@example.com` | `CONTENT_CREATOR` | — | Copy, reviews, media, theme; no access to orders |
| `qa-suspended@example.com` | `STAFF` | Suspend | Sign-in and open session refused (AU-10) |
| `qa-newuser@example.com` | `STAFF` | Keep the temporary password | Forced password change (AU-07) |
| Customer | — | No cookie | Storefront and public API |

Two people doing the same thing at once need two sessions, not two users. Read state of notifications needs two users.

Role defaults are in `defaultPermissionsForRole` (`src/lib/permissions.ts`); [access control](../product/access-control.md) lists them.

- Admin creates each user with `POST /api/admin/users`; the answer carries the temporary password once, as `data.temporaryPassword`. The first sign-in must change it (AU-07): sign in, call `POST /api/auth/change-password`, sign in again.
- Changing a user's permissions, role or status signs them out. Sign in again before the next step.
- `PUT /api/admin/users/{id}/access` saves the role and all permissions together, as the Users screen does. For one permission more or less, read `data.user.role` and `data.permissions` with `GET /api/admin/users/{id}`; send them as read in `expected`, and with that one changed as `role` and `permissions`.
- A change made for one case stays. Note it in the run log or reset it with `PATCH /api/admin/users/{id}` `{ "action": "reset_permissions" }`.

## Standard data set

Create it in this order. Each step needs the ones before it.

```text
shop + admin (seed) → users → products + packages → seasons → harvests → capacity → orders → payments → reviews
```

### Products, seasons and harvests

`day N` means N days from today.

| Product | Setup | Needed for |
|---|---|---|
| Blueberry | From the seed: 5 L package, active season and harvest, a row for every day. Add a 10 L package | Main flows |
| Lingonberry | 5 L and 10 L; active harvest in the same season | Second product, moving orders, batch planning |
| Raspberry | Same as lingonberry | Pausing one harvest while others sell |
| Cloudberry | Upcoming harvest in a second, future season | Opening a season, advance sales, the switch |
| Legacy berry | Own sale dates, no harvest | Product dates (PR-04); does not sell with the switch on |
| Archived berry | Archived after creation | Must never be offered |

For harvest order cases (INT-06, INT-07) give one product two harvests in two seasons: current and next. With the switch off, add the next harvest and plan its days **before** you add the current one. Afterwards those days cannot be planned (`409 OUTSIDE_PRODUCT_WINDOW`).

### Days

Give each case its own day, so one case cannot use up another's litres.

| Day | Setup | Needed for |
|---|---|---|
| Today | Open, plenty of litres | Cutoff, daily run, dashboard |
| Normal days | 200,000 ml | Most orders. At 40,000 ml a day is full after eight 5 L orders |
| Last litres | 5,000 ml | E2E-03 |
| Too few litres | 5,000 ml left, order 10 L | `CAPACITY_CHANGED` |
| Frozen | Frozen with a reason | Closed to customers, override refused |
| Not planned | No row | Override creates one |
| Yesterday | A row in the past | Cannot be edited |

### Orders

Create orders through the public API and move them with the status API. Read the order before each step, because every change raises `version`.

| Order | How | Needed for |
|---|---|---|
| New, pickup and delivery | Public order | Confirm, decline, fee |
| New, older than 15 minutes | Wait, or set `created_at` back in the throwaway database | Needs attention, overdue notification |
| Confirmed, today | Confirm it | Daily run |
| Ready, pickup | Confirm, pick, ready | Handover, no-show, reject |
| Ready, delivery, no fee | Same without a fee | Dispatch refused |
| Out for delivery | Set the fee, dispatch | Fee override, no-show on the road |
| Picked up and paid | Pay, hand over | Refund, review, reports |
| Delivered, unpaid | Do not pay | Unpaid view, delete |
| Cancelled | Cancel with a reason | Litres given back |
| Historical, paid, weeks old | `POST /api/admin/orders/historical` with `completedAt` weeks ago and a new `idempotencyKey` | Late refund, reports, no litres |
| Identity review | Public order with the phone of one profile and the email of another | CI cases |

### Payments

| State | How |
|---|---|
| Unpaid | No payment |
| Partly paid | One payment below the total; the status stays `UNPAID` |
| Paid | Payments equal to the total |
| Partially refunded | Paid and handed over, then refund a part |
| Refunded | Refund the rest; the order becomes `REFUNDED` |
| Fee pending | Delivery order without a fee; payment refused |

### Data by plan

| Plan | Products | Days | Orders |
|---|---|---|---|
| Smoke (E2E-01, E2E-02) | 1 | 1 normal | 2, made by the test |
| Orders and payments | 2 | 5 normal, 1 frozen | One per row above |
| Seasons and capacity | 4, and one with two harvests | All rows above | 1 New order per harvest |
| Permissions | 1 | 1 | 1; use unknown IDs for writes, so an allowed user gets `404` or `422` and nothing changes |
| Reports | 2 | 2 weeks | Paid, refunded, unpaid and historical in the range, one outside it |

### Request bodies that work

All were run on 27 December 2026. IDs come from the earlier responses.

```jsonc
// POST /api/admin/products
{ "code": "LINGONBERRY", "slug": "lingonberry", "nameFi": "Puolukka", "nameEn": "Lingonberry",
  "availableFrom": "2027-07-01", "availableThrough": "2027-08-31",
  "packages": [{ "labelFi": "5 litraa", "labelEn": "5 litres", "volumeMl": 5000, "priceCents": 4000, "isDefault": true },
               { "labelFi": "10 litraa", "labelEn": "10 litres", "volumeMl": 10000, "priceCents": 7500 }] }

// POST /api/admin/seasons
{ "nameFi": "Satokausi 2027", "nameEn": "Season 2027", "startDate": "2027-06-01", "endDate": "2027-09-30" }

// POST /api/admin/seasons/{seasonId}/products   → in the response list, each "id" is a harvest ID
// With the season switch on, an item may also have "litres": { "capacityMl": 200000, "dates": ["2027-07-01"] }
{ "items": [{ "productId": "…", "startDate": "2027-07-01", "endDate": "2027-08-31", "status": "ACTIVE", "targetVolumeMl": 500000 }] }

// POST /api/admin/availability/plan   first with "preview": true
{ "productId": "…", "seasonId": "<harvest ID>", "frequency": "DAY",
  "startDate": "2027-07-01", "endDate": "2027-07-14", "capacityMl": 200000, "preview": true }
// then without "preview", and with one expectedRows item per "entries" item of the preview.
// When the preview gives an assignmentId, copy assignmentId, assignmentVersion and seasonVersion too.
{ "…": "same fields", "expectedRows": [{ "date": "2027-07-01", "availabilityId": null, "version": null }] }

// POST /api/public/orders
{ "locale": "en", "productId": "…", "packageId": "…", "quantity": 1, "fulfillmentDate": "2027-07-02",
  "fulfillmentMethod": "PICKUP", "customerName": "QA Customer", "mobile": "+358409991001", "idempotencyKey": "<UUID>" }
// delivery adds: "streetAddress", "postalCode", "city"
// POST /api/admin/orders/external adds: "status": "CONFIRMED", "source": "PHONE"

// POST /api/admin/orders/{id}/status
{ "status": "CONFIRMED", "expectedVersion": 1, "contactChannel": "PHONE" }

// POST /api/admin/orders/{id}/payment          // POST /api/admin/orders/{id}/refund
// both: "idempotencyKey": "<UUID>", new for each payment or refund
{ "amountCents": 3500, "method": "CASH" }       { "amountCents": 400, "method": "CASH", "reason": "Damaged" }

// POST /api/public/reviews
{ "displayName": "QA Buyer", "rating": 5, "reviewText": "Really fresh berries", "contact": "R-…",
  "publicationAcknowledgement": true, "locale": "en" }
```

### With the season switch on

Start the app with `SHARED_SEASONS_ENFORCED=true`. The same database works for both.

- Only days of an **active** harvest in an **active** season sell.
- A product without a harvest does not sell, and planning it shows `NO_ASSIGNMENT`.
- Every new harvest needs a season.

## Sessions

Each role is one session with its own cookie, never a shared browser profile.

- **API:** `POST /api/auth/better/sign-in/email` with `{ email, password }` and an `Origin` header equal to `BETTER_AUTH_URL`. Keep the `better-auth.session_token` cookie from the response and send it, with the same `Origin`, on every later request. A script needs one cookie jar per role.
- **Browser:** one named `playwright-cli` session per role, for example `playwright-cli -s=staff open http://localhost:3100/admin/login`. Never attach to your own browser or save the auth state into the repository.
- **Expired session:** a session holding a made-up cookie value, for the expired-cookie redirect.

## Notes per area

| Area | Watch out for |
|---|---|
| Shop and settings | Settings are shop-wide. A case that changes one (cutoff, page visibility, review visibility, refund window) must restore it and runs alone (see below) |
| Products | A product created without a harvest keeps its own sale dates. The first harvest makes them read-only. Use a new product code per run if the database is shared |
| Customers | Orders create or match a profile by phone and email, so give every order its own phone number: with a saved number and another name, a staff order is refused with `409 CUSTOMER_QUESTION_OPEN`, and a website order waits without a customer and cannot be confirmed. For identity cases, create the two profiles first with `POST /api/admin/customers` |
| Payments and refunds | Use a separate order per case. Delete rules are in [orders](../product/orders.md#delete-archive-batches) |
| Reviews | Approved reviews appear on the storefront for every later case |
| Order sources | A custom channel works in Settings, but new orders accept only the six default ones ([Q17](../roadmap/open-questions.md)) |

## Running roles in parallel

Run `npm run verify:release` and the end-to-end flows side by side from separate checkouts. To run end-to-end workers at the same time:

- **Isolate by data, not by server.** Several workers can share one dev server and database when each uses its own product, its own fulfillment dates, and its own phone numbers. Capacity, orders, and identity matching are scoped by product, date, and contact, so workers then do not see each other.
- **Run shop-wide cases alone.** Cases that change settings, review visibility, payment methods, the storefront theme, or role permissions affect every worker. Run them in a final serial phase, or give that worker its own database and server on another port.
- **Expect write contention.** A `file:` database serializes writes. Public order intake retries a busy database (up to 10 times in `intakeOrder`, then up to 4 more rounds in `submitOrder`) and then answers 409 `CAPACITY_CHANGED`, so heavy parallel writing shows up as slow requests and false capacity failures. Keep to a few workers, or one database per worker.
- **Give each worker a suffix.** Add `-W1`, `-W2` to the run ID in every name, so a failure can be traced to the worker that made the data.

## Naming test data

On a throwaway database names only need to be readable. When a run must share a database, such as the owner's `local.db`, every record carries the run ID so it can be found and cleaned up:

| Record | Pattern | Example |
|---|---|---|
| User email | `<runid>-<role>@example.com` (`example.com` is reserved and never delivers mail) | `qa20261220a-staff@example.com` |
| User display name | `QA <RUNID> <Role>` | `QA QA20261220A Staff` |
| Product code, slug | `<RUNID>-<BERRY>`, lowercase slug | `QA20261220A-BLUEBERRY`, `qa20261220a-blueberry` |
| Customer name on orders | `QA <RUNID> <case ID>` | `QA QA20261220A OL-06` |
| Customer email | `<runid>-<case>@example.com` | `qa20261220a-ol-06@example.com` |
| Customer phone | One block per run that no real customer of the shop uses, recorded in the run log | `+358 40 999 xxxx` |
| Review display name | `QA <RUNID>` | `QA QA20261220A` |
| Order source key | `QA_<RUNID>_<NAME>` | `QA_QA20261220A_MARKET` |
| Notes and reasons | Start with `QA <RUNID>` | `QA QA20261220A late refund` |

Never use real names, phone numbers, or emails.

## Cleaning up a shared database

Prefer deleting the throwaway database. On a shared database, the product removes only part of a run, and the rest stays as marked test data:

| Record | What the product allows |
|---|---|
| Orders | Delete unpaid ones, or ones fully refunded, with `orders.delete`; archive closed ones with nothing owed |
| Products, packages | Delete a product only when no order or availability row references it (delete its unused seasons first); delete a package when no order uses it and it is not the default; otherwise archive |
| Reviews | Reject, hide, archive, or delete |
| Order sources | Delete ones no order uses; the core source (WEBSITE) and used sources can only be deactivated |
| Customers | Anonymize; a duplicate test profile can also be merged into another |
| Users | Suspend only |
| Availability rows | Removed with their season (`DELETE /api/admin/products/{id}/seasons/{seasonId}`) only when no order references that season and every day from today on is set to 0 L |
| Audit entries | Cannot be removed |

Search each admin list for the run ID to find what is left.

## Recording results

- Name each check after its case ID and print what came back: `PASS OI-03 409 CAPACITY_CHANGED`, `FAIL SF-05 links on: /en/reviews`. The status and error code are what you need to tell causes apart later.
- Add a dated entry to the plan's [run log](e2e-manual-test-plan.md#run-log) with the commit, the environment, and `PASS`, `FAIL`, `PASS (partial)`, or `NOT RUN` per case. Say what a partial pass did not check.
- Keep raw output and scripts outside the repository, for example under `/tmp/$RUN`, so deleting the run removes them too. Never post screenshots of admin or customer pages.

## Triaging a failure and filing an issue

Check every failure against the code and the product docs before calling it a bug. Most failures come from the test data, the script, or stale expectations in the plan:

| Cause | Example | Action |
|---|---|---|
| Test data | Sold-out dates after capacity ran out | Fix the data and rerun |
| Stale expectation in the plan | The plan expects a 403 that current permissions allow | Fix the plan |
| Product bug | Reviews page links to hidden pages (#662) | File an issue |

For a product bug:

1. Reproduce it once more on its own, with the smallest data.
2. Open an issue from `.github/ISSUE_TEMPLATE/bug.md`, titled `bug(<area>): <summary>`, with what you saw, what was expected (linked to `docs/product/`), the reproduction steps, the cause if you found it in code, and the case ID. Use `feat(...)` and the feature template when the product works as designed but should change. Include no customer data, secrets, or production values.
3. Add it to the plan's [known issues](e2e-manual-test-plan.md#known-issues) with the issue number, and point the case at it.
4. When a later run verifies the fix, remove the row and record the pass in that run's log.
