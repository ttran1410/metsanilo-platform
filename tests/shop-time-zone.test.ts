import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewDate } from "@/app/admin/reviews/review-preview";
import { orderMoment } from "@/app/admin/orders/list/order-presentation";
import { setShopLocation } from "@/app/admin/shared/shop-location";
import { lastSeen } from "@/app/admin/users/user-access";
import { GET as exportAudit } from "@/app/api/admin/audit/export/route";
import { GET as exportOrders } from "@/app/api/admin/orders/export/route";
import { GET as readReport } from "@/app/api/admin/reports/[report]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, orderPayments, orders, packages, products, shops } from "@/db/schema";
import { countAdminTriageOrders, getAdminOrders } from "@/domain/admin-order-actions";
import { findRetentionEligibleCustomers } from "@/domain/customers";
import { getDashboard } from "@/domain/dashboard";
import { getReport } from "@/domain/reports";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { PORI } from "./shop-location-setup";

/*
 * Every date follows `shops.timezone` (#1157). At both moments below it is already 11 July in Helsinki and in UTC, so a rule
 * that still uses one of those gives 11 July twice.
 */
const LOS_ANGELES = "America/Los_Angeles";
const BEFORE_MIDNIGHT = "2026-07-11T06:59:59.000Z"; // 10 July 23.59 in Los Angeles
const AFTER_MIDNIGHT = "2026-07-11T07:00:00.000Z"; // 11 July 00.00 in Los Angeles

const directory = mkdtempSync(join(tmpdir(), "metsanilo-shop-time-zone-"));
let database: Database;
let closeDatabase = () => {};
let session: Request;

function at(instant: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instant));
}

async function openShop(timezone: string) {
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", timezone, active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "product-1", shopId: "shop-main", code: "TEST", slug: "test", nameFi: "Testi", nameEn: "Test", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "product-1", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 1000 });
  session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.com", password: "Disposable-test-password-402!" });
}

