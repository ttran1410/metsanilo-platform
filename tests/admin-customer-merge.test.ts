import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { PATCH } from "@/app/api/admin/customers/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, orders, packages, products, shops } from "@/db/schema";
import { mergeCustomers } from "@/domain/customers";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-merge-test-"));
let database: Database;
let closeDatabase: () => void;
let cookie: string;
let testNumber = 0;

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
  await database.insert(shops).values([
    { id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" },
    { id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Other", pickupNameEn: "Other", pickupAddress: "Other", pickupInstructionsFi: "Other", pickupInstructionsEn: "Other", pickupTime: "20:00" },
  ]);
  await database.insert(products).values({ id: "product-main", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Test", nameEn: "Test", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
  await database.insert(packages).values({ id: "package-main", shopId: "shop-main", productId: "product-main", labelFi: "Test", labelEn: "Test", volumeMl: 5000, priceCents: 1000, active: true, sortOrder: 1 });
  const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: "admin@example.test", password: "Disposable-test-password-349!" });
  cookie = session.headers.get("cookie")!;
});

afterEach(() => {
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function insertCustomer(id: string, name: string, shopId = "shop-main", notes: string | null = null) {
  const now = new Date().toISOString();
  await database.insert(customers).values({ id, shopId, name, notes, createdAt: now, updatedAt: now });
}

async function insertOrder(id: string, customerId: string) {
  const now = new Date().toISOString();
  await database.insert(orders).values({
    id,
    shopId: "shop-main",
    publicReference: `REF-${id}`,
    idempotencyKey: `key-${id}`,
    productId: "product-main",
    packageId: "package-main",
    customerId,
    productNameFi: "Test",
    productNameEn: "Test",
    packageLabelFi: "Test",
    packageLabelEn: "Test",
    quantity: 1,
    volumeMl: 5000,
    itemSubtotalCents: 1000,
    fulfillmentDate: "2099-08-20",
    fulfillmentMethod: "PICKUP",
    customerName: "Test customer",
    locale: "fi",
    createdAt: now,
    updatedAt: now,
  });
}

function patchCustomer(id: string, body: unknown) {
  return PATCH(new Request(`http://localhost/api/admin/customers/${id}`, {
    method: "PATCH",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

describe("admin customer merge contract", () => {
  it("rejects a self-merge at the API boundary without changing customer or audit data", async () => {
    await insertCustomer("customer-self", "Self customer", "shop-main", "Keep this note");
    const before = await database.query.customers.findFirst({ where: eq(customers.id, "customer-self") });

    const response = await patchCustomer("customer-self", { action: "merge", duplicateId: "customer-self" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-self") })).toEqual(before);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects self-merge at the domain boundary without starting a destructive merge", async () => {
    await insertCustomer("customer-domain-self", "Self customer", "shop-main", "Keep this note");

    await expect(mergeCustomers(database, "customer-domain-self", "customer-domain-self", "admin@example.test"))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-domain-self") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects a missing duplicate ID without writes", async () => {
    await insertCustomer("customer-missing-duplicate", "Primary customer");

    const response = await patchCustomer("customer-missing-duplicate", { action: "merge" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-missing-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("does not merge a customer from another shop", async () => {
    await insertCustomer("customer-primary", "Primary customer");
    await insertCustomer("customer-foreign", "Foreign customer", "shop-other");

    await expect(mergeCustomers(database, "customer-primary", "customer-foreign", "admin@example.test"))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-primary") })).toBeDefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-foreign") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("reassigns duplicate orders, combines notes, deletes the duplicate, and audits a valid merge", async () => {
    await insertCustomer("customer-primary", "Primary customer", "shop-main", "Primary note");
    await insertCustomer("customer-duplicate", "Duplicate customer", "shop-main", "Duplicate note");
    await insertOrder("order-duplicate", "customer-duplicate");

    const response = await patchCustomer("customer-primary", { action: "merge", duplicateId: "customer-duplicate" });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: "customer-primary", notes: "Primary note\n---\nMerged Note: Duplicate note" } });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-primary") })).toMatchObject({ notes: "Primary note\n---\nMerged Note: Duplicate note" });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-duplicate") })).toBeUndefined();
    expect(await database.query.orders.findFirst({ where: eq(orders.id, "order-duplicate") })).toMatchObject({ customerId: "customer-primary" });
    expect(await database.select().from(auditEntries)).toMatchObject([{
      shopId: "shop-main",
      actor: "admin@example.test",
      action: "customer.merged",
      entityType: "customer",
      entityId: "customer-primary",
      detailsJson: JSON.stringify({ primaryId: "customer-primary", mergedDuplicateId: "customer-duplicate", mergedDuplicateName: "Duplicate customer" }),
    }]);
  });
});