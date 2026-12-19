---
status: current
area: engineering
code:
  - scripts/seed.ts
  - scripts/migrate.ts
  - src/lib/permissions.ts
  - src/app/api/public/orders/route.ts
  - src/app/api/admin/users/route.ts
  - src/app/api/auth/better/[...all]/route.ts
last_verified: 2026-12-20
---

# End-to-end test data

Run the [manual end-to-end test plan](e2e-manual-test-plan.md) against a fresh throwaway database that you delete afterwards. That is the only cleanup that removes everything, because users, customers, availability rows, and audit entries cannot be deleted through the product. This page describes how the 2026-12-20 run prepared users, sessions, and data, how to run roles side by side, how to name data when a run must share a database, and how to record results and file issues.

## Start each run on its own database

Every run gets a run ID, `QA<yyyymmdd><letter>`, for example `QA20261220A`. Use it in the database path and in every name the run creates.

Export the variables in the shell. Variables set in the shell win over Next.js env files, so the run never reads `.env.local` and never touches `local.db`:

```bash
RUN=QA20261220A
mkdir -p /tmp/$RUN && umask 077
export TURSO_DATABASE_URL=file:/tmp/$RUN/e2e.db SHOP_ID=shop-main SHOP_SLUG=metsanilo
export BETTER_AUTH_URL=http://localhost:3100 BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export BOOTSTRAP_ADMIN_EMAIL=qa-admin@example.com BOOTSTRAP_ADMIN_PASSWORD="$(openssl rand -base64 18)"
export MEDIA_STORAGE=local MEDIA_LOCAL_DIR=/tmp/$RUN/uploads
# plus SHOP_NAME_*, PICKUP_*, CONTACT_*, SEED_* from .env.example (see environment.md)
npm run db:migrate && npm run db:seed && npm run db:status
npx next dev -p 3100
```

- Keep the generated password in the shell, or in a mode-600 file under `/tmp/$RUN`; never print it or write it into the repository or the run log.
- When another dev server already uses the checkout, run from a separate `git worktree add --detach ../metsanilo-e2e HEAD` with its own `npm ci`, because two servers cannot share `.next`.
- Afterwards stop the server, then `rm -rf /tmp/$RUN` and remove the worktree.

`npm run db:status` must report every migration applied. On 2026-12-20 a fresh database took all 51 migrations and the seed without errors.

## Users and roles

Create one user per role so each permission boundary is tested by the role that owns it. The 2026-12-20 run used these:

| User | Role | Created by | Permissions during the run |
|---|---|---|---|
| `qa-admin@example.com` | `ADMIN` | `npm run db:seed` (bootstrap admin) | All |
| `qa-manager@example.com` | `MANAGER` | Admin, `POST /api/admin/users` | Role defaults: everything except `orders.delete` and `audit.export` |
| `qa-staff@example.com` | `STAFF` | Admin, `POST /api/admin/users` | Role defaults, then `orders.refund` granted for the late-refund case (OP-08) |
| `qa-content_creator@example.com` | `CONTENT_CREATOR` | Admin, `POST /api/admin/users` | Role defaults: media, reviews (create, moderate), product read and copy, theme |
| Public | none | — | A session with no cookie |

Role defaults come from `defaultPermissionsForRole` in `src/lib/permissions.ts`; [access control](../product/access-control.md) lists them.

- Create each user with a temporary password generated for the run. The first sign-in is forced to change it (AU-07), so the run covers that flow for free: sign in, call `POST /api/auth/change-password`, sign in again.
- Changing a user's permissions or role signs them out (US-06, US-07). Sign the user in again before using the new permission.
- A grant or revocation made for one case stays for the rest of the run. Note it in the run log, as in the table above, or reset it with `PATCH /api/admin/users/{id}` `{ "action": "reset_permissions" }`.

## Sessions

Each role is one session with its own cookie, never a shared browser profile.

- **API:** `POST /api/auth/better/sign-in/email` with `{ email, password }` and an `Origin` header equal to `BETTER_AUTH_URL`. Keep the `better-auth.session_token` cookie from the response and send it, with the same `Origin`, on every later request. The 2026-12-20 run used a small Node script with one cookie jar per role.
- **Browser:** one named `playwright-cli` session per role, for example `playwright-cli -s=staff open http://localhost:3100/admin/login`. Never attach to your own browser or save the auth state into the repository.
- **Expired session:** a session holding a made-up cookie value, for AU-03 and the expired-cookie redirect.

## Data per area

