import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, customers, orderPayments, orders, orderSources, packages, products, shops, userPermissions } from "@/db/schema";
import { getReport, reportCsv } from "@/domain/reports";
import { ORDER_STATUSES } from "@/domain/order-transitions";
import { resetEnvForTests } from "@/lib/env";
import { formatDateInTimezone, todayInTimezone } from "@/lib/format";
import { GET as getReportRoute } from "@/app/api/admin/reports/[report]/route";
import { GET as getReportFilters } from "@/app/api/admin/reports/filters/route";
import { GET as getCatalogProducts } from "@/app/api/admin/products/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";
import { reportOrdersHref } from "@/app/admin/reports/report-model";
import { ORDERS_ADDRESS, ordersQuery, resolveOrders } from "@/app/admin/orders/list/orders-url-state";
import { parseAdminListAddress } from "@/app/admin/shared/use-admin-list";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-reports-"));
let database: Database;
let closeDatabase = () => {};

beforeEach(async () => {
  const url = `file:${join(directory, `case-${Date.now()}-${Math.random().toString(36).slice(2)}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "product-1", shopId: "shop-main", code: "TEST", slug: "test", nameFi: "Testi", nameEn: "Test", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "product-1", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 1000 });
});

afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function order(id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert {
  const now = "2026-08-01T08:00:00.000Z";
  return { id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "product-1", packageId: "package-1", productNameFi: "Testi", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000, fulfillmentDate: "2026-08-03", fulfillmentMethod: "PICKUP", customerName: "Customer", mobile: "0400000000", locale: "fi", status: "NEW", createdAt: now, updatedAt: now, ...values };
}

const period = { from: "2026-08-01", to: "2026-08-07" };

describe("report query validation", () => {
  let cookie: string;
  beforeEach(async () => {
    const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.com", password: "Disposable-test-password-402!" });
    cookie = session.headers.get("cookie")!;
  });

  function get(query: string, report = "sales") {
    return getReportRoute(new Request(`http://localhost/api/admin/reports/${report}?${query}`, { headers: { cookie } }), { params: Promise.resolve({ report }) });
  }

  it.each([
    ["from=invalid&to=2026-08-07", "from"],
    ["from=2026-99-99&to=2026-99-99", "from"],
    ["from=2026-02-29&to=2026-03-01", "from"],
    ["from=2026-08-01&to=2026-08-32", "to"],
    ["from=2026-08-01&to=2026-08-07&method=COURIER", "method"],
    ["from=2026-08-01&to=2026-08-07&groupBy=year", "groupBy"],
    ["from=2026-08-01&to=2026-08-07&source=website;drop", "source"],
    ["from=2026-08-01&to=2026-08-07&outcome=LOST", "outcome"],
    ["from=2026-08-01&to=2026-08-07&format=xlsx", "format"],
    ["from=2026-08-07&to=2026-08-01", "to"],
  ])("rejects %s with a 422 field error on %s", async (query, field) => {
    const response = await get(query);
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(body.fieldErrors).toHaveProperty(field);
  });

  it("accepts a leap day and supported filters, and compares against the preceding period", async () => {
    const response = await get("from=2028-02-28&to=2028-02-29&method=PICKUP&source=WEBSITE&outcome=PICKED_UP&groupBy=week&productId=");
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.meta).toMatchObject({ from: "2028-02-28", to: "2028-02-29", groupBy: "week" });
    expect(data.comparison).toMatchObject({ from: "2028-02-26", to: "2028-02-27" });
  });

  it("defaults missing dates to today in the shop timezone", async () => {
    const response = await get("");
    expect(response.status).toBe(200);
    const today = todayInTimezone("Europe/Helsinki");
    expect((await response.json()).data.meta).toMatchObject({ from: today, to: today, groupBy: "day" });
  });
});

