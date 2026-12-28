import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as postHistorical } from "@/app/api/admin/orders/historical/route";
import { PUT as putFee } from "@/app/api/admin/orders/[id]/delivery-fee/route";
import { POST as postPayment } from "@/app/api/admin/orders/[id]/payment/route";
import { PUT as putPricing } from "@/app/api/admin/orders/[id]/pricing/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orderPayments, orders, packages, products, shopPaymentMethods, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { authenticatedTestRequest, provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-historical-money-test-"));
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
  await database.insert(shops).values({ id: "shop-main", slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "p", shopId: "shop-main", code: "P", slug: "p", nameFi: "Marja", nameEn: "Berry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "pk", shopId: "shop-main", productId: "p", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 1000 });
  await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "p", businessDate: "2026-07-01", capacityMl: 50000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString() });
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** A Staff user, whose defaults include orders.create, orders.update and orders.payment.write, less the revoked permissions. */
async function signIn(id: string, revoked: string[] = []) {
  const email = `${id}@example.test`;
  await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email, password: "Historical-717!", role: "STAFF", id });
  for (const permission of revoked) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: "shop-main", userId: id, permission, granted: false, updatedAt: new Date().toISOString() });
  return (await authenticatedTestRequest(database, email, "Historical-717!")).headers.get("cookie")!;
}
const json = (method: string, cookie: string | null, body: unknown) => new Request("http://localhost/api/admin/orders/x", { method, headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
async function record(cookie: string | null, change: Record<string, unknown> = {}) {
  const response = await postHistorical(json("POST", cookie, {
    idempotencyKey: crypto.randomUUID(), productId: "p", packageId: "pk", quantity: 1, fulfillmentDate: "2026-07-01", fulfillmentMethod: "PICKUP", customerName: "Aino", mobile: "+358401234567",
    completedStatus: "PICKED_UP", completedAt: "2026-07-01T12:00:00.000Z", source: "PHONE", reason: "Paper record", ...change,
  }));
  return { status: response.status, body: await response.json() };
}
const delivery = { fulfillmentMethod: "DELIVERY", completedStatus: "DELIVERED" };
const written = async () => ({ orders: await database.select().from(orders), payments: await database.select().from(orderPayments), customers: await database.select().from(customers), days: await database.select().from(availability), audit: (await database.select().from(auditEntries)).filter((entry) => entry.entityType !== "user") });

describe("fee of a historical delivery (#717)", () => {
  it("is required, with or without a payment, and refuses without writing anything", async () => {
    const cookie = await signIn("staff");
    const before = await written();
    for (const change of [delivery, { ...delivery, paymentAmountCents: 1000, paymentMethod: "CASH" }]) {
      expect(await record(cookie, change)).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { deliveryFeeCents: expect.any(String) } } });
    }
    for (const deliveryFeeCents of [-1, 1.5, "5", null]) expect((await record(cookie, { ...delivery, deliveryFeeCents })).status).toBe(422);
    expect(await written()).toEqual(before);
  });

  it.each([[0, 1000], [500, 1500]])("accepts %s cents", async (deliveryFeeCents, finalTotalCents) => {
    const saved = await record(await signIn("staff"), { ...delivery, deliveryFeeCents, paymentAmountCents: finalTotalCents, paymentMethod: "CASH" });
    expect(saved).toMatchObject({ status: 201, body: { data: { deliveryFeeCents, finalTotalCents, status: "DELIVERED" } } });
    expect((await written()).days[0].reservedMl).toBe(0);
  });
});

describe("payment entered with a historical order (#754)", () => {
  it("accepts up to the total with its audit, and refuses the rest without writing anything", async () => {
    const cookie = await signIn("staff");
    const before = await written();
    expect(await record(cookie, { paymentAmountCents: 1001, paymentMethod: "CASH" })).toMatchObject({ status: 409, body: { code: "PAYMENT_EXCEEDS_TOTAL", fieldErrors: { paymentAmountCents: expect.any(String) } } });
    expect(await record(cookie, { ...delivery, deliveryFeeCents: 500, paymentAmountCents: 1501, paymentMethod: "CASH" })).toMatchObject({ status: 409, body: { code: "PAYMENT_EXCEEDS_TOTAL" } });
    for (const paymentAmountCents of [0, -100, 10.5, "1000"]) expect((await record(cookie, { paymentAmountCents, paymentMethod: "CASH" })).status).toBe(422);
    await database.insert(shopPaymentMethods).values({ id: "card", shopId: "shop-main", method: "CARD", enabled: false, updatedAt: new Date().toISOString() });
    expect(await record(cookie, { paymentAmountCents: 1000, paymentMethod: "CARD" })).toMatchObject({ status: 409, body: { code: "PAYMENT_METHOD_DISABLED" } });
    expect(await written()).toEqual(before);

    for (const paymentAmountCents of [1, 999, 1000]) {
      const { status, body } = await record(cookie, { paymentAmountCents, paymentMethod: "CASH" });
      expect(status).toBe(201);
      const [payment] = await database.select().from(orderPayments).where(eq(orderPayments.orderId, body.data.id));
      expect(payment).toMatchObject({ amountCents: paymentAmountCents, method: "CASH", actor: "staff@example.test" });
      const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, body.data.id));
      expect(audit.map((entry) => entry.action).sort()).toEqual(["order.historical_created", "order.payment_recorded"]);
      expect(JSON.parse(audit.find((entry) => entry.action === "order.payment_recorded")!.detailsJson)).toEqual({ paymentId: payment.id, amountCents: paymentAmountCents, method: "CASH" });
    }
  });

  it("needs orders.payment.write on top of orders.create, which alone still records the order", async () => {
    const creator = await signIn("creator", ["orders.payment.write"]);
    const payer = await signIn("payer", ["orders.create"]);
    const payment = { paymentAmountCents: 1000, paymentMethod: "CASH" };
    const before = await written();
    expect((await record(null, payment)).status).toBe(401);
    expect(await record(creator, payment)).toMatchObject({ status: 403, body: { code: "FORBIDDEN", message: "Permission required: orders.payment.write" } });
    expect(await record(payer, payment)).toMatchObject({ status: 403, body: { message: "Permission required: orders.create" } });
    expect(await written()).toEqual(before);
    expect((await record(creator)).status).toBe(201);
    expect(await database.select().from(orderPayments)).toHaveLength(0);
  });
});

