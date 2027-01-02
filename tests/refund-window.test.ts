import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postRefund } from "@/app/api/admin/orders/[id]/refund/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, orderPayments, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { getAdminOrderDetail } from "@/domain/admin-order-actions";
import { CAPACITY_RELEASING_STATUSES } from "@/domain/order-transitions";
import { deleteManagerOrder, recordPayment, recordRefund, submitOrder, transitionOrder } from "@/domain/orders";
import { isWithinRefundWindow, refundWindowClosesAt } from "@/domain/refund-window";
import { resetEnvForTests } from "@/lib/env";
import { defaultPermissionsForRole } from "@/lib/permissions";
import { authenticatedTestRequest, provisionAuthenticatedTestUser } from "./auth-fixture";

const HELSINKI = "Europe/Helsinki";

describe("refund window rule (#654)", () => {
  // Picked up 21.9.2026 14:00 Helsinki (EEST, UTC+3).
  const completedAt = "2026-09-21T11:00:00.000Z";

  it("is open until the end of day N in Helsinki for each window length", () => {
    for (const [days, closesAt] of [[1, "2026-09-22T21:00:00.000Z"], [3, "2026-09-24T21:00:00.000Z"], [7, "2026-09-28T21:00:00.000Z"]] as const) {
      expect(refundWindowClosesAt(completedAt, days, HELSINKI)?.toISOString()).toBe(closesAt);
      expect(isWithinRefundWindow(completedAt, days, HELSINKI, new Date(Date.parse(closesAt) - 1000))).toBe(true); // 23:59:59 on the last day
      expect(isWithinRefundWindow(completedAt, days, HELSINKI, new Date(closesAt))).toBe(false); // 00:00:00 the day after
    }
  });

  it("counts day 0 as the Helsinki calendar day of completion, not the UTC day", () => {
    // 21.9. 22:30 UTC is already 22.9. 01:30 in Helsinki.
    expect(refundWindowClosesAt("2026-09-21T22:30:00.000Z", 1, HELSINKI)?.toISOString()).toBe("2026-09-23T21:00:00.000Z");
  });

  it("follows the Helsinki DST changes on the last day", () => {
    // Summer time ends 25.10.2026: a window ending 26.10. closes at 00:00 EET (UTC+2).
    expect(refundWindowClosesAt("2026-10-23T09:00:00.000Z", 3, HELSINKI)?.toISOString()).toBe("2026-10-26T22:00:00.000Z");
    expect(isWithinRefundWindow("2026-10-23T09:00:00.000Z", 3, HELSINKI, new Date("2026-10-26T21:59:59.000Z"))).toBe(true);
    expect(isWithinRefundWindow("2026-10-23T09:00:00.000Z", 3, HELSINKI, new Date("2026-10-26T22:00:00.000Z"))).toBe(false);
    // Summer time starts 29.3.2026: a window ending 30.3. closes at 00:00 EEST (UTC+3).
    expect(refundWindowClosesAt("2026-03-27T10:00:00.000Z", 3, HELSINKI)?.toISOString()).toBe("2026-03-30T21:00:00.000Z");
    expect(isWithinRefundWindow("2026-03-27T10:00:00.000Z", 3, HELSINKI, new Date("2026-03-30T20:59:59.000Z"))).toBe(true);
    expect(isWithinRefundWindow("2026-03-27T10:00:00.000Z", 3, HELSINKI, new Date("2026-03-30T21:00:00.000Z"))).toBe(false);
  });

  it("never ends before the last day does, where the clocks change at midnight (#1157)", () => {
    // In the Azores 28.3.2027 starts at 01:00, which is 01:00 UTC.
    expect(refundWindowClosesAt("2027-03-26T12:00:00.000Z", 1, "Atlantic/Azores")?.toISOString()).toBe("2027-03-28T01:00:00.000Z");
  });

  it("has no limit when off and treats a missing completion time as outside the window", () => {
    expect(refundWindowClosesAt(completedAt, 0, HELSINKI)).toBeNull();
    expect(isWithinRefundWindow(completedAt, 0, HELSINKI, new Date("2030-01-01T00:00:00.000Z"))).toBe(true);
    expect(isWithinRefundWindow(null, 0, HELSINKI, new Date())).toBe(true);
    expect(isWithinRefundWindow(null, 3, HELSINKI, new Date())).toBe(false);
    expect(isWithinRefundWindow("not a date", 3, HELSINKI, new Date())).toBe(false);
  });

  it("grants orders.refund.override to Admin and Manager by default, not Staff", () => {
    expect(defaultPermissionsForRole("ADMIN")).toContain("orders.refund.override");
    expect(defaultPermissionsForRole("MANAGER")).toContain("orders.refund.override");
    expect(defaultPermissionsForRole("STAFF")).not.toContain("orders.refund.override");
    expect(defaultPermissionsForRole("CONTENT_CREATOR")).not.toContain("orders.refund.override");
  });
});

