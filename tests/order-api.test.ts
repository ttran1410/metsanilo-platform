import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { and, eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, conversationOrders, conversations, customers, fulfillmentLocations, harvestSeasons, mediaAssets, mediaAttachments, notifications, orderNotes, orderPayments, orders, outboxJobs, packages, products, reviews, seasons, shops, userPermissions } from "@/db/schema";
import { createUser, hasUserPermission, listUserPermissions, requirePermission } from "@/domain/access";
import { createExternalOrder, createHistoricalOrder, runAutomation } from "@/domain/operations";
import { addOrderNote, archiveManagerOrder, deleteManagerOrder, findCreatedOrder, getManagerOrder, getOrderQueue, recordPayment, recordRefund, setDeliveryFee, submitOrder, transitionOrder, unarchiveManagerOrder, updateManagerOrder } from "@/domain/orders";
import { createProduct as createProductDomain, deleteProduct as deleteProductDomain, updatePackage } from "@/domain/products";
import { getPublicCatalog, planAvailability, previewAvailabilityPlan, previewAvailabilityUpdate, updateAvailability } from "@/domain/availability";
import { resetEnvForTests } from "@/lib/env";
import { listPaymentMethods, setPaymentMethod } from "@/domain/payment-methods";
import { listNotifications } from "@/domain/notifications";
import { receiveCustomerMessage } from "@/domain/inbox/conversations";
import { getDashboard } from "@/domain/dashboard";
import { orderPaymentStatusSql, orderToReturnCentsSql, summarizeOrderPayments } from "@/domain/order-payment-summary";
import { addAdminDeliveryException, addAdminOrderNote, archiveAdminOrder, countAdminTriageOrders, getAdminOrders, deleteAdminOrder, getAdminOrderEditData, recordAdminOrderPayment, recordAdminOrderRefund, transitionAdminOrder, unarchiveAdminOrder, updateAdminOrderPricing } from "@/domain/admin-order-actions";
import { runAdminAutomation } from "@/domain/admin-automation-actions";
import { CLOSED_ORDER_STATUSES, isOrderOwed, type OrderStatus } from "@/domain/order-transitions";
import { getAdminProductDetail } from "@/domain/admin-products-actions";
import { searchManagerOrders } from "@/domain/admin-search";
import { getReport } from "@/domain/reports";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const directory = mkdtempSync(join(tmpdir(), "metsanilo-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

const pickupInput = (key: string, date = "2099-08-13") => ({
  locale: "fi" as const,
  productId: "product-berries",
  packageId: "package-5l",
  quantity: 1 as const,
  fulfillmentDate: date,
  fulfillmentMethod: "PICKUP" as const,
  customerName: "Test Customer",
  mobile: "+358401234567",
  email: "test@example.com",
  notes: "",
  idempotencyKey: key.padEnd(16, "x"),
});
const createProduct = (database: Database, input: Parameters<typeof createProductDomain>[1]) => createProductDomain(database, input, "order-api-test");
const deleteProduct = (database: Database, productId: string) => deleteProductDomain(database, productId, "order-api-test");

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values([
    {
      id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop",
      timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup",
      pickupAddress: "Configured address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction",
      pickupTime: "20:00",
    },
    {
      id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other",
      timezone: "Europe/Helsinki", active: true, pickupNameFi: "Muu", pickupNameEn: "Other",
      pickupAddress: "Other address", pickupInstructionsFi: "Muu", pickupInstructionsEn: "Other",
      pickupTime: "20:00",
    },
  ]);
  await database.insert(products).values({
    id: "product-berries", shopId: "shop-main", code: "BERRIES", slug: "berries",
    nameFi: "Marjat", nameEn: "Berries", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true,
  });
  await database.insert(packages).values({
    id: "package-5l", shopId: "shop-main", productId: "product-berries",
    labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true,
  });
  await database.insert(packages).values({
    id: "package-10l", shopId: "shop-main", productId: "product-berries",
    labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10000, priceCents: 4500, active: true,
  });
  await database.insert(availability).values([
    {
      id: "availability-main", shopId: "shop-main", productId: "product-berries", businessDate: "2099-08-13",
      capacityMl: 5000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString(),
    },
    {
      id: "availability-next", shopId: "shop-main", productId: "product-berries", businessDate: "2099-08-14",
      capacityMl: 10000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString(),
    },
  ]);
});

afterEach(() => {
  vi.useRealTimers();
  closeDatabase();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("public order transaction and API", () => {
  const ordersAround = async (_name: string, now: string, cutoffOverride: "OPEN" | "CLOSED" | null, fulfillmentDate: string, sameDayCutoffEnabled: boolean, status: number, code: string | null, catalogAccepts: boolean) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    await database.update(shops).set({ sameDayCutoffEnabled, sameDayCutoffTime: "15:30" }).where(eq(shops.id, "shop-main"));
    await database.update(availability).set({ cutoffOverride }).where(eq(availability.id, "availability-main"));

    const catalog = await getPublicCatalog(database);
    expect(catalog?.rows.find((item) => item.availability?.businessDate === fulfillmentDate)?.availability?.acceptsOrders).toBe(catalogAccepts);

    const { POST } = await import("@/app/api/public/orders/route");
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(pickupInput(`cutoff-${_name}`, fulfillmentDate)),
    }));
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject(code ? { code, correlationId: expect.any(String) } : { data: { fulfillmentDate }, correlationId: expect.any(String) });
    expect((await database.query.availability.findFirst({ where: eq(availability.id, fulfillmentDate === "2099-08-13" ? "availability-main" : "availability-next") }))?.reservedMl).toBe(status === 201 ? 5000 : 0);
    expect(await database.select().from(orders)).toHaveLength(status === 201 ? 1 : 0);
  };
  it.each([
    ["at the cutoff without an override", "2099-08-13T12:30:00Z", null, "2099-08-13", true, 409, "SAME_DAY_CUTOFF", false],
    ["at the cutoff with CLOSED", "2099-08-13T12:30:00Z", "CLOSED", "2099-08-13", true, 409, "SAME_DAY_CUTOFF", false],
    ["after the cutoff for tomorrow", "2099-08-13T12:30:00Z", null, "2099-08-14", true, 201, null, true],
  ] as const)("[RES-04] After today's closing time, a customer can order for tomorrow but not for today: %s", ordersAround);
  it.each([
    ["before the cutoff without an override", "2099-08-13T12:29:00Z", null, "2099-08-13", true, 201, null, true],
    ["at the cutoff with OPEN", "2099-08-13T12:30:00Z", "OPEN", "2099-08-13", true, 201, null, true],
    ["after the cutoff when disabled", "2099-08-13T12:30:00Z", null, "2099-08-13", false, 201, null, true],
  ] as const)("keeps catalog and checkout consistent %s", ordersAround);

  it("returns the shop's business date, not the UTC date, near midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-12T22:30:00Z"));

    const catalog = await getPublicCatalog(database);

    expect(catalog?.today).toBe("2099-08-13");
  });

  it.each([
    ["closed date", { acceptsOrders: false }, "DATE_CLOSED"],
    ["manual freeze", { manualSoldOut: true }, "SOLD_OUT"],
    ["insufficient capacity", { capacityMl: 4000 }, "CAPACITY_CHANGED"],
  ] as const)("does not let OPEN bypass %s", async (_name, state, code) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-13T12:30:00Z"));
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "15:30" }).where(eq(shops.id, "shop-main"));
    await database.update(availability).set({ cutoffOverride: "OPEN", ...state }).where(eq(availability.id, "availability-main"));

    const { POST } = await import("@/app/api/public/orders/route");
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(pickupInput(`cutoff-${_name}`)),
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code, correlationId: expect.any(String) });
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))?.reservedMl).toBe(0);
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("returns a structured 413 for an order above the declared payload limit without creating an order", async () => {
    const { POST } = await import("@/app/api/public/orders/route");
    const correlationId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": "16385", "x-correlation-id": correlationId },
      body: JSON.stringify(pickupInput("oversized-order")),
    }));

    expect(response.status).toBe(413);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(await response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE", correlationId });
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it.each([
    ["one byte over the limit", () => JSON.stringify(pickupInput("over-limit-no-header")).padEnd(16_385, " ")],
    // 8,200 characters but 16,400+ UTF-8 bytes: the limit counts bytes, not characters.
    ["over the limit only in UTF-8 bytes", () => JSON.stringify({ ...pickupInput("multibyte-no-header"), notes: "ä".repeat(8_200) })],
  ])("returns 413 without a length header for a body %s", async (_case, body) => {
    const { POST } = await import("@/app/api/public/orders/route");
    const request = new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" }, body: body(),
    });
    expect(request.headers.get("content-length")).toBeNull();

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE", correlationId: expect.any(String) });
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("stops reading a streamed body once it passes the limit", async () => {
    const { POST } = await import("@/app/api/public/orders/route");
    let pulledChunks = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulledChunks += 1;
        controller.enqueue(new TextEncoder().encode(" ".repeat(4_096)));
      },
      cancel() {
        cancelled = true;
      },
    });

    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" }, body: endless, duplex: "half",
    } as RequestInit));

    expect(response.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulledChunks).toBeLessThanOrEqual(6);
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it.each([
    ["malformed JSON", "{\"productId\":"],
    ["an empty body", ""],
  ])("returns a client validation error for %s without creating an order", async (_case, body) => {
    const { POST } = await import("@/app/api/public/orders/route");
    const correlationId = "aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff";
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json", "x-correlation-id": correlationId }, body,
    }));

    expect(response.status).toBe(422);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(await response.json()).toEqual({ code: "VALIDATION_ERROR", message: "Invalid JSON request body", correlationId });
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("keeps schema validation errors for well-formed JSON with invalid fields", async () => {
    const { POST } = await import("@/app/api/public/orders/route");
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...pickupInput("invalid-schema"), customerName: "" }),
    }));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { customerName: expect.any(String) } });
    expect(await database.select().from(orders)).toHaveLength(0);
  });

  it("says what is wrong with a phone number, for a new order and for an edit (#1157)", async () => {
    const { POST } = await import("@/app/api/public/orders/route");
    const refused = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...pickupInput("short-phone"), mobile: "040 555" }),
    }));
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { mobile: "PHONE_TOO_SHORT" } });
    expect(await database.select().from(orders)).toHaveLength(0);

    await submitOrder(database, pickupInput("right-phone"));
    const [order] = await database.select().from(orders);
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "phone-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    const cookie = (await authenticatedTestRequest(database, "phone-admin@example.com", "Admin!pass123")).headers.get("cookie")!;
    const { PATCH } = await import("@/app/api/admin/orders/[id]/route");
    const edit = await PATCH(new Request(`http://localhost/api/admin/orders/${order.id}`, {
      method: "PATCH", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ expectedVersion: order.version, mobile: "12" }),
    }), { params: Promise.resolve({ id: order.id }) });
    expect(edit.status).toBe(422);
    expect(await edit.json()).toMatchObject({ code: "VALIDATION_ERROR", fieldErrors: { mobile: "PHONE_TOO_SHORT" } });
    expect(await database.select().from(orders)).toEqual([order]);
  });

  it.each([
    [15, 422],
    [16, 201],
    [64, 201],
    [65, 422],
    [80, 422],
  ])("enforces the public idempotency key length at the boundary (%i characters -> %i)", async (length, status) => {
    const { POST } = await import("@/app/api/public/orders/route");
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...pickupInput("key"), idempotencyKey: "k".repeat(length) }),
    }));

    expect(response.status).toBe(status);
    if (status === 422) {
      const body = await response.json();
      expect(body).toMatchObject({ code: "VALIDATION_ERROR", message: "Invalid order request", fieldErrors: { idempotencyKey: expect.any(String) } });
      expect(Object.keys(body.fieldErrors)).toEqual(["idempotencyKey"]);
      expect(await database.select().from(orders)).toHaveLength(0);
    } else {
      expect(await database.select({ idempotencyKey: orders.idempotencyKey }).from(orders)).toEqual([{ idempotencyKey: "k".repeat(length) }]);
    }
  });

  it.each([
    ["just below the limit", "16383"],
    ["at the limit", "16384"],
    ["with no length header", undefined],
    ["at the limit with no length header", undefined, 16_384],
    ["with a malformed length header", "invalid"],
  ])("accepts a valid order %s", async (_case, contentLength, unannouncedBytes?: number) => {
    const { POST } = await import("@/app/api/public/orders/route");
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (contentLength !== undefined) headers["content-length"] = contentLength;
    const body = JSON.stringify(pickupInput(`length-${contentLength ?? unannouncedBytes ?? "absent"}`));
    const padTo = contentLength && /^\d+$/.test(contentLength) ? Number(contentLength) : unannouncedBytes;
    const paddedBody = padTo ? body.padEnd(padTo, " ") : body;
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers, body: paddedBody,
    }));

    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("x-correlation-id")).toBe((await response.json()).correlationId);
    expect(await database.select().from(orders)).toHaveLength(1);
  });

  it("allows quantity selection only for the 10 litre package", async () => {
    await expect(submitOrder(database, { ...pickupInput("invalid-quantity"), quantity: 2 })).rejects.toMatchObject({ code: "INVALID_QUANTITY" });
    await database.update(availability).set({ capacityMl: 30000 }).where(eq(availability.id, "availability-main"));
    const receipt = await submitOrder(database, { ...pickupInput("ten-litre-quantity"), packageId: "package-10l", quantity: 2 });
    expect(receipt.volumeMl).toBe(20000);
    expect(receipt.itemSubtotalCents).toBe(9000);
    const row = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
    expect(row?.reservedMl).toBe(20000);
  });
  it("[RES-02] The same reservation sent twice makes one order", async () => {
    const first = await submitOrder(database, pickupInput("same-request"));
    const replay = await submitOrder(database, pickupInput("same-request"));
    expect(replay.publicReference).toBe(first.publicReference);
    const row = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
    expect(row?.reservedMl).toBe(5000);
    expect(await database.select().from(orders)).toHaveLength(1);
    expect(await database.select().from(notifications)).toHaveLength(1);
  });

  it("[RES-11] Two customers send at the same moment for the last 5 L: only one gets them", async () => {
    // Separate clients model separate serverless function invocations.
    const firstClient = createDatabaseConnection(databaseUrl);
    const secondClient = createDatabaseConnection(databaseUrl);
    const results = await Promise.allSettled([
      submitOrder(firstClient.database, pickupInput("customer-one")),
      submitOrder(secondClient.database, pickupInput("customer-two")),
    ]);
    firstClient.close();
    secondClient.close();
    if (results.every((result) => result.status === "rejected")) {
      throw new Error(results.map((result) => result.status === "rejected" ? String(result.reason) : "ok").join(" | "));
    }
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refused = results.flatMap((result) => result.status === "rejected" ? [result.reason.code] : []);
    expect(refused).toEqual([expect.stringMatching(/^(SOLD_OUT|CAPACITY_CHANGED)$/)]);
    const row = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
    expect(row?.reservedMl).toBe(5000);
    expect(await database.select().from(orders)).toHaveLength(1);
  });

  describe("the last litres of a day (#1444)", () => {
    const today = async () => (await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))!;
    const change = async (values: { operation: "CAPACITY"; capacityMl: number } | { operation: "SOLD_OUT"; manualSoldOut: boolean; soldOutReason?: string }) =>
      updateAvailability(database, { ...values, id: "availability-main", expectedVersion: (await today()).version, actor: "test-actor" } as Parameters<typeof updateAvailability>[1]);

    it("[RES-12] A customer wants 10 L but 5 L are left: no order is made, and nobody gets half an order", async () => {
      const before = await today();
      await expect(submitOrder(database, { ...pickupInput("wants-too-much"), packageId: "package-10l" })).rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });
      expect(await database.select().from(orders)).toEqual([]);
      expect(await database.select().from(notifications)).toEqual([]);
      expect(await today()).toEqual(before);
      // The 5 L are still for sale.
      await submitOrder(database, pickupInput("takes-what-is-left"));
      expect((await today()).reservedMl).toBe(5000);
    });

    it("[RES-13] Staff cannot set a day's litres lower than what is already reserved", async () => {
      await change({ operation: "CAPACITY", capacityMl: 20_000 });
      await submitOrder(database, pickupInput("reserved-litres"));
      const before = await today();
      await expect(change({ operation: "CAPACITY", capacityMl: 4999 })).rejects.toMatchObject({ code: "BELOW_RESERVED", status: 409 });
      expect(await today()).toEqual(before);
      await change({ operation: "CAPACITY", capacityMl: 5000 });
      expect(await today()).toMatchObject({ capacityMl: 5000, reservedMl: 5000 });
    });

    it("[RES-14] Staff close a day with a reason: old orders stay, and no new orders come in", async () => {
      await change({ operation: "CAPACITY", capacityMl: 20_000 });
      await submitOrder(database, pickupInput("before-closing"));
      const [old] = await database.select().from(orders);
      await expect(change({ operation: "SOLD_OUT", manualSoldOut: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
      await change({ operation: "SOLD_OUT", manualSoldOut: true, soldOutReason: "Storm" });
      await expect(submitOrder(database, pickupInput("after-closing"))).rejects.toMatchObject({ status: 409 });
      expect(await database.select().from(orders)).toEqual([old]);
      expect(await today()).toMatchObject({ manualSoldOutReason: "Storm", capacityMl: 20_000, reservedMl: 5000 });
      // The old order goes on as usual.
      await transitionOrder(database, { actor: "test-actor", orderId: old.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: old.version });
      await change({ operation: "SOLD_OUT", manualSoldOut: false });
      await submitOrder(database, pickupInput("after-opening"));
      expect((await today()).reservedMl).toBe(10_000);
    });
  });

  it("releases capacity once when a new order is cancelled", async () => {
    const receipt = await submitOrder(database, pickupInput("cancel-order"));
    const [created] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
    await transitionOrder(database, { actor: "test-actor", orderId: created.id, status: "CANCELLED", expectedVersion: 1, reason: "Customer unavailable" });
    await expect(
      transitionOrder(database, { actor: "test-actor", orderId: created.id, status: "CANCELLED", expectedVersion: 1 }),
    ).rejects.toMatchObject({ code: "STALE_VERSION" });
    const row = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
    expect(row?.reservedMl).toBe(0);
  });

  it.each(["missing", "under-reserved"] as const)("rejects cancellation when its reservation is %s", async (reservationState) => {
    const receipt = await submitOrder(database, pickupInput(`cancel-${reservationState}`));
    const [order] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
    if (reservationState === "missing") {
      await database.delete(availability).where(eq(availability.id, "availability-main"));
    } else {
      await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "availability-main"));
    }
    const availabilityBefore = await database.select().from(availability);

    await expect(transitionOrder(database, { actor: "test-actor",
      orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Customer unavailable",
    })).rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });

    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))
      .toMatchObject({ status: "NEW", version: order.version });
    expect(await database.select().from(availability)).toEqual(availabilityBefore);
  });

  it.each(["cancel", "delete", "edit then cancel"] as const)(
    "releases the original legacy reservation after a season is added: %s",
    async (operation) => {
      const receipt = await submitOrder(database, pickupInput("legacy-reservation"));
      const [created] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
      expect(created.seasonId).toBeNull();
      const now = new Date().toISOString();
      await database.insert(harvestSeasons).values({
        id: "new-season", shopId: "shop-main", productId: "product-berries",
        nameFi: "Kesä", nameEn: "Summer", startDate: "2099-08-01", endDate: "2099-08-31",
        status: "UPCOMING", createdAt: now, updatedAt: now,
      });
      await database.insert(availability).values({
        id: "seasonal-capacity", shopId: "shop-main", productId: "product-berries",
        seasonId: "new-season", businessDate: "2099-08-13", capacityMl: 20000,
        reservedMl: 7000, acceptsOrders: true, version: 1, updatedAt: now,
      });

      let version = created.version;
      if (operation === "edit then cancel") {
        const updated = await updateManagerOrder(database, { actor: "test-actor",
          orderId: created.id, expectedVersion: version, customerName: "Test C.",
        });
        expect(updated.seasonId).toBeNull();
        version = updated.version;
      }
      if (operation === "delete") {
        await deleteManagerOrder(database, { orderId: created.id, publicReference: created.publicReference, reason: "Test order", actor: "test-actor" });
      } else {
        await transitionOrder(database, { actor: "test-actor", orderId: created.id, status: "CANCELLED", expectedVersion: version, reason: "Customer unavailable" });
      }
      const legacy = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
      const seasonal = await database.query.availability.findFirst({ where: eq(availability.id, "seasonal-capacity") });
      expect(legacy?.reservedMl).toBe(0);
      expect(seasonal).toMatchObject({ reservedMl: 7000, version: 1 });
    },
  );

  it.each([
    // capacity, initial volume, total reserved, requested volume, available after release
    [10000, 5000, 5000, 10000, 10000],
    [10000, 10000, 10000, 5000, 10000],
    [15000, 5000, 10000, 10000, 10000],
    [14999, 5000, 10000, 10000, 9999],
  ])("resizes within capacity %i with order %i, reserved %i and requested %i", async (capacityMl, initial, reservedMl, requested, available) => {
    await database.update(availability).set({ capacityMl }).where(eq(availability.id, "availability-main"));
    const packageFor = (ml: number) => ml === 5000 ? "package-5l" : "package-10l";
    await submitOrder(database, { ...pickupInput("resize-edit"), packageId: packageFor(initial) });
    const [order] = await database.select().from(orders);
    await database.update(availability).set({ reservedMl }).where(eq(availability.id, "availability-main"));
    const edit = { orderId: order.id, expectedVersion: order.version, packageId: packageFor(requested) };
    const before = await database.select().from(availability);
    if (available >= requested) {
      await updateManagerOrder(database, { ...edit, actor: "test-actor" });
      expect(await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))
        .toMatchObject({ reservedMl: reservedMl - initial + requested });
    } else {
      await expect(updateManagerOrder(database, { ...edit, actor: "test-actor" })).rejects.toMatchObject({ code: "CAPACITY_CHANGED" });
      expect(await database.select().from(availability)).toEqual(before);
    }
  });

  it.each(["move", "closed", "frozen", "missing", "underreserved", "missing source"] as const)("refuses an unavailable reservation change and changes nothing: %s", async (scenario) => {
    await submitOrder(database, pickupInput("blocked-edit"));
    const [order] = await database.select().from(orders);
    const move = scenario === "move" || scenario === "missing" || scenario === "missing source";
    const id = move ? "availability-next" : "availability-main";
    if (scenario === "missing source") await database.delete(availability).where(eq(availability.id, "availability-main"));
    else if (scenario === "missing") await database.delete(availability).where(eq(availability.id, id));
    else await database.update(availability).set({
      capacityMl: 10000, reservedMl: scenario === "underreserved" ? 0 : 5000,
      acceptsOrders: scenario !== "closed", manualSoldOut: scenario === "frozen",
    }).where(eq(availability.id, id));
    const edit = { orderId: order.id, expectedVersion: order.version, packageId: "package-10l",
      fulfillmentDate: move ? "2099-08-14" : order.fulfillmentDate };
    const before = await database.select().from(availability);
    const code = scenario === "missing" ? "NO_AVAILABILITY" : scenario === "closed" || scenario === "frozen" ? "DATE_CLOSED" : "CAPACITY_CHANGED";
    await expect(updateManagerOrder(database, { ...edit, actor: "test-actor" })).rejects.toMatchObject({ code });
    expect(await database.select().from(availability)).toEqual(before);
  });

  it("saves detail edits on an open order whose unchanged date has passed or left the product window (#688)", async () => {
    await submitOrder(database, pickupInput("stale-date-edit"));
    const [order] = await database.select().from(orders);
    await database.update(products).set({ availableThrough: "2099-08-10" }).where(eq(products.id, "product-berries"));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-08-14T09:00:00Z"));

    const updated = await updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, customerName: "Test C." });
    expect(updated).toMatchObject({ customerName: "Test C.", fulfillmentDate: "2099-08-13" });
    // A real reservation change is still checked: the past and the closed product window stay refused.
    await expect(updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: updated.version, packageId: "package-10l" })).rejects.toMatchObject({ code: "DATE_CLOSED" });
    await expect(updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: updated.version, fulfillmentDate: "2099-08-12" })).rejects.toMatchObject({ code: "DATE_CLOSED" });
    vi.setSystemTime(new Date("2099-08-01T09:00:00Z"));
    await expect(updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: updated.version, fulfillmentDate: "2099-08-14" })).rejects.toMatchObject({ code: "DATE_CLOSED" });
  });

  it("credits only the seasonal order's own reservation", async () => {
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: "resize", shopId: "shop-main", productId: "product-berries", nameFi: "Kesä", nameEn: "Summer",
      startDate: "2099-08-13", endDate: "2099-08-13", status: "UPCOMING", createdAt: now, updatedAt: now,
    });
    await database.insert(availability).values({
      id: "resize-row", shopId: "shop-main", productId: "product-berries", seasonId: "resize",
      businessDate: "2099-08-13", capacityMl: 10000, reservedMl: 0, updatedAt: now,
    });
    await submitOrder(database, pickupInput("seasonal-resize"));
    const [order] = await database.select().from(orders);
    const input = { orderId: order.id, expectedVersion: order.version };
    const edit = { ...input, packageId: "package-10l" };
    await updateManagerOrder(database, { ...edit, actor: "test-actor" });
    await expect(updateManagerOrder(database, { ...edit, actor: "test-actor" })).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "resize-row") })).toMatchObject({ reservedMl: 10000 });
  });

  it("keeps a legacy reservation when editing its volume after a season is added", async () => {
    await database.update(availability).set({ capacityMl: 15000 }).where(eq(availability.id, "availability-main"));
    const receipt = await submitOrder(database, pickupInput("legacy-volume-edit"));
    const [created] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
    const now = new Date().toISOString();
    await database.insert(harvestSeasons).values({
      id: "volume-season", shopId: "shop-main", productId: "product-berries",
      nameFi: "Kesä", nameEn: "Summer", startDate: "2099-08-01", endDate: "2099-08-31",
      status: "UPCOMING", createdAt: now, updatedAt: now,
    });
    await database.insert(availability).values({
      id: "volume-season-row", shopId: "shop-main", productId: "product-berries",
      seasonId: "volume-season", businessDate: "2099-08-13", capacityMl: 20000,
      reservedMl: 7000, acceptsOrders: true, version: 1, updatedAt: now,
    });
    const updated = await updateManagerOrder(database, { actor: "test-actor",
      orderId: created.id, expectedVersion: created.version, packageId: "package-10l",
    });
    expect(updated.seasonId).toBeNull();
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))?.reservedMl).toBe(10000);
    expect(await database.query.availability.findFirst({ where: eq(availability.id, "volume-season-row") })).toMatchObject({ reservedMl: 7000, version: 1 });
  });

  describe("edits keep the order's snapshot and harvest (#713, #720, #760, #787)", () => {
    const now = "2026-01-01T00:00:00.000Z";
    const edit = (order: { id: string; version: number }, values: Partial<Parameters<typeof updateManagerOrder>[1]>) =>
      updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, ...values });
    const place = async (key: string, values: Partial<ReturnType<typeof pickupInput>> = {}) => {
      const receipt = await submitOrder(database, { ...pickupInput(key), ...values });
      return (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    };
    const day = async (id = "availability-main") => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))!;

    it.each([[10000, true], [3000, true], [10000, false]])("[LNK-38] A size changes its litres: old orders keep their litres: %s ml, still sold: %s", async (volumeMl, active) => {
      // The name of the size, the price, the place and the day's reserved litres stay too, also after an edit of the details.
      await database.update(availability).set({ capacityMl: 50000 }).where(eq(availability.id, "availability-main"));
      const placed = [];
      for (const status of ["NEW", "CONFIRMED", "PICKED_UP", "DELIVERED", "CANCELLED"] as const) {
        const order = await place(`resize-${status}`);
        await database.update(orders).set({ status }).where(eq(orders.id, order.id));
        placed.push(order.id);
      }
      await updatePackage(database, "package-5l", { volumeMl, labelFi: "Uusi koko", labelEn: "New size", priceCents: 9900 }, "test-actor");
      await database.update(packages).set({ active }).where(eq(packages.id, "package-5l"));
      await database.update(products).set({ nameFi: "Uusi nimi", active }).where(eq(products.id, "product-berries"));
      await database.insert(fulfillmentLocations).values({ id: "new-pickup", shopId: "shop-main", type: "PICKUP", nameFi: "Uusi", nameEn: "New", address: "Moved address", active: true, isDefault: true, createdAt: now, updatedAt: now });
      const capacity = await database.select().from(availability);
      expect((await database.select({ volumeMl: orders.volumeMl }).from(orders)).map((order) => order.volumeMl)).toEqual(placed.map(() => 5000));
      expect(capacity.find(({ id }) => id === "availability-main")!.reservedMl).toBe(5000 * placed.length);

      for (const id of placed) {
        const before = (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
        // The form always sends the unchanged product, package, quantity, date and price with the details.
        const details = await edit(before, { productId: before.productId, packageId: before.packageId, quantity: before.quantity, fulfillmentDate: before.fulfillmentDate, agreedItemSubtotalCents: before.itemSubtotalCents, mobile: "+358409998877", customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: before.customerId!, version: 1 }] });
        await edit(details, { orderSource: "PHONE" });
        const after = (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
        expect({ ...after, updatedAt: null }).toEqual({ ...before, mobile: "+358409998877", orderSource: "PHONE", version: before.version + 2, updatedAt: null });
      }
      expect(await database.select().from(availability)).toEqual(capacity);
    });

    it("keeps an old multiple-quantity order editable after its package is no longer 10 litres", async () => {
      await database.update(availability).set({ capacityMl: 40000 }).where(eq(availability.id, "availability-main"));
      const order = await place("old-multiple", { packageId: "package-10l", quantity: 2 as 1 });
      await database.update(packages).set({ volumeMl: 8000 }).where(eq(packages.id, "package-10l"));
      const renamed = await edit(order, { customerName: "Test C." });
      expect(renamed).toMatchObject({ customerName: "Test C.", quantity: 2, volumeMl: 20000 });
      // A real change uses today's package and its rules.
      await expect(edit(renamed, { quantity: 3 })).rejects.toMatchObject({ code: "INVALID_QUANTITY" });
      expect(await edit(renamed, { quantity: 1 })).toMatchObject({ volumeMl: 8000 });
      expect(await day()).toMatchObject({ reservedMl: 8000 });
    });

    it.each(["product", "package"] as const)("still refuses a changed quantity or item when the %s is inactive", async (inactive) => {
      const order = await place(`inactive-${inactive}`);
      await database.update(availability).set({ capacityMl: 40000 }).where(eq(availability.id, "availability-main"));
      if (inactive === "product") await database.update(products).set({ active: false }).where(eq(products.id, "product-berries"));
      else await database.update(packages).set({ active: false }).where(eq(packages.id, "package-10l"));
      await expect(edit(order, { packageId: "package-10l" })).rejects.toMatchObject({ code: "NOT_AVAILABLE" });
      expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toEqual(order);
      expect(await day()).toMatchObject({ reservedMl: 5000 });
    });

    it.each([false, true])("never moves an order to another harvest or back to a day without one (enforced: %s)", async (enforced) => {
      process.env.SHARED_SEASONS_ENFORCED = String(enforced);
      resetEnvForTests();
      try {
        await database.insert(seasons).values({ id: "parent", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", startDate: "2099-08-01", endDate: "2099-09-30", status: "ACTIVE", createdAt: now, updatedAt: now });
        await database.insert(seasons).values({ id: "parent-2", shopId: "shop-main", nameFi: "Syksy", nameEn: "Autumn", startDate: "2099-08-01", endDate: "2099-09-30", status: "ACTIVE", createdAt: now, updatedAt: now });
        const harvest = { shopId: "shop-main", nameFi: "Sato", nameEn: "Harvest", status: "ACTIVE" as const, createdAt: now, updatedAt: now };
        await database.insert(products).values({ id: "product-blue", shopId: "shop-main", code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
        await database.insert(packages).values({ id: "package-blue", shopId: "shop-main", productId: "product-blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true });
        await database.insert(harvestSeasons).values([
          { ...harvest, id: "h1", productId: "product-berries", sharedSeasonId: "parent", startDate: "2099-08-13", endDate: "2099-08-15" },
          { ...harvest, id: "h2", productId: "product-berries", sharedSeasonId: "parent-2", startDate: "2099-08-16", endDate: "2099-08-20" },
          { ...harvest, id: "h3", productId: "product-blue", sharedSeasonId: "parent", startDate: "2099-08-13", endDate: "2099-08-15" },
        ]);
        const row = { shopId: "shop-main", productId: "product-berries", capacityMl: 10000, updatedAt: now };
        await database.insert(availability).values([
          { ...row, id: "h1-14", seasonId: "h1", businessDate: "2099-08-14" },
          { ...row, id: "h1-15", seasonId: "h1", businessDate: "2099-08-15" },
          { ...row, id: "h2-16", seasonId: "h2", businessDate: "2099-08-16" },
          { ...row, id: "h3-15", productId: "product-blue", seasonId: "h3", businessDate: "2099-08-15" },
          { ...row, id: "legacy-25", businessDate: "2099-08-25" },
          { ...row, id: "legacy-26", businessDate: "2099-08-26" },
        ]);
        const order = await place("no-transfer", { fulfillmentDate: "2099-08-15" });
        await database.insert(orders).values({ ...order, id: "legacy", publicReference: "R-LEGACY", idempotencyKey: "legacy-order-key", seasonId: null, fulfillmentDate: "2099-08-25" });
        await database.update(availability).set({ reservedMl: 5000 }).where(eq(availability.id, "legacy-25"));
        const legacy = (await database.query.orders.findFirst({ where: eq(orders.id, "legacy") }))!;
        const snapshot = async () => ({ orders: await database.select().from(orders), days: await database.select().from(availability), audit: await database.select().from(auditEntries) });
        const before = await snapshot();

        await expect(edit(order, { fulfillmentDate: "2099-08-16" })).rejects.toMatchObject({ code: "SEASON_MISMATCH", detail: { reason: "DIFFERENT_ASSIGNMENT" } });
        await expect(edit(order, { fulfillmentDate: "2099-08-25" })).rejects.toMatchObject({ status: 409 });
        await expect(edit(order, { productId: "product-blue", packageId: "package-blue" })).rejects.toMatchObject({ code: "SEASON_MISMATCH", detail: { reason: "DIFFERENT_ASSIGNMENT" } });
        await expect(edit(legacy, { fulfillmentDate: "2099-08-16" })).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "NO_LEGACY_AVAILABILITY" } });
        expect(await snapshot()).toEqual(before);

        expect(await edit(order, { fulfillmentDate: "2099-08-14" })).toMatchObject({ seasonId: "h1", fulfillmentDate: "2099-08-14" });
        expect(await edit(legacy, { fulfillmentDate: "2099-08-26" })).toMatchObject({ seasonId: null });
        expect([(await day("h1-15")).reservedMl, (await day("h1-14")).reservedMl, (await day("legacy-25")).reservedMl, (await day("legacy-26")).reservedMl]).toEqual([0, 5000, 0, 5000]);
        expect(await place("replacement", { fulfillmentDate: "2099-08-16" })).toMatchObject({ seasonId: "h2" });
      } finally {
        delete process.env.SHARED_SEASONS_ENFORCED;
        resetEnvForTests();
      }
    });

    it.each(["frozen", "closed", "product window"] as const)("[ORD-14] On a closed or sold-out day an order can get smaller, never bigger, and the day stays closed: %s", async (closed) => {
      await database.update(availability).set({ capacityMl: 50000 }).where(eq(availability.id, "availability-main"));
      await place("neighbour");
      const order = await place("lower", { packageId: "package-10l", quantity: 2 as 1 });
      if (closed === "product window") await database.update(products).set({ availableThrough: "2099-08-10" }).where(eq(products.id, "product-berries"));
      const shut = closed === "frozen" ? { manualSoldOut: true, manualSoldOutReason: "Rain" } : { acceptsOrders: false, closedByProductWindow: closed === "product window" };
      await database.update(availability).set(shut).where(eq(availability.id, "availability-main"));

      await expect(edit(order, { quantity: 3 })).rejects.toMatchObject({ code: "DATE_CLOSED" });
      const lowered = await edit(order, { quantity: 1 });
      expect(await day()).toMatchObject({ ...shut, reservedMl: 15000 });
      await expect(edit(order, { quantity: 1 })).rejects.toMatchObject({ code: "STALE_VERSION" });
      expect(await edit(lowered, { packageId: "package-5l" })).toMatchObject({ volumeMl: 5000, itemSubtotalCents: 2500 });
      expect(await day()).toMatchObject({ ...shut, reservedMl: 10000 });
    });

    it("keeps the quantity fixed on a day closed at the season cutover and in the past", async () => {
      await database.update(availability).set({ capacityMl: 50000 }).where(eq(availability.id, "availability-main"));
      const order = await place("cutover-day", { packageId: "package-10l", quantity: 2 as 1 });
      await database.update(availability).set({ acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Season cutover" }).where(eq(availability.id, "availability-main"));
      for (const quantity of [1, 3]) await expect(edit(order, { quantity })).rejects.toMatchObject({ code: "DATE_CLOSED", detail: { reason: "CLOSED_AT_CUTOVER" }, message: expect.stringContaining("create a new one") });
      expect(await edit(order, { customerName: "Test C." })).toMatchObject({ customerName: "Test C.", volumeMl: 20000 });
      expect(await day()).toMatchObject({ reservedMl: 20000 });

      await database.update(availability).set({ manualSoldOutReason: "Rain" }).where(eq(availability.id, "availability-main"));
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2099-08-14T09:00:00Z"));
      await expect(edit({ ...order, version: 2 }, { quantity: 1 })).rejects.toMatchObject({ code: "DATE_CLOSED" });
    });
  });

  describe("pickup details (#728, #804)", () => {
    const now = "2026-01-01T00:00:00.000Z";
    const market = { id: "market", shopId: "shop-main", type: "PICKUP" as const, nameFi: "Tori", nameEn: "Market", address: "Market street 5", instructionsFi: "Portti B", instructionsEn: "Gate B", active: true, isDefault: true, createdAt: now, updatedAt: now };
    const atMarket = { fi: { name: "Tori", address: "Market street 5", instructions: "Portti B", time: "20:00" }, en: { name: "Market", address: "Market street 5", instructions: "Gate B", time: "20:00" } };
    const atShop = { fi: { name: "Nouto", address: "Configured address", instructions: "Ohje", time: "20:00" }, en: { name: "Pickup", address: "Configured address", instructions: "Instruction", time: "20:00" } };
    const find = async (publicReference: string) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    const stored = (order: typeof orders.$inferSelect) => ({ name: order.pickupName, address: order.pickupAddress, instructions: order.pickupInstructions, time: order.pickupTime });
    const deliveryTo = { fulfillmentMethod: "DELIVERY" as const, streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" };
    const reservePage = async (locale: string) => {
      const { default: ReservePage } = await import("@/app/[locale]/reserve/page");
      return renderToStaticMarkup(await ReservePage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve({}) }));
    };

    beforeEach(async () => {
      await database.update(availability).set({ capacityMl: 50000 }).where(eq(availability.id, "availability-main"));
    });

    it.each(["fi", "en"] as const)("shows customers and staff the default location from Settings (%s)", async (locale) => {
      const earlier = await submitOrder(database, { ...pickupInput(`earlier-${locale}`), locale });
      expect(earlier.pickup).toEqual(atShop[locale]);
      await database.insert(fulfillmentLocations).values([
        { ...market, id: "not-default", address: "Not default", isDefault: false },
        { ...market, id: "origin", type: "DELIVERY_ORIGIN", address: "Delivery origin" },
        { ...market, id: "other-shop", shopId: "shop-other", address: "Other shop" },
        market,
      ]);

      const html = await reservePage(locale);
      const { time, ...place } = atMarket[locale];
      for (const text of [...Object.values(place), locale === "fi" ? `Klo ${time.replace(":", ".")} mennessä` : `By ${time}`]) expect(html).toContain(text);
      expect(html).not.toContain("Configured address");
      const receipt = await submitOrder(database, { ...pickupInput(`moved-${locale}`), locale });
      expect(receipt.pickup).toEqual(atMarket[locale]);
      expect(JSON.parse((await find(receipt.publicReference)).pickupLocationSnapshotJson!)).toMatchObject({ id: "market", address: "Market street 5" });

      // The earlier order keeps the place it was made with, also when its submission is repeated.
      expect((await submitOrder(database, { ...pickupInput(`earlier-${locale}`), locale })).pickup).toEqual(atShop[locale]);
    });

    it("falls back to the shop's pickup details while the default location is inactive", async () => {
      await database.insert(fulfillmentLocations).values({ ...market, active: false });
      expect(await reservePage("en")).toContain("Configured address");
      expect((await submitOrder(database, pickupInput("inactive-default"))).pickup).toEqual(atShop.fi);
    });

    it.each(["fi", "en"] as const)("follows the fulfillment method when staff change it (%s)", async (locale) => {
      const request = { ...pickupInput(`switch-${locale}`), ...deliveryTo, locale };
      let order = await find((await submitOrder(database, request)).publicReference);
      const edit = async (values: Partial<Parameters<typeof updateManagerOrder>[1]>) => {
        await updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, ...values });
        order = await find(order.publicReference);
      };
      await database.insert(fulfillmentLocations).values(market);

      await edit({ fulfillmentMethod: "PICKUP" });
      expect(stored(order)).toEqual(atMarket[locale]);

      // Only a changed method takes today's details.
      await database.update(shops).set({ pickupTime: "18:00" }).where(eq(shops.id, "shop-main"));
      await database.update(fulfillmentLocations).set({ address: "Moved again" }).where(eq(fulfillmentLocations.id, "market"));
      await edit({ fulfillmentMethod: "PICKUP", mobile: "+358409998877", customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: order.customerId!, version: 1 }] });
      expect(stored(order)).toEqual(atMarket[locale]);

      await edit({ fulfillmentMethod: "DELIVERY" });
      expect(stored(order)).toEqual({ name: null, address: null, instructions: null, time: null });

      await edit({ fulfillmentMethod: "PICKUP" });
      expect(stored(order)).toEqual({ ...atMarket[locale], address: "Moved again", time: "18:00" });
    });
  });

  it("returns delivery as pending and rejects a manipulated public quantity at the route", async () => {
    const { POST } = await import("@/app/api/public/orders/route");
    const delivery = {
      ...pickupInput("delivery-request", "2099-08-14"),
      fulfillmentMethod: "DELIVERY",
      streetAddress: "Test street 1",
      postalCode: "00100",
      city: "Helsinki",
    };
    const response = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(delivery),
    }));
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.data.deliveryFeeCents).toBeNull();
    expect(body.data.finalTotalCents).toBeNull();

    const invalid = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...delivery, idempotencyKey: "manipulated-quantity", quantity: 2 }),
    }));
    expect(invalid.status).toBe(422);
    expect((await invalid.json()).code).toBe("INVALID_QUANTITY");

    const minimalDelivery = await POST(new Request("http://localhost/api/public/orders", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...delivery, idempotencyKey: "delivery-minimal", customerName: "Minimal Delivery", mobile: "+358401234568", email: "minimal@example.com", postalCode: "", city: "" }),
    }));
    expect(minimalDelivery.status).toBe(201);
  });
});

