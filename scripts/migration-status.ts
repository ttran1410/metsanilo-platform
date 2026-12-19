import { createClient } from "@libsql/client";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateDatabaseEnvironment } from "../src/lib/env";

// Read-only report of which drizzle/ migrations a database has applied.
// Drizzle applies a migration only when its journal `when` is newer than the
// newest applied row, so an out-of-order migration is silently skipped forever.
// This script makes that, and edited or unknown migrations, visible.

export type LocalMigration = { tag: string; when: number; hash: string };
export type AppliedMigration = { hash: string; createdAt: number };
export type MigrationState = "applied" | "pending" | "skipped" | "changed";
export type MigrationRow = { tag: string; when: number; state: MigrationState };
export type MigrationReport = { rows: MigrationRow[]; unknownApplied: AppliedMigration[]; problems: string[] };

export function compareMigrations(local: LocalMigration[], applied: AppliedMigration[]): MigrationReport {
  const appliedHashes = new Set(applied.map((row) => row.hash));
  const appliedTimes = new Map(applied.map((row) => [row.createdAt, row.hash]));
  const newestApplied = applied.reduce((max, row) => Math.max(max, row.createdAt), Number.NEGATIVE_INFINITY);

  const rows = local.map((migration): MigrationRow => {
    if (appliedHashes.has(migration.hash)) return { tag: migration.tag, when: migration.when, state: "applied" };
    if (appliedTimes.has(migration.when)) return { tag: migration.tag, when: migration.when, state: "changed" };
    if (migration.when <= newestApplied) return { tag: migration.tag, when: migration.when, state: "skipped" };
    return { tag: migration.tag, when: migration.when, state: "pending" };
  });

  const localHashes = new Set(local.map((migration) => migration.hash));
  const localTimes = new Set(local.map((migration) => migration.when));
  const unknownApplied = applied.filter((row) => !localHashes.has(row.hash) && !localTimes.has(row.createdAt));

  const problems: string[] = [];
  for (const row of rows) {
    if (row.state === "skipped") problems.push(`${row.tag} is older than the newest applied migration, so drizzle will never apply it. Regenerate it with a newer timestamp.`);
    if (row.state === "changed") problems.push(`${row.tag} was edited after it was applied. Applied migrations are immutable; restore the original file.`);
  }
  if (unknownApplied.length) problems.push(`${unknownApplied.length} applied migration(s) are not in this checkout. The database is ahead of this code; deploy from the branch that contains them.`);

  return { rows, unknownApplied, problems };
}

function localMigrations(): LocalMigration[] {
  const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string; when: number }> };
  const files = readMigrationFiles({ migrationsFolder: "drizzle" });
  return journal.entries.map((entry, index) => ({ tag: entry.tag, when: entry.when, hash: files[index].hash }));
}

function describeTarget(url: string): string {
  if (url.startsWith("file:")) return url;
  try {
    return new URL(url).hostname;
  } catch {
    return "configured database";
  }
}

async function main() {
  const production = process.env.NODE_ENV === "production" || process.env.RELEASE_PREFLIGHT === "true";
  const preflight = validateDatabaseEnvironment({ production });
  if (!preflight.ok) throw new Error(`Environment preflight failed: ${preflight.errors.join("; ")}`);
  const requireCurrent = process.argv.includes("--require-current");

  const client = createClient({ url: preflight.config.TURSO_DATABASE_URL, authToken: preflight.config.TURSO_AUTH_TOKEN });
  try {
    const table = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'");
    const applied: AppliedMigration[] = table.rows.length
      ? (await client.execute("SELECT hash, created_at FROM __drizzle_migrations")).rows.map((row) => ({ hash: String(row.hash), createdAt: Number(row.created_at) }))
      : [];
    const report = compareMigrations(localMigrations(), applied);
    const pending = report.rows.filter((row) => row.state === "pending");
    const latest = [...report.rows].reverse().find((row) => row.state === "applied");

    console.info(`Target: ${describeTarget(preflight.config.TURSO_DATABASE_URL)}`);
    console.info(`Applied: ${report.rows.filter((row) => row.state === "applied").length}/${report.rows.length}. Latest applied: ${latest?.tag ?? "none"}.`);
    for (const row of report.rows.filter((item) => item.state !== "applied")) console.info(`  ${row.state.toUpperCase().padEnd(8)} ${row.tag}`);
    for (const problem of report.problems) console.error(`PROBLEM: ${problem}`);

    if (report.problems.length) process.exitCode = 1;
    else if (requireCurrent && pending.length) {
      console.error(`PROBLEM: ${pending.length} migration(s) still pending.`);
      process.exitCode = 1;
    } else console.info(pending.length ? `${pending.length} migration(s) pending.` : "Database schema is current.");
  } finally {
    client.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith("/scripts/migration-status.ts")) await main();
