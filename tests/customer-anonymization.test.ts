import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq, sql } from "drizzle-orm";
import { GET, POST } from "@/app/api/admin/customers/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, customers, customerSecondNames, orders, packages, products, reviews, shops } from "@/db/schema";
import { anonymizeCustomer, clearCustomerRetentionHold, confirmCustomerContact, findRetentionEligibleCustomers, renewCustomerContact, setCustomerRetentionHold } from "@/domain/customers";
import { CLOSED_ORDER_STATUSES, ORDER_STATUSES, isClosedOrderStatus } from "@/domain/order-transitions";
import { archiveManagerOrder, unarchiveManagerOrder } from "@/domain/orders";
import { listPublishedReviews, updateReviewPublicationIdentity } from "@/domain/reviews";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-anonymization-test-"));
const actor = "admin@example.test";
const createdAt = "2026-01-01T00:00:00.000Z";
const farFuture = "2099-01-01T00:00:00.000Z";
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
  const shop = { timezone: "Europe/Helsinki", active: true, pickupNameFi: "Test", pickupNameEn: "Test", pickupAddress: "Test", pickupInstructionsFi: "Test", pickupInstructionsEn: "Test", pickupTime: "20:00" };
  await database.insert(shops).values([
    { ...shop, id: "shop-main", slug: "main", nameFi: "Test", nameEn: "Test" },
    { ...shop, id: "shop-other", slug: "other", nameFi: "Other", nameEn: "Other" },
  ]);
  await database.insert(products).values({ id: "product-main", shopId: "shop-main", code: "BERRIES", slug: "berries", nameFi: "Test", nameEn: "Test", availableFrom: "2099-01-01", availableThrough: "2099-12-31", active: true });
  await database.insert(packages).values({ id: "package-main", shopId: "shop-main", productId: "product-main", labelFi: "Test", labelEn: "Test", volumeMl: 5000, priceCents: 1000, active: true, sortOrder: 1 });
  const session = await provisionAuthenticatedTestUser(database, { id: "admin", shopId: "shop-main", role: "ADMIN", email: actor, password: "Disposable-test-password-349!" });
  cookie = session.headers.get("cookie")!;
  await insertCustomer("c1");
});

