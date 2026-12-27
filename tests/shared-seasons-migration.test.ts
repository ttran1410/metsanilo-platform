import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { findHarvestLinkProblems } from "../scripts/harvest-link-check";

// #477: upgrade a database from just before the shared-seasons migrations (0051, 0052) and check that
// assignment IDs, reservations and money survive, old writes still work, and the new links stay consistent.
const directory = mkdtempSync(join(process.cwd(), ".tmp-shared-seasons-migration-"));
const migrationsFolder = join(directory, "drizzle-0050");
let database: Database;
let closeDatabase: () => void;

function createMigrationSubset() {
  mkdirSync(join(migrationsFolder, "meta"), { recursive: true });
  const journal = JSON.parse(readFileSync(join(process.cwd(), "drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string }> };
  const entries = journal.entries.filter((entry) => entry.idx <= 50);
  writeFileSync(join(migrationsFolder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  for (const entry of entries) copyFileSync(join(process.cwd(), "drizzle", `${entry.tag}.sql`), join(migrationsFolder, `${entry.tag}.sql`));
}

// Raw SQL throughout: these are the column sets the pre-upgrade app writes.
const insertOldOrder = (id: string, shopId: string, productId: string, packageId: string, seasonId: string | null, historical = 0) => sql`
  INSERT INTO orders (id, shop_id, public_reference, idempotency_key, product_id, package_id, season_id, product_name_fi, product_name_en,
    package_label_fi, package_label_en, quantity, volume_ml, item_subtotal_cents, final_total_cents, fulfillment_date, fulfillment_method,
    customer_name, locale, status, historical_entry, version, created_at, updated_at)
  VALUES (${id}, ${shopId}, ${`REF-${id}`}, ${`key-${id}`}, ${productId}, ${packageId}, ${seasonId}, 'Mustikka', 'Blueberry',
    '10 l', '10 l', 2, 20000, 9000, 9500, '2027-07-15', 'PICKUP', 'Test Customer', 'fi', 'CONFIRMED', ${historical}, 3,
    '2027-06-01T10:00:00.000Z', '2027-06-01T10:00:00.000Z')`;

const insertOldHarvestSeason = (id: string, shopId: string, productId: string, startDate: string, endDate: string) => sql`
  INSERT INTO harvest_seasons (id, shop_id, product_id, name_fi, name_en, start_date, end_date, status, target_volume_ml, notes, created_at, updated_at)
  VALUES (${id}, ${shopId}, ${productId}, 'Kesä', 'Summer', ${startDate}, ${endDate}, 'ACTIVE', 500000, NULL,
    '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')`;

const insertDay = (id: string, shopId: string, productId: string, seasonId: string | null, date = "2027-07-20") => sql`
  INSERT INTO availability (id, shop_id, product_id, season_id, business_date, capacity_ml, reserved_ml, accepts_orders, version, updated_at)
  VALUES (${id}, ${shopId}, ${productId}, ${seasonId}, ${date}, 10000, 0, 1, 1, '2027-06-01T10:00:00.000Z')`;

const insertSeason = (id: string, shopId: string, startDate = "2027-06-01", endDate = "2027-09-30", status = "UPCOMING") => sql`
  INSERT INTO seasons (id, shop_id, name_fi, name_en, start_date, end_date, status, created_at, updated_at)
  VALUES (${id}, ${shopId}, 'Kesä 2027', 'Summer 2027', ${startDate}, ${endDate}, ${status}, '2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')`;

const preservedHarvestSeasons = sql`SELECT id, shop_id, product_id, name_fi, name_en, start_date, end_date, status, target_volume_ml, notes, created_at, updated_at FROM harvest_seasons ORDER BY id`;
const preservedAvailability = sql`SELECT id, shop_id, product_id, season_id, business_date, capacity_ml, reserved_ml, accepts_orders, version, updated_at FROM availability ORDER BY id`;
const preservedOrders = sql`SELECT id, shop_id, product_id, season_id, volume_ml, item_subtotal_cents, final_total_cents, status, historical_entry, version FROM orders ORDER BY id`;

async function expectRejected(statement: ReturnType<typeof sql>, message: RegExp) {
  // Drizzle wraps the SQLite error; the constraint or trigger message is on its cause.
  const error = await database.run(statement).then(() => undefined, (caught: unknown) => caught as { cause?: Error });
  expect(error?.cause?.message).toMatch(message);
}

beforeAll(async () => {
  createMigrationSubset();
  const connection = createDatabaseConnection(`file:${join(directory, "shared-seasons.db")}`);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder });

  for (const shopId of ["shop-a", "shop-b"]) {
    await database.run(sql`INSERT INTO shops (id, slug, name_fi, name_en, timezone, active, pickup_name_fi, pickup_name_en, pickup_address, pickup_instructions_fi, pickup_instructions_en, pickup_time)
      VALUES (${shopId}, ${shopId}, 'Kauppa', 'Shop', 'Europe/Helsinki', 1, 'Nouto', 'Pickup', 'Tie 1', 'Ohje', 'Instructions', '20:00')`);
  }
  for (const [productId, shopId] of [["blueberry-a", "shop-a"], ["raspberry-a", "shop-a"], ["blueberry-b", "shop-b"]]) {
    await database.run(sql`INSERT INTO products (id, shop_id, code, slug, name_fi, name_en, available_from, available_through)
      VALUES (${productId}, ${shopId}, ${productId}, ${productId}, 'Marja', 'Berry', '2027-06-01', '2027-09-30')`);
    await database.run(sql`INSERT INTO packages (id, shop_id, product_id, label_fi, label_en, volume_ml, price_cents)
      VALUES (${`package-${productId}`}, ${shopId}, ${productId}, '10 l', '10 l', 10000, 4500)`);
  }
  await database.run(insertOldHarvestSeason("assignment-blueberry-a", "shop-a", "blueberry-a", "2027-07-01", "2027-08-15"));
  await database.run(insertOldHarvestSeason("assignment-raspberry-a", "shop-a", "raspberry-a", "2027-07-10", "2027-08-31"));
  await database.run(insertOldHarvestSeason("assignment-blueberry-b", "shop-b", "blueberry-b", "2027-07-01", "2027-08-15"));
  await database.run(sql`INSERT INTO availability (id, shop_id, product_id, season_id, business_date, capacity_ml, reserved_ml, accepts_orders, version, updated_at) VALUES
    ('row-seasonal', 'shop-a', 'blueberry-a', 'assignment-blueberry-a', '2027-07-15', 100000, 20000, 1, 4, '2027-06-01T10:00:00.000Z'),
    ('row-legacy', 'shop-a', 'blueberry-a', NULL, '2027-07-15', 50000, 20000, 1, 2, '2027-06-01T10:00:00.000Z')`);
  await database.run(insertOldOrder("order-seasonal", "shop-a", "blueberry-a", "package-blueberry-a", "assignment-blueberry-a"));
  await database.run(insertOldOrder("order-legacy", "shop-a", "blueberry-a", "package-blueberry-a", null));
  await database.run(insertOldOrder("order-historical", "shop-a", "blueberry-a", "package-blueberry-a", null, 1));
});

afterAll(() => {
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("shared seasons migration", () => {
  // #781: the preflight runs this before 0053, on a database that may still accept inconsistent links.
  it("lists the rows 0053 would refuse, before it is applied", async () => {
    await expect(findHarvestLinkProblems(database)).resolves.toEqual([]);
    await database.run(insertOldHarvestSeason("bad-product", "shop-a", "blueberry-b", "2027-07-01", "2027-07-05"));
    await database.run(insertOldHarvestSeason("bad-values", "shop-a", "blueberry-a", "2027-09-01", "2027-09-05"));
    await database.run(sql`UPDATE harvest_seasons SET status = 'BOGUS', target_volume_ml = 0 WHERE id = 'bad-values'`);
    await database.run(insertDay("bad-day-product", "shop-a", "raspberry-a", "assignment-blueberry-a"));
    await database.run(insertDay("bad-day-shop", "shop-a", "blueberry-a", "assignment-blueberry-b"));
    await database.run(insertOldOrder("bad-order", "shop-a", "raspberry-a", "package-raspberry-a", "assignment-blueberry-a"));

    await expect(findHarvestLinkProblems(database)).resolves.toEqual([
      { source: "availability", id: "bad-day-product", problem: "harvest of another shop or product" },
      { source: "availability", id: "bad-day-shop", problem: "harvest of another shop or product" },
      { source: "harvest_seasons", id: "bad-product", problem: "product of another shop" },
      { source: "harvest_seasons", id: "bad-values", problem: "target is not positive" },
      { source: "harvest_seasons", id: "bad-values", problem: "unknown status" },
      { source: "orders", id: "bad-order", problem: "harvest of another shop or product" },
    ]);
    for (const table of ["availability", "orders", "harvest_seasons"]) await database.run(sql.raw(`DELETE FROM ${table} WHERE id LIKE 'bad-%'`));
  });

  it("keeps assignment IDs, nulls, reservations and money, and gives existing assignments no parent", async () => {
    const before = await Promise.all([preservedHarvestSeasons, preservedAvailability, preservedOrders].map((query) => database.all(query)));

    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });

    const after = await Promise.all([preservedHarvestSeasons, preservedAvailability, preservedOrders].map((query) => database.all(query)));
    expect(after).toEqual(before);
    await expect(database.all(sql`SELECT id, shared_season_id, version, archived_at FROM harvest_seasons ORDER BY id`)).resolves.toEqual([
      { id: "assignment-blueberry-a", shared_season_id: null, version: 1, archived_at: null },
      { id: "assignment-blueberry-b", shared_season_id: null, version: 1, archived_at: null },
      { id: "assignment-raspberry-a", shared_season_id: null, version: 1, archived_at: null },
    ]);
    await expect(database.all(sql`SELECT id, reporting_assignment_id FROM orders ORDER BY id`)).resolves.toEqual([
      { id: "order-historical", reporting_assignment_id: null },
      { id: "order-legacy", reporting_assignment_id: null },
      { id: "order-seasonal", reporting_assignment_id: null },
    ]);
    await expect(database.all(sql`PRAGMA foreign_key_check`)).resolves.toEqual([]);
  });

  it("accepts writes in the pre-upgrade column shape", async () => {
    await database.run(insertOldHarvestSeason("assignment-old-write", "shop-a", "raspberry-a", "2027-09-01", "2027-09-20"));
    await database.run(sql`UPDATE harvest_seasons SET status = 'PAUSED', end_date = '2027-09-25', updated_at = '2027-06-02T00:00:00.000Z' WHERE id = 'assignment-old-write' AND shop_id = 'shop-a'`);
    await database.run(insertOldOrder("order-old-write", "shop-a", "blueberry-a", "package-blueberry-a", "assignment-blueberry-a"));
    await database.run(sql`UPDATE orders SET product_id = 'raspberry-a', season_id = 'assignment-old-write', package_id = 'package-raspberry-a' WHERE id = 'order-old-write'`);

    await expect(database.all(sql`SELECT shared_season_id, version, status, end_date FROM harvest_seasons WHERE id = 'assignment-old-write'`)).resolves.toEqual([
      { shared_season_id: null, version: 1, status: "PAUSED", end_date: "2027-09-25" },
    ]);
    await expect(database.all(sql`SELECT reporting_assignment_id, product_id FROM orders WHERE id = 'order-old-write'`)).resolves.toEqual([
      { reporting_assignment_id: null, product_id: "raspberry-a" },
    ]);
  });

  it("links assignments and reporting credit within one shop and product", async () => {
    await database.run(insertSeason("season-a", "shop-a"));
    await database.run(sql`UPDATE harvest_seasons SET shared_season_id = 'season-a' WHERE id IN ('assignment-blueberry-a', 'assignment-raspberry-a')`);
    await database.run(sql`UPDATE orders SET reporting_assignment_id = 'assignment-blueberry-a' WHERE id = 'order-historical'`);

    await expect(database.all(sql`SELECT id FROM harvest_seasons WHERE shop_id = 'shop-a' AND shared_season_id = 'season-a' ORDER BY id`)).resolves.toEqual([
      { id: "assignment-blueberry-a" },
      { id: "assignment-raspberry-a" },
    ]);
    await expect(database.all(sql`SELECT season_id, reporting_assignment_id FROM orders WHERE id = 'order-historical'`)).resolves.toEqual([
      { season_id: null, reporting_assignment_id: "assignment-blueberry-a" },
    ]);
  });

  it("rejects invalid season rows and a second assignment for the same product", async () => {
    await expectRejected(insertSeason("season-reversed", "shop-a", "2027-09-30", "2027-06-01"), /seasons_valid_window/);
    await expectRejected(insertSeason("season-bad-status", "shop-a", "2027-06-01", "2027-09-30", "OPEN"), /seasons_valid_status/);
    await expectRejected(sql`UPDATE harvest_seasons SET shared_season_id = 'season-a' WHERE id = 'assignment-old-write'`, /UNIQUE constraint failed/);
    await expect(database.all(sql`SELECT shared_season_id FROM harvest_seasons WHERE id = 'assignment-old-write'`)).resolves.toEqual([{ shared_season_id: null }]);
  });

  it("rejects links that cross shops or products", async () => {
    await database.run(insertSeason("season-b", "shop-b"));
    const sameShop = /must reference a season in the same shop/;
    await expectRejected(sql`UPDATE harvest_seasons SET shared_season_id = 'season-b' WHERE id = 'assignment-old-write'`, sameShop);
    await expectRejected(sql`INSERT INTO harvest_seasons (id, shop_id, product_id, shared_season_id, name_fi, name_en, start_date, end_date, created_at, updated_at)
      VALUES ('assignment-cross-shop', 'shop-a', 'raspberry-a', 'season-b', 'Kesä', 'Summer', '2027-07-01', '2027-07-05', '2027-01-01', '2027-01-01')`, sameShop);
    await expectRejected(sql`UPDATE harvest_seasons SET shop_id = 'shop-b' WHERE id = 'assignment-raspberry-a'`, /must reference a (season|product) in the same shop/);
    await expectRejected(sql`UPDATE seasons SET shop_id = 'shop-b' WHERE id = 'season-a'`, /must match the shop of its harvest assignments/);

    const sameProduct = /must reference a harvest assignment of the same shop and product/;
    await expectRejected(sql`UPDATE orders SET reporting_assignment_id = 'assignment-raspberry-a' WHERE id = 'order-legacy'`, sameProduct);
    await expectRejected(sql`UPDATE orders SET reporting_assignment_id = 'assignment-blueberry-b' WHERE id = 'order-legacy'`, sameProduct);
    await expectRejected(sql`UPDATE orders SET product_id = 'raspberry-a', package_id = 'package-raspberry-a' WHERE id = 'order-historical'`, sameProduct);
    await expectRejected(sql`UPDATE orders SET shop_id = 'shop-b' WHERE id = 'order-historical'`, sameProduct);
    await expectRejected(sql`INSERT INTO orders (id, shop_id, public_reference, idempotency_key, product_id, package_id, reporting_assignment_id, product_name_fi, product_name_en,
        package_label_fi, package_label_en, quantity, volume_ml, item_subtotal_cents, fulfillment_date, fulfillment_method, customer_name, locale, created_at, updated_at)
      VALUES ('order-cross-product', 'shop-a', 'REF-cross', 'key-cross', 'blueberry-a', 'package-blueberry-a', 'assignment-raspberry-a', 'Mustikka', 'Blueberry',
        '10 l', '10 l', 1, 10000, 4500, '2027-07-15', 'PICKUP', 'Test Customer', 'fi', '2027-06-01', '2027-06-01')`, sameProduct);
    // Only reporting credit on this harvest: its own days and orders are covered by 0053 below.
    await database.run(sql`UPDATE orders SET reporting_assignment_id = 'assignment-raspberry-a' WHERE id = 'order-old-write'`);
    await expectRejected(sql`UPDATE harvest_seasons SET product_id = 'blueberry-a' WHERE id = 'assignment-raspberry-a'`, /must match orders that report to it/);

    await expect(database.all(sql`SELECT id, shared_season_id FROM harvest_seasons WHERE id IN ('assignment-old-write', 'assignment-blueberry-a') ORDER BY id`)).resolves.toEqual([
      { id: "assignment-blueberry-a", shared_season_id: "season-a" },
      { id: "assignment-old-write", shared_season_id: null },
    ]);
    await expect(database.all(sql`SELECT id, product_id, reporting_assignment_id FROM orders WHERE id IN ('order-legacy', 'order-historical') ORDER BY id`)).resolves.toEqual([
      { id: "order-historical", product_id: "blueberry-a", reporting_assignment_id: "assignment-blueberry-a" },
      { id: "order-legacy", product_id: "blueberry-a", reporting_assignment_id: null },
    ]);
  });

  // #781: the links that decide what is sold, by insert and by update.
  it("rejects days and orders on a harvest of another shop or product", async () => {
    const day = /availability.season_id must reference a harvest of the same shop and product/;
    await expectRejected(insertDay("day-product", "shop-a", "raspberry-a", "assignment-blueberry-a"), day);
    await expectRejected(insertDay("day-shop", "shop-a", "blueberry-a", "assignment-blueberry-b"), day);
    await expectRejected(sql`UPDATE availability SET season_id = 'assignment-raspberry-a' WHERE id = 'row-legacy'`, day);
    await expectRejected(sql`UPDATE availability SET product_id = 'raspberry-a' WHERE id = 'row-seasonal'`, day);
    await expectRejected(sql`UPDATE availability SET shop_id = 'shop-b' WHERE id = 'row-seasonal'`, day);

    const order = /orders.season_id must reference a harvest of the same shop and product/;
    await expectRejected(insertOldOrder("order-product", "shop-a", "raspberry-a", "package-raspberry-a", "assignment-blueberry-a"), order);
    await expectRejected(insertOldOrder("order-shop", "shop-a", "blueberry-a", "package-blueberry-a", "assignment-blueberry-b"), order);
    await expectRejected(sql`UPDATE orders SET season_id = 'assignment-raspberry-a' WHERE id = 'order-legacy'`, order);
    await expectRejected(sql`UPDATE orders SET product_id = 'raspberry-a' WHERE id = 'order-seasonal'`, order);
    await expectRejected(sql`UPDATE orders SET shop_id = 'shop-b' WHERE id = 'order-seasonal'`, order);

    await database.run(insertDay("day-without-harvest", "shop-a", "raspberry-a", null));
    await expect(findHarvestLinkProblems(database)).resolves.toEqual([]);
  });

  it("rejects a harvest of another shop's product, an unknown status and a target that is not positive", async () => {
    const product = /must reference a product in the same shop/;
    await expectRejected(insertOldHarvestSeason("harvest-shop", "shop-a", "blueberry-b", "2027-07-01", "2027-07-05"), product);
    await expectRejected(sql`UPDATE harvest_seasons SET product_id = 'blueberry-b' WHERE id = 'assignment-raspberry-a'`, product);
    const insertHarvest = (status: string, target: number | null) => sql`INSERT INTO harvest_seasons (id, shop_id, product_id, name_fi, name_en, start_date, end_date, status, target_volume_ml, created_at, updated_at)
      VALUES ('harvest-values', 'shop-a', 'raspberry-a', 'Kesä', 'Summer', '2027-10-01', '2027-10-05', ${status}, ${target}, '2027-01-01', '2027-01-01')`;
    await expectRejected(insertHarvest("BOGUS", null), /not a known status/);
    await expectRejected(insertHarvest("ACTIVE", 0), /must be positive/);
    await database.run(insertHarvest("ACTIVE", null));
    await expectRejected(sql`UPDATE harvest_seasons SET status = 'BOGUS' WHERE id = 'harvest-values'`, /not a known status/);
    await expectRejected(sql`UPDATE harvest_seasons SET target_volume_ml = -1 WHERE id = 'harvest-values'`, /must be positive/);
    await database.run(sql`UPDATE harvest_seasons SET target_volume_ml = 1 WHERE id = 'harvest-values'`);
  });

  it("moves a harvest to another product only while no day or order uses it", async () => {
    const inUse = /must match its days and orders/;
    const move = sql`UPDATE harvest_seasons SET product_id = 'blueberry-a' WHERE id = 'harvest-values'`;
    await database.run(insertDay("day-in-use", "shop-a", "raspberry-a", "harvest-values", "2027-10-02"));
    await expectRejected(move, inUse);
    await database.run(insertOldOrder("order-in-use", "shop-a", "raspberry-a", "package-raspberry-a", "harvest-values"));
    await expectRejected(move, inUse);
    await database.run(sql`DELETE FROM availability WHERE id = 'day-in-use'`);
    await expectRejected(move, inUse);
    await database.run(sql`DELETE FROM orders WHERE id = 'order-in-use'`);
    await database.run(move);
    await expectRejected(sql`UPDATE products SET shop_id = 'shop-b' WHERE id = 'blueberry-a'`, /must match the shop of its harvests/);
  });

  it("is a no-op when the full chain runs again", async () => {
    const before = await database.all(sql`SELECT COUNT(*) AS count FROM __drizzle_migrations`);
    await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
    await expect(database.all(sql`SELECT COUNT(*) AS count FROM __drizzle_migrations`)).resolves.toEqual(before);
  });
});
