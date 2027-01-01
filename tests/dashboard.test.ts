import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, harvestSeasons, orderCustomerIdentityReviews, orderPayments, orders, packages, products, seasons, shops } from "@/db/schema";
import { getDashboard } from "@/domain/dashboard";
import { getReport, getReportView, reportCsv } from "@/domain/reports";
import type { Permission } from "@/domain/access";
import { GET as getDashboardRoute } from "@/app/api/admin/dashboard/route";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-dashboard-test-"));
const dashboardOptions = { canReadOrders: false, canReadPayments: true };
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
  it("totals every availability row for today and the six days after it, however many rows exist", async () => {
    const today = todayInTimezone("Europe/Helsinki");
    const productIds = Array.from({ length: 20 }, (_, index) => `product-${index}`);
    await database.insert(products).values([
      ...productIds.map((id) => ({ id, shopId: "shop-main", code: id, slug: id, nameFi: id, nameEn: id, availableFrom: "2026-01-01", availableThrough: "2099-12-31" })),
      { id: "product-other", shopId: "shop-other", code: "other", slug: "other", nameFi: "Other", nameEn: "Other", availableFrom: "2026-01-01", availableThrough: "2099-12-31" },
    ]);
    const row = (shopId: string, productId: string, offset: number, capacityMl: number, reservedMl: number) =>
      ({ id: `${productId}-${offset}`, shopId, productId, businessDate: addDays(today, offset), capacityMl, reservedMl, updatedAt: new Date().toISOString() });
    // The last two days are outside the week.
    await database.insert(availability).values(productIds.flatMap((id) => [5, 7, 8].map((offset) => row("shop-main", id, offset, 9000, 9000))));
    await database.insert(availability).values(productIds.flatMap((id, index) => [0, 1, 2].map((offset) => row("shop-main", id, offset, (index + 1) * 1000 + offset * 100, index * 100 + offset * 10))));
    await database.insert(availability).values(row("shop-other", "product-other", 0, 50000, 50000));

    const dashboard = await getDashboard(database, dashboardOptions);

    // Sum over 20 products: capacity = 210,000 + 2,000·offset ml, reserved = 19,000 + 200·offset ml.
    expect(dashboard.volume).toMatchObject({ configuredMl: 210_000, reservedMl: 19_000, remainingMl: 191_000 });
    expect(dashboard.volume!.byProduct).toHaveLength(20);
    expect(dashboard.volume!.byProduct.find(({ productId }) => productId === "product-4")).toEqual({ productId: "product-4", productName: "product-4", configuredMl: 5000, remainingMl: 4600 });
    expect(dashboard.lookahead!.map(({ date, configuredMl, reservedMl }) => [date, configuredMl, reservedMl])).toEqual([
      [today, 210_000, 19_000], [addDays(today, 1), 212_000, 19_200], [addDays(today, 2), 214_000, 19_400],
      [addDays(today, 3), 0, 0], [addDays(today, 4), 0, 0], [addDays(today, 5), 180_000, 180_000], [addDays(today, 6), 0, 0],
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
    const shown = dashboard.lookahead!.find((row) => row.date === date);
    const { configuredMl, reservedMl, remainingMl, rows } = report.capacity;
    if (shown) expect(shown).toEqual({ date, configuredMl, reservedMl, remainingMl });
    if (date === today) expect(dashboard.volume).toMatchObject({ configuredMl, reservedMl, remainingMl });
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
      // Only a handed-over order can have a refund without having been paid too much (#600).
      order("paid", { status: "PICKED_UP" }),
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

    const { financials, funnel, needsAction } = await getDashboard(database, dashboardOptions);
    expect(financials).toMatchObject({ grossBookedCents: 7000, collectedCents: 400, outstandingCents: 6600 });
    expect(funnel!.done).toEqual({ count: 2, volumeMl: 6000 });
    // A no-show still asks for attention.
    expect(needsAction!.items.filter((item) => item.status === "NO_SHOW").map(({ orderId, reason }) => [orderId, reason])).toEqual([["NO_SHOW", "EXCEPTION"]]);
  });

  it("reports nothing due when every order is settled", async () => {
    await addCatalog();
    await database.insert(orders).values([order("paid-a"), order("paid-b")]);
    await database.insert(orderPayments).values([payment("paid-a", 1000), payment("paid-b", 1000)]);

    const { financials } = await getDashboard(database, dashboardOptions);

    expect(financials).toMatchObject({ grossBookedCents: 2000, collectedCents: 2000, outstandingCents: 0 });
  });

  it("counts today's orders that wait for a delivery fee, without cancelled ones", async () => {
    await addCatalog();
    const waiting = { fulfillmentMethod: "DELIVERY" as const, deliveryFeeCents: null, finalTotalCents: null };
    await database.insert(orders).values([
      order("waiting", waiting), order("waiting-too", { ...waiting, status: "NEW" }), order("cancelled", { ...waiting, status: "CANCELLED" }),
      order("tomorrow", { ...waiting, fulfillmentDate: addDays(todayInTimezone("Europe/Helsinki"), 1) }), order("priced"),
    ]);
    expect((await getDashboard(database, dashboardOptions)).financials).toMatchObject({ pendingFeeCount: 2 });
  });
});

