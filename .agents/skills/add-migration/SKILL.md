---
name: add-migration
description: Add or change the database schema in this repository - edit src/db/schema.ts, generate and inspect the drizzle migration, check backward compatibility, and validate the chain. Use whenever a task needs a schema change.
---

Follow docs/engineering/database-migrations.md exactly.

1. `git fetch origin && git rebase origin/main` first, so the new migration is newer than every migration on main.
2. Edit `src/db/schema.ts`, then `npm run db:generate`. Never write SQL, the journal, or snapshots by hand. The one exception is dropping a column, which is split as described under backward compatibility in that doc.
3. Read the generated SQL. Report table rebuilds, DROP statements, foreign-key toggles, NOT NULL without default, and data copies.
4. Classify against the backward-compatibility table. If the change is not safe in one release, stop and propose an expand/contract split.
5. For rebuilds or backfills, write a data-preservation test.
6. `npm run db:pin` and commit `drizzle/migration-hashes.json`. It pins the new migration and never changes an existing pin.
7. `npm run verify:release -- origin/main` and `npx vitest run tests/migration-status.test.ts tests/migration-hashes.test.ts`.
8. Note in the PR body: migration name, classification, and anything the release operator must do (for example a preflight check).
