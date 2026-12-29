import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, type Database } from "@/db/client";
import { orderPayments, orderSources, orders, packages, products, shops } from "@/db/schema";
import { getAdminOrders } from "@/domain/admin-order-actions";
import { sortAdminOrders } from "@/domain/admin-order-sort";
import type { AdminOrdersSort } from "@/lib/admin-orders-query";
import { hasAdminOrdersListQuery, parseAdminOrdersSort } from "@/lib/admin-orders-query";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { resetEnvForTests } from "@/lib/env";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-admin-orders-sorting-"));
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
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "product-1", shopId: "shop-main", code: "TEST", slug: "test", nameFi: "Test", nameEn: "Test", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "package-1", shopId: "shop-main", productId: "product-1", labelFi: "1L", labelEn: "1L", volumeMl: 1000, priceCents: 1000 });
});

afterEach(() => closeDatabase());
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function order(id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert {
  const now = new Date(Date.now() - 30 * 60_000).toISOString();
  return { id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "product-1", packageId: "package-1", productNameFi: "Test", productNameEn: "Test", packageLabelFi: "1L", packageLabelEn: "1L", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000, fulfillmentDate: "2099-01-01", fulfillmentMethod: "PICKUP", customerName: "Customer", mobile: "0400000000", locale: "fi", status: "NEW", createdAt: now, updatedAt: now, ...values };
}

const context = { actor: { id: "admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };

async function getPage(page: number, pageSize: number, options?: { field: AdminOrdersSort["field"]; direction: "asc" | "desc"; triage?: boolean; unpaid?: boolean }) {
  const list = parseAdminListQuery(new Request(`http://localhost/api/admin/orders?page=${page}&pageSize=${pageSize}`));
  const query = { list, sort: options ? { field: options.field, direction: options.direction } : undefined, filters: { triage: options?.triage, unpaid: options?.unpaid } };
  return getAdminOrders(database, context, query);
}

function ids(result: Awaited<ReturnType<typeof getAdminOrders>>) {
  return "items" in result ? result.items.map((row) => row.id) : [];
}

describe("admin orders sorting", () => {
  it("validates sort fields and directions at the Orders query boundary", () => {
    expect(parseAdminOrdersSort(new Request("http://localhost/api/admin/orders"))).toEqual({ field: "fulfillment", direction: "desc" });
    expect(parseAdminOrdersSort(new Request("http://localhost/api/admin/orders?sort=customer&direction=asc"))).toEqual({ field: "customer", direction: "asc" });
    expect(hasAdminOrdersListQuery(new Request("http://localhost/api/admin/orders?sort=ref"))).toBe(true);
    expect(() => parseAdminOrdersSort(new Request("http://localhost/api/admin/orders?sort=customerName%3Bdrop%20table"))).toThrow("Invalid order sort");
    expect(() => parseAdminOrdersSort(new Request("http://localhost/api/admin/orders?sort=customer&direction=sideways"))).toThrow("Invalid order sort");
  });

  it("orders fulfillment dates globally before paginating, independent of creation time", async () => {
    await database.insert(orders).values([
      order("created-first", { fulfillmentDate: "2026-01-01", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("created-second", { fulfillmentDate: "2026-01-03", createdAt: "2026-04-03T00:00:00.000Z" }),
      order("created-third", { fulfillmentDate: "2026-01-02", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("created-last", { fulfillmentDate: "2026-01-04", createdAt: "2026-04-01T00:00:00.000Z" }),
    ]);

    const firstPage = await getPage(1, 2);
    const secondPage = await getPage(2, 2);

    expect([...ids(firstPage), ...ids(secondPage)]).toEqual(["created-last", "created-second", "created-third", "created-first"]);
  });

  it("uses creation time descending and id ascending as stable tie-breakers", async () => {
    await database.insert(orders).values([
      order("tie-b", { fulfillmentDate: "2026-01-01", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("tie-a", { fulfillmentDate: "2026-01-01", createdAt: "2026-04-04T00:00:00.000Z" }),
    ]);

    expect(ids(await getPage(1, 2))).toEqual(["tie-a", "tie-b"]);
  });

  it("breaks fulfillment ties by creation time, Finnish customer, configured source order, then id", async () => {
    const now = new Date().toISOString();
    await database.insert(orderSources).values([
      { id: "source-website", shopId: "shop-main", key: "WEBSITE", labelFi: "Verkkosivu", labelEn: "Website", active: true, sortOrder: 0, createdAt: now, updatedAt: now },
      { id: "source-sms", shopId: "shop-main", key: "SMS", labelFi: "SMS", labelEn: "SMS", active: true, sortOrder: 10, createdAt: now, updatedAt: now },
      { id: "source-phone", shopId: "shop-main", key: "PHONE", labelFi: "Puhelin", labelEn: "Phone", active: true, sortOrder: 20, createdAt: now, updatedAt: now },
    ]);
    await database.insert(orders).values([
      order("90-created-newest", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-04T00:00:00.000Z", customerName: "Zelda", orderSource: "PHONE" }),
      order("99-customer-anna", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Anna", orderSource: "PHONE" }),
      order("00-customer-bella", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Bella", orderSource: "WEBSITE" }),
      order("40-casey-phone", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Casey", orderSource: "PHONE" }),
      order("30-casey-sms-b", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Casey", orderSource: "SMS" }),
      order("20-casey-sms-a", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Casey", orderSource: "SMS" }),
      order("10-casey-website", { fulfillmentDate: "2026-04-02", createdAt: "2026-04-03T00:00:00.000Z", customerName: "Casey", orderSource: "WEBSITE" }),
    ]);

    const pages = await Promise.all([getPage(1, 3), getPage(2, 3), getPage(3, 3)]);
    const ascendingPages = await Promise.all([
      getPage(1, 3, { field: "fulfillment", direction: "asc" }),
      getPage(2, 3, { field: "fulfillment", direction: "asc" }),
      getPage(3, 3, { field: "fulfillment", direction: "asc" }),
    ]);
    const unpaidPages = await Promise.all([
      getPage(1, 3, { field: "fulfillment", direction: "desc", unpaid: true }),
      getPage(2, 3, { field: "fulfillment", direction: "desc", unpaid: true }),
      getPage(3, 3, { field: "fulfillment", direction: "desc", unpaid: true }),
    ]);

    const expected = [
      "90-created-newest",
      "99-customer-anna",
      "00-customer-bella",
      "10-casey-website",
      "20-casey-sms-a",
      "30-casey-sms-b",
      "40-casey-phone",
    ];
    expect(pages.flatMap(ids)).toEqual(expected);
    expect(ascendingPages.flatMap(ids)).toEqual(expected);
    expect(unpaidPages.flatMap(ids)).toEqual(expected);
  });

  it("sorts references naturally across pages", async () => {
    await database.insert(orders).values([
      order("ten", { publicReference: "ORD-10", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("two", { publicReference: "ORD-2", createdAt: "2026-04-01T00:00:00.000Z" }),
    ]);

    const firstPage = await getPage(1, 1, { field: "ref", direction: "asc" });
    const secondPage = await getPage(2, 1, { field: "ref", direction: "asc" });

    expect([...ids(firstPage), ...ids(secondPage)]).toEqual(["two", "ten"]);
  });

  it("sorts Finnish customer names case-insensitively with Finnish letter order across pages", async () => {
    await database.insert(orders).values([
      order("lowercase", { customerName: "matti", createdAt: "2026-04-01T00:00:00.000Z" }),
      order("uppercase", { customerName: "Matti", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("zed", { customerName: "Zelda", createdAt: "2026-04-03T00:00:00.000Z" }),
      order("ring", { customerName: "Åsa", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("umlaut", { customerName: "Äiti", createdAt: "2026-04-05T00:00:00.000Z" }),
      order("o-umlaut", { customerName: "Örn", createdAt: "2026-04-06T00:00:00.000Z" }),
    ]);

    const pages = await Promise.all([getPage(1, 2, { field: "customer", direction: "asc" }), getPage(2, 2, { field: "customer", direction: "asc" }), getPage(3, 2, { field: "customer", direction: "asc" })]);

    expect(pages.flatMap(ids)).toEqual(["uppercase", "lowercase", "zed", "ring", "umlaut", "o-umlaut"]);
  });

  it("sorts source and status in both directions before pagination", async () => {
    await database.insert(orders).values([
      order("website-picking", { orderSource: "WEBSITE", status: "PICKING", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("sms-new", { orderSource: "SMS", status: "NEW", createdAt: "2026-04-03T00:00:00.000Z" }),
    ]);

    expect([...ids(await getPage(1, 1, { field: "source", direction: "asc" })), ...ids(await getPage(2, 1, { field: "source", direction: "asc" }))]).toEqual(["sms-new", "website-picking"]);
    expect([...ids(await getPage(1, 1, { field: "source", direction: "desc" })), ...ids(await getPage(2, 1, { field: "source", direction: "desc" }))]).toEqual(["website-picking", "sms-new"]);
    expect([...ids(await getPage(1, 1, { field: "status", direction: "asc" })), ...ids(await getPage(2, 1, { field: "status", direction: "asc" }))]).toEqual(["sms-new", "website-picking"]);
    expect([...ids(await getPage(1, 1, { field: "status", direction: "desc" })), ...ids(await getPage(2, 1, { field: "status", direction: "desc" }))]).toEqual(["website-picking", "sms-new"]);
  });

  it("sorts by the stage of the work, not the alphabet, across pages and in the unpaid queue (#945)", async () => {
    await database.insert(orders).values([
      order("on-its-way", { status: "OUT_FOR_DELIVERY", fulfillmentMethod: "DELIVERY", createdAt: "2026-04-01T00:00:00.000Z" }),
      order("confirmed", { status: "CONFIRMED", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("new-older", { status: "NEW", createdAt: "2026-04-03T00:00:00.000Z" }),
      order("new-newer", { status: "NEW", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("delivered", { status: "DELIVERED", fulfillmentMethod: "DELIVERY", createdAt: "2026-04-05T00:00:00.000Z" }),
      order("picking", { status: "PICKING", createdAt: "2026-04-06T00:00:00.000Z" }),
      order("ready", { status: "READY", createdAt: "2026-04-07T00:00:00.000Z" }),
    ]);
    const stages = ["new-newer", "new-older", "confirmed", "picking", "ready", "on-its-way", "delivered"];
    const all = async (direction: "asc" | "desc", unpaid?: boolean) => (await Promise.all([1, 2, 3].map((page) => getPage(page, 3, { field: "stage", direction, unpaid })))).flatMap(ids);

    expect(parseAdminOrdersSort(new Request("http://localhost/api/admin/orders?sort=stage&direction=asc"))).toEqual({ field: "stage", direction: "asc" });
    expect(await all("asc")).toEqual(stages);
    expect(await all("asc", true)).toEqual(stages);
    expect(await all("desc")).toEqual(["delivered", "on-its-way", "ready", "picking", "confirmed", "new-newer", "new-older"]);
  });

  it("sorts derived payment states, including pending fee and refunds, before pagination", async () => {
    await database.insert(orders).values([
      order("refunded", { finalTotalCents: 1000, status: "REFUNDED", createdAt: "2026-04-05T00:00:00.000Z" }),
      order("partly-refunded", { finalTotalCents: 1000, status: "DELIVERED", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("paid", { finalTotalCents: 1000, createdAt: "2026-04-03T00:00:00.000Z" }),
      order("unpaid", { finalTotalCents: 1000, createdAt: "2026-04-02T00:00:00.000Z" }),
      order("pending-fee", { finalTotalCents: null, createdAt: "2026-04-01T00:00:00.000Z" }),
    ]);
    const row = (id: string, orderId: string, amountCents: number, kind: "PAYMENT" | "REFUND" = "PAYMENT") => ({ id, shopId: "shop-main", orderId, amountCents, kind, method: "CASH" as const, recordedAt: "2026-04-06T00:00:00.000Z", actor: "admin" });
    await database.insert(orderPayments).values([
      row("paid-row", "paid", 1000),
      row("partly-paid", "partly-refunded", 1000), row("partly-refund", "partly-refunded", 300, "REFUND"),
      row("refunded-paid", "refunded", 1000), row("refunded-refund", "refunded", 1000, "REFUND"),
    ]);

    const pages = (direction: "asc" | "desc") => Promise.all([1, 2, 3, 4, 5].map((page) => getPage(page, 1, { field: "payment", direction })));

    // Each row sorts by the status the list shows for it: PAID < PARTIALLY_REFUNDED < PENDING_FEE < REFUNDED < UNPAID.
    expect((await pages("asc")).flatMap(ids)).toEqual(["paid", "partly-refunded", "pending-fee", "refunded", "unpaid"]);
    expect((await pages("desc")).flatMap(ids)).toEqual(["unpaid", "refunded", "pending-fee", "partly-refunded", "paid"]);
    expect((await pages("asc")).map((page) => "items" in page && "paymentStatus" in page.items[0] ? page.items[0].paymentStatus : undefined)).toEqual(["PAID", "PARTIALLY_REFUNDED", "PENDING_FEE", "REFUNDED", "UNPAID"]);
  });

  it("keeps missing fulfillment dates last in either direction", () => {
    const records = [
      { id: "missing", publicReference: "A", customerName: "A", orderSource: "WEBSITE", paymentStatus: "UNPAID", status: "NEW", fulfillmentDate: null, fulfillmentMethod: "PICKUP", createdAt: "2026-04-02T00:00:00.000Z" },
      { id: "dated", publicReference: "B", customerName: "B", orderSource: "WEBSITE", paymentStatus: "UNPAID", status: "NEW", fulfillmentDate: "2026-01-01", fulfillmentMethod: "PICKUP", createdAt: "2026-04-01T00:00:00.000Z" },
    ] as unknown as Parameters<typeof sortAdminOrders>[0];

    expect(sortAdminOrders(records, { field: "fulfillment", direction: "asc" }).map((row) => row.id)).toEqual(["dated", "missing"]);
    expect(sortAdminOrders(records, { field: "fulfillment", direction: "desc" }).map((row) => row.id)).toEqual(["dated", "missing"]);
  });

  it("keeps triage urgency primary and applies the selected field to equal urgency", async () => {
    await database.insert(orders).values([
      order("triage-ten", { publicReference: "ORD-10", fulfillmentMethod: "DELIVERY", streetAddress: null, postalCode: null, city: null, status: "CONFIRMED", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("triage-two", { publicReference: "ORD-2", fulfillmentMethod: "DELIVERY", streetAddress: null, postalCode: null, city: null, status: "CONFIRMED", createdAt: "2026-04-01T00:00:00.000Z" }),
      order("overdue", { fulfillmentDate: "2000-01-01", fulfillmentMethod: "PICKUP", status: "CONFIRMED", createdAt: "2026-03-31T00:00:00.000Z" }),
    ]);

    const result = await getPage(1, 10, { field: "ref", direction: "asc", triage: true });

    expect(ids(result)).toEqual(["overdue", "triage-two", "triage-ten"]);
  });

  it("uses configured source order to break fulfillment ties within equal triage urgency", async () => {
    const now = new Date().toISOString();
    await database.insert(orderSources).values([
      { id: "source-website", shopId: "shop-main", key: "WEBSITE", labelFi: "Verkkosivu", labelEn: "Website", active: true, sortOrder: 10, createdAt: now, updatedAt: now },
      { id: "source-phone", shopId: "shop-main", key: "PHONE", labelFi: "Puhelin", labelEn: "Phone", active: true, sortOrder: 0, createdAt: now, updatedAt: now },
    ]);
    await database.insert(orders).values([
      order("z-phone", { fulfillmentDate: "2000-01-01", fulfillmentMethod: "PICKUP", status: "CONFIRMED", customerName: "Same", orderSource: "PHONE", createdAt: "2026-04-04T00:00:00.000Z" }),
      order("a-website", { fulfillmentDate: "2000-01-01", fulfillmentMethod: "PICKUP", status: "CONFIRMED", customerName: "Same", orderSource: "WEBSITE", createdAt: "2026-04-04T00:00:00.000Z" }),
    ]);

    const result = await getPage(1, 2, { field: "fulfillment", direction: "desc", triage: true });

    expect(ids(result)).toEqual(["z-phone", "a-website"]);
  });

  it("uses the selected order for the full unpaid result set before slicing pages", async () => {
    await database.insert(orders).values([
      order("unpaid-first-created", { fulfillmentDate: "2026-01-01", createdAt: "2026-04-03T00:00:00.000Z" }),
      order("unpaid-middle", { fulfillmentDate: "2026-01-03", createdAt: "2026-04-02T00:00:00.000Z" }),
      order("unpaid-last-created", { fulfillmentDate: "2026-01-02", createdAt: "2026-04-01T00:00:00.000Z" }),
    ]);

    const pages = await Promise.all([getPage(1, 1, { field: "fulfillment", direction: "desc", unpaid: true }), getPage(2, 1, { field: "fulfillment", direction: "desc", unpaid: true }), getPage(3, 1, { field: "fulfillment", direction: "desc", unpaid: true })]);

    expect(pages.flatMap(ids)).toEqual(["unpaid-middle", "unpaid-last-created", "unpaid-first-created"]);
  });
});