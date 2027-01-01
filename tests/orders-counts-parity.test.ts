import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { orderCustomerIdentityReviews, orders, orderPayments, packages, products, reviews, shops } from "@/db/schema";
import { getAdminOrderQuickViewCounts, getAdminOrders, type AdminOrdersQueryFilters } from "@/domain/admin-order-actions";
import { searchManagerProducts, searchManagerReviews } from "@/domain/admin-search";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { getDashboard } from "@/domain/dashboard";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { listManagerOrdersWithPaymentSummary } from "@/domain/orders";
import { getOrderTriageReasons } from "@/domain/order-triage";
import { CAPACITY_RELEASING_STATUSES } from "@/domain/order-transitions";
import { resetEnvForTests } from "@/lib/env";
import { todayInTimezone } from "@/lib/format";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-orders-counts-test-"));
let database: Database;
const dashboardOptions = { canReadOrders: false, canReadPayments: true };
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
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "product-1", shopId: "shop-main", code: "TEST", slug: "test", nameFi: "Test", nameEn: "Test", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "product-1", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 1000 });
});

afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function order(id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert {
  const now = new Date(Date.now() - 30 * 60_000).toISOString();
  return { id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "product-1", packageId: "package-1", productNameFi: "Test", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000, fulfillmentDate: "2000-01-01", fulfillmentMethod: "DELIVERY", customerName: "Customer", mobile: "0400000000", locale: "fi", status: "NEW", createdAt: now, updatedAt: now, ...values };
}

describe("Admin order status filters", () => {
  it("expands grouped statuses before counting and paginating while keeping individual statuses exact", async () => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    await database.insert(orders).values([
      order("picked-up", { status: "PICKED_UP", fulfillmentMethod: "PICKUP", createdAt: "2026-01-01T00:00:01.000Z" }),
      order("delivered", { status: "DELIVERED", fulfillmentMethod: "DELIVERY", createdAt: "2026-01-01T00:00:02.000Z" }),
      order("ready", { status: "READY", fulfillmentMethod: "PICKUP", createdAt: "2026-01-01T00:00:03.000Z" }),
      order("out-for-delivery", { status: "OUT_FOR_DELIVERY", fulfillmentMethod: "DELIVERY", createdAt: "2026-01-01T00:00:04.000Z" }),
      order("unrelated", { status: "NEW", createdAt: "2026-01-01T00:00:05.000Z" }),
      order("other-shop-delivered", { shopId: "shop-other", status: "DELIVERED", createdAt: "2026-01-01T00:00:06.000Z" }),
    ]);
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const groups = [
      { alias: "FULFILLED", memberStatuses: ["PICKED_UP", "DELIVERED"], latestId: "delivered", earlierId: "picked-up", deliveryId: "delivered", exactStatus: "PICKED_UP" },
      { alias: "READY_STAGE", memberStatuses: ["READY", "OUT_FOR_DELIVERY"], latestId: "out-for-delivery", earlierId: "ready", deliveryId: "out-for-delivery", exactStatus: "READY" },
    ] as const;

    for (const group of groups) {
      const firstPage = await getAdminOrders(database, context, {
        list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=1")),
        filters: { status: group.alias },
      });
      expect(firstPage).toMatchObject({ total: 2, page: 1, pageSize: 1, totalPages: 2, hasNextPage: true });
      expect("items" in firstPage ? firstPage.items.map((item) => item.id) : []).toEqual([group.latestId]);

      const secondPage = await getAdminOrders(database, context, {
        list: parseAdminListQuery(new Request("http://localhost?page=2&pageSize=1")),
        filters: { status: group.alias },
      });
      expect(secondPage).toMatchObject({ total: 2, page: 2, pageSize: 1, totalPages: 2, hasNextPage: false });
      expect("items" in secondPage ? secondPage.items.map((item) => item.id) : []).toEqual([group.earlierId]);

      const exactStatus = await getAdminOrders(database, context, {
        list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=10")),
        filters: { status: group.exactStatus },
      });
      expect(exactStatus).toMatchObject({ total: 1 });
      expect("items" in exactStatus ? exactStatus.items.map((item) => item.status) : []).toEqual([group.exactStatus]);

      const methodFiltered = await getAdminOrders(database, context, {
        list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=10")),
        filters: { status: group.alias, fulfillmentMethod: "DELIVERY" },
      });
      expect(methodFiltered).toMatchObject({ total: 1 });
      expect("items" in methodFiltered ? methodFiltered.items.map((item) => item.id) : []).toEqual([group.deliveryId]);
    }
  });

  it("lists every one of several statuses, also with a group among them, in each view (#1167)", async () => {
    const owed = { fulfillmentMethod: "PICKUP" as const, fulfillmentDate: "2000-01-01" };
    await database.insert(orders).values((["CONFIRMED", "PICKING", "READY", "PICKED_UP", "CANCELLED"] as const).map((status) => order(status, { ...owed, status })));
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const listed = async (filters: { status: string; unpaid?: boolean; triage?: boolean }) => {
      const page = await getAdminOrders(database, context, { list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=2")), filters });
      return "items" in page ? { total: page.total, shown: page.items.length } : null;
    };
    expect(await listed({ status: "READY,CANCELLED" })).toEqual({ total: 2, shown: 2 });
    expect(await listed({ status: "IN_PROGRESS,READY,PICKING" })).toEqual({ total: 3, shown: 2 });
    expect(await listed({ status: "READY,PICKED_UP,CANCELLED", unpaid: true })).toEqual({ total: 2, shown: 2 });
    expect(await listed({ status: "CONFIRMED,READY", triage: true })).toEqual({ total: 2, shown: 2 });
  });

  it("applies both grouped aliases to triage and unpaid list paths", async () => {
    await database.insert(orders).values([
      order("queue-picked-up", { status: "PICKED_UP", fulfillmentMethod: "PICKUP", fulfillmentDate: "2099-01-01", createdAt: "2026-01-01T00:00:01.000Z" }),
      order("queue-delivered", { status: "DELIVERED", fulfillmentMethod: "DELIVERY", fulfillmentDate: "2099-01-01", streetAddress: "1 Road", postalCode: "00100", city: "Helsinki", deliveryFeeCents: 500, createdAt: "2026-01-01T00:00:02.000Z" }),
      order("queue-ready", { status: "READY", fulfillmentMethod: "PICKUP", fulfillmentDate: "2099-01-01", createdAt: "2026-01-01T00:00:03.000Z" }),
      order("queue-out-for-delivery", { status: "OUT_FOR_DELIVERY", fulfillmentMethod: "DELIVERY", fulfillmentDate: "2099-01-01", streetAddress: "1 Road", postalCode: "00100", city: "Helsinki", deliveryFeeCents: 500, createdAt: "2026-01-01T00:00:04.000Z" }),
    ]);
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const groups = [
      { alias: "FULFILLED", memberStatuses: ["PICKED_UP", "DELIVERED"] },
      { alias: "READY_STAGE", memberStatuses: ["READY", "OUT_FOR_DELIVERY"] },
    ] as const;

    for (const group of groups) {
      for (const queueFilter of [{ triage: true }, { unpaid: true }]) {
        const result = await getAdminOrders(database, context, {
          list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=20")),
          filters: { status: group.alias, ...queueFilter },
        });
        expect("items" in result ? result.items.map((item) => item.status).sort() : []).toEqual([...group.memberStatuses].sort());
      }
    }
  });
});

describe("Orders search (#721)", () => {
  it.each([
    ["äijälä", ["hit"]], ["ÄIJÄLÄ", ["hit"]], ["ÖSTMAN", ["hit"]], ["matti_v", ["hit"]], ["50%", ["percent"]], ["a\\b", ["percent"]],
    ["0401234567", ["hit"]], ["040 123 4567", ["hit"]], ["+358401234567", ["hit"]], ["358401234567", ["hit"]], ["00358401234567", ["hit"]], ["0401", ["hit"]],
    ["40 123 4567", ["hit"]], ["+358 (0)40 123 4567", ["hit"]], ["+358 (0)40", ["hit"]], ["123.4567", ["hit"]], ["041 123", []],
    ["R-HIT", ["hit"]], ["nobody", []],
  ])("finds the same orders for %s in every view", async (q, ids) => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    const hit = { publicReference: "R-HIT", customerName: "Äijälä-Östman", mobile: "+358401234567", email: "matti_v@example.test" };
    await database.insert(orders).values([
      order("hit", hit),
      order("percent", { customerName: "50% a\\b", mobile: "+358501111111" }),
      order("lookalike", { customerName: "Aijala 500", mobile: "+358509999999", email: "mattixv@example.test" }),
      order("elsewhere", { ...hit, shopId: "shop-other" }),
    ]);
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const list = parseAdminListQuery(new Request(`http://localhost/api/admin/orders?${new URLSearchParams({ q, page: "1", pageSize: "10" })}`));
    // The last two are filtered in memory, the first in the database.
    for (const filters of [undefined, { triage: true }, { unpaid: true }]) {
      const result = await getAdminOrders(database, context, { list, filters }) as { items: Array<{ id: string }>; total: number };
      expect(result.items.map(({ id }) => id), JSON.stringify(filters)).toEqual(ids);
      expect(result.total).toBe(ids.length);
    }
  });
});

describe("Search in the other lists (#721)", () => {
  it("finds Finnish letters, literal characters and local phone numbers in reviews and products", async () => {
    const at = "2026-12-01T10:00:00.000Z";
    const review = (id: string, displayName: string, originalText: string, contact: string | null = null) => ({ id, shopId: "shop-main", productId: "product-1", displayName, contact, rating: 5, originalText, createdAt: at, updatedAt: at });
    await database.insert(reviews).values([review("a", "Äijälä", "100% fresh", "+358401234567"), review("b", "Aijala", "1000 fresh")]);
    await database.insert(products).values({ id: "product-2", shopId: "shop-main", code: "TYRNI_5", slug: "tyrni", nameFi: "Mäntymarja", nameEn: "Pine", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
    const query = (q: string) => ({ q, page: 1, pageSize: 25, offset: 0 });
    for (const q of ["äijälä", "ÄIJÄLÄ", "100%", "0401234567"]) expect((await searchManagerReviews(database, query(q))).items.map(({ id }) => id), q).toEqual(["a"]);
    for (const q of ["MÄNTY", "mänty", "i_5"]) expect((await searchManagerProducts(database, query(q))).items.map(({ product }) => product.id), q).toEqual(["product-2"]);
  });
});

describe("Orders quick-count parity", () => {
  it("aligns navigation, dashboard and the active triage queue across dates and payments", async () => {
    await database.insert(orders).values([
      order("past-fulfillment", { status: "CONFIRMED", fulfillmentMethod: "PICKUP" }),
      order("future-unpaid", { status: "READY", fulfillmentMethod: "PICKUP", fulfillmentDate: "2099-01-01" }),
      order("future-paid", { status: "DELIVERED", fulfillmentMethod: "PICKUP", fulfillmentDate: "2099-01-01" }),
      order("pending-fee", { status: "READY", fulfillmentMethod: "PICKUP", fulfillmentDate: "2099-01-01", finalTotalCents: null }),
      order("archived-exception", { status: "REJECTED", archived: true }),
    ]);
    await database.insert(orderPayments).values({ id: "settled", shopId: "shop-main", orderId: "future-paid", amountCents: 1000, method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" });
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const queue = await getAdminOrders(database, context, { list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50")), filters: { triage: true, archived: false } });
    expect("items" in queue && queue.items.map((row) => row.id).sort()).toEqual(["future-unpaid", "past-fulfillment"]);
    expect(await getAdminNavigationSummary(database, context, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).toMatchObject({ triageCount: 2 });
    expect(await getDashboard(database, dashboardOptions)).toMatchObject({ needsAction: { total: 2 } });
    expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ TRIAGE: 2 });

    await database.delete(orderPayments);
    await database.delete(orders);
    expect(await getAdminNavigationSummary(database, context, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).toMatchObject({ triageCount: 0 });
    expect(await getDashboard(database, dashboardOptions)).toMatchObject({ needsAction: { total: 0 } });
  });

  it("keeps daily totals and cross-date triage with historical orders and payments", async () => {
    const today = todayInTimezone("Europe/Helsinki");
    const history = Array.from({ length: 60 }, (_, index) => order(`history-${index}`, {
      status: "DELIVERED", fulfillmentMethod: "PICKUP", fulfillmentDate: "2020-01-01",
    }));
    await database.insert(orders).values([
      ...history,
      order("today-paid", { status: "READY", fulfillmentMethod: "PICKUP", fulfillmentDate: today, volumeMl: 2000, finalTotalCents: 1500 }),
      order("today-unpaid", { status: "CONFIRMED", fulfillmentMethod: "PICKUP", fulfillmentDate: today, finalTotalCents: 2000 }),
      order("past-triage", { status: "CONFIRMED", fulfillmentMethod: "PICKUP" }),
    ]);
    await database.insert(orderPayments).values([
      { id: "daily-payment", shopId: "shop-main", orderId: "today-paid", amountCents: 1500, method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" },
      ...history.map((item, index) => ({ id: `old-payment-${index}`, shopId: "shop-main", orderId: item.id, amountCents: 1000, method: "CASH" as const, recordedAt: new Date().toISOString(), actor: "admin" })),
    ]);
    const dashboard = await getDashboard(database, dashboardOptions);
    expect(dashboard.needsAction!.total).toBe(1);
    expect(dashboard.financials).toMatchObject({ grossBookedCents: 3500, collectedCents: 1500, outstandingCents: 2000 });
    expect(dashboard.funnel!.ready).toMatchObject({ count: 1, volumeMl: 2000 });
    expect(dashboard.funnel!.confirm).toMatchObject({ count: 1, volumeMl: 1000 });
  });

  it("matches baseline triage and unpaid behavior while excluding another shop", async () => {
    await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
    await database.insert(orders).values([
      order("overdue-new"),
      order("unpaid-today", { status: "READY", fulfillmentDate: new Date().toISOString().slice(0, 10), deliveryFeeCents: 0 }),
      order("paid-today", { status: "READY", fulfillmentDate: new Date().toISOString().slice(0, 10), fulfillmentMethod: "PICKUP", deliveryFeeCents: 0 }),
      order("other-shop", { shopId: "shop-other" }),
      // Partly paid, then fully refunded: REFUNDED, not unpaid, although €6 was never paid (#523).
      order("refunded-partial", { status: "REFUNDED", fulfillmentMethod: "PICKUP", deliveryFeeCents: 0 }),
    ]);
    await database.insert(orderPayments).values([
      { id: "payment-1", shopId: "shop-main", orderId: "paid-today", amountCents: 1000, method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" },
      { id: "payment-2", shopId: "shop-main", orderId: "refunded-partial", amountCents: 400, method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" },
      { id: "refund-2", shopId: "shop-main", orderId: "refunded-partial", amountCents: 400, kind: "REFUND", method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" },
    ]);
    const baseline = await listManagerOrdersWithPaymentSummary(database);
    const expectedTriage = baseline.filter((item) => getOrderTriageReasons(item, todayInTimezone("Europe/Helsinki")).length > 0).length;
    const expectedUnpaid = baseline.filter((item) => !item.archived && item.paymentStatus === "UNPAID").length;
    const actual = await getAdminOrderQuickViewCounts(database, { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" }, shop: { id: "shop-main" } });
    expect(actual.TRIAGE).toBe(expectedTriage);
    expect(actual.UNPAID).toBe(expectedUnpaid);
    expect(baseline.find((item) => item.id === "refunded-partial")?.paymentStatus).toBe("REFUNDED");
    expect(actual.ALL).toBe(4);
    const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    expect(await getAdminNavigationSummary(database, context, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).toMatchObject({ triageCount: expectedTriage });
    expect(await getDashboard(database, dashboardOptions)).toMatchObject({ needsAction: { total: expectedTriage } });
  });
});

it("leaves orders that are no longer owed out of the Unpaid view and count (#718)", async () => {
  const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
  await database.insert(orders).values([
    ...CAPACITY_RELEASING_STATUSES.flatMap((status) => [order(`ended-${status}`, { status }), order(`archived-${status}`, { status, archived: true })]),
    order("open", { status: "READY" }),
    order("partly-paid", { status: "CONFIRMED" }),
    order("handed-over", { status: "DELIVERED" }),
    order("paid", { status: "DELIVERED" }),
    order("fee-pending", { status: "CONFIRMED", deliveryFeeCents: null, finalTotalCents: null }),
  ]);
  await database.insert(orderPayments).values([["partly-paid", 400], ["paid", 1000], ["ended-NO_SHOW", 400]].map(([orderId, amountCents]) => ({
    id: `payment-${orderId}`, shopId: "shop-main", orderId: String(orderId), amountCents: Number(amountCents), method: "CASH" as const, recordedAt: new Date().toISOString(), actor: "admin",
  })));

  const list = parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50"));
  const unpaid = async (archived: boolean) => {
    const page = await getAdminOrders(database, context, { list, filters: { unpaid: true, archived } });
    return "items" in page ? page.items.map((row) => row.id).sort() : [];
  };
  expect(await unpaid(false)).toEqual(["handed-over", "open", "partly-paid"]);
  expect(await unpaid(true)).toEqual([]);
  expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ UNPAID: 3 });
});

it("counts a newly pending identity review in both Dashboard and Orders", async () => {
  const now = new Date().toISOString();
  await database.insert(orders).values(order("pending-identity", {
    createdAt: now, updatedAt: now, fulfillmentDate: "2099-01-01", fulfillmentMethod: "PICKUP",
  }));
  await database.insert(orderCustomerIdentityReviews).values({
    id: "identity-review-1", orderId: "pending-identity", shopId: "shop-main", reason: "AMBIGUOUS_IDENTIFIERS",
    candidateIdsJson: "[]", createdAt: now,
  });
  const dashboard = await getDashboard(database, { ...dashboardOptions, canReadOrders: true });
  const counts = await getAdminOrderQuickViewCounts(database, {
    actor: { id: "test-admin", shopId: "shop-main", role: "ADMIN" }, shop: { id: "shop-main" },
  });
  expect(dashboard.needsAction!.total).toBe(1);
  expect(dashboard.needsAction!.items).toMatchObject([{ orderId: "pending-identity", reason: "IDENTITY_REVIEW" }]);
  expect(counts).toMatchObject({ TRIAGE: dashboard.needsAction!.total, IDENTITY_REVIEW: 1 });
});

it("lists and counts an order that asks to cancel under Needs attention, as the dashboard does (#1401)", async () => {
  const later = { fulfillmentDate: "2099-01-01", fulfillmentMethod: "PICKUP" as const, cancelAskedAt: new Date().toISOString() };
  await database.insert(orders).values([
    order("asks", { ...later, status: "CONFIRMED" }), order("asks-ready", { ...later, status: "READY" }),
    order("quiet", { ...later, status: "CONFIRMED", cancelAskedAt: null }), order("ended", { ...later, status: "CANCELLED" }),
  ]);
  // Without payment access an unpaid order is no reason.
  const context = { actor: { id: "creator", shopId: "shop-main", role: "CONTENT_CREATOR" as const }, shop: { id: "shop-main" } };
  const queue = await getAdminOrders(database, context, { list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50")), filters: { triage: true, archived: false } });
  expect("items" in queue && queue.items.map((row) => row.id).sort()).toEqual(["asks", "asks-ready"]);
  expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ TRIAGE: 2 });
  expect((await getDashboard(database, { canReadOrders: true, canReadPayments: false })).needsAction!.total).toBe(2);
});

it("leaves customer names and contact details out of the dashboard without orders.read (#604 B9)", async () => {
  await database.insert(orders).values(order("waiting-new", { fulfillmentDate: todayInTimezone("Europe/Helsinki"), fulfillmentMethod: "PICKUP", customerName: "Aino Asiakas", mobile: "0401234567", email: "aino@example.com" }));

  const hidden = await getDashboard(database, dashboardOptions);
  expect(hidden.needsAction!.items).toMatchObject([{ publicReference: "waiting-new", customerName: null }]);
  expect(JSON.stringify(hidden)).not.toMatch(/Aino|0401234567|aino@/);

  const shown = await getDashboard(database, { ...dashboardOptions, canReadOrders: true });
  expect(shown.needsAction!.items).toMatchObject([{ customerName: "Aino Asiakas" }]);
});

it("keeps archived orders out of Dashboard workflow counts but in today's fulfilled totals, matching each drill-down", async () => {
  const today = todayInTimezone("Europe/Helsinki");
  await database.insert(orders).values([
    order("open-new", { fulfillmentDate: today, fulfillmentMethod: "PICKUP" }),
    order("archived-new", { fulfillmentDate: today, fulfillmentMethod: "PICKUP", archived: true }),
    order("archived-confirmed-delivery", { fulfillmentDate: today, status: "CONFIRMED", archived: true }),
    order("picked-up", { fulfillmentDate: today, status: "PICKED_UP", fulfillmentMethod: "PICKUP", volumeMl: 2000, itemSubtotalCents: 2000, finalTotalCents: 2000 }),
    order("archived-picked-up", { fulfillmentDate: today, status: "PICKED_UP", fulfillmentMethod: "PICKUP", volumeMl: 3000, itemSubtotalCents: 3000, finalTotalCents: 3000, archived: true }),
  ]);
  const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
  const drillDownTotal = async (filters: AdminOrdersQueryFilters) => {
    const result = await getAdminOrders(database, context, { list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50")), filters: { from: today, to: today, ...filters } });
    return "total" in result ? result.total : -1;
  };

  const dashboard = await getDashboard(database, dashboardOptions);

  // Workflow: the open new order and the unpaid one, the same orders triage counts.
  expect(dashboard.needsAction!.items.map((item) => item.orderId)).toEqual(["open-new", "picked-up"]);
  expect(dashboard.funnel!.intake.count).toBe(1);
  expect(dashboard.funnel!.confirm.count).toBe(0);
  expect(dashboard.needsAction!.total).toBe((await getAdminOrderQuickViewCounts(database, context)).TRIAGE);
  expect(await drillDownTotal({ status: "NEW", archived: false })).toBe(dashboard.funnel!.intake.count);
  expect(await drillDownTotal({ status: "CONFIRMED", archived: false })).toBe(dashboard.funnel!.confirm.count);
  // History: archived fulfilled sales still count, and the Done drill-down includes archived orders.
  expect(dashboard.funnel!.done).toMatchObject({ count: 2, volumeMl: 5000 });
  expect(dashboard.financials).toMatchObject({ grossBookedCents: 8000 });
  expect(await drillDownTotal({ status: "FULFILLED" })).toBe(dashboard.funnel!.done.count);
});

it("counts the work waiting in the menu, without finished, archived or another shop's orders (#944)", async () => {
  await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  const today = { fulfillmentDate: todayInTimezone("Europe/Helsinki"), fulfillmentMethod: "PICKUP" as const };
  await database.insert(orders).values([
    order("today-new", { ...today, status: "NEW" }),
    order("today-ready", { ...today, status: "READY" }),
    order("today-on-its-way", { ...today, status: "OUT_FOR_DELIVERY" }),
    order("today-handed-over", { ...today, status: "PICKED_UP" }),
    order("today-cancelled", { ...today, status: "CANCELLED" }),
    order("today-archived", { ...today, status: "NEW", archived: true }),
    order("today-other-shop", { ...today, status: "NEW", shopId: "shop-other" }),
    order("later-new", { status: "NEW", fulfillmentDate: "2099-01-01" }),
  ]);
  await database.insert(orderPayments).values({ id: "paid", shopId: "shop-main", orderId: "today-ready", amountCents: 1000, method: "CASH", recordedAt: new Date().toISOString(), actor: "admin" });
  const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };

  const summary = await getAdminNavigationSummary(database, context, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false });
  expect(summary).toMatchObject({ ordersTodayCount: 3, toConfirmCount: 2 });
  expect(summary.unpaidCount).toBe((await getAdminOrderQuickViewCounts(database, context)).UNPAID);
  expect(summary).not.toHaveProperty("pendingReviewCount");

  const withoutPayments = { ...context, actor: { id: "creator", shopId: "shop-main", role: "CONTENT_CREATOR" as const } };
  expect(await getAdminNavigationSummary(database, withoutPayments, { orders: true, notifications: false, reviews: false, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).not.toHaveProperty("unpaidCount");
  expect(await getAdminNavigationSummary(database, context, { orders: false, notifications: false, reviews: true, duplicates: false, endingCustomers: false, products: false, pickers: false, purchases: false, waitingList: false, inbox: false })).toEqual({ triageCount: 0, unreadCount: 0, pendingReviewCount: 0 });
});

it("counts today's work in progress and ready exactly as their views list it (#945)", async () => {
  await database.insert(shops).values({ id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  const date = todayInTimezone("Europe/Helsinki");
  const today = { fulfillmentDate: date, fulfillmentMethod: "PICKUP" as const };
  await database.insert(orders).values([
    order("new", { ...today, status: "NEW" }),
    order("confirmed", { ...today, status: "CONFIRMED" }),
    order("picking", { ...today, status: "PICKING" }),
    order("picking-too", { ...today, status: "PICKING" }),
    order("ready", { ...today, status: "READY" }),
    order("on-its-way", { ...today, fulfillmentMethod: "DELIVERY", status: "OUT_FOR_DELIVERY" }),
    order("handed-over", { ...today, status: "PICKED_UP" }),
    order("later-confirmed", { status: "CONFIRMED", fulfillmentDate: "2099-01-01" }),
    order("later-ready", { status: "READY", fulfillmentDate: "2099-01-01" }),
    order("archived-picking", { ...today, status: "PICKING", archived: true }),
    order("other-shop-ready", { ...today, status: "READY", shopId: "shop-other" }),
  ]);
  const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
  const listed = async (status: string) => {
    const page = await getAdminOrders(database, context, { list: parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50")), filters: { status, from: date, to: date, archived: false } });
    return "items" in page ? page.items.map((row) => row.id).sort() : [];
  };

  expect(await getAdminOrderQuickViewCounts(database, context)).toMatchObject({ TODAY: 7, NEEDS_CONFIRMATION: 1, IN_PROGRESS: 4, READY: 3, DELIVERY: 3 });
  expect(await getAdminOrderQuickViewCounts(database, context, { from: date, to: date })).toMatchObject({ TODAY: 7, NEEDS_CONFIRMATION: 1, IN_PROGRESS: 3, READY: 2, DELIVERY: 1 });
  // Another day changes only the numbers that belong to a day (#1019).
  expect(await getAdminOrderQuickViewCounts(database, context, { from: "2099-01-01" })).toMatchObject({ TODAY: 7, NEEDS_CONFIRMATION: 1, IN_PROGRESS: 1, READY: 1, DELIVERY: 2 });
  expect(await listed("IN_PROGRESS")).toEqual(["confirmed", "picking", "picking-too"]);
  expect(await listed("READY_STAGE")).toEqual(["on-its-way", "ready"]);
});
