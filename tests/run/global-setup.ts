/**
 * Runs once before and after the tests. Everything they write goes into one folder, which is removed at the end, so a
 * test that forgets to clean up leaves nothing. It also migrates one database, which `migrate.ts` copies for the tests.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

const PREFIX = "metsanilo-tests-";

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A run that was stopped cannot clean up after itself. The name of its folder has its process number. */
export function removeStoppedRuns(parent: string) {
  for (const name of readdirSync(parent)) {
    const pid = name.startsWith(PREFIX) && Number(name.slice(PREFIX.length).split("-")[0]);
    if (pid && !isRunning(pid)) rmSync(join(parent, name), { recursive: true, force: true });
  }
}

export async function startRun(parent: string) {
  removeStoppedRuns(parent);
  const before = { TMPDIR: process.env.TMPDIR, MIGRATED_TEST_DATABASE: process.env.MIGRATED_TEST_DATABASE };
  const directory = mkdtempSync(join(parent, `${PREFIX}${process.pid}-`));
  const migrated = join(directory, "migrated.db");
  const client = createClient({ url: `file:${migrated}` });
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  client.close();
  // The test processes start later and get both.
  Object.assign(process.env, { TMPDIR: directory, MIGRATED_TEST_DATABASE: migrated });
  return {
    directory,
    remove() {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export default async function setup() {
  const run = await startRun(tmpdir());
  return () => run.remove();
}