describe("Needs you now (#949)", () => {
  const today = todayInTimezone("Europe/Helsinki");
  const tomorrow = addDays(today, 1);
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000 - 5_000).toISOString();
  const address = { fulfillmentMethod: "DELIVERY" as const, streetAddress: "Testikatu 1", postalCode: "28100", city: "Pori", deliveryFeeCents: 500 };
  const list = async (options = dashboardOptions) => (await getDashboard(database, options)).needsAction!;

  it("gives each order one row with its most urgent reason, on any day", async () => {
    await addCatalog();
    await database.insert(orders).values([
      order("exception", { status: "REJECTED" }),
      order("unpaid", { status: "READY", finalTotalCents: 4800, volumeMl: 5000 }),
      order("unpaid-gone", { status: "PICKED_UP", fulfillmentDate: addDays(today, -3) }),
      order("no-fee", { ...address, deliveryFeeCents: null, finalTotalCents: null }),
      order("no-address-or-fee", { ...address, streetAddress: null, deliveryFeeCents: null, finalTotalCents: null }),
      order("just-in", { status: "NEW", createdAt: minutesAgo(0), entryPoint: "CHAT" }),
      order("waiting", { status: "NEW", createdAt: minutesAgo(42), fulfillmentDate: tomorrow, version: 3 }),
      order("unknown-customer", { status: "NEW", createdAt: minutesAgo(60) }),
      order("new-but-late", { status: "NEW", createdAt: minutesAgo(3000), fulfillmentDate: addDays(today, -1) }),
      // Nothing to do.
      order("confirmed"), order("paid", { status: "READY" }), order("archived", { status: "NEW", archived: true }), order("other-shop", { status: "NEW", shopId: "shop-other" }),
    ]);
    await database.insert(orderPayments).values([payment("paid", 1000), payment("unpaid", 800)]);
    await database.insert(orderCustomerIdentityReviews).values({ id: "review", orderId: "unknown-customer", shopId: "shop-main", reason: "AMBIGUOUS_IDENTIFIERS", candidateIdsJson: "[]", createdAt: minutesAgo(60) });

    const { total, items } = await list();
    expect(items.map(({ orderId, reason }) => [orderId, reason])).toEqual([
      ["new-but-late", "OVERDUE"], ["unknown-customer", "IDENTITY_REVIEW"], ["waiting", "NEW"], ["just-in", "NEW"],
      ["no-address-or-fee", "ADDRESS_MISSING"], ["no-fee", "FEE_MISSING"], ["unpaid-gone", "READY_UNPAID"], ["unpaid", "READY_UNPAID"], ["exception", "EXCEPTION"],
    ]);
    expect(total).toBe(9);
    expect(items[2]).toEqual({ orderId: "waiting", publicReference: "waiting", customerName: null, productId: "product-1", productNameEn: "Test", volumeMl: 1000, version: 3, status: "NEW", fulfillmentDate: tomorrow, reason: "NEW", waitingMinutes: 42 });
    expect(items[3]).toMatchObject({ waitingMinutes: 0, fromChat: true });
    expect(items[7]).toMatchObject({ volumeMl: 5000, outstandingCents: 4000 });

    // Staff wrote another way it came in, as the order page then says.
    await database.update(orders).set({ orderSource: "PHONE" }).where(eq(orders.id, "just-in"));
    expect((await list()).items[3]).not.toHaveProperty("fromChat");

    const hidden = await list({ canReadOrders: true, canReadPayments: false });
    expect(hidden.items.map(({ reason }) => reason)).not.toContain("READY_UNPAID");
    expect(JSON.stringify(hidden)).not.toMatch(/cents/i);
    expect(hidden.items.every(({ customerName }) => customerName === "Customer")).toBe(true);
  });

  it("names an order whose customer asks to cancel first, on any day, until staff decide or the berries leave (#1401)", async () => {
    await addCatalog();
    const cancelAskedAt = minutesAgo(5);
    await database.insert(orders).values([
      order("late", { fulfillmentDate: addDays(today, -1) }),
      order("new", { status: "NEW", createdAt: minutesAgo(42) }),
      order("asks-next-week", { fulfillmentDate: addDays(today, 7), cancelAskedAt }),
      order("asks-new", { status: "NEW", createdAt: minutesAgo(42), fulfillmentDate: tomorrow, cancelAskedAt }),
      order("asks-late", { status: "READY", fulfillmentDate: addDays(today, -1), cancelAskedAt }),
      // Too late to cancel, or over: the time stays on the order.
      order("gone", { ...address, status: "OUT_FOR_DELIVERY", finalTotalCents: 0, fulfillmentDate: tomorrow, cancelAskedAt }),
      order("cancelled", { status: "CANCELLED", cancelAskedAt }),
      order("asks-archived", { archived: true, cancelAskedAt }),
      order("asks-elsewhere", { shopId: "shop-other", cancelAskedAt }),
    ]);
    const { total, items } = await list();
    expect(items.map(({ orderId, reason }) => [orderId, reason])).toEqual([
      ["asks-late", "CANCEL_REQUEST"], ["asks-new", "CANCEL_REQUEST"], ["asks-next-week", "CANCEL_REQUEST"], ["late", "OVERDUE"], ["new", "NEW"],
    ]);
    expect(total).toBe(5);
  });

  it("counts every order but lists at most 50", async () => {
    await addCatalog();
    await database.insert(orders).values(Array.from({ length: 52 }, (_, index) => order(`new-${index}`, { status: "NEW" })));
    const { total, items } = await list();
    expect([total, items.length]).toEqual([52, 50]);
  });

  it("keeps the other parts when one cannot be read, and logs no database text", async () => {
    await addCatalog();
    await database.insert(orders).values(order("new", { status: "NEW" }));
    await database.run(sql`drop table availability`);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const dashboard = await getDashboard(database, dashboardOptions);
    expect(dashboard).toMatchObject({ volume: null, lookahead: null, needsAction: { total: 1 }, funnel: { intake: { count: 1 } } });
    expect(log.mock.calls).toEqual([["Dashboard part failed", { part: "stock", errorType: expect.any(String) }]]);
    log.mockRestore();
  });
});

