import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postHistorical } from "@/app/api/admin/orders/historical/route";
import { POST as postRefund } from "@/app/api/admin/orders/[id]/refund/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orderPayments, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { authenticatedTestRequest, provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-historical-entry-test-"));
const KEY = "11111111-1111-4111-8111-111111111111";
const OTHER_KEY = "22222222-2222-4222-8222-222222222222";
const PASSWORD = "Historical-766!";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = "shop-main";
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  const shop = { timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" };
  await database.insert(shops).values([{ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", ...shop }, { id: "shop-other", slug: "other", nameFi: "Muu", nameEn: "Other", ...shop }]);
  await database.insert(products).values([{ id: "p", shopId: "shop-main" }, { id: "p2", shopId: "shop-other" }].map((row) => ({ ...row, code: "P", slug: "p", nameFi: "Marja", nameEn: "Berry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" })));
  await database.insert(packages).values([{ id: "pk", shopId: "shop-main", productId: "p" }, { id: "pk2", shopId: "shop-other", productId: "p2" }].map((row) => ({ ...row, labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 1000 })));
  await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "p", businessDate: "2026-07-01", capacityMl: 50000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: "2026-07-01T00:00:00.000Z" });
});
afterEach(() => { vi.useRealTimers(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(id: string, role: "STAFF" | "MANAGER" = "STAFF") {
  const email = `${id}@example.test`;
  await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email, password: PASSWORD, role, id });
  return (await authenticatedTestRequest(database, email, PASSWORD)).headers.get("cookie")!;
}
const json = (cookie: string | null, body: unknown) => new Request("http://localhost/api/admin/orders/x", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
const paid = { paymentAmountCents: 1000, paymentMethod: "CASH" };
async function record(cookie: string | null, change: Record<string, unknown> = {}) {
  const response = await postHistorical(json(cookie, {
    idempotencyKey: KEY, productId: "p", packageId: "pk", quantity: 1, fulfillmentDate: "2026-07-01", fulfillmentMethod: "PICKUP", customerName: "Aino", mobile: "+358401234567",
    completedStatus: "PICKED_UP", completedAt: "2026-07-01T12:00:00.000Z", source: "PHONE", reason: "Paper record", ...change,
  }));
  return { status: response.status, body: await response.json() };
}
const written = async () => ({ orders: await database.select().from(orders), payments: await database.select().from(orderPayments), customers: await database.select().from(customers), days: await database.select().from(availability), audit: (await database.select().from(auditEntries)).filter((entry) => entry.entityType !== "user") });
/** Moves the clock only; the database driver and Better Auth keep their real timers. */
const at = (instant: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(instant) });

describe("dates of a historical order (#813)", () => {
  it("refuses a date that does not exist or is after today, on its field, and writes nothing", async () => {
    at("2026-08-10T12:00:00Z");
    const cookie = await signIn("staff");
    const before = await written();
    for (const fulfillmentDate of ["not a date", "", "2099-13-45", "2026-02-29", "2026-06-31", "1.7.2026", "2026-08-11", "2099-08-13"]) {
      expect(await record(cookie, { ...paid, fulfillmentDate }), fulfillmentDate).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { fulfillmentDate: expect.any(String) } } });
    }
    for (const completedAt of [undefined, "", "not a date", "2026-13-01T12:00:00Z", "2026-02-30T12:00:00Z", "2026-07-01", "2026-07-01T12:00:00", "2026-08-10T12:00:01Z", "2099-08-13T12:00:00Z"]) {
      expect(await record(cookie, { ...paid, completedAt }), completedAt).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { completedAt: expect.any(String) } } });
    }
    expect(await written()).toEqual(before);
  });

  it("accepts today, a leap day and a day from years ago", async () => {
    at("2026-08-10T12:00:00Z");
    const cookie = await signIn("staff");
    for (const fulfillmentDate of ["2026-08-10", "2024-02-29", "1999-07-01"]) {
      expect(await record(cookie, { fulfillmentDate, completedAt: `${fulfillmentDate}T10:00:00Z`, idempotencyKey: crypto.randomUUID() })).toMatchObject({ status: 201, body: { data: { fulfillmentDate } } });
    }
  });

  it("changes day at midnight in Helsinki, not in UTC", async () => {
    at("2026-08-10T20:59:59Z");
    const cookie = await signIn("staff");
    const nextDay = { fulfillmentDate: "2026-08-11", completedAt: "2026-08-10T20:00:00Z" };
    expect((await record(cookie, nextDay)).status).toBe(422);
    vi.setSystemTime(new Date("2026-08-10T21:00:00Z"));
    expect((await record(cookie, nextDay)).status).toBe(201);
  });
});

