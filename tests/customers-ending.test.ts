import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as getCustomers } from "@/app/api/admin/customers/route";
import { POST as eraseCustomer } from "@/app/api/admin/customers/[id]/route";
import { POST as confirmContact } from "@/app/api/admin/customers/[id]/contact-confirmation/route";
import { POST as holdCustomer } from "@/app/api/admin/customers/[id]/retention-hold/route";
import { GET as getNavigationSummary } from "@/app/api/admin/navigation-summary/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { dataEndsSoon } from "@/domain/customer-data-periods";
import { findRetentionEligibleCustomers } from "@/domain/customers";
import { cleanUpOldData } from "@/domain/data-cleanup";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customers-ending-test-"));
const long = "2020-01-01T09:00:00.000Z";
let database: Database;
let closeDatabase = () => {};
let cookie = "";
let count = 0;

beforeEach(async () => {
  // 00.30 on 10 April in Finland, still 9 April in UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2028-04-09T21:30:00.000Z") });
  const url = `file:${join(directory, `test-${++count}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) {
    await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
    await database.insert(products).values({ id: `blue-${id}`, shopId: id, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2024-06-01", availableThrough: "2028-09-30" });
    await database.insert(packages).values({ id: `package-${id}`, shopId: id, productId: `blue-${id}`, labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  }
  cookie = await signIn("ADMIN");
});
afterEach(() => { closeDatabase(); resetDatabaseForTests(); vi.useRealTimers(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function signIn(role: Role) {
  const session = await provisionAuthenticatedTestUser(database, { id: role, shopId: SHOP, role, email: `${role.toLowerCase()}@example.test`, password: "Disposable-test-password-1225!" });
  return session.headers.get("cookie")!;
}
const permit = (role: Role, permission: string, granted: boolean) => database.insert(userPermissions).values({ id: `${role}-${permission}`, shopId: SHOP, userId: role, permission, granted, updatedAt: long });
const request = (path: string, body?: unknown) => new Request(`http://localhost/api/admin/${path}`, { method: body === undefined ? "GET" : "POST", headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const byId = (id: string) => ({ params: Promise.resolve({ id }) });

async function customer(id: string, lastOrder?: string, { shopId = SHOP, status = "PICKED_UP", ...values }: Partial<typeof customers.$inferInsert> & { status?: string } = {}) {
  await database.insert(customers).values({ id, shopId, name: id, createdAt: long, updatedAt: long, ...values });
  if (lastOrder) await order(id, lastOrder, status, shopId);
}
async function order(customerId: string, fulfillmentDate: string, status = "PICKED_UP", shopId = SHOP) {
  const id = `order-${++count}`;
  await database.insert(orders).values({ id, shopId, publicReference: id, idempotencyKey: id, productId: `blue-${shopId}`, packageId: `package-${shopId}`, customerId, productNameFi: "Mustikka", productNameEn: "Bilberry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, fulfillmentDate, fulfillmentMethod: "PICKUP", customerName: customerId, locale: "fi", status: status as "PICKED_UP", createdAt: long, updatedAt: long });
}
type Listed = { items: Array<{ id: string; dataEnd?: { on: string; because: string } | null }>; total: number; summary: { totalCustomers: number; endingCount?: number } };
async function list(query = ""): Promise<Listed> {
  const response = await getCustomers(request(`customers?${query}`));
  expect(response.status).toBe(200);
  return (await response.json()).data;
}
const ending = async (query = "") => (await list(`view=ending&${query}`)).items.map(({ id }) => id);
const menu = async () => (await (await getNavigationSummary(request("navigation-summary"))).json()).data;

it.each([
  ["2028-07-10", "2028-04-09", false], ["2028-07-10", "2028-04-10", true], ["2028-07-10", "2028-07-10", true], ["2028-07-10", "2030-01-01", true],
  // The last day of a shorter month.
  ["2028-05-31", "2028-02-28", false], ["2028-05-31", "2028-02-29", true], ["2029-02-28", "2028-11-27", false], ["2029-02-28", "2028-11-28", true],
])("asks from the same day three months before: end %s, today %s", (on, today, asks) => {
  expect(dataEndsSoon({ on, because: "HOLD", from: null }, today)).toBe(asks);
});

// By the shop's day, nearest end first, with the same people in the menu and the erase script.
it("[PRIV-03] Staff see the customer 3 months before the end. The shop erases nobody by itself", async () => {
  await customer("too-early", "2026-07-11");
  await customer("three-months", "2026-07-10");
  await customer("last-day", "2026-04-10");
  await customer("day-after", "2026-04-09");
  await customer("added", undefined, { createdAt: "2026-05-01T09:00:00.000Z" });
  await customer("cancelled", "2026-06-01", { status: "CANCELLED" });
  await customer("contact", "2024-01-01", { contactConfirmedAt: "2027-06-20T09:00:00.000Z", contactConfirmationExpiresAt: "2028-06-20T09:00:00.000Z" });
  await customer("hold", "2024-01-01", { retentionHoldUntil: "2028-06-30T23:59:59.000Z", retentionHoldReason: "Dispute" });
  await customer("open", "2024-01-01", { status: "NEW" });
  await customer("erased", "2024-01-01", { mobile: "ANONYMIZED-erased" });
  await customer("elsewhere", "2026-05-05", { shopId: "shop-other" });

  const { items, total, summary } = await list("view=ending");
  expect(items.map(({ id, dataEnd }) => [id, dataEnd?.on, dataEnd?.because])).toEqual([
    ["day-after", "2028-04-09", "ORDER"], ["last-day", "2028-04-10", "ORDER"], ["added", "2028-05-01", "ADDED"], ["cancelled", "2028-06-01", "ORDER"],
    ["contact", "2028-06-20", "CONTACT"], ["hold", "2028-06-30", "HOLD"], ["three-months", "2028-07-10", "ORDER"],
  ]);
  expect([total, summary.endingCount, (await menu()).endingCustomerCount]).toEqual([7, 7, 7]);
  expect((await findRetentionEligibleCustomers(database)).map(({ customerId }) => customerId)).toEqual(["day-after"]);

  // Opening the dashboard deletes other old data, but the customer whose time is over stays.
  const before = await database.select().from(customers);
  await cleanUpOldData(database, "DASHBOARD");
  expect(await database.select().from(customers)).toEqual(before);

  // Every view tells the end and the same number.
  const all = await list();
  expect(all.summary).toMatchObject({ totalCustomers: 10, endingCount: 7 });
  expect(Object.fromEntries(all.items.map(({ id, dataEnd }) => [id, dataEnd]))).toMatchObject({ "too-early": { on: "2028-07-11" }, open: null, erased: null });
});

it("searches, sorts and turns pages inside the list", async () => {
  await customer("anna", "2026-06-01");
  await customer("berta", "2026-05-01");
  await customer("cilla", "2026-05-01");
  expect(await ending()).toEqual(["berta", "cilla", "anna"]);
  expect(await ending("sort=name_asc")).toEqual(["anna", "berta", "cilla"]);
  expect(await ending("q=ann")).toEqual(["anna"]);
  expect(await ending("limit=2&page=2")).toEqual(["anna"]);
});

it("takes a customer off the list and the number when they are kept, held or erased, unless the new day is near", async () => {
  for (const id of ["keep", "hold", "near", "erase"]) await customer(id, "2026-04-20");
  const answer = async (response: Promise<Response>) => expect((await response).status).toBe(200);
  await answer(confirmContact(request("customers/keep/contact-confirmation", { channel: "PHONE" }), byId("keep")));
  expect(await ending()).toEqual(["erase", "hold", "near"]);
  await answer(holdCustomer(request("customers/hold/retention-hold", { until: "2029-01-31T23:59:59.000Z", reason: "Dispute" }), byId("hold")));
  await answer(holdCustomer(request("customers/near/retention-hold", { until: "2028-07-01T23:59:59.000Z", reason: "Dispute" }), byId("near")));
  expect(await ending()).toEqual(["erase", "near"]);
  await answer(eraseCustomer(request("customers/erase", {}), byId("erase")));
  expect(await ending()).toEqual(["near"]);
  expect((await menu()).endingCustomerCount).toBe(1);
});

it("erases nobody whose new order arrived meanwhile, and the customer has left the list", async () => {
  await customer("anna", "2026-04-20");
  expect(await ending()).toEqual(["anna"]);
  await order("anna", "2028-07-15", "NEW");
  const refused = await eraseCustomer(request("customers/anna", {}), byId("anna"));
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "CUSTOMER_HAS_OPEN_ORDERS" });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "anna"), columns: { name: true } })).toEqual({ name: "anna" });
  expect(await ending()).toEqual([]);
  expect((await menu()).endingCustomerCount).toBe(0);
});

it("tells it only to people who may read customers and keep data longer", async () => {
  await customer("anna", "2026-04-20");
  expect((await getCustomers(request("customers?view=ended"))).status).toBe(422);
  cookie = await signIn("MANAGER");
  expect(await ending()).toEqual(["anna"]);

  cookie = await signIn("STAFF");
  const refused = await getCustomers(request("customers?view=ending"));
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ code: "FORBIDDEN", correlationId: expect.any(String) });
  const seen = await list();
  expect(seen.summary).not.toHaveProperty("endingCount");
  expect(seen.items[0]).not.toHaveProperty("dataEnd");
  expect(await menu()).not.toHaveProperty("endingCustomerCount");
  await permit("STAFF", "customers.retention.manage", true);
  expect((await menu()).endingCustomerCount).toBe(1);
  await permit("STAFF", "customers.read", false);
  expect(await menu()).not.toHaveProperty("endingCustomerCount");
  expect((await getCustomers(request("customers?view=ending"))).status).toBe(403);

  cookie = "";
  expect((await getCustomers(request("customers?view=ending"))).status).toBe(401);
});
