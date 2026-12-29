import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { customers, orders, packages, products, reviews, shops, userPermissions } from "@/db/schema";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { GET } from "@/app/api/admin/reviews/route";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// #966: reading a review shows a customer or an order only to people who may read them, and never a whole row.
const SHOP = "shop-main";
const now = "2027-01-01T00:00:00.000Z";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-review-detail-test-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;

const CUSTOMER = { id: "customer", name: "Profile Name" };
const ORDER = { id: "order", publicReference: "REF-1", status: "PICKED_UP", fulfillmentDate: "2027-07-10" };

beforeEach(async () => {
  testNumber += 1;
  const url = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  process.env.SHOP_ID = SHOP;
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of [SHOP, "shop-other"]) await database.insert(shops).values({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info" });
  await database.insert(products).values({ id: "blue", shopId: SHOP, code: "blue", slug: "blue", nameFi: "Mustikka", nameEn: "Blueberry", availableFrom: "2027-06-01", availableThrough: "2027-09-30" });
  await database.insert(packages).values({ id: "package", shopId: SHOP, productId: "blue", labelFi: "1 l", labelEn: "1 l", volumeMl: 1000, priceCents: 1000 });
  await database.insert(customers).values({ ...CUSTOMER, shopId: SHOP, mobile: "+358401234567", email: "profile@example.test", notes: "secret profile note", createdAt: now, updatedAt: now });
  await database.insert(orders).values({
    ...ORDER, status: "PICKED_UP", shopId: SHOP, idempotencyKey: "secret-key", customerId: CUSTOMER.id, productId: "blue", packageId: "package",
    productNameFi: "Mustikka", productNameEn: "Blueberry", packageLabelFi: "1 l", packageLabelEn: "1 l", quantity: 1, volumeMl: 1000, itemSubtotalCents: 1000, finalTotalCents: 1000,
    fulfillmentMethod: "PICKUP", customerName: "Snapshot Name", mobile: "+358401234567", locale: "fi", createdAt: now, updatedAt: now,
  });
  const review = { displayName: "Aino", rating: 5, originalText: "Good berries", createdAt: now, updatedAt: now };
  await database.insert(reviews).values([
    { ...review, id: "linked", shopId: SHOP, customerId: CUSTOMER.id, orderId: ORDER.id, productId: "blue" },
    { ...review, id: "unlinked", shopId: SHOP },
    { ...review, id: "foreign", shopId: "shop-other" },
  ]);
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

async function signIn(role: Role, overrides: Record<string, boolean> = {}) {
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: "reader@example.com", password: "Valid!pass123", role, id: "reader" });
  for (const [permission, granted] of Object.entries(overrides)) {
    await database.insert(userPermissions).values({ id: permission, shopId: SHOP, userId: "reader", permission, granted, updatedAt: now });
  }
  return signedIn.headers.get("cookie")!;
}
const read = (id: string, cookie = "") => GET(new Request(`http://localhost/api/admin/reviews?id=${id}`, { headers: { cookie } }));

describe("GET /api/admin/reviews?id=", () => {
  it.each<[string, Role, Record<string, boolean>, typeof CUSTOMER | null, typeof ORDER | null]>([
    ["a content creator", "CONTENT_CREATOR", {}, null, null],
    ["a person with only customers.read", "CONTENT_CREATOR", { "customers.read": true }, CUSTOMER, null],
    ["a person with only orders.read", "CONTENT_CREATOR", { "orders.read": true }, null, ORDER],
    ["staff whose customers.read was taken away", "STAFF", { "customers.read": false }, null, ORDER],
    ["a manager", "MANAGER", {}, CUSTOMER, ORDER],
  ])("shows %s only the linked data they may read", async (_name, role, overrides, customer, order) => {
    const response = await read("linked", await signIn(role, overrides));
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({ review: { id: "linked", originalText: "Good berries" }, product: { id: "blue" }, season: null });
    // Exact, so a new column on either table never reaches this answer by itself.
    expect(data.customer).toEqual(customer);
    expect(data.order).toEqual(order);
  });

  it("answers a review without links with no customer and no order", async () => {
    const { data } = await (await read("unlinked", await signIn("MANAGER"))).json();
    expect(data).toMatchObject({ review: { id: "unlinked" }, customer: null, order: null, product: null, season: null });
  });

  it("refuses people who are signed out or may not read reviews", async () => {
    expect((await read("linked")).status).toBe(401);
    const response = await read("linked", await signIn("STAFF", { "reviews.read": false }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
  });

  it("does not find a review of another shop", async () => {
    const response = await read("foreign", await signIn("MANAGER"));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "NOT_FOUND" });
  });
});
