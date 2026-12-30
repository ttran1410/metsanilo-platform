import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";

// The release runs the preflight before it migrates (docs/engineering/release.md, step 5), so the script must work on
// a database without the newest columns. 0050 is what production had when `users.last_seen_at` (0059) broke it.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-preflight-"));
const migrationsFolder = join(directory, "drizzle-0050");
const url = `file:${join(directory, "preflight.db")}`;
let database: Database;
let closeDatabase: () => void;

function runPreflight() {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", TURSO_DATABASE_URL: url, SHOP_ID: "shop-main" };
  delete env.TURSO_AUTH_TOKEN;
  delete env.RELEASE_PREFLIGHT;
  const result = spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/preflight.ts"], { env, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

beforeAll(async () => {
  mkdirSync(join(migrationsFolder, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const entries = journal.entries.filter((entry) => entry.idx <= 50);
  writeFileSync(join(migrationsFolder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) copyFileSync(join(process.cwd(), "drizzle", `${entry.tag}.sql`), join(migrationsFolder, `${entry.tag}.sql`));

  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder });
  await database.run(sql`INSERT INTO shops (id, slug, name_fi, name_en, timezone, active, pickup_name_fi, pickup_name_en, pickup_address, pickup_instructions_fi, pickup_instructions_en, pickup_time)
    VALUES ('shop-main', 'shop-main', 'Kauppa', 'Shop', 'Europe/Helsinki', 1, 'Nouto', 'Pickup', 'Tie 1', 'Ohje', 'Instructions', '20:00')`);
  await database.run(sql`INSERT INTO users (id, shop_id, email, display_name, role, active, must_change_password, created_at)
    VALUES ('user-1', 'shop-main', 'owner@example.com', 'Owner', 'ADMIN', 1, 0, '2026-08-14T00:00:00.000Z')`);
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("release preflight on a database that is not migrated yet", () => {
  it("passes when every user's credentials are in order", () => {
    const { status, output } = runPreflight();
    expect(output).toContain("Environment and credential preflight passed");
    expect(status).toBe(0);
  });

  it("still stops on a forced password change without valid dates", async () => {
    await database.run(sql`UPDATE users SET must_change_password = 1 WHERE id = 'user-1'`);
    const { status, output } = runPreflight();
    expect(output).toContain("Credential invariant check failed");
    expect(status).toBe(1);
  });

  it("does not call a database error a password problem", async () => {
    await database.run(sql`ALTER TABLE users RENAME COLUMN temporary_password_issued_at TO renamed`);
    const { status, output } = runPreflight();
    expect(output).toContain("Database preflight failed");
    expect(output).not.toContain("Reset that user's temporary password");
    expect(status).not.toBe(0);
  });
});
