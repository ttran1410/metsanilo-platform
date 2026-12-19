---
status: current
area: architecture
code:
  - src/db/client.ts
  - src/lib/better-auth.ts
  - src/lib/media-storage.ts
  - src/domain/admin-media-actions.ts
  - src/app/api/health/route.ts
  - vercel.json
  - .github/workflows
last_verified: 2026-12-19
---

# External services

| Service | Used for | Configured by | Notes |
|---|---|---|---|
| Turso (libSQL) | The only database: shop, catalog, orders, customers, reviews, auth, permissions, audit, notifications | `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Production database `metsanilo-production`. Changed only through [release](../engineering/release.md) and [operations](../engineering/operations.md) |
| Better Auth | Admin sign-in, sessions, credentials | `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | Sole provider; route `/api/auth/better/[...all]`. Its tables live in Turso |
| Vercel | Hosting (region `dub1`), production deployments | `vercel.json`, Vercel project `metsanilo` | Deployed by hand with the CLI; Git auto-deploy is off |
| Vercel Blob | Product and page media in production | `BLOB_READ_WRITE_TOKEN` | `src/lib/media-storage.ts` uses the local filesystem (`public/uploads`) outside production |
| GitHub Actions | `verify.yml` (every PR and push to `main`), weekly Turso token reminder | `.github/workflows/` | Verifies only; never deploys or touches credentials |

Not integrated: email provider (`src/lib/email.ts` only validates addresses), payment gateway, maps/routing, Facebook or WhatsApp connectors, analytics, error tracking/APM, scheduler, message queue. Planned items are in the [backlog](../roadmap/backlog.md).

## Boundaries

- `src/db/client.ts` caches one client per server process. Process memory is not shared between Vercel instances; never use it as shared state.
- Media deletion removes the stored object inside the database transaction before commit, so a storage failure rolls back the row deletion. If storage deletion succeeds and the commit then fails, the row points at a missing object; nothing repairs this automatically (backlog: durable media cleanup).
- `/api/health` checks runtime configuration and runs `select 1`. It reports `release.version` (from `package.json`), `release.commit` (from `RELEASE_COMMIT_SHA`), and `release.environment`. It does not check Blob, migrations, or auth.
- Logging is `console` output with correlation IDs on API failures. No central retention, alerting, or tracing exists.
