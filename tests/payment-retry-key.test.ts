import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as postHandover } from "@/app/api/admin/orders/[id]/handover/route";
import { POST as postPayment } from "@/app/api/admin/orders/[id]/payment/route";
import { POST as postRefund } from "@/app/api/admin/orders/[id]/refund/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, orderPayments, orders, packages, products, shopPaymentMethods, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { setUserPermission } from "@/domain/access";
import { authenticatedTestRequest, provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-payment-retry-test-"));
const KEY = "11111111-1111-4111-8111-111111111111";
const OTHER_KEY = "22222222-2222-4222-8222-222222222222";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;
let cookie = "";

function order(id: string, values: Partial<typeof orders.$inferInsert> = {}): typeof orders.$inferInsert {
  const now = new Date().toISOString();
  return { id, shopId: "shop-main", publicReference: id, idempotencyKey: `key-${id}`, productId: "p", packageId: "pk", productNameFi: "Marja", productNameEn: "Berry", packageLabelFi: "10 l", packageLabelEn: "10 l", quantity: 1, volumeMl: 10000, itemSubtotalCents: 4500, deliveryFeeCents: 0, finalTotalCents: 4500, fulfillmentDate: "2026-07-01", fulfillmentMethod: "PICKUP", customerName: "Customer", mobile: "0400000000", locale: "fi", status: "READY", createdAt: now, updatedAt: now, ...values };
}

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
  await database.insert(products).values({ id: "p", shopId: "shop-main", code: "P", slug: "p", nameFi: "Marja", nameEn: "Berry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "pk", shopId: "shop-main", productId: "p", labelFi: "10 l", labelEn: "10 l", volumeMl: 10000, priceCents: 4500 });
  await database.insert(orders).values([order("open"), order("second"), order("done", { status: "PICKED_UP", completedAt: new Date().toISOString() })]);
  await database.insert(orderPayments).values({ id: "seed", shopId: "shop-main", orderId: "done", amountCents: 4500, kind: "PAYMENT", method: "CASH", recordedAt: new Date().toISOString(), actor: "seed" });
  cookie = (await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "manager@example.test", password: "Payment-retry-791!", role: "MANAGER", id: "manager" })).headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const routes = { payment: postPayment, refund: postRefund, handover: postHandover };
async function send(kind: keyof typeof routes, orderId: string, body: Record<string, unknown>, as = cookie) {
  const response = await routes[kind](
    new Request(`http://localhost/api/admin/orders/${orderId}/${kind}`, { method: "POST", headers: { "content-type": "application/json", ...(as && { cookie: as }) }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: orderId }) },
  );
  return { status: response.status, body: await response.json() };
}
const payment = { amountCents: 1000, method: "CASH", reference: "till 1", idempotencyKey: KEY };
const refund = { amountCents: 1000, method: "CASH", reason: "Soft berries", idempotencyKey: KEY };
const rows = async (orderId: string) => (await database.select().from(orderPayments).where(eq(orderPayments.orderId, orderId))).filter((row) => row.id !== "seed");
const audits = async (orderId: string) => (await database.select().from(auditEntries).where(eq(auditEntries.entityId, orderId))).length;

