import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { PATCH } from "@/app/api/admin/customers/[id]/route";
import { POST as resolveCustomerIdentity } from "@/app/api/admin/customers/[id]/identity/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, orders, packages, products, shops, userPermissions } from "@/db/schema";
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

async function insertCustomer(id: string, name: string, shopId = "shop-main", notes: string | null = null, mobile: string | null = null) {
  const now = new Date().toISOString();
  await database.insert(customers).values({ id, shopId, name, notes, mobile, createdAt: now, updatedAt: now });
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

function patchCustomer(id: string, body: unknown, requestCookie = cookie) {
  return PATCH(new Request(`http://localhost/api/admin/customers/${id}`, {
    method: "PATCH",
    headers: { cookie: requestCookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

function resolveIdentity(id: string, body: unknown, requestCookie = cookie) {
  return resolveCustomerIdentity(new Request(`http://localhost/api/admin/customers/${id}/identity`, {
    method: "POST",
    headers: { cookie: requestCookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

async function provisionStaffWithPermissionOverrides(id: string, overrides: Record<string, boolean>) {
  const session = await provisionAuthenticatedTestUser(database, {
    id,
    shopId: "shop-main",
    role: "STAFF",
    email: `${id}@example.test`,
    password: "Disposable-test-password-349!",
  });
  await database.insert(userPermissions).values(Object.entries(overrides).map(([permission, granted]) => ({
    id: `${id}-${permission}`,
    shopId: "shop-main",
    userId: id,
    permission,
    granted,
    updatedAt: new Date().toISOString(),
  })));
  return session.headers.get("cookie")!;
}

const invalidIdentityCommands: Array<{ description: string; input: Record<string, unknown>; field: string }> = [
  { description: "empty duplicate ID", input: { action: "MERGE", duplicateId: "", reason: "Verified duplicate" }, field: "duplicateId" },
  { description: "non-string duplicate ID", input: { action: "MERGE", duplicateId: 42, reason: "Verified duplicate" }, field: "duplicateId" },
  { description: "oversized duplicate ID", input: { action: "MERGE", duplicateId: "x".repeat(129), reason: "Verified duplicate" }, field: "duplicateId" },
  { description: "missing merge duplicate ID", input: { action: "MERGE", reason: "Verified duplicate" }, field: "duplicateId" },
  { description: "non-string reason", input: { action: "KEEP_SEPARATE", reason: 42 }, field: "reason" },
  { description: "oversized reason", input: { action: "KEEP_SEPARATE", reason: "x".repeat(501) }, field: "reason" },
];

describe("admin customer merge contract", () => {
  it("rejects an invalid customer ID path parameter before changing customer data", async () => {
    const response = await resolveIdentity("x".repeat(129), { action: "KEEP_SEPARATE", reason: "Contacts are distinct" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_ERROR",
      correlationId: expect.any(String),
      fieldErrors: { id: expect.any(String) },
    });
    expect(await database.select().from(customers)).toHaveLength(0);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it.each(invalidIdentityCommands)("rejects an invalid identity command: $description", async ({ input, field }) => {
    await insertCustomer("identity-validation-primary", "Primary customer");
    await insertCustomer("identity-validation-duplicate", "Duplicate customer");

    const response = await resolveIdentity("identity-validation-primary", input);
    const payload = await response.json();

    expect(response.status).toBe(422);
    expect(payload).toMatchObject({
      code: "VALIDATION_ERROR",
      correlationId: expect.any(String),
      fieldErrors: { [field]: expect.any(String) },
    });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-validation-primary") })).toBeDefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-validation-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects unknown identity actions without changing customer or audit data", async () => {
    await insertCustomer("identity-unknown-primary", "Primary customer");
    await insertCustomer("identity-unknown-duplicate", "Duplicate customer");

    const response = await resolveIdentity("identity-unknown-primary", {
      action: "UNKNOWN",
      duplicateId: "identity-unknown-duplicate",
      reason: "Verified duplicate",
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-unknown-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects unknown identity command fields instead of merging", async () => {
    await insertCustomer("identity-extra-primary", "Primary customer");
    await insertCustomer("identity-extra-duplicate", "Duplicate customer");

    const response = await resolveIdentity("identity-extra-primary", {
      action: "MERGE",
      duplicateId: "identity-extra-duplicate",
      reason: "Verified duplicate",
      unexpected: true,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-extra-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("keeps separate profiles with a valid identity command", async () => {
    await insertCustomer("identity-separate-primary", "Primary customer");

    const response = await resolveIdentity("identity-separate-primary", {
      action: "KEEP_SEPARATE",
      reason: "Contacts are distinct",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { resolved: true, action: "KEEP_SEPARATE" } });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-separate-primary") })).toMatchObject({
      matchStatus: "ACTIVE",
      notes: null,
    });
    expect(await database.select().from(auditEntries)).toMatchObject([
      { action: "customer.identity_kept_separate", detailsJson: JSON.stringify({ duplicateId: null, reason: "Contacts are distinct" }) },
    ]);
  });

  it("preserves existing notes when keeping profiles separate and records the reason in the audit", async () => {
    await insertCustomer("identity-notes-primary", "Primary customer", "shop-main", "Staff context to keep");
    await insertCustomer("identity-notes-duplicate", "Duplicate customer", "shop-main", "Separate profile context");

    const response = await resolveIdentity("identity-notes-primary", {
      action: "KEEP_SEPARATE",
      duplicateId: "identity-notes-duplicate",
      reason: "Contacts belong to different people",
    });

    expect(response.status).toBe(200);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-notes-primary") })).toMatchObject({
      matchStatus: "ACTIVE",
      notes: "Staff context to keep",
    });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-notes-duplicate") })).toMatchObject({
      notes: "Separate profile context",
    });
    expect(await database.select().from(auditEntries)).toMatchObject([
      { action: "customer.identity_kept_separate", detailsJson: JSON.stringify({ duplicateId: "identity-notes-duplicate", reason: "Contacts belong to different people" }) },
    ]);
  });

  it("rejects a self-merge at the API boundary without changing customer or audit data", async () => {
    await insertCustomer("customer-self", "Self customer", "shop-main", "Keep this note");
    const before = await database.query.customers.findFirst({ where: eq(customers.id, "customer-self") });

    const response = await patchCustomer("customer-self", { action: "merge", duplicateId: "customer-self", reason: "Verified duplicate" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-self") })).toEqual(before);
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects self-merge at the domain boundary without starting a destructive merge", async () => {
    await insertCustomer("customer-domain-self", "Self customer", "shop-main", "Keep this note");

    await expect(mergeCustomers(database, "customer-domain-self", "customer-domain-self", "admin@example.test", "Duplicate confirmed"))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-domain-self") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects a missing duplicate ID without writes", async () => {
    await insertCustomer("customer-missing-duplicate", "Primary customer");

    const response = await patchCustomer("customer-missing-duplicate", { action: "merge", reason: "Verified duplicate" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR", correlationId: expect.any(String) });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-missing-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("does not merge a customer from another shop", async () => {
    await insertCustomer("customer-primary", "Primary customer");
    await insertCustomer("customer-foreign", "Foreign customer", "shop-other");

    await expect(mergeCustomers(database, "customer-primary", "customer-foreign", "admin@example.test", "Duplicate confirmed"))
      .rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-primary") })).toBeDefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-foreign") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("reassigns duplicate orders, combines notes, deletes the duplicate, and audits a valid merge", async () => {
    await insertCustomer("customer-primary", "Primary customer", "shop-main", "Primary note");
    await insertCustomer("customer-duplicate", "Duplicate customer", "shop-main", "Duplicate note");
    await insertOrder("order-duplicate", "customer-duplicate");

    const response = await patchCustomer("customer-primary", { action: "merge", duplicateId: "customer-duplicate", reason: "Verified duplicate" });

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
      detailsJson: JSON.stringify({ primaryId: "customer-primary", mergedDuplicateId: "customer-duplicate", mergedDuplicateName: "Duplicate customer", reason: "Verified duplicate" }),
    }]);
  });

  it.each([
    { primaryNotes: null, duplicateNotes: "Duplicate note", expectedNotes: "Duplicate note" },
    { primaryNotes: "Primary note", duplicateNotes: null, expectedNotes: "Primary note" },
    { primaryNotes: null, duplicateNotes: null, expectedNotes: null },
  ])("identity merge preserves the available notes", async ({ primaryNotes, duplicateNotes, expectedNotes }) => {
    await insertCustomer("identity-merge-primary", "Primary customer", "shop-main", primaryNotes, "+358401234567");
    await insertCustomer("identity-merge-duplicate", "Duplicate customer", "shop-main", duplicateNotes, "+358401234567");

    const response = await resolveIdentity("identity-merge-primary", {
      action: "MERGE",
      duplicateId: "identity-merge-duplicate",
      reason: "Verified matching contact",
    });

    expect(response.status).toBe(200);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-merge-primary") })).toMatchObject({
      notes: expectedNotes,
    });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-merge-duplicate") })).toBeUndefined();
    expect(await database.select().from(auditEntries)).toMatchObject([
      { action: "customer.merged", detailsJson: expect.stringContaining('"reason":"Verified matching contact"') },
    ]);
  });

  it("rejects write-only users from both customer merge paths without writes", async () => {
    const writeOnlyCookie = await provisionStaffWithPermissionOverrides("write-only", { "customers.identity.resolve": false });
    await insertCustomer("write-primary", "Write primary", "shop-main", null, "+358401234567");
    await insertCustomer("write-duplicate", "Write duplicate", "shop-main", null, "+358401234567");
    await insertCustomer("identity-primary", "Identity primary", "shop-main", null, "+358401234567");
    await insertCustomer("identity-duplicate", "Identity duplicate", "shop-main", null, "+358401234567");

    const responses = [
      await patchCustomer("write-primary", { action: "merge", duplicateId: "write-duplicate", reason: "Verified duplicate" }, writeOnlyCookie),
      await resolveIdentity("identity-primary", { action: "MERGE", duplicateId: "identity-duplicate", reason: "Verified duplicate" }, writeOnlyCookie),
    ];

    expect(responses.map((response) => response.status)).toEqual([403, 403]);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "write-duplicate") })).toBeDefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("allows identity-resolution-only users to merge through both paths with audited reasons", async () => {
    const identityOnlyCookie = await provisionStaffWithPermissionOverrides("identity-only", {
      "customers.write": false,
      "customers.identity.resolve": true,
    });
    await insertCustomer("write-path-primary", "Write path primary", "shop-main", null, "+358401234567");
    await insertCustomer("write-path-duplicate", "Write path duplicate", "shop-main", null, "+358401234567");
    await insertCustomer("identity-path-primary", "Identity path primary", "shop-main", null, "+358401234567");
    await insertCustomer("identity-path-duplicate", "Identity path duplicate", "shop-main", null, "+358401234567");

    const responses = [
      await patchCustomer("write-path-primary", { action: "merge", duplicateId: "write-path-duplicate", reason: "Reviewed contact match" }, identityOnlyCookie),
      await resolveIdentity("identity-path-primary", { action: "MERGE", duplicateId: "identity-path-duplicate", reason: "Reviewed contact match" }, identityOnlyCookie),
    ];

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "write-path-duplicate") })).toBeUndefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-path-duplicate") })).toBeUndefined();
    expect(await database.select().from(auditEntries)).toMatchObject([
      { action: "customer.merged", detailsJson: expect.stringContaining('"reason":"Reviewed contact match"') },
      { action: "customer.merged", detailsJson: expect.stringContaining('"reason":"Reviewed contact match"') },
    ]);
  });

  it.each([undefined, "   "])("rejects both merge paths without a nonblank reason (%s)", async (reason) => {
    await insertCustomer("reason-patch-primary", "Patch primary");
    await insertCustomer("reason-patch-duplicate", "Patch duplicate");
    await insertCustomer("reason-identity-primary", "Identity primary", "shop-main", null, "+358401234567");
    await insertCustomer("reason-identity-duplicate", "Identity duplicate", "shop-main", null, "+358401234567");
    const reasonInput = reason === undefined ? {} : { reason };

    const responses = [
      await patchCustomer("reason-patch-primary", { action: "merge", duplicateId: "reason-patch-duplicate", ...reasonInput }),
      await resolveIdentity("reason-identity-primary", { action: "MERGE", duplicateId: "reason-identity-duplicate", ...reasonInput }),
    ];

    expect(responses.map((response) => response.status)).toEqual([422, 422]);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "reason-patch-duplicate") })).toBeDefined();
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "reason-identity-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });

  it("rejects a blank reason at the domain boundary without writes", async () => {
    await insertCustomer("customer-blank-reason-primary", "Primary customer");
    await insertCustomer("customer-blank-reason-duplicate", "Duplicate customer");

    await expect(mergeCustomers(database, "customer-blank-reason-primary", "customer-blank-reason-duplicate", "admin@example.test", "   "))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 422 });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-blank-reason-duplicate") })).toBeDefined();
    expect(await database.select().from(auditEntries)).toHaveLength(0);
  });
});