import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection } from "@/db/client";
import { migrationChangeSetProblem, migrationHashProblems, pinNewMigrations, readJournalTags, readMigrationFileHashes, readPinnedHashes, readPinnedHashesAt } from "../scripts/migration-hashes";

const root = process.cwd();
const tags = ["0000_a", "0001_b"];
const fileHashes = { "0000_a": "h0", "0001_b": "h1" };

function withTempDirectory(prefix: string, run: (directory: string) => void) {
  const directory = mkdtempSync(join(root, prefix));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("migration hash pins", () => {
  it("accepts files that match their pins", () => {
    expect(migrationHashProblems({ tags, fileHashes, pins: { ...fileHashes }, basePins: { "0000_a": "h0" } })).toEqual([]);
  });

  it("flags an edited migration file", () => {
    const problems = migrationHashProblems({ tags, fileHashes: { ...fileHashes, "0000_a": "edited" }, pins: { ...fileHashes } });
    expect(problems).toEqual([expect.stringContaining("drizzle/0000_a.sql does not match its pinned hash")]);
  });

  it("flags a migration without a pin and a pin without a migration", () => {
    const problems = migrationHashProblems({ tags, fileHashes, pins: { "0000_a": "h0", "0009_gone": "x" } });
    expect(problems).toEqual([expect.stringContaining("0001_b has no pinned hash"), expect.stringContaining("pins 0009_gone")]);
  });

  it("flags a pin changed or removed relative to the base branch", () => {
    const problems = migrationHashProblems({ tags, fileHashes, pins: { ...fileHashes }, basePins: { "0000_a": "old", "0001_b": "h1" } });
    expect(problems).toEqual([expect.stringContaining("pinned hash of 0000_a was changed")]);
  });

  // #656: b244d48 edited 0000, 0004 and 0007 after production had applied them, so db:status reported CHANGED.
  it("keeps every committed migration identical to the version databases applied", () => {
    expect(migrationHashProblems({ tags: readJournalTags(root), fileHashes: readMigrationFileHashes(root), pins: readPinnedHashes(root) })).toEqual([]);
    expect(readMigrationFileHashes(root)).toMatchObject({
      "0000_smart_magus": "8db74fe41da2bd43e6cd699df0003255de3c028e2791063bdc76fcfdd2598a27",
      "0004_variable_public_quantity": "5d48397a98dc68ff1a261be791ab3a88a254f623a8622a86e13423b22499a840",
      "0007_customers_notifications_payment_config": "e78e118877cebdf6b9683ff860b07f2e449150ee35d1b77ded52886139525520",
    });
  });

  it("db:pin adds pins for new migrations and never changes an existing pin", () => {
    withTempDirectory(".tmp-migration-pin-", (directory) => {
      mkdirSync(join(directory, "drizzle/meta"), { recursive: true });
      writeFileSync(join(directory, "drizzle/meta/_journal.json"), JSON.stringify({ entries: [{ idx: 0, when: 1, tag: "0000_a", breakpoints: true }, { idx: 1, when: 2, tag: "0001_b", breakpoints: true }] }));
      writeFileSync(join(directory, "drizzle/0000_a.sql"), "SELECT 'edited';");
      writeFileSync(join(directory, "drizzle/0001_b.sql"), "SELECT 'new';");
      writeFileSync(join(directory, "drizzle/migration-hashes.json"), JSON.stringify({ "0000_a": "original" }));

      expect(pinNewMigrations(directory)).toEqual(["0001_b"]);
      expect(readPinnedHashes(directory)).toEqual({ "0000_a": "original", "0001_b": createHash("sha256").update("SELECT 'new';").digest("hex") });
    });
  });
});

describe("pins on the base branch", () => {
  it("reads the base manifest, returns null before it exists, and fails on any other git error", () => {
    withTempDirectory(".tmp-migration-base-", (directory) => {
      const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" });
      git("init", "-q");
      writeFileSync(join(directory, "README"), "base");
      git("add", "README");
      git("commit", "-q", "-m", "before pins");
      mkdirSync(join(directory, "drizzle"));
      writeFileSync(join(directory, "drizzle/migration-hashes.json"), JSON.stringify({ "0000_a": "h0" }));
      git("add", "drizzle");
      git("commit", "-q", "-m", "pins");

      expect(readPinnedHashesAt(directory, "HEAD~1")).toBeNull();
      expect(readPinnedHashesAt(directory, "HEAD")).toEqual({ "0000_a": "h0" });
      expect(() => readPinnedHashesAt(directory, "no-such-ref")).toThrow(/git ls-tree/);
    });
  });
});

describe("migration change set", () => {
  it.each([
    ["a new migration", ["A\tdrizzle/0050_new.sql", "M\tdrizzle/meta/_journal.json", "A\tdrizzle/meta/0050_snapshot.json"]],
    ["a restored migration (decided by its pin)", ["M\tdrizzle/0000_smart_magus.sql"]],
    ["changes outside drizzle/", ["M\tsrc/db/schema.ts", "D\tsrc/old.sql"]],
  ])("allows %s", (_name, entries) => {
    expect(migrationChangeSetProblem(entries)).toBeNull();
  });

  it.each([
    ["a deleted migration", ["D\tdrizzle/0001_b.sql"]],
    ["a renamed migration", ["R100\tdrizzle/0001_b.sql\tdrizzle/0001_c.sql"]],
    ["a migration moved out of drizzle/", ["R100\tdrizzle/0001_b.sql\tarchive/0001_b.sql"]],
    ["a copied migration", ["C090\tdrizzle/0001_b.sql\tdrizzle/0002_b.sql"]],
    ["a modified snapshot", ["M\tdrizzle/meta/0001_snapshot.json"]],
  ])("rejects %s", (_name, entries) => {
    expect(migrationChangeSetProblem(entries)).toContain("Add a new migration instead");
  });
});

describe("fresh migration chain", () => {
  const directory = mkdtempSync(join(root, ".tmp-migration-hashes-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  // 0000/0004/0007 create mobile NOT NULL; 0026/0027 rebuild customers and orders with nullable mobile.
  it("ends with nullable mobile on orders and customers", async () => {
    const connection = createDatabaseConnection(`file:${join(directory, "fresh.db")}`);
    try {
      await migrate(connection.database, { migrationsFolder: join(root, "drizzle") });
      for (const table of ["orders", "customers"]) {
        const columns = await connection.database.all<{ name: string; notnull: number }>(sql.raw(`PRAGMA table_info(${table})`));
        expect(columns.find((column) => column.name === "mobile"), table).toMatchObject({ notnull: 0 });
      }
    } finally {
      connection.close();
    }
  });
});