describe.each([["payment", "open", payment, { amountCents: 1500 }], ["refund", "done", refund, { amountCents: 1500 }]] as const)("%s retry key (#791)", (kind, orderId, body, otherAmount) => {
  it("records a repeated request once and returns the original row", async () => {
    const first = await send(kind, orderId, body);
    const again = await send(kind, orderId, body);
    expect([first.status, again.status]).toEqual([201, 201]);
    expect(again.body.data).toEqual(first.body.data);
    expect(await rows(orderId)).toHaveLength(1);
    expect(await audits(orderId)).toBe(1);
  });

  it("records two concurrent requests with one key once", async () => {
    const results = await Promise.all([send(kind, orderId, body), send(kind, orderId, body), send(kind, orderId, body)]);
    expect(results.map((result) => result.status)).toEqual([201, 201, 201]);
    expect(new Set(results.map((result) => result.body.data.id)).size).toBe(1);
    expect(await rows(orderId)).toHaveLength(1);
    expect(await audits(orderId)).toBe(1);
  });

  it("refuses the key with other content and writes nothing", async () => {
    await send(kind, orderId, body);
    for (const change of [otherAmount, { method: "CARD" }, kind === "payment" ? { reference: "till 2" } : { reason: "Another reason" }]) {
      expect(await send(kind, orderId, { ...body, ...change })).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    }
    expect(await send(kind, orderId === "open" ? "second" : "open", body)).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    expect(await rows(orderId)).toHaveLength(1);
    expect(await audits(orderId)).toBe(1);
  });

  it("records an intentional identical one under a new key", async () => {
    await send(kind, orderId, body);
    expect((await send(kind, orderId, { ...body, idempotencyKey: OTHER_KEY })).status).toBe(201);
    expect(await rows(orderId)).toHaveLength(2);
  });

  it("asks staff to reload a page that sends no key, and refuses a malformed one", async () => {
    expect(await send(kind, orderId, { ...body, idempotencyKey: undefined })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", message: expect.stringMatching(/reload/i), fieldErrors: { idempotencyKey: expect.any(String) } } });
    for (const idempotencyKey of ["", "short", "x".repeat(65), 12, null]) expect((await send(kind, orderId, { ...body, idempotencyKey })).status).toBe(422);
    expect(await rows(orderId)).toHaveLength(0);
    expect(await audits(orderId)).toBe(0);
  });

  it("still confirms a recorded one after its method was turned off", async () => {
    const first = await send(kind, orderId, body);
    await database.insert(shopPaymentMethods).values({ id: "cash", shopId: "shop-main", method: "CASH", enabled: false, updatedAt: new Date().toISOString() });
    expect((await send(kind, orderId, body)).body.data).toEqual(first.body.data);
    expect((await send(kind, orderId, { ...body, idempotencyKey: OTHER_KEY })).body).toMatchObject({ code: "PAYMENT_METHOD_DISABLED" });
  });
});

it("moves the order to REFUNDED once when the final refund is repeated (#791)", async () => {
  const before = (await database.query.orders.findFirst({ where: eq(orders.id, "done") }))!;
  const full = { ...refund, amountCents: 4500 };
  expect((await send("refund", "done", full)).status).toBe(201);
  expect((await send("refund", "done", full)).status).toBe(201);
  expect(await database.query.orders.findFirst({ where: eq(orders.id, "done") })).toMatchObject({ status: "REFUNDED", version: before.version + 1 });
});

it("keeps retry keys of two shops apart (#791)", async () => {
  await database.insert(products).values({ id: "p2", shopId: "shop-other", code: "P", slug: "p", nameFi: "Marja", nameEn: "Berry", availableFrom: "2026-01-01", availableThrough: "2026-12-31" });
  await database.insert(packages).values({ id: "pk2", shopId: "shop-other", productId: "p2", labelFi: "10 l", labelEn: "10 l", volumeMl: 10000, priceCents: 4500 });
  await database.insert(orders).values(order("foreign", { shopId: "shop-other", productId: "p2", packageId: "pk2" }));
  await database.insert(orderPayments).values({ id: "foreign-payment", shopId: "shop-other", orderId: "foreign", amountCents: 700, kind: "PAYMENT", method: "CARD", recordedAt: new Date().toISOString(), actor: "other", idempotencyKey: KEY });
  expect(await send("payment", "open", payment)).toMatchObject({ status: 201, body: { data: { orderId: "open", amountCents: 1000 } } });
});

describe("handover with or without its payment (#948)", () => {
  const full = { amountCents: 4500, method: "CASH", reference: "till 1" };
  const payLater = { expectedVersion: 1, idempotencyKey: KEY };
  const handover = { ...payLater, payment: full };
  const state = async (orderId: string) => {
    const row = (await database.query.orders.findFirst({ where: eq(orders.id, orderId) }))!;
    return { status: row.status, version: row.version, paid: (await rows(orderId)).map(({ amountCents }) => amountCents), audits: await audits(orderId) };
  };
  const leftUnpaid = async (orderId: string) => (await database.select().from(auditEntries).where(eq(auditEntries.entityId, orderId))).some(({ detailsJson }) => JSON.parse(detailsJson).handedOverUnpaid === true);
  const untouched = { status: "READY", version: 1, paid: [], audits: 0 };
  beforeEach(async () => {
    await database.insert(orders).values([
      order("door", { fulfillmentMethod: "DELIVERY", status: "OUT_FOR_DELIVERY" }),
      order("shelf", { fulfillmentMethod: "DELIVERY" }),
      order("no-fee", { fulfillmentMethod: "DELIVERY", status: "OUT_FOR_DELIVERY", deliveryFeeCents: null, finalTotalCents: null }),
    ]);
  });

  it("takes the payment and hands over a pickup and a delivery", async () => {
    expect(await send("handover", "open", handover)).toMatchObject({ status: 200, body: { data: { order: { status: "PICKED_UP", version: 2, pickupConfirmedBy: "manager@example.test" }, payment: { amountCents: 4500, method: "CASH", reference: "till 1" } } } });
    expect(await state("open")).toEqual({ status: "PICKED_UP", version: 2, paid: [4500], audits: 2 });
    expect(await leftUnpaid("open")).toBe(false);
    expect((await send("handover", "door", { ...handover, idempotencyKey: OTHER_KEY })).status).toBe(200);
    expect(await state("door")).toEqual({ status: "DELIVERED", version: 2, paid: [4500], audits: 2 });
  });

  it("hands over unpaid without a payment, and the payment can follow", async () => {
    expect(await send("handover", "open", payLater)).toMatchObject({ status: 200, body: { data: { order: { status: "PICKED_UP" }, payment: null } } });
    expect(await state("open")).toEqual({ status: "PICKED_UP", version: 2, paid: [], audits: 1 });
    expect(await leftUnpaid("open")).toBe(true);
    expect((await send("payment", "open", { ...full, idempotencyKey: OTHER_KEY })).status).toBe(201);
  });

  it("changes nothing when the payment is refused", async () => {
    expect((await send("handover", "open", { ...handover, payment: { ...full, amountCents: 4501 } })).body.code).toBe("PAYMENT_EXCEEDS_TOTAL");
    await database.insert(shopPaymentMethods).values({ id: "card", shopId: "shop-main", method: "CARD", enabled: false, updatedAt: new Date().toISOString() });
    expect((await send("handover", "open", { ...handover, payment: { ...full, method: "CARD" } })).body.code).toBe("PAYMENT_METHOD_DISABLED");
    expect(await state("open")).toEqual(untouched);
    // Nothing was saved, so the same dialog can go on with a corrected amount.
    expect((await send("handover", "open", handover)).status).toBe(200);
  });

  it("takes no payment when the handover is refused", async () => {
    expect((await send("handover", "open", { ...handover, expectedVersion: 2 })).body.code).toBe("STALE_VERSION");
    expect((await send("handover", "shelf", handover)).body.code).toBe("INVALID_TRANSITION");
    expect((await send("handover", "no-fee", handover)).body.code).toBe("DELIVERY_FEE_PENDING");
    expect((await send("handover", "unknown", handover)).body.code).toBe("NOT_FOUND");
    expect([await state("open"), await state("shelf")]).toEqual([untouched, untouched]);
    expect(await rows("no-fee")).toEqual([]);
  });

  it.each([["with a payment", handover, [4500], 2], ["without one", payLater, [], 1]] as const)("does it once for repeated and simultaneous requests %s", async (_name, body, paid, entries) => {
    const results = await Promise.all([send("handover", "open", body), send("handover", "open", body), send("handover", "open", body)]);
    results.push(await send("handover", "open", body));
    expect(results.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    for (const result of results) expect(result.body.data).toEqual(results[0].body.data);
    expect(await state("open")).toEqual({ status: "PICKED_UP", version: 2, paid, audits: entries });
  });

  it("lets one of two people hand the order over and tells the other that it changed", async () => {
    const results = await Promise.all([send("handover", "open", handover), send("handover", "open", { ...handover, idempotencyKey: OTHER_KEY })]);
    expect(results.map(({ status, body }) => body.code ?? status).sort()).toEqual([200, "STALE_VERSION"]);
    expect(await state("open")).toEqual({ status: "PICKED_UP", version: 2, paid: [4500], audits: 2 });
  });

  it("refuses its key with other payment details", async () => {
    await send("handover", "open", handover);
    await send("handover", "second", { ...payLater, idempotencyKey: OTHER_KEY });
    for (const [orderId, body] of [["open", payLater], ["open", { ...handover, payment: { ...full, amountCents: 4000 } }], ["second", { ...handover, idempotencyKey: OTHER_KEY }]] as const) {
      expect(await send("handover", orderId, body)).toMatchObject({ status: 409, body: { code: "IDEMPOTENCY_CONFLICT" } });
    }
    expect([await rows("open"), await rows("second")].map(({ length }) => length)).toEqual([1, 0]);
  });

  it("refuses wrong input", async () => {
    for (const change of [{ expectedVersion: undefined }, { idempotencyKey: undefined }, { idempotencyKey: "short" }, { payment: { ...full, amountCents: 0 } }, { payment: { ...full, method: "GOLD" } }, { status: "DELIVERED" }]) {
      expect(await send("handover", "open", { ...handover, ...change })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    }
    expect(await state("open")).toEqual(untouched);
  });

  it("needs orders.transition, and orders.payment.write only for a payment", async () => {
    const admin = await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email: "admin@example.test", password: "Handover-948!", role: "ADMIN" });
    const without = async (permission: "orders.transition" | "orders.payment.write") => {
      const id = `without-${permission}`; const email = `${id}@example.test`;
      await provisionAuthenticatedTestUser(database, { shopId: "shop-main", email, password: "Handover-948!", role: "STAFF", id });
      await setUserPermission(database, admin, { userId: id, permission, granted: false });
      return (await authenticatedTestRequest(database, email, "Handover-948!")).headers.get("cookie")!;
    };
    expect((await send("handover", "open", handover, "")).status).toBe(401);
    expect((await send("handover", "open", payLater, await without("orders.transition"))).status).toBe(403);
    const noPayments = await without("orders.payment.write");
    expect((await send("handover", "open", handover, noPayments)).status).toBe(403);
    expect(await state("open")).toEqual(untouched);
    expect((await send("handover", "open", payLater, noPayments)).status).toBe(200);
  });
});
