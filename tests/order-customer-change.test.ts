import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { PUT as changeRoute } from "@/app/api/admin/orders/[id]/customer/route";
import { POST as checkRoute } from "@/app/api/admin/orders/[id]/customer/check/route";
import { PATCH as editRoute } from "@/app/api/admin/orders/[id]/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, orderCustomerIdentityReviews, orders, packages, products, reviews, shops, userPermissions } from "@/db/schema";
import { getAdminOrderDetail } from "@/domain/admin-order-actions";
import { secondNamesOf } from "@/domain/customer-second-names";
import { anonymizeCustomer, createCustomer, getCustomerProfile } from "@/domain/customers";
import { createHistoricalOrder } from "@/domain/operations";
import type { CustomerAnswer } from "@/domain/order-customer";
import { submitOrder, transitionOrder } from "@/domain/orders";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/** Moving a saved order to another customer, and the question in Edit order (#1178, #805). All people are made up. */

const SHOP = "shop-main";
const NOW = "2026-01-01T00:00:00.000Z";
const MATTI_NUMBER = "+358401234567";
const OTHER_NUMBER = "+358407654321";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-order-customer-change-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let key = 0;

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
  await database.insert(shops).values({ id: SHOP, slug: "main", nameFi: "Testi", nameEn: "Test", timezone: "Europe/Helsinki", active: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Address", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Instruction", pickupTime: "20:00" });
  await database.insert(products).values({ id: "berries", shopId: SHOP, code: "mansikka", slug: "mansikka", nameFi: "Mansikka", nameEn: "Strawberry", descriptionFi: "Tuore", descriptionEn: "Fresh", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true, showOnHomepage: true, showOnReserve: true, sortOrder: 1 });
  await database.insert(packages).values({ id: "package", shopId: SHOP, productId: "berries", labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 2500, active: true, sortOrder: 1, isDefault: true });
  await database.insert(availability).values({ id: "day", shopId: SHOP, productId: "berries", seasonId: null, businessDate: "2099-08-13", capacityMl: 100000, cutoffOverride: "OPEN", updatedAt: NOW });
});
afterEach(() => closeDatabase());
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});


let person = 0;
let cookie = "";
let staffId = "";
async function signIn(role: Role = "STAFF", overrides: Record<string, boolean> = {}) {
  const id = `person-${person += 1}`;
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id });
  for (const [permission, granted] of Object.entries(overrides)) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted, updatedAt: NOW });
  staffId = id;
  cookie = signedIn.headers.get("cookie")!;
}
beforeEach(() => signIn());

type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const send = (handler: Handler, method: string) => async (orderId: string, body: unknown) => {
  const response = await handler(new Request(`http://localhost/api/admin/orders/${orderId}`, { method, headers: { ...(cookie && { cookie }), "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: orderId }) });
  return { status: response.status, body: await response.json() };
};
const change = send(changeRoute, "PUT");
const edit = send(editRoute, "PATCH");
const check = send(checkRoute, "POST");

const boss = { actor: { id: "boss", role: "ADMIN" as const, shopId: SHOP }, shop: { id: SHOP } };
const read = (id: string) => getAdminOrderDetail(database, boss, id);
const saved = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const profile = async (id: string) => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const names = (id: string) => secondNamesOf(database, SHOP, id);
const audit = async (action: string) => (await database.select().from(auditEntries).where(eq(auditEntries.action, action)).orderBy(desc(auditEntries.createdAt))).map(({ actor, entityId, detailsJson }) => ({ actor, entityId, details: JSON.parse(detailsJson) }));

type Who = { customerName: string; mobile?: string; email?: string; facebookProfile?: string };
/** An order from the website. It belongs to a customer at once when the name fits. */
async function order(who: Who) {
  const { publicReference } = await submitOrder(database, { locale: "fi", productId: "berries", packageId: "package", quantity: 1, fulfillmentDate: "2099-08-13", fulfillmentMethod: "PICKUP", idempotencyKey: `customer-change-key-${key += 1}`, ...who });
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, publicReference) }))!;
}
const past = async (who: Who) => saved((await createHistoricalOrder(database, { idempotencyKey: `past-order-change-${key += 1}`, productId: "berries", packageId: "package", quantity: 1, fulfillmentDate: "2026-07-01", fulfillmentMethod: "PICKUP", source: "PHONE", completedStatus: "PICKED_UP", completedAt: "2026-07-01T10:00:00.000Z", reason: "Paper record", canWriteCustomers: true, ...who }, "boss")).id);
const koski = () => createCustomer(database, { name: "Hanna Koski", mobile: MATTI_NUMBER, email: "koski@example.com" });
const salo = (details: object = { mobile: OTHER_NUMBER, email: "salo@example.com", facebookProfile: "hanna.salo" }) => createCustomer(database, { name: "Hanna Salo", ...details } as Parameters<typeof createCustomer>[1]);
const ofKoski = { customerName: "Hanna Koski", mobile: MATTI_NUMBER, email: "koski@example.com" };