describe("admin order actions record the signed-in actor (#623)", () => {
  const actorId = "actor-staff";
  const context = { actor: { id: actorId, role: "STAFF" as const, shopId: "shop-main", email: "actor-staff@example.com" }, shop: { id: "shop-main" } };
  const find = async (publicReference: string) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
  const actorsFor = async (orderId: string) => ({
    audit: (await database.select().from(auditEntries).where(eq(auditEntries.entityId, orderId))).map((entry) => [entry.action, entry.actor]),
    payments: (await database.select().from(orderPayments).where(eq(orderPayments.orderId, orderId))).map((payment) => payment.actor),
    notes: (await database.select().from(orderNotes).where(eq(orderNotes.orderId, orderId))).map((note) => note.actor),
  });
  /** Audit [action, actor] pairs written by staff actions, sorted; drops the customer's own `order.created`. */
  const staffAudit = async (orderId: string) => (await actorsFor(orderId)).audit.filter(([action]) => action !== "order.created").sort();

  it("records the user on transitions, payments, refunds and notes", async () => {
    let order = await find((await submitOrder(database, pickupInput("actor-lifecycle"))).publicReference);
    for (const status of ["CONFIRMED", "PICKING", "READY", "PICKED_UP"] as const) order = await transitionAdminOrder(database, context, { orderId: order.id, status, contactChannel: "PHONE", expectedVersion: order.version });
    await recordAdminOrderPayment(database, context, { idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents: 2500, method: "CASH" });
    await recordAdminOrderRefund(database, context, { idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents: 500, method: "CASH", reason: "Quality adjustment" });
    await addAdminOrderNote(database, context, { orderId: order.id, body: "Customer happy." });

    expect(await find(order.publicReference)).toMatchObject({ contactedBy: actorId, pickupConfirmedBy: actorId });
    expect(await staffAudit(order.id)).toEqual([
      ["order.note_added", actorId],
      ["order.payment_recorded", actorId],
      ["order.refund_recorded", actorId],
      ...Array.from({ length: 4 }, () => ["order.status_changed", actorId]),
    ]);
    const { payments, notes } = await actorsFor(order.id);
    expect(payments).toEqual([actorId, actorId]);
    expect(notes).toEqual([actorId]);
  });

  it("records the user on delivery exceptions", async () => {
    const delivery = await find((await submitOrder(database, { ...pickupInput("actor-delivery", "2099-08-14"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" })).publicReference);
    await addAdminDeliveryException(database, context, { orderId: delivery.id, type: "CUSTOMER_UNAVAILABLE", nextAction: "Call again" });

    expect(await staffAudit(delivery.id)).toEqual([["order.delivery_exception.customer_unavailable", actorId]]);
  });

  it("records the user when a cancellation releases capacity", async () => {
    let order = await find((await submitOrder(database, pickupInput("actor-cancel"))).publicReference);
    order = await transitionAdminOrder(database, context, { orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    await transitionAdminOrder(database, context, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Business unavailable" });

    expect(await staffAudit(order.id)).toEqual([["capacity.released", actorId], ["order.status_changed", actorId], ["order.status_changed", actorId]]);
  });
  it("records the user on archive, unarchive and permanent delete (#628)", async () => {
    let order = await find((await submitOrder(database, pickupInput("actor-archive"))).publicReference);
    order = await transitionAdminOrder(database, context, { orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    await transitionAdminOrder(database, context, { orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Business unavailable" });
    await archiveAdminOrder(database, context, order.id);
    expect((await find(order.publicReference)).archivedBy).toBe(actorId);
    await unarchiveAdminOrder(database, context, order.id);
    await deleteAdminOrder(database, context, { orderId: order.id, publicReference: order.publicReference, reason: "Test order" });

    const audit = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id))).map((entry) => [entry.action, entry.actor]);
    for (const action of ["order.archived", "order.unarchived", "order.permanently_deleted"]) expect(audit).toContainEqual([action, actorId]);
  });
});

describe("admin order pricing transaction", () => {
  const context = {
    actor: { id: "pricing-admin", role: "ADMIN" as const, shopId: "shop-main", email: "pricing-admin@example.com" },
    shop: { id: "shop-main" },
  };

  async function createOrder(key: string) {
    const receipt = await submitOrder(database, pickupInput(key));
    const order = await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) });
    if (!order) throw new Error("Expected submitted order");
    return order;
  }

  it("rolls back the price and version when the audit insert fails", async () => {
    const order = await createOrder("pricing-audit-failure");
    await database.run(sql.raw("CREATE TRIGGER fail_admin_order_pricing_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'order.pricing_updated' BEGIN SELECT RAISE(ABORT, 'forced audit failure'); END"));

    await expect(updateAdminOrderPricing(database, context, {
      orderId: order.id,
      expectedVersion: order.version,
      itemSubtotalCents: 3200,
      deliveryFeeCents: 0,
      reason: "Corrected item price",
    })).rejects.toThrow();

    const unchanged = await database.query.orders.findFirst({ where: eq(orders.id, order.id) });
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(unchanged).toMatchObject({ itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents: order.deliveryFeeCents, finalTotalCents: order.finalTotalCents, version: order.version });
    expect(audit.filter((entry) => entry.action === "order.pricing_updated")).toHaveLength(0);
  });

  it("updates pricing with one actor-attributed audit entry", async () => {
    const order = await createOrder("pricing-success");

    const updated = await updateAdminOrderPricing(database, context, {
      orderId: order.id,
      expectedVersion: order.version,
      itemSubtotalCents: 3200,
      deliveryFeeCents: 0,
      reason: "Corrected item price",
    });

    expect(updated).toMatchObject({ itemSubtotalCents: 3200, deliveryFeeCents: 0, finalTotalCents: 3200, version: order.version + 1 });
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    const pricingAudit = audit.filter((entry) => entry.action === "order.pricing_updated");
    expect(pricingAudit).toHaveLength(1);
    expect(pricingAudit[0]).toMatchObject({
      shopId: "shop-main",
      actor: "pricing-admin",
      entityType: "order",
      entityId: order.id,
    });
    expect(JSON.parse(pricingAudit[0].detailsJson)).toMatchObject({
      fromItemSubtotalCents: order.itemSubtotalCents,
      toItemSubtotalCents: 3200,
      fromDeliveryFeeCents: order.deliveryFeeCents,
      toDeliveryFeeCents: 0,
      reason: "Corrected item price",
    });
  });

  it("rejects amounts whose total is not a safe integer and leaves the order unchanged", async () => {
    const receipt = await submitOrder(database, { ...pickupInput("pricing-overflow"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const attempt = (itemSubtotalCents: number, deliveryFeeCents: number) => updateAdminOrderPricing(database, context, { orderId: order.id, expectedVersion: order.version, itemSubtotalCents, deliveryFeeCents, reason: "Boundary check" });

    // Each amount is a safe integer on its own; only their sum overflows.
    await expect(attempt(Number.MAX_SAFE_INTEGER, 1)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await expect(attempt(2500.5, 0)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    await expect(attempt(2500, -1)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({ itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents: null, finalTotalCents: null, version: order.version });

    await expect(attempt(Number.MAX_SAFE_INTEGER - 500, 500)).resolves.toMatchObject({ finalTotalCents: Number.MAX_SAFE_INTEGER });
  });

  it("preserves stale-version and foreign-shop protections", async () => {
    const order = await createOrder("pricing-scope");

    await expect(updateAdminOrderPricing(database, context, {
      orderId: order.id,
      expectedVersion: order.version + 1,
      itemSubtotalCents: 3200,
      deliveryFeeCents: 0,
      reason: "Stale price update",
    })).rejects.toMatchObject({ code: "STALE_VERSION" });

    await expect(updateAdminOrderPricing(database, {
      actor: { id: "other-admin", role: "ADMIN", shopId: "shop-other" },
      shop: { id: "shop-other" },
    }, {
      orderId: order.id,
      expectedVersion: order.version,
      itemSubtotalCents: 3200,
      deliveryFeeCents: 0,
      reason: "Foreign shop update",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const unchanged = await database.query.orders.findFirst({ where: eq(orders.id, order.id) });
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(unchanged).toMatchObject({ itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents: order.deliveryFeeCents, finalTotalCents: order.finalTotalCents, version: order.version });
    expect(audit.filter((entry) => entry.action === "order.pricing_updated")).toHaveLength(0);
  });
});

describe("completed order financial lock", () => {
  const context = {
    actor: { id: "lock-admin", role: "ADMIN" as const, shopId: "shop-main", email: "lock-admin@example.com" },
    shop: { id: "shop-main" },
  };

  async function createOrderInStatus(key: string, status: (typeof CLOSED_ORDER_STATUSES)[number]) {
    const receipt = await submitOrder(database, pickupInput(key));
    const order = await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) });
    if (!order) throw new Error("Expected submitted order");
    await database.update(orders).set({ status }).where(eq(orders.id, order.id));
    return (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
  }

  async function createDeliveryOrderInStatus(key: string, status: (typeof CLOSED_ORDER_STATUSES)[number]) {
    const receipt = await submitOrder(database, {
      ...pickupInput(key, "2099-08-14"),
      fulfillmentMethod: "DELIVERY",
      streetAddress: "Test street 1",
      postalCode: "00100",
      city: "Helsinki",
    });
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    order = await setDeliveryFee(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 500 });
    await database.update(orders).set({ status }).where(eq(orders.id, order.id));
    return (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
  }

  it("[ORD-06] After handover, berries, day and price are locked, but contact details can be corrected", async () => {
    await database.update(availability).set({ capacityMl: 100000 }).where(eq(availability.id, "availability-main"));
    for (const [index, status] of CLOSED_ORDER_STATUSES.entries()) {
      const order = await createOrderInStatus(`closed-lock-${index}`, status);
      const auditBefore = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));

      await expect(updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        agreedItemSubtotalCents: order.itemSubtotalCents + 100,
        adjustmentReason: "Completed lock check",
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      await expect(updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        quantity: order.quantity + 1,
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      await expect(updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        fulfillmentDate: "2099-08-14",
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      await expect(updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        packageId: "package-10l",
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      await expect(updateAdminOrderPricing(database, context, {
        orderId: order.id,
        expectedVersion: order.version,
        itemSubtotalCents: order.itemSubtotalCents + 100,
        deliveryFeeCents: 0,
        reason: "Completed lock check",
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      await expect(updateAdminOrderPricing(database, context, {
        orderId: order.id,
        expectedVersion: order.version,
        itemSubtotalCents: order.itemSubtotalCents,
        deliveryFeeCents: 0,
        reason: "No-op pricing check",
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      const rejected = await database.query.orders.findFirst({ where: eq(orders.id, order.id) });
      expect(rejected).toMatchObject({
        itemSubtotalCents: order.itemSubtotalCents,
        deliveryFeeCents: order.deliveryFeeCents,
        finalTotalCents: order.finalTotalCents,
        version: order.version,
        updatedAt: order.updatedAt,
      });
      const auditAfterRejected = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
      expect(auditAfterRejected).toHaveLength(auditBefore.length);

      const metadataUpdated = await updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        orderSource: "PHONE",
        facebookProfile: "facebook.com/closed",
        mobile: null,
      });
      expect(metadataUpdated).toMatchObject({
        orderSource: "PHONE",
        facebookProfile: "facebook.com/closed",
        mobile: null,
        itemSubtotalCents: order.itemSubtotalCents,
      });
    }
  });

  it("returns STALE_VERSION before ORDER_LOCKED on closed pricing requests", async () => {
    const order = await createOrderInStatus("closed-stale-pricing", "PICKED_UP");

    await expect(updateAdminOrderPricing(database, context, {
      orderId: order.id,
      expectedVersion: order.version + 1,
      itemSubtotalCents: order.itemSubtotalCents + 100,
      deliveryFeeCents: 0,
      reason: "Stale completed pricing",
    })).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
  });

  it("blocks delivery fee changes on every closed status while keeping open orders editable", async () => {
    let order = await createDeliveryOrderInStatus("closed-delivery-fee", "PICKED_UP");
    const auditBefore = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));

    await expect(setDeliveryFee(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: order.version + 1,
      deliveryFeeCents: 700,
    })).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });

    for (const status of CLOSED_ORDER_STATUSES) {
      await database.update(orders).set({ status }).where(eq(orders.id, order.id));
      order = (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
      const statusAuditBefore = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));

      await expect(setDeliveryFee(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: order.version,
        deliveryFeeCents: 700,
      })).rejects.toMatchObject({ code: "ORDER_LOCKED", status: 409 });

      const rejected = await database.query.orders.findFirst({ where: eq(orders.id, order.id) });
      expect(rejected).toMatchObject({
        status,
        deliveryFeeCents: order.deliveryFeeCents,
        finalTotalCents: order.finalTotalCents,
        version: order.version,
        updatedAt: order.updatedAt,
      });
      const auditAfterRejected = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
      expect(auditAfterRejected).toHaveLength(statusAuditBefore.length);
    }

    const auditAfterClosedAttempts = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(auditAfterClosedAttempts).toHaveLength(auditBefore.length);

    await database.update(orders).set({ status: "READY" }).where(eq(orders.id, order.id));
    const openOrder = (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
    const updated = await setDeliveryFee(database, { actor: "test-actor",
      orderId: openOrder.id,
      expectedVersion: openOrder.version,
      deliveryFeeCents: 700,
      canOverrideDeliveryFee: true,
    });
    expect(updated).toMatchObject({ deliveryFeeCents: 700, finalTotalCents: openOrder.itemSubtotalCents + 700 });
  });

  it("returns ORDER_LOCKED from authenticated admin pricing and delivery-fee routes", async () => {
    await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "lock-route-admin@example.com",
      password: "Admin!pass123",
      role: "ADMIN",
    });
    const signedIn = await authenticatedTestRequest(database, "lock-route-admin@example.com", "Admin!pass123");
    const cookie = signedIn.headers.get("cookie")!;
    const { PUT: pricingRoute } = await import("@/app/api/admin/orders/[id]/pricing/route");
    const { PUT: deliveryFeeRoute } = await import("@/app/api/admin/orders/[id]/delivery-fee/route");

    const pricingOrder = await createOrderInStatus("route-pricing-lock", "PICKED_UP");
    const pricingResponse = await pricingRoute(new Request(`http://localhost/api/admin/orders/${pricingOrder.id}/pricing`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        expectedVersion: pricingOrder.version,
        itemSubtotalCents: pricingOrder.itemSubtotalCents + 100,
        deliveryFeeCents: 0,
        reason: "Route completed lock",
      }),
    }), { params: Promise.resolve({ id: pricingOrder.id }) });
    expect(pricingResponse.status).toBe(409);
    expect(await pricingResponse.json()).toMatchObject({ code: "ORDER_LOCKED" });

    const deliveryOrder = await createDeliveryOrderInStatus("route-delivery-fee-lock", "DELIVERED");
    const deliveryFeeResponse = await deliveryFeeRoute(new Request(`http://localhost/api/admin/orders/${deliveryOrder.id}/delivery-fee`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ expectedVersion: deliveryOrder.version, deliveryFeeCents: 700 }),
    }), { params: Promise.resolve({ id: deliveryOrder.id }) });
    expect(deliveryFeeResponse.status).toBe(409);
    expect(await deliveryFeeResponse.json()).toMatchObject({ code: "ORDER_LOCKED" });
  });
});

describe("delivery-fee permission (#455)", () => {
  type FeePath = "delivery-fee" | "pricing" | "edit";
  const feeAuditAction: Record<FeePath, string> = { "delivery-fee": "order.delivery_fee_set", pricing: "order.pricing_updated", edit: "order.updated" };

  async function signInUsers() {
    const users = { staff: "fee-staff@example.com", override: "fee-override@example.com", readOnly: "fee-readonly@example.com" } as const;
    const cookies = {} as Record<keyof typeof users, string>;
    for (const [key, email] of Object.entries(users)) await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email, password: "Staff!pass123", role: "STAFF", id: `fee-${key}` });
    await setTestPermission(database, { userId: "fee-override", permission: "delivery.override", granted: true });
    await setTestPermission(database, { userId: "fee-readOnly", permission: "orders.update", granted: false });
    // Permission changes end the user's sessions, so sign in afterwards.
    for (const [key, email] of Object.entries(users) as [keyof typeof users, string][]) cookies[key] = (await authenticatedTestRequest(database, email, "Staff!pass123")).headers.get("cookie")!;
    return { cookies };
  }

  async function deliveryOrder(key: string, method: "DELIVERY" | "PICKUP" = "DELIVERY") {
    const receipt = await submitOrder(database, method === "DELIVERY"
      ? { ...pickupInput(key, "2099-08-14"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" }
      : pickupInput(key, "2099-08-14"));
    return (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
  }

  async function sendFee(path: FeePath, cookie: string, order: typeof orders.$inferSelect, deliveryFeeCents: number | null, extra: Record<string, unknown> = {}) {
    const params = { params: Promise.resolve({ id: order.id }) };
    const headers = { "content-type": "application/json", cookie };
    if (path === "delivery-fee") {
      const { PUT } = await import("@/app/api/admin/orders/[id]/delivery-fee/route");
      return PUT(new Request(`http://localhost/api/admin/orders/${order.id}/delivery-fee`, { method: "PUT", headers, body: JSON.stringify({ expectedVersion: order.version, deliveryFeeCents }) }), params);
    }
    if (path === "pricing") {
      const { PUT } = await import("@/app/api/admin/orders/[id]/pricing/route");
      return PUT(new Request(`http://localhost/api/admin/orders/${order.id}/pricing`, { method: "PUT", headers, body: JSON.stringify({ expectedVersion: order.version, itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents, reason: "Fee agreed" }) }), params);
    }
    const { PATCH } = await import("@/app/api/admin/orders/[id]/route");
    return PATCH(new Request(`http://localhost/api/admin/orders/${order.id}`, { method: "PATCH", headers, body: JSON.stringify({ expectedVersion: order.version, deliveryFeeCents, ...extra }) }), params);
  }

  const reload = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
  const auditFor = (id: string) => database.select().from(auditEntries).where(eq(auditEntries.entityId, id));

  beforeEach(async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
  });

  it.each<FeePath>(["delivery-fee", "pricing", "edit"])("enforces the fee rule on %s", async (path) => {
    const { cookies } = await signInUsers();

    // STAFF without delivery.override may set a pending fee, recorded under their own name.
    let order = await deliveryOrder(`fee-${path}-set`);
    expect((await sendFee(path, cookies.staff, order, 500)).status).toBe(200);
    order = await reload(order.id);
    expect(order).toMatchObject({ deliveryFeeCents: 500, finalTotalCents: order.itemSubtotalCents + 500 });
    expect((await auditFor(order.id)).find((entry) => entry.action === feeAuditAction[path])?.actor).toBe("fee-staff");

    // Before dispatch and payment, STAFF may still correct the set fee (#603).
    expect((await sendFee(path, cookies.staff, order, 550)).status).toBe(200);
    order = await reload(order.id);
    expect(order.deliveryFeeCents).toBe(550);

    // After the first payment the fee is locked for STAFF. Nothing changes.
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 1000, method: "CASH" });
    order = await reload(order.id);
    const auditBefore = await auditFor(order.id);
    const denied = await sendFee(path, cookies.staff, order, 700);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "FORBIDDEN", message: "Permission required: delivery.override" });
    expect(await reload(order.id)).toMatchObject({ deliveryFeeCents: 550, version: order.version, updatedAt: order.updatedAt });
    expect(await auditFor(order.id)).toHaveLength(auditBefore.length);

    // Re-sending the same fee is not a change.
    expect((await sendFee(path, cookies.staff, order, 550)).status).toBe(200);
    order = await reload(order.id);

    // A granted delivery.override may change it.
    expect((await sendFee(path, cookies.override, order, 700)).status).toBe(200);
    expect((await reload(order.id)).deliveryFeeCents).toBe(700);

    // Dispatch also closes the window, even without a payment.
    let dispatched = await deliveryOrder(`fee-${path}-dispatched`);
    expect((await sendFee(path, cookies.staff, dispatched, 500)).status).toBe(200);
    await database.update(orders).set({ status: "OUT_FOR_DELIVERY" }).where(eq(orders.id, dispatched.id));
    dispatched = await reload(dispatched.id);
    expect((await sendFee(path, cookies.staff, dispatched, 600)).status).toBe(403);
    expect((await sendFee(path, cookies.override, dispatched, 600)).status).toBe(200);

    // Without orders.update the route refuses before the domain runs.
    const pending = await deliveryOrder(`fee-${path}-readonly`);
    const readOnly = await sendFee(path, cookies.readOnly, pending, 500);
    expect(readOnly.status).toBe(403);
    expect((await reload(pending.id)).deliveryFeeCents).toBeNull();
  });

  it("treats clearing a set fee as a change, and a switch from pickup to delivery as a new fee", async () => {
    const { cookies } = await signInUsers();
    let order = await deliveryOrder("fee-clear");
    expect((await sendFee("pricing", cookies.staff, order, 500)).status).toBe(200);
    order = await reload(order.id);
    // Inside the correction window STAFF may clear it back to pending.
    expect((await sendFee("pricing", cookies.staff, order, null)).status).toBe(200);
    order = await reload(order.id);
    expect(order.deliveryFeeCents).toBeNull();
    expect((await sendFee("pricing", cookies.staff, order, 500)).status).toBe(200);
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 1000, method: "CASH" });
    order = await reload(order.id);
    // After a payment, clearing is a locked change.
    expect((await sendFee("pricing", cookies.staff, order, null)).status).toBe(403);
    expect((await reload(order.id)).deliveryFeeCents).toBe(500);

    // A pickup order stores 0; switching to delivery leaves the fee pending, and STAFF can then set it.
    let pickup = await deliveryOrder("fee-switch", "PICKUP");
    expect(pickup.deliveryFeeCents).toBe(0);
    const { PATCH } = await import("@/app/api/admin/orders/[id]/route");
    const switched = await PATCH(new Request(`http://localhost/api/admin/orders/${pickup.id}`, { method: "PATCH", headers: { "content-type": "application/json", cookie: cookies.staff }, body: JSON.stringify({ expectedVersion: pickup.version, fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" }) }), { params: Promise.resolve({ id: pickup.id }) });
    expect(switched.status).toBe(200);
    pickup = await reload(pickup.id);
    expect(pickup).toMatchObject({ fulfillmentMethod: "DELIVERY", deliveryFeeCents: null, finalTotalCents: null });
    expect((await sendFee("delivery-fee", cookies.staff, pickup, 650)).status).toBe(200);
  });
});

describe("fulfillment method and fee after dispatch or payment (#767, #794)", () => {
  const actor = { actor: "manager@example.test" };
  const state = async (id: string) => ({
    order: await database.query.orders.findFirst({ where: eq(orders.id, id) }), days: await database.select().from(availability),
    audit: await database.select().from(auditEntries).where(eq(auditEntries.entityId, id)),
  });
  /** A delivery order with a €5 fee in `status`, with or without a €10 payment. */
  async function delivery(status: "READY" | "OUT_FOR_DELIVERY", paid: boolean, deliveryFeeCents: number | null = 500) {
    const receipt = await submitOrder(database, { ...pickupInput(`method-${status}-${paid}-${deliveryFeeCents}`, "2099-08-14"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    if (deliveryFeeCents !== null) order = await setDeliveryFee(database, { ...actor, orderId: order.id, expectedVersion: order.version, deliveryFeeCents });
    if (paid) await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId: order.id, amountCents: 1000, method: "CASH" });
    await database.update(orders).set({ status }).where(eq(orders.id, order.id));
    return (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
  }
  const toPickup = (order: { id: string; version: number }, canOverrideDeliveryFee: boolean) => updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, fulfillmentMethod: "PICKUP", canOverrideDeliveryFee });

  it("keeps an agreed fee when a paid order would become a pickup, unless the user may override fees", async () => {
    const order = await delivery("READY", true);
    const before = await state(order.id);
    await expect(toPickup(order, false)).rejects.toMatchObject({ code: "FORBIDDEN", status: 403, message: expect.stringMatching(/pickup.*delivery fee.*delivery\.override/i) });
    expect(await state(order.id)).toEqual(before);
    await expect(toPickup({ id: order.id, version: order.version + 1 }, false)).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await toPickup(order, true)).toMatchObject({ fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, finalTotalCents: 2500 });
  });

  it.each([["an unpaid order", false, 500], ["a paid order with free delivery", true, 0]] as const)("still lets %s that is not dispatched become a pickup", async (_name, paid, fee) => {
    expect(await toPickup(await delivery("READY", paid, fee), false)).toMatchObject({ fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, finalTotalCents: 2500 });
  });

  const noAddress = { streetAddress: null, postalCode: null, city: null };
  const saved = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id), columns: { fulfillmentMethod: true, streetAddress: true, postalCode: true, city: true } }))!;

  it.each([["none is sent", {}], ["one is sent", { streetAddress: "Test street 2", postalCode: "not a postcode", city: "Turku" }]])("[ORD-01] A delivery that becomes a pickup keeps no address: %s", async (_name, address) => {
    const order = await delivery("READY", false);
    const updated = await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, fulfillmentMethod: "PICKUP", ...address });
    expect(updated).toMatchObject({ fulfillmentMethod: "PICKUP", ...noAddress });
    expect(await saved(order.id)).toEqual({ fulfillmentMethod: "PICKUP", ...noAddress });
  });

  it("keeps the address on the customer's profile, also when the profile is saved with the order (#1282)", async () => {
    const order = await delivery("READY", false);
    const address = { streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" };
    await database.update(customers).set(address).where(eq(customers.id, order.customerId!));
    const { version } = (await database.query.customers.findFirst({ where: eq(customers.id, order.customerId!) }))!;
    await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, fulfillmentMethod: "PICKUP", profileSaveIntent: "SAVE", expectedCustomerVersion: version, canWriteCustomers: true });
    expect(await saved(order.id)).toEqual({ fulfillmentMethod: "PICKUP", ...noAddress });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, order.customerId!) })).toMatchObject({ ...address, preferredFulfillmentMethod: "PICKUP" });
  });

  it("removes an old address from a pickup order the next time it is edited (#1282)", async () => {
    const order = await delivery("READY", false);
    await database.update(orders).set({ fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, finalTotalCents: 2500 }).where(eq(orders.id, order.id));
    await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, customerName: "Test C." });
    expect(await saved(order.id)).toEqual({ fulfillmentMethod: "PICKUP", ...noAddress });
  });

  it("keeps the address of a delivery that is edited, and saves a new one when a pickup becomes a delivery (#1282)", async () => {
    const order = await delivery("READY", false);
    const renamed = await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, customerName: "Test C." });
    expect(await saved(order.id)).toEqual({ fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    const pickup = await toPickup(renamed, false);
    await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: pickup.version, fulfillmentMethod: "DELIVERY", streetAddress: "Test street 2", postalCode: "20100", city: "Turku" });
    expect(await saved(order.id)).toEqual({ fulfillmentMethod: "DELIVERY", streetAddress: "Test street 2", postalCode: "20100", city: "Turku" });
  });

  it.each([false, true])("never lets an order that is out for delivery become a pickup (override %s)", async (override) => {
    const order = await delivery("OUT_FOR_DELIVERY", false);
    const before = await state(order.id);
    await expect(toPickup(order, override)).rejects.toMatchObject({ code: "INVALID_ORDER", status: 409, message: expect.stringMatching(/out for delivery/i) });
    expect(await state(order.id)).toEqual(before);
    // The rest of the order stays editable, and it can still be delivered.
    const edited = await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, fulfillmentMethod: "DELIVERY", customerName: "Test C." });
    expect(await transitionOrder(database, { ...actor, orderId: order.id, status: "DELIVERED", expectedVersion: edited.version })).toMatchObject({ status: "DELIVERED", finalTotalCents: 3000 });
  });

  it("still saves an order that was already a pickup when it was marked out for delivery", async () => {
    const order = await delivery("OUT_FOR_DELIVERY", false);
    await database.update(orders).set({ fulfillmentMethod: "PICKUP", deliveryFeeCents: 0, finalTotalCents: 2500 }).where(eq(orders.id, order.id));
    expect(await updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, fulfillmentMethod: "PICKUP", customerName: "Test C." })).toMatchObject({ customerName: "Test C.", fulfillmentMethod: "PICKUP", status: "OUT_FOR_DELIVERY" });
  });

  it("refuses to clear a set fee after dispatch, also with the override, but still changes it", async () => {
    const context = { actor: { id: "clear-admin", shopId: "shop-main", role: "ADMIN" as const }, shop: { id: "shop-main" } };
    const order = await delivery("OUT_FOR_DELIVERY", true);
    const before = await state(order.id);
    const pricing = (deliveryFeeCents: number | null, expectedVersion = order.version) => updateAdminOrderPricing(database, context, { orderId: order.id, expectedVersion, itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents, reason: "Fee corrected" });
    await expect(pricing(null)).rejects.toMatchObject({ code: "INVALID_ORDER", status: 409, message: expect.stringMatching(/enter .*fee/i) });
    for (const canOverrideDeliveryFee of [false, true]) await expect(updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, deliveryFeeCents: null, canOverrideDeliveryFee })).rejects.toMatchObject({ code: "INVALID_ORDER" });
    await expect(pricing(null, order.version + 1)).rejects.toMatchObject({ code: "STALE_VERSION" });
    expect(await state(order.id)).toEqual(before);
    expect(await pricing(700)).toMatchObject({ deliveryFeeCents: 700, finalTotalCents: 3200 });
    expect(await pricing(0, order.version + 1)).toMatchObject({ deliveryFeeCents: 0, finalTotalCents: 2500 });
  });

  it("cannot deliver an order without a total until its fee is set", async () => {
    const order = await delivery("OUT_FOR_DELIVERY", false, null);
    const before = await state(order.id);
    await expect(transitionOrder(database, { ...actor, orderId: order.id, status: "DELIVERED", expectedVersion: order.version })).rejects.toMatchObject({ code: "DELIVERY_FEE_PENDING", status: 409 });
    expect(await state(order.id)).toEqual(before);
    const priced = await setDeliveryFee(database, { ...actor, orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 0 });
    await transitionOrder(database, { ...actor, orderId: order.id, status: "DELIVERED", expectedVersion: priced.version });
    await expect(recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId: order.id, amountCents: 2500, method: "CASH" })).resolves.toMatchObject({ amountCents: 2500 });
  });
});

