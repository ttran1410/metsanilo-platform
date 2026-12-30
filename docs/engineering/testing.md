---
status: current
area: engineering
code:
  - vitest.config.ts
  - scripts/verify-local.mjs
  - .github/workflows/verify.yml
  - .github/actions/setup/action.yml
  - scripts/migration-hashes.ts
  - drizzle/migration-hashes.json
  - tests
last_verified: 2026-12-30
---

# Testing

This page covers the automated suite and what a change must run. To choose test cases, test by hand or write a plan, use the [test guide](../testing/README.md).

Vitest runs every automated test in the Node environment, four test files at a time. Files must not depend on each other: integration tests create and migrate their own disposable `file:` databases, and no test may use a shared or remote database, a fixed port, or a fixed path in the repository. `vitest.config.ts` points `TURSO_DATABASE_URL` at a path that cannot be opened, so a test that does not choose its own database fails instead of writing to `local.db` (#708). `tests/shop-location-setup.ts` gives the admin screens a shop in Finland, Pori and Helsinki, because tests render them without the page frame.

## Commands

| Command | Runs | Use it |
|---|---|---|
| `npx vitest run tests/<file>.test.ts` | One test file | While iterating |
| `npm run verify:quick` | typecheck, lint, `verify:policy`, all tests | Before every commit/push |
| `npm run verify` | quick + production build | Before opening a PR |
| `npm run verify:release -- origin/main` | full + database-change rules + full migration chain on a throwaway DB | Before merging anything that touches `src/db/schema.ts`, `drizzle/`, or operator scripts. CI runs the same checks as separate jobs ([below](#in-ci)) |
| `npm run build-storybook` | Storybook build | Optional; not a release gate |

`verify:release` fails when an applied migration file is deleted, renamed, or moved, when a snapshot is modified, when a migration doesn't match its pin in `drizzle/migration-hashes.json` (a restore to the pinned bytes passes) or has no pin (run `npm run db:pin`), when an existing pin differs from the merge base's manifest, and when `src/db/schema.ts` changes without a new SQL migration. `tests/migration-status.test.ts` fails when the migration journal is out of timestamp order, which would make drizzle skip a migration in production.

## In CI

`.github/workflows/verify.yml` runs on every PR and every push to `main`. Its jobs run side by side, so the whole run should stay under 3 minutes and usually takes less than 2.

| Job | Runs |
|---|---|
| `checks` | `node scripts/verify-local.mjs checks origin/main`: typecheck, lint, policy, database-change rules, and the full migration chain when the database changed |
| `tests (1/6)` to `tests (6/6)` | A sixth of the test files each, with their databases in memory: `npm run test -- --shard=1/6` |
| `build` | `node scripts/verify-local.mjs build`: the production build, starting from the build cache of `main`. It also checks the types of pages and route handlers, which `checks` cannot |
| `verify` | Passes only when every other job passed |

Every job reuses the installed packages of an earlier run while `package-lock.json` and `.nvmrc` are the same (`.github/actions/setup`).

The free GitHub plan runs 20 jobs at a time and one run needs 8, so with three or more runs at once some jobs wait. More test parts would not make a run faster, because `build` is the slowest job.

## Where tests live

| Kind | Examples | Protects |
|---|---|---|
| Domain | `tests/order-*.test.ts`, `tests/availability*.test.ts`, `tests/seasons.test.ts` | Business rules and transactions |
| API contract | `tests/*-route-contract.test.ts`, `tests/order-api.test.ts` | Parsing, authorization, error shape, status codes |
| URL state | `tests/*-url-state.test.ts` | Admin query-string contracts |
| Structure | `tests/repository-policy.test.ts`, decomposition tests | Repository and module boundaries |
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

No automated browser (Playwright/Cypress) suite, coverage threshold, accessibility automation, load test, or backup-restore drill exists. Browser flows are checked manually with the [manual end-to-end test plan](e2e-manual-test-plan.md). [End-to-end test data](e2e-test-data.md) covers users, data, naming, cleanup, and reporting for those runs.
