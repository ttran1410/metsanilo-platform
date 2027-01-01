---
status: current
area: operations
code:
  - e2e
  - .github/workflows/verify.yml
last_verified: 2027-01-01
---

# ADR-0029: Behavior tests live in this repository

## Status

Accepted on 2027-01-01 by the repository owner (#1385, #1387).

## Context

The API and browser tests were in a second repository, `metsanilo-quality`. They ran only when that repository changed. More than 100 commits reached `main` here without them, so they could not stop a broken change. A feature and its tests also needed two pull requests in the right order.

## Decision

- **The tests are in `e2e/`, and run on every pull request.** The result counts for `verify`.
- **`e2e/` is its own small project,** with its own packages, TypeScript and ESLint settings. Its tools never become packages of the shop.
- **The tests use the checkout they are in,** never a downloaded copy.
- **On GitHub they start the build that the `build` job made.** On a developer's computer they build a copy of the checkout, in `e2e/.shop`, that leaves out every `.env` file.
- **They never reach real data.** Every run makes a new database file, and the shop gets only the variables listed in `e2e/environment/settings.ts`.
- **`metsanilo-quality` stays for security and performance tests.**

## Alternatives

| Alternative | Why not |
|---|---|
| Two repositories, and this one starts the other's tests | A new feature would still need two pull requests, and each would fail until the other is merged. |
| Start the shop in the developer's own folder | Next.js reads `.env.local` there by itself, and a build would disturb a running `npm run dev`. |
| Move `.env.local` away during the run | A stopped run could lose the file. |
| Override every variable | Nobody can know all the names in the file without reading it. |
| Put the tests in Vitest | It has no browser and does not start the finished shop. |

## Consequences

- `verify` takes longer, because the tests wait for the build. The limit stays 3 minutes.
- The copy needs about 550 MB on a developer's computer, mostly the build cache. It can be deleted at any time.
- A change that alters behavior on purpose changes its end-to-end test in the same pull request.

## Code evidence

- `prepare-shop.ts`, `start-shop.ts` and `settings.ts` in `e2e/environment`.
- The `e2e` job in `.github/workflows/verify.yml`.