describe("item price and refund permissions (#603)", () => {
  it("requires orders.pricing to change the item price and orders.refund to refund, while STAFF keep fees and payments", async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "price-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    for (const [id, role] of [["price-staff", "STAFF"], ["price-manager", "MANAGER"]] as const) {
      await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `${id}@example.com`, password: "Price!pass123", role, id });
    }
    const [staff, manager] = await Promise.all(["price-staff", "price-manager"].map(async (id) => (await authenticatedTestRequest(database, `${id}@example.com`, "Price!pass123")).headers.get("cookie")!));
    const receipt = await submitOrder(database, { ...pickupInput("price-permission", "2099-08-14"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    const reload = async () => (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    let order = await reload();
    const params = { params: Promise.resolve({ id: order.id }) };
    const send = async (route: "pricing" | "payment" | "refund" | "edit", cookie: string, body: Record<string, unknown>) => {
      const headers = { "content-type": "application/json", cookie };
      if (route === "edit") return (await import("@/app/api/admin/orders/[id]/route")).PATCH(new Request(`http://localhost/api/admin/orders/${order.id}`, { method: "PATCH", headers, body: JSON.stringify(body) }), params);
      const url = `http://localhost/api/admin/orders/${order.id}/${route}`;
      if (route === "pricing") return (await import("@/app/api/admin/orders/[id]/pricing/route")).PUT(new Request(url, { method: "PUT", headers, body: JSON.stringify(body) }), params);
      const handler = route === "payment" ? await import("@/app/api/admin/orders/[id]/payment/route") : await import("@/app/api/admin/orders/[id]/refund/route");
      return handler.POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }), params);
    };
    const discounted = order.itemSubtotalCents - 500;

    // STAFF can't change the item price on either path; nothing changes.
    const denied = await send("pricing", staff, { expectedVersion: order.version, itemSubtotalCents: discounted, deliveryFeeCents: null, reason: "Discount" });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "FORBIDDEN", message: "Permission required: orders.pricing" });
    expect((await send("edit", staff, { expectedVersion: order.version, agreedItemSubtotalCents: discounted, adjustmentReason: "Discount" })).status).toBe(403);
    expect(await reload()).toMatchObject({ itemSubtotalCents: order.itemSubtotalCents, version: order.version });

    // STAFF can still set the pending fee through the pricing form, keeping the item price.
    expect((await send("pricing", staff, { expectedVersion: order.version, itemSubtotalCents: order.itemSubtotalCents, deliveryFeeCents: 500, reason: "Fee agreed" })).status).toBe(200);
    order = await reload();
    // MANAGER has orders.pricing by default.
    expect((await send("pricing", manager, { expectedVersion: order.version, itemSubtotalCents: discounted, deliveryFeeCents: 500, reason: "Discount" })).status).toBe(200);
    expect((await reload()).itemSubtotalCents).toBe(discounted);

    // STAFF record payments but can't refund; MANAGER can.
    expect((await send("payment", staff, { idempotencyKey: crypto.randomUUID(), amountCents: 1000, method: "CASH" })).status).toBe(201);
    await database.update(orders).set({ status: "DELIVERED" }).where(eq(orders.id, order.id));
    const refundDenied = await send("refund", staff, { amountCents: 500, method: "CASH", reason: "Damaged box" });
    expect(refundDenied.status).toBe(403);
    expect(await refundDenied.json()).toMatchObject({ code: "FORBIDDEN", message: "Permission required: orders.refund" });
    expect((await send("refund", manager, { idempotencyKey: crypto.randomUUID(), amountCents: 500, method: "CASH", reason: "Damaged box" })).status).toBe(201);
  });
});

