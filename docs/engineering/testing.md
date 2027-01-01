---
status: current
area: engineering
code:
  - vitest.config.ts
  - scripts/verify-local.mjs
  - scripts/full-check-turn.ts
  - scripts/verify-github.ts
  - .github/workflows/verify.yml
  - .github/actions/setup/action.yml
  - .github/actions/e2e/action.yml
  - scripts/migration-hashes.ts
  - drizzle/migration-hashes.json
  - tests
  - e2e
last_verified: 2027-01-01
---

# Testing

This page covers the automated suite and what a change must run. To choose test cases, test by hand or write a plan, use the [test guide](../testing/README.md).

There are two automated suites. Vitest (`tests/`) checks rules and parts of the code. Playwright (`e2e/`) checks the finished shop from the outside, through its API and in a browser ([end-to-end tests](#end-to-end-tests)).

Vitest runs its tests in the Node environment, four test files at a time and more on a quiet computer. Files must not depend on each other: integration tests create and migrate their own disposable `file:` databases, and no test may use a shared or remote database, a fixed port, or a fixed path in the repository. `vitest.config.ts` points `TURSO_DATABASE_URL` at a path that cannot be opened, so a test that does not choose its own database fails instead of writing to `local.db` (#708). `tests/shop-location-setup.ts` gives the admin screens a shop in Finland, Pori and Helsinki, because tests render them without the page frame.

A run makes its databases in one folder and removes it at the end; what a stopped run left is removed by the next one (`tests/run/global-setup.ts`). To save time, `migrate` gives an empty test database a copy of one that ran every migration at the start of the same run (`tests/run/migrate.ts`). Databases with data and other migration folders still run the real migrations.

## Commands

| Command | Runs | Use it |
|---|---|---|
| `npx vitest run tests/<file>.test.ts` | One test file | While iterating |
| `npm run verify:quick` | typecheck, lint, `verify:policy`, all tests | Small changes, such as copy and styling |
| `npm run verify` | quick + types, lint and format of `e2e/` + production build + end-to-end tests that can block a merge (API and laptop). About 3 minutes | Once, before opening a PR, instead of `verify:quick` |
| `npm run verify:github` | Pushes the branch, waits for GitHub and prints only the errors | After opening a PR, until it is green |
| `npm --prefix e2e test` | Build + end-to-end tests. Once before: `npm --prefix e2e ci` | While working on what these tests cover. Part of `verify` |
| `npm --prefix e2e run check` | Types, lint and format of `e2e/`, which `verify:quick` leaves out | While working on `e2e/` |
| `npm run verify:release -- origin/main` | full + database-change rules + full migration chain on a throwaway DB | Before merging anything that touches `src/db/schema.ts`, `drizzle/`, or operator scripts. CI runs the same checks as separate jobs ([below](#in-ci)) |
| `npm run build-storybook` | Storybook build | Optional; not a release gate |

`verify:quick`, `verify` and `verify:release` print one line for each step, and only the errors of a red one. At most two of them run at a time on one computer; the others wait (`scripts/full-check-turn.ts`). `verify` chooses a free port for its shop and removes its test data. The build in `e2e/.shop` stays to make the next one faster, until `verify:github` is green.

`verify:release` fails when an applied migration file is deleted, renamed, or moved, when a snapshot is modified, when a migration doesn't match its pin in `drizzle/migration-hashes.json` (a restore to the pinned bytes passes) or has no pin (run `npm run db:pin`), when an existing pin differs from the merge base's manifest, and when `src/db/schema.ts` changes without a new SQL migration. `tests/migration-status.test.ts` fails when the migration journal is out of timestamp order, which would make drizzle skip a migration in production.

## End-to-end tests

`e2e/` is its own project, because its tools must not become packages of the shop ([ADR-0029](../decisions/0029-behavior-tests-in-this-repository.md)). Vitest and the root TypeScript and ESLint settings leave it out. Commands, folders and rules for writing a test are in [e2e/README.md](../../e2e/README.md).

- **It tests your checkout,** including changes that are not committed. It builds a copy in `e2e/.shop`, so a running `npm run dev` is not disturbed.
- **Browser tests run on a phone and a laptop.** Every main page is also checked on a small phone, a tablet, a small laptop and a desktop: it opens and nothing lies outside the screen. GitHub also runs them in Safari's engine, as an iPhone. **Only the laptop blocks a merge or a release,** because staff work mostly on a laptop (owner, 2027-01-01). The two phone results are shown, so look at them yourself.
- **Your `.env.local` stays out.** The copy skips every `.env` file by name and never opens one. The shop refuses to start next to such a file.
- **It never reaches real data.** Every run makes a new database in `e2e/.run`. The shop gets only the variables listed in `e2e/environment/settings.ts`. From your shell it gets only `PATH` and `HOME`.

## In CI

`.github/workflows/verify.yml` runs on every PR and every push to `main`. Its jobs run side by side, except `e2e` and the two phone jobs, which need the build. `verify` should be ready in under 3 minutes.

| Job | Runs |
|---|---|
| `checks` | `node scripts/verify-local.mjs checks origin/main`: typecheck, lint, policy, database-change rules, and the full migration chain when the database changed. Also types, lint and format of `e2e/`. It warns, without failing, when an [approved example](../testing/README.md#approved-examples) changed |
| `tests (1/6)` to `tests (6/6)` | A sixth of the test files each, with their databases in memory: `npm run test -- --shard=1/6` |
| `build` | `node scripts/verify-local.mjs build`: the production build, starting from the build cache of `main`. It also checks the types of pages and route handlers, which `checks` cannot |
| `e2e` | The API tests, and the browser tests on a laptop, on the shop that `build` made. After a failure, the run keeps a report for 7 days |
| `Android phone (does not block)`, `iPhone (does not block)` | The browser tests on a phone, in Chrome and in Safari's engine. A failure is red on the job itself, but `verify` and the whole run stay green |
| `verify` | Passes only when every job except the two phone jobs passed |

Every job reuses the installed packages of an earlier run while `package-lock.json` and `.nvmrc` are the same (`.github/actions/setup`).

The free GitHub plan runs 20 jobs at a time and one run needs up to 10, so with three or more runs at once some jobs wait. More test parts would not make a run faster, because `build` is the slowest job and `e2e` waits for it.

## Where tests live

| Kind | Examples | Protects |
|---|---|---|
| Domain | `tests/order-*.test.ts`, `tests/availability*.test.ts`, `tests/seasons.test.ts` | Business rules and transactions |
| API contract | `tests/*-route-contract.test.ts`, `tests/order-api.test.ts` | Parsing, authorization, error shape, status codes |
| URL state | `tests/*-url-state.test.ts` | Admin query-string contracts |
| Structure | `tests/repository-policy.test.ts`, decomposition tests | Repository and module boundaries |
| End-to-end | `e2e/tests/api/orders/payments.spec.ts`, `e2e/tests/ui/admin/take-payment.spec.ts` | What staff and customers can do in the finished shop: payments, refunds, delivery fee, handover, order page. `e2e/tests/ui/workflows/`: whole workflows, from person to person. `e2e/tests/ui/layout/every-page.spec.ts`: every main page fits the screen |
| Migrations | `tests/contract-migration.test.ts`, `tests/migration-status.test.ts`, `tests/migration-hashes.test.ts` | Chain integrity, data preservation, and every migration matching its pinned hash |

## What a change needs

| Change | Required tests |
|---|---|
| Bug fix | A regression test at the lowest owning layer that fails before the fix |
| Behavior change | Success, validation, authorization, and relevant failure/concurrency paths |
| Admin API route | Contract test for missing permission, malformed input, domain conflict, and response shape. The unauthenticated case is automatic: `tests/auth-temporary-credentials.test.ts` (Gate 3) calls every exported method of every `src/app/api/admin/**/route.ts` without a session and requires `401 UNAUTHORIZED` with a correlation ID |
| Order, capacity, or payment logic | Idempotency, expected-version conflict, and transaction rollback cases |
| Schema change | Full chain on a fresh database (`verify:release`), plus a data-preservation test when a table is rebuilt or backfilled |
| UI workflow | Component or contract test where possible, and the matching section of the [manual end-to-end test plan](e2e-manual-test-plan.md) |

## Known gaps

Apart from fitting the screen, the end-to-end tests cover the money rules of an order, a pickup and a delivery from the reservation to the end, and a price that changes during a reservation. The other workflows of #1389 follow. The layout check does not cover the page of a picker, a single season, or a page with a dialog open. No coverage threshold, accessibility automation, load test, or backup-restore drill exists. Other browser flows are checked manually with the [manual end-to-end test plan](e2e-manual-test-plan.md). [End-to-end test data](e2e-test-data.md) covers users, data, naming, cleanup, and reporting for those runs.
