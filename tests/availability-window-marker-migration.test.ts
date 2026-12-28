import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";

const directory = mkdtempSync(join(process.cwd(), ".tmp-window-marker-migration-"));
const migrationsFolder = join(directory, "drizzle-0046");
let database: Database;
let closeDatabase: () => void;

function createMigrationSubset() {
  mkdirSync(join(migrationsFolder, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const entries = journal.entries.filter((entry) => entry.idx <= 46);
  writeFileSync(join(migrationsFolder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) copyFileSync(join(process.cwd(), "drizzle", `${entry.tag}.sql`), join(migrationsFolder, `${entry.tag}.sql`));
}

beforeAll(async () => {
  createMigrationSubset();
  const connection = createDatabaseConnection(`file:${join(directory, "marker.db")}`);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder });
  // Raw SQL: the current schema lists shops columns that later migrations add.
  await database.run(sql`INSERT INTO shops (id, slug, name_fi, name_en, timezone, active, pickup_name_fi, pickup_name_en, pickup_address, pickup_instructions_fi, pickup_instructions_en, pickup_time) VALUES ('shop-main', 'main', 'Main', 'Main', 'Europe/Helsinki', 1, 'Pickup', 'Pickup', 'Test', 'Test', 'Test', '20:00')`);
  // Raw SQL: the current schema lists products columns that later migrations add.
  await database.run(sql`INSERT INTO products (id, shop_id, code, slug, name_fi, name_en, available_from, available_through) VALUES ('product-1', 'shop-main', 'BERRY', 'berry', 'Marja', 'Berry', '2099-06-01', '2099-08-31')`);
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("availability product-window marker migration", () => {
  it("preserves existing rows and leaves closures with the product-window reason unmarked", async () => {
    await database.run(sql`INSERT INTO availability (id, shop_id, product_id, business_date, capacity_ml, reserved_ml, accepts_orders, manual_sold_out, manual_sold_out_reason, version, updated_at) VALUES
      ('closed-with-window-reason', 'shop-main', 'product-1', '2099-06-15', 5000, 0, 0, 1, 'Outside product availability window', 3, '2026-09-13T10:00:00.000Z'),
      ('open-date', 'shop-main', 'product-1', '2099-06-16', 5000, 1000, 1, 0, NULL, 2, '2026-09-13T10:00:00.000Z')`);
    const selectExisting = sql`SELECT id, capacity_ml, reserved_ml, accepts_orders, manual_sold_out, manual_sold_out_reason, version, updated_at FROM availability ORDER BY id`;
    const before = await database.all(selectExisting);

    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

    await expect(database.all(selectExisting)).resolves.toEqual(before);
    await expect(database.all(sql`SELECT id, closed_by_product_window FROM availability ORDER BY id`)).resolves.toEqual([
      { id: "closed-with-window-reason", closed_by_product_window: 0 },
      { id: "open-date", closed_by_product_window: 0 },
    ]);
  });
});