describe("the order form's price, language and profile (#947)", () => {
  type Who = "admin" | "staff";
  let cookies: Record<Who, string>;
  beforeEach(async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "form-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "form-staff@example.com", password: "Staff!pass123", role: "STAFF", id: "form-staff" });
    const admin = await authenticatedTestRequest(database, "form-admin@example.com", "Admin!pass123");
    for (const permission of ["customers.write", "orders.transition", "orders.payment.read", "orders.payment.write"] as const) await setTestPermission(database, { userId: "form-staff", permission, granted: false });
    cookies = { admin: admin.headers.get("cookie")!, staff: (await authenticatedTestRequest(database, "form-staff@example.com", "Staff!pass123")).headers.get("cookie")! };
  });
  const headers = (who: Who) => ({ "content-type": "application/json", cookie: cookies[who] });
  const create = async (body: Record<string, unknown>, who: Who = "admin") => {
    const input = pickupInput(`form-${crypto.randomUUID()}`, "2099-08-14");
    const response = await (await import("@/app/api/admin/orders/external/route")).POST(new Request("http://localhost/api/admin/orders/external", { method: "POST", headers: headers(who), body: JSON.stringify({ ...input, status: "NEW", source: "PHONE", ...body }) }));
    return { status: response.status, body: await response.json() };
  };
  const edit = async (order: { id: string; version: number }, body: Record<string, unknown>, who: Who = "admin") => {
    const response = await (await import("@/app/api/admin/orders/[id]/route")).PATCH(new Request(`http://localhost/api/admin/orders/${order.id}`, { method: "PATCH", headers: headers(who), body: JSON.stringify({ expectedVersion: order.version, ...body }) }), { params: Promise.resolve({ id: order.id }) });
    return { status: response.status, body: await response.json() };
  };
  const auditDetails = async (id: string, action: string) => JSON.parse((await database.select().from(auditEntries).where(sql`${auditEntries.entityId} = ${id} and ${auditEntries.action} = ${action}`))[0].detailsJson);
  const customer = async () => (await database.select().from(customers))[0];

  it("creates an order with an agreed price only with orders.pricing and a reason, and keeps both prices in the audit log", async () => {
    const agreed = { agreedItemSubtotalCents: 2000, adjustmentReason: "Regular customer" };
    expect(await create(agreed, "staff")).toMatchObject({ status: 403, body: { code: "FORBIDDEN", message: "Permission required: orders.pricing" } });
    for (const adjustmentReason of [undefined, " x "]) expect(await create({ ...agreed, adjustmentReason })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { adjustmentReason: "REQUIRED" } } });
    for (const agreedItemSubtotalCents of [-1, 10.5, "2000"]) expect((await create({ ...agreed, agreedItemSubtotalCents })).status).toBe(422);
    expect(await database.select().from(orders)).toHaveLength(0);
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "availability-next") }))?.reservedMl).toBe(0);

    const saved = await create({ ...agreed, fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "28100", city: "Pori", deliveryFeeCents: 700 });
    expect(saved).toMatchObject({ status: 201, body: { data: { itemSubtotalCents: 2000, finalTotalCents: 2700 } } });
    expect(await auditDetails(saved.body.data.id, "order.created")).toMatchObject({ catalogItemSubtotalCents: 2500, itemSubtotalCents: 2000, adjustmentReason: "Regular customer" });
    const { GET } = await import("@/app/api/admin/orders/[id]/route");
    const hidden = await (await GET(new Request("http://localhost/api/admin/orders/x", { headers: headers("staff") }), { params: Promise.resolve({ id: saved.body.data.id }) })).json();
    expect(JSON.parse(hidden.data.audit.find((entry: { action: string }) => entry.action === "order.created").detailsJson)).toMatchObject({ adjustmentReason: "Regular customer" });
    expect(JSON.stringify(hidden.data.audit)).not.toContain("Cents");
    // The price list's own price is no agreement.
    expect(await create({ agreedItemSubtotalCents: 2500 }, "staff")).toMatchObject({ status: 201, body: { data: { itemSubtotalCents: 2500 } } });
  });

  it("makes the agreed price part of what a repeated request must match", async () => {
    const order = { idempotencyKey: "form-agreed-price-key-1", agreedItemSubtotalCents: 2000, adjustmentReason: "Regular customer" };
    const first = await create(order);
    expect((await create(order)).body.data.id).toBe(first.body.data.id);
    expect(await create({ ...order, agreedItemSubtotalCents: 1900 })).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    expect(await create({ ...order, agreedItemSubtotalCents: undefined })).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    expect(await database.select().from(orders)).toHaveLength(1);
  });

  it("creates a confirmed order only with orders.transition (#937)", async () => {
    expect(await create({ status: "CONFIRMED" }, "staff")).toMatchObject({ status: 403, body: { message: "Permission required: orders.transition" } });
    expect((await create({ status: "NEW" }, "staff")).status).toBe(201);
    expect(await create({ status: "CONFIRMED" })).toMatchObject({ status: 201, body: { data: { status: "CONFIRMED" } } });
  });

  it("changes the language, with the pickup place the order was sold with", async () => {
    await database.insert(fulfillmentLocations).values({ id: "place", shopId: "shop-main", type: "PICKUP", nameFi: "Tori", nameEn: "Market", address: "Market street 1", instructionsFi: "Portti B", instructionsEn: "Gate B", active: true, isDefault: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    const { data: order } = (await create({})).body;
    expect(order).toMatchObject({ locale: "fi", pickupName: "Tori", pickupInstructions: "Portti B" });
    await database.update(fulfillmentLocations).set({ nameEn: "New place", address: "Elsewhere 2" });
    expect((await edit(order, { locale: "sv" })).status).toBe(422);
    expect((await edit(order, { locale: "en" })).body.data).toMatchObject({ locale: "en", pickupName: "Market", pickupInstructions: "Gate B", pickupAddress: "Market street 1", version: 2 });
    expect(await auditDetails(order.id, "order.updated")).toMatchObject({ before: { locale: "fi" }, after: { locale: "en" } });
  });

  it("saves the changed address and language to the profile only when asked, and only with customers.write", async () => {
    const { data: order } = (await create({})).body;
    const before = await customer();
    const change = { fulfillmentMethod: "DELIVERY", streetAddress: "New street 5", postalCode: "28100", city: "Pori", locale: "en" };
    const save = { ...change, profileSaveIntent: "SAVE", expectedCustomerVersion: before.version };
    expect(await edit(order, save, "staff")).toMatchObject({ status: 403, body: { message: "Permission required: customers.write" } });
    // A profile somebody else changed stops the whole save.
    for (const expectedCustomerVersion of [before.version + 1, undefined]) expect(await edit(order, { ...save, expectedCustomerVersion })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({ version: 1, locale: "fi", fulfillmentMethod: "PICKUP" });

    expect(await edit(order, save)).toMatchObject({ status: 200, body: { data: { version: 2 } } });
    expect(await customer()).toMatchObject({ streetAddress: "New street 5", postalCode: "28100", city: "Pori", preferredLanguage: "en", preferredFulfillmentMethod: "DELIVERY", version: before.version + 1 });
    expect((await edit({ ...order, version: 2 }, { streetAddress: "Other street 9" })).status).toBe(200);
    expect((await customer()).streetAddress).toBe("New street 5");
  });

  it("saves nothing when the profile cannot be told apart", async () => {
    const { data: order } = (await create({})).body;
    await create({ customerName: "Somebody Else", mobile: "+358409999999", email: "else@example.com" });
    const { version } = (await database.query.customers.findFirst({ where: eq(customers.id, order.customerId) }))!;
    expect(await edit(order, { mobile: "+358409999999", profileSaveIntent: "SAVE", expectedCustomerVersion: version })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    await database.update(orders).set({ customerId: null }).where(eq(orders.id, order.id));
    expect(await edit(order, { locale: "en", profileSaveIntent: "SAVE", expectedCustomerVersion: version })).toMatchObject({ status: 409, body: { code: "CUSTOMER_IDENTITY_AMBIGUOUS" } });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({ mobile: "+358401234567", locale: "fi", version: 1 });
  });
});

describe("effective permission list", () => {
  it("matches hasUserPermission for every role and for a revoked default", async () => {
    const { PERMISSIONS } = await import("@/lib/permissions");
    for (const role of ["MANAGER", "STAFF", "CONTENT_CREATOR"] as const) await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `list-${role.toLowerCase()}@example.com`, password: "Staff!pass123", role, id: `list-${role}` });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "list-revoked@example.com", password: "Staff!pass123", role: "STAFF", id: "list-revoked" });
    await setTestPermission(database, { userId: "list-revoked", permission: "orders.update", granted: false });

    const actors = [["list-admin", "ADMIN"], ["list-MANAGER", "MANAGER"], ["list-STAFF", "STAFF"], ["list-CONTENT_CREATOR", "CONTENT_CREATOR"], ["list-revoked", "STAFF"]] as const;
    for (const [id, role] of actors) {
      const actor = { id, role, shopId: "shop-main" };
      const listed = new Set(await listUserPermissions(database, actor));
      for (const permission of PERMISSIONS) expect(listed.has(permission), `${id} ${permission}`).toBe(await hasUserPermission(database, actor, permission));
    }
    expect(await listUserPermissions(database, { id: "list-revoked", role: "STAFF", shopId: "shop-main" })).not.toContain("orders.update");
    expect(await listUserPermissions(database, { id: "list-STAFF", role: "STAFF", shopId: "shop-main" })).toContain("orders.update");
  });
});

describe("product module", () => {
  it("returns product detail with impact and availability rows in one scoped query", async () => {
    const result = await getAdminProductDetail(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } }, "product-berries");

    expect(result).toMatchObject({ product: { id: "product-berries" }, impact: { openOrders: expect.any(Number), plannedDays: expect.any(Number) } });
  });

  it("rejects product detail queries with a mismatched actor/shop context", async () => {
    await expect(getAdminProductDetail(database, { actor: { id: "other-admin", role: "ADMIN", shopId: "shop-other" }, shop: { id: "shop-main" } }, "product-berries"))
      .rejects.toThrow("Admin action context shop mismatch");
  });
  it("creates a bilingual product with a package and refuses deletion after use", async () => {
    const created = await createProduct(database, {
      code: "MUSHROOMS", slug: "mushrooms", nameFi: "Sienet", nameEn: "Mushrooms",
      descriptionFi: "Metsäsieniä", descriptionEn: "Forest mushrooms", availableFrom: "2099-08-13", availableThrough: "2099-09-30", active: true,
      packages: [{ labelFi: "Kilo", labelEn: "Kilogram", volumeMl: 1000, priceCents: 1200, active: true }],
    });
    expect(created.product.descriptionFi).toBe("Metsäsieniä");
    expect(created.packages).toHaveLength(1);
    await expect(createProduct(database, {
      code: "MUSHROOMS", slug: "another", nameFi: "Toiset", nameEn: "Other", descriptionFi: "", descriptionEn: "",
      availableFrom: "2099-08-13", availableThrough: "2099-09-30", active: true,
      packages: [{ labelFi: "Kilo", labelEn: "Kilogram", volumeMl: 1000, priceCents: 1200, active: true }],
    })).rejects.toMatchObject({ code: "DUPLICATE_PRODUCT" });
    await expect(deleteProduct(database, "product-berries")).rejects.toMatchObject({ code: "PRODUCT_IN_USE" });
    await expect(deleteProduct(database, created.product.id)).resolves.toMatchObject({ deleted: true });
  });

  it.each(["harvest", "image", "review"] as const)("refuses to delete a product that has only a %s, and deletes it once that is gone (#727)", async (link) => {
    const { product } = await createProduct(database, {
      code: "LINKED", slug: "linked", nameFi: "Puolukka", nameEn: "Lingonberry", descriptionFi: "", descriptionEn: "",
      availableFrom: "2099-08-13", availableThrough: "2099-09-30", active: true,
      packages: [{ labelFi: "Kilo", labelEn: "Kilogram", volumeMl: 1000, priceCents: 1200, active: true }],
    });
    const now = "2026-01-01T00:00:00.000Z";
    const row = { id: "linked-row", shopId: "shop-main", productId: product.id };
    if (link === "harvest") await database.insert(harvestSeasons).values({ ...row, nameFi: "Syksy", nameEn: "Autumn", startDate: "2099-08-13", endDate: "2099-09-30", createdAt: now, updatedAt: now });
    if (link === "image") {
      await database.insert(mediaAssets).values({ id: "asset-linked", shopId: "shop-main", url: "/linked.jpg", pathname: "linked.jpg", mimeType: "image/jpeg", sizeBytes: 1, altFi: "Puolukka", altEn: "Lingonberry", createdAt: now });
      await database.insert(mediaAttachments).values({ ...row, assetId: "asset-linked" });
    }
    if (link === "review") await database.insert(reviews).values({ ...row, displayName: "Buyer", rating: 5, originalText: "Fresh berries", createdAt: now, updatedAt: now });

    await expect(deleteProduct(database, product.id)).rejects.toMatchObject({ code: "PRODUCT_IN_USE", status: 409 });
    expect(await database.select().from(packages).where(eq(packages.productId, product.id))).toHaveLength(1);

    await database.delete({ harvest: harvestSeasons, image: mediaAttachments, review: reviews }[link]);
    await expect(deleteProduct(database, product.id)).resolves.toMatchObject({ deleted: true });
  });

  it.each(["none", "image", "review"] as const)("treats an attachment to another shop's asset as no reference when deleting a product, with other link: %s (#915)", async (link) => {
    const { product } = await createProduct(database, {
      code: "BROKEN", slug: "broken", nameFi: "Karpalo", nameEn: "Cranberry", descriptionFi: "", descriptionEn: "",
      availableFrom: "2099-08-13", availableThrough: "2099-09-30", active: true,
      packages: [{ labelFi: "Kilo", labelEn: "Kilogram", volumeMl: 1000, priceCents: 1200, active: true }],
    });
    const now = "2026-01-01T00:00:00.000Z";
    const asset = { url: "/x.jpg", pathname: "x.jpg", mimeType: "image/jpeg", sizeBytes: 1, altFi: "Kuva", altEn: "Image", createdAt: now };
    await database.insert(mediaAssets).values({ ...asset, id: "foreign-asset", shopId: "shop-other" });
    await database.insert(mediaAttachments).values({ id: "broken-attachment", shopId: "shop-main", productId: product.id, assetId: "foreign-asset" });
    if (link === "image") {
      await database.insert(mediaAssets).values({ ...asset, id: "valid-asset", shopId: "shop-main" });
      await database.insert(mediaAttachments).values({ id: "valid-attachment", shopId: "shop-main", productId: product.id, assetId: "valid-asset", sortOrder: 1 });
    }
    if (link === "review") await database.insert(reviews).values({ id: "review-row", shopId: "shop-main", productId: product.id, displayName: "Buyer", rating: 5, originalText: "Fresh berries", createdAt: now, updatedAt: now });
    const attachments = () => database.select({ id: mediaAttachments.id }).from(mediaAttachments).where(eq(mediaAttachments.productId, product.id));
    const deletions = () => database.select().from(auditEntries).where(eq(auditEntries.action, "product.deleted"));

    if (link === "none") {
      await expect(deleteProduct(database, product.id)).resolves.toMatchObject({ deleted: true });
      expect(await attachments()).toEqual([]);
      expect(await database.query.products.findFirst({ where: eq(products.id, product.id) })).toBeUndefined();
      const [audit] = await deletions();
      expect(JSON.parse(audit.detailsJson)).toEqual({ brokenMediaAttachmentsRemoved: 1 });
      expect(audit.detailsJson).not.toContain("shop-other");
    } else {
      await expect(deleteProduct(database, product.id)).rejects.toMatchObject({ code: "PRODUCT_IN_USE", status: 409 });
      expect((await attachments()).map((row) => row.id).sort()).toEqual(link === "image" ? ["broken-attachment", "valid-attachment"] : ["broken-attachment"]);
      expect(await deletions()).toEqual([]);
    }
    expect(await database.query.mediaAssets.findFirst({ where: eq(mediaAssets.id, "foreign-asset") })).toMatchObject({ shopId: "shop-other", altFi: "Kuva" });
  });
});

describe("availability planning", () => {
  it("previews capacity and close/reopen impact without mutating the row", async () => {
    const preview = await previewAvailabilityUpdate(database, { id: "availability-main", expectedVersion: 1, capacityMl: 4000, manualSoldOut: false, acceptsOrders: false });
    expect(preview.impact.capacityDeltaMl).toBe(-1000);
    expect(preview.impact.closesOrders).toBe(true);
    expect(preview.impact.canApply).toBe(true);
    const unchanged = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });
    expect(unchanged?.capacityMl).toBe(5000);
    expect(unchanged?.acceptsOrders).toBe(true);
  });

  it("previews create and overwrite operations without mutating the planning window", async () => {
    const preview = await previewAvailabilityPlan(database, {
      productId: "product-berries", frequency: "DAY", startDate: "2099-08-13", endDate: "2099-08-15", capacityMl: 9000,
    });
    const unchanged = await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") });

    expect(preview.summary).toEqual({ creates: 1, overwrites: 2, blocked: 0 });
    expect(preview.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ date: "2099-08-13", operation: "OVERWRITE", currentCapacityMl: 5000, nextCapacityMl: 9000, version: 1 }),
      expect.objectContaining({ date: "2099-08-15", operation: "CREATE", currentCapacityMl: null, nextCapacityMl: 9000 }),
    ]));
    expect(unchanged?.capacityMl).toBe(5000);

    await submitOrder(database, pickupInput("blocked-plan-preview"));
    const blocked = await previewAvailabilityPlan(database, {
      productId: "product-berries", frequency: "CUSTOM", startDate: "2099-08-13", endDate: "2099-08-13", dates: ["2099-08-13"], capacityMl: 1,
    });
    expect(blocked.summary.blocked).toBe(1);
    expect(blocked.entries[0]).toMatchObject({ canApply: false, reservedMl: 5000 });
  });

  it("plans daily dates, creates missing rows, and protects reservations", async () => {
    await submitOrder(database, pickupInput("planner-reservation"));
    const planInput = {
      productId: "product-berries", frequency: "DAY" as const, startDate: "2099-08-13", endDate: "2099-08-15",
      capacityMl: 12000, manualSoldOut: true, soldOutReason: "Picker unavailable", actor: "manager@example.fi",
    };
    const preview = await previewAvailabilityPlan(database, planInput);
    const planned = await planAvailability(database, {
      ...planInput,
      expectedRows: preview.entries.map(({ date, availabilityId, version }) => ({ date, availabilityId, version })),
    });
    expect(planned).toHaveLength(3);
    expect(planned.every((row) => row.capacityMl === 12000 && row.manualSoldOut)).toBe(true);
    expect((await database.query.availability.findFirst({ where: eq(availability.businessDate, "2099-08-15") }))?.reservedMl).toBe(0);
    expect((await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "availability.planned") }))?.actor).toBe("manager@example.fi");
    const blockedPlan = {
      productId: "product-berries", frequency: "CUSTOM" as const, startDate: "2099-08-13", endDate: "2099-08-13",
      dates: ["2099-08-13"], capacityMl: 1, manualSoldOut: false,
    };
    const blockedPreview = await previewAvailabilityPlan(database, blockedPlan);
    await expect(planAvailability(database, {
      ...blockedPlan,
      expectedRows: blockedPreview.entries.map(({ date, availabilityId, version }) => ({ date, availabilityId, version })),
    })).rejects.toMatchObject({ code: "BELOW_RESERVED" });
  });
});

