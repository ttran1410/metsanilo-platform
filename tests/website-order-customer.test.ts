import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { GET as getOrder } from "@/app/api/admin/orders/[id]/route";
import { POST as answerRoute } from "@/app/api/admin/orders/[id]/customer-identity/route";
import { POST as statusRoute } from "@/app/api/admin/orders/[id]/status/route";
import { POST as orderOnWebsite } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, customers, notifications, orderCustomerIdentityReviews, orders, packages, products, shops, userPermissions } from "@/db/schema";
import { getAdminOrderDetail } from "@/domain/admin-order-actions";
import { secondNamesOf } from "@/domain/customer-second-names";
import { createCustomer, updateCustomer } from "@/domain/customers";
import type { WaitingAnswer, WaitingQuestion } from "@/domain/order-customer-identity-review";
import { transitionOrder, updateManagerOrder } from "@/domain/orders";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

/** Who a website order is for (#1177). All people are made up. */

const SHOP = "shop-main";
const NOW = "2026-01-01T00:00:00.000Z";
const MATTI_NUMBER = "+358401234567";
const OTHER_NUMBER = "+358407654321";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-website-customer-"));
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

type Person = { customerName: string; mobile?: string; email?: string; facebookProfile?: string; marketingConsent?: boolean };
async function send(person: Person) {
  const body = { shopId: SHOP, locale: "fi", productId: "berries", packageId: "package", quantity: 1, fulfillmentDate: "2099-08-13", fulfillmentMethod: "PICKUP", idempotencyKey: `website-order-key-${key += 1}`, ...person };
  const response = await orderOnWebsite(new Request("http://localhost/api/public/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  expect(response.status).toBe(201);
  return (await response.json()).data as Record<string, unknown>;
}
/** The order as it was saved. */
async function website(person: Person) {
  const { publicReference } = await send(person);
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, String(publicReference)) }))!;
}
const boss = { actor: { id: "boss", role: "ADMIN" as const, shopId: SHOP }, shop: { id: SHOP } };
const read = (id: string) => getAdminOrderDetail(database, boss, id);
async function asks(id: string) {
  const { whoOrders } = await read(id);
  return whoOrders!;
}