const order = (id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert => ({
  id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "product-1", packageId: "package-1", productNameFi: "Testi", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000,
  fulfillmentDate: "2026-07-10", fulfillmentMethod: "PICKUP", customerName: "Customer", mobile: "+358400000000", locale: "fi", status: "CONFIRMED", createdAt: "2026-07-09T12:00:00.000Z", updatedAt: "2026-07-09T12:00:00.000Z", ...values,
});

beforeEach(async () => {
  const url = `file:${join(directory, `case-${crypto.randomUUID()}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  // The old variable must not matter any more.
  process.env.SHOP_TIMEZONE = "Europe/Helsinki";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
});
afterEach(() => {
  vi.useRealTimers();
  setShopLocation(PORI);
  delete process.env.SHOP_TIMEZONE;
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const request = (path: string) => new Request(`http://localhost/api/admin/${path}`, { headers: session.headers });
const fileName = (response: Response) => /filename="(.+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1];
const report = async (query = "") => (await (await readReport(request(`reports/payments?${query}`), { params: Promise.resolve({ report: "payments" }) })).json()).data;

describe("the exports use the shop's date", () => {
  it.each([
    ["Europe/Helsinki", "2026-07-11"],
    [LOS_ANGELES, "2026-07-10"],
  ])("an order made at 21.30 UTC on 10 July, for a shop in %s, is from %s (#740)", async (timezone, day) => {
    await openShop(timezone);
    await database.insert(orders).values(order("late", { createdAt: "2026-07-10T21:30:00.000Z" }));
    at("2026-07-10T21:30:00.000Z");
    const response = await exportOrders(request("orders/export"));
    const [header, row] = (await response.text()).split("\n").map((line) => line.split(","));
    expect(row[header.indexOf("Created At")]).toBe(`"${day}"`);
    expect(fileName(response)).toBe(`metsanilo-orders-${day}.csv`);
  });

  it.each([[BEFORE_MIDNIGHT, "2026-07-10"], [AFTER_MIDNIGHT, "2026-07-11"]])("names the audit log's file at %s with %s", async (now, day) => {
    await openShop(LOS_ANGELES);
    at(now);
    const response = await exportAudit(request("audit/export?format=csv"));
    expect(fileName(response)).toBe(`security-audit-export-${day}.csv`);
  });
});

describe("today changes at midnight in the shop", () => {
  it.each([[BEFORE_MIDNIGHT, "2026-07-10", 0], [AFTER_MIDNIGHT, "2026-07-11", 1]])("at %s it is %s, and %i order is late", async (now, day, late) => {
    await openShop(LOS_ANGELES);
    await database.insert(orders).values(order("for-the-tenth"));
    at(now);
    const context = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
    const dashboard = await getDashboard(database, { canReadOrders: true, canReadPayments: true });
    expect(dashboard.businessDate).toBe(day);
    expect(dashboard.needsAction?.total).toBe(late);
    expect(await countAdminTriageOrders(database, context)).toBe(late);
    const listed = await getAdminOrders(database, context, { list: { q: "", page: 1, pageSize: 25, offset: 0 }, filters: { triage: true } }) as { total: number };
    expect(listed.total).toBe(late);
    expect((await report()).meta).toMatchObject({ from: day, to: day, timezone: LOS_ANGELES });
  });

  it("counts money on the shop's day it was recorded", async () => {
    await openShop(LOS_ANGELES);
    await database.insert(orders).values(order("paid"));
    const payment = (id: string, recordedAt: string, amountCents: number) => ({ id, shopId: "shop-main", orderId: "paid", amountCents, kind: "PAYMENT" as const, method: "CASH" as const, recordedAt, actor: "admin" });
    await database.insert(orderPayments).values([payment("last-of-the-tenth", BEFORE_MIDNIGHT, 100), payment("first-of-the-eleventh", AFTER_MIDNIGHT, 20)]);
    const received = async (day: string) => (await getReport(database, { from: day, to: day })).payments.events.map(({ id }) => id);
    expect(await received("2026-07-10")).toEqual(["last-of-the-tenth"]);
    expect(await received("2026-07-11")).toEqual(["first-of-the-eleventh"]);
  });
});

describe("how long a customer's data is kept", () => {
  it("ends after the shop's day, counted from an order's planned day or the shop's day the profile was added (#1224)", async () => {
    await openShop(LOS_ANGELES);
    const added = (id: string, createdAt: string) => ({ id, shopId: "shop-main", name: id, createdAt, updatedAt: createdAt });
    await database.insert(customers).values([added("ordered-ninth", "2024-07-01T00:00:00.000Z"), added("ordered-tenth", "2024-07-01T00:00:00.000Z"), added("added-tenth", "2024-07-11T06:59:59.000Z"), added("added-eleventh", "2024-07-11T07:00:00.000Z")]);
    await database.insert(orders).values([
      order("a", { customerId: "ordered-ninth", status: "PICKED_UP", fulfillmentDate: "2024-07-09" }),
      order("b", { customerId: "ordered-tenth", status: "PICKED_UP", fulfillmentDate: "2024-07-01" }),
      order("c", { customerId: "ordered-tenth", status: "CANCELLED", fulfillmentDate: "2024-07-10" }),
    ]);
    const due = async (now: string) => (await findRetentionEligibleCustomers(database, new Date(now))).map(({ customerId, dataEnd }) => [customerId, dataEnd.on, dataEnd.because]);
    expect(await due(BEFORE_MIDNIGHT)).toEqual([["ordered-ninth", "2026-07-09", "ORDER"]]);
    expect(await due(AFTER_MIDNIGHT)).toEqual([["ordered-ninth", "2026-07-09", "ORDER"], ["added-tenth", "2026-07-10", "ADDED"], ["ordered-tenth", "2026-07-10", "ORDER"]]);
  });
});

describe("the admin's screens show the shop's clock", () => {
  it("gives times and days in the shop's zone", () => {
    setShopLocation({ ...PORI, timezone: LOS_ANGELES });
    at(AFTER_MIDNIGHT);
    expect(orderMoment(AFTER_MIDNIGHT)).toBe("00.00");
    expect(orderMoment(BEFORE_MIDNIGHT)).toBe("10 Jul, 23.59");
    expect(lastSeen({ lastSeenAt: BEFORE_MIDNIGHT, mustChangePassword: false }, new Date("2026-07-11T12:00:00.000Z"))).toBe("10 Jul");
    expect(reviewDate(BEFORE_MIDNIGHT)).toBe("10 Jul");
  });

  it("leaves out the year by the shop's year", () => {
    setShopLocation({ ...PORI, timezone: LOS_ANGELES });
    at("2027-01-01T07:00:00.000Z"); // still 31 December 2026 in Los Angeles
    expect(reviewDate("2026-12-31T12:00:00.000Z")).toBe("31 Dec");
  });
});