describe("order operations", () => {
  it("returns the complete scoped order edit query contract", async () => {
    const receipt = await submitOrder(database, pickupInput("order-edit-query"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const result = await getAdminOrderEditData(database, { actor: { id: "admin", role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } }, order.id);

    expect(result.detail.order.id).toBe(order.id);
    expect(result.products.length).toBeGreaterThan(0);
  });
  it("returns filtered queue read models", async () => {
    const actor = { id: "admin", role: "ADMIN" as const, shopId: "shop-main", email: "admin@metsanilo.fi" };
    const created = await createExternalOrder(database, { ...pickupInput("queue-preview"), shopId: "shop-main", actor, source: "PHONE", status: "CONFIRMED" });
    const queue = await getOrderQueue(database, { productId: "product-berries", from: "2099-08-13", to: "2099-08-13" });
    expect(queue.total).toBe(1);
    expect(queue.picking[0]?.id).toBe(created.id);

  });

  it("creates external and historical orders without customer email automation", async () => {
    const actor = { id: "admin", role: "ADMIN" as const, shopId: "shop-main", email: "admin@metsanilo.fi" };
    const external = await createExternalOrder(database, { ...pickupInput("external-placeholder"), shopId: "shop-main", actor, source: "PHONE", status: "NEW" });
    expect(external.orderSource).toBe("PHONE");
    const historical = await createHistoricalOrder(database, { idempotencyKey: crypto.randomUUID(), productId: "product-berries", packageId: "package-5l", quantity: 1, fulfillmentDate: "2026-08-12", fulfillmentMethod: "PICKUP", customerName: "Test Customer", mobile: "+358401234567", completedStatus: "PICKED_UP", completedAt: "2026-08-12T12:00:00.000Z", source: "OTHER", reason: "Paper record from launch", paymentAmountCents: 2500 });
    expect(historical.historicalEntry).toBe(true);
    const jobs = await database.select().from(outboxJobs);
    expect(jobs).toHaveLength(0);
  });

  it("supports date override permission for external orders on past or closed dates", async () => {
    const actor = { id: "admin", role: "ADMIN" as const, shopId: "shop-main", email: "admin@metsanilo.fi" };
    await expect(
      createExternalOrder(database, { ...pickupInput("external-closed", "2020-01-01"), shopId: "shop-main", actor, source: "PHONE", status: "NEW", allowDateOverride: false })
    ).rejects.toMatchObject({ code: "DATE_CLOSED" });

    const overrideOrder = await createExternalOrder(database, { ...pickupInput("external-override", "2020-01-01"), shopId: "shop-main", actor, source: "PHONE", status: "NEW", allowDateOverride: true });
    expect(overrideOrder.fulfillmentDate).toBe("2020-01-01");
  });

  it("matches repeat customers and flags another name for review", async () => {
    const first = await submitOrder(database, pickupInput("customer-match-one"));
    const second = await submitOrder(database, { ...pickupInput("customer-match-two"), fulfillmentDate: "2099-08-14" });
    const firstRow = (await database.query.orders.findFirst({ where: eq(orders.publicReference, first.publicReference) }))!;
    const secondRow = (await database.query.orders.findFirst({ where: eq(orders.publicReference, second.publicReference) }))!;
    expect(firstRow.customerId).toBe(secondRow.customerId);
    expect(await database.select().from(customers)).toHaveLength(1);
    await database.update(availability).set({ capacityMl: 100_000 });
    // A new email with the same name and number is the same customer (#1177).
    const newEmail = await submitOrder(database, { ...pickupInput("customer-new-email"), fulfillmentDate: "2099-08-13", email: "different@example.com" });
    expect((await database.query.orders.findFirst({ where: eq(orders.publicReference, newEmail.publicReference) }))!).toMatchObject({ customerId: firstRow.customerId, email: "different@example.com" });
    const conflict = await submitOrder(database, { ...pickupInput("customer-conflict"), fulfillmentDate: "2099-08-14", customerName: "Somebody Else" });
    const conflictRow = (await database.query.orders.findFirst({ where: eq(orders.publicReference, conflict.publicReference) }))!;
    expect(conflictRow.customerId).toBeNull();
    expect((await getManagerOrder(database, conflictRow.id)).identityReview?.reason).toBe("ANOTHER_NAME");
    expect(await database.select().from(customers)).toHaveLength(1);
  });

  it("supports MobilePay and blocks disabled payment methods", async () => {
    const receipt = await submitOrder(database, pickupInput("mobilepay-order"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    await setPaymentMethod(database, "MOBILEPAY", false, "manager");
    await expect(recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 2500, method: "MOBILEPAY" })).rejects.toMatchObject({ code: "PAYMENT_METHOD_DISABLED" });
    await setPaymentMethod(database, "MOBILEPAY", true, "manager");
    await expect(recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 2500, method: "MOBILEPAY" })).resolves.toMatchObject({ method: "MOBILEPAY" });
    expect((await listPaymentMethods(database)).find((method) => method.method === "MOBILEPAY")?.enabled).toBe(true);
  });

  it("moves today confirmed orders to picking through the durable automation runner", async () => {
    const receipt = await submitOrder(database, { ...pickupInput("automation-order", "2099-08-13"), email: "notify@example.com" });
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const confirmed = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    const waiting = await submitOrder(database, pickupInput("automation-overdue", "2099-08-14"));
    const waitingOrder = (await database.query.orders.findFirst({ where: eq(orders.publicReference, waiting.publicReference) }))!;
    const result = await runAutomation(database, new Date("2099-08-13T10:00:00.000Z"));
    expect(result.picking).toBe(1);
    expect(result.overdueReminders).toBe(1);
    expect(await database.select().from(notifications).where(eq(notifications.eventKey, `order:${waitingOrder.id}:new-overdue:v1`))).toHaveLength(1);
    expect((await database.query.orders.findFirst({ where: eq(orders.id, confirmed.id) }))?.status).toBe("PICKING");
    const jobs = await database.select().from(outboxJobs);
    expect(jobs).toHaveLength(0);
    const run = await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "automation.run_started") });
    expect(run).toMatchObject({ actor: "system", entityType: "automation_run", entityId: result.runId });
    expect(JSON.parse(run!.detailsJson)).toEqual({ trigger: "SCHEDULED", businessDate: "2099-08-13" });
    const transition = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id))).find((entry) => entry.action === "order.status_changed" && entry.detailsJson.includes("\"to\":\"PICKING\""));
    expect(transition?.actor).toBe("system");
    expect(JSON.parse(transition!.detailsJson).automationRun).toEqual({ id: result.runId, trigger: "SCHEDULED" });
  });

  describe("when a run cannot move every order (#816)", () => {
    const at = new Date("2099-08-13T10:00:00.000Z");
    let today: Array<typeof orders.$inferSelect>;
    let waiting: typeof orders.$inferSelect;
    const saved = async (publicReference: string) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    const statuses = async () => Promise.all(today.map(async ({ publicReference }) => (await saved(publicReference)).status));
    const steps = async () => (await database.select().from(auditEntries).where(eq(auditEntries.action, "order.status_changed"))).filter(({ detailsJson }) => JSON.parse(detailsJson).to === "PICKING").map(({ entityId }) => entityId).sort();
    /** Runs `change` after the run has read its list, just before it moves the first order. */
    const beforeFirstMove = (change: () => Promise<unknown>) => {
      const { transaction } = database;
      vi.spyOn(database, "transaction").mockImplementationOnce(async (...args) => { await change(); return transaction.apply(database, args); });
    };

    beforeEach(async () => {
      await database.update(availability).set({ capacityMl: 100_000 });
      today = [];
      for (const key of ["run-one", "run-two", "run-three"]) {
        const order = await saved((await submitOrder(database, pickupInput(key))).publicReference);
        today.push(await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version }));
      }
      waiting = await saved((await submitOrder(database, pickupInput("run-waiting", "2099-08-14"))).publicReference);
    });
    afterEach(() => vi.restoreAllMocks());

    it.each([["first", [0]], ["middle", [1]], ["last", [2]], ["every", [0, 1, 2]]])("goes on past the %s order that someone changed, names it, and a second run moves only that", async (_name, changed) => {
      beforeFirstMove(async () => { for (const index of changed) await database.update(orders).set({ version: sql`${orders.version} + 1` }).where(eq(orders.id, today[index].id)); });
      const result = await runAutomation(database, at);
      expect(result).toMatchObject({ picking: 3 - changed.length, overdueReminders: 1 });
      expect(result.notMoved).toHaveLength(changed.length);
      expect(result.notMoved).toEqual(expect.arrayContaining(changed.map((index) => ({ id: today[index].id, publicReference: today[index].publicReference, code: "STALE_VERSION", reason: "Order changed" }))));
      expect(await statuses()).toEqual(today.map((_order, index) => changed.includes(index) ? "CONFIRMED" : "PICKING"));
      expect(await database.select().from(notifications).where(eq(notifications.eventKey, `order:${waiting.id}:new-overdue:v1`))).toHaveLength(1);

      expect(await runAutomation(database, at)).toMatchObject({ picking: changed.length, notMoved: [] });
      expect(await steps()).toEqual(today.map(({ id }) => id).sort());
    });

    it("leaves an order whose customer asks to cancel during the run, and does not call it changed by someone else (#1505)", async () => {
      beforeFirstMove(() => database.update(orders).set({ cancelAskedAt: at.toISOString(), version: sql`${orders.version} + 1` }).where(eq(orders.id, today[1].id)));
      expect(await runAutomation(database, at)).toMatchObject({ picking: 2, askedToCancel: 1, notMoved: [] });
      expect(await statuses()).toEqual(["PICKING", "CONFIRMED", "PICKING"]);
    });

    it("names an order that staff moved during the run as changed, also when its customer asks to cancel (#1505)", async () => {
      beforeFirstMove(() => database.update(orders).set({ status: "PICKING", cancelAskedAt: at.toISOString(), version: sql`${orders.version} + 1` }).where(eq(orders.id, today[1].id)));
      expect(await runAutomation(database, at)).toMatchObject({ picking: 2, askedToCancel: 0, notMoved: [{ id: today[1].id, code: "STALE_VERSION" }] });
    });

    it("still fails when the database does, and the next run finishes", async () => {
      beforeFirstMove(async () => { throw new Error("connection lost"); });
      await expect(runAutomation(database, at)).rejects.toThrow("connection lost");
      expect(await runAutomation(database, at)).toMatchObject({ picking: 3, notMoved: [] });
    });

    it("moves and reminds once when two runs overlap", async () => {
      // As on Turso: somebody who reads does not lock out the one who writes.
      await database.run("PRAGMA journal_mode = WAL");
      const runs = await Promise.all([runAutomation(database, at), runAutomation(database, at)]);
      expect(runs[0].picking + runs[1].picking).toBe(3);
      expect(await statuses()).toEqual(["PICKING", "PICKING", "PICKING"]);
      expect(await steps()).toEqual(today.map(({ id }) => id).sort());
      expect(await database.select().from(notifications).where(eq(notifications.category, "NEW_ORDER_OVERDUE"))).toHaveLength(1);
    });
  });

  it("records the operator who started a manual automation run on the run and its transitions", async () => {
    vi.useFakeTimers({ now: new Date("2099-08-13T10:00:00.000Z"), toFake: ["Date"] });
    try {
      const receipt = await submitOrder(database, pickupInput("manual-automation-order", "2099-08-13"));
      const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
      await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
      const result = await runAdminAutomation(database, { actor: { id: "usr_ops", role: "STAFF", shopId: "shop-main" }, shop: { id: "shop-main" } });
      expect(result.picking).toBe(1);
      const run = await database.query.auditEntries.findFirst({ where: eq(auditEntries.action, "automation.run_started") });
      expect(run).toMatchObject({ actor: "usr_ops", entityId: result.runId });
      expect(JSON.parse(run!.detailsJson).trigger).toBe("MANUAL");
      const transition = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id))).find((entry) => entry.action === "order.status_changed" && entry.detailsJson.includes("\"to\":\"PICKING\""));
      expect(transition?.actor).toBe("system");
      expect(JSON.parse(transition!.detailsJson).automationRun).toEqual({ id: result.runId, trigger: "MANUAL", initiatedBy: "usr_ops" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the same payment status after refunds in the detail, the list and the CSV export (#523)", async () => {
    const cookie = (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "refund-admin@example.com", password: "Admin!pass123", role: "ADMIN", id: "refund-admin" })).headers.get("cookie")!;
    const { GET: exportOrders } = await import("@/app/api/admin/orders/export/route");
    const receipt = await submitOrder(database, pickupInput("refund-lifecycle"));
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKING", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "READY", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKED_UP", expectedVersion: order.version });
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 2500, method: "CASH" });
    const everywhere = async () => {
      const detail = (await getManagerOrder(database, order.id)).paymentSummary;
      const [row] = (await searchManagerOrders(database, parseAdminListQuery(new Request("http://localhost?page=1&pageSize=50")))).items.filter((item) => item.id === order.id);
      const csv = await (await exportOrders(new Request(`http://localhost/api/admin/orders/export?ids=${order.id}`, { headers: { cookie } }))).text();
      const header = csv.split("\n")[0].split(",");
      const cells = csv.split("\n")[1].split(",");
      return {
        detail: { status: detail.status, outstandingCents: detail.outstandingCents },
        list: { status: row.paymentStatus, outstandingCents: row.outstandingCents, paidCents: row.paidCents, refundedCents: row.refundedCents },
        csv: cells[header.indexOf("Payment Status")],
      };
    };
    // A partial refund on a paid, completed order is a concession: it doesn't reopen a balance.
    await recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 500, method: "CASH", reason: "Quality adjustment" });
    expect(await everywhere()).toEqual({
      detail: { status: "PARTIALLY_REFUNDED", outstandingCents: 0 },
      list: { status: "PARTIALLY_REFUNDED", outstandingCents: 0, paidCents: 2500, refundedCents: 500 },
      csv: "\"PARTIALLY_REFUNDED\"",
    });
    await recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 2000, method: "CASH", reason: "Final refund" });
    expect((await getManagerOrder(database, order.id)).order.status).toBe("REFUNDED");
    expect(await everywhere()).toEqual({
      detail: { status: "REFUNDED", outstandingCents: 0 },
      list: { status: "REFUNDED", outstandingCents: 0, paidCents: 2500, refundedCents: 2500 },
      csv: "\"REFUNDED\"",
    });
  });

  it.each([["PICKUP", "PICKED_UP"], ["DELIVERY", "DELIVERED"]] as const)("refuses REFUNDED as a status change on a completed %s order for every role; only a full refund sets it (#768)", async (fulfillmentMethod, status) => {
    const { POST: updateStatus } = await import("@/app/api/admin/orders/[id]/status/route");
    const receipt = await submitOrder(database, pickupInput(`refund-status-${fulfillmentMethod}`));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    await database.update(orders).set({ status, fulfillmentMethod, deliveryFeeCents: 0, completedAt: new Date().toISOString() }).where(eq(orders.id, order.id));
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 2500, method: "CASH" });
    const state = async () => ({ order: await database.query.orders.findFirst({ where: eq(orders.id, order.id) }), payments: await database.select().from(orderPayments), audit: (await database.select().from(auditEntries)).filter((entry) => entry.entityId === order.id), days: await database.select().from(availability) });
    const before = await state();
    const send = (cookie: string | null, expectedVersion: number) => updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
      method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ status: "REFUNDED", expectedVersion, reason: "Marked by hand" }),
    }), { params: Promise.resolve({ id: order.id }) });

    expect((await send(null, order.version)).status).toBe(401);
    for (const role of ["ADMIN", "MANAGER", "STAFF"] as const) {
      const cookie = (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `status-${role.toLowerCase()}@example.com`, password: "Admin!pass123", role, id: `status-${role}` })).headers.get("cookie")!;
      const refused = await send(cookie, order.version);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ code: "INVALID_TRANSITION", message: expect.stringContaining("Record Refund"), correlationId: expect.any(String) });
      expect(await (await send(cookie, order.version + 1)).json()).toMatchObject({ code: "STALE_VERSION" });
    }
    expect(await state()).toEqual(before);

    await recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 1000, method: "CASH", reason: "Soft berries" });
    expect((await state()).order).toMatchObject({ status, version: order.version });
    await recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 1500, method: "CASH", reason: "Soft berries" });
    expect((await state()).order).toMatchObject({ status: "REFUNDED", version: order.version + 1 });
  });

  it("[ORD-03] Staff can confirm only after saying how they contacted the customer", async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    for (const contactChannel of ["PHONE", "SMS", "WHATSAPP", "FACEBOOK"] as const) {
      const receipt = await submitOrder(database, pickupInput(`contact-${contactChannel}`));
      const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
      const move = (input: Omit<Parameters<typeof transitionOrder>[1], "actor" | "orderId">) => transitionOrder(database, { actor: "test-actor", orderId: order.id, ...input });

      await expect(move({ status: "CONFIRMED", expectedVersion: order.version })).rejects.toMatchObject({ code: "CONTACT_REQUIRED", status: 422 });
      expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toEqual(order);

      const confirmed = await move({ status: "CONFIRMED", contactChannel, expectedVersion: order.version });
      expect(confirmed).toMatchObject({ contactChannel, contactedBy: "test-actor", contactedAt: expect.any(String) });
      // Only the confirmation says how the customer was contacted.
      await move({ status: "PICKING", contactChannel: contactChannel === "PHONE" ? "SMS" : "PHONE", expectedVersion: confirmed.version });
      expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({ status: "PICKING", contactChannel, contactedAt: confirmed.contactedAt });
      const audit = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id))).filter(({ action }) => action === "order.status_changed").map(({ detailsJson }) => JSON.parse(detailsJson));
      expect(audit.find(({ to }) => to === "CONFIRMED")).toMatchObject({ from: "NEW", contactChannel });
      expect(audit.find(({ to }) => to === "PICKING")).not.toHaveProperty("contactChannel");
    }
  });

  it("follows pickup fulfillment states without releasing reserved capacity", async () => {
    const receipt = await submitOrder(database, pickupInput("full-pickup-lifecycle"));
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKING", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "READY", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKED_UP", expectedVersion: order.version });
    expect(order.status).toBe("PICKED_UP");
    expect(order.completedAt).toBeTruthy();
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))?.reservedMl).toBe(5000);
  });

  it("releases capacity for a confirmed business cancellation", async () => {
    const receipt = await submitOrder(database, pickupInput("confirmed-cancellation"));
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CANCELLED", expectedVersion: order.version, reason: "Business unavailable" });
    expect(order.status).toBe("CANCELLED");
    expect((await database.query.availability.findFirst({ where: eq(availability.id, "availability-main") }))?.reservedMl).toBe(0);
  });

  /** Submits a 5 L order on its own date and walks it to `start`; delivery orders get a fee so they can be dispatched. */
  async function orderAt(start: "NEW" | "CONFIRMED" | "PICKING" | "READY" | "OUT_FOR_DELIVERY", method: "PICKUP" | "DELIVERY", key: string) {
    const input = method === "PICKUP"
      ? pickupInput(key)
      : { ...pickupInput(key, "2099-08-14"), fulfillmentMethod: "DELIVERY" as const, streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" };
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, (await submitOrder(database, input)).publicReference) }))!;
    if (method === "DELIVERY") order = { ...order, ...(await setDeliveryFee(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 500 })) };
    const path = ["CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY"] as const;
    for (const status of path.slice(0, ["NEW", ...path].indexOf(start))) {
      order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status, contactChannel: "PHONE", expectedVersion: order.version });
    }
    return order;
  }
  const reservedOn = async (date: string) => (await database.select().from(availability).where(eq(availability.businessDate, date)))[0]!.reservedMl;

  it.each([
    ["NEW", "PICKUP", "CUSTOMER_DECLINED"],
    ["CONFIRMED", "PICKUP", "CANCELLED_BY_CUSTOMER"],
    ["PICKING", "PICKUP", "CANCELLED"],
    ["PICKING", "PICKUP", "CANCELLED_BY_CUSTOMER"],
    ["READY", "PICKUP", "CANCELLED"],
    ["READY", "PICKUP", "CANCELLED_BY_CUSTOMER"],
    ["READY", "PICKUP", "REJECTED"],
    ["READY", "PICKUP", "NO_SHOW"],
    ["OUT_FOR_DELIVERY", "DELIVERY", "CANCELLED_BY_CUSTOMER"],
    ["OUT_FOR_DELIVERY", "DELIVERY", "REJECTED"],
    ["OUT_FOR_DELIVERY", "DELIVERY", "NO_SHOW"],
  ] as const)("releases capacity when a %s %s order exits to %s (#528)", async (start, method, exit) => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const order = await orderAt(start, method, `late-${start}-${exit}`);
    const reservedBefore = await reservedOn(order.fulfillmentDate);
    expect(reservedBefore).toBe(5000);

    const exited = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: exit, expectedVersion: order.version, reason: "Late exit" });

    expect(exited.status).toBe(exit);
    expect(await reservedOn(order.fulfillmentDate)).toBe(0);
    const released = (await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id))).filter((entry) => entry.action === "capacity.released");
    expect(released.map((entry) => JSON.parse(entry.detailsJson))).toEqual([{ volumeMl: 5000, reason: "Late exit" }]);
  });

  it("refuses a late no-show whose reservation is missing and leaves the order unchanged (#528)", async () => {
    const order = await orderAt("READY", "PICKUP", "late-no-show-conflict");
    await database.update(availability).set({ reservedMl: 0 });

    await expect(transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "NO_SHOW", expectedVersion: order.version, reason: "Did not come" }))
      .rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toMatchObject({ status: "READY", version: order.version });
  });

  it("releases capacity when an unpaid out-for-delivery order is deleted (#528)", async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const order = await orderAt("OUT_FOR_DELIVERY", "DELIVERY", "late-delete");

    await deleteManagerOrder(database, { orderId: order.id, publicReference: order.publicReference, reason: "Test order", actor: "test-actor" });

    expect(await reservedOn(order.fulfillmentDate)).toBe(0);
  });

  it("sets a manual delivery fee, records payment, and adds a note", async () => {
    const receipt = await submitOrder(database, {
      ...pickupInput("delivery-operations", "2099-08-14"), fulfillmentMethod: "DELIVERY",
      streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki",
    });
    await expect(recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!.id, amountCents: 2500, method: "CARD" })).rejects.toMatchObject({ code: "DELIVERY_FEE_PENDING" });
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const updated = await setDeliveryFee(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 500 });
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: 3000, method: "CARD", reference: "terminal-1" });
    await addOrderNote(database, { actor: "test-actor", orderId: order.id, body: "Customer called about delivery." });
    const detail = await getManagerOrder(database, order.id);
    expect(updated.finalTotalCents).toBe(3000);
    expect(detail.payments).toHaveLength(1);
    expect(detail.notes[0]?.body).toContain("delivery");
    expect(await database.select().from(orderPayments)).toHaveLength(1);
  });

  it("finds a just created order for its confirmation in its own shop only (#824)", async () => {
    const { publicReference } = await submitOrder(database, pickupInput("created-notice"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    expect(await findCreatedOrder(database, order.id)).toEqual({ id: order.id, publicReference, fulfillmentDate: order.fulfillmentDate });
    process.env.SHOP_ID = "shop-other";
    resetEnvForTests();
    expect(await findCreatedOrder(database, order.id)).toBeUndefined();
  });

  it("deletes an unpaid order and blocks deletion if payments exist", async () => {
    const { deleteManagerOrder } = await import("@/domain/orders");
    const receipt = await submitOrder(database, pickupInput("delete-test"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const notification = await database.query.notifications.findFirst({ where: eq(notifications.orderId, order.id) });
    if (!notification) throw new Error("Expected order creation to retain its notification");
    
    // Delete unpaid order -> success
    const result = await deleteManagerOrder(database, { orderId: order.id, publicReference: order.publicReference, reason: "Test order", actor: "test-actor" });
    expect(result.success).toBe(true);
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toBeUndefined();
    expect(await database.query.notifications.findFirst({ where: eq(notifications.id, notification.id) })).toBeDefined();
    const history = await listNotifications(database, { state: "ALL" }, { actorId: "test-admin", canReadOrders: true });
    expect(history.items.find((item) => item.id === notification.id)).toMatchObject({
      relatedOrderState: "UNAVAILABLE",
      deepLink: null,
    });

    // Create another order and record payment
    const receipt2 = await submitOrder(database, pickupInput("delete-blocked"));
    const order2 = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt2.publicReference) }))!;
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order2.id, amountCents: 2500, method: "CASH" });

    // Deleting order with payments -> throws PAYMENT_EXISTS error
    await expect(deleteManagerOrder(database, { orderId: order2.id, publicReference: order2.publicReference, reason: "Test order", actor: "test-actor" })).rejects.toMatchObject({ code: "PAYMENT_EXISTS" });
  });

  it("deletes an order only with its own number and a reason, and keeps the reason in the audit log (#1120)", async () => {
    const { publicReference: number } = await submitOrder(database, pickupInput("delete-number"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, number) }))!;
    const attempt = (publicReference: string, reason: string) => deleteManagerOrder(database, { orderId: order.id, publicReference, reason, actor: "test-actor" });
    const before = await database.select().from(availability);
    for (const [publicReference, reason] of [["R-0000000000", "Test order"], ["", "Test order"], [number, " "], [number, "x"], [number, "x".repeat(501)]]) {
      await expect(attempt(publicReference, reason)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });
    }
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toBeDefined();
    expect(await database.select().from(availability)).toEqual(before);

    await attempt(` ${number.toLowerCase()} `, "  Test order ");
    const [entry] = await database.select().from(auditEntries).where(and(eq(auditEntries.entityId, order.id), eq(auditEntries.action, "order.permanently_deleted")));
    expect(entry.actor).toBe("test-actor");
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ publicReference: number, reason: "Test order" });
  });

  it("deletes an order with a linked review, alone and in a batch, and keeps the review (#738)", async () => {
    await database.update(availability).set({ capacityMl: 100_000 });
    const place = async (key: string) => {
      const { publicReference } = await submitOrder(database, pickupInput(key));
      return (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    };
    const [alone, first, second, other] = [await place("review-alone"), await place("review-batch-1"), await place("review-batch-2"), await place("review-kept")];
    const written = "2026-08-01T10:00:00.000Z";
    const review = (id: string, order: typeof alone, customerId: string | null) => ({
      id, shopId: "shop-main", orderId: order.id, customerId, fulfillmentDate: order.fulfillmentDate, displayName: "Buyer", reviewerName: "Buyer", rating: 4, originalText: "Fresh berries", displayText: "Fresh berries",
      status: "APPROVED" as const, featured: true, verifiedBuyer: true, verificationType: "DIGITAL_ORDER" as const, createdAt: written, updatedAt: written,
    });
    // Older reviews know their customer only through the order (#818), and an older order may have none while its review does.
    await database.update(orders).set({ customerId: null }).where(eq(orders.id, first.id));
    await database.insert(reviews).values([review("alone", alone, null), review("batch", first, first.customerId), review("kept", other, other.customerId)]);
    const before = await database.select().from(reviews).orderBy(reviews.id);

    await deleteManagerOrder(database, { orderId: alone.id, publicReference: alone.publicReference, reason: "Test order", actor: "test-actor" });

    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "delete-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    const cookie = (await authenticatedTestRequest(database, "delete-admin@example.com", "Admin!pass123")).headers.get("cookie")!;
    const { POST: batchDelete } = await import("@/app/api/admin/orders/batch-delete/route");
    const response = await batchDelete(new Request("http://localhost/api/admin/orders/batch-delete", {
      method: "POST", headers: { cookie, origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify({ orders: [first, second].map(({ id, publicReference }) => ({ id, publicReference })), reason: "Test order" }),
    }));
    expect((await response.json()).data.outcomes).toEqual([{ id: first.id, status: "succeeded" }, { id: second.id, status: "succeeded" }]);

    expect(await database.select({ id: orders.id }).from(orders)).toEqual([{ id: other.id }]);
    const unlinked = { orderId: null, fulfillmentDate: null, customerId: alone.customerId, updatedAt: expect.not.stringMatching(written) };
    expect(alone.customerId).toBeTruthy();
    expect(await database.select().from(reviews).orderBy(reviews.id)).toEqual(before.map((row) => row.id === "kept" ? row : { ...row, ...unlinked }));
    const entries = await database.select().from(auditEntries).where(eq(auditEntries.action, "order.permanently_deleted"));
    expect(Object.fromEntries(entries.map(({ entityId, detailsJson }) => [entityId, JSON.parse(detailsJson).unlinkedReviews]))).toEqual({ [alone.id]: 1, [first.id]: 1, [second.id]: undefined });
  });

  it("deletes an order linked to a conversation, and keeps the conversation (#1201)", async () => {
    const { publicReference } = await submitOrder(database, pickupInput("chat-linked"));
    const linked = (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    const { conversationId } = await receiveCustomerMessage(database, { provider: "FAKE", visitorKey: "visitor-key-of-a-made-up-person", body: "Hei", idempotencyKey: "chat-1" });
    await database.insert(conversationOrders).values({ id: "link", shopId: "shop-main", conversationId, orderId: linked.id, linkedBy: "test-actor", createdAt: linked.createdAt });

    await deleteManagerOrder(database, { orderId: linked.id, publicReference: linked.publicReference, reason: "Test order", actor: "test-actor" });

    expect(await database.select({ id: conversations.id }).from(conversations)).toEqual([{ id: conversationId }]);
    expect(await database.$count(conversationOrders)).toBe(0);
    const [entry] = await database.select().from(auditEntries).where(and(eq(auditEntries.entityId, linked.id), eq(auditEntries.action, "order.permanently_deleted")));
    expect(JSON.parse(entry.detailsJson)).toMatchObject({ unlinkedConversations: 1 });
  });

  it.each(["missing", "under-reserved"] as const)("rejects deletion when its reservation is %s", async (reservationState) => {
    const receipt = await submitOrder(database, pickupInput(`delete-${reservationState}`));
    const [order] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
    if (reservationState === "missing") {
      await database.delete(availability).where(eq(availability.id, "availability-main"));
    } else {
      await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "availability-main"));
    }
    const availabilityBefore = await database.select().from(availability);

    await expect(deleteManagerOrder(database, { orderId: order.id, publicReference: order.publicReference, reason: "Test order", actor: "test-actor" })).rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });

    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) })).toBeDefined();
    expect(await database.select().from(availability)).toEqual(availabilityBefore);
  });

  it("refuses a part-paid order and archives it once it is refunded in full (#1169)", async () => {
    const receipt = await submitOrder(database, pickupInput("part-paid-archive"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    let expectedVersion = order.version;
    for (const status of ["CONFIRMED", "PICKING", "READY", "PICKED_UP"] as const) {
      await transitionOrder(database, { actor: "test-actor", orderId: order.id, status, contactChannel: "PHONE", expectedVersion: expectedVersion++ });
    }
    const pay = (amountCents: number) => recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents, method: "CASH" });
    await pay(100);
    await expect(archiveManagerOrder(database, order.id, "manager@example.com")).rejects.toMatchObject({ code: "PAYMENT_DUE" });
    await pay(order.finalTotalCents! - 100);
    await recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: order.finalTotalCents!, method: "CASH", reason: "Soft berries" });
    expect(await archiveManagerOrder(database, order.id, "manager@example.com")).toMatchObject({ archived: true });
  });

  it("archives completed/closed orders and blocks archiving active in-flight orders", async () => {
    resetEnvForTests();

    // Create an active order (NEW)
    const activeReceipt = await submitOrder(database, pickupInput("active-archive"));
    const activeOrder = (await database.query.orders.findFirst({ where: eq(orders.publicReference, activeReceipt.publicReference) }))!;

    // Archiving an active in-flight order -> throws INVALID_TRANSITION error
    await expect(archiveManagerOrder(database, activeOrder.id, "manager@example.com")).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
    });

    // Complete the order
    let currentVer = activeOrder.version;
    await transitionOrder(database, { actor: "test-actor", orderId: activeOrder.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: currentVer++ });
    await transitionOrder(database, { actor: "test-actor", orderId: activeOrder.id, status: "PICKING", expectedVersion: currentVer++ });
    await transitionOrder(database, { actor: "test-actor", orderId: activeOrder.id, status: "READY", expectedVersion: currentVer++ });
    await transitionOrder(database, { actor: "test-actor", orderId: activeOrder.id, status: "PICKED_UP", expectedVersion: currentVer++ });

    // Handed over, but the customer still owes money: it must stay in Unpaid (#1169)
    const unpaidOrder = (await database.query.orders.findFirst({ where: eq(orders.id, activeOrder.id) }))!;
    await expect(archiveManagerOrder(database, activeOrder.id, "manager@example.com")).rejects.toMatchObject({ code: "PAYMENT_DUE", status: 409 });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, activeOrder.id) })).toEqual(unpaidOrder);
    expect((await database.select().from(auditEntries)).filter((entry) => entry.entityId === activeOrder.id && entry.action === "order.archived")).toHaveLength(0);
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: activeOrder.id, amountCents: unpaidOrder.finalTotalCents!, method: "CASH" });

    // Archiving completed order succeeds
    const archiveResult = await archiveManagerOrder(database, activeOrder.id, "manager@example.com");
    expect(archiveResult.archived).toBe(true);
    const archiveAuditCount = (await database.select().from(auditEntries)).filter((entry) => entry.entityId === activeOrder.id && entry.action === "order.archived").length;

    const alreadyArchivedResult = await archiveManagerOrder(database, activeOrder.id, "manager@example.com");
    expect(alreadyArchivedResult).toMatchObject({ archived: true, alreadyInRequestedState: true });
    expect((await database.select().from(auditEntries)).filter((entry) => entry.entityId === activeOrder.id && entry.action === "order.archived")).toHaveLength(archiveAuditCount);

    const archivedRecord = (await database.query.orders.findFirst({ where: eq(orders.id, activeOrder.id) }))!;
    expect(archivedRecord.archived).toBe(true);
    expect(archivedRecord.archivedBy).toBe("manager@example.com");
    expect(archivedRecord.archivedAt).not.toBeNull();

    // Restoring (un-archiving) order succeeds
    const restoreResult = await unarchiveManagerOrder(database, activeOrder.id, "manager@example.com");
    expect(restoreResult.archived).toBe(false);
    const unarchiveAuditCount = (await database.select().from(auditEntries)).filter((entry) => entry.entityId === activeOrder.id && entry.action === "order.unarchived").length;

    const alreadyRestoredResult = await unarchiveManagerOrder(database, activeOrder.id, "manager@example.com");
    expect(alreadyRestoredResult).toMatchObject({ archived: false, alreadyInRequestedState: true });
    expect((await database.select().from(auditEntries)).filter((entry) => entry.entityId === activeOrder.id && entry.action === "order.unarchived")).toHaveLength(unarchiveAuditCount);

    const restoredRecord = (await database.query.orders.findFirst({ where: eq(orders.id, activeOrder.id) }))!;
    expect(restoredRecord.archived).toBe(false);
    expect(restoredRecord.archivedBy).toBeNull();
  });

  it("archives an unpaid order that ended without a handover: nothing is owed (#1169)", async () => {
    const receipt = await submitOrder(database, pickupInput("cancelled-unpaid-archive"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CANCELLED", expectedVersion: order.version + 1, reason: "Test" });
    expect(await archiveManagerOrder(database, order.id, "manager@example.com")).toMatchObject({ archived: true });
  });

  it("requires a positive expectedVersion on the canonical status route", async () => {
    const signedIn = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "status-version-admin@example.com",
      password: "Admin!pass123",
      role: "ADMIN",
    });
    const cookie = signedIn.headers.get("cookie")!;
    const { POST: updateStatus } = await import("@/app/api/admin/orders/[id]/status/route");
    const receipt = await submitOrder(database, pickupInput("status-version-required"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    for (const expectedVersion of [undefined, 0, -1, 1.5]) {
      const response = await updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          status: "CONFIRMED",
          ...(expectedVersion === undefined ? {} : { expectedVersion }),
        }),
      }), { params: Promise.resolve({ id: order.id }) });

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    }

    const unchanged = (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
    expect(unchanged).toMatchObject({ status: "NEW", version: order.version });
  });

  it("rejects stale status writes and transitions only through the status route", async () => {
    const signedIn = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "status-transition-admin@example.com",
      password: "Admin!pass123",
      role: "ADMIN",
    });
    const cookie = signedIn.headers.get("cookie")!;
    const { POST: updateStatus } = await import("@/app/api/admin/orders/[id]/status/route");
    const { PATCH: updateOrderRoute } = await import("@/app/api/admin/orders/[id]/route");
    const receipt = await submitOrder(database, pickupInput("status-route-contract"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    const staleResponse = await updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "CANCELLED", expectedVersion: order.version + 1, reason: "Customer unavailable" }),
    }), { params: Promise.resolve({ id: order.id }) });
    expect(staleResponse.status).toBe(409);
    expect(await staleResponse.json()).toMatchObject({ code: "STALE_VERSION" });

    const legacyResponse = await updateOrderRoute(new Request(`http://localhost/api/admin/orders/${order.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action: "transition", status: "CONFIRMED", expectedVersion: order.version }),
    }), { params: Promise.resolve({ id: order.id }) });
    expect(legacyResponse.status).toBe(422);
    expect(await legacyResponse.json()).toMatchObject({ code: "VALIDATION_ERROR" });

    const unchanged = (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
    expect(unchanged).toMatchObject({ status: "NEW", version: order.version });

    const successResponse = await updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version }),
    }), { params: Promise.resolve({ id: order.id }) });
    expect(successResponse.status).toBe(200);
    expect(await successResponse.json()).toMatchObject({ data: { status: "CONFIRMED", version: order.version + 1 } });
  });

  it("returns a capacity conflict when the status route cannot release a cancellation reservation", async () => {
    const signedIn = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "status-capacity-admin@example.com",
      password: "Admin!pass123",
      role: "ADMIN",
    });
    const cookie = signedIn.headers.get("cookie")!;
    const { POST: updateStatus } = await import("@/app/api/admin/orders/[id]/status/route");
    const receipt = await submitOrder(database, pickupInput("status-capacity-conflict"));
    const [order] = await database.select().from(orders).where(eq(orders.publicReference, receipt.publicReference));
    await database.update(availability).set({ reservedMl: 0 }).where(eq(availability.id, "availability-main"));

    const response = await updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "CANCELLED", expectedVersion: order.version, reason: "Customer unavailable" }),
    }), { params: Promise.resolve({ id: order.id }) });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CAPACITY_CHANGED" });
    expect(await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))
      .toMatchObject({ status: "NEW", version: order.version });
  });

  it("denies status transitions without orders.transition permission", async () => {
    const adminRequest = await provisionAuthenticatedTestUser(database, {
      shopId: "shop-main",
      email: "status-transition-permission-admin@example.com",
      password: "Admin!pass123",
      role: "ADMIN",
    });
    const { user: staff, temporaryPassword } = await createUser(database, adminRequest, {
      email: "status-transition-staff@example.com",
      displayName: "Status Transition Staff",
      role: "STAFF",
    });
    await setTestPermission(database, {
      userId: staff.id,
      permission: "orders.transition",
      granted: false,
    });
    const signedIn = await authenticatedTestRequest(database, "status-transition-staff@example.com", temporaryPassword);
    const cookie = signedIn.headers.get("cookie")!;
    const { POST: updateStatus } = await import("@/app/api/admin/orders/[id]/status/route");
    const receipt = await submitOrder(database, pickupInput("status-route-denied"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    const response = await updateStatus(new Request(`http://localhost/api/admin/orders/${order.id}/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version }),
    }), { params: Promise.resolve({ id: order.id }) });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    const unchanged = (await database.query.orders.findFirst({ where: eq(orders.id, order.id) }))!;
    expect(unchanged).toMatchObject({ status: "NEW", version: order.version });
  });

  it("allows metadata updates on closed orders while blocking core contract changes", async () => {
    const receipt = await submitOrder(database, pickupInput("closed-order-metadata"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    // Transition to PICKED_UP
    await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version });
    await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKING", expectedVersion: order.version + 1 });
    await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "READY", expectedVersion: order.version + 2 });
    const pickedUp = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "PICKED_UP", expectedVersion: order.version + 3 });
    expect(pickedUp.status).toBe("PICKED_UP");

    // Updating metadata (orderSource, facebookProfile) succeeds on PICKED_UP order
    const updated = await updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: pickedUp.version,
      orderSource: "FACEBOOK_MESSAGE",
      facebookProfile: "facebook.com/john.doe",
      mobile: null,
    });
    expect(updated.orderSource).toBe("FACEBOOK_MESSAGE");
    expect(updated.facebookProfile).toBe("facebook.com/john.doe");
    expect(updated.mobile).toBeNull();

    // Attempting to change core fields (quantity) on DELIVERED order throws ORDER_LOCKED error
    await expect(
      updateManagerOrder(database, { actor: "test-actor",
        orderId: order.id,
        expectedVersion: updated.version,
        quantity: 5,
      })
    ).rejects.toThrow(/locked/i);
  });

  it("preserves an existing agreed price during metadata-only updates", async () => {
    const receipt = await submitOrder(database, pickupInput("agreed-price-metadata"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const discounted = await updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: order.version,
      agreedItemSubtotalCents: 2000,
      adjustmentReason: "Loyalty discount",
      canChangeItemPrice: true,
    });

    const renamed = await updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: discounted.version,
      customerName: "Test C.",
      agreedItemSubtotalCents: discounted.itemSubtotalCents,
    });
    const metadataOnly = await updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: renamed.version,
      orderSource: "PHONE",
    });

    expect(renamed.customerName).toBe("Test C.");
    expect(renamed.itemSubtotalCents).toBe(2000);
    expect(metadataOnly.itemSubtotalCents).toBe(2000);
  });

  it("uses the new catalog subtotal without a reason when the pricing basis changes", async () => {
    await database.update(availability).set({ capacityMl: 30000 }).where(eq(availability.id, "availability-main"));
    const receipt = await submitOrder(database, pickupInput("catalog-price-basis"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    const updated = await updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: order.version,
      packageId: "package-10l",
      quantity: 2,
      agreedItemSubtotalCents: 9000,
    });

    expect(updated.itemSubtotalCents).toBe(9000);
    expect(updated.volumeMl).toBe(20000);
  });

  it("requires a reason when a pricing-basis change preserves a non-catalog amount", async () => {
    const receipt = await submitOrder(database, pickupInput("non-catalog-price-basis"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    await expect(updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: order.version,
      packageId: "package-10l",
      agreedItemSubtotalCents: order.itemSubtotalCents,
      canChangeItemPrice: true,
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Adjustment reason is required when changing the catalog price" });
  });

  it("requires a reason when replacing the current subtotal with a new agreed price", async () => {
    const receipt = await submitOrder(database, pickupInput("new-agreed-price"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    await expect(updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id,
      expectedVersion: order.version,
      agreedItemSubtotalCents: 2000,
      canChangeItemPrice: true,
    })).rejects.toMatchObject({ code: "VALIDATION_ERROR", message: "Adjustment reason is required when changing the catalog price" });
  });

  it("refuses an agreed price other than the catalog or current one without orders.pricing (#603)", async () => {
    const receipt = await submitOrder(database, pickupInput("agreed-price-permission"));
    const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;

    await expect(updateManagerOrder(database, { actor: "test-actor",
      orderId: order.id, expectedVersion: order.version, agreedItemSubtotalCents: 2000, adjustmentReason: "Loyalty discount",
    })).rejects.toMatchObject({ code: "FORBIDDEN", message: "Permission required: orders.pricing" });
    // Keeping the current price is not a price change.
    const renamed = await updateManagerOrder(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, customerName: "Test C.", agreedItemSubtotalCents: order.itemSubtotalCents });
    expect(renamed.itemSubtotalCents).toBe(order.itemSubtotalCents);
  });
});