const directory = mkdtempSync(join(tmpdir(), "metsanilo-refund-window-test-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;
let orderId = "";

// Delivered 21.9.2026 14:00 Helsinki; a 3-day window closes at 25.9. 00:00 Helsinki (21:00 UTC on 24.9.).
const COMPLETED_AT = "2026-09-21T11:00:00.000Z";
const LAST_SECOND = "2026-09-24T20:59:59.000Z";
const CLOSED = "2026-09-24T21:00:00.000Z";

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" };
  await database.insert(shops).values([
    { id: "shop-main", slug: "main", nameFi: "Testikauppa", nameEn: "Test shop", ...shop },
    { id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", refundWindowDays: 1, ...shop },
  ]);
  await database.insert(products).values({ id: "product-berries", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Marjat", nameEn: "Berries", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
  await database.insert(packages).values({ id: "package-5l", shopId: "shop-main", productId: "product-berries", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true });
  await database.insert(availability).values({ id: "availability-main", shopId: "shop-main", productId: "product-berries", businessDate: "2099-08-13", capacityMl: 50000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString() });
  const receipt = await submitOrder(database, { locale: "fi", productId: "product-berries", packageId: "package-5l", quantity: 1, fulfillmentDate: "2099-08-13", fulfillmentMethod: "PICKUP", customerName: "Test Customer", mobile: "+358401234567", email: "test@example.com", notes: "", idempotencyKey: "refund-window-order-key" });
  const order = (await database.query.orders.findFirst({ where: eq(orders.publicReference, receipt.publicReference) }))!;
  orderId = order.id;
  await recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "test-actor", orderId, amountCents: 2500, method: "CASH" });
  await database.update(orders).set({ status: "PICKED_UP", completedAt: COMPLETED_AT }).where(eq(orders.id, orderId));
});

afterEach(() => {
  vi.useRealTimers();
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function at(instant: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(instant));
}

const setWindow = (refundWindowDays: number) => database.update(shops).set({ refundWindowDays }).where(eq(shops.id, "shop-main"));
const refund = (canOverrideRefundWindow?: boolean) => recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId, amountCents: 500, method: "CASH", reason: "Soft berries", canOverrideRefundWindow });
const refundRows = () => database.select().from(orderPayments).where(and(eq(orderPayments.orderId, orderId), eq(orderPayments.kind, "REFUND")));
async function refundAudit() {
  const [entry] = await database.select().from(auditEntries).where(and(eq(auditEntries.entityId, orderId), eq(auditEntries.action, "order.refund_recorded")));
  return JSON.parse(entry.detailsJson) as Record<string, unknown>;
}