let person = 0;
async function signIn(role: Role = "STAFF", overrides: Record<string, boolean> = {}) {
  const id = `person-${person += 1}`;
  const signedIn = await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id });
  for (const [permission, granted] of Object.entries(overrides)) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted, updatedAt: NOW });
  return { cookie: signedIn.headers.get("cookie")!, id };
}
async function answer(cookie: string | null, orderId: string, body: unknown) {
  const response = await answerRoute(new Request(`http://localhost/api/admin/orders/${orderId}/customer-identity`, { method: "POST", headers: { ...(cookie && { cookie }), "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: orderId }) });
  return { status: response.status, body: await response.json() };
}
async function confirm(cookie: string, orderId: string, expectedVersion = 1) {
  const response = await statusRoute(new Request("http://localhost", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ status: "CONFIRMED", expectedVersion, contactChannel: "PHONE" }) }), { params: Promise.resolve({ id: orderId }) });
  return { status: response.status, body: await response.json() };
}
const first = (question: WaitingQuestion) => "customer" in question ? question.customer : (question as Extract<WaitingQuestion, { kind: "CHOOSE" }>).customers[0];
const give = (kind: "CUSTOMER" | "SHARED" | "NEW_OWNER", question: WaitingQuestion): WaitingAnswer => ({ answer: kind, customerId: first(question).id, version: first(question).version });

const matti = () => createCustomer(database, { name: "Matti Virtanen", mobile: MATTI_NUMBER, email: "matti@example.com" });
const profile = async (id: string) => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const saved = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const review = async () => (await database.select().from(orderCustomerIdentityReviews))[0];
const sari = { customerName: "Sari Virtanen", mobile: MATTI_NUMBER };

describe("an order on the website", () => {
  it("waits when the number is Matti's and the name is another one", async () => {
    const owner = await matti();
    const before = await profile(owner.id);
    const order = await website(sari);
    expect(order).toMatchObject({ customerId: null, customerName: "Sari Virtanen", status: "NEW" });
    expect(await review()).toMatchObject({ orderId: order.id, status: "PENDING", reason: "ANOTHER_NAME", candidateIdsJson: JSON.stringify([owner.id]) });
    expect(await asks(order.id)).toEqual({ kind: "OWNER", customer: { id: owner.id, name: "Matti Virtanen", version: 1, orders: 0 }, fields: ["mobile"], emptied: ["mobile"] });
    expect(await profile(owner.id)).toEqual(before);
    // The berries stay reserved.
    expect((await database.query.availability.findFirst())?.reservedMl).toBe(5000);
  });

  it.each([
    ["his own name", { customerName: "matti virtanen", mobile: MATTI_NUMBER }],
    ["a shorter name", { customerName: "Matti V.", mobile: MATTI_NUMBER }],
    ["a name that is saved as “Also orders”", { customerName: "Sari", mobile: MATTI_NUMBER }],
    ["his name and another email", { customerName: "Matti Virtanen", mobile: MATTI_NUMBER, email: "new@example.com" }],
    ["his name and email, and another number", { customerName: "Matti Virtanen", mobile: OTHER_NUMBER, email: "matti@example.com" }],
  ])("belongs to Matti at once with %s, and changes nothing on him", async (_title, who) => {
    const created = await matti();
    await updateCustomer(database, created.id, { secondNames: ["Sari"], expectedVersion: created.version });
    const before = await profile(created.id);
    const order = await website({ ...who, marketingConsent: true });
    expect(order).toMatchObject({ customerId: created.id, customerName: who.customerName, mobile: who.mobile });
    expect(await database.select().from(orderCustomerIdentityReviews)).toEqual([]);
    expect(await profile(created.id)).toEqual(before);
    // The card names him only when the order has another name.
    expect((await read(order.id)).savedUnder).toBe(who.customerName === "Sari" ? "Matti Virtanen" : undefined);
  });

  it("makes a new customer when nobody has the details, also when somebody has the same name", async () => {
    const owner = await matti();
    const order = await website({ customerName: "Matti Virtanen", mobile: OTHER_NUMBER, marketingConsent: true });
    expect(order.customerId).not.toBe(owner.id);
    expect(await profile(order.customerId!)).toMatchObject({ name: "Matti Virtanen", mobile: OTHER_NUMBER, marketingConsent: true });
  });

  it("tells the customer and the staff alert nothing about a match", async () => {
    const shape = (receipt: Record<string, unknown>) => ({ ...receipt, publicReference: "", id: "", createdAt: "", customerName: "", mobile: "" });
    const free = await send({ customerName: "Sari Virtanen", mobile: OTHER_NUMBER });
    await matti();
    const waits = await send(sari);
    expect(shape(waits)).toEqual(shape(free));
    expect(JSON.stringify(waits)).not.toContain("Matti");
    const alerts = JSON.stringify(await database.select().from(notifications));
    for (const personal of ["Matti", "Sari", MATTI_NUMBER]) expect(alerts).not.toContain(personal);
  });
});

describe("the answer", () => {
  it("Matti: links him, keeps the written name, and asks again the next time", async () => {
    const owner = await matti();
    const order = await website(sari);
    const staff = await signIn();
    const before = await profile(owner.id);
    const { status, body } = await answer(staff.cookie, order.id, { expectedVersion: 1, answer: give("CUSTOMER", await asks(order.id)) });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.data).toEqual({ customerId: owner.id, version: 2 });
    expect(await saved(order.id)).toMatchObject({ customerId: owner.id, customerName: "Sari Virtanen", version: 2, status: "NEW" });
    expect(await profile(owner.id)).toEqual(before);
    expect(await secondNamesOf(database, SHOP, owner.id)).toEqual([]);
    expect(await review()).toMatchObject({ status: "RESOLVED", resolvedBy: staff.id });
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "order.customer_identity_resolved"));
    expect(entry.actor).toBe(staff.id);
    expect(JSON.parse(entry.detailsJson!)).toEqual({ customerId: owner.id, answer: "CUSTOMER" });
    const detail = await read(order.id);
    expect(detail).toMatchObject({ savedUnder: "Matti Virtanen" });
    expect(detail.whoOrders).toBeUndefined();
    expect((await website(sari)).customerId).toBeNull();
  });

  it("they share the number: links Matti, saves the name, and does not ask again", async () => {
    const owner = await matti();
    const order = await website(sari);
    const { cookie } = await signIn();
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("SHARED", await asks(order.id)) })).status).toBe(200);
    expect(await saved(order.id)).toMatchObject({ customerId: owner.id, customerName: "Sari Virtanen" });
    expect(await secondNamesOf(database, SHOP, owner.id)).toEqual(["Sari Virtanen"]);
    expect(await profile(owner.id)).toMatchObject({ name: "Matti Virtanen", mobile: MATTI_NUMBER });
    expect((await website(sari)).customerId).toBe(owner.id);
  });

  it("new owner: makes a new customer without offers, and the number leaves Matti", async () => {
    const owner = await matti();
    const old = await website({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER });
    const order = await website({ ...sari, marketingConsent: true });
    const { cookie } = await signIn();
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("NEW_OWNER", await asks(order.id)) })).status).toBe(200);
    const { customerId } = await saved(order.id);
    expect(customerId).not.toBe(owner.id);
    expect(await profile(customerId!)).toMatchObject({ name: "Sari Virtanen", mobile: MATTI_NUMBER, marketingConsent: false });
    expect(await profile(owner.id)).toMatchObject({ mobile: null, email: "matti@example.com" });
    expect((await saved(old.id)).customerId).toBe(owner.id);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "order.customer_identity_resolved"));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ customerId, answer: "NEW_OWNER", previousCustomerId: owner.id, fields: ["mobile"] });
    expect((await website(sari)).customerId).toBe(customerId);
  });

  it("new owner of both the number and the email", async () => {
    const owner = await matti();
    const order = await website({ ...sari, email: "matti@example.com" });
    const question = await asks(order.id);
    expect(question).toMatchObject({ kind: "OWNER", fields: ["mobile", "email"], emptied: ["mobile", "email"] });
    const { cookie } = await signIn();
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("NEW_OWNER", question) })).status).toBe(200);
    expect(await profile(owner.id)).toMatchObject({ mobile: null, email: null });
    expect(await profile((await saved(order.id)).customerId!)).toMatchObject({ mobile: MATTI_NUMBER, email: "matti@example.com" });
  });

  it("[RES-06] When the phone is one customer's and the email another's, staff choose who it is before they confirm", async () => {
    const owner = await matti();
    const anna = await createCustomer(database, { name: "Anna Laine", mobile: OTHER_NUMBER, email: "anna@example.com" });
    const order = await website({ customerName: "Matti Virtanen", mobile: MATTI_NUMBER, email: "anna@example.com" });
    const question = await asks(order.id);
    expect(question).toMatchObject({ kind: "CHOOSE", field: null, customers: expect.arrayContaining([expect.objectContaining({ id: owner.id }), expect.objectContaining({ id: anna.id })]) });
    const { cookie } = await signIn();
    expect(await confirm(cookie, order.id)).toMatchObject({ status: 409, body: { code: "CUSTOMER_IDENTITY_AMBIGUOUS" } });
    const other = await createCustomer(database, { name: "Eero Salo", mobile: "+358405550000" });
    // Only those two can be chosen.
    expect(await answer(cookie, order.id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: other.id, version: 1 } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    // Sharing is no answer to this question.
    expect(await answer(cookie, order.id, { expectedVersion: 1, answer: { answer: "SHARED", customerId: anna.id, version: 1 } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    expect(await secondNamesOf(database, SHOP, anna.id)).toEqual([]);
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: anna.id, version: 1 } })).status).toBe(200);
    expect((await saved(order.id)).customerId).toBe(anna.id);
    expect((await confirm(cookie, order.id, 2)).status).toBe(200);
  });

  it("chooses one of two customers with the number", async () => {
    await database.insert(customers).values(["one", "two"].map((id) => ({ id, shopId: SHOP, name: `Person ${id}`, mobile: MATTI_NUMBER, createdAt: NOW, updatedAt: NOW })));
    const order = await website({ customerName: "Person one", mobile: MATTI_NUMBER });
    expect(await review()).toMatchObject({ reason: "AMBIGUOUS_IDENTIFIERS", candidateIdsJson: '["one","two"]' });
    expect(await asks(order.id)).toMatchObject({ kind: "CHOOSE", field: "mobile", customers: [{ id: "one" }, { id: "two" }] });
    const { cookie } = await signIn();
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: "two", version: 1 } })).status).toBe(200);
    expect((await saved(order.id)).customerId).toBe("two");
  });

  it("says yes or no to the same Facebook name, which two people can have", async () => {
    const owner = await createCustomer(database, { name: "Liisa Laine", facebookProfile: "Liisa Laine" });
    const { cookie } = await signIn();
    const same = await website({ customerName: "Liisa Laine", facebookProfile: "Liisa Laine" });
    expect(await asks(same.id)).toMatchObject({ kind: "SAME_NAME", customers: [{ id: owner.id }] });
    expect(await answer(cookie, same.id, { expectedVersion: 1, answer: { answer: "NEW_CUSTOMER", customerIds: [] } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    expect((await answer(cookie, same.id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: owner.id, version: 1 } })).status).toBe(200);
    expect((await saved(same.id)).customerId).toBe(owner.id);
    const other = await website({ customerName: "Liisa Laine", facebookProfile: "Liisa Laine" });
    expect((await answer(cookie, other.id, { expectedVersion: 1, answer: { answer: "NEW_CUSTOMER", customerIds: [owner.id] } })).status).toBe(200);
    expect((await saved(other.id)).customerId).not.toBe(owner.id);
  });
});

describe("while the order waits", () => {
  it("refuses to confirm it, and lets it be cancelled", async () => {
    await matti();
    const order = await website(sari);
    const { cookie } = await signIn();
    const response = await statusRoute(new Request("http://localhost", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ status: "CONFIRMED", expectedVersion: 1, contactChannel: "PHONE" }) }), { params: Promise.resolve({ id: order.id }) });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CUSTOMER_IDENTITY_AMBIGUOUS" });
    const late = give("NEW_OWNER", await asks(order.id));
    await transitionOrder(database, { actor: "boss", orderId: order.id, expectedVersion: 1, status: "CUSTOMER_DECLINED", reason: "Changed their mind" });
    expect(await answer(cookie, order.id, { expectedVersion: 2, answer: late })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await database.select().from(customers)).toMatchObject([{ mobile: MATTI_NUMBER }]);
    expect((await database.query.availability.findFirst())?.reservedMl).toBe(0);
    expect((await read(order.id)).whoOrders).toBeUndefined();
  });

  it("asks what is true now after somebody corrects the order", async () => {
    const owner = await matti();
    const [fits, isNew] = [await website(sari), await website(sari)];
    const { cookie } = await signIn();
    await updateManagerOrder(database, { orderId: fits.id, expectedVersion: 1, actor: "boss", customerName: "Matti Virtanen" });
    expect(await asks(fits.id)).toMatchObject({ kind: "FITS", customer: { id: owner.id } });
    expect((await answer(cookie, fits.id, { expectedVersion: 2, answer: give("CUSTOMER", await asks(fits.id)) })).status).toBe(200);
    expect((await saved(fits.id)).customerId).toBe(owner.id);
    await updateManagerOrder(database, { orderId: isNew.id, expectedVersion: 1, actor: "boss", mobile: OTHER_NUMBER });
    expect(await asks(isNew.id)).toEqual({ kind: "NEW" });
    expect((await answer(cookie, isNew.id, { expectedVersion: 2, answer: { answer: "NEW_CUSTOMER", customerIds: [] } })).status).toBe(200);
    expect(await profile((await saved(isNew.id)).customerId!)).toMatchObject({ name: "Sari Virtanen", mobile: OTHER_NUMBER });
  });

  it("asks the new question about an order that waited from before", async () => {
    const owner = await matti();
    const order = await website(sari);
    await database.update(orderCustomerIdentityReviews).set({ reason: "AMBIGUOUS_IDENTIFIERS", candidateIdsJson: "[]" });
    expect(await asks(order.id)).toMatchObject({ kind: "OWNER", customer: { id: owner.id } });
  });

  it("asks again when the customer changed since the question", async () => {
    const owner = await matti();
    const order = await website(sari);
    const { cookie } = await signIn();
    const old = give("NEW_OWNER", await asks(order.id));
    await updateCustomer(database, owner.id, { city: "Pori", expectedVersion: 1 });
    const refused = await answer(cookie, order.id, { expectedVersion: 1, answer: old });
    expect(refused).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN" } });
    expect(await profile(owner.id)).toMatchObject({ mobile: MATTI_NUMBER });
    expect((await saved(order.id)).customerId).toBeNull();
  });

  it("tells the second of two people that it is already answered", async () => {
    await matti();
    const order = await website(sari);
    const { cookie } = await signIn();
    const question = await asks(order.id);
    const results = await Promise.all((["CUSTOMER", "NEW_OWNER"] as const).map((kind) => answer(cookie, order.id, { expectedVersion: 1, answer: give(kind, question) })));
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(results.find(({ status }) => status === 409)!.body).toMatchObject({ code: "IDENTITY_REVIEW_NOT_PENDING" });
    expect(await database.select().from(auditEntries).where(eq(auditEntries.action, "order.customer_identity_resolved"))).toHaveLength(1);
  });

  it("undoes everything when the last step fails", async () => {
    const owner = await matti();
    const order = await website(sari);
    const { cookie } = await signIn();
    const question = await asks(order.id);
    await database.run("CREATE TRIGGER no_audit BEFORE INSERT ON audit_entries WHEN NEW.action = 'order.customer_identity_resolved' BEGIN SELECT RAISE(ABORT, 'no'); END");
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("NEW_OWNER", question) })).status).toBe(500);
    expect(await profile(owner.id)).toMatchObject({ mobile: MATTI_NUMBER, version: 1 });
    expect(await database.select().from(customers)).toHaveLength(1);
    expect(await review()).toMatchObject({ status: "PENDING" });
  });
});