describe("Change customer", () => {
  it("moves the order with its totals, and writes the new details on it", async () => {
    const [from, to] = [await koski(), await salo()];
    const before = await order(ofKoski);
    expect(before.customerId).toBe(from.id);
    const profiles = [await profile(from.id), await profile(to.id)];
    expect(await change(before.id, { expectedVersion: 1, customerId: to.id, writeDetails: true })).toMatchObject({ status: 200, body: { data: { customerId: to.id, version: 2 } } });
    expect({ ...await saved(before.id), updatedAt: null }).toEqual({ ...before, customerId: to.id, customerName: "Hanna Salo", mobile: OTHER_NUMBER, email: "salo@example.com", facebookProfile: "hanna.salo", version: 2, updatedAt: null });
    expect([await profile(from.id), await profile(to.id)]).toEqual(profiles);
    expect((await getCustomerProfile(database, from.id))!.orders).toHaveLength(0);
    expect((await getCustomerProfile(database, to.id))!.orders).toHaveLength(1);
    expect(await audit("order.customer_changed")).toEqual([{ actor: staffId, entityId: before.id, details: { previousCustomerId: from.id, customerId: to.id } }]);
    expect((await read(before.id)).customerNames).toEqual({ [from.id]: "Hanna Koski", [to.id]: "Hanna Salo" });
  });

  it("leaves the order's own name and details without the tick", async () => {
    const [, to] = [await koski(), await salo()];
    const before = await order(ofKoski);
    expect((await change(before.id, { expectedVersion: 1, customerId: to.id, writeDetails: false })).status).toBe(200);
    expect({ ...await saved(before.id), updatedAt: null }).toEqual({ ...before, customerId: to.id, version: 2, updatedAt: null });
    expect((await read(before.id)).savedUnder).toBe("Hanna Salo");
  });

  it.each([
    ["no number", { email: "salo@example.com" }, { mobile: MATTI_NUMBER, email: "salo@example.com" }],
    ["only a number", { mobile: OTHER_NUMBER }, { mobile: OTHER_NUMBER, email: null }],
    ["nothing at all", {}, { mobile: MATTI_NUMBER, email: "koski@example.com" }],
  ])("keeps a way to reach somebody when the new customer has %s", async (_title, details, expected) => {
    await koski();
    const to = await salo({ mobile: OTHER_NUMBER });
    await database.update(customers).set({ mobile: null, email: null, ...details }).where(eq(customers.id, to.id));
    const { id } = await order(ofKoski);
    expect((await change(id, { expectedVersion: 1, customerId: to.id, writeDetails: true })).status).toBe(200);
    expect(await saved(id)).toMatchObject({ customerName: "Hanna Salo", ...expected });
  });

  it("works for a finished order, and takes its review along", async () => {
    const [from, to] = [await koski(), await salo()];
    const done = await past(ofKoski);
    expect(done.customerId).toBe(from.id);
    await database.insert(reviews).values({ id: "review", shopId: SHOP, orderId: done.id, customerId: from.id, displayName: "Hanna", rating: 5, originalText: "Good berries", status: "APPROVED", createdAt: NOW, updatedAt: NOW });
    expect((await change(done.id, { expectedVersion: 1, customerId: to.id, writeDetails: true })).status).toBe(200);
    expect(await saved(done.id)).toMatchObject({ status: "PICKED_UP", customerId: to.id, finalTotalCents: done.finalTotalCents });
    expect((await database.select().from(reviews))[0].customerId).toBe(to.id);
  });

  it("answers who ordered a website order that waits, which can then be confirmed", async () => {
    await koski();
    const to = await salo();
    const waiting = await order({ customerName: "Sari Laine", mobile: MATTI_NUMBER });
    expect(waiting.customerId).toBeNull();
    expect((await change(waiting.id, { expectedVersion: 1, customerId: to.id, writeDetails: false })).status).toBe(200);
    expect(await database.select().from(orderCustomerIdentityReviews)).toMatchObject([{ status: "RESOLVED", resolvedBy: staffId }]);
    expect(await transitionOrder(database, { actor: "boss", orderId: waiting.id, expectedVersion: 2, status: "CONFIRMED", contactChannel: "PHONE" })).toMatchObject({ status: "CONFIRMED", customerId: to.id });
  });

  it("no longer stops the first customer from being erased, and now stops the second", async () => {
    const [from, to] = [await koski(), await salo()];
    const { id } = await order(ofKoski);
    await expect(anonymizeCustomer(database, from.id, "boss")).rejects.toMatchObject({ code: "CUSTOMER_HAS_OPEN_ORDERS" });
    await change(id, { expectedVersion: 1, customerId: to.id, writeDetails: true });
    expect(await anonymizeCustomer(database, from.id, "boss")).toEqual({ anonymized: true });
    await expect(anonymizeCustomer(database, to.id, "boss")).rejects.toMatchObject({ code: "CUSTOMER_HAS_OPEN_ORDERS" });
  });

  it("refuses an old version, the same customer, an erased one and one of another shop", async () => {
    const [from, to] = [await koski(), await salo()];
    const { id } = await order(ofKoski);
    const erased = await createCustomer(database, { name: "Gone", mobile: "+358401112233" });
    await anonymizeCustomer(database, erased.id, "boss");
    await database.insert(shops).values({ ...(await database.query.shops.findFirst())!, id: "other", slug: "other" });
    await database.insert(customers).values({ ...await profile(to.id), id: "foreign", shopId: "other" });
    const refused = async (customerId: string, status: number, code: string, expectedVersion = 1) => expect(await change(id, { expectedVersion, customerId, writeDetails: true })).toMatchObject({ status, body: { code } });
    await refused(from.id, 422, "VALIDATION_ERROR");
    await refused(erased.id, 404, "NOT_FOUND");
    await refused("foreign", 404, "NOT_FOUND");
    expect((await change("no-order", { expectedVersion: 1, customerId: to.id, writeDetails: true })).status).toBe(404);
    expect((await change(id, { expectedVersion: 1, customerId: to.id, writeDetails: false })).status).toBe(200);
    // Somebody else had the page open as well.
    await refused(from.id, 409, "STALE_VERSION");
    expect((await saved(id)).customerId).toBe(to.id);
  });

  it("needs a sign-in, orders.update and customers.read, and a whole request", async () => {
    await koski();
    const to = await salo();
    const { id } = await order(ofKoski);
    const body = { expectedVersion: 1, customerId: to.id, writeDetails: true };
    for (const wrong of [{}, { ...body, customerId: "" }, { ...body, expectedVersion: "1" }, { expectedVersion: 1, customerId: to.id }]) expect((await change(id, wrong)).status).toBe(422);
    for (const permission of ["orders.update", "customers.read"]) {
      await signIn("STAFF", { [permission]: false });
      expect(await change(id, body)).toMatchObject({ status: 403, body: { message: `Permission required: ${permission}` } });
    }
    cookie = "";
    expect((await change(id, body)).status).toBe(401);
    expect((await saved(id)).version).toBe(1);
  });
});

