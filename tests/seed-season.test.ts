import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, harvestSeasons, seasons } from "@/db/schema";
import { submitOrder } from "@/domain/orders";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-seed-season-"));
let database: Database;
let testNumber = 0;

beforeEach(async () => {
  testNumber += 1;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, `${testNumber}.db`)}`;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  database = createDatabaseConnection(process.env.TURSO_DATABASE_URL).database;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
});
afterEach(() => {
  delete process.env.SHARED_SEASONS_ENFORCED;
  resetEnvForTests();
});

const seed = (values: Record<string, string> = {}) => spawnSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/seed.ts"], {
  encoding: "utf8",
  env: {
    ...process.env, NODE_ENV: "test", RELEASE_PREFLIGHT: "", BETTER_AUTH_URL: "http://localhost:3000", BETTER_AUTH_SECRET: "synthetic-signing-secret-of-at-least-32-characters",
    BOOTSTRAP_ADMIN_EMAIL: "admin@example.com", BOOTSTRAP_ADMIN_PASSWORD: "Synthetic-pass1!", SHOP_NAME_FI: "Kauppa", SHOP_NAME_EN: "Shop",
    PICKUP_NAME_FI: "Nouto", PICKUP_NAME_EN: "Pickup", PICKUP_ADDRESS: "Tie 1", PICKUP_INSTRUCTIONS_FI: "x", PICKUP_INSTRUCTIONS_EN: "x",
    SEED_PRODUCT_CODE: "BLUE", SEED_PRODUCT_NAME_FI: "Mustikka", SEED_PRODUCT_NAME_EN: "Blueberry", SEED_PACKAGE_LABEL_FI: "5 l", SEED_PACKAGE_LABEL_EN: "5 l", SEED_PACKAGE_ML: "5000", SEED_PACKAGE_PRICE_CENTS: "2500",
    SEED_AVAILABLE_FROM: "2099-07-01", SEED_AVAILABLE_THROUGH: "2099-07-03", SEED_DAILY_CAPACITY_ML: "20000", ...values,
  },
});

it("seeds a new shop that sells with the switch off and on, and leaves its days alone on a reseed", { timeout: 60_000 }, async () => {
  expect(seed().stderr).toBe("");
  for (const [index, enforced] of ["false", "true"].entries()) {
    process.env.SHARED_SEASONS_ENFORCED = enforced;
    resetEnvForTests();
    await submitOrder(database, { locale: "fi", productId: "product-blue", packageId: "package-blue", quantity: 1, fulfillmentDate: "2099-07-02", fulfillmentMethod: "PICKUP", customerName: "Test Customer", mobile: `+35840123456${index}`, idempotencyKey: `seed-idempotency-key-${index}` });
  }
  const before = await database.select().from(availability);
  expect(before.map((row) => [row.seasonId, row.reservedMl])).toEqual([["harvest-blue", 0], ["harvest-blue", 10000], ["harvest-blue", 0]]);

  expect(seed({ SEED_ALLOW_EXISTING: "true", SEED_AVAILABLE_THROUGH: "2099-07-05" }).status).toBe(0);
  expect(await database.select().from(availability)).toEqual(before);
});

it("adds no harvest over the days of a product seeded before seasons", { timeout: 60_000 }, async () => {
  expect(seed().status).toBe(0);
  await database.update(availability).set({ seasonId: null });
  await database.delete(harvestSeasons);
  await database.delete(seasons);
  expect(seed({ SEED_ALLOW_EXISTING: "true", SEED_AVAILABLE_THROUGH: "2099-07-04" }).status).toBe(0);
  expect(await database.select().from(harvestSeasons)).toEqual([]);
  expect((await database.select().from(availability)).map((row) => row.seasonId)).toEqual([null, null, null, null]);
});
