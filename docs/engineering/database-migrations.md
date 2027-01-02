---
status: current
area: engineering
code:
  - src/db/schema.ts
  - drizzle
  - drizzle/migration-hashes.json
  - drizzle.config.ts
  - scripts/migrate.ts
  - scripts/migration-status.ts
  - scripts/migration-hashes.ts
  - scripts/preflight.ts
  - scripts/harvest-link-check.ts
  - scripts/verify-local.mjs
  - tests/migration-hashes.test.ts
last_verified: 2027-01-02
---

# Database migrations

`src/db/schema.ts` is the schema source of truth. `drizzle/*.sql` plus `drizzle/meta/_journal.json` are the ordered, applied history. Migrations are forward only: there is no down migration, and Vercel rollback never reverts the database. Applying migrations to production is part of the [release runbook](release.md).

## Rules

- Change `src/db/schema.ts` and generate a migration in the same PR as the behavior that needs it.
- Run `npm run db:generate` only after changing `src/db/schema.ts`. Never write the journal or snapshots by hand.
- Never edit, rename, reorder, or delete a committed migration. Fix mistakes with a new migration. `verify:release` enforces this: a changed `.sql` passes only when it matches its pin in `drizzle/migration-hashes.json` (a restore to the applied bytes), and deleting, renaming, or moving a migration, or changing a snapshot, always fails.
- `drizzle/migration-hashes.json` pins drizzle's hash of every migration: the hash `__drizzle_migrations` records and `db:status` compares. Never change an existing pin; `verify:release` fails if one differs from the merge base's manifest.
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
3. Pin the new migration and commit `drizzle/migration-hashes.json`:

   ```bash
   npm run db:pin
   ```

   `db:pin` adds pins for new journal entries and never changes an existing pin. Without a pin, `tests/migration-hashes.test.ts` and `verify:release` fail with "has no pinned hash".
4. Validate the whole chain on a throwaway database:

   ```bash
   npm run verify:release -- origin/main
   ```

5. If the migration rebuilds a table or changes data, add a test that starts from representative rows, applies the migration, and asserts row counts, constraints, and invariants. Schema creation alone does not prove existing rows survive.
6. In the PR description, state the migration classification: additive, backward-compatible change, or expand/contract step.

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

It prints the target host first. `PENDING` rows will be applied by the next migrate. `PROBLEM` lines mean the migrator would skip or mis-apply something (out-of-order migration, edited migration, database ahead of the code); stop and fix in a PR. For an edited migration, restore the `.sql` to the bytes its pin in `drizzle/migration-hashes.json` records.

## Migration notes

Notes that a release operator must know about specific migrations:

