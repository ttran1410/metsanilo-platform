---
status: current
area: engineering
code:
  - src/db/schema.ts
  - drizzle
  - drizzle.config.ts
  - scripts/migrate.ts
  - scripts/migration-status.ts
  - scripts/preflight.ts
  - scripts/verify-local.mjs
last_verified: 2026-12-19
---

# Database migrations

`src/db/schema.ts` is the schema source of truth. `drizzle/*.sql` plus `drizzle/meta/_journal.json` are the ordered, applied history. Migrations are forward only: there is no down migration, and Vercel rollback never reverts the database. Applying migrations to production is part of the [release runbook](release.md).

## Rules

- Change `src/db/schema.ts` and generate a migration in the same PR as the behavior that needs it.
- Run `npm run db:generate` only after changing `src/db/schema.ts`. Never write the journal or snapshots by hand.
- Never edit, rename, reorder, or delete a committed migration. Fix mistakes with a new migration. `verify:release` enforces this.
- Every migration must be newer (journal `when`) than all migrations on `main`. Drizzle skips an older one forever. If your branch's migration predates one merged to `main` meanwhile, delete your unmerged migration and regenerate it after rebasing. `tests/migration-status.test.ts` enforces ordering.
- Every migration must be backward compatible with the code that is live in production (see below).
- Never use `db:release` to migrate. It runs the seed and can reset the bootstrap admin. It exists for first-time provisioning only.

## Create a migration

1. Edit `src/db/schema.ts`.
2. Generate and inspect:

   ```bash
   npm run db:generate
   git diff -- drizzle
   ```

   Read the SQL for table rebuilds, `DROP`, foreign-key toggles, nullability, defaults, indexes, data copies, and statement order.
3. Validate the whole chain on a throwaway database:

   ```bash
   npm run verify:release -- origin/main
   ```

4. If the migration rebuilds a table or changes data, add a test that starts from representative rows, applies the migration, and asserts row counts, constraints, and invariants. Schema creation alone does not prove existing rows survive.
5. In the PR description, state the migration classification: additive, backward-compatible change, or expand/contract step.

## Backward compatibility

Production runs the migration first and deploys the new code a few minutes later, and a rollback puts old code on the new schema. So during a release both the old and new code must work with the migrated schema.

| Change | Safe in one release? | How |
|---|---|---|
| Add table, nullable column, column with default, index | Yes | Normal release |
| Add a NOT NULL column without default | No | Expand: add nullable + backfill. Contract later: enforce |
| Rename or drop a column/table still read by live code | No | Expand: add new, write both. Release code that reads new. Contract: drop old in a later release |
| Tighten a constraint over existing data | Only after the data is clean | Run a read-only check first (as `db:preflight` does for 0044) |

Drizzle lists every declared column in every query and insert, so code still reads a column for as long as `src/db/schema.ts` declares it. To drop a column, split the work in two:

1. **Expand.** Remove the column and its indexes from `src/db/schema.ts` and run `npm run db:generate`, which also records the final schema in the snapshot. Delete the generated `ALTER TABLE … DROP COLUMN` statement from the new SQL file and keep the rest, such as index drops. This is the only allowed edit to generated SQL. Release this step normally.
2. **Contract.** Once the expand release is live and nothing older can serve traffic, run `npx drizzle-kit generate --custom --name=<name>` and put the deleted `DROP COLUMN` statement, unchanged, in the new file.

## Check any database

`npm run db:status` reports, without writing, which migrations a database has applied:

```bash
npm run db:status                            # local database from the shell environment
npm run db:status:production                 # production; see release.md step 3 for setup
npm run db:status:production -- --require-current   # exits 1 if anything is pending
```

It prints the target host first. `PENDING` rows will be applied by the next migrate. `PROBLEM` lines mean the migrator would skip or mis-apply something (out-of-order migration, edited migration, database ahead of the code); stop and fix in a PR.

## Migration notes

Notes that a release operator must know about specific migrations:

- **0044 availability legacy unique.** Adds unique indexes for availability rows with and without a season. Before applying, `scripts/preflight.ts` must report no legacy availability duplicates. If it reports some, resolve each `(shop_id, product_id, business_date)` group by hand with the owner. The migration does not merge rows or pick a winner, because capacity and season meaning need a product decision.
- **0046 customer identity review.** Adds the identity key table and identity review references. Existing duplicate customers are left in place and enter order identity review when encountered. Saved addresses, hashed identity keys, and review references are customer data for backup access and retention.
- **0048 notifications drop shared read index (expand step of #514).** Drops `notifications_shop_read_idx`. The application schema no longer declares `notifications.read_at`, but the column stays in the database so the release that is live before 0048 (which still lists `read_at` in every notification query and insert, including order intake) keeps working during the release and after a rollback. The Drizzle snapshot already records the final schema, so a later `db:generate` will not drop the column; the contract step drops it with a custom migration containing the generator's `ALTER TABLE notifications DROP COLUMN read_at`. Release that step only after this code is live in production and no older deployment can serve traffic.

## If a migration fails in production

Follow [release: if a migration fails](release.md#if-a-migration-fails). Never edit `__drizzle_migrations` by hand.