describe("recordRefund refund window (#654)", () => {
  it("allows a refund at 23:59:59 on the last day without marking it late", async () => {
    await setWindow(3);
    at(LAST_SECOND);
    await refund();
    expect(await refundRows()).toHaveLength(1);
    expect(await refundAudit()).not.toHaveProperty("outsideWindow");
  });

  it("refuses a refund from 00:00:00 the day after without the override and writes nothing", async () => {
    await setWindow(3);
    at(CLOSED);
    await expect(refund()).rejects.toMatchObject({ code: "REFUND_WINDOW_CLOSED", status: 409 });
    await expect(refund(false)).rejects.toMatchObject({ code: "REFUND_WINDOW_CLOSED" });
    expect(await refundRows()).toHaveLength(0);
  });

  it("records a late refund with the override and marks the audit entry as outside the window", async () => {
    await setWindow(3);
    at(CLOSED);
    await refund(true);
    expect(await refundRows()).toHaveLength(1);
    expect(await refundAudit()).toMatchObject({ reason: "Soft berries", outsideWindow: true, windowClosedAt: CLOSED });
  });

  it("ends at midnight in the shop's own time zone (#1157)", async () => {
    await setWindow(3);
    await database.update(shops).set({ timezone: "America/Los_Angeles" }).where(eq(shops.id, "shop-main"));
    // Midnight after 24.9. in Los Angeles, ten hours after midnight in Helsinki.
    at("2026-09-25T06:59:59.000Z");
    await refund();
    at("2026-09-25T07:00:00.000Z");
    await expect(refund()).rejects.toMatchObject({ code: "REFUND_WINDOW_CLOSED" });
    expect(await refundRows()).toHaveLength(1);
  });

  it("has no limit when the window is off, the default", async () => {
    expect((await database.query.shops.findFirst({ where: eq(shops.id, "shop-main") }))?.refundWindowDays).toBe(0);
    at("2027-09-21T11:00:00.000Z");
    await refund();
    expect(await refundAudit()).not.toHaveProperty("outsideWindow");
  });

  it("uses only its own shop's setting", async () => {
    // shop-other has a 1-day window; shop-main stays off.
    at(CLOSED);
    await refund();
    expect(await refundRows()).toHaveLength(1);
  });

  it("treats a refundable order without a completion time as outside the window", async () => {
    await setWindow(7);
    await database.update(orders).set({ completedAt: null }).where(eq(orders.id, orderId));
    at(LAST_SECOND);
    await expect(refund()).rejects.toMatchObject({ code: "REFUND_WINDOW_CLOSED" });
    await refund(true);
    expect(await refundAudit()).toMatchObject({ outsideWindow: true, windowClosedAt: null });
  });

  it("still checks the reason on a late refund", async () => {
    await setWindow(1);
    at(CLOSED);
    await expect(recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId, amountCents: 500, method: "CASH", reason: " ", canOverrideRefundWindow: true })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("returns the shop's window length with the order detail", async () => {
    await setWindow(3);
    const actor = { id: "detail-admin", shopId: "shop-main", role: "ADMIN" as const, email: "detail-admin@example.test" };
    expect(await getAdminOrderDetail(database, { actor, shop: { id: "shop-main" } }, orderId)).toMatchObject({ refundWindowDays: 3, order: { completedAt: COMPLETED_AT } });
  });
});

describe("money on an order that ended without a handover (#716, #718)", () => {
  const currentOrder = async () => (await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))!;
  const refundCents = (amountCents: number) => recordRefund(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId, amountCents, method: "CASH", reason: "Order cancelled" });

  it("refunds a paid order cancelled from READY in parts, keeps it cancelled and releases its litres once", async () => {
    await setWindow(1);
    await database.update(orders).set({ status: "READY", completedAt: null }).where(eq(orders.id, orderId));
    await transitionOrder(database, { actor: "manager@example.test", orderId, status: "CANCELLED", expectedVersion: (await currentOrder()).version, reason: "Customer called" });
    const reservedAfterCancel = (await database.query.availability.findFirst())!.reservedMl;
    await expect(deleteManagerOrder(database, { orderId, publicReference: (await currentOrder()).publicReference, reason: "Test order", actor: "manager@example.test" })).rejects.toMatchObject({ code: "PAYMENT_EXISTS", message: expect.not.stringContaining("cancel the order instead") });

    await refundCents(1000);
    await expect(refundCents(1501)).rejects.toMatchObject({ code: "REFUND_EXCEEDS_PAID" });
    await refundCents(1500);

    expect(await currentOrder()).toMatchObject({ status: "CANCELLED", statusReason: "Customer called" });
    expect((await database.query.availability.findFirst())!.reservedMl).toBe(reservedAfterCancel);
    expect(await refundRows()).toHaveLength(2);
    expect(await refundAudit()).not.toHaveProperty("outsideWindow");
    await expect(refundCents(1)).rejects.toMatchObject({ code: "REFUND_EXCEEDS_PAID" });
    // It was paid, so it stays in the sales, also now that the shop holds nothing (#1509).
    await expect(deleteManagerOrder(database, { orderId, publicReference: (await currentOrder()).publicReference, reason: "Test order", actor: "manager@example.test" })).rejects.toMatchObject({ code: "PAYMENT_EXISTS", message: expect.stringContaining("Archive it instead") });
  });

  it.each(CAPACITY_RELEASING_STATUSES)("refunds a %s order in full without the override, also with a pending fee, and takes no new payment on it", async (status) => {
    await setWindow(1);
    // The old completion time must not matter: the window is only for completed orders.
    await database.update(orders).set({ status, completedAt: COMPLETED_AT, itemSubtotalCents: 9000, finalTotalCents: 9000 }).where(eq(orders.id, orderId));
    const before = await database.select().from(orderPayments);
    const auditBefore = await database.select().from(auditEntries);
    await expect(recordPayment(database, { idempotencyKey: crypto.randomUUID(), actor: "manager@example.test", orderId, amountCents: 100, method: "CASH" })).rejects.toMatchObject({ code: "INVALID_ORDER", status: 409 });
    expect(await database.select().from(orderPayments)).toEqual(before);
    expect(await database.select().from(auditEntries)).toEqual(auditBefore);

    await database.update(orders).set({ deliveryFeeCents: null, finalTotalCents: null }).where(eq(orders.id, orderId));
    await refundCents(2500);
    expect((await currentOrder()).status).toBe(status);
    expect(await refundAudit()).not.toHaveProperty("outsideWindow");
  });

  it("refunds a delivered order whose fee is still pending, inside its window", async () => {
    await database.update(orders).set({ status: "DELIVERED", completedAt: new Date().toISOString(), deliveryFeeCents: null, finalTotalCents: null }).where(eq(orders.id, orderId));
    await refundCents(500);
    expect((await currentOrder()).status).toBe("DELIVERED");
    await refundCents(2000);
    expect((await currentOrder()).status).toBe("REFUNDED");
  });

  it("still refuses a refund on an open order", async () => {
    await database.update(orders).set({ status: "READY" }).where(eq(orders.id, orderId));
    await expect(refundCents(500)).rejects.toMatchObject({ code: "INVALID_ORDER", status: 409 });
  });

  it("commits only one of two refunds racing for the same money", async () => {
    await database.update(orders).set({ status: "NO_SHOW" }).where(eq(orders.id, orderId));
    const results = await Promise.allSettled([refundCents(2000), refundCents(2000)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await refundRows()).toHaveLength(1);
  });
});