| Area | How the 2026-12-20 run prepared it | Watch out for |
|---|---|---|
| Shop and settings | Seed values: Finnish and English names, pickup point, contact phone and email | Settings are shop-wide. A case that changes one (cutoff, page visibility, review visibility, refund window) must restore it and runs alone (see below) |
| Product and packages | Seed: product `QA-BLUEBERRY` with a 5 L package at 2500 cents. A 10 L package at 4500 cents added with `POST /api/admin/products/{id}/packages` | Use a new product code per run if the database is shared |
| Availability | Seed: one row per day from the seed start to end date at `SEED_DAILY_CAPACITY_ML`. Cases then change single days: capacity 5000 ml (capacity changed), sold out with a reason, cutoff override `OPEN` | 40,000 ml per day ran out after eight 5 L orders on one date and broke later cases; use 200,000 ml and give each case its own date |
| Customers | Not created directly. Each public order creates or matches a profile by phone and email, so every order uses its own phone number | Identity-review cases (CI-*) need two profiles sharing a phone; create them on purpose |
| Orders | `POST /api/public/orders` with a fresh UUID as `idempotencyKey`, then moved through statuses with `POST /api/admin/orders/{id}/status` and the current `expectedVersion`. Delivery orders get a fee with `PUT /api/admin/orders/{id}/delivery-fee`. A historical order (`POST /api/admin/orders/historical`) completed weeks earlier provides a paid order outside the refund window | Read the order before each transition: every change bumps `version` |
| Payments and refunds | `POST /orders/{id}/payment` and `/refund` on orders created for that case | A fully refunded order is deletable; use an order with payments left for `PAYMENT_EXISTS` |
| Reviews | `POST /api/public/reviews` with `publicationAcknowledgement: true`, then moderated with `PATCH /api/admin/reviews` | Approved reviews appear on the storefront for every later case |
| Order sources | `GET /api/admin/order-sources` first, then `POST` | Creating before the first list leaves out the core sources (#666) |

## Running roles in parallel

The 2026-12-20 run did not use parallel workers. It ran the automated release check and the end-to-end flows side by side on separate checkouts, and kept one session per role, but drove the roles one after another. To run workers at the same time:

- **Isolate by data, not by server.** Several workers can share one dev server and database when each uses its own product, its own fulfillment dates, and its own phone numbers. Capacity, orders, and identity matching are scoped by product, date, and contact, so workers then do not see each other.
- **Run shop-wide cases alone.** Cases that change settings, review visibility, payment methods, the storefront theme, or role permissions affect every worker. Run them in a final serial phase, or give that worker its own database and server on another port.
- **Expect write contention.** A `file:` database serializes writes. Public order intake retries a busy database four times and then answers 409 `CAPACITY_CHANGED`, so heavy parallel writing shows up as false capacity failures. Keep to a few workers, or one database per worker.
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
| Customer phone | One fixed block per run, recorded in the run log | `+358 40 999 xxxx` |
| Review display name | `QA <RUNID>` | `QA QA20261220A` |
| Order source key | `QA_<RUNID>_<NAME>` | `QA_QA20261220A_MARKET` |
| Notes and reasons | Start with `QA <RUNID>` | `QA QA20261220A late refund` |

The 2026-12-20 run used a plain `QA` prefix without a run ID, which was enough on a throwaway database but would not separate two runs on a shared one. Never use real names, phone numbers, or emails.

## Cleaning up a shared database

Prefer deleting the throwaway database. On a shared database, the product removes only part of a run, and the rest stays as marked test data:

| Record | What the product allows |
|---|---|
| Orders | Delete unpaid ones, or ones fully refunded, with `orders.delete`; archive closed ones |
| Products, packages | Delete when no order uses them; otherwise archive |
| Reviews | Reject, hide, archive, or delete |
| Order sources | Delete, except the core sources |
| Customers | Anonymize only |
| Users | Suspend only |
| Availability rows, audit entries | Cannot be removed |

Search each admin list for the run ID to find what is left.

## Recording results

- Name each check after its case ID and print what came back: `PASS OI-03 409 CAPACITY_CHANGED`, `FAIL SF-05 links on: /en/reviews`. The status and error code are what you need to tell causes apart later.
- Add a dated entry to the plan's [run log](e2e-manual-test-plan.md#run-log) with the commit, the environment, and `PASS`, `FAIL`, `PASS (partial)`, or `NOT RUN` per case. Say what a partial pass did not check.
- Keep raw output and scripts outside the repository, for example under `.amp/in/`. Never post screenshots of admin or customer pages.

## Triaging a failure and filing an issue

Check every failure against the code and the product docs before calling it a bug. On 2026-12-20, 11 of the first 12 failures came from the test data, the script, or stale expectations in the plan:

| Cause | Example from 2026-12-20 | Action |
|---|---|---|
| Test data | Sold-out dates after capacity ran out | Fix the data and rerun |
| Stale expectation in the plan | Staff may set a pending delivery fee since #455 | Fix the plan |
| Product bug | Reviews page links to hidden pages (#662) | File an issue |

For a product bug:

1. Reproduce it once more on its own, with the smallest data.
2. Open an issue from `.github/ISSUE_TEMPLATE/bug.md`, titled `bug(<area>): <summary>`, with what you saw, what was expected (linked to `docs/product/`), the reproduction steps, the cause if you found it in code, and the case ID. Use `feat(...)` and the feature template when the product works as designed but should change. Include no customer data, secrets, or production values.
3. Add it to the plan's [known issues](e2e-manual-test-plan.md#known-issues) with the issue number, and point the case at it.
4. When a later run verifies the fix, remove the row and record the pass in that run's log.
