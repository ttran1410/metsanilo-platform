# Operator script rules

- Scripts that write to a database (`migrate`, `seed`, `release`, `customer-retention`, backfills) are production code. Read the whole script and how it loads its environment before running it.
- `db:*` scripts read the shell environment only; the `:production` variants load `.env.production.local` with `node --env-file`, which never overrides a variable already set in the shell. Start production work from a clean shell as in `docs/engineering/release.md` step 3.
- Remote databases require production mode (`RELEASE_PREFLIGHT=true` or `NODE_ENV=production`). Stop if a command reports a `file:` database or a host you cannot confirm. `npm run db:status` prints the target and is read-only: run it before and after any migration.
- Never run a production command without the owner's approval for that exact operation, and never print secret values.
- `db:release` runs the seed, which can reset the bootstrap admin password. It is for first-time provisioning only, never for releases.
- The Better Auth cutover scripts (`cutover-auth`, `auth-cutover-canary`, `audit-auth-readiness`, `auth-readiness-smoke`, `rehearse-auth-cutover`, `capture-source-manifest`, `verify-backup`, `rotate-canary-credential`, `run-secure-env`, `verify-schema-contract`, `customer-retention-backfill`) belong to a finished migration and are scheduled for removal. Do not run or extend them.
- A new or changed script needs a test with a disposable `file:` database and an entry in `docs/engineering/environment.md` for any new variable.
