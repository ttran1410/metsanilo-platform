import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, sql } from "drizzle-orm";
import { PATCH } from "@/app/api/admin/customers/[id]/route";
import { POST as resolveCustomerIdentity } from "@/app/api/admin/customers/[id]/identity/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customerIdentityKeys, customers, orderCustomerIdentityReviews, orders, reviews, packages, products, shops, userPermissions } from "@/db/schema";
import { lookupCustomerIdentity, resolveCustomerIdentity as resolveOrderCustomer } from "@/domain/customer-identity";
import { anonymizeCustomer, createCustomer, findRetentionEligibleCustomers, mergeCustomers } from "@/domain/customers";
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

/** Joining two names needs an answer (#1175). Where a test is not about it, the other name goes away. */
const oneName = (body: unknown) => /^merge$/i.test(String((body as { action?: unknown } | null)?.action)) ? { keepOtherName: false, ...body as object } : body;

function patchCustomer(id: string, body: unknown, requestCookie = cookie) {
  return PATCH(new Request(`http://localhost/api/admin/customers/${id}`, {
    method: "PATCH",
    headers: { cookie: requestCookie, "content-type": "application/json" },
    body: JSON.stringify(oneName(body)),
  }), { params: Promise.resolve({ id }) });
}

function resolveIdentity(id: string, body: unknown, requestCookie = cookie) {
  return resolveCustomerIdentity(new Request(`http://localhost/api/admin/customers/${id}/identity`, {
    method: "POST",
    headers: { cookie: requestCookie, "content-type": "application/json" },
    body: JSON.stringify(oneName(body)),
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
  { description: "non-string reason", input: { action: "KEEP_SEPARATE", duplicateId: "other", reason: 42 }, field: "reason" },
  { description: "oversized reason", input: { action: "KEEP_SEPARATE", duplicateId: "other", reason: "x".repeat(501) }, field: "reason" },
  { description: "keeping both without the other customer", input: { action: "KEEP_SEPARATE", reason: "Contacts are distinct" }, field: "duplicateId" },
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

  it("keeps the conflict review open when the KEEP_SEPARATE audit entry cannot be written", async () => {
    await insertCustomer("identity-separate-rollback", "Primary customer");
    await insertCustomer("identity-separate-other", "Other customer");
    await database.update(customers).set({ matchStatus: "CONFLICT_REVIEW" }).where(eq(customers.id, "identity-separate-rollback"));
    const before = (await database.query.customers.findFirst({ where: eq(customers.id, "identity-separate-rollback") }))!;
    await database.run(sql`CREATE TRIGGER reject_customer_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = 'customer.identity_kept_separate' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);

    const response = await resolveIdentity("identity-separate-rollback", { action: "KEEP_SEPARATE", duplicateId: "identity-separate-other", reason: "Contacts are distinct" });

    expect(response.status).toBe(500);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "identity-separate-rollback") })).toMatchObject({
      matchStatus: "CONFLICT_REVIEW", updatedAt: before.updatedAt,
    });
    expect(await database.select().from(auditEntries)).toEqual([]);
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

    await insertOrder("order-pending", "customer-duplicate");
    await database.update(orders).set({ customerId: null }).where(eq(orders.id, "order-pending"));
    await database.insert(orderCustomerIdentityReviews).values({
      id: "merge-pending-identity", shopId: "shop-main", orderId: "order-pending",
      reason: "AMBIGUOUS_IDENTIFIERS", candidateIdsJson: '["customer-primary","customer-duplicate"]',
      createdAt: new Date().toISOString(),
    });
    await database.insert(reviews).values(["APPROVED", "PENDING"].map((status, index) => ({
      id: `merge-review-${index}`, shopId: "shop-main", customerId: "customer-duplicate",
      orderId: "order-duplicate", displayName: "Reviewer", rating: 5, originalText: "Review text",
      status: status as "APPROVED" | "PENDING", sellerReplyText: "Thank you",
      verifiedBuyer: true, verificationType: "DIGITAL_ORDER" as const,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    })));
    const originalReviews = await database.select().from(reviews);
    const response = await patchCustomer("customer-primary", { action: "merge", duplicateId: "customer-duplicate", reason: "Verified duplicate", primaryVersion: 1, duplicateVersion: 1 });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id: "customer-primary", notes: "Primary note\n---\nMerged Note: Duplicate note" } });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-primary") })).toMatchObject({ notes: "Primary note\n---\nMerged Note: Duplicate note" });
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "customer-duplicate") })).toBeUndefined();
    expect(await database.query.orders.findFirst({ where: eq(orders.id, "order-duplicate") })).toMatchObject({ customerId: "customer-primary" });
    expect(await database.select().from(reviews)).toEqual(originalReviews.map((review) => ({ ...review, customerId: "customer-primary" })));
    expect((await database.select().from(orderCustomerIdentityReviews))[0].candidateIdsJson).toBe('["customer-primary"]');
    expect(await database.select().from(auditEntries)).toMatchObject([{
      shopId: "shop-main",
      actor: "admin",
      action: "customer.merged",
      entityType: "customer",
      entityId: "customer-primary",
      detailsJson: JSON.stringify({ primaryId: "customer-primary", mergedDuplicateId: "customer-duplicate", profilePrecedence: "PRIMARY", reviewedFields: [], retainedConsentStatus: "NOT_CONSENTED", retainedProfileFields: [], filledContactFields: [], addedSecondNames: 0, retainedProtections: { retentionHold: null, contactConfirmation: null }, reassignedIdentityKeys: 0, reason: "Verified duplicate" }),
    }]);
  });

  it("moves the duplicate's identity claims to the primary so its identifiers still resolve after the merge", async () => {
    const primary = await createCustomer(database, { name: "Primary customer", mobile: "+358401111111" }, "admin@example.test");
    const duplicate = await createCustomer(database, { name: "Duplicate customer", mobile: "+358402222222", email: "duplicate@example.test" }, "admin@example.test");

    const response = await patchCustomer(primary.id, { action: "merge", duplicateId: duplicate.id, reason: "Verified duplicate", primaryVersion: primary.version, duplicateVersion: duplicate.version });

    expect(response.status).toBe(200);
    const claims = await database.select({ customerId: customerIdentityKeys.customerId, identifierType: customerIdentityKeys.identifierType }).from(customerIdentityKeys);
    expect(claims).toHaveLength(3);
    expect(claims.every((claim) => claim.customerId === primary.id)).toBe(true);
    // The duplicate's email now resolves straight to the primary.
    expect(await lookupCustomerIdentity(database, { shopId: "shop-main", email: "duplicate@example.test" })).toMatchObject({ kind: "MATCH", customer: { id: primary.id } });
    // Its mobile differs from the primary's saved mobile, so the lookup surfaces
    // the primary for review instead of silently creating a new customer.
    expect(await lookupCustomerIdentity(database, { shopId: "shop-main", mobile: "+358402222222" })).toMatchObject({ kind: "CONFLICT", candidateIds: [primary.id] });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.merged"))).toMatchObject([
      { entityId: primary.id, detailsJson: expect.stringContaining('"reassignedIdentityKeys":2') },
    ]);
  });

  it("keeps the number and email of a joined profile that never claimed them (#921)", async () => {
    // A profile saved before identity claims (drizzle/0046) has only its fields, which go with the profile.
    await insertCustomer("claim-kept", "Aino Virtanen", "shop-main", null, "+358401111111");
    await insertCustomer("claim-gone", "Aino Virtanen", "shop-main", null, "+358402222222");
    await database.update(customers).set({ email: "kept@example.test" }).where(eq(customers.id, "claim-kept"));
    await database.update(customers).set({ email: "gone@example.test" }).where(eq(customers.id, "claim-gone"));

    const response = await patchCustomer("claim-kept", { action: "merge", duplicateId: "claim-gone", reason: "Same person", primaryVersion: 1, duplicateVersion: 1 });

    expect(response.status).toBe(200);
    for (const removed of [{ mobile: "+358402222222" }, { email: "gone@example.test" }]) {
      expect(await lookupCustomerIdentity(database, { shopId: "shop-main", ...removed })).toMatchObject({ kind: "CONFLICT", candidateIds: ["claim-kept"] });
    }
  });

  it("joins a profile whose number somebody else claimed, and leaves the claim with them (#921)", async () => {
    const other = await createCustomer(database, { name: "Eero Laine", mobile: "+358402222222" }, "admin@example.test");
    await insertCustomer("claim-kept", "Aino Virtanen", "shop-main", null, "+358401111111");
    await insertCustomer("claim-gone", "Aino Virtanen", "shop-main", null, "+358402222222");
    await database.update(customers).set({ email: "gone@example.test" }).where(eq(customers.id, "claim-gone"));

    const response = await patchCustomer("claim-kept", { action: "merge", duplicateId: "claim-gone", reason: "Same person", primaryVersion: 1, duplicateVersion: 1 });

    expect(response.status).toBe(200);
    expect(await lookupCustomerIdentity(database, { shopId: "shop-main", mobile: "+358402222222" })).toMatchObject({ kind: "MATCH", customer: { id: other.id } });
    expect(await database.select().from(customerIdentityKeys).where(eq(customerIdentityKeys.customerId, "claim-kept"))).toMatchObject([{ identifierType: "EMAIL" }]);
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
      duplicateId: "identity-merge-duplicate", primaryVersion: 1, duplicateVersion: 1,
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
      await patchCustomer("write-path-primary", { action: "merge", duplicateId: "write-path-duplicate", reason: "Reviewed contact match", primaryVersion: 1, duplicateVersion: 1 }, identityOnlyCookie),
      await resolveIdentity("identity-path-primary", { action: "MERGE", duplicateId: "identity-path-duplicate", reason: "Reviewed contact match", primaryVersion: 1, duplicateVersion: 1 }, identityOnlyCookie),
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
it("requires consent permission for both creation and editing", async () => {
  const staff = await provisionStaffWithPermissionOverrides("profile-editor", {
    "customers.write": true, "customers.consent.write": false,
  });
  const { POST: createCustomer } = await import("@/app/api/admin/customers/route");
  const deniedCreate = await createCustomer(new Request("http://localhost/api/admin/customers", {
    method: "POST",
    headers: { cookie: staff, "content-type": "application/json" },
    body: JSON.stringify({ name: "Consent check", email: "consent@example.test", marketingConsent: true }),
  }));
  expect(deniedCreate.status).toBe(403);
  await insertCustomer("consent-check", "Consent check", "shop-main", null, "+358401234567");
  const deniedEdit = await patchCustomer("consent-check", { expectedVersion: 1, marketingConsent: true, expectedConsentVersion: 1 }, staff);
  expect(deniedEdit.status).toBe(403);
  expect((await patchCustomer("consent-check", { name: "Renamed customer", expectedVersion: 1 }, staff)).status).toBe(200);
});

it("requires customer write permission for explicit default saving from an order", async () => {
  const staff = await provisionStaffWithPermissionOverrides("order-only-editor", {
    "orders.create": true, "customers.write": false,
  });
  const { POST: createOrder } = await import("@/app/api/admin/orders/external/route");
  const input = {
    productId: "unknown", packageId: "unknown", quantity: 1, fulfillmentDate: "2099-08-13",
    fulfillmentMethod: "PICKUP", customerName: "Permission check", email: "consent@example.test",
    status: "NEW", source: "PHONE", idempotencyKey: "profile-write-check",
  };
  function request(profileSaveIntent: string) {
    return createOrder(new Request("http://localhost/api/admin/orders/external", {
      method: "POST", headers: { cookie: staff, "content-type": "application/json" },
      body: JSON.stringify({ ...input, profileSaveIntent }),
    }));
  }
  expect((await request("SAVE")).status).toBe(403);
  expect((await request("ORDER_ONLY")).status).not.toBe(403);
});

it("rejects a merge after either reviewed customer profile changes", async () => {
  await insertCustomer("stale-merge-primary", "Primary customer");
  await insertCustomer("stale-merge-duplicate", "Duplicate customer", "shop-main", null, "+358401234568");
  expect((await patchCustomer("stale-merge-duplicate", { name: "Edited duplicate", expectedVersion: 1 })).status).toBe(200);
  const response = await patchCustomer("stale-merge-primary", {
    action: "merge", duplicateId: "stale-merge-duplicate", reason: "Verified duplicate",
    primaryVersion: 1, duplicateVersion: 1,
  });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "STALE_VERSION" });
  const missing = await patchCustomer("stale-merge-primary", { action: "merge", duplicateId: "stale-merge-duplicate", reason: "Verified duplicate", primaryVersion: 1 });
  expect(missing.status).toBe(422);
  expect(await missing.json()).toMatchObject({ code: "VALIDATION_ERROR" });
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "stale-merge-duplicate") })).toBeDefined();
});

it("accepts a partial customer address and offers duplicate recovery only to staff who can read customers", async () => {
  const { POST: createCustomer } = await import("@/app/api/admin/customers/route");
  const writeOnly = await provisionStaffWithPermissionOverrides("no-customer-read", {
    "customers.write": true, "customers.read": false,
  });
  const body = { name: "Customer with partial address", email: "partial@example.test", city: "Pori" };
  function request(requestCookie: string) {
    return createCustomer(new Request("http://localhost/api/admin/customers", {
      method: "POST",
      headers: { cookie: requestCookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
  }
  const created = await request(cookie);
  expect(created.status).toBe(200);
  const { data: customer } = await created.json();
  expect(customer).toMatchObject({ city: "Pori", streetAddress: null, postalCode: null });
  const duplicate = await request(cookie);
  expect(duplicate.status).toBe(409);
  expect(await duplicate.json()).toMatchObject({ code: "CUSTOMER_ALREADY_EXISTS", detail: { customerId: customer.id } });
  const restricted = await request(writeOnly);
  expect(restricted.status).toBe(409);
  const restrictedBody = await restricted.json();
  expect(restrictedBody.code).toBe("CUSTOMER_ALREADY_EXISTS");
  expect(restrictedBody).not.toHaveProperty("detail");
});

it("names the other profile when an edit is refused for its number, only to staff who can read customers (#921)", async () => {
  const writeOnly = await provisionStaffWithPermissionOverrides("edit-no-customer-read", {
    "customers.write": true, "customers.read": false,
  });
  const edited = await createCustomer(database, { name: "Aino Virtanen", mobile: "+358401111111" }, "admin@example.test");
  const other = await createCustomer(database, { name: "Eero Laine", mobile: "+358402222222" }, "admin@example.test");
  const edit = (requestCookie?: string) => patchCustomer(edited.id, { action: "update", mobile: "+358402222222", expectedVersion: edited.version }, requestCookie);

  const refused = await edit();
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: "CUSTOMER_IDENTITY_AMBIGUOUS", detail: { customerId: other.id } });
  const restricted = await edit(writeOnly);
  expect(restricted.status).toBe(409);
  const restrictedBody = await restricted.json();
  expect(restrictedBody.code).toBe("CUSTOMER_IDENTITY_AMBIGUOUS");
  expect(restrictedBody).not.toHaveProperty("detail");
});

it("versions notes and profile edits atomically without copying note text into audits", async () => {
  await insertCustomer("notes-concurrency", "Customer", "shop-main", "Original private note", "+358401234567");
  const saved = await patchCustomer("notes-concurrency", { action: "notes", notes: "Sensitive new note", expectedVersion: 1 });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ data: { version: 2, notes: "Sensitive new note" } });
  expect((await patchCustomer("notes-concurrency", { name: "Stale profile", notes: "Old form", expectedVersion: 1 })).status).toBe(409);
  expect((await patchCustomer("notes-concurrency", { action: "notes", notes: "Stale note", expectedVersion: 1 })).status).toBe(409);
  expect((await patchCustomer("notes-concurrency", { action: "notes", notes: "Missing version" })).status).toBe(422);
  const audit = await database.select().from(auditEntries);
  expect(audit).toHaveLength(1);
  expect(JSON.parse(audit[0].detailsJson!)).toEqual({ changedFields: ["notes"] });
  expect(audit[0]).toMatchObject({ actor: "admin", entityId: "notes-concurrency" });
});

it("audits only the profile fields whose stored values changed", async () => {
  await insertCustomer("audit-diff", "Customer", "shop-main", null, "+358401234567");
  await database.update(customers).set({ streetAddress: "Kauppatie 1", postalCode: "28100", city: "Pori", preferredFulfillmentMethod: "DELIVERY", preferredLanguage: "fi" }).where(eq(customers.id, "audit-diff"));
  const unchangedDefaults = { streetAddress: "Kauppatie 1", postalCode: "28100", city: "Pori", preferredFulfillmentMethod: "DELIVERY", preferredLanguage: "fi" };
  expect((await patchCustomer("audit-diff", { ...unchangedDefaults, name: "Renamed customer", expectedVersion: 1 })).status).toBe(200);
  expect((await patchCustomer("audit-diff", { ...unchangedDefaults, city: "Ulvila", preferredLanguage: "en", expectedVersion: 2 })).status).toBe(200);
  const audit = await database.select().from(auditEntries);
  expect(audit).toHaveLength(2);
  expect(audit.map((entry) => JSON.parse(entry.detailsJson!))).toEqual(expect.arrayContaining([
    { changedFields: ["name"] },
    { changedFields: ["city", "preferredLanguage"] },
  ]));
});

it("rolls back a note and its version if auditing fails", async () => {
  await insertCustomer("notes-rollback", "Customer", "shop-main", "Original", "+358401234567");
  await database.run(sql`CREATE TRIGGER reject_customer_audit BEFORE INSERT ON audit_entries
    WHEN NEW.action = 'customer.updated' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
  expect((await patchCustomer("notes-rollback", { action: "notes", notes: "Replacement", expectedVersion: 1 })).status).toBe(500);
  expect(await database.query.customers.findFirst({ where: eq(customers.id, "notes-rollback") })).toMatchObject({ notes: "Original", version: 1 });
});

describe("who is ordering, over the API (#1176)", () => {
  const contact = { customerName: "Phone owner", mobile: "+358401234567" };
  const post = async (path: "external" | "historical" | "external/customer", requestCookie: string | null, body: unknown) => {
    const { POST } = path === "external" ? await import("@/app/api/admin/orders/external/route") : path === "historical" ? await import("@/app/api/admin/orders/historical/route") : await import("@/app/api/admin/orders/external/customer/route");
    const response = await POST(new Request(`http://localhost/api/admin/orders/${path}`, { method: "POST", headers: { ...(requestCookie && { cookie: requestCookie }), "content-type": "application/json" }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const record = (requestCookie: string, who: Record<string, unknown>) => post("historical", requestCookie, {
    idempotencyKey: crypto.randomUUID(), productId: "product-main", packageId: "package-main", quantity: 1, fulfillmentDate: "2026-08-01", fulfillmentMethod: "PICKUP",
    completedStatus: "PICKED_UP", completedAt: "2026-08-01T10:00:00.000Z", source: "PHONE", reason: "Paper ledger", ...contact, ...who,
  });
  const create = (requestCookie: string, who: Record<string, unknown>) => post("external", requestCookie, {
    idempotencyKey: crypto.randomUUID(), productId: "product-main", packageId: "package-main", quantity: 1, fulfillmentDate: "2099-08-01", fulfillmentMethod: "PICKUP", source: "PHONE", status: "NEW", ...contact, ...who,
  });
  const check = (requestCookie: string | null, who: unknown) => post("external/customer", requestCookie, who);

  it("lets everybody who may record an order choose between customers, and records which ones there were", async () => {
    await insertCustomer("hist-phone", "Phone owner", "shop-main", null, contact.mobile);
    await insertCustomer("hist-double", "Second owner", "shop-main", null, contact.mobile);
    await insertCustomer("hist-email", "Email owner", "shop-main");
    await database.update(customers).set({ email: "owner@example.test" }).where(eq(customers.id, "hist-email"));
    const staff = await provisionStaffWithPermissionOverrides("hist-staff", { "customers.identity.resolve": false, "customers.write": false });
    const before = await database.select().from(customers);

    expect(await record(staff, {})).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN", detail: { question: { kind: "CHOOSE", customers: [{ id: "hist-phone" }, { id: "hist-double" }] } } } });
    expect(await record(staff, { customerId: "hist-phone", email: "owner@example.test" })).toMatchObject({ status: 409, body: { detail: { question: { kind: "OTHER_OWNER", field: "email", owner: { id: "hist-email" } } } } });
    expect(await database.select().from(orders)).toHaveLength(0);

    const { status, body: { data: order } } = await record(staff, { customerId: "hist-phone" });
    expect(status).toBe(201);
    expect(order).toMatchObject({ customerId: "hist-phone", mobile: contact.mobile });
    expect(await database.select().from(customers)).toEqual(before);
    const audit = await database.select().from(auditEntries).where(eq(auditEntries.entityId, order.id));
    expect(JSON.parse(audit[0].detailsJson!)).toMatchObject({ reason: "Paper ledger", identityResolution: { customerId: "hist-phone", candidateIds: expect.arrayContaining(["hist-phone", "hist-double"]) } });
  });

  it("asks the same question before anybody saves, and needs the right to create orders", async () => {
    await insertCustomer("owner", "Phone owner", "shop-main", null, contact.mobile);
    const who = { name: "Sari", mobile: contact.mobile, past: false };
    expect(await check(cookie, who)).toMatchObject({ status: 200, body: { data: { question: { kind: "OWNER", customer: { id: "owner", name: "Phone owner", version: 1, orders: 0 } }, offer: null } } });
    expect(await check(cookie, { ...who, name: "Phone" })).toMatchObject({ status: 200, body: { data: { question: null, offer: { customer: { id: "owner" } } } } });
    expect((await check(null, who)).status).toBe(401);
    expect((await check(await provisionStaffWithPermissionOverrides("no-orders", { "orders.create": false }), who)).status).toBe(403);
    expect((await check(cookie, { name: "Sari" })).status).toBe(422);
    expect((await check(cookie, { ...who, answers: [{ answer: "SHARED" }] })).status).toBe(422);
    expect((await check(cookie, { ...who, customerId: "nobody" })).status).toBe(404);
  });

  it("needs no other right for the answers that change no customer, and shows no saved number without the right to see it", async () => {
    await insertCustomer("owner", "Phone owner", "shop-main", null, contact.mobile);
    await insertCustomer("other", "Other person", "shop-main", null, "+358409999999");
    const before = await database.select().from(customers);
    const staff = await provisionStaffWithPermissionOverrides("only-orders", { "customers.write": false, "customers.read": false });
    const chosen = { name: "Phone owner", customerId: "owner", past: false };
    expect((await check(staff, { ...chosen, mobile: "+358408888888" })).body.data.question).toMatchObject({ kind: "DETAIL", saved: null });
    expect((await check(staff, { ...chosen, mobile: "+358409999999" })).body.data.question).toMatchObject({ kind: "OTHER_OWNER", saved: null });
    expect((await check(staff, { name: "", mobile: contact.mobile, past: false })).body.data).toEqual({ question: null, offer: null });
    expect((await check(cookie, { ...chosen, mobile: "+358408888888" })).body.data.question).toMatchObject({ saved: contact.mobile });

    await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "product-main", businessDate: "2099-08-01", capacityMl: 50000, reservedMl: 0, acceptsOrders: true, manualSoldOut: false, version: 1, updatedAt: new Date().toISOString() });
    const otherNumber = { mobile: "+358408888888" };
    expect(await create(staff, { ...otherNumber, customerId: "owner", customerAnswers: [{ answer: "ONCE", field: "mobile", customerId: "owner", version: 1 }] })).toMatchObject({ status: 201, body: { data: { customerId: "owner" } } });
    expect(await create(staff, { ...otherNumber, customerAnswers: [{ answer: "NEW_CUSTOMER", customerIds: ["owner"] }] })).toMatchObject({ status: 201 });
    expect(await database.select().from(customers)).toEqual(expect.arrayContaining(before));
  });

  it.each([["external", create], ["historical", record]] as const)("changes a customer through /%s only with that right", async (_path, save) => {
    await insertCustomer("owner", "Phone owner", "shop-main", null, contact.mobile);
    const staff = await provisionStaffWithPermissionOverrides("no-customers", { "customers.write": false });
    const shared = { customerName: "Sari", customerAnswers: [{ answer: "SHARED", customerId: "owner", version: 1 }] };
    expect((await save(staff, shared)).status).toBe(403);
    expect((await save(cookie, { ...shared, customerAnswers: [{ answer: "TAKE", customerId: "owner", version: 1 }] })).status).toBe(422);
    expect(await database.select().from(orders)).toHaveLength(0);
    expect(await database.query.customers.findFirst({ where: eq(customers.id, "owner") })).toMatchObject({ version: 1 });
  });
});

async function customerState() {
  return {
    customers: await database.select().from(customers).orderBy(customers.id),
    orders: await database.select().from(orders).orderBy(orders.id),
    claims: await database.select().from(customerIdentityKeys).orderBy(customerIdentityKeys.id),
    audit: await database.select().from(auditEntries).orderBy(auditEntries.id),
  };
}

describe("matching mobile on the identity route (#770)", () => {
  it.each([
    { description: "both missing", primaryMobile: null, duplicateMobile: null },
    { description: "primary missing", primaryMobile: null, duplicateMobile: "+358401234567" },
    { description: "duplicate missing", primaryMobile: "+358401234567", duplicateMobile: null },
    { description: "both blank", primaryMobile: " ", duplicateMobile: " " },
    { description: "both the same invalid value", primaryMobile: "unknown", duplicateMobile: "unknown" },
    { description: "unequal", primaryMobile: "+358401234567", duplicateMobile: "+358401234568" },
  ])("refuses the merge without writes: $description", async ({ primaryMobile, duplicateMobile }) => {
    await insertCustomer("mobile-primary", "Primary", "shop-main", null, primaryMobile);
    await insertCustomer("mobile-duplicate", "Duplicate", "shop-main", null, duplicateMobile);
    await database.update(customers).set({ email: "one@example.test" }).where(eq(customers.id, "mobile-primary"));
    await database.update(customers).set({ email: "two@example.test" }).where(eq(customers.id, "mobile-duplicate"));
    await insertOrder("mobile-order", "mobile-duplicate");
    const before = await customerState();

    const response = await resolveIdentity("mobile-primary", { action: "MERGE", duplicateId: "mobile-duplicate", reason: "Verified", primaryVersion: 1, duplicateVersion: 1 });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFLICT_REVIEW" });
    expect(await customerState()).toEqual(before);
  });

  it("matches one number stored in two formats, and leaves the general merge open to profiles without a mobile", async () => {
    await insertCustomer("format-primary", "Primary", "shop-main", null, "+358401234567");
    await insertCustomer("format-duplicate", "Duplicate", "shop-main", null, "040 123 4567");
    await insertCustomer("general-primary", "Primary");
    await insertCustomer("general-duplicate", "Duplicate");
    const versions = { reason: "Verified", primaryVersion: 1, duplicateVersion: 1 };

    expect((await resolveIdentity("format-primary", { action: "MERGE", duplicateId: "format-duplicate", ...versions })).status).toBe(200);
    expect((await patchCustomer("general-primary", { action: "merge", duplicateId: "general-duplicate", ...versions })).status).toBe(200);
  });
});

describe("retention protection across a merge (#714)", () => {
  const early = "2098-01-01T00:00:00.000Z";
  const late = "2099-01-01T00:00:00.000Z";
  const expired = "2020-01-01T00:00:00.000Z";
  const mobile = "+358401234567";
  const hold = (until: string | null, owner: string) => until
    ? { retentionHoldUntil: until, retentionHoldReason: `Hold of ${owner}`, retentionHoldSetBy: `${owner}@example.test` } : {};
  const confirmation = (expires: string | null, owner: string, channel = "SMS") => expires
    ? { contactConfirmedAt: `${Number(expires.slice(0, 4)) - 1}${expires.slice(4)}`, contactConfirmedBy: `${owner}@example.test`, contactConfirmationChannel: channel, contactConfirmationNote: `Note of ${owner}`, contactConfirmationExpiresAt: expires } : {};

  async function insertPair(primary: Partial<typeof customers.$inferInsert>, duplicate: Partial<typeof customers.$inferInsert>) {
    await insertCustomer("kept", "Kept");
    await insertCustomer("removed", "Removed");
    await database.update(customers).set({ mobile, ...primary }).where(eq(customers.id, "kept"));
    await database.update(customers).set({ mobile, ...duplicate }).where(eq(customers.id, "removed"));
  }
  function mergePair(route: typeof patchCustomer | typeof resolveIdentity = patchCustomer) {
    return route("kept", {
      action: route === patchCustomer ? "merge" : "MERGE", duplicateId: "removed", reason: "Verified", primaryVersion: 1, duplicateVersion: 1,
    });
  }
  const kept = async () => (await database.query.customers.findFirst({ where: eq(customers.id, "kept") }))!;
  const mergeAudit = async () => {
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.merged"));
    return { raw: entry.detailsJson!, details: JSON.parse(entry.detailsJson!) };
  };

  it.each([
    { primary: null, duplicate: late, source: "DUPLICATE" },
    { primary: early, duplicate: late, source: "DUPLICATE" },
    { primary: expired, duplicate: late, source: "DUPLICATE" },
    { primary: late, duplicate: early, source: "PRIMARY" },
    { primary: late, duplicate: null, source: "PRIMARY" },
    { primary: late, duplicate: expired, source: "PRIMARY" },
    { primary: null, duplicate: expired, source: null },
  ])("keeps the later hold and confirmation: primary $primary, duplicate $duplicate", async ({ primary, duplicate, source }) => {
    for (const route of [patchCustomer, resolveIdentity]) {
      await insertPair({ ...hold(primary, "primary"), ...confirmation(primary, "primary") }, { ...hold(duplicate, "duplicate"), ...confirmation(duplicate, "duplicate") });

      expect((await mergePair(route)).status).toBe(200);

      if (source) {
        const owner = source.toLowerCase();
        expect(await kept()).toMatchObject({ ...hold(late, owner), ...confirmation(late, owner) });
      } else {
        expect(await kept()).toMatchObject({ retentionHoldUntil: null, contactConfirmationExpiresAt: null });
      }
      const { raw, details } = await mergeAudit();
      expect(details.retainedProtections).toEqual({ retentionHold: source, contactConfirmation: source });
      expect(raw).not.toMatch(/Hold of|Note of|358401234567/);
      await database.delete(auditEntries);
      await database.delete(customers);
    }
  });

  it("keeps a hold from one profile and a confirmation from the other until each expires", async () => {
    await insertPair(confirmation(early, "primary"), hold(late, "duplicate"));
    await insertOrder("old-order", "removed");
    await database.update(orders).set({ status: "PICKED_UP", fulfillmentDate: "2020-08-20" });
    const eligible = async (now?: string) => (await findRetentionEligibleCustomers(database, now ? new Date(now) : undefined)).map((row) => row.customerId);
    expect(await eligible()).toEqual([]);

    expect((await mergePair()).status).toBe(200);

    expect(await kept()).toMatchObject({ ...confirmation(early, "primary"), ...hold(late, "duplicate") });
    expect(await eligible()).toEqual([]);
    expect(await eligible("2098-06-01T00:00:00.000Z")).toEqual([]);
    expect(await eligible("2099-01-02T00:00:00.000Z")).toEqual(["kept"]);
  });

  it.each([["2024-01-10", "2026-06-01"], ["2026-06-01", "2024-01-10"]])("keeps people without an order for 24 months from the later day they were added: primary %s, duplicate %s (#1224)", async (primary, duplicate) => {
    await insertPair({ createdAt: `${primary}T09:00:00.000Z` }, { createdAt: `${duplicate}T09:00:00.000Z` });
    expect((await mergePair()).status).toBe(200);
    const eligible = async (now: string) => (await findRetentionEligibleCustomers(database, new Date(now))).map((row) => row.customerId);
    expect(await eligible("2028-06-01T12:00:00.000Z")).toEqual([]);
    expect(await eligible("2028-06-02T12:00:00.000Z")).toEqual(["kept"]);
  });

  it("fills empty contact fields from the duplicate and never overwrites saved ones", async () => {
    await insertPair({ mobile: null, email: "kept@example.test" }, { email: "removed@example.test", facebookProfile: "https://facebook.com/12345", ...confirmation(late, "duplicate") });

    expect((await mergePair()).status).toBe(200);

    // The confirmed number is now the kept profile's own number, so the confirmation follows it.
    expect(await kept()).toMatchObject({ mobile, email: "kept@example.test", facebookProfile: "https://facebook.com/12345", ...confirmation(late, "duplicate") });
    expect((await mergeAudit()).details.filledContactFields).toEqual(["mobile", "facebookProfile"]);
  });

  it.each([
    { description: "another mobile was confirmed", channel: "PHONE", primary: { mobile: "+358409999999" }, duplicate: {} },
    { description: "the confirmed contact is unknown and one is dropped", channel: "OTHER", primary: { email: "kept@example.test" }, duplicate: { email: "removed@example.test" } },
  ])("refuses to drop an active confirmation when $description, and merges the other way round", async ({ channel, primary, duplicate }) => {
    await insertPair({ ...primary, ...confirmation(early, "primary", channel) }, { ...duplicate, ...confirmation(late, "duplicate", channel) });
    await insertOrder("refused-order", "removed");
    const before = await customerState();

    const refused = await mergePair();

    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "CONFLICT_REVIEW", message: expect.stringMatching(/Open the other profile/) });
    expect(await customerState()).toEqual(before);

    const reversed = await patchCustomer("removed", { action: "merge", duplicateId: "kept", reason: "Verified", primaryVersion: 1, duplicateVersion: 1 });
    expect(reversed.status).toBe(200);
    expect(await database.select().from(customers)).toMatchObject([{ id: "removed", ...confirmation(late, "duplicate", channel) }]);
  });

  it("rolls back both profiles, orders and claims when the audit entry cannot be written", async () => {
    await insertPair({}, { ...hold(late, "duplicate"), email: "removed@example.test" });
    await insertOrder("rollback-order", "removed");
    const before = await customerState();
    await database.run(sql`CREATE TRIGGER reject_merge_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = 'customer.merged' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);

    expect((await mergePair()).status).toBe(500);
    expect(await customerState()).toEqual(before);
  });
});

describe("editing a merged profile (#715)", () => {
  const phoneA = "+358401111111";
  const phoneB = "+358402222222";
  const actor = "admin@example.test";
  const find = (input: { mobile?: string; email?: string; facebookProfile?: string }, shopId = "shop-main") => lookupCustomerIdentity(database, { shopId, ...input });

  async function mergedProfile() {
    const primary = await createCustomer(database, { name: "Primary", mobile: phoneA, email: "a@example.test", facebookProfile: "https://facebook.com/111" }, actor);
    const duplicate = await createCustomer(database, { name: "Duplicate", mobile: phoneB, email: "b@example.test", facebookProfile: "https://facebook.com/222" }, actor);
    return mergeCustomers(database, primary.id, duplicate.id, actor, "Verified", { keepOtherName: false, primaryVersion: primary.version, duplicateVersion: duplicate.version });
  }

  it("keeps the duplicate's identifiers and forgets only the values each edit replaced", async () => {
    const primary = await mergedProfile();
    const known = { kind: "CONFLICT", candidateIds: [primary.id] };
    let version = primary.version;
    const edits = [
      { change: { email: "new@example.test" }, replaced: { email: "a@example.test" } },
      { change: { mobile: "040 333 3333" }, replaced: { mobile: phoneA } },
      { change: { facebookProfile: "https://facebook.com/333" }, replaced: { facebookProfile: "https://facebook.com/111" } },
    ];
    for (const { change, replaced } of edits) {
      expect((await patchCustomer(primary.id, { ...change, expectedVersion: version++ })).status).toBe(200);
      expect(await find(replaced)).toMatchObject({ kind: "NEW" });
      expect(await find(change)).toMatchObject({ kind: "MATCH", customer: { id: primary.id } });
      expect(await find({ mobile: phoneB })).toMatchObject(known);
      expect(await find({ email: "B@example.test " })).toMatchObject(known);
      expect(await find({ facebookProfile: "https://www.facebook.com/profile.php?id=222" })).toMatchObject(known);
    }
    expect(await find({ mobile: phoneB }, "shop-other")).toMatchObject({ kind: "NEW" });

    // Aliases also survive a second merge and an edit after it, and are removed by anonymization.
    const second = await createCustomer(database, { name: "Second", mobile: "+358404444444" }, actor);
    await mergeCustomers(database, primary.id, second.id, actor, "Verified", { keepOtherName: false, primaryVersion: version++, duplicateVersion: second.version });
    expect((await patchCustomer(primary.id, { email: "newer@example.test", expectedVersion: version })).status).toBe(200);
    expect(await find({ mobile: phoneB })).toMatchObject(known);
    expect(await find({ mobile: "+358404444444" })).toMatchObject(known);
    await anonymizeCustomer(database, primary.id, actor);
    expect(await database.select().from(customerIdentityKeys)).toHaveLength(0);
    expect(await find({ mobile: phoneB })).toMatchObject({ kind: "NEW" });
  });

  it("keeps the duplicate's identifiers when a staff order fills the merged profile's empty address", async () => {
    const primary = await mergedProfile();

    await resolveOrderCustomer(database, { shopId: "shop-main", name: "Primary", mobile: phoneA, customerId: primary.id, consentSource: "ADMIN", actor, profile: { streetAddress: "Testikatu 1", postalCode: "28100", city: "Pori" } });

    expect(await database.query.customers.findFirst({ where: eq(customers.id, primary.id) })).toMatchObject({ city: "Pori" });
    expect(await find({ mobile: phoneB })).toMatchObject({ kind: "CONFLICT", candidateIds: [primary.id] });
  });

  it("forgets a replaced number and email that were stored in an older format", async () => {
    const customer = await createCustomer(database, { name: "Legacy", mobile: phoneA, email: "a@example.test" }, actor);
    await database.update(customers).set({ mobile: "040 111 1111", email: " A@Example.test" }).where(eq(customers.id, customer.id));

    expect((await patchCustomer(customer.id, { mobile: phoneB, email: "b@example.test", expectedVersion: customer.version })).status).toBe(200);

    expect(await find({ mobile: phoneA })).toMatchObject({ kind: "NEW" });
    expect(await find({ email: "a@example.test" })).toMatchObject({ kind: "NEW" });
  });

  it("changes nothing when an edit is stale, claims another profile's contact, or cannot be audited", async () => {
    const primary = await mergedProfile();
    await createCustomer(database, { name: "Other", email: "other@example.test" }, actor);
    const before = await customerState();

    expect((await patchCustomer(primary.id, { email: "new@example.test", expectedVersion: primary.version - 1 })).status).toBe(409);
    expect((await patchCustomer(primary.id, { email: "other@example.test", expectedVersion: primary.version })).status).toBe(409);
    await database.run(sql`CREATE TRIGGER reject_update_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = 'customer.updated' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);
    expect((await patchCustomer(primary.id, { email: "new@example.test", expectedVersion: primary.version })).status).toBe(500);

    expect(await customerState()).toEqual(before);
  });
});