describe("handover time of a historical order (#765)", () => {
  it("dates the order and its payment at the handover and keeps the time of entry apart", async () => {
    at("2026-08-10T12:00:00Z");
    // The same instant with an offset is stored in UTC, the form every other timestamp has.
    const { body } = await record(await signIn("staff"), { ...paid, completedAt: "2026-07-01T15:00:00+03:00" });
    expect(body.data).toMatchObject({ completedAt: "2026-07-01T12:00:00.000Z", pickupConfirmedAt: "2026-07-01T12:00:00.000Z", createdAt: "2026-08-10T12:00:00.000Z" });
    const { payments, audit } = await written();
    expect(payments).toMatchObject([{ recordedAt: "2026-07-01T12:00:00.000Z" }]);
    expect(audit.filter((entry) => entry.entityId === body.data.id).map((entry) => entry.createdAt)).toEqual(["2026-08-10T12:00:00.000Z", "2026-08-10T12:00:00.000Z"]);
  });

  it("counts the refund window from the handover, so a month-old pickup needs the override", async () => {
    at("2026-08-10T12:00:00Z");
    await database.update(shops).set({ refundWindowDays: 3 }).where(eq(shops.id, "shop-main"));
    const staff = await signIn("staff");
    const manager = await signIn("manager", "MANAGER");
    await database.insert(userPermissions).values({ id: "staff-refund", shopId: "shop-main", userId: "staff", permission: "orders.refund", granted: true, updatedAt: new Date().toISOString() });
    const refund = async (cookie: string, id: string) => {
      const response = await postRefund(json(cookie, { idempotencyKey: crypto.randomUUID(), amountCents: 100, method: "CASH", reason: "Soft berries" }), { params: Promise.resolve({ id }) });
      return { status: response.status, body: await response.json() };
    };
    const old = (await record(staff, paid)).body.data.id;
    expect(await refund(staff, old)).toMatchObject({ status: 409, body: { code: "REFUND_WINDOW_CLOSED" } });
    expect((await refund(manager, old)).status).toBe(201);
    const late = (await written()).audit.find((entry) => entry.action === "order.refund_recorded")!;
    expect(JSON.parse(late.detailsJson)).toMatchObject({ outsideWindow: true, windowClosedAt: "2026-07-04T21:00:00.000Z" });

    const sameDay = (await record(staff, { ...paid, idempotencyKey: OTHER_KEY, fulfillmentDate: "2026-08-10", completedAt: "2026-08-10T09:00:00Z" })).body.data.id;
    expect((await refund(staff, sameDay)).status).toBe(201);
  });
});

