---
status: current
area: engineering
code:
  - src/lib/env.ts
  - src/lib/better-auth.ts
  - src/lib/media-storage.ts
  - src/lib/release.ts
  - scripts/seed.ts
  - .env.example
last_verified: 2026-12-30
---

# Environment variables

`src/lib/env.ts` parses the runtime variables. `.env.example` is the checked-in template; `.env*` files other than it are git-ignored and never committed, printed, or pasted into logs or agent output.

## Who loads what

| Process | Reads variables from |
|---|---|
| `next dev`, `next build`, Vercel runtime | Next.js env files locally; the Vercel project environment in production |
| `npm run db:*` (non-production) | The shell only. Export them, or prefix the command |
| `npm run db:*:production` | `.env.production.local` via `node --env-file`. A variable already set in the shell wins over the file, so start from a clean shell ([release step 3](release.md#3-load-production-database-settings-safely)) |
| Tests | Each test sets its own disposable `file:` database |

## Runtime variables

These are the only variables the running application reads.

| Variable | Local default | Production |
|---|---|---|
| `TURSO_DATABASE_URL` | `file:local.db` | Remote `libsql://` URL of `metsanilo-production` |
| `TURSO_AUTH_TOKEN` | unset | Required (sensitive) |
| `BETTER_AUTH_SECRET` | built-in local fallback | Required, at least 32 characters (sensitive) |
| `BETTER_AUTH_URL` | `http://localhost:3000` | Must equal `https://metsanilo.vercel.app` (origin only). On the [test site](test-site.md) it is `https://metsanilo-test.vercel.app`, which the health check accepts only with a `metsanilo-test` database |
| `BLOB_READ_WRITE_TOKEN` | unset | Required for media upload/delete. Provisioned by linking the Vercel Blob store; not checked by preflight |
| `SHOP_ID` | `shop-main` | Must be set explicitly; every query is scoped by it |
| `MEDIA_STORAGE` | `local` | Defaults to `blob` in production; no need to set |
| `MEDIA_LOCAL_DIR` | `public/uploads` | Not used |
| `RELEASE_COMMIT_SHA` | unset (health reports `local`) | Passed by `vercel deploy --env` on every release. Must **not** be stored in the Vercel project environment |

`SHOP_SLUG` is validated at runtime but only the seed uses its value.

The time zone is not among them: the application reads `shops.timezone` from the database (#1157). `SHOP_TIMEZONE` only sets it when the seed creates a shop; after that it is a [setting](../product/settings-and-themes.md#location-1157), like the country and the usual city.

## Seed and provisioning variables

`scripts/seed.ts` reads `SHOP_NAME_FI`/`EN`, `PICKUP_*`, `CONTACT_*`, `SHOP_TIMEZONE`, `BOOTSTRAP_ADMIN_EMAIL`/`PASSWORD`, `ADMIN_DISPLAY_NAME`, and `SEED_*`. They matter only when creating a shop. The seed refuses an existing shop unless `SEED_ALLOW_EXISTING=true`, and then it resets the bootstrap admin password and forces a password change; `SEED_DRY_RUN=true` validates without writing. A new product gets one active season and harvest over the seed dates, so it sells with `SHARED_SEASONS_ENFORCED` off or on (#489). A product that already has days but no harvest only gets more days without one; a product with harvests keeps its days. Never run it against production as part of a release.

## Operator flags

| Variable | Effect |
|---|---|
| `RELEASE_PREFLIGHT=true` | Puts `migrate`, `preflight`, `migration-status`, `season-mapping`, `season-cutover`, and `customer-retention` in production mode: remote URL, token, and explicit `SHOP_ID` required. `customer-retention` also needs the Better Auth variables. The `:production` npm scripts set it |
| `NODE_ENV=production` | Same effect for those scripts; set by Next.js/Vercel |
| `SHARED_SEASONS_ENFORCED=true` | Shared-seasons rollout switch (#476), default `false`. Harvest season changes stop overwriting the product's `availableFrom`/`availableThrough`, and new harvest seasons must name a shared season (`SEASON_REQUIRED`). Turn on only through the [season cutover](operations.md#season-cutover). Once on, sales (#481), capacity planning (#482), the storefront, and order edits and moves (#483) follow harvest seasons |

