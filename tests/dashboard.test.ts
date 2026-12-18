import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, products, shops } from "@/db/schema";
import { getDashboard } from "@/domain/dashboard";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-dashboard-test-"));
const dashboardOptions = { actorId: "test-admin", canReadNotifications: false, canReadOrders: false };
const shopValues = { nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" };
let database: Database;
let closeDatabase = () => {};

beforeEach(async () => {
  const url = `file:${join(directory, `case-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([{ id: "shop-main", slug: "main", ...shopValues }, { id: "shop-other", slug: "other", ...shopValues }]);
});
afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function addDays(date: string, days: number) {
  const next = new Date(`${date}T12:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

describe("Dashboard capacity", () => {
  it("totals every availability row for today and the next two days, however many rows exist", async () => {
    const today = todayInTimezone("Europe/Helsinki");
    const productIds = Array.from({ length: 20 }, (_, index) => `product-${index}`);
    await database.insert(products).values([
      ...productIds.map((id) => ({ id, shopId: "shop-main", code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2026-01-01", availableThrough: "2099-12-31" })),
      { id: "product-other", shopId: "shop-other", code: "other", slug: "other", nameFi: "Other", nameEn: "Other", availableFrom: "2026-01-01", availableThrough: "2099-12-31" },
    ]);
    const row = (shopId: string, productId: string, offset: number, capacityMl: number, reservedMl: number) =>
      ({ id: `${productId}-${offset}`, shopId, productId, businessDate: addDays(today, offset), capacityMl, reservedMl, updatedAt: new Date().toISOString() });
    // 60 later-dated rows are inserted first, so an unordered 50-row read would miss the forecast days entirely.
    await database.insert(availability).values(productIds.flatMap((id) => [3, 4, 5].map((offset) => row("shop-main", id, offset, 9000, 9000))));
    await database.insert(availability).values(productIds.flatMap((id, index) => [0, 1, 2].map((offset) => row("shop-main", id, offset, (index + 1) * 1000 + offset * 100, index * 100 + offset * 10))));
    await database.insert(availability).values(row("shop-other", "product-other", 0, 50000, 50000));

    const dashboard = await getDashboard(database, dashboardOptions);

    // Sum over 20 products: capacity = 210,000 + 2,000·offset ml, reserved = 19,000 + 200·offset ml.
    expect(dashboard.volume).toMatchObject({ capacityLitres: 210, reservedLitres: 19, remainingLitres: 191, percentage: 9 });
    expect(dashboard.lookahead.map(({ date, capacityLitres, reservedLitres }) => ({ date, capacityLitres, reservedLitres }))).toEqual([
      { date: today, capacityLitres: 210, reservedLitres: 19 },
      { date: addDays(today, 1), capacityLitres: 212, reservedLitres: 19.2 },
      { date: addDays(today, 2), capacityLitres: 214, reservedLitres: 19.4 },
    ]);
  });
});