describe("shop roles and permissions", () => {
  it("denies a staff actor without the requested permission", async () => {
    const adminRequest = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "admin-permissions@example.com", password: "Admin!pass123", role: "ADMIN" });
    const { temporaryPassword } = await createUser(database, adminRequest, { email: "permission-staff@example.com", displayName: "Permission Staff", role: "STAFF" });
    const staffRequest = await authenticatedTestRequest(database, "permission-staff@example.com", temporaryPassword);

    await expect(requirePermission(database, staffRequest, "delivery.override")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
  });

  it("applies Manager and Staff operational defaults without storing inherited overrides", async () => {
    resetEnvForTests();
    const adminRequest = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "admin-defaults@example.com", password: "Admin!pass123", role: "ADMIN" });
    const { user: staff, temporaryPassword } = await createUser(database, adminRequest, { email: "picker@example.com", displayName: "Picker", role: "STAFF" });
    const { user: manager } = await createUser(database, adminRequest, { email: "manager@example.com", displayName: "Manager", role: "MANAGER" });
    const managerGrants = await database.select().from(userPermissions).where(eq(userPermissions.userId, manager.id));
    expect(managerGrants).toHaveLength(0);
    expect(await hasUserPermission(database, manager, "orders.read")).toBe(true);
    expect(await hasUserPermission(database, manager, "orders.delete")).toBe(false);
    expect(await hasUserPermission(database, manager, "audit.export")).toBe(false);
    const staffGrants = await database.select().from(userPermissions).where(eq(userPermissions.userId, staff.id));
    expect(staffGrants).toHaveLength(0);
    for (const permission of ["orders.read", "orders.create", "orders.payment.write", "catalog.product.read"] as const) {
      expect(await hasUserPermission(database, staff, permission)).toBe(true);
    }
    for (const permission of ["catalog.product.write", "delivery.override", "shop_users.manage"] as const) {
      expect(await hasUserPermission(database, staff, permission)).toBe(false);
    }
    const staffRequest = await authenticatedTestRequest(database, "picker@example.com", temporaryPassword);
    await expect(requirePermission(database, staffRequest, "orders.read")).resolves.toMatchObject({ email: "picker@example.com" });
    await setTestPermission(database, { userId: staff.id, permission: "catalog.product.write", granted: true });
    await expect(requirePermission(database, staffRequest, "orders.read")).rejects.toMatchObject({ code: "UNAUTHORIZED", status: 401 });
    const refreshedStaffRequest = await authenticatedTestRequest(database, "picker@example.com", temporaryPassword);
    await expect(requirePermission(database, refreshedStaffRequest, "catalog.product.write")).resolves.toMatchObject({ email: "picker@example.com" });
  });
});