afterEach(() => {
  closeDatabase();
  resetDatabaseForTests();
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function insertCustomer(id: string, values: Partial<typeof customers.$inferInsert> = {}) {
  await database.insert(customers).values({ id, shopId: "shop-main", name: `Name of ${id}`, email: `${id}@example.test`, createdAt, updatedAt: createdAt, ...values });
}

async function insertOrder(id: string, customerId: string | null, status: (typeof ORDER_STATUSES)[number], fulfillmentDate = "2026-08-20") {
  await database.insert(orders).values({
    id, shopId: "shop-main", publicReference: `REF-${id}`, idempotencyKey: `key-${id}`, productId: "product-main", packageId: "package-main", customerId, status,
    productNameFi: "Test", productNameEn: "Test", packageLabelFi: "Test", packageLabelEn: "Test", quantity: 1, volumeMl: 5000, itemSubtotalCents: 1000,
    fulfillmentDate, fulfillmentMethod: "PICKUP", customerName: "Snapshot name", mobile: "+358401234567", locale: "fi", createdAt, updatedAt: createdAt,
  });
}

async function insertReview(id: string, values: Partial<typeof reviews.$inferInsert> = {}) {
  await database.insert(reviews).values({
    id, shopId: "shop-main", customerId: "c1", displayName: "Private Person", reviewerName: "Private Person", contact: "+358401234567",
    publicNameConsentAt: createdAt, publicNameConsentSource: "PHONE", publicNameConsentNote: "Private Person agreed", publicNameConsentBy: actor,
    rating: 4, originalText: "Good berries, thank you", displayText: "Good berries", status: "APPROVED", publicationAcknowledgement: true, sellerReplyText: "Thanks!", productId: "product-main",
    createdAt, updatedAt: createdAt, ...values,
  });
}

const post = (id = "c1", requestCookie = cookie) => POST(new Request(`http://localhost/api/admin/customers/${id}`, { method: "POST", headers: { cookie: requestCookie } }), { params: Promise.resolve({ id }) });
const customer = async (id = "c1") => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const review = async (id: string) => (await database.query.reviews.findFirst({ where: eq(reviews.id, id) }))!;
const state = async () => ({ customers: await database.select().from(customers), reviews: await database.select().from(reviews), orders: await database.select().from(orders), audit: await database.select().from(auditEntries) });

it("erases every second name, and only of this customer (#1175)", async () => {
  await insertCustomer("c2");
  await database.insert(customerSecondNames).values([["c1", "Sari Private"], ["c1", "Olli Private"], ["c2", "Ville Other"]].map(([customerId, name]) => ({ shopId: "shop-main", customerId, name, createdAt })));
  expect((await post()).status).toBe(200);
  expect(await database.select({ name: customerSecondNames.name }).from(customerSecondNames)).toEqual([{ name: "Ville Other" }]);
  expect(JSON.stringify(await database.select().from(auditEntries))).not.toContain("Private");
});

it("removes second names that an earlier release left on an erased profile, and nothing else (#1175)", async () => {
  await post();
  const erased = await customer();
  await database.insert(customerSecondNames).values({ shopId: "shop-main", customerId: "c1", name: "Sari Private", createdAt });
  expect((await post()).status).toBe(200);
  expect(await database.select().from(customerSecondNames)).toEqual([]);
  expect(await customer()).toEqual(erased);
});

it("shows no name on the orders of an erased profile, while the orders keep it (#1175)", async () => {
  await insertOrder("o1", "c1", "PICKED_UP");
  const profile = async () => (await GET(new Request("http://localhost/api/admin/customers/c1", { headers: { cookie } }), { params: Promise.resolve({ id: "c1" }) })).text();
  expect(await profile()).toContain("Snapshot name");
  await post();
  expect(await profile()).not.toContain("Snapshot name");
  expect(await database.query.orders.findFirst({ columns: { customerName: true } })).toEqual({ customerName: "Snapshot name" });
});

describe("anonymization waits for holds and open orders (#819)", () => {
  it("refuses an active hold and changes nothing, then works after the hold is released", async () => {
    await insertReview("r1");
    await setCustomerRetentionHold(database, "c1", actor, farFuture, "Dispute");
    const before = await state();

    const refused = await post();

    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "CUSTOMER_RETENTION_HOLD_ACTIVE", correlationId: expect.any(String) });
    expect(await state()).toEqual(before);

    await clearCustomerRetentionHold(database, "c1", actor);
    expect((await post()).status).toBe(200);
    expect((await customer()).name).toBe("Anonymized customer");
  });

  it.each([
    ["Europe/Helsinki", "2026-06-01T21:00:00.000Z"],
    ["America/Los_Angeles", "2026-06-02T07:00:00.000Z"],
    ["Pacific/Kiritimati", "2026-06-01T10:00:00.000Z"],
  ])("[PRIV-04] Staff can keep a customer until a chosen day. Until then, nobody can erase them: %s", async (timezone, midnight) => {
    // The day ends by the shop's clock, in the retention script too (#1157).
    await database.update(shops).set({ timezone });
    await database.delete(orders);
    await insertOrder("old", "c1", "PICKED_UP", "2020-01-01");
    await setCustomerRetentionHold(database, "c1", actor, "2026-06-01T23:59:59.000Z", "Dispute");
    const eligible = async (now: Date) => (await findRetentionEligibleCustomers(database, now)).some(({ customerId }) => customerId === "c1");

    const lastSecond = new Date(Date.parse(midnight) - 1000);
    expect(await eligible(lastSecond)).toBe(false);
    await expect(anonymizeCustomer(database, "c1", actor, lastSecond)).rejects.toMatchObject({ code: "CUSTOMER_RETENTION_HOLD_ACTIVE", status: 409 });
    expect(await eligible(new Date(midnight))).toBe(true);
    expect(await anonymizeCustomer(database, "c1", actor, new Date(midnight))).toEqual({ anonymized: true });
  });

  it.each(ORDER_STATUSES)("allows it only when a %s order is closed", async (status) => {
    // A closed order next to it must not hide the open one.
    await insertOrder("closed", "c1", "PICKED_UP");
    await insertOrder("checked", "c1", status);
    const before = await state();

    const response = await post();

    if (isClosedOrderStatus(status)) {
      expect(response.status).toBe(200);
    } else {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "CUSTOMER_HAS_OPEN_ORDERS" });
      expect(await state()).toEqual(before);
      await database.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, "checked"));
      expect((await post()).status).toBe(200);
    }
  });

  it("names the hold first when both apply, and ignores other customers' orders", async () => {
    await insertCustomer("c2");
    await insertOrder("open", "c1", "NEW");
    await setCustomerRetentionHold(database, "c1", actor, farFuture, "Dispute");

    expect(await (await post()).json()).toMatchObject({ code: "CUSTOMER_RETENTION_HOLD_ACTIVE" });
    expect((await post("c2")).status).toBe(200);
  });

  // A confirmed contact does not stop it either.
  it("[PRIV-05] A customer who asks is erased at once, without waiting 24 months", async () => {
    await insertOrder("recent", "c1", "PICKED_UP");
    await confirmCustomerContact(database, "c1", actor, "SMS");
    expect(await findRetentionEligibleCustomers(database)).toEqual([]);

    expect((await post()).status).toBe(200);
    expect(await customer()).toMatchObject({ name: "Anonymized customer", email: null });
  });

  it("stays a no-op for an anonymized customer, even one with a hold or an open order", async () => {
    expect((await post()).status).toBe(200);
    await setCustomerRetentionHold(database, "c1", actor, farFuture, "Dispute");
    await insertOrder("open", "c1", "NEW");
    const before = await state();

    expect(await (await post()).json()).toMatchObject({ data: { anonymized: false } });
    expect(await state()).toEqual(before);
  });

  it("[PRIV-07] Only people with the right can erase: normally admins and managers", async () => {
    await insertCustomer("foreign", { shopId: "shop-other" });
    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-349!" });
    const before = await state();

    expect((await post("c1", staff.headers.get("cookie")!)).status).toBe(403);
    expect((await post("c1", "")).status).toBe(401);
    // Nobody can erase a customer of another shop.
    expect((await post("foreign")).status).toBe(404);
    expect(await state()).toEqual(before);

    const manager = await provisionAuthenticatedTestUser(database, { id: "manager", shopId: "shop-main", role: "MANAGER", email: "manager@example.test", password: "Disposable-test-password-349!" });
    await insertCustomer("c2");
    expect((await post("c1", manager.headers.get("cookie")!)).status).toBe(200);
    expect((await post("c2")).status).toBe(200);
  });
});

