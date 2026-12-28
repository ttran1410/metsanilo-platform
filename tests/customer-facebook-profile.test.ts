import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { migrate } from "drizzle-orm/libsql/migrator";
import { auditEntries, customers } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { createDatabaseConnection, type Database } from "@/db/client";
import { availability, orders, packages, products, shops } from "@/db/schema";
import { clearCustomerRetentionHold, confirmCustomerContact, createCustomer, findRetentionEligibleCustomers, getCustomerProfile, renewCustomerContact, setCustomerRetentionHold, updateCustomer } from "@/domain/customers";
import { createHistoricalOrder } from "@/domain/operations";
import { submitOrder } from "@/domain/orders";
import { resetEnvForTests } from "@/lib/env";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-fb-test-"));
let databaseUrl = "";
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

beforeEach(async () => {
  testNumber += 1;
  databaseUrl = `file:${join(directory, `test-${testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.SHOP_ID = "shop-default";
  process.env.ADMIN_AUTH_TOKEN = "secret-token";
  resetEnvForTests();

  const conn = createDatabaseConnection(databaseUrl);
  database = conn.database;
  closeDatabase = conn.close;

  await migrate(database, { migrationsFolder: "./drizzle" });

  await database.insert(shops).values({
    id: "shop-default",
    slug: "main",
    nameFi: "Metsänilö Test",
    nameEn: "Metsanilo Test",
    timezone: "Europe/Helsinki",
    pickupAddress: "Torikatu 1",
    pickupInstructionsFi: "Nouto torilta",
    pickupInstructionsEn: "Pickup at market",
    pickupNameFi: "Pori Tori",
    pickupNameEn: "Pori Market",
    pickupTime: "10:00 - 14:00",
  });

  await database.insert(products).values({
    id: "product-berries",
    shopId: "shop-default",
    code: "BERRY-5L",
    slug: "berries-5l",
    nameFi: "Mansikka 5L",
    nameEn: "Strawberry 5L",
    availableFrom: "2099-01-01",
    availableThrough: "2099-12-31",
  });

  await database.insert(packages).values({
    id: "package-5l",
    shopId: "shop-default",
    productId: "product-berries",
    labelFi: "5 Litran Laatikko",
    labelEn: "5 Litre Box",
    volumeMl: 5000,
    priceCents: 4000,
    active: true,
    sortOrder: 1,
  });

  await database.insert(availability).values({
    id: "avail-1",
    shopId: "shop-default",
    productId: "product-berries",
    businessDate: "2099-08-20",
    capacityMl: 1000000,
    reservedMl: 0,
    acceptsOrders: true,
    manualSoldOut: false,
    version: 1,
    updatedAt: new Date().toISOString(),
  });
});

afterAll(() => {
  if (closeDatabase) closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("Customer Facebook Profile CRM & Order Sync", () => {
  it("applies all retention eligibility exclusions and terminal-date rules", async () => {
    const now = new Date("2026-08-27T12:00:00Z");
    const makeCustomer = async (name: string) => createCustomer(database, { name, mobile: `+35840${String(testNumber).padStart(2, "0")}${name.length}${Math.random().toString().slice(2, 8)}` });
    const addOrder = async (customer: { id: string; mobile: string | null }, status: "PICKED_UP" | "DELIVERED" | "CANCELLED", date: string) => {
      await createHistoricalOrder(database, { idempotencyKey: crypto.randomUUID(), productId: "product-berries", packageId: "package-5l", quantity: 1, fulfillmentDate: date, fulfillmentMethod: "PICKUP", customerName: "Retention test", mobile: customer.mobile ?? undefined, completedStatus: status === "CANCELLED" ? "PICKED_UP" : status, completedAt: `${date}T12:00:00Z`, source: "OTHER", reason: "Retention test" });
      if (status === "CANCELLED") await database.update(orders).set({ status: "CANCELLED", updatedAt: `${date}T12:00:00Z` }).where(eq(orders.customerId, customer.id));
    };
    const withOrder = async (name: string) => { const c = await makeCustomer(name); await addOrder(c, "PICKED_UP", "2023-08-26"); return c; };
    const fulfilled = await withOrder("fulfilled-old");
    const cancelled = await withOrder("cancelled-old"); await database.update(orders).set({ status: "CANCELLED", updatedAt: "2023-08-26T12:00:00Z" }).where(eq(orders.customerId, cancelled.id));
    const open = await makeCustomer("open-order"); await submitOrder(database, { locale: "fi", productId: "product-berries", packageId: "package-5l", quantity: 1, fulfillmentDate: "2099-08-20", fulfillmentMethod: "PICKUP", customerName: open.name, mobile: open.mobile!, idempotencyKey: `open-${open.id}` });
    const held = await withOrder("active-hold"); await setCustomerRetentionHold(database, held.id, "tester", "2027-01-01", "legal dispute");
    const expiredHold = await withOrder("expired-hold"); await setCustomerRetentionHold(database, expiredHold.id, "tester", "2026-01-01", "expired");
    const confirmed = await withOrder("active-confirmation"); await confirmCustomerContact(database, confirmed.id, "tester", "SMS", null, now);
    const expiredConfirmation = await withOrder("expired-confirmation"); await confirmCustomerContact(database, expiredConfirmation.id, "tester", "SMS", null, new Date("2024-01-01T00:00:00Z"));

    const eligible = await findRetentionEligibleCustomers(database, now);
    const ids = new Set(eligible.map((item) => item.customerId));
    expect(ids).toEqual(new Set([fulfilled.id, cancelled.id, expiredHold.id, expiredConfirmation.id]));
    expect(ids.has(open.id)).toBe(false);
    expect(ids.has(held.id)).toBe(false);
    expect(ids.has(confirmed.id)).toBe(false);
  });

  it("creates customer with facebookProfile and updates profile successfully", async () => {
    const created = await createCustomer(database, {
      name: "Maija Meikäläinen",
      mobile: "+358401234567",
      email: "maija@example.fi",
      facebookProfile: "https://facebook.com/maija.m",
    });

    expect(created.facebookProfile).toBe("https://facebook.com/maija.m");

    const updated = await updateCustomer(database, created.id, { expectedVersion: created.version,
      facebookProfile: "@maija.facebook",
    });

    expect(updated.facebookProfile).toBe("@maija.facebook");
  });

  it("automatically syncs facebookProfile from order submit to customer record", async () => {
    await submitOrder(database, {
      locale: "fi",
      productId: "product-berries",
      packageId: "package-5l",
      quantity: 1,
      fulfillmentDate: "2099-08-20",
      fulfillmentMethod: "PICKUP",
      customerName: "Kalle Korhonen",
      mobile: "+358509998877",
      email: "kalle@example.fi",
      facebookProfile: "https://facebook.com/kalle.korhonen",
      idempotencyKey: "test-fb-sync-1234",
    });

    const found = await database.query.customers.findFirst({
      where: (c, { eq }) => eq(c.mobile, "+358509998877"),
    });

    expect(found).not.toBeNull();
    expect(found?.facebookProfile).toBe("https://facebook.com/kalle.korhonen");
  });

  it("automatically syncs facebookProfile when creating historical orders", async () => {
    await createHistoricalOrder(database, {
      idempotencyKey: crypto.randomUUID(),
      productId: "product-berries",
      packageId: "package-5l",
      quantity: 1,
      fulfillmentDate: "2026-08-10",
      fulfillmentMethod: "PICKUP",
      customerName: "Liisa Virtanen",
      mobile: "+358451112233",
      email: "liisa@example.fi",
      facebookProfile: "@liisa.virtanen",
      completedStatus: "PICKED_UP",
      completedAt: "2026-08-10T12:00:00Z",
      source: "FACEBOOK",
      reason: "Historical FB order",
    });

    const found = await database.query.customers.findFirst({
      where: (c, { eq }) => eq(c.mobile, "+358451112233"),
    });

    expect(found).not.toBeNull();
    expect(found?.facebookProfile).toBe("@liisa.virtanen");
  });

  it("allows order creation without mobile number when facebookProfile is provided", async () => {
    await submitOrder(database, {
      locale: "fi",
      productId: "product-berries",
      packageId: "package-5l",
      quantity: 1,
      fulfillmentDate: "2099-08-20",
      fulfillmentMethod: "PICKUP",
      customerName: "Facebook Only Customer",
      facebookProfile: "https://facebook.com/fb.only.user",
      idempotencyKey: "test-fb-no-phone-99",
    });

    const found = await database.query.customers.findFirst({
      where: (c, { eq }) => eq(c.facebookProfile, "https://facebook.com/fb.only.user"),
    });

    expect(found).not.toBeNull();
    expect(found?.name).toBe("Facebook Only Customer");
    expect(found?.mobile).toBeNull();
  });

  it("creates customer with only facebookProfile and no mobile number", async () => {
    const created = await createCustomer(database, {
      name: "Facebook Only Customer CRM",
      facebookProfile: "https://facebook.com/fb.only.crm",
    });

    expect(created.name).toBe("Facebook Only Customer CRM");
    expect(created.mobile).toBeNull();
    expect(created.facebookProfile).toBe("https://facebook.com/fb.only.crm");

    await expect(
      createCustomer(database, {
        name: "No Contact Info Customer",
      })
    ).rejects.toThrow("At least one contact method");
  });

  it("updates existing customer by removing mobile number and adding facebookProfile", async () => {
    const created = await createCustomer(database, {
      name: "Existing Mobile Customer",
      mobile: "+358409990000",
    });

    expect(created.mobile).toBe("+358409990000");

    const updated = await updateCustomer(database, created.id, { expectedVersion: created.version,
      mobile: "",
      facebookProfile: "https://facebook.com/new.fb.handle",
    });

    expect(updated.mobile).toBeNull();
    expect(updated.facebookProfile).toBe("https://facebook.com/new.fb.handle");
  });

  it("creates external order with facebookProfile and no mobile number via API route", async () => {
    const { POST } = await import("@/app/api/admin/orders/external/route");
    const authenticated = await provisionAuthenticatedTestUser(database, { id: "user-admin-external-test", shopId: "shop-default", email: "admin-ext@example.com", password: "Password123!", role: "ADMIN" });

    const req = new Request("http://localhost/api/admin/orders/external", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cookie": authenticated.headers.get("cookie")!,
      },
      body: JSON.stringify({
        productId: "product-berries",
        packageId: "package-5l",
        quantity: 1,
        fulfillmentDate: "2099-08-20",
        fulfillmentMethod: "PICKUP",
        customerName: "Riitta Seppä",
        facebookProfile: "riitta.seppa.5",
        city: "Pori",
        source: "FACEBOOK",
        deliveryFeeCents: 0,
        status: "NEW",
        idempotencyKey: "ext-fb-test-key",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.facebookProfile).toBe("riitta.seppa.5");
    expect(json.data.mobile).toBeNull();
    expect(json.data.orderSource).toBe("FACEBOOK");
  });

  it("does not report identity conflicts for customers without mobile number unless another record shares facebookProfile or email", async () => {
    const customerNoMobile = await createCustomer(database, {
      name: "Riitta Seppä",
      facebookProfile: "riitta.seppa.5",
    });

    await createCustomer(database, {
      name: "Ismo Rinne",
      mobile: "+358504679703",
    });

    const profile1 = await getCustomerProfile(database, customerNoMobile.id);
    expect(profile1?.identityConflicts).toHaveLength(0);

    const duplicateFbCustomer = await createCustomer(database, {
      name: "Riitta Seppä Alternate Profile",
      facebookProfile: "riitta.seppa.6",
    });

    await expect(updateCustomer(database, duplicateFbCustomer.id, { expectedVersion: duplicateFbCustomer.version,
      facebookProfile: "riitta.seppa.5",
    })).rejects.toMatchObject({ code: "CUSTOMER_IDENTITY_AMBIGUOUS" });

    // Simulate records already present before identity claims were introduced.
    await database.update(customers).set({ facebookProfile: "riitta.seppa.5" }).where(eq(customers.id, duplicateFbCustomer.id));

    const profile2 = await getCustomerProfile(database, customerNoMobile.id);
    expect(profile2?.identityConflicts).toHaveLength(1);
    expect(profile2?.identityConflicts[0].id).toBe(duplicateFbCustomer.id);
  });

  it("records operator contact confirmation for 12 months", async () => {
    const customer = await createCustomer(database, { name: "Aino Test", mobile: "+358401234567" });
    const result = await confirmCustomerContact(database, customer.id, "operator@test", "WHATSAPP", "Confirmed by phone chat", new Date("2026-08-27T10:00:00.000Z"));
    expect(result.expiresAt).toBe("2027-08-27T10:00:00.000Z");
    const profile = await getCustomerProfile(database, customer.id);
    expect(profile?.customer.contactConfirmationChannel).toBe("WHATSAPP");
    expect(profile?.customer.contactConfirmationExpiresAt).toBe(result.expiresAt);
  });

  it("renews an existing operator confirmation without changing its channel", async () => {
    const customer = await createCustomer(database, { name: "Aino Renewal", mobile: "+358401234568" });
    await confirmCustomerContact(database, customer.id, "operator@test", "SMS", undefined, new Date("2026-08-27T10:00:00.000Z"));
    const renewed = await renewCustomerContact(database, customer.id, "operator@test", new Date("2027-08-20T10:00:00.000Z"));
    expect(renewed.expiresAt).toBe("2028-08-20T10:00:00.000Z");
    const profile = await getCustomerProfile(database, customer.id);
    expect(profile?.customer.contactConfirmationChannel).toBe("SMS");
  });

  it.each([
    {
      description: "contact confirmation",
      auditAction: "customer.contact_confirmed",
      mutate: (customerId: string) => confirmCustomerContact(database, customerId, "operator@test", "WHATSAPP", "Confirmed", new Date("2026-08-27T10:00:00.000Z")),
      unchanged: { contactConfirmedAt: null, contactConfirmationChannel: null, contactConfirmationExpiresAt: null },
    },
    {
      description: "retention hold",
      auditAction: "customer.retention_hold_created",
      mutate: (customerId: string) => setCustomerRetentionHold(database, customerId, "operator@test", "2027-01-01T00:00:00.000Z", "Open dispute"),
      unchanged: { retentionHoldUntil: null, retentionHoldReason: null, retentionHoldSetBy: null },
    },
  ])("rolls back a $description when its audit entry cannot be written", async ({ auditAction, mutate, unchanged }) => {
    const customer = await createCustomer(database, { name: "Aino Rollback", mobile: "+358401234569" });
    const before = (await database.query.customers.findFirst({ where: eq(customers.id, customer.id) }))!;
    await database.run(sql`CREATE TRIGGER reject_customer_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = ${sql.raw(`'${auditAction}'`)} BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);

    await expect(mutate(customer.id)).rejects.toThrow();

    expect(await database.query.customers.findFirst({ where: eq(customers.id, customer.id) })).toMatchObject({ ...unchanged, updatedAt: before.updatedAt });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, auditAction))).toEqual([]);
  });

  it("keeps an existing retention hold when releasing it cannot be audited", async () => {
    const customer = await createCustomer(database, { name: "Aino Held", mobile: "+358401234570" });
    await setCustomerRetentionHold(database, customer.id, "operator@test", "2027-01-01T00:00:00.000Z", "Open dispute");
    const held = (await database.query.customers.findFirst({ where: eq(customers.id, customer.id) }))!;
    await database.run(sql`CREATE TRIGGER reject_customer_audit BEFORE INSERT ON audit_entries
      WHEN NEW.action = 'customer.retention_hold_released' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`);

    await expect(clearCustomerRetentionHold(database, customer.id, "operator@test")).rejects.toThrow();

    expect(await database.query.customers.findFirst({ where: eq(customers.id, customer.id) })).toMatchObject({
      retentionHoldUntil: held.retentionHoldUntil, retentionHoldReason: "Open dispute", retentionHoldSetBy: "operator@test", updatedAt: held.updatedAt,
    });
    expect((await database.select().from(auditEntries).where(eq(auditEntries.entityId, customer.id))).map((entry) => entry.action)).toEqual(["customer.created", "customer.retention_hold_created"]);
  });
});