describe("payment visibility in order views (#455)", () => {
  // STAFF has both payment permissions by default; each user drops one or both.
  const viewers = {
    none: { revoke: ["orders.payment.read", "orders.payment.write"] },
    read: { revoke: ["orders.payment.write"] },
    write: { revoke: ["orders.payment.read"] },
  } as const;
  type Viewer = keyof typeof viewers;

  async function signInViewers() {
    const cookies = {} as Record<Viewer, string>;
    for (const [viewer, { revoke }] of Object.entries(viewers) as [Viewer, (typeof viewers)[Viewer]][]) {
      await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: `pay-${viewer}@example.com`, password: "Staff!pass123", role: "STAFF", id: `pay-${viewer}` });
      for (const permission of revoke) await setTestPermission(database, { userId: `pay-${viewer}`, permission, granted: false });
    }
    // Permission changes end the user's sessions, so sign in afterwards.
    for (const viewer of Object.keys(viewers) as Viewer[]) cookies[viewer] = (await authenticatedTestRequest(database, `pay-${viewer}@example.com`, "Staff!pass123")).headers.get("cookie")!;
    return cookies;
  }

  /** A READY delivery order with a set fee, a partial payment and a note, plus a fully paid new pickup order. */
  async function seedOrders() {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const receipt = await submitOrder(database, { ...pickupInput("pay-visibility-due", "2099-08-14"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    let due = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    due = await setDeliveryFee(database, { actor: "test-actor", orderId: due.id, expectedVersion: due.version, deliveryFeeCents: 500 });
    for (const status of ["CONFIRMED", "PICKING", "READY"] as const) due = await transitionOrder(database, { actor: "test-actor", orderId: due.id, status, contactChannel: "PHONE", expectedVersion: due.version });
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: due.id, amountCents: 1000, method: "CASH" });
    await addOrderNote(database, { actor: "test-actor", orderId: due.id, body: "Call before delivery" });
    const paidReceipt = await submitOrder(database, pickupInput("pay-visibility-paid", "2099-08-13"));
    const paid = (await database.query.orders.findFirst({ where: eq(orders.publicReference, paidReceipt.publicReference) }))!;
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: paid.id, amountCents: paid.finalTotalCents!, method: "CASH" });
    return { due, paid };
  }

  async function getJson(path: string, cookie: string, id?: string) {
    const request = new Request(`http://localhost${path}`, { headers: { cookie } });
    const response = id
      ? await (await import("@/app/api/admin/orders/[id]/route")).GET(request, { params: Promise.resolve({ id }) })
      : path.startsWith("/api/admin/orders/counts")
        ? await (await import("@/app/api/admin/orders/counts/route")).GET(request)
        : await (await import("@/app/api/admin/orders/route")).GET(request);
    expect(response.status).toBe(200);
    return (await response.json()).data;
  }

  it("gives the customer's message to orders.read in the list and the detail, and copies it nowhere else (#1156)", async () => {
    const cookies = await signInViewers();
    const message = "I will come at 17.30";
    const receipt = await submitOrder(database, { ...pickupInput("customer-message"), notes: ` ${message} ` });
    const { id } = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    expect((await getJson(`/api/admin/orders/${id}`, cookies.none, id)).order.notes).toBe(message);
    expect((await getJson("/api/admin/orders?page=1&pageSize=25", cookies.none)).items).toEqual([expect.objectContaining({ id, notes: message })]);
    expect(JSON.stringify([await database.select().from(notifications), await database.select().from(auditEntries)])).not.toContain(message);
  });

  it("returns payment data only with payment access and keeps notes and the activity log for orders.read", async () => {
    const cookies = await signInViewers();
    const { due } = await seedOrders();
    const moneyAudit = ["order.delivery_fee_set", "order.payment_recorded"];

    const hidden = await getJson(`/api/admin/orders/${due.id}`, cookies.none, due.id);
    expect(hidden.order.id).toBe(due.id);
    expect(hidden).not.toHaveProperty("payments");
    expect(hidden).not.toHaveProperty("paymentSummary");
    expect(hidden.notes.map((note: { body: string }) => note.body)).toEqual(["Call before delivery"]);
    const hiddenAudit = hidden.audit as Array<{ action: string; actor: string; createdAt: string; detailsJson: string }>;
    expect(hiddenAudit.map((entry) => entry.action)).toEqual(expect.arrayContaining([...moneyAudit, "order.status_changed"]));
    for (const entry of hiddenAudit.filter((item) => moneyAudit.includes(item.action))) {
      expect(entry.detailsJson).toBe("{}");
      expect(entry.actor).toBeTruthy();
      expect(entry.createdAt).toBeTruthy();
    }
    expect(JSON.parse(hiddenAudit.find((entry) => entry.action === "order.status_changed")!.detailsJson)).toHaveProperty("to");
    const hiddenEdit = await getJson(`/api/admin/orders/${due.id}?view=edit`, cookies.none, due.id);
    expect(hiddenEdit.detail).not.toHaveProperty("paymentSummary");
    expect(hiddenEdit.detail).not.toHaveProperty("payments");

    for (const viewer of ["read", "write"] as const) {
      const shown = await getJson(`/api/admin/orders/${due.id}`, cookies[viewer], due.id);
      expect(shown.payments).toHaveLength(1);
      expect(shown.paymentSummary).toMatchObject({ paidCents: 1000, outstandingCents: 2000 });
      expect(JSON.parse(shown.audit.find((entry: { action: string }) => entry.action === "order.payment_recorded").detailsJson)).toMatchObject({ amountCents: 1000 });
      expect(JSON.parse(shown.audit.find((entry: { action: string }) => entry.action === "order.delivery_fee_set").detailsJson)).toMatchObject({ toCents: 500 });
      expect((await getJson(`/api/admin/orders/${due.id}?view=edit`, cookies[viewer], due.id)).detail.paymentSummary).toMatchObject({ paidCents: 1000 });
    }
  });

  it("refuses the list and its counts when signed out or without orders.read, and refuses an unknown sort (#945)", async () => {
    const adminRequest = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "list-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "list-none@example.com", password: "Staff!pass123", role: "STAFF", id: "list-none" });
    await setTestPermission(database, { userId: "list-none", permission: "orders.read", granted: false });
    const denied = (await authenticatedTestRequest(database, "list-none@example.com", "Staff!pass123")).headers.get("cookie")!;
    const { GET: list } = await import("@/app/api/admin/orders/route");
    const { GET: counts } = await import("@/app/api/admin/orders/counts/route");
    const status = async (get: typeof list, path: string, cookie?: string) => (await get(new Request(`http://localhost${path}`, { headers: cookie ? { cookie } : {} }))).status;

    for (const [get, path] of [[list, "/api/admin/orders?page=1&pageSize=20&sort=stage"], [counts, "/api/admin/orders/counts"]] as const) {
      expect(await status(get, path)).toBe(401);
      expect(await status(get, path, denied)).toBe(403);
    }
    expect(await status(list, "/api/admin/orders?page=1&pageSize=20&sort=stages", adminRequest.headers.get("cookie")!)).toBe(422);
  });

  it("refuses to open, edit or move an order without permission, with wrong input or from an old version, and saves nothing (#946)", async () => {
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const adminRequest = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "refuse-admin@example.com", password: "Admin!pass123", role: "ADMIN" });
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "refuse-staff@example.com", password: "Staff!pass123", role: "STAFF", id: "refuse-staff" });
    for (const permission of ["orders.read", "orders.update"] as const) await setTestPermission(database, { userId: "refuse-staff", permission, granted: false });
    const admin = adminRequest.headers.get("cookie")!;
    const denied = (await authenticatedTestRequest(database, "refuse-staff@example.com", "Staff!pass123")).headers.get("cookie")!;
    const [order, foreign] = await Promise.all(["refuse-own", "refuse-foreign"].map(async (key) => {
      const receipt = await submitOrder(database, pickupInput(key, "2099-08-14"));
      return (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    }));
    await database.update(orders).set({ shopId: "shop-other" }).where(eq(orders.id, foreign.id));

    const { GET, PATCH } = await import("@/app/api/admin/orders/[id]/route");
    const { POST } = await import("@/app/api/admin/orders/[id]/status/route");
    const answer = async (response: Response) => ({ status: response.status, body: await response.json() });
    const open = async (cookie: string, id: string, query = "") => answer(await GET(new Request(`http://localhost/api/admin/orders/${id}${query}`, { headers: { cookie } }), { params: Promise.resolve({ id }) }));
    const write = async (handler: typeof PATCH, method: string, path: string, cookie: string, body: unknown) => answer(await handler(
      new Request(`http://localhost/api/admin/orders/${order.id}${path}`, { method, headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: order.id }) },
    ));
    const edit = (cookie: string, body: Record<string, unknown>) => write(PATCH, "PATCH", "", cookie, { expectedVersion: order.version, packageId: "package-10l", quantity: 2, ...body });
    const move = (body: Record<string, unknown>) => write(POST, "POST", "/status", admin, { status: "CONFIRMED", contactChannel: "PHONE", expectedVersion: order.version, ...body });
    const state = async () => ({ orders: await database.select().from(orders), days: await database.select().from(availability), audit: await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id)) });
    const before = await state();

    for (const query of ["", "?view=edit"]) {
      // Without permission the answer does not tell whether the order exists.
      for (const id of [order.id, "missing"]) expect(await open(denied, id, query)).toMatchObject({ status: 403, body: { code: "FORBIDDEN", message: "Permission required: orders.read" } });
      for (const id of ["missing", foreign.id]) expect(await open(admin, id, query)).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
    }
    expect(await edit(denied, {})).toMatchObject({ status: 403, body: { code: "FORBIDDEN", message: "Permission required: orders.update" } });
    for (const wrong of [{ quantity: 0 }, { quantity: 1.5 }, { expectedVersion: undefined }]) expect(await edit(admin, wrong)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await edit(admin, { expectedVersion: order.version + 1 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    for (const wrong of [{ status: "PACKED" }, { status: undefined }, { expectedVersion: 0 }, { expectedVersion: "1" }, { reason: "x".repeat(501) }, { contactChannel: "OTHER" }, { contactChannel: "EMAIL" }, { contactChannel: null }]) expect(await move(wrong)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect(await move({ contactChannel: undefined })).toMatchObject({ status: 422, body: { code: "CONTACT_REQUIRED" } });
    expect(await state()).toEqual(before);

    // The same requests are fine from somebody who may, with the version they saw.
    expect((await open(admin, order.id)).status).toBe(200);
    expect(await edit(admin, {})).toMatchObject({ status: 200, body: { data: { quantity: 2, version: order.version + 1 } } });
    expect(await move({ expectedVersion: order.version + 1 })).toMatchObject({ status: 200, body: { data: { status: "CONFIRMED" } } });
  });

  it("names who did what, keeps litres and labels of an edit, and marks an unpaid handover only with payment access (#946)", async () => {
    const cookies = await signInViewers();
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const receipt = await submitOrder(database, pickupInput("activity-946", "2099-08-13"));
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const by = "pay-read@example.com";
    order = await updateManagerOrder(database, { actor: by, orderId: order.id, expectedVersion: order.version, packageId: "package-10l", quantity: 2 });
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "pay-read", orderId: order.id, amountCents: 100, method: "CASH" });
    await addOrderNote(database, { actor: "system", orderId: order.id, body: "From automation" });
    for (const status of ["CONFIRMED", "PICKING", "READY", "PICKED_UP"] as const) order = await transitionOrder(database, { actor: by, orderId: order.id, status, contactChannel: "PHONE", expectedVersion: order.version });

    const name = (await database.query.users.findFirst({ where: (table, { eq: is }) => is(table.id, "pay-read") }))!.displayName;
    type Entry = { action: string; actorName: string | null; detailsJson: string };
    const shown = await getJson(`/api/admin/orders/${order.id}`, cookies.read, order.id);
    const details = (audit: Entry[], action: string, to?: string) => audit.filter((entry) => entry.action === action).map((entry) => JSON.parse(entry.detailsJson)).find((entry) => !to || entry.to === to);
    expect(shown.payments[0].actorName).toBe(name);
    expect(shown.notes[0]).toMatchObject({ actor: "system", actorName: null });
    expect(shown.audit.find((entry: Entry) => entry.action === "order.updated").actorName).toBe(name);
    expect(details(shown.audit, "order.updated")).toMatchObject({ before: { volumeMl: 5000, quantity: 1, packageLabelEn: expect.any(String) }, after: { volumeMl: 20000, quantity: 2, productNameEn: order.productNameEn, packageLabelEn: order.packageLabelEn } });
    expect(details(shown.audit, "order.status_changed", "PICKED_UP").handedOverUnpaid).toBe(true);
    expect(details(shown.audit, "order.status_changed", "READY")).not.toHaveProperty("handedOverUnpaid");

    const hidden = await getJson(`/api/admin/orders/${order.id}`, cookies.none, order.id);
    expect(details(hidden.audit, "order.updated").after).toMatchObject({ volumeMl: 20000 });
    expect(JSON.stringify(hidden.audit)).not.toMatch(/handedOverUnpaid|Cents/);
  });

  it("tells somebody without payment access that an order is unpaid only when they can hand it over (#924)", async () => {
    let cookies = await signInViewers();
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const receipt = await submitOrder(database, pickupInput("handover-unpaid-924", "2099-08-13"));
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    // The order page, the boards and the whole list say the same.
    const read = async (cookie: string) => {
      const detail = await getJson(`/api/admin/orders/${order.id}`, cookie, order.id);
      const rows = [(await getJson("/api/admin/orders?page=1&pageSize=20&sort=stage", cookie)).items[0], (await getJson("/api/admin/orders", cookie))[0]];
      for (const row of rows) {
        expect(row.id).toBe(order.id);
        expect(row.handoverUnpaid).toBe(detail.handoverUnpaid);
        if (detail.handoverUnpaid) expect(row).not.toHaveProperty("paymentStatus");
      }
      return detail;
    };
    for (const status of ["CONFIRMED", "PICKING"] as const) order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status, contactChannel: "PHONE", expectedVersion: order.version });
    expect(await read(cookies.none)).not.toHaveProperty("handoverUnpaid");

    order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status: "READY", expectedVersion: order.version });
    const hidden = await read(cookies.none);
    expect(hidden.handoverUnpaid).toBe(true);
    expect(hidden).not.toHaveProperty("paymentSummary");
    expect(hidden).not.toHaveProperty("payments");
    // With payment access the summary says it.
    expect(await read(cookies.read)).not.toHaveProperty("handoverUnpaid");

    await setTestPermission(database, { userId: "pay-none", permission: "orders.transition", granted: false });
    const signIn = async () => (await authenticatedTestRequest(database, "pay-none@example.com", "Staff!pass123")).headers.get("cookie")!;
    expect(await read(await signIn())).not.toHaveProperty("handoverUnpaid");
    await setTestPermission(database, { userId: "pay-none", permission: "orders.transition", granted: true });
    cookies = { ...cookies, none: await signIn() };

    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: order.finalTotalCents!, method: "CASH" });
    expect(await read(cookies.none)).not.toHaveProperty("handoverUnpaid");
  });

  it("tells somebody without payment access that a delivery is unpaid before it is sent out, once its fee is known (#924)", async () => {
    const cookies = await signInViewers();
    await database.update(availability).set({ capacityMl: 1_000_000 });
    const receipt = await submitOrder(database, { ...pickupInput("send-out-unpaid-924", "2099-08-13"), fulfillmentMethod: "DELIVERY", streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" });
    let order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    const move = async (status: "CONFIRMED" | "PICKING" | "READY" | "OUT_FOR_DELIVERY") => { order = await transitionOrder(database, { actor: "test-actor", orderId: order.id, status, contactChannel: "PHONE", expectedVersion: order.version }); };
    const read = async () => {
      const detail = await getJson(`/api/admin/orders/${order.id}`, cookies.none, order.id);
      const row = (await getJson("/api/admin/orders?page=1&pageSize=20&sort=stage", cookies.none)).items[0];
      expect(row).toMatchObject({ id: order.id });
      expect(row).not.toHaveProperty("paymentStatus");
      expect(row.handoverUnpaid).toBe(detail.handoverUnpaid);
      return detail.handoverUnpaid;
    };
    for (const status of ["CONFIRMED", "PICKING", "READY"] as const) await move(status);
    expect(await read()).toBeUndefined();
    order = { ...order, ...(await setDeliveryFee(database, { actor: "test-actor", orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 500 })) };
    expect(await read()).toBe(true);
    await move("OUT_FOR_DELIVERY");
    expect(await read()).toBe(true);
    await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId: order.id, amountCents: order.finalTotalCents!, method: "CASH" });
    expect(await read()).toBeUndefined();
  });

  it("returns the enabled payment methods to everybody, and the customer's history only with customers.read (#946)", async () => {
    const cookies = await signInViewers();
    await database.update(availability).set({ capacityMl: 1_000_000 });
    await setPaymentMethod(database, "CARD", false, "test-actor");
    const place = async (key: string, delivery = false) => {
      const receipt = await submitOrder(database, { ...pickupInput(key), ...(delivery ? { fulfillmentMethod: "DELIVERY" as const, streetAddress: "Test street 1", postalCode: "00100", city: "Helsinki" } : {}) });
      return (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
    };
    const placed = [await place("history-1", true), await place("history-2"), await place("history-3", true), await place("history-4", true), await place("history-5")];
    for (const [index, { id }] of placed.entries()) await database.update(orders).set({ createdAt: `2026-12-0${index + 1}T10:00:00.000Z` }).where(eq(orders.id, id));
    // A cancelled order is not one the customer had, and the fifth comes later.
    await transitionOrder(database, { actor: "test-actor", orderId: placed[1].id, status: "CANCELLED", reason: "Changed plans", expectedVersion: placed[1].version });
    const current = placed[3];

    const shown = await getJson(`/api/admin/orders/${current.id}`, cookies.read, current.id);
    expect(shown.customerHistory).toEqual({ ordersBefore: 2, usually: "DELIVERY" });
    expect((await getJson(`/api/admin/orders/${current.id}`, cookies.none, current.id)).paymentMethods.sort()).toEqual(["BANK_TRANSFER", "CASH", "MOBILEPAY", "OTHER"]);

    await setTestPermission(database, { userId: "pay-read", permission: "customers.read", granted: false });
    const cookie = (await authenticatedTestRequest(database, "pay-read@example.com", "Staff!pass123")).headers.get("cookie")!;
    expect(await getJson(`/api/admin/orders/${current.id}`, cookie, current.id)).not.toHaveProperty("customerHistory");
  });

  it("filters list payment fields, the unpaid view, payment triage and counts by payment access", async () => {
    const cookies = await signInViewers();
    const { due, paid } = await seedOrders();
    const ids = (page: { items: Array<{ id: string }> }) => page.items.map((order) => order.id).sort();

    const hiddenPage = await getJson("/api/admin/orders?page=1&pageSize=20&sort=payment&direction=asc", cookies.none);
    expect(hiddenPage.items).toHaveLength(2);
    for (const order of hiddenPage.items) for (const field of ["paidCents", "refundedCents", "outstandingCents", "paymentStatus"]) expect(order).not.toHaveProperty(field);
    // The unpaid filter is ignored, and triage skips the unpaid-balance reason.
    expect(ids(await getJson("/api/admin/orders?page=1&pageSize=20&unpaid=true", cookies.none))).toEqual([due.id, paid.id].sort());
    expect((await getJson("/api/admin/orders?page=1&pageSize=20&triage=true", cookies.none)).items).toEqual([]);
    const hiddenCounts = await getJson("/api/admin/orders/counts", cookies.none);
    expect(hiddenCounts).not.toHaveProperty("UNPAID");
    expect(hiddenCounts).toMatchObject({ TRIAGE: 0, ALL: 2 });
    expect(await getJson("/api/admin/orders", cookies.none)).toEqual(expect.arrayContaining([expect.not.objectContaining({ paymentStatus: expect.anything() })]));

    for (const viewer of ["read", "write"] as const) {
      const page = await getJson("/api/admin/orders?page=1&pageSize=20&sort=payment&direction=asc", cookies[viewer]);
      expect(page.items.map((order: { paymentStatus: string }) => order.paymentStatus)).toEqual(["PAID", "UNPAID"]);
      expect(ids(await getJson("/api/admin/orders?page=1&pageSize=20&unpaid=true", cookies[viewer]))).toEqual([due.id]);
      expect(ids(await getJson("/api/admin/orders?page=1&pageSize=20&triage=true", cookies[viewer]))).toEqual([due.id]);
      expect(await getJson("/api/admin/orders/counts", cookies[viewer])).toMatchObject({ UNPAID: 1, TRIAGE: 1, ALL: 2, DELIVERY: 1 });
      expect(await getJson("/api/admin/orders/counts?from=2099-08-13&to=2099-08-13", cookies[viewer])).toMatchObject({ UNPAID: 1, ALL: 2, DELIVERY: 0 });
    }
  });
});

describe("the workflows of a pickup and a delivery (#1389)", () => {
  const actor = { actor: "test-actor" };
  const atHome = { fulfillmentMethod: "DELIVERY" as const, streetAddress: "Test street 1" };
  const read = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
  const reservedMl = async (date: string) => (await database.query.availability.findFirst({ where: eq(availability.businessDate, date) }))!.reservedMl;
  const placed = async (input: Parameters<typeof submitOrder>[1]) => (await database.query.orders.findFirst({ where: eq(orders.publicReference, (await submitOrder(database, input)).publicReference) }))!;
  async function walk(order: { id: string }, ...steps: Exclude<OrderStatus, "NEW">[]) {
    for (const status of steps) await transitionOrder(database, { ...actor, orderId: order.id, status, contactChannel: "PHONE", expectedVersion: (await read(order.id)).version });
    return read(order.id);
  }
  async function post(path: "orders" | "delivery-exception", body: unknown, id = "") {
    const request = (headers: HeadersInit) => new Request("http://localhost", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (path === "orders") return (await import("@/app/api/public/orders/route")).POST(request({}));
    const { headers } = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "staff@example.com", password: "Valid!pass123", role: "STAFF" });
    return (await import("@/app/api/admin/orders/[id]/delivery-exception/route")).POST(request({ cookie: headers.get("cookie")! }), { params: Promise.resolve({ id }) });
  }

  it("[LNK-06] A new web order makes one notification", async () => {
    expect((await post("orders", pickupInput("one-notification"))).status).toBe(201);
    const [order] = await database.select().from(orders);
    expect(await database.select().from(notifications)).toMatchObject([{ category: "NEW_ORDER", orderId: order.id }]);
  });

  it("[RES-08] A delivery needs a street. The postcode may be empty, but not wrong", async () => {
    const send = async (address: object) => {
      const response = await post("orders", { ...pickupInput("home-delivery", "2099-08-14"), ...atHome, ...address });
      return { status: response.status, body: await response.json() };
    };
    expect(await send({ streetAddress: "" })).toMatchObject({ status: 422, body: { fieldErrors: { streetAddress: expect.any(String) } } });
    expect(await send({ postalCode: "2810" })).toMatchObject({ status: 422, body: { fieldErrors: { postalCode: expect.any(String) } } });
    expect(await database.select().from(orders)).toEqual([]);
    expect((await send({})).status).toBe(201);
    expect(await database.select().from(orders)).toMatchObject([{ streetAddress: "Test street 1", postalCode: null }]);
  });

  it("[ORD-02] An order cannot be handed over before it is ready", async () => {
    const order = await placed(pickupInput("too-early"));
    for (const steps of [[], ["CONFIRMED"], ["PICKING"]] as const) {
      const before = await walk(order, ...steps);
      await expect(walk(order, "PICKED_UP")).rejects.toMatchObject({ code: "INVALID_TRANSITION", status: 409 });
      expect(await read(order.id)).toEqual(before);
    }
  });

  it("[ORD-09] The customer never comes: No-show needs a reason, gives the litres back, and nothing is owed", async () => {
    const order = await walk(await placed(pickupInput("never-came")), "CONFIRMED", "PICKING", "READY");
    await expect(walk(order, "NO_SHOW")).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422, message: expect.stringMatching(/reason/i) });
    expect(await reservedMl(order.fulfillmentDate)).toBe(5000);
    await transitionOrder(database, { ...actor, orderId: order.id, status: "NO_SHOW", reason: "Did not come", expectedVersion: order.version });
    expect(await read(order.id)).toMatchObject({ status: "NO_SHOW" });
    expect(await reservedMl(order.fulfillmentDate)).toBe(0);
    await expect(recordPayment(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents: 2500, method: "CASH" })).rejects.toMatchObject({ code: "INVALID_ORDER", message: expect.stringContaining("nothing is owed") });
    expect(isOrderOwed({ ...await read(order.id), paymentStatus: "UNPAID" })).toBe(false);
  });

  it('[ORD-10] "Nobody home" saves a note, and the order stays on its way until staff decide', async () => {
    const order = await placed({ ...pickupInput("nobody-home", "2099-08-14"), ...atHome });
    await setDeliveryFee(database, { ...actor, orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 500 });
    const before = await walk(order, "CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY");
    expect((await post("delivery-exception", { type: "CUSTOMER_UNAVAILABLE", nextAction: "Call again" }, order.id)).status).toBe(200);
    expect(await read(order.id)).toEqual(before);
    expect(await reservedMl(order.fulfillmentDate)).toBe(5000);
    const saved = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(saved.find(({ action }) => action === "order.delivery_exception.customer_unavailable")?.detailsJson).toContain("Call again");
  });

  it("[PAY-07] Staff can take payments, but need an extra right to refund", async () => {
    const order = await placed(pickupInput("refund-right"));
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "staff@example.com", password: "Valid!pass123", role: "STAFF", id: "staff" });
    const signIn = async () => (await authenticatedTestRequest(database, "staff@example.com", "Valid!pass123")).headers.get("cookie")!;
    let cookie = await signIn();
    const money = async (path: "payment" | "refund", amountCents: number) => {
      const { POST } = path === "payment" ? await import("@/app/api/admin/orders/[id]/payment/route") : await import("@/app/api/admin/orders/[id]/refund/route");
      const body = JSON.stringify({ idempotencyKey: crypto.randomUUID(), amountCents, method: "CASH", reason: "Soft berries" });
      return (await POST(new Request("http://localhost", { method: "POST", headers: { cookie, "content-type": "application/json" }, body }), { params: Promise.resolve({ id: order.id }) })).status;
    };
    expect(await money("payment", 2500)).toBe(201);
    await walk(order, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
    expect(await money("refund", 500)).toBe(403);
    await setTestPermission(database, { userId: "staff", permission: "orders.refund", granted: true });
    // New rights end the old sign-in.
    cookie = await signIn();
    expect(await money("refund", 500)).toBe(201);
    expect((await database.select().from(orderPayments)).map(({ kind, amountCents }) => [kind, amountCents])).toEqual([["PAYMENT", 2500], ["REFUND", 500]]);
  });

  it("[PAY-03] A delivery without a fee cannot be paid or leave the shop. 0 € is a fee", async () => {
    const order = await walk(await placed({ ...pickupInput("no-fee-yet", "2099-08-14"), ...atHome }), "CONFIRMED", "PICKING", "READY");
    const pay = () => recordPayment(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents: 2500, method: "CASH" });
    await expect(pay()).rejects.toMatchObject({ code: "DELIVERY_FEE_PENDING", status: 409 });
    await expect(walk(order, "OUT_FOR_DELIVERY")).rejects.toMatchObject({ code: "DELIVERY_FEE_PENDING", status: 409 });
    expect(await read(order.id)).toEqual(order);
    await setDeliveryFee(database, { ...actor, orderId: order.id, expectedVersion: order.version, deliveryFeeCents: 0 });
    await expect(pay()).resolves.toMatchObject({ amountCents: 2500 });
    expect(await walk(order, "OUT_FOR_DELIVERY")).toMatchObject({ status: "OUT_FOR_DELIVERY" });
  });
});

