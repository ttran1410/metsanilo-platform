import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orderPayments, orders, packages, products, seasons, shops } from "@/db/schema";
import { getDashboard } from "@/domain/dashboard";
import { getReport, getReportView, reportCsv } from "@/domain/reports";
import { setUserPermission } from "@/domain/access";
import { GET as getDashboardRoute } from "@/app/api/admin/dashboard/route";
import { authenticatedTestRequest, provisionAuthenticatedTestUser } from "./auth-fixture";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-dashboard-test-"));
const dashboardOptions = { actorId: "test-admin", canReadNotifications: false, canReadOrders: false, canReadPayments: true, canReadSales: true };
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

describe("stock on days with an old row and a harvest row (#755)", () => {
  const today = todayInTimezone("Europe/Helsinki");
  const stamp = new Date().toISOString();
  const enforce = (on: boolean) => { process.env.SHARED_SEASONS_ENFORCED = String(on); resetEnvForTests(); };
  afterEach(() => { delete process.env.SHARED_SEASONS_ENFORCED; resetEnvForTests(); });
  const day = (id: string, seasonId: string | null, capacityMl: number, reservedMl: number, values: Partial<typeof availability.$inferInsert> = {}) =>
    ({ id, shopId: "shop-main", productId: "product-1", seasonId, businessDate: today, capacityMl, reservedMl, updatedAt: stamp, ...values });
  const closed = { acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Season cutover" };

  /** Configured, reserved and remaining litres of one day in the report, checked against its CSV and the dashboard. */
  async function stock(date = today) {
    const dashboard = await getDashboard(database, dashboardOptions);
    const report = await getReport(database, { from: date, to: date });
    const shown = dashboard.lookahead.find((row) => row.date === date);
    const { configuredMl, reservedMl, remainingMl, utilizationPercent, rows } = report.capacity;
    if (shown) expect([shown.capacityLitres * 1000, shown.reservedLitres * 1000, shown.remainingLitres * 1000, shown.percentage]).toEqual([configuredMl, reservedMl, remainingMl, utilizationPercent]);
    if (date === today) expect(dashboard.volume).toMatchObject({ capacityLitres: configuredMl / 1000, reservedLitres: reservedMl / 1000, remainingLitres: remainingMl / 1000 });
    expect(new Set(rows.map((row) => row.productId)).size).toBe(rows.length);
    expect(reportCsv(report, "capacity").split("\n")).toHaveLength(rows.length + 1);
    return [configuredMl / 1000, reservedMl / 1000, remainingMl / 1000];
  }

  beforeEach(async () => {
    await addCatalog();
    await database.insert(seasons).values({ id: "season", shopId: "shop-main", nameFi: "Kausi", nameEn: "Season", startDate: "2026-01-01", endDate: "2099-12-31", status: "ACTIVE", createdAt: stamp, updatedAt: stamp });
    await database.insert(harvestSeasons).values({ id: "harvest", shopId: "shop-main", productId: "product-1", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: addDays(today, -5), endDate: addDays(today, 5), status: "ACTIVE", createdAt: stamp, updatedAt: stamp });
  });

  it.each([true, false])("counts the closed row's commitments but only the harvest's litres as sellable (switch on: %s)", async (on) => {
    enforce(on);
    await database.insert(availability).values([day("old", null, 100_000, 30_000, closed), day("new", "harvest", 70_000, 0)]);
    const before = await database.select().from(availability);
    expect(await stock()).toEqual([100, 30, 70]);
    expect((await getReport(database, { from: today, to: today, sharedSeasonId: "season" })).capacity).toMatchObject({ configuredMl: 70_000, reservedMl: 0, remainingMl: 70_000 });
    expect(await database.select().from(availability)).toEqual(before);

    await database.update(availability).set({ reservedMl: 10_000 }).where(eq(availability.id, "new"));
    expect(await stock()).toEqual([100, 40, 60]);
    // An old row left open is never on sale next to a harvest either.
    await database.update(availability).set({ acceptsOrders: true, manualSoldOut: false }).where(eq(availability.id, "old"));
    expect(await stock()).toEqual([100, 40, 60]);

    for (const status of ["PAUSED", "ACTIVE"] as const) {
      await database.update(seasons).set({ status });
      expect((await stock())[2]).toBe(status === "ACTIVE" ? 60 : 0);
    }
    await database.update(availability).set({ manualSoldOut: true }).where(eq(availability.id, "new"));
    expect(await stock()).toEqual([100, 40, 0]);
    await database.update(availability).set({ manualSoldOut: false }).where(eq(availability.id, "new"));
    // Only the switch makes archiving stop sales.
    await database.update(harvestSeasons).set({ archivedAt: stamp });
    expect((await stock())[2]).toBe(on ? 0 : 60);
  });

  it("sells an old row only where no harvest covers the date, and only before the switch", async () => {
    await database.insert(availability).values([
      day("covered", null, 50_000, 5_000),
      day("alone", null, 40_000, 10_000, { businessDate: addDays(today, 6) }),
      day("alone-closed", null, 40_000, 0, { businessDate: addDays(today, 7), ...closed }),
    ]);
    expect(await stock()).toEqual([50, 5, 0]);
    expect(await stock(addDays(today, 6))).toEqual([40, 10, 30]);
    expect(await stock(addDays(today, 7))).toEqual([40, 0, 0]);
    enforce(true);
    expect(await stock(addDays(today, 6))).toEqual([40, 10, 0]);
  });

  it("keeps products apart, and keeps what past days left unsold after the harvest has closed", async () => {
    enforce(true);
    const yesterday = addDays(today, -1);
    await database.insert(products).values({ id: "product-2", shopId: "shop-main", code: "TWO", slug: "two", nameFi: "Two", nameEn: "Two", availableFrom: "2026-01-01", availableThrough: "2099-12-31" });
    await database.insert(harvestSeasons).values({ id: "second", shopId: "shop-main", productId: "product-2", sharedSeasonId: "season", nameFi: "Sato", nameEn: "Harvest", startDate: today, endDate: today, status: "ACTIVE", createdAt: stamp, updatedAt: stamp });
    await database.insert(availability).values([
      day("old", null, 100_000, 30_000, closed), day("new", "harvest", 70_000, 0), day("two", "second", 20_000, 5_000, { productId: "product-2" }),
      day("old-past", null, 100_000, 30_000, { businessDate: yesterday, ...closed }), day("new-past", "harvest", 70_000, 45_000, { businessDate: yesterday }),
    ]);
    expect(await stock()).toEqual([120, 35, 85]);
    await database.update(harvestSeasons).set({ status: "COMPLETED" }).where(eq(harvestSeasons.id, "harvest"));
    expect(await stock()).toEqual([120, 35, 15]);
    expect(await stock(yesterday)).toEqual([100, 75, 25]);
    expect(await getReportView(database, "capacity", { from: today, to: today })).toMatchObject({ comparison: { capacityUtilizationPercent: 75 } });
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

    // Balances: overpaid 0, unpaid 1,000, partly-paid 600, paid 0 (a refund does not reopen a balance), unpaid-large 2,500.
    expect(financials).toMatchObject({ grossBookedCents: 6200, collectedCents: 3100, outstandingCents: 4100 });
  });

  it("leaves out orders that will not be handed over, no-shows included (#814)", async () => {
    await addCatalog();
    // A different size per order, so a wrongly counted one shows in every total.
    const sized = (status: string, step: number, values: Partial<typeof orders.$inferInsert> = {}) =>
      order(status, { status: status as typeof orders.$inferInsert["status"], volumeMl: 1000 * 2 ** step, itemSubtotalCents: 1000 * 2 ** step, finalTotalCents: 1000 * 2 ** step, ...values });
    await database.insert(orders).values([
      sized("CONFIRMED", 0), sized("PICKED_UP", 1), sized("DELIVERED", 2, { fulfillmentMethod: "DELIVERY" }),
      sized("NO_SHOW", 3), { ...sized("NO_SHOW", 4), id: "no-show-delivery", publicReference: "no-show-delivery", idempotencyKey: "no-show-delivery", fulfillmentMethod: "DELIVERY" as const, archived: true },
      sized("CANCELLED", 5), sized("CANCELLED_BY_CUSTOMER", 6), sized("CUSTOMER_DECLINED", 7), sized("REJECTED", 8),
    ]);
    await database.insert(orderPayments).values([payment("CONFIRMED", 400), payment("NO_SHOW", 8000)]);

    const { volume, financials, funnel, attention } = await getDashboard(database, dashboardOptions);
    expect(volume).toMatchObject({ pickupVolumeLitres: 3, deliveryVolumeLitres: 4 });
    expect(financials).toMatchObject({ grossBookedCents: 7000, collectedCents: 400, outstandingCents: 6600, fulfilledLitres: 6 });
    expect(funnel.done).toEqual({ count: 2, volumeLitres: 6 });
    // A no-show still asks for attention.
    expect(attention.filter((item) => item.status === "NO_SHOW").map((item) => item.orderId)).toEqual(["NO_SHOW"]);
    expect(await getDashboard(database, { ...dashboardOptions, canReadPayments: false })).toMatchObject({ volume: { pickupVolumeLitres: 3, deliveryVolumeLitres: 4 } });
  });

  it("reports nothing due when every order is settled", async () => {
    await addCatalog();
    await database.insert(orders).values([order("paid-a"), order("paid-b")]);
    await database.insert(orderPayments).values([payment("paid-a", 1000), payment("paid-b", 1000)]);

    const { financials } = await getDashboard(database, dashboardOptions);

    expect(financials).toMatchObject({ grossBookedCents: 2000, collectedCents: 2000, outstandingCents: 0 });
  });

  it("returns recognized sales only with reports.sales.read, and payment figures and unpaid attention only with payment access (#455)", async () => {
    resetDatabaseForTests();
    await addCatalog();
    await database.insert(orders).values([order("ready-unpaid", { status: "READY" }), order("picked-up", { status: "PICKED_UP" })]);
    await database.insert(orderPayments).values(payment("picked-up", 1000));
    const adminRequest = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "dash-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    const viewers = { staff: [], sales: [["reports.sales.read", true]], none: [["orders.payment.read", false], ["orders.payment.write", false]] } as const;
    const dashboards: Record<string, { financials: Record<string, unknown>; attention: Array<{ code: string }>; attentionCount: number }> = {};
    for (const [viewer, overrides] of Object.entries(viewers)) {
      await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `dash-${viewer}@example.com`, password: "Staff!pass123", role: "STAFF", id: `dash-${viewer}` });
      for (const [permission, granted] of overrides) await setUserPermission(database, adminRequest, { userId: `dash-${viewer}`, permission, granted });
      // Permission changes end the user's sessions, so sign in afterwards.
      const cookie = (await authenticatedTestRequest(database, `dash-${viewer}@example.com`, "Staff!pass123")).headers.get("cookie")!;
      const response = await getDashboardRoute(new Request("http://localhost/api/admin/dashboard", { headers: { cookie } }));
      expect(response.status).toBe(200);
      dashboards[viewer] = (await response.json()).data;
    }
    const payments = { grossBookedCents: 2000, collectedCents: 1000, outstandingCents: 1000, collectedPercentage: 50 };

    // STAFF by default: today's payments, but not recognized sales.
    expect(dashboards.staff.financials).toMatchObject(payments);
    expect(dashboards.staff.financials).not.toHaveProperty("fulfilledSalesCents");
    expect(dashboards.staff.attention.map((item) => item.code)).toEqual(["PAYMENT_DUE"]);
    expect(dashboards.sales.financials).toMatchObject({ ...payments, fulfilledSalesCents: 1000, fulfilledLitres: 1 });
    // Without payment access: neither money figure, and no unpaid-balance attention item.
    for (const field of [...Object.keys(payments), "fulfilledSalesCents"]) expect(dashboards.none.financials).not.toHaveProperty(field);
    expect(dashboards.none.financials).toMatchObject({ fulfilledLitres: 1 });
    expect(dashboards.none).toMatchObject({ attention: [], attentionCount: 0 });
  });
});