describe("anonymization clears linked reviews (#818)", () => {
  const cleared = { displayName: "Anonymous customer", reviewerName: null, isAnonymous: true, contact: null, publicNameConsentNote: null };

  it("clears the name and contact in every status and keeps the rest of the review", async () => {
    const statuses = ["PENDING", "PENDING_CONFIRMATION", "APPROVED", "REJECTED", "HIDDEN", "ARCHIVED"] as const;
    await insertOrder("order-c1", "c1", "PICKED_UP");
    for (const status of statuses) await insertReview(status, { status });
    await insertReview("by-order", { customerId: null, orderId: "order-c1" });
    await insertReview("already-anonymous", { isAnonymous: true });
    const before = (await state()).reviews;

    expect((await post()).status).toBe(200);

    const after = (await state()).reviews;
    expect(after).toEqual(before.map((row) => ({ ...row, ...cleared, updatedAt: expect.any(String) })));
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.anonymized"));
    expect(JSON.parse(entry.detailsJson!)).toMatchObject({ anonymizedReviews: 8 });
    expect(entry.detailsJson).not.toMatch(/Private Person|358401234567|example\.test/);
  });

  it("shows the review as anonymous, and the name cannot be published again from stored data", async () => {
    await insertReview("r1");
    expect(await listPublishedReviews(database, { locale: "fi" })).toMatchObject([{ displayName: "Private Person" }]);

    await post();

    expect(await listPublishedReviews(database, { locale: "fi" })).toMatchObject([{ displayName: "Anonyymi asiakas", text: "Good berries, thank you", rating: 4 }]);
    await expect(updateReviewPublicationIdentity(database, { id: "r1", isAnonymous: false, consentSource: "PHONE", consentNote: "Asked again", actor })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await updateReviewPublicationIdentity(database, { id: "r1", isAnonymous: true, consentSource: "PHONE", consentNote: "Asked again", actor });
    expect(JSON.stringify(await review("r1"))).not.toContain("Private Person");
  });

  it("leaves the reviews of other customers and shops unchanged", async () => {
    await insertCustomer("c2");
    await insertOrder("order-c1", "c1", "PICKED_UP");
    await insertOrder("order-c2", "c2", "PICKED_UP");
    await insertReview("other-customer", { customerId: "c2" });
    await insertReview("other-order", { customerId: null, orderId: "order-c2" });
    await insertReview("other-customer-on-c1-order", { customerId: "c2", orderId: "order-c1" });
    await insertReview("unlinked", { customerId: null, contact: "+358407654321" });
    await insertReview("other-shop", { shopId: "shop-other", productId: null });
    const before = (await state()).reviews;

    expect((await post()).status).toBe(200);
    expect((await state()).reviews).toEqual(before);
  });

  it("changes neither profile nor reviews when the audit entry cannot be written", async () => {
    await insertReview("r1");
    const before = await state();
    await database.run(sql`CREATE TRIGGER reject_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = 'customer.anonymized' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);

    expect((await post()).status).toBe(500);
    expect(await state()).toEqual(before);
  });
});

describe("retention notes stay out of anonymized profiles and new audit entries (#771)", () => {
  it("keeps active notes on the profile, never in audits, and clears them with anonymization", async () => {
    await insertOrder("old", "c1", "PICKED_UP", "2020-08-20");
    await confirmCustomerContact(database, "c1", actor, "SMS", "SENTINEL-NOTE", new Date("2022-01-01T00:00:00.000Z"));
    await renewCustomerContact(database, "c1", actor, new Date("2022-06-01T00:00:00.000Z"));
    await setCustomerRetentionHold(database, "c1", actor, "2023-01-01T00:00:00.000Z", "SENTINEL-REASON");
    expect(await customer()).toMatchObject({ contactConfirmationNote: "SENTINEL-NOTE", retentionHoldReason: "SENTINEL-REASON" });

    const details = (await database.select().from(auditEntries)).map((entry) => [entry.action, entry.actor, entry.entityId, JSON.parse(entry.detailsJson!)]);
    expect(details).toHaveLength(3);
    expect(details).toEqual(expect.arrayContaining([
      ["customer.contact_confirmed", actor, "c1", { channel: "SMS", expiresAt: "2023-01-01T00:00:00.000Z" }],
      ["customer.contact_confirmed", actor, "c1", { channel: "SMS", expiresAt: "2023-06-01T00:00:00.000Z" }],
      ["customer.retention_hold_created", actor, "c1", { until: "2023-01-01T00:00:00.000Z" }],
    ]));
    const snapshots = (await state()).orders;

    expect((await post()).status).toBe(200);

    expect(await customer()).toMatchObject({ contactConfirmationNote: null, retentionHoldReason: null, marketingConsentStatus: "REVOKED" });
    const profile = await GET(new Request("http://localhost/api/admin/customers/c1", { headers: { cookie } }), { params: Promise.resolve({ id: "c1" }) });
    expect(await profile.text()).not.toContain("SENTINEL");
    expect(JSON.stringify(await database.select().from(auditEntries))).not.toContain("SENTINEL");
    expect((await state()).orders).toEqual(snapshots);
  });
});

describe("the day a customer's data ends (#1224)", () => {
  const profile = async (requestCookie = cookie, id = "c1") => (await (await GET(new Request(`http://localhost/api/admin/customers/${id}`, { headers: { cookie: requestCookie } }), { params: Promise.resolve({ id }) })).json()).data;

  // The same on the page and in the retention script, and archiving an old order does not move it.
  it("[PRIV-01] Details are kept for 24 months after the last order", async () => {
    await insertOrder("picked-up", "c1", "PICKED_UP", "2020-07-20");
    expect((await profile()).dataEnd).toEqual({ on: "2022-07-20", because: "ORDER", from: "2020-07-20" });
    await insertOrder("cancelled", "c1", "CANCELLED", "2020-08-20");
    const end = { on: "2022-08-20", because: "ORDER", from: "2020-08-20" };
    const both = async () => [(await profile()).dataEnd, (await findRetentionEligibleCustomers(database)).find(({ customerId }) => customerId === "c1")?.dataEnd];
    expect(await both()).toEqual([end, end]);
    await archiveManagerOrder(database, "cancelled", actor);
    expect(await both()).toEqual([end, end]);
    await unarchiveManagerOrder(database, "cancelled", actor);
    expect(await both()).toEqual([end, end]);

    // An open order counts also when a closed one is for a later day.
    await insertOrder("open", "c1", "NEW", "2020-01-01");
    expect(await both()).toEqual([null, undefined]);
  });

  it("counts a customer without an order from the shop's day they were added, not from a later change", async () => {
    await insertCustomer("night", { createdAt: "2020-05-10T22:30:00.000Z", updatedAt: "2026-05-10T09:00:00.000Z" });
    const end = { on: "2022-05-11", because: "ADDED", from: "2020-05-11" };
    expect((await profile(cookie, "night")).dataEnd).toEqual(end);
    expect(await findRetentionEligibleCustomers(database)).toEqual([{ customerId: "night", dataEnd: end }]);
  });

  it("is told only to people who may keep data longer, and is gone with the data", async () => {
    const staff = await provisionAuthenticatedTestUser(database, { id: "staff", shopId: "shop-main", role: "STAFF", email: "staff@example.test", password: "Disposable-test-password-1224!" });
    const seen = await profile(staff.headers.get("cookie")!);
    expect(seen.customer.id).toBe("c1");
    expect(seen).not.toHaveProperty("dataEnd");
    expect((await profile()).dataEnd).toEqual({ on: "2028-01-01", because: "ADDED", from: "2026-01-01" });
    await post();
    expect((await profile()).dataEnd).toBeNull();
  });
});

it("gives the same result inside the retention script's batch transaction", async () => {
  await insertOrder("old", "c1", CLOSED_ORDER_STATUSES[0], "2020-08-20");
  await insertReview("r1");

  await database.transaction(async (tx) => {
    const eligible = await findRetentionEligibleCustomers(tx as never);
    expect(eligible.map((row) => row.customerId)).toEqual(["c1"]);
    expect(await anonymizeCustomer(tx as never, "c1", "system:customer-retention")).toEqual({ anonymized: true });
  });

  expect(await customer()).toMatchObject({ name: "Anonymized customer", email: null });
  expect(await review("r1")).toMatchObject({ isAnonymous: true, reviewerName: null, contact: null });
});