describe("extra money of a paid order that gets smaller (#600)", () => {
  const actor = { actor: "test-actor" };
  const read = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
  const money = async (id: string) => (await getManagerOrder(database, id)).paymentSummary;
  const edit = async (id: string, packageId: string) => updateManagerOrder(database, { ...actor, orderId: id, expectedVersion: (await read(id)).version, packageId });
  const pay = (id: string, amountCents: number) => recordPayment(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: id, amountCents, method: "CASH" });
  const giveBack = (id: string, amountCents: number) => recordRefund(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: id, amountCents, method: "CASH", reason: "Fewer litres" });
  const walk = async (id: string, ...steps: Array<"CONFIRMED" | "PICKING" | "READY" | "PICKED_UP">) => { for (const status of steps) await transitionOrder(database, { ...actor, orderId: id, status, contactChannel: "PHONE", expectedVersion: (await read(id)).version }); };
  const salesCents = async () => (await getReport(database, { from: "2099-08-13", to: "2099-08-13" })).sales.fulfilledSalesCents;
  /** 10 L for 45 €, paid before the pickup. 5 L cost 25 €. */
  const paidTenLitres = async () => {
    await database.update(availability).set({ capacityMl: 50_000 }).where(eq(availability.id, "availability-main"));
    const { publicReference } = await submitOrder(database, { ...pickupInput(crypto.randomUUID()), packageId: "package-10l" });
    const { id } = (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
    await pay(id, 4500);
    return id;
  };

  it("[PAY-12] A paid order gets smaller before the handover: staff see the extra money and can return it, and no more", async () => {
    const id = await paidTenLitres();
    await expect(giveBack(id, 100)).rejects.toMatchObject({ code: "INVALID_ORDER", status: 409 });
    await edit(id, "package-5l");
    expect(await money(id)).toMatchObject({ paidCents: 4500, outstandingCents: 0, toReturnCents: 2000, status: "PAID" });
    await expect(giveBack(id, 2001)).rejects.toMatchObject({ code: "REFUND_EXCEEDS_PAID", status: 409, message: expect.not.stringMatching(/\d/) });
    await giveBack(id, 1500);
    expect(await money(id)).toMatchObject({ toReturnCents: 500, status: "PAID" });
    await giveBack(id, 500);
    expect(await money(id)).toMatchObject({ refundedCents: 2000, outstandingCents: 0, toReturnCents: 0, status: "PAID" });
    expect(await read(id)).toMatchObject({ status: "NEW", finalTotalCents: 2500 });
    await expect(giveBack(id, 1)).rejects.toMatchObject({ code: "INVALID_ORDER" });
    // After the handover it is an ordinary paid order of 25 €, and a later refund lowers the sales.
    await walk(id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
    expect(await money(id)).toMatchObject({ outstandingCents: 0, toReturnCents: 0, status: "PAID" });
    expect(await salesCents()).toBe(2500);
    await giveBack(id, 400);
    expect(await money(id)).toMatchObject({ outstandingCents: 0, status: "PARTIALLY_REFUNDED" });
    expect(await salesCents()).toBe(2100);
    await giveBack(id, 2100);
    expect(await read(id)).toMatchObject({ status: "REFUNDED" });
    expect(await salesCents()).toBe(0);
  });

  it("does not stop the handover, and the extra money stays visible until it goes back", async () => {
    const id = await paidTenLitres();
    await edit(id, "package-5l");
    await walk(id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
    expect(await money(id)).toMatchObject({ toReturnCents: 2000, status: "PAID" });
    expect(await salesCents()).toBe(2500);
    await expect(archiveManagerOrder(database, id, "test-actor")).rejects.toMatchObject({ code: "MONEY_TO_RETURN", status: 409 });
    await giveBack(id, 2000);
    expect(await money(id)).toMatchObject({ toReturnCents: 0, status: "PAID" });
    expect(await read(id)).toMatchObject({ status: "PICKED_UP" });
    expect(await salesCents()).toBe(2500);
    expect(await archiveManagerOrder(database, id, "test-actor")).toMatchObject({ archived: true });
  });

  it("asks for the money again when the order grows after a return, also after an unpaid handover", async () => {
    const id = await paidTenLitres();
    await edit(id, "package-5l");
    await giveBack(id, 2000);
    await edit(id, "package-10l");
    expect(await money(id)).toMatchObject({ outstandingCents: 2000, toReturnCents: 0, status: "UNPAID" });
    await walk(id, "CONFIRMED", "PICKING", "READY", "PICKED_UP");
    expect(await money(id)).toMatchObject({ outstandingCents: 2000, status: "UNPAID" });
    await expect(pay(id, 2001)).rejects.toMatchObject({ code: "PAYMENT_EXCEEDS_TOTAL" });
    await pay(id, 2000);
    expect(await money(id)).toMatchObject({ outstandingCents: 0, status: "PAID" });
    expect(await salesCents()).toBe(4500);
  });

  it("returns everything of an order that is cancelled after a part went back", async () => {
    const id = await paidTenLitres();
    await edit(id, "package-5l");
    await giveBack(id, 2000);
    await transitionOrder(database, { ...actor, orderId: id, status: "CANCELLED", reason: "Changed plans", expectedVersion: (await read(id)).version });
    expect(await money(id)).toMatchObject({ toReturnCents: 0 });
    await expect(giveBack(id, 2501)).rejects.toMatchObject({ code: "REFUND_EXCEEDS_PAID" });
    await giveBack(id, 2500);
    expect(await money(id)).toMatchObject({ status: "REFUNDED", toReturnCents: 0 });
    expect(await read(id)).toMatchObject({ status: "CANCELLED" });
  });

  it("is on Needs attention and the dashboard until it goes back, only for somebody who sees payments", async () => {
    const id = await paidTenLitres();
    await walk(id, "CONFIRMED");
    const look = async (role: "manager" | "blind") => {
      const context = { actor: { id: `extra-${role}`, role: "STAFF" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
      const list = await getAdminOrders(database, context, { list: { q: "", page: 1, pageSize: 20, offset: 0 }, filters: { triage: true } }) as { items: Array<Record<string, unknown>> };
      const { needsAction } = await getDashboard(database, { canReadOrders: true, canReadPayments: role === "manager" });
      return { listed: list.items.map(({ toReturnCents }) => toReturnCents), count: await countAdminTriageOrders(database, context), dashboard: needsAction?.items.map(({ reason, toReturnCents }) => [reason, toReturnCents]) };
    };
    for (const role of ["manager", "blind"]) await provisionAuthenticatedTestUser(database, { id: `extra-${role}`, shopId: "shop-main", email: `extra-${role}@example.com`, password: "Valid!pass123", role: "STAFF" });
    for (const permission of ["orders.payment.read", "orders.payment.write"] as const) await setTestPermission(database, { userId: "extra-blind", permission, granted: false });
    const nothing = { listed: [], count: 0, dashboard: [] };
    expect(await look("manager")).toEqual(nothing);
    await edit(id, "package-5l");
    expect(await look("manager")).toEqual({ listed: [2000], count: 1, dashboard: [["MONEY_TO_RETURN", 2000]] });
    expect(await look("blind")).toEqual(nothing);
    await giveBack(id, 2000);
    expect(await look("manager")).toEqual(nothing);
  });

  it("counts the same in SQL as for one order", async () => {
    const template = await read(await paidTenLitres());
    await database.delete(orderPayments);
    await database.delete(orders);
    const [before, handover, after] = ["2026-08-01T08:00:00.000Z", "2026-08-01T10:00:00.000Z", "2026-08-01T12:00:00.000Z"];
    const moves: Array<Array<["PAYMENT" | "REFUND", number, string]>> = [
      [], [["PAYMENT", 1000, before]], [["PAYMENT", 2500, before]], [["PAYMENT", 4500, before]], [["PAYMENT", 4500, before], ["REFUND", 2000, before]], [["PAYMENT", 4500, before], ["REFUND", 3000, before]],
      [["PAYMENT", 4500, before], ["REFUND", 2000, after]], [["PAYMENT", 4500, before], ["REFUND", 1000, before], ["REFUND", 1500, after]], [["PAYMENT", 2500, before], ["REFUND", 500, after]], [["PAYMENT", 2500, before], ["REFUND", 2500, after]],
    ];
    const states = [["READY", null], ["PICKED_UP", handover], ["PICKED_UP", "2026-08-01T13:00:00+03:00"], ["PICKED_UP", null], ["CANCELLED", null], ["NO_SHOW", null]] as const;
    for (const [s, [status, completedAt]] of states.entries()) for (const [m, move] of moves.entries()) for (const finalTotalCents of [2500, 0, null]) {
      const id = `${s}-${m}-${finalTotalCents}`;
      await database.insert(orders).values({ ...template, id, publicReference: id, idempotencyKey: id, status, completedAt, finalTotalCents });
      if (move.length) await database.insert(orderPayments).values(move.map(([kind, amountCents, recordedAt], n) => ({ id: `${id}-${n}`, shopId: "shop-main", orderId: id, kind, amountCents, method: "CASH" as const, recordedAt, actor: "test-actor" })));
    }
    const rows = await database.select({ id: orders.id, status: orderPaymentStatusSql, toReturnCents: orderToReturnCentsSql }).from(orders);
    expect(rows).toHaveLength(180);
    const payments = await database.select().from(orderPayments);
    for (const { id, ...inSql } of rows) {
      const { status, toReturnCents } = summarizeOrderPayments(await read(id), payments.filter(({ orderId }) => orderId === id));
      expect(inSql, id).toEqual({ status, toReturnCents });
    }
  });
});

describe("the phone order (#1429)", () => {
  type Who = "manager" | "staff";
  let cookies: Record<Who, string>;
  beforeEach(async () => {
    const signedIn = async (role: "MANAGER" | "STAFF") => (await provisionAuthenticatedTestUser(database, { id: `phone-${role}`, shopId: "shop-main", email: `phone-${role}@example.com`.toLowerCase(), password: "Valid!pass123", role })).headers.get("cookie")!;
    cookies = { manager: await signedIn("MANAGER"), staff: await signedIn("STAFF") };
  });
  const answer = async (response: Response) => { const { code, fieldErrors, data } = await response.json(); return { status: response.status, code, fieldErrors, data }; };
  const post = (path: string, body: object, who?: Who) => new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", ...(who && { cookie: cookies[who] }) }, body: JSON.stringify(body) });
  const phone = async (who: Who, values: object = {}) => answer(await (await import("@/app/api/admin/orders/external/route")).POST(post("/api/admin/orders/external", { ...pickupInput(crypto.randomUUID()), source: "PHONE", status: "NEW", ...values }, who)));
  const days = () => database.select().from(availability).orderBy(availability.businessDate);
  const anyway = { allowDateOverride: true };

  it("[RES-03] The web shop is paused: customers cannot order, but staff can save a phone order", async () => {
    await database.update(shops).set({ active: false });
    const online = await answer(await (await import("@/app/api/public/orders/route")).POST(post("/api/public/orders", pickupInput("paused-online"))));
    expect(online).toMatchObject({ status: 409, code: "SHOP_PAUSED" });
    expect(await database.select().from(orders)).toEqual([]);
    expect((await phone("staff")).status).toBe(201);
  });

  it("[RES-07] Only a manager can take an order on a day without planned litres, and nobody can on a day that staff closed", async () => {
    const unplanned = { fulfillmentDate: "2099-09-01" };
    await database.update(availability).set({ acceptsOrders: false, manualSoldOut: true, manualSoldOutReason: "Storm" }).where(eq(availability.id, "availability-main"));
    await database.update(availability).set({ acceptsOrders: false }).where(eq(availability.id, "availability-next"));
    const before = await days();
    // The right alone changes nothing: a manager must ask for the exception on that order (#712).
    for (const values of [unplanned, { fulfillmentDate: "2099-08-14" }]) expect(await phone("manager", values)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect(await phone("manager", { ...anyway, fulfillmentDate: "2099-02-31" })).toMatchObject({ status: 422, code: "VALIDATION_ERROR" });
    for (const values of [unplanned, { fulfillmentDate: "2099-08-14" }]) {
      expect(await phone("staff", values)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
      expect(await phone("staff", { ...anyway, ...values })).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
    for (const values of [{}, anyway]) expect(await phone("manager", values)).toMatchObject({ status: 409, code: "DATE_CLOSED" });
    expect((await phone("staff")).status).toBe(409);
    expect(await database.select().from(orders)).toEqual([]);
    expect(await days()).toEqual(before);

    expect((await phone("manager", { ...anyway, ...unplanned })).status).toBe(201);
    expect((await days()).at(-1)).toMatchObject({ businessDate: "2099-09-01", capacityMl: 5000, reservedMl: 5000, acceptsOrders: false });
    expect((await phone("manager", { ...anyway, fulfillmentDate: "2099-08-14" })).status).toBe(201);
    expect((await days()).find(({ id }) => id === "availability-next")).toMatchObject({ acceptsOrders: false, capacityMl: 10_000, reservedMl: 5000 });
  });

  it("[RES-09] Nobody can sell more litres than the day has left, not even a manager", async () => {
    await database.update(availability).set({ capacityMl: 10_000, reservedMl: 5000 }).where(eq(availability.id, "availability-main"));
    await database.insert(packages).values({ id: "phone-10l", shopId: "shop-main", productId: "product-berries", labelFi: "10 litraa", labelEn: "10 litres", volumeMl: 10_000, priceCents: 4500, active: true, sortOrder: 9 });
    const before = await days();
    for (const who of ["staff", "manager"] as const) expect(await phone(who, { packageId: "phone-10l" })).toMatchObject({ status: 409, code: "CAPACITY_CHANGED" });
    expect(await phone("manager", { ...anyway, packageId: "phone-10l" })).toMatchObject({ status: 409, code: "CAPACITY_CHANGED" });
    expect(await days()).toEqual(before);
    // What is left can still be sold.
    expect((await phone("staff")).status).toBe(201);
  });

  it("[RES-10] A forgotten order can be recorded later: it counts in the sales of its day and does not change the planned litres", async () => {
    const day = "2026-08-01";
    await database.insert(availability).values({ id: "past-day", shopId: "shop-main", productId: "product-berries", businessDate: day, capacityMl: 5000, reservedMl: 5000, updatedAt: new Date().toISOString() });
    const before = await days();
    const { idempotencyKey, productId, packageId, quantity, customerName, mobile } = pickupInput("forgotten-order");
    const past = { idempotencyKey, productId, packageId, quantity, customerName, mobile, fulfillmentDate: day, fulfillmentMethod: "PICKUP", completedStatus: "PICKED_UP", completedAt: `${day}T12:00:00+03:00`, source: "PHONE", reason: "Forgotten on Saturday" };
    expect((await answer(await (await import("@/app/api/admin/orders/historical/route")).POST(post("/api/admin/orders/historical", past, "staff")))).status).toBe(201);
    expect((await getReport(database, { from: day, to: day })).sales).toMatchObject({ fulfilledOrders: 1, fulfilledLitresMl: 5000, fulfilledSalesCents: 2500 });
    expect(await days()).toEqual(before);
  });

  it.each(["PHONE", "WHATSAPP"])('[ORD-11] "Create and confirm" confirms at once, and the way the order came in counts as the contact: %s', async (source) => {
    expect(await phone("staff", { source, status: "CONFIRMED" })).toMatchObject({ status: 201, data: { status: "CONFIRMED" } });
    expect(await database.select().from(orders)).toMatchObject([{ status: "CONFIRMED", contactChannel: source, contactedBy: "phone-STAFF", contactedAt: expect.any(String) }]);
  });

  it("[ORD-12] Only a manager can save another price than the catalog's, and must write a reason", async () => {
    const agreed = { agreedItemSubtotalCents: 2000, adjustmentReason: "Regular customer" };
    expect(await phone("staff", agreed)).toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(await phone("manager", { ...agreed, adjustmentReason: undefined })).toMatchObject({ status: 422, fieldErrors: { adjustmentReason: "REQUIRED" } });
    expect(await database.select().from(orders)).toEqual([]);
    expect((await phone("manager", agreed)).status).toBe(201);
    expect(await database.select().from(orders)).toMatchObject([{ itemSubtotalCents: 2000 }]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "order.created"));
    expect(JSON.parse(entry.detailsJson!)).toMatchObject({ catalogItemSubtotalCents: 2500, itemSubtotalCents: 2000, adjustmentReason: "Regular customer" });
  });
});

describe("changing and cancelling an order (#1439)", () => {
  const actor = { actor: "test-actor" };
  const day = async (id = "availability-main") => (await database.query.availability.findFirst({ where: eq(availability.id, id) }))!;
  const read = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
  const placed = async (values: Partial<Parameters<typeof submitOrder>[1]> = {}) =>
    (await database.query.orders.findFirst({ where: eq(orders.publicReference, (await submitOrder(database, { ...pickupInput(crypto.randomUUID()), ...values })).publicReference) }))!;
  const edit = (order: { id: string; version: number }, values: Partial<Parameters<typeof updateManagerOrder>[1]>) => updateManagerOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, ...values });
  const move = (order: { id: string; version: number }, status: Parameters<typeof transitionOrder>[1]["status"], reason?: string) => transitionOrder(database, { ...actor, orderId: order.id, expectedVersion: order.version, status, reason });
  const tenLitres = { packageId: "package-10l" };

  it.each(["CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED"] as const)("[ORD-04] Cancelling an order needs a reason: %s", async (status) => {
    const { id } = await placed();
    const from = { CUSTOMER_DECLINED: "NEW", CANCELLED: "NEW", CANCELLED_BY_CUSTOMER: "CONFIRMED", REJECTED: "READY" } as const;
    await database.update(orders).set({ status: from[status] }).where(eq(orders.id, id));
    const before = await read(id);
    for (const reason of [undefined, " ", "x"]) await expect(move(before, status, reason)).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422, message: expect.stringMatching(/reason/i) });
    expect(await read(id)).toEqual(before);
    expect((await day()).reservedMl).toBe(5000);
    await move(before, status, "Changed plans");
    expect(await read(id)).toMatchObject({ status, statusReason: "Changed plans" });
    expect((await day()).reservedMl).toBe(0);
  });

  it("[ORD-05] Two staff change the same order: the second change is refused, so nothing is lost", async () => {
    const opened = await placed();
    await edit(opened, { fulfillmentDate: "2099-08-14" });
    const first = await read(opened.id);
    await expect(edit(opened, tenLitres)).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    await expect(move(opened, "CANCELLED", "Changed plans")).rejects.toMatchObject({ code: "STALE_VERSION", status: 409 });
    expect(await read(opened.id)).toEqual(first);
    expect(first).toMatchObject({ fulfillmentDate: "2099-08-14", volumeMl: 5000, status: "NEW" });
    expect([(await day()).reservedMl, (await day("availability-next")).reservedMl]).toEqual([0, 5000]);
  });

  it("[ORD-07] A new catalog price does not change an old order when only the day changes. Another amount takes today's price", async () => {
    const order = await placed();
    await database.update(packages).set({ priceCents: 4000 }).where(eq(packages.id, "package-5l"));
    await database.update(packages).set({ priceCents: 8000 }).where(eq(packages.id, "package-10l"));
    expect(await read(order.id)).toMatchObject({ itemSubtotalCents: 2500, finalTotalCents: 2500 });
    const moved = await edit(order, { fulfillmentDate: "2099-08-14" });
    expect(await read(order.id)).toMatchObject({ itemSubtotalCents: 2500, finalTotalCents: 2500 });
    await database.update(availability).set({ capacityMl: 20_000 }).where(eq(availability.id, "availability-next"));
    await edit(moved, tenLitres);
    expect(await read(order.id)).toMatchObject({ itemSubtotalCents: 8000, finalTotalCents: 8000 });
    await database.update(packages).set({ priceCents: 9000 }).where(eq(packages.id, "package-10l"));
    await edit(await read(order.id), { quantity: 2 });
    expect(await read(order.id)).toMatchObject({ itemSubtotalCents: 18000, finalTotalCents: 18000 });
  });

  it("[ORD-08] An order that was ever paid cannot be deleted, also when all its money was returned", async () => {
    const order = await placed();
    const remove = () => deleteManagerOrder(database, { ...actor, orderId: order.id, publicReference: order.publicReference, reason: "Test order" });
    await recordPayment(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents: 2500, method: "CASH" });
    await expect(remove()).rejects.toMatchObject({ code: "PAYMENT_EXISTS" });
    await move(await read(order.id), "CANCELLED", "Changed plans");
    const giveBack = (amountCents: number) => recordRefund(database, { ...actor, idempotencyKey: crypto.randomUUID(), orderId: order.id, amountCents, method: "CASH", reason: "Cancelled" });
    await giveBack(2400);
    await expect(remove()).rejects.toMatchObject({ code: "PAYMENT_EXISTS" });
    expect(await read(order.id)).toBeDefined();
    await giveBack(100);
    await expect(remove()).rejects.toMatchObject({ code: "PAYMENT_EXISTS", message: expect.stringContaining("Archive it instead") });
    expect(await read(order.id)).toBeDefined();
  });

  it("[ORD-13] An order cannot move to a day with too few litres, and keeps its old day and litres", async () => {
    await database.update(availability).set({ capacityMl: 10_000 }).where(eq(availability.id, "availability-main"));
    await database.update(availability).set({ reservedMl: 5000 }).where(eq(availability.id, "availability-next"));
    const order = await placed(tenLitres);
    const before = [await read(order.id), await day(), await day("availability-next")];
    await expect(edit(order, { fulfillmentDate: "2099-08-14" })).rejects.toMatchObject({ code: "CAPACITY_CHANGED", status: 409 });
    expect([await read(order.id), await day(), await day("availability-next")]).toEqual(before);
    expect((await day()).reservedMl).toBe(10_000);
    // What fits can still move.
    await edit(order, { packageId: "package-5l", fulfillmentDate: "2099-08-14" });
    expect([(await day()).reservedMl, (await day("availability-next")).reservedMl]).toEqual([0, 10_000]);
  });

  it("[ORD-15] An order cannot change to another berry: staff cancel it and make a new one", async () => {
    const now = "2026-01-01T00:00:00.000Z";
    const dates = { startDate: "2099-08-01", endDate: "2099-08-31", createdAt: now, updatedAt: now };
    await database.insert(seasons).values({ ...dates, id: "summer", shopId: "shop-main", nameFi: "Kesä", nameEn: "Summer", status: "ACTIVE" });
    await database.insert(products).values({ id: "product-blue", shopId: "shop-main", code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
    await database.insert(packages).values({ id: "package-blue", shopId: "shop-main", productId: "product-blue", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 3000, active: true });
    for (const productId of ["product-berries", "product-blue"]) {
      await database.insert(harvestSeasons).values({ ...dates, id: `harvest-${productId}`, shopId: "shop-main", productId, sharedSeasonId: "summer", nameFi: "Sato", nameEn: "Harvest", status: "ACTIVE" });
      await database.insert(availability).values({ id: `day-${productId}`, shopId: "shop-main", productId, seasonId: `harvest-${productId}`, businessDate: "2099-08-20", capacityMl: 10_000, updatedAt: now });
    }
    const blueberry = { productId: "product-blue", packageId: "package-blue" };
    const order = await placed({ fulfillmentDate: "2099-08-20" });
    await expect(edit(order, blueberry)).rejects.toMatchObject({ code: "SEASON_MISMATCH", status: 409 });
    expect(await read(order.id)).toEqual(order);
    expect([(await day("day-product-berries")).reservedMl, (await day("day-product-blue")).reservedMl]).toEqual([5000, 0]);
    await move(order, "CANCELLED", "Wants another berry");
    expect(await placed({ ...blueberry, fulfillmentDate: "2099-08-20" })).toMatchObject({ productId: "product-blue", itemSubtotalCents: 3000 });
    expect([(await day("day-product-berries")).reservedMl, (await day("day-product-blue")).reservedMl]).toEqual([0, 5000]);
  });
});