const matti = () => createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER, email: "matti@example.com" });
const ofMatti = { customerName: "Matti Virtanen", mobile: MATTI_NUMBER };
const about = (answer: "SHARED", { id }: { id: string }, version = 1): CustomerAnswer => ({ answer, customerId: id, version });
/** The check before saving and the save itself ask the same, and a refused save changes nothing. */
async function asks(id: string, values: Record<string, unknown>, question: object) {
  const { customerAnswers, ...rest } = values;
  const before = await saved(id);
  expect(await check(id, { ...rest, answers: customerAnswers })).toMatchObject({ status: 200, body: { data: { question } } });
  expect(await edit(id, { expectedVersion: before.version, ...values })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN", detail: { question } } });
  expect(await saved(id)).toEqual(before);
}
/** Nothing is asked, and it is saved. */
async function saves(id: string, values: Record<string, unknown>) {
  const { customerAnswers, ...rest } = values;
  expect((await check(id, { ...rest, answers: customerAnswers })).body.data?.question).toBeNull();
  const { version } = await saved(id);
  const answered = await edit(id, { expectedVersion: version, ...values });
  expect(answered).toMatchObject({ status: 200 });
  return saved(id);
}

describe("Edit order", () => {
  it("asks who is ordering when the new name is not the customer's, and shares the number", async () => {
    const owner = await matti();
    const { id } = await order(ofMatti);
    const sari = { customerName: "Sari Virtanen" };
    await asks(id, sari, { kind: "NAME", customer: { id: owner.id, name: "Matti Virtanen" }, sharesNumber: true });
    expect(await saves(id, { ...sari, customerAnswers: [about("SHARED", owner)] })).toMatchObject({ customerId: owner.id, customerName: "Sari Virtanen", version: 2 });
    expect(await names(owner.id)).toEqual(["Sari Virtanen"]);
    expect((await audit("order.updated"))[0].details.customerAnswers).toEqual([{ answer: "SHARED", customerId: owner.id, version: 1 }]);
    expect(await audit("order.customer_changed")).toEqual([]);
    // From now on her name fits.
    await saves(id, { customerName: "Matti V." });
    await saves(id, { customerName: "Sari Virtanen" });
  });

  it("lets go of the customer for somebody else, who becomes the new owner of the number", async () => {
    const owner = await matti();
    const { id } = await order(ofMatti);
    const sari = { customerName: "Sari Virtanen", customerId: null };
    await asks(id, sari, { kind: "OWNER", field: "mobile", customer: { id: owner.id } });
    const after = await saves(id, { ...sari, customerAnswers: [{ answer: "NEW_OWNER", field: "mobile", customerId: owner.id, version: 1 }] });
    expect(after.customerId).not.toBe(owner.id);
    expect(await profile(after.customerId!)).toMatchObject({ name: "Sari Virtanen", mobile: MATTI_NUMBER, marketingConsent: false });
    expect((await profile(owner.id)).mobile).toBeNull();
    expect(await audit("order.customer_changed")).toMatchObject([{ actor: staffId, details: { previousCustomerId: owner.id, customerId: after.customerId } }]);
  });

  it("makes a new customer for another name and a free number", async () => {
    const owner = await matti();
    const { id } = await order(ofMatti);
    const after = await saves(id, { customerName: "Sari Laine", mobile: OTHER_NUMBER, customerId: null });
    expect(await profile(after.customerId!)).toMatchObject({ name: "Sari Laine", mobile: OTHER_NUMBER });
    expect(await profile(owner.id)).toMatchObject({ mobile: MATTI_NUMBER, version: 1 });
  });

  it("moves to the customer whose number it is, or that somebody chose", async () => {
    const [owner, other] = [await matti(), await createCustomer(database, { name: "Pekka Laine", mobile: OTHER_NUMBER })];
    const { id } = await order(ofMatti);
    await asks(id, { mobile: OTHER_NUMBER }, { kind: "OTHER_OWNER", field: "mobile", customer: { id: owner.id }, owner: { id: other.id } });
    expect(await saves(id, { customerName: "Pekka Laine", mobile: OTHER_NUMBER, customerId: other.id })).toMatchObject({ customerId: other.id });
    // The same way back, with everything the order has checked again.
    await asks(id, { customerId: owner.id }, { kind: "OTHER_OWNER", field: "mobile", customer: { id: owner.id }, owner: { id: other.id } });
    expect((await edit(id, { expectedVersion: 2, customerId: "nobody" })).status).toBe(404);
  });

  it("asks about another number than the saved one", async () => {
    const owner = await matti();
    const { id } = await order(ofMatti);
    const number = { mobile: OTHER_NUMBER };
    await asks(id, number, { kind: "DETAIL", field: "mobile", customer: { id: owner.id }, saved: MATTI_NUMBER });
    const answer = (kind: "ONCE" | "SAVE", version: number) => [{ answer: kind, field: "mobile", customerId: owner.id, version }];
    expect(await saves(id, { ...number, customerAnswers: answer("ONCE", 1) })).toMatchObject({ mobile: OTHER_NUMBER, customerId: owner.id });
    expect((await profile(owner.id)).mobile).toBe(MATTI_NUMBER);
    await saves(id, { mobile: "+358405550000", customerAnswers: answer("SAVE", 1) });
    expect((await profile(owner.id)).mobile).toBe("+358405550000");
  });

  it("never asks about what the order had already", async () => {
    const [owner, to] = [await matti(), await salo({ email: "salo@example.com" })];
    const { id } = await order(ofMatti);
    // Neither the name nor the number on the order is hers.
    await change(id, { expectedVersion: 1, customerId: to.id, writeDetails: false });
    await saves(id, { orderSource: "PHONE", locale: "en" });
    await saves(id, { customerName: "Matti Virtanen", mobile: MATTI_NUMBER, streetAddress: "Street 1" });
    await saves(id, { email: "salo@example.com" });
    // A corrected name that fits teaches her nothing about the number, which is still his.
    expect(await saves(id, { customerName: "Hanna Salo" })).toMatchObject({ customerId: to.id, mobile: MATTI_NUMBER });
    expect((await profile(to.id)).mobile).toBeNull();
    expect((await profile(owner.id)).version).toBe(1);
    await asks(id, { customerName: "Pekka" }, { kind: "NAME", customer: { id: to.id }, sharesNumber: false });
  });

  it("gives a detail to a customer who has none, only with the right to change customers", async () => {
    const owner = await createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER });
    const { id } = await order(ofMatti);
    await signIn("STAFF", { "customers.write": false });
    await saves(id, { email: "first@example.com" });
    expect((await profile(owner.id)).email).toBeNull();
    expect(await edit(id, { expectedVersion: 2, customerName: "Sari", customerAnswers: [about("SHARED", owner)] })).toMatchObject({ status: 403, body: { message: "Permission required: customers.write" } });
    await signIn();
    await saves(id, { email: "second@example.com" });
    expect((await profile(owner.id)).email).toBe("second@example.com");
  });

  it("saves the profile together with an answer that changes the customer", async () => {
    const owner = await matti();
    const { id } = await order(ofMatti);
    const body = { customerName: "Sari", locale: "en", customerAnswers: [about("SHARED", owner)], profileSaveIntent: "SAVE" };
    expect(await edit(id, { expectedVersion: 1, ...body, expectedCustomerVersion: 7 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await names(owner.id)).toEqual([]);
    expect((await edit(id, { expectedVersion: 1, ...body, expectedCustomerVersion: 1 })).status).toBe(200);
    expect(await profile(owner.id)).toMatchObject({ name: "Matti Virtanen", preferredLanguage: "en" });
    expect(await names(owner.id)).toEqual(["Sari"]);
  });

  it("saves the profile of a moved order that kept somebody else's number", async () => {
    const [owner, to] = [await matti(), await salo()];
    const { id } = await order(ofMatti);
    await change(id, { expectedVersion: 1, customerId: to.id, writeDetails: false });
    expect((await edit(id, { expectedVersion: 2, locale: "en", profileSaveIntent: "SAVE", expectedCustomerVersion: 1 })).status).toBe(200);
    expect(await profile(to.id)).toMatchObject({ preferredLanguage: "en", mobile: OTHER_NUMBER });
    expect((await profile(owner.id)).mobile).toBe(MATTI_NUMBER);
  });

  it.each([["no contact details", null], ["a wrong old number", "+35840555"]])("lets somebody rename or move an old order with %s", async (_title, mobile) => {
    const [owner, to] = [await matti(), await salo()];
    const { id } = await order(ofMatti);
    await database.update(orders).set({ mobile }).where(eq(orders.id, id));
    expect(await saves(id, { customerName: "Sari", customerAnswers: [about("SHARED", owner)] })).toMatchObject({ customerId: owner.id, customerName: "Sari", mobile });
    expect(await names(owner.id)).toEqual(["Sari"]);
    await database.update(customers).set({ mobile: null }).where(eq(customers.id, to.id));
    expect(await saves(id, { customerName: "Hanna Salo", customerId: to.id })).toMatchObject({ customerId: to.id });
    expect((await profile(to.id)).mobile).toBeNull();
  });

  it("moves an order for somebody who may not read customers only to whom the order itself points", async () => {
    const [, to] = [await matti(), await salo()];
    const { id } = await order(ofMatti);
    await signIn("STAFF", { "customers.read": false });
    const forbidden = { status: 403, body: { message: "Permission required: customers.read" } };
    expect(await edit(id, { expectedVersion: 1, customerId: to.id })).toMatchObject(forbidden);
    expect(await check(id, { customerId: to.id })).toMatchObject(forbidden);
    expect((await saved(id)).version).toBe(1);
    expect(await saves(id, { customerId: to.id, customerName: "Hanna Salo", mobile: OTHER_NUMBER })).toMatchObject({ customerId: to.id });
  });

  it("asks nothing on a website order that waits, or of an erased customer", async () => {
    await matti();
    const waiting = await order({ customerName: "Sari Laine", mobile: MATTI_NUMBER });
    expect(await saves(waiting.id, { customerName: "Sari Lehto" })).toMatchObject({ customerId: null });
    expect((await database.select().from(orderCustomerIdentityReviews))[0].status).toBe("PENDING");
    // Somebody who chooses the customer here answers it.
    const to = await salo();
    expect(await saves(waiting.id, { customerId: to.id, customerName: "Hanna Salo", mobile: OTHER_NUMBER })).toMatchObject({ customerId: to.id });
    expect((await database.select().from(orderCustomerIdentityReviews))[0].status).toBe("RESOLVED");

    const gone = await createCustomer(database, { name: "Pekka Laine", mobile: "+358401112233" });
    const old = await past({ customerName: "Pekka Laine", mobile: "+358401112233" });
    await anonymizeCustomer(database, gone.id, "boss");
    expect(await saves(old.id, { customerName: "P. L." })).toMatchObject({ customerId: gone.id });
  });

  it("asks nothing about contact details on a past order, and changes no customer with it", async () => {
    const owner = await matti();
    const done = await past(ofMatti);
    expect(await saves(done.id, { mobile: OTHER_NUMBER, email: "x@example.com" })).toMatchObject({ customerId: owner.id });
    expect(await profile(owner.id)).toMatchObject({ mobile: MATTI_NUMBER, version: 1 });
    await asks(done.id, { customerName: "Sari" }, { kind: "NAME", customer: { id: owner.id } });
  });

  it("hides a saved detail from people who may not read customers", async () => {
    await matti();
    const { id } = await order(ofMatti);
    await signIn("STAFF", { "customers.read": false });
    await asks(id, { mobile: OTHER_NUMBER }, { kind: "DETAIL", saved: null });
  });

  it("asks only somebody who may edit orders, and only about this shop's order", async () => {
    await matti();
    const { id } = await order(ofMatti);
    expect((await check(id, { customerName: 3 })).status).toBe(422);
    expect((await check("no-order", { customerName: "Sari" })).status).toBe(404);
    await signIn("STAFF", { "orders.update": false });
    expect((await check(id, { customerName: "Sari" })).status).toBe(403);
    cookie = "";
    expect((await check(id, { customerName: "Sari" })).status).toBe(401);
  });
});

describe("the way to reach a customer (#805)", () => {
  const refused = async (id: string, values: object, field: string) => {
    const before = await saved(id);
    expect(await edit(id, { expectedVersion: before.version, ...values })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR", fieldErrors: { [field]: expect.any(String) } } });
    expect(await saved(id)).toEqual(before);
    expect(await database.select().from(auditEntries).where(and(eq(auditEntries.entityId, id), eq(auditEntries.action, "order.updated")))).toEqual([]);
  };
  it("stays on the order, and another one can take its place", async () => {
    const { id } = await order({ customerName: "Aino Laine", mobile: MATTI_NUMBER, facebookProfile: "aino.laine" });
    await refused(id, { mobile: null, facebookProfile: null }, "mobile");
    await refused(id, { mobile: "", facebookProfile: " " }, "mobile");
    await saves(id, { mobile: null });
    await saves(id, { facebookProfile: null, email: "aino@example.com" });
    expect(await edit(id, { expectedVersion: 3, email: "" })).toMatchObject({ status: 422, body: { fieldErrors: { email: "REQUIRED" } } });
  });
  it("refuses an email that is none", async () => {
    const { id } = await order({ customerName: "Aino Laine", mobile: MATTI_NUMBER });
    await refused(id, { email: "abc" }, "email");
    await saves(id, { email: "" });
    expect(await saves(id, { email: " Aino@Example.com " })).toMatchObject({ email: "aino@example.com" });
  });
  it("does not stop an old order without any", async () => {
    const { id } = await order({ customerName: "Aino Laine", mobile: MATTI_NUMBER });
    await database.update(orders).set({ mobile: null, status: "CANCELLED" }).where(eq(orders.id, id));
    expect(await saves(id, { orderSource: "PHONE", streetAddress: "Street 1", mobile: null })).toMatchObject({ mobile: null });
    await saves(id, { mobile: MATTI_NUMBER });
  });
});