describe("report filter options", () => {
  async function signIn(...permissions: string[]) {
    const session = await provisionAuthenticatedTestUser(database, { id: "reader", shopId: "shop-main", role: "CONTENT_CREATOR", email: "reader@example.com", password: "Disposable-test-password-405!" });
    // CONTENT_CREATOR reads the catalog by default (#603); revoke it so the reader has reports only.
    await database.insert(userPermissions).values([
      ...permissions.map((permission) => ({ id: permission, shopId: "shop-main", userId: "reader", permission, granted: true, updatedAt: new Date().toISOString() })),
      { id: "no-catalog", shopId: "shop-main", userId: "reader", permission: "catalog.product.read", granted: false, updatedAt: new Date().toISOString() },
    ]);
    return session.headers.get("cookie")!;
  }
  const request = (path: string, cookie: string) => new Request(`http://localhost${path}`, { headers: { cookie } });

  beforeEach(async () => {
    await database.insert(products).values({ id: "product-2", shopId: "shop-main", code: "OLD", slug: "old", nameFi: "Vanha", nameEn: "Retired berry", active: false, availableFrom: "2025-01-01", availableThrough: "2025-12-31" });
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    await database.insert(products).values({ id: "other-product", shopId: "shop-other", code: "OTHER", slug: "other", nameFi: "Muu", nameEn: "Other shop berry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  });

  it.each(["reports.sales.read", "reports.capacity.read", "reports.payments.read", "reports.customers.read"])("lists this shop's products to a reader with only %s", async (permission) => {
    const cookie = await signIn(permission);

    // The catalog stays closed to report-only readers.
    expect((await getCatalogProducts(request("/api/admin/products", cookie))).status).toBe(403);
    const response = await getReportFilters(request("/api/admin/reports/filters", cookie));

    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.products).toEqual([{ id: "product-2", nameEn: "Retired berry", color: null }, { id: "product-1", nameEn: "Test", color: null }]);
  });

  it("lists the shop's own order sources, so Facebook orders can be found (#739)", async () => {
    const cookie = await signIn("reports.sales.read");
    const sources = async () => (await (await getReportFilters(request("/api/admin/reports/filters", cookie))).json()).data.sources;
    // Without its own list the shop has the defaults, and a source only old orders carry comes last.
    await database.insert(orders).values([order("facebook", { orderSource: "FACEBOOK", status: "PICKED_UP" }), order("old", { orderSource: "MARKET", status: "PICKED_UP" })]);
    expect(await sources()).toEqual([
      { key: "WEBSITE", label: "Website" }, { key: "SMS", label: "SMS" }, { key: "WHATSAPP", label: "WhatsApp" },
      { key: "FACEBOOK", label: "Facebook message" }, { key: "PHONE", label: "Phone" }, { key: "OTHER", label: "Other" }, { key: "MARKET", label: "MARKET" },
    ]);

    const now = "2026-08-01T08:00:00.000Z";
    const source = (shopId: string, key: string, labelEn: string, sortOrder: number, active = true) => ({ id: `${shopId}-${key}`, shopId, key, labelFi: labelEn, labelEn, active, sortOrder, createdAt: now, updatedAt: now });
    await database.insert(orderSources).values([source("shop-main", "MARKET", "Market stall", 1), source("shop-main", "WEBSITE", "Our site", 0, false), source("shop-other", "RADIO", "Radio", 0)]);
    expect(await sources()).toEqual([{ key: "WEBSITE", label: "Our site" }, { key: "MARKET", label: "Market stall" }, { key: "FACEBOOK", label: "Facebook message" }]);

    const report = await getReportRoute(request("/api/admin/reports/sales?from=2026-08-01&to=2026-08-07&source=FACEBOOK", cookie), { params: Promise.resolve({ report: "sales" }) });
    expect((await report.json()).data.sales.fulfilledOrders).toBe(1);
  });

  it("refuses readers without a report permission", async () => {
    const cookie = await signIn();

    const response = await getReportFilters(request("/api/admin/reports/filters", cookie));

    expect(response.status).toBe(403);
  });
});

describe("report drill-down links", () => {
  const ordersAsked = (query: string) => Object.fromEntries(new URLSearchParams(ordersQuery(resolveOrders(parseAdminListAddress(new URLSearchParams(query), ORDERS_ADDRESS), true))));

  it("carries the applied filters and the fulfilled basis into Orders", () => {
    const href = reportOrdersHref("from=2026-08-01&to=2026-08-07&groupBy=week&productId=product-1&method=DELIVERY&source=WHATSAPP");
    const [path, query] = href.split("?");

    expect(path).toBe("/admin/orders");
    expect(ordersAsked(query)).toEqual({
      from: "2026-08-01", to: "2026-08-07", productId: "product-1", fulfillmentMethod: "DELIVERY", source: "WHATSAPP", status: "FULFILLED", sort: "fulfillment", direction: "desc",
    });
  });

  it("opens a season report's orders by season, without dates", () => {
    const query = new URLSearchParams(reportOrdersHref("sharedSeasonId=s1&groupBy=day&productId=product-1").split("?")[1]);

    expect(Object.fromEntries(query)).toEqual({ view: "ALL", sharedSeasonId: "s1", productId: "product-1", status: "FULFILLED", archive: "ALL" });
  });

  it("leaves unset report filters open in Orders", () => {
    const query = reportOrdersHref("from=2026-08-01&to=2026-08-07&groupBy=day").split("?")[1];

    expect(ordersAsked(query)).toEqual({ from: "2026-08-01", to: "2026-08-07", status: "FULFILLED", sort: "fulfillment", direction: "desc" });
  });
});

describe("payments by dates", () => {
  // The shop's day is three hours ahead of UTC in August.
  it("count on the shop day the money was recorded, whatever day the order is for (#929)", async () => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    await database.insert(orders).values([
      order("for-the-day"), order("for-later", { fulfillmentDate: "2026-08-20", fulfillmentMethod: "DELIVERY" }), order("long-gone", { fulfillmentDate: "2026-07-01", status: "PICKED_UP" }), order("elsewhere", { shopId: "shop-other" }),
    ]);
    const money = (id: string, orderId: string, amountCents: number, recordedAt: string, values: Partial<typeof orderPayments.$inferInsert> = {}) => ({ id, shopId: "shop-main", orderId, amountCents, method: "CASH" as const, recordedAt, actor: "admin", ...values });
    await database.insert(orderPayments).values([
      money("day-before", "for-the-day", 1, "2026-08-02T20:59:59.999Z"),
      money("first", "for-later", 10, "2026-08-02T21:00:00.000Z"),
      money("card", "for-later", 100, "2026-08-03T10:00:00.000Z", { method: "CARD" }),
      money("refund", "long-gone", 4, "2026-08-03T11:00:00.000Z", { kind: "REFUND" }),
      money("last", "for-the-day", 1000, "2026-08-03T20:59:59.999Z"),
      money("day-after", "for-the-day", 10000, "2026-08-03T21:00:00.000Z"),
      money("other-shop", "elsewhere", 100000, "2026-08-03T10:00:00.000Z", { shopId: "shop-other" }),
    ]);
    const day = { from: "2026-08-03", to: "2026-08-03" };

    const { payments, sales } = await getReport(database, day);
    expect(payments).toMatchObject({ recordedPaymentsCents: 1110, refundsCents: 4, netCashCents: 1106, refundCount: 1 });
    expect(payments.byMethod).toEqual([{ method: "CASH", paymentsCents: 1010, refundsCents: 4 }, { method: "CARD", paymentsCents: 100, refundsCents: 0 }]);
    expect(payments.events.map(({ id, orderReference }) => [id, orderReference])).toEqual([["last", "for-the-day"], ["refund", "long-gone"], ["card", "for-later"], ["first", "for-later"]]);
    // Sales keep the day of the order.
    expect(sales.fulfilledOrders).toBe(0);
    expect((await getReport(database, { ...day, method: "DELIVERY" })).payments.recordedPaymentsCents).toBe(110);
  });
});

describe("capacity records", () => {
  it("returns every record ordered by date then product, matching totals and CSV", async () => {
    await database.insert(products).values({ id: "product-2", shopId: "shop-main", code: "APPLE", slug: "apple", nameFi: "Omena", nameEn: "Apple", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
    const dates = Array.from({ length: 31 }, (_, index) => `2026-08-${String(index + 1).padStart(2, "0")}`);
    // Insert newest first and "Test" before "Apple" so storage order differs from the expected order.
    const rows = dates.reverse().flatMap((date, index) => ["product-1", "product-2"].map((productId) => ({ id: `${productId}-${date}`, shopId: "shop-main", productId, businessDate: date, capacityMl: 10000, reservedMl: index * 100, updatedAt: "2026-08-01T00:00:00.000Z" })));
    await database.insert(availability).values(rows);

    const report = await getReport(database, { from: "2026-08-01", to: "2026-08-31" });

    expect(report.capacity.rows).toHaveLength(62);
    expect(report.capacity.rows.slice(0, 3).map((row) => [row.date, row.productName])).toEqual([["2026-08-01", "Apple"], ["2026-08-01", "Test"], ["2026-08-02", "Apple"]]);
    expect(report.capacity.rows.at(-1)).toMatchObject({ date: "2026-08-31", productName: "Test" });
    expect(report.capacity.reservedMl).toBe(report.capacity.rows.reduce((sum, row) => sum + row.reservedMl, 0));
    expect(reportCsv(report, "capacity").split("\n")).toHaveLength(63);
  });
});

describe("payment event dates", () => {
  it.each([
    // 22:30 UTC is already the next day in Helsinki summer time (UTC+3).
    ["2026-08-01T22:30:00.000Z", "02/08/2026", "01/08/2026"],
    // The last night of summer time: 21:30 UTC is 00:30 in Helsinki.
    ["2026-10-24T21:30:00.000Z", "25/10/2026", "24/10/2026"],
    // After summer time ends (UTC+2), 21:30 UTC is 23:30, still the same day.
    ["2026-10-25T21:30:00.000Z", "25/10/2026", "25/10/2026"],
    // Summer time starts on 29 March: 22:00 UTC is 01:00 the next day.
    ["2026-03-29T22:00:00.000Z", "30/03/2026", "29/03/2026"],
  ])("shows %s as %s in the report timezone, whatever the viewer's timezone", (recordedAt, helsinki, utc) => {
    expect(formatDateInTimezone(recordedAt, "Europe/Helsinki")).toBe(helsinki);
    expect(formatDateInTimezone(recordedAt, "UTC")).toBe(utc);
  });
});

describe("report authorization", () => {
  const reports = {
    sales: "reports.sales.read",
    capacity: "reports.capacity.read",
    payments: "reports.payments.read",
    customers: "reports.customers.read",
  } as const;
  const comparisonFields = {
    sales: ["from", "to", "fulfilledSalesCents", "fulfilledLitresMl", "fulfilledOrders"],
    capacity: ["from", "to", "capacityUtilizationPercent"],
    payments: undefined,
    customers: undefined,
  };

  async function signInWith(permission: string) {
    const session = await provisionAuthenticatedTestUser(database, { id: "reader", shopId: "shop-main", role: "CONTENT_CREATOR", email: "reader@example.com", password: "Disposable-test-password-401!" });
    await database.insert(userPermissions).values({ id: permission, shopId: "shop-main", userId: "reader", permission, granted: true, updatedAt: new Date().toISOString() });
    return session.headers.get("cookie")!;
  }

  function get(report: string, cookie: string, query = "from=2026-08-01&to=2026-08-07") {
    return getReportRoute(new Request(`http://localhost/api/admin/reports/${report}?${query}`, { headers: { cookie } }), { params: Promise.resolve({ report }) });
  }

  beforeEach(async () => {
    await database.insert(orders).values([order("o1", { status: "PICKED_UP" }), order("o2", { status: "PICKED_UP", fulfillmentDate: "2026-07-28" })]);
    await database.insert(orderPayments).values({ id: "p1", shopId: "shop-main", orderId: "o1", amountCents: 1000, method: "CASH", recordedAt: "2026-08-03T10:00:00.000Z", actor: "admin" });
    await database.insert(availability).values({ id: "a1", shopId: "shop-main", productId: "product-1", businessDate: "2026-08-03", capacityMl: 10000, reservedMl: 1000, updatedAt: "2026-08-01T00:00:00.000Z" });
  });

  // And nothing of a report that they cannot see.
  it.each(Object.entries(reports))("[REP-07] Whoever can see a report can download it: %s", async (report, permission) => {
    const cookie = await signInWith(permission);

    const response = await get(report, cookie);
    expect(response.status).toBe(200);
    const { data } = await response.json();

    const expected = comparisonFields[report as keyof typeof comparisonFields];
    expect(Object.keys(data).sort()).toEqual(["meta", report, ...(expected ? ["comparison"] : [])].sort());
    if (expected) expect(Object.keys(data.comparison).sort()).toEqual([...expected].sort());

    // The report of visits has the right of the sales report.
    for (const own of report === "sales" ? ["sales", "visits"] : [report]) {
      const file = await get(own, cookie, "from=2026-08-01&to=2026-08-07&format=csv");
      expect(file.status).toBe(200);
      expect(file.headers.get("content-disposition")).toContain(`metsanilo-${own}-`);
    }

    for (const other of Object.keys(reports).filter((key) => key !== report)) {
      const denied = await get(other, cookie);
      expect(denied.status).toBe(403);
      expect(await get(other, cookie, "from=2026-08-01&to=2026-08-07&format=csv").then((r) => r.status)).toBe(403);
    }
  });

  it("names the customers only to a person who may see customers (#1533)", async () => {
    await database.insert(customers).values({ id: "customer-a", shopId: "shop-main", name: "Aino Testaaja", createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" });
    await database.insert(orders).values(order("named", { status: "PICKED_UP", customerId: "customer-a" }));
    const cookie = await signInWith("reports.customers.read");
    const groups = async () => (await (await get("customers", cookie)).json()).data.customers.groups;

    expect(JSON.stringify(await groups())).not.toContain("Aino");
    expect((await get("customers", cookie)).headers.get("cache-control")).toContain("no-store");

    await database.insert(userPermissions).values({ id: "see-customers", shopId: "shop-main", userId: "reader", permission: "customers.read", granted: true, updatedAt: new Date().toISOString() });
    expect(await groups()).toContainEqual({ key: "customer-a", name: "Aino Testaaja", orders: 1, litres: 1000, salesCents: 1000 });
    // Orders without a customer have nobody to name.
    expect(await groups()).toContainEqual({ key: "unlinked", orders: 1, litres: 1000, salesCents: 1000 });
    const file = await (await get("customers", cookie, "from=2026-08-01&to=2026-08-07&format=csv")).text();
    expect(file).toContain('"customer-a"');
    expect(file).not.toContain("Aino");
  });

  it("keeps the sales comparison to the preceding period's sales", async () => {
    const cookie = await signInWith("reports.sales.read");

    const { data } = await (await get("sales", cookie)).json();

    expect(data.sales.fulfilledOrders).toBe(1);
    expect(data.comparison).toEqual({ from: "2026-07-25", to: "2026-07-31", fulfilledSalesCents: 1000, fulfilledLitresMl: 1000, fulfilledOrders: 1 });
  });
});

describe("customer health report", () => {
  async function customer(id: string) {
    await database.insert(customers).values({ id, shopId: "shop-main", name: id, createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" });
  }
  const fulfilled = { status: "PICKED_UP" as const };

  // Orders without a customer are nobody's, so they make no returning customer.
  it("[REP-05] A returning customer has 2 or more orders inside the chosen dates", async () => {
    await customer("customer-a");
    await customer("customer-b");
    await database.insert(orders).values([
      order("u1", fulfilled), order("u2", fulfilled), order("u3", fulfilled),
      order("a1", { ...fulfilled, customerId: "customer-a" }), order("a2", { ...fulfilled, customerId: "customer-a" }),
      order("b1", { ...fulfilled, customerId: "customer-b" }),
      // B also bought before the chosen dates.
      order("b0", { ...fulfilled, customerId: "customer-b", fulfillmentDate: "2026-07-31" }),
    ]);

    const { customers: health } = await getReport(database, period);

    // Of two linked customers, only A repeats: 1 of 2 = 50%. Counting the unlinked group gave 2 repeats of 3 groups (67%).
    expect(health).toMatchObject({ fulfilledCustomers: 2, repeatCustomers: 1, repeatRatePercent: 50, unlinkedOrders: 3 });
  });

  it("reports no repeat customers when every order is unlinked", async () => {
    await database.insert(orders).values([order("u1", fulfilled), order("u2", fulfilled)]);

    const { customers: health } = await getReport(database, period);

    expect(health).toMatchObject({ fulfilledCustomers: 0, repeatCustomers: 0, repeatRatePercent: 0, unlinkedOrders: 2 });
  });
});

describe("sales by berry", () => {
  it("splits each day and week by product, and counts only what was handed over", async () => {
    await database.insert(products).values({ id: "product-2", shopId: "shop-main", code: "TWO", slug: "two", nameFi: "Kaksi", nameEn: "Two", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
    await database.insert(orders).values([
      order("a", { status: "PICKED_UP", volumeMl: 5000 }),
      order("b", { status: "DELIVERED", volumeMl: 2000 }),
      order("c", { status: "REFUNDED", volumeMl: 3000, productId: "product-2" }),
      order("d", { status: "READY", volumeMl: 9000, productId: "product-2" }),
      order("e", { status: "PICKED_UP", volumeMl: 1000, fulfillmentDate: "2026-08-05", productId: "product-2" }),
    ]);

    const byProduct = async (groupBy: "day" | "week") => (await getReport(database, { ...period, groupBy })).sales.timeline.map(({ date, litres, byProduct }) => ({ date, litres, byProduct: [...byProduct].sort((one, two) => one.productId.localeCompare(two.productId)) }));
    expect(await byProduct("day")).toEqual([
      { date: "2026-08-03", litres: 10_000, byProduct: [{ productId: "product-1", volumeMl: 7000 }, { productId: "product-2", volumeMl: 3000 }] },
      { date: "2026-08-05", litres: 1000, byProduct: [{ productId: "product-2", volumeMl: 1000 }] },
    ]);
    expect(await byProduct("week")).toEqual([{ date: "2026-08-03", litres: 11_000, byProduct: [{ productId: "product-1", volumeMl: 7000 }, { productId: "product-2", volumeMl: 4000 }] }]);
  });
});

describe("sales report order outcomes", () => {
  it("counts only orders that were handed over", async () => {
    await database.insert(orders).values(ORDER_STATUSES.map((status) => order(`order-${status}`, { status })));

    const report = await getReport(database, period);

    // Picked up, delivered, and refunded after either.
    expect(report.sales.fulfilledOrders).toBe(3);
  });

  it("applies the outcome filter", async () => {
    await database.insert(orders).values([order("a", { status: "PICKED_UP" }), order("b", { status: "DELIVERED" }), order("c", { status: "NEW" })]);

    const report = await getReport(database, { ...period, outcome: "DELIVERED" });

    expect(report.sales.fulfilledOrders).toBe(1);
  });
});


describe("report CSV export", () => {
  it("includes headers for empty sales exports", () => {
    expect(reportCsv({ sales: { timeline: [] } } as never, "sales")).toBe('"Date","Orders","Volume (L)","Sales (EUR)","Delivery (EUR)"');
  });
  it("neutralizes formula text while preserving negative numeric amounts", () => {
    const report = { payments: { events: [{ recordedAt: "2026-08-01", orderReference: '=SUM(1,2)', kind: "REFUND", method: "CARD", amountCents: -1250 }] } } as never;
    expect(reportCsv(report, "payments").split("\n")[1]).toBe('"2026-08-01","\'=SUM(1,2)","REFUND","CARD","-12.50"');
  });

  it("exports empty report headers and escapes customer keys", () => {
    expect(reportCsv({ capacity: { rows: [] } } as never, "capacity")).toBe('"Date","Berry","Configured (L)","Reserved (L)","Remaining (L)","Annotation"');
    expect(reportCsv({ payments: { events: [] } } as never, "payments")).toBe('"Recorded at","Order reference","Kind","Method","Amount (EUR)"');
    expect(reportCsv({ customers: { groups: [] } } as never, "customers")).toBe('"Customer key","Orders","Volume (L)","Sales (EUR)"');
    const report = { customers: { groups: [{ key: '  @key,"quoted"\nnext', orders: 1, litres: 1000, salesCents: 500 }] } } as never;
    expect(reportCsv(report, "customers")).toBe('"Customer key","Orders","Volume (L)","Sales (EUR)"\n"\'  @key,""quoted""\nnext","1","1","5.00"');
  });
  it("names the berry and gives litres, and keeps capacity annotations separate from litres", () => {
    const report = {
      meta: { from: "2026-08-01", to: "2026-08-07", groupBy: "day", currency: "EUR", timezone: "Europe/Helsinki" },
      sales: { fulfilledOrders: 0, fulfilledLitresMl: 0, fulfilledSalesCents: 0, averageOrderValueCents: 0, deliveryFeeCents: 0, timeline: [], productMix: [], methodMix: [], sourceMix: [] },
      capacity: { rows: [{ date: "2026-08-01", productId: "berries", productName: "Bilberry", configuredMl: 10000, reservedMl: 2500, remainingMl: 7500, manualSoldOut: true, manualSoldOutReason: "Weather" }], configuredMl: 10000, reservedMl: 5000, remainingMl: 5000, utilizationPercent: 50 },
      payments: { recordedPaymentsCents: 0, refundsCents: 0, netCashCents: 0, refundCount: 0, events: [] },
      customers: { fulfilledCustomers: 0, repeatCustomers: 0, repeatRatePercent: 0, unlinkedOrders: 0, groups: [] },
    } as never;
    expect(reportCsv(report, "capacity")).toBe('"Date","Berry","Configured (L)","Reserved (L)","Remaining (L)","Annotation"\n"2026-08-01","Bilberry","10","2.5","7.5","manual sold-out"');
  });

  it("exports the filtered payment-event drill-down instead of an aggregate-only row", () => {
    const report = {
      payments: {
        events: [{ id: "payment-1", orderId: "order-1", orderReference: "MN-1042", kind: "REFUND", method: "CARD", amountCents: 1250, recordedAt: "2026-08-07T10:30:00.000Z" }],
      },
    } as never;

    expect(reportCsv(report, "payments")).toBe('"Recorded at","Order reference","Kind","Method","Amount (EUR)"\n"2026-08-07T10:30:00.000Z","MN-1042","REFUND","CARD","12.50"');
  });
});
