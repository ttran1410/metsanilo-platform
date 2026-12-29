import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { PATCH as edit } from "@/app/api/admin/orders/[id]/route";
import { PUT as setFee } from "@/app/api/admin/orders/[id]/delivery-fee/route";
import { POST as handOver } from "@/app/api/admin/orders/[id]/handover/route";
import { POST as confirmPickup } from "@/app/api/admin/orders/[id]/pickup-confirm/route";
import { PUT as setPrice } from "@/app/api/admin/orders/[id]/pricing/route";
import { POST as setStatus } from "@/app/api/admin/orders/[id]/status/route";
import { POST as createOrder } from "@/app/api/admin/orders/external/route";
import { POST as recordPastOrder } from "@/app/api/admin/orders/historical/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #1052: a change to an order answers the order only to people who may read orders.
const SHOP = "shop-main";
const DAY = "2099-07-10";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-answer-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

const order = (id: string, values: Partial<typeof orders.$inferInsert>): typeof orders.$inferInsert => ({
  id, shopId: SHOP, publicReference: `REF-${id}`, idempotencyKey: id, productId: "blue", packageId: "package", productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 l", packageLabelEn: "1 l",
  quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, deliveryFeeCents: 0, finalTotalCents: 1000, fulfillmentDate: DAY, fulfillmentMethod: "PICKUP", customerName: "Secret Buyer", mobile: "+358401234567", locale: "fi", createdAt: now, updatedAt: now, ...values,
});

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2020-01-01", availableThrough: "2099-12-31" });
  await database.insert(packages).values({ id: "package", shopId: SHOP, productId: "blue", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "blue", businessDate: DAY, capacityMl: 50000, reservedMl: 3000, updatedAt: now });
  await database.insert(orders).values([
    order("pickup", { status: "CONFIRMED" }),
    order("ready", { status: "READY", fulfillmentDate: "2026-12-01" }),
    order("delivery", { status: "CONFIRMED", fulfillmentMethod: "DELIVERY", deliveryFeeCents: null, finalTotalCents: null, streetAddress: "Secret Street 1", postalCode: "28100", city: "Pori" }),
  ]);
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

async function signIn(canReadOrders: boolean) {
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "person@example.com", password: "Valid!pass123", role: "MANAGER", id: "person" });
  if (!canReadOrders) await database.insert(userPermissions).values({ id: "read", shopId: SHOP, userId: "person", permission: "orders.read", granted: false, updatedAt: now });
  return signedIn.headers.get("cookie")!;
}
type Route = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
async function send(route: Route, cookie: string, id: string, body: unknown) {
  const response = await route(new Request("http://localhost/api/admin/orders", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
  const answer = await response.json();
  expect(response.ok, JSON.stringify(answer)).toBe(true);
  return answer.data;
}
const KEY = "a-retry-key-long-enough-1";
const sale = { productId: "blue", packageId: "package", quantity: 1, fulfillmentMethod: "PICKUP", customerName: "Secret Buyer", mobile: "0401234567" };
const CHANGES: Array<[string, Route, string, unknown, string]> = [
  ["edit", edit, "pickup", { expectedVersion: 1 }, "CONFIRMED"],
  ["status", setStatus, "pickup", { expectedVersion: 1, status: "PICKING" }, "PICKING"],
  ["pickup confirmation", confirmPickup, "pickup", { expectedVersion: 1 }, "CONFIRMED"],
  ["price", setPrice, "pickup", { expectedVersion: 1, itemSubtotalCents: 900, reason: "Agreed" }, "CONFIRMED"],
  ["delivery fee", setFee, "delivery", { expectedVersion: 1, deliveryFeeCents: 500 }, "CONFIRMED"],
];
const NEW_ORDERS: Array<[string, Route, unknown, string]> = [
  ["new order", createOrder as Route, { ...sale, idempotencyKey: KEY, source: "PHONE", status: "NEW", locale: "fi", fulfillmentDate: DAY }, "NEW"],
  ["past order", recordPastOrder as Route, { ...sale, idempotencyKey: KEY, source: "PHONE", reason: "Written on paper", fulfillmentDate: "2026-12-01", completedStatus: "PICKED_UP", completedAt: "2026-12-01T10:00:00.000Z" }, "PICKED_UP"],
];

describe("the answer to an order change without orders.read", () => {
  it.each(CHANGES)("has no order data: %s", async (_name, route, id, body, status) => {
    expect(await send(route, await signIn(false), id, body)).toEqual({ id, publicReference: `REF-${id}`, status, version: 2 });
  });

  it("has no order data: handover, also when it is repeated", async () => {
    const cookie = await signIn(false);
    const body = { expectedVersion: 1, idempotencyKey: KEY, payment: { amountCents: 1000, method: "CASH" } };
    const expected = { order: { id: "ready", publicReference: "REF-ready", status: "PICKED_UP", version: 2 }, payment: expect.objectContaining({ amountCents: 1000, method: "CASH" }) };
    expect(await send(handOver, cookie, "ready", body)).toEqual(expected);
    expect(await send(handOver, cookie, "ready", body)).toEqual(expected);
  });

  it.each(NEW_ORDERS)("has only the reference staff need: %s", async (_name, route, body, status) => {
    const cookie = await signIn(false);
    const expected = { id: expect.any(String), publicReference: expect.any(String), status, version: 1 };
    expect(await send(route, cookie, "", body)).toEqual(expected);
    // The same request again returns the saved order.
    expect(await send(route, cookie, "", body)).toEqual(expected);
  });
});

describe("the answer to an order change with orders.read", () => {
  it("stays the whole order", async () => {
    const cookie = await signIn(true);
    expect(await send(edit, cookie, "pickup", { expectedVersion: 1 })).toMatchObject({ id: "pickup", version: 2, customerName: "Secret Buyer", mobile: "+358401234567" });
    expect(await send(setFee, cookie, "delivery", { expectedVersion: 1, deliveryFeeCents: 500 })).toMatchObject({ finalTotalCents: 1500, streetAddress: "Secret Street 1" });
    expect((await send(handOver, cookie, "ready", { expectedVersion: 1, idempotencyKey: KEY })).order).toMatchObject({ status: "PICKED_UP", customerName: "Secret Buyer" });
    for (const [name, route, body] of NEW_ORDERS) expect(await send(route, cookie, "", { ...body as object, idempotencyKey: `${KEY}-${name}` })).toMatchObject({ customerName: "Secret Buyer", customerId: expect.any(String), fulfillmentDate: expect.any(String) });
  });
});