describe("GET /api/admin/dashboard", () => {
  it("needs a session and dashboard.read, and gives amounts only with payment access (#455)", async () => {
    resetDatabaseForTests();
    await addCatalog();
    await database.insert(orders).values([order("ready-unpaid", { status: "READY" }), order("picked-up", { status: "PICKED_UP" })]);
    await database.insert(orderPayments).values(payment("picked-up", 1000));
    expect((await getDashboardRoute(new Request("http://localhost/api/admin/dashboard"))).status).toBe(401);

    const load = async (viewer: string, revoked: Permission[]) => {
      await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `dash-${viewer}@example.com`, password: "Staff!pass123", role: "STAFF", id: `dash-${viewer}` });
      for (const permission of revoked) await setTestPermission(database, { userId: `dash-${viewer}`, permission, granted: false });
      // Permission changes end the user's sessions, so sign in afterwards.
      const cookie = (await authenticatedTestRequest(database, `dash-${viewer}@example.com`, "Staff!pass123")).headers.get("cookie")!;
      return getDashboardRoute(new Request("http://localhost/api/admin/dashboard", { headers: { cookie } }));
    };

    const staff = (await (await load("staff", [])).json()).data;
    expect(staff.financials).toEqual({ grossBookedCents: 2000, collectedCents: 1000, outstandingCents: 1000, pendingFeeCount: 0 });
    expect(staff.needsAction).toMatchObject({ total: 1, items: [{ reason: "READY_UNPAID", outstandingCents: 1000, customerName: "Customer" }] });

    const none = (await (await load("none", ["orders.payment.read", "orders.payment.write"])).json()).data;
    expect(none).not.toHaveProperty("financials");
    expect(none).toMatchObject({ needsAction: { total: 0, items: [] }, funnel: { ready: { count: 1 } } });

    const refused = await load("refused", ["dashboard.read"]);
    expect(refused.status).toBe(403);
    expect(await refused.json()).not.toHaveProperty("data");
  });
});