describe("POST /api/admin/orders/{id}/refund refund window (#654)", () => {
  async function signIn(id: string, role: "ADMIN" | "MANAGER" | "STAFF", grants: string[] = []) {
    const email = `${id}@example.test`;
    await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email, password: "Refund-window-test-654!", role, id });
    for (const permission of grants) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: "shop-main", userId: id, permission, granted: true, updatedAt: new Date().toISOString() });
    return (await authenticatedTestRequest(database, email, "Refund-window-test-654!")).headers.get("cookie")!;
  }
  const post = (body: unknown, cookie?: string) => postRefund(
    new Request(`http://localhost/api/admin/orders/${orderId}/refund`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    { params: Promise.resolve({ id: orderId }) },
  );
  // A new retry key for each request, like a newly opened dialog.
  const body = { get idempotencyKey() { return crypto.randomUUID(); }, amountCents: 500, method: "CASH", reason: "Soft berries" };

  it("requires a session, orders.refund, and a valid body", async () => {
    const staff = await signIn("staff", "STAFF");
    const manager = await signIn("manager", "MANAGER");
    const unauthenticated = await post(body);
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toMatchObject({ code: "UNAUTHORIZED" });
    const forbidden = await post(body, staff);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: "FORBIDDEN", message: "Permission required: orders.refund" });
    expect((await post({ ...body, reason: "" }, manager)).status).toBe(422);
    expect((await post("{not json", manager)).status).toBeGreaterThanOrEqual(400);
    expect(await refundRows()).toHaveLength(0);
  });

  it("refuses a refund after the window closes unless the user has orders.refund.override", async () => {
    const staffRefund = await signIn("staff-refund", "STAFF", ["orders.refund"]);
    const staffOverride = await signIn("staff-override", "STAFF", ["orders.refund", "orders.refund.override"]);
    const manager = await signIn("manager", "MANAGER");
    await setWindow(1);
    // Real clock (sessions need it): completed ten days ago, so a 1-day window has closed.
    await database.update(orders).set({ completedAt: new Date(Date.now() - 10 * 24 * 3_600_000).toISOString() }).where(eq(orders.id, orderId));

    const closed = await post(body, staffRefund);
    expect(closed.status).toBe(409);
    const error = await closed.json();
    expect(error).toMatchObject({ code: "REFUND_WINDOW_CLOSED" });
    expect(error.correlationId).toEqual(expect.any(String));
    expect(await refundRows()).toHaveLength(0);

    expect((await post(body, staffOverride)).status).toBe(201);
    expect((await post(body, manager)).status).toBe(201);
    expect(await refundRows()).toHaveLength(2);
  });

  it("refunds a cancelled order with orders.refund alone, after the window's length has passed (#716)", async () => {
    const staff = await signIn("staff", "STAFF");
    const staffRefund = await signIn("staff-refund", "STAFF", ["orders.refund"]);
    await setWindow(1);
    await database.update(orders).set({ status: "CANCELLED", completedAt: null }).where(eq(orders.id, orderId));
    expect((await post(body, staff)).status).toBe(403);
    expect((await post(body, staffRefund)).status).toBe(201);
    expect((await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))!.status).toBe("CANCELLED");
  });
});