- **0044 availability legacy unique.** Adds unique indexes for availability rows with and without a season. Before applying, `scripts/preflight.ts` must report no legacy availability duplicates. If it reports some, resolve each `(shop_id, product_id, business_date)` group by hand with the owner. The migration does not merge rows or pick a winner, because capacity and season meaning need a product decision.
- **0046 customer identity review.** Adds the identity key table and identity review references. Existing duplicate customers are left in place and enter order identity review when encountered. Saved addresses, hashed identity keys, and review references are customer data for backup access and retention.
- **0048 notifications drop shared read index (expand step of #514).** Drops `notifications_shop_read_idx`. The application no longer declares `notifications.read_at`, but the column stays so that the earlier release, which still lists `read_at` in every notification query and insert (including order intake), keeps working during the release and after a rollback.
- **0049 notifications drop shared read_at (contract step of #514).** Drops `notifications.read_at` with `ALTER TABLE … DROP COLUMN`; no table rebuild, so notifications, `notification_reads`, order links, and audit entries are untouched. Release it only when production serves a deployment that includes 0048 and no older deployment can receive traffic, or together with 0048 in a release without traffic that deploys before migrating. After 0049, rolling back to a deployment from before 0048 breaks the notifications inbox and order intake (`no such column: read_at`); recover by promoting a deployment that includes 0048 or with a forward fix. Restoring the pre-migration backup brings the column back but loses every write made after it, an incident decision for the owner ([release](release.md#if-a-migration-fails)). Legacy shared read values are gone after 0049; only the pre-migration backup holds them.
- **0051 and 0052 shared seasons (expand step of #477).** 0051 adds the `seasons` table, nullable `harvest_seasons.shared_season_id`, `harvest_seasons.version` (default 1), `harvest_seasons.archived_at`, nullable `orders.reporting_assignment_id`, and their indexes; no table rebuild. Existing assignment IDs in `orders.season_id` and `availability.season_id` keep their meaning, including null. 0052 adds triggers, because SQLite cannot add composite foreign keys without a rebuild: a harvest season's shared season must be in its shop, and an order's reporting assignment must have the order's shop and product. Both are additive and safe with the earlier release, which never writes the new columns. drizzle-kit does not know about triggers: a later migration that rebuilds `seasons`, `harvest_seasons`, or `orders` drops them silently and must recreate them (`tests/shared-seasons-migration.test.ts` fails if it does not). The contract step, dropping `products.available_from`/`available_through` or legacy availability rows, is deferred: a rollback of the [season cutover](operations.md#season-cutover) still reads them.
- **0053 harvest link integrity (#781).** Adds triggers only; no table rebuild and no data change. A day's and an order's `season_id` must name a harvest season of the same shop and product (null stays allowed), a harvest season's product must be in its shop, its shop or product cannot change while days or orders with other values use it, a product with harvest seasons cannot change shop, and a harvest season needs a known status and a positive or empty target. Safe with the earlier release, which always writes a link together with its product. The triggers check new writes only, so an inconsistent row that already exists would fail on its next edit. Before applying, `scripts/preflight.ts` must report no inconsistent harvest links. If it lists rows, stop: do not migrate, and agree each repair with the owner as a separate task. A later migration that rebuilds `availability`, `orders`, `harvest_seasons` or `products` must recreate them.
- **0054 payment retry key (#791).** Adds the nullable `order_payments.idempotency_key` and a unique index per shop; no table rebuild and no data change. Existing rows keep null, which the index allows any number of times. Safe with the earlier release, which never writes the column.
- **0055 and 0056 product colour (#941).** 0055 adds the nullable `products.color`; no table rebuild. 0056 gives every existing product a colour and changes no other column. Additive and safe with the earlier release, which never writes the column. A product created by the earlier release after 0056 keeps null and shows a hollow dot.
- **0057 customer levels and kept-apart customers (#951).** Adds the table `customer_distinct_pairs` and four columns with defaults on `shops`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them. A pair is deleted with either of its customers.
- **0058 out of season (#1066).** Adds `products.off_season_display`, `SHOW` or `HIDE`, with the default `SHOW`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads it: a rollback shows hidden products again.
- **0059 last seen (#958).** Adds the nullable `users.last_seen_at`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. Everybody starts without a value and gets one at their next visit.
- **0060 the shop's place (#1157).** Adds `shops.country` with the default `FI` and `shops.usual_city` with the default `Pori`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them: after a rollback numbers without a code are read as Finnish again, and saved numbers stay right because they have their code.
- **0061 second names (#1175).** Adds the table `customer_second_names`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. After a rollback that release neither shows nor searches second names, and joining two profiles there deletes the removed profile's second names with it, without keeping its name. Its erase, on screen or by the retention script, leaves the erased customer's second names in the table. After rolling forward, count them:

  ```sql
  SELECT count(*) FROM customer_second_names WHERE customer_id IN (SELECT id FROM customers WHERE mobile LIKE 'ANONYMIZED-%');
  ```

  When there are any, send the anonymize request again for those customers (`POST /api/admin/customers/{id}`): it changes nothing else on an erased profile, and deletes these names.

- **0062 storefront look (#1140).** Adds `shops.storefront_look` and `storefront_theme_versions.look_key`, both `classic` by default; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them and shows its first theme for one it does not know. That release cannot take a new look down: before a rollback, go back to "The shop before the redesign" ([release](release.md#roll-back)).
- **0063 request limits (#1194).** Adds the tables `request_limits` and `request_limit_keys`; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them. After a rollback nobody deletes the counts that are there, and the next opening of the dashboard after rolling forward does.
- **0069 visit counts (#1252).** Adds the table `page_visit_counts` and `shops.visit_counting_enabled`, off by default; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them: after a rollback nothing is counted.
- **0074 picker links (#1190).** Adds the nullable `pickers.link_token` with a unique index; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. After a rollback the links open nothing, and that release does not clear the link of somebody who leaves the team: after rolling forward, make a new link for anybody who left and came back meanwhile.
- **0076 berry purchases (#1191).** Adds the table `berry_purchases` with its indexes; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. No row is deleted with its picker, trip or berry: the database refuses that, so after a rollback the earlier release fails with an error, and deletes nothing, when somebody deletes one of them that has a purchase.
- **0077 chat staff (#1205).** Adds `shops.chat_staff_enabled`, off by default; no table rebuild and no data change. Additive and safe with the earlier release, which never reads it. After a rollback customers cannot write from the website, and staff still have their conversations.
- **0079 refused links (#1207).** Adds the table `waiting_list_refused_links` with one index; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. Its keys to the place and the conversation are `ON DELETE CASCADE`, so after a rollback that release can still delete either one.
- **0080 chat orders (#1210).** Adds `orders.entry_point`, empty for every order so far, and `shops.chat_orders_enabled`, off by default; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them. After a rollback the marked orders stay ordinary website orders; the earlier release counts them in the Visits report.
- **0081 cancel request (#1221).** Adds `orders.cancel_asked_at`, empty for every order; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. After a rollback a waiting request is not shown, only its notification; it shows again with the newer release, unless the order was closed.
- **0082 answer hours (#1438).** Adds `shops.chat_answer_days`, `chat_answer_from` and `chat_answer_to`, with the defaults every day from 08:00 to 20:00, and `conversations.unanswered_since`, empty; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes them. A customer who was already waiting is not marked late until they write again. After a rollback nobody is marked late.
- **0083 test orders (#1509).** Adds `orders.is_test`, false for every order so far; no table rebuild and no data change. Additive and safe with the earlier release, which never reads or writes it. That release treats a test order as a real one: it counts it, and cancelling or deleting it gives back litres that the order never took. Delete test orders before a rollback.

## If a migration fails in production

Follow [release: if a migration fails](release.md#if-a-migration-fails). Never edit `__drizzle_migrations` by hand.
