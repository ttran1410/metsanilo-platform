import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { GET as AUDIT } from "@/app/api/admin/audit/route";
import { PATCH as CHANGE_CUSTOMER, POST as ERASE_CUSTOMER } from "@/app/api/admin/customers/[id]/route";
import { POST as PHONE_ORDER } from "@/app/api/admin/orders/external/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orders, packages, products, shops } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { provisionAuthenticatedTestUser } from "../auth-fixture";

// What the shop keeps about customers, as the owner approved it (#1501). Older tests in `tests/` prove the others and carry their IDs.
const SHOP = "shop-main";
const ZONE = "Europe/Helsinki";
const TODAY = dateKeyInTimezone(ZONE, new Date());
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-data-rules-"));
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
  manager = (await provisionAuthenticatedTestUser(database, { id: "manager", shopId: SHOP, role: "MANAGER", email: "manager@example.test", password: "Disposable-test-password-496!" })).headers.get("cookie")!;
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const request = (path: string, method = "GET", body?: object, cookie = manager) => new Request(`http://localhost/api/${path}`, { method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const berries = { productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP" };
const customerOf = async (customerName: string) => {
  const order = (await database.query.orders.findFirst({ where: eq(orders.customerName, customerName) }))!;
  return (await database.query.customers.findFirst({ where: eq(customers.id, order.customerId!) }))!;
};
async function reserve(who: object) {
  expect((await WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", ...berries, ...who }, ""))).status).toBe(201);
}

it("[PRIV-08] Only a clear yes puts a customer on the offers list. Ordering without the tick is not a yes", async () => {
  await reserve({ customerName: "Anna Laine", mobile: "+358405550101" });
  await reserve({ customerName: "Liisa Salo", mobile: "+358405550102", marketingConsent: false });
  await reserve({ customerName: "Pekka Niemi", mobile: "+358405550103", marketingConsent: true });
  const byPhone = await PHONE_ORDER(request("admin/orders/external", "POST", { idempotencyKey: crypto.randomUUID(), ...berries, customerName: "Matti Koski", mobile: "+358405550104", status: "CONFIRMED", source: "PHONE" }));
  expect(byPhone.status).toBe(201);

  const said = async (name: string) => {
    const { marketingConsentStatus, marketingConsent } = await customerOf(name);
    // The offers list reads the second one.
    expect(marketingConsent).toBe(marketingConsentStatus === "CONSENTED");
    return marketingConsentStatus;
  };
  expect([await said("Anna Laine"), await said("Liisa Salo"), await said("Pekka Niemi"), await said("Matti Koski")]).toEqual(["NOT_CONSENTED", "NOT_CONSENTED", "CONSENTED", "NOT_CONSENTED"]);
  // Another order without the tick does not take the yes back either.
  await reserve({ customerName: "Pekka Niemi", mobile: "+358405550103" });
  expect(await said("Pekka Niemi")).toBe("CONSENTED");
});

it("[PRIV-11] The history shows who erased a customer, but not the customer's name or phone number", async () => {
  await reserve({ customerName: "Anna Laine", mobile: "+358405550101", email: "anna.laine@example.test" });
  const anna = await customerOf("Anna Laine");
  const order = (await database.query.orders.findFirst({ where: eq(orders.customerId, anna.id) }))!;
  // Changes that staff made before, so their entries are looked at too.
  expect((await CHANGE_CUSTOMER(request(`admin/customers/${anna.id}`, "PATCH", { action: "update", name: "Anna Laine-Koski", mobile: "+358405550109", streetAddress: "Testikatu 7", expectedVersion: anna.version, expectedConsentVersion: anna.consentVersion }), params(anna.id))).status).toBe(200);
  expect((await ORDER_STATUS(request(`admin/orders/${order.id}/status`, "POST", { status: "CUSTOMER_DECLINED", expectedVersion: order.version, reason: "Changed plans" }), params(order.id))).status).toBe(200);
  expect((await ERASE_CUSTOMER(request(`admin/customers/${anna.id}`, "POST"), params(anna.id))).status).toBe(200);

  const response = await AUDIT(request("admin/audit?limit=100"));
  expect(response.status).toBe(200);
  const shown = (await response.json()).data;
  const erased = shown.items.find(({ action }: { action: string }) => action === "customer.anonymized");
  expect(erased).toMatchObject({ actorInfo: { name: "manager@example.test" }, entityId: anna.id });
  const everything = JSON.stringify([shown, await database.select().from(auditEntries)]);
  for (const gone of ["Anna", "Laine", "5550101", "5550109", "anna.laine", "Testikatu"]) expect(everything).not.toContain(gone);
});