describe("a delivered order saved before the fee was required (#717)", () => {
  async function stuck(paidCents = 0, refundedCents = 0) {
    const now = new Date().toISOString();
    await database.insert(orders).values({ id: "stuck", shopId: "shop-main", publicReference: "H-STUCK", idempotencyKey: "historical-stuck", productId: "p", packageId: "pk", productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "5 l", packageLabelEn: "5 l", quantity: 1, volumeMl: 5000, itemSubtotalCents: 1000, deliveryFeeCents: null, finalTotalCents: null, fulfillmentDate: "2026-07-01", fulfillmentMethod: "DELIVERY", customerName: "Aino", mobile: "+358401234567", locale: "fi", status: "DELIVERED", historicalEntry: true, completedAt: now, createdAt: now, updatedAt: now });
    for (const [kind, amountCents] of [["PAYMENT", paidCents], ["REFUND", refundedCents]] as const) if (amountCents) await database.insert(orderPayments).values({ id: `stuck-${kind}`, shopId: "shop-main", orderId: "stuck", amountCents, kind, method: "CASH", recordedAt: now, actor: "seed" });
  }
  const params = { params: Promise.resolve({ id: "stuck" }) };
  const setFee = async (cookie: string | null, deliveryFeeCents: number, expectedVersion = 1) => {
    const response = await putFee(json("PUT", cookie, { expectedVersion, deliveryFeeCents }), params);
    return { status: response.status, body: await response.json() };
  };

  it("can get its missing fee once and then the rest of its payment, and nothing else about its price can change", async () => {
    await stuck(1000);
    const staff = await signIn("staff");
    const reader = await signIn("reader", ["orders.update"]);
    const before = await written();
    expect((await setFee(null, 500)).status).toBe(401);
    expect((await setFee(reader, 500)).status).toBe(403);
    expect(await setFee(staff, 500, 2)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    const pricing = await putPricing(json("PUT", staff, { expectedVersion: 1, itemSubtotalCents: 1000, deliveryFeeCents: 500, reason: "Fee agreed" }), params);
    expect(await pricing.json()).toMatchObject({ code: "ORDER_LOCKED" });
    expect(await written()).toEqual(before);

    expect(await setFee(staff, 500)).toMatchObject({ status: 200, body: { data: { deliveryFeeCents: 500, finalTotalCents: 1500, status: "DELIVERED", version: 2 } } });
    const audit = (await written()).audit;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "order.delivery_fee_set", actor: "staff@example.test" });
    expect((await written()).days).toEqual(before.days);
    expect(await setFee(staff, 700, 2)).toMatchObject({ status: 409, body: { code: "ORDER_LOCKED" } });
    const pay = (amountCents: number) => postPayment(json("POST", staff, { idempotencyKey: crypto.randomUUID(), amountCents, method: "CASH" }), params);
    expect((await pay(501)).status).toBe(409);
    expect((await pay(500)).status).toBe(201);
  });

  it("refuses a fee that leaves the money it holds above the total, and says what to do", async () => {
    await stuck(1600);
    const staff = await signIn("staff");
    const before = await written();
    expect(await setFee(staff, 599)).toMatchObject({ status: 409, body: { code: "PAYMENT_EXCEEDS_TOTAL", message: expect.stringMatching(/refund/i) } });
    expect(await written()).toEqual(before);
    expect((await setFee(staff, 600)).status).toBe(200);
  });

  it("counts a refund against the money it holds", async () => {
    await stuck(1600, 600);
    expect(await setFee(await signIn("staff"), 0)).toMatchObject({ status: 200, body: { data: { finalTotalCents: 1000 } } });
  });

  it("stays closed to a fee when it was cancelled", async () => {
    await stuck();
    await database.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, "stuck"));
    expect(await setFee(await signIn("staff"), 500)).toMatchObject({ status: 409, body: { code: "ORDER_LOCKED" } });
  });
});