describe("retry of a historical order (#766)", () => {
  it.each([["with a payment", paid, 1], ["without a payment", {}, 0]])("saves a repeated request %s once and returns the original order", async (_, change, payments) => {
    const cookie = await signIn("staff");
    const first = await record(cookie, change);
    const saved = await written();
    expect(first.status).toBe(201);
    expect(saved.orders).toHaveLength(1);
    expect(saved.payments).toHaveLength(payments);
    // Spelled differently, but the same record.
    expect(await record(cookie, { ...change, idempotencyKey: `${KEY} `, mobile: "040 123 4567", customerName: " Aino ", completedAt: "2026-07-01T15:00:00+03:00" })).toMatchObject({ status: 201, body: { data: first.body.data } });
    expect(await written()).toEqual(saved);
    expect(saved.days[0].reservedMl).toBe(0);
  });

  it("saves concurrent requests with one key once", async () => {
    const cookie = await signIn("staff");
    const results = await Promise.all([record(cookie, paid), record(cookie, paid), record(cookie, paid)]);
    expect(results.map((result) => result.status)).toEqual([201, 201, 201]);
    expect(new Set(results.map((result) => result.body.data.id)).size).toBe(1);
    const saved = await written();
    expect([saved.orders, saved.payments, saved.customers].map((rows) => rows.length)).toEqual([1, 1, 1]);
    expect(saved.audit.map((entry) => entry.action).sort()).toEqual(["customer.created", "order.historical_created", "order.payment_recorded"]);
  });

  it("refuses the key with other content and writes nothing", async () => {
    const cookie = await signIn("staff");
    await record(cookie, paid);
    const saved = await written();
    for (const change of [{ paymentAmountCents: 999 }, { paymentMethod: "CARD" }, { paymentAmountCents: undefined, paymentMethod: undefined }, { customerName: "Eino" }, { mobile: "+358409999999" }, { completedAt: "2026-07-01T12:01:00.000Z" }, { fulfillmentDate: "2026-06-30" }, { itemSubtotalCents: 1100 }, { reason: "Another record" }, { source: "SMS" }]) {
      expect(await record(cookie, { ...paid, ...change }), JSON.stringify(change)).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    }
    expect(await written()).toEqual(saved);
  });

  it("saves an identical sale under a new key, and the same key of another shop does not matter", async () => {
    const now = new Date().toISOString();
    await database.insert(orders).values({ id: "foreign", shopId: "shop-other", publicReference: "H-OTHER", idempotencyKey: KEY, productId: "p2", packageId: "pk2", productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "5 l", packageLabelEn: "5 l", quantity: 1, volumeMl: 5000, itemSubtotalCents: 1000, deliveryFeeCents: 0, finalTotalCents: 1000, fulfillmentDate: "2026-07-01", fulfillmentMethod: "PICKUP", customerName: "Aino", mobile: "+358401234567", locale: "fi", status: "PICKED_UP", createdAt: now, updatedAt: now });
    const cookie = await signIn("staff");
    expect((await record(cookie, paid)).status).toBe(201);
    expect((await record(cookie, { ...paid, idempotencyKey: OTHER_KEY })).status).toBe(201);
    expect((await written()).orders.filter((order) => order.shopId === "shop-main")).toHaveLength(2);
  });

  it("can be retried with the same key after a failure that saved nothing", async () => {
    const cookie = await signIn("staff");
    const before = await written();
    await database.run(sql`CREATE TRIGGER fail_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'order.historical_created' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
    expect((await record(cookie, paid)).status).toBe(500);
    expect(await written()).toEqual(before);
    await database.run(sql`DROP TRIGGER fail_audit`);
    expect((await record(cookie, paid)).status).toBe(201);
  });

  it("asks staff to reload a page that sends no key, and refuses a malformed one", async () => {
    const cookie = await signIn("staff");
    const before = await written();
    expect(await record(cookie, { idempotencyKey: undefined })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", message: expect.stringMatching(/reload/i), fieldErrors: { idempotencyKey: expect.any(String) } } });
    for (const idempotencyKey of ["", "short", "x".repeat(65), " ".repeat(16), 12, null]) expect((await record(cookie, { idempotencyKey })).status).toBe(422);
    expect(await written()).toEqual(before);
  });

  it("checks permissions on a repeat too", async () => {
    const staff = await signIn("staff");
    expect((await record(staff, paid)).status).toBe(201);
    expect((await record(null, paid)).status).toBe(401);
    await database.insert(userPermissions).values({ id: "no-money", shopId: "shop-main", userId: "staff", permission: "orders.payment.write", granted: false, updatedAt: new Date().toISOString() });
    expect(await record(staff, paid)).toMatchObject({ status: 403, body: { message: "Permission required: orders.payment.write" } });
    await database.insert(userPermissions).values({ id: "no-create", shopId: "shop-main", userId: "staff", permission: "orders.create", granted: false, updatedAt: new Date().toISOString() });
    expect(await record(staff)).toMatchObject({ status: 403, body: { message: "Permission required: orders.create" } });
  });
});