describe("who may answer", () => {
  it("needs a sign-in, the right to confirm, a real answer and the newest order", async () => {
    await matti();
    const order = await website(sari);
    const question = await asks(order.id);
    const body = { expectedVersion: 1, answer: give("CUSTOMER", question) };
    expect((await answer(null, order.id, body)).status).toBe(401);
    expect((await answer((await signIn("STAFF", { "orders.transition": false })).cookie, order.id, body)).status).toBe(403);
    const { cookie } = await signIn();
    for (const wrong of [{}, { ...body, expectedVersion: 0 }, { expectedVersion: 1, answer: { answer: "MAYBE" } }, { expectedVersion: 1, answer: { answer: "SHARED", customerId: "" } }]) expect((await answer(cookie, order.id, wrong)).status).toBe(422);
    expect(await answer(cookie, order.id, { ...body, expectedVersion: 9 })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect((await saved(order.id)).customerId).toBeNull();
  });

  it("needs customers.write for the answers that change Matti", async () => {
    const owner = await matti();
    const order = await website(sari);
    const question = await asks(order.id);
    const { cookie } = await signIn("STAFF", { "customers.write": false });
    for (const kind of ["SHARED", "NEW_OWNER"] as const) expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give(kind, question) })).status).toBe(403);
    expect(await profile(owner.id)).toMatchObject({ mobile: MATTI_NUMBER, version: 1 });
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("CUSTOMER", question) })).status).toBe(200);
  });

  it("hides the saved contact details from people who may not read customers", async () => {
    const owner = await createCustomer(database, { name: "Liisa Laine", mobile: OTHER_NUMBER, facebookProfile: "Liisa Laine" });
    const order = await website({ customerName: "Liisa Laine", facebookProfile: "Liisa Laine" });
    const wrong = { expectedVersion: 1, answer: { answer: "NEW_CUSTOMER", customerIds: [] } };
    for (const [canRead, shows] of [[false, null], [true, OTHER_NUMBER]] as const) {
      const { cookie } = await signIn("STAFF", { "customers.read": canRead });
      const page = await (await getOrder(new Request(`http://localhost/api/admin/orders/${order.id}`, { headers: { cookie } }), { params: Promise.resolve({ id: order.id }) })).json();
      const refused = await answer(cookie, order.id, wrong);
      const question = { kind: "SAME_NAME", customers: [{ id: owner.id, saved: shows }] };
      expect(page.data.whoOrders).toMatchObject(question);
      expect(refused).toMatchObject({ status: 409, body: { detail: { question } } });
      if (!canRead) for (const answered of [page, refused.body]) expect(JSON.stringify(answered)).not.toContain(OTHER_NUMBER);
    }
  });

  it("shows the question only to people who may confirm, and “Saved under” only to people who may read customers", async () => {
    await matti();
    const order = await website(sari);
    const show = async (cookie: string) => (await (await getOrder(new Request(`http://localhost/api/admin/orders/${order.id}`, { headers: { cookie } }), { params: Promise.resolve({ id: order.id }) })).json()).data;
    const looks = await show((await signIn("STAFF", { "orders.transition": false })).cookie);
    expect(looks.identityReview).toMatchObject({ reason: "ANOTHER_NAME" });
    expect(looks.whoOrders).toBeUndefined();
    const { cookie } = await signIn("STAFF", { "customers.read": false });
    const { whoOrders } = await show(cookie);
    expect(whoOrders).toMatchObject({ kind: "OWNER" });
    expect((await answer(cookie, order.id, { expectedVersion: 1, answer: give("CUSTOMER", whoOrders) })).status).toBe(200);
    expect((await show(cookie)).savedUnder).toBeUndefined();
    expect((await show((await signIn()).cookie)).savedUnder).toBe("Matti Virtanen");
  });
});
