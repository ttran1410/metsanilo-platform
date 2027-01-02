import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { PATCH as CHANGE_CUSTOMER } from "@/app/api/admin/customers/[id]/route";
import { POST as ANSWER } from "@/app/api/admin/orders/[id]/customer-identity/route";
import { GET as ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, customers, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { createCustomer } from "@/domain/customers";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// The rules about customers' data that the owner approved (#1499). All people are made up.
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const PEKKAS_NUMBER = "+358405550101";
const pekkaHimself = { customerName: "Pekka Laine", mobile: PEKKAS_NUMBER };
const directory = mkdtempSync(join(tmpdir(), "metsanilo-privacy-rules-"));
let database: Database;
let closeDatabase = () => {};
let count = 0;
let visitor = 0;
let manager = "";

beforeEach(async () => {
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: ZONE, active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "20:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2026-07-01", availableThrough: "2099-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values({ id: "today", shopId: SHOP, productId: "bilberry", businessDate: TODAY, capacityMl: 90_000, cutoffOverride: "OPEN", updatedAt: new Date().toISOString() });
  manager = await signIn("MANAGER");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(role: "MANAGER" | "STAFF", refused?: string) {
  const id = `person-${++visitor}`;
  const cookie = (await provisionAuthenticatedTestUser(database, { id, shopId: SHOP, role, email: `${id}@example.test`, password: "Disposable-test-password-496!" })).headers.get("cookie")!;
  if (refused) await database.insert(userPermissions).values({ id: `${id}-no`, shopId: SHOP, userId: id, permission: refused, granted: false, updatedAt: new Date().toISOString() });
  return cookie;
}
const request = (path: string, method: string, body?: object, cookie = manager) => new Request(`http://localhost/api/${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
/** An order from the reservation form. */
async function reserve(who: { customerName: string; mobile: string }, marketingConsent: boolean) {
  const response = await WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", ...who, marketingConsent }, ""));
  expect(response.status).toBe(201);
  const { publicReference } = (await response.json()).data;
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
}
const customer = async (id: string) => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const page = async (orderId: string, cookie = manager) => (await (await ORDER(request(`admin/orders/${orderId}`, "GET", undefined, cookie), params(orderId))).json()).data;
/** What the order's page says about the box: true, or nothing. */
const told = async (orderId: string, cookie = manager) => (await page(orderId, cookie)).wantsOffers;
async function saveOffers(id: string, marketingConsent: boolean) {
  const { version, consentVersion } = await customer(id);
  const response = await CHANGE_CUSTOMER(request(`admin/customers/${id}`, "PATCH", { action: "update", expectedVersion: version, expectedConsentVersion: consentVersion, marketingConsent }), params(id));
  expect(response.status).toBe(200);
}

it("[PRIV-16] A saved customer ticks the box for offers: staff see it on the order, and the customer is added only when staff say so", async () => {
  const pekka = await createCustomer(database, { name: "Pekka Laine", mobile: PEKKAS_NUMBER });
  const silent = await reserve(pekkaHimself, false);
  const ticked = await reserve(pekkaHimself, true);
  expect([silent.customerId, ticked.customerId]).toEqual([pekka.id, pekka.id]);
  expect(await customer(pekka.id)).toMatchObject({ marketingConsent: false, marketingConsentStatus: "NOT_CONSENTED", version: pekka.version });
  expect(await told(silent.id)).toBeUndefined();
  expect(await told(ticked.id)).toBe(true);
  expect(await told(ticked.id, await signIn("STAFF"))).toBe(true);
  // Somebody who may not read customers gets the order without a word of it, also in its history.
  const hidden = await page(ticked.id, await signIn("STAFF", "customers.read"));
  expect(hidden.audit.map(({ action }: { action: string }) => action)).toContain("order.created");
  expect(JSON.stringify(hidden)).not.toContain("wantsOffers");

  await saveOffers(pekka.id, true);
  expect((await customer(pekka.id)).marketingConsent).toBe(true);
  expect(await told(ticked.id)).toBeUndefined();
  // He is on the list, so another tick is no news.
  expect(await told((await reserve(pekkaHimself, true)).id)).toBeUndefined();

  // A later no is newer than the tick. A tick after it is asked about again.
  await saveOffers(pekka.id, false);
  expect(await told(ticked.id)).toBeUndefined();
  expect(await told((await reserve(pekkaHimself, true)).id)).toBe(true);
});

it("tells it after staff answer who is ordering, and never of a new customer, who is on the list already (#1499)", async () => {
  const aino = await reserve({ customerName: "Aino Salo", mobile: "+358405550109" }, true);
  expect((await customer(aino.customerId!)).marketingConsent).toBe(true);
  expect(await told(aino.id)).toBeUndefined();

  const pekka = await createCustomer(database, { name: "Pekka Laine", mobile: PEKKAS_NUMBER });
  const unclear = await reserve({ customerName: "Liisa Laine", mobile: PEKKAS_NUMBER }, true);
  expect(unclear.customerId).toBeNull();
  expect(await told(unclear.id)).toBeUndefined();
  const answered = await ANSWER(request(`admin/orders/${unclear.id}/customer-identity`, "POST", { expectedVersion: unclear.version, answer: { answer: "NEW_OWNER", customerId: pekka.id, version: pekka.version } }), params(unclear.id));
  expect(answered.status).toBe(200);
  expect(await told(unclear.id)).toBe(true);
});
