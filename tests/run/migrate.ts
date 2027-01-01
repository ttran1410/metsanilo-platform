/**
 * Stands in for Drizzle's `migrate` in every test (`vitest.config.ts`). Running all migrations takes about 65 ms and the
 * tests ask for it more than 2,000 times, so an empty database gets a copy of the one that `global-setup.ts` migrated for
 * this run. A database with data, and any other folder of migrations, still gets the real thing.
 */
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { migrate as migrateForReal } from "../../node_modules/drizzle-orm/libsql/migrator.js";

type MigrateInput = Parameters<typeof migrateForReal>;

export async function migrate(database: MigrateInput[0], config: MigrateInput[1]) {
  const migrated = process.env.MIGRATED_TEST_DATABASE;
  if (migrated && resolve(config.migrationsFolder) === resolve("drizzle")) {
    const [main] = await database.all<{ file: string }>(sql`select file from pragma_database_list where name = 'main'`);
    if (main?.file && statSync(main.file).size === 0) {
      // Into the same file, because the test has it open.
      writeFileSync(main.file, readFileSync(migrated));
      return;
    }
  }
  await migrateForReal(database, config);
}
