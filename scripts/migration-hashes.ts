import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";

// Pins the hash of every drizzle/ migration: the hash drizzle records in __drizzle_migrations
// when it applies one, and that `npm run db:status` compares. A file that no longer matches
// its pin would show as CHANGED on every database that already applied it.
// Applied migrations are immutable: a new migration adds its pin (`npm run db:pin`), and an
// existing pin never changes. This file is imported by tests (vitest) and by
// scripts/verify-local.mjs (Node type stripping), so it uses only erasable TypeScript syntax.

export const MIGRATION_HASHES_FILE = "drizzle/migration-hashes.json";

export type MigrationHashes = Record<string, string>;

export function readJournalTags(root: string): string[] {
  const journal = JSON.parse(readFileSync(join(root, "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
  return journal.entries.map((entry) => entry.tag);
}

/** Drizzle's hash of each migration, keyed by journal tag. */
export function readMigrationFileHashes(root: string): MigrationHashes {
  const tags = readJournalTags(root);
  const files = readMigrationFiles({ migrationsFolder: join(root, "drizzle") });
  return Object.fromEntries(tags.map((tag, index) => [tag, files[index].hash]));
}

export function readPinnedHashes(root: string): MigrationHashes {
  return JSON.parse(readFileSync(join(root, MIGRATION_HASHES_FILE), "utf8")) as MigrationHashes;
}

/**
 * The pins at `ref`, or null when `ref` has no manifest yet. Any other git failure (unknown ref,
 * missing history in a shallow clone) throws, so the pin check never passes by being skipped.
 */
export function readPinnedHashesAt(root: string, ref: string): MigrationHashes | null {
  const git = (args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(result.stderr || "").trim()}`);
    return result.stdout;
  };
  if (!git(["ls-tree", "--name-only", ref, "--", MIGRATION_HASHES_FILE]).trim()) return null;
  return JSON.parse(git(["show", `${ref}:${MIGRATION_HASHES_FILE}`])) as MigrationHashes;
}

/**
 * Problems with the pinned hashes. `basePins` is the manifest on the base branch, when it has one:
 * a pin that exists there must be unchanged here.
 */
export function migrationHashProblems(input: { tags: string[]; fileHashes: MigrationHashes; pins: MigrationHashes; basePins?: MigrationHashes | null }): string[] {
  const problems: string[] = [];
  const tags = new Set(input.tags);
  for (const tag of input.tags) {
    const pin = input.pins[tag];
    if (!pin) problems.push(`${tag} has no pinned hash. Run \`npm run db:pin\` and commit ${MIGRATION_HASHES_FILE}.`);
    else if (pin !== input.fileHashes[tag]) problems.push(`drizzle/${tag}.sql does not match its pinned hash. Applied migrations are immutable: restore the file and add a new migration instead.`);
  }
  for (const tag of Object.keys(input.pins)) {
    if (!tags.has(tag)) problems.push(`${MIGRATION_HASHES_FILE} pins ${tag}, which is not in drizzle/meta/_journal.json.`);
  }
  for (const [tag, basePin] of Object.entries(input.basePins ?? {})) {
    if (input.pins[tag] !== basePin) problems.push(`The pinned hash of ${tag} was changed or removed. Pins of existing migrations never change.`);
  }
  return problems;
}

/**
 * Checks `git diff --name-status` entries against the base. A modified migration .sql is allowed
 * because the pin check decides it (only a restore to the applied bytes matches); deleting,
 * renaming, copying or retyping one, or changing an existing snapshot, is never allowed.
 */
export function migrationChangeSetProblem(entries: string[]): string | null {
  const paths = (entry: string) => entry.split("\t").slice(1);
  const migrationEntries = entries.filter((entry) => paths(entry).some((path) => path.startsWith("drizzle/")));
  const removedSql = migrationEntries.some((entry) => paths(entry).some((path) => path.startsWith("drizzle/") && path.endsWith(".sql")) && !/^[AM]\t/.test(entry));
  const changedSnapshot = migrationEntries.some((entry) => paths(entry).some((path) => /^drizzle\/meta\/\d+_snapshot\.json$/.test(path)) && !entry.startsWith("A\t"));
  return removedSql || changedSnapshot ? "Existing migration files were deleted or renamed, or a snapshot was modified. Add a new migration instead." : null;
}

/** Adds pins for journal entries that have none. Never changes an existing pin. */
export function pinNewMigrations(root: string): string[] {
  const pins = readPinnedHashes(root);
  const fileHashes = readMigrationFileHashes(root);
  const added = Object.keys(fileHashes).filter((tag) => !pins[tag]);
  const next = Object.fromEntries(Object.entries(fileHashes).map(([tag, hash]) => [tag, pins[tag] ?? hash]));
  writeFileSync(join(root, MIGRATION_HASHES_FILE), `${JSON.stringify(next, null, 2)}\n`);
  return added;
}

if (process.argv[1] && process.argv[1].endsWith("/scripts/migration-hashes.ts")) {
  const added = pinNewMigrations(process.cwd());
  console.info(added.length ? `Pinned ${added.join(", ")} in ${MIGRATION_HASHES_FILE}.` : "Every migration is already pinned.");
}
