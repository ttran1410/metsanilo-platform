import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, orderPayments, orders, packages, products, shops } from "@/db/schema";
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

function order(id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert {
  const now = new Date(Date.now() - 5 * 60_000).toISOString();
  return { id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "product-1", packageId: "package-1", productNameFi: "Test", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000, fulfillmentDate: todayInTimezone("Europe/Helsinki"), fulfillmentMethod: "PICKUP", customerName: "Customer", mobile: "0400000000", locale: "fi", status: "CONFIRMED", createdAt: now, updatedAt: now, ...values };
}

async function addCatalog() {
  await database.insert(products).values({ id: "product-1", shopId: "shop-main", code: "TEST", slug: "test", nameFi: "Test", nameEn: "Test", availableFrom: "2026-01-01", availableThrough: "2099-12-31" });
  await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "product-1", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 1000 });
}

function payment(orderId: string, amountCents: number, kind: "PAYMENT" | "REFUND" = "PAYMENT") {
  return { id: `${orderId}-${kind}-${amountCents}`, shopId: "shop-main", orderId, amountCents, kind, method: "CASH" as const, recordedAt: new Date().toISOString(), actor: "admin" };
}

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

describe("Dashboard payments", () => {
  it("sums each order's unpaid balance so an overpayment does not settle another order", async () => {
    await addCatalog();
    await database.insert(orders).values([
      order("overpaid"),
      order("unpaid"),
      order("partly-paid"),
      order("paid"),
      order("unpaid-large", { itemSubtotalCents: 2500, finalTotalCents: 2500 }),
      order("cancelled-unpaid", { status: "CANCELLED" }),
    ]);
    await database.insert(orderPayments).values([
      payment("overpaid", 2000),
      payment("partly-paid", 400),
      payment("paid", 1000),
      payment("paid", 300, "REFUND"),
    ]);

    const { financials } = await getDashboard(database, dashboardOptions);

    // Balances: overpaid 0, unpaid 1,000, partly-paid 600, paid 0 (refunds are not netted from payments), unpaid-large 2,500.
    expect(financials).toMatchObject({ grossBookedCents: 6500, collectedCents: 3400, outstandingCents: 4100 });
  });

  it("reports nothing due when every order is settled", async () => {
    await addCatalog();
    await database.insert(orders).values([order("paid-a"), order("paid-b")]);
    await database.insert(orderPayments).values([payment("paid-a", 1000), payment("paid-b", 1000)]);

    const { financials } = await getDashboard(database, dashboardOptions);

    expect(financials).toMatchObject({ grossBookedCents: 2000, collectedCents: 2000, outstandingCents: 0 });
  });
});
