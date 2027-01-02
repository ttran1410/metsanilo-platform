import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as CUSTOMER_IDENTITY } from "@/app/api/admin/customers/[id]/identity/route";
import { GET as CUSTOMER, PATCH as CHANGE_CUSTOMER, POST as ERASE_CUSTOMER } from "@/app/api/admin/customers/[id]/route";
import { GET as CUSTOMERS } from "@/app/api/admin/customers/route";
import { POST as ANSWER } from "@/app/api/admin/orders/[id]/customer-identity/route";
import { PUT as ORDER_CUSTOMER } from "@/app/api/admin/orders/[id]/customer/route";
import { POST as PAYMENT } from "@/app/api/admin/orders/[id]/payment/route";
import { GET as ORDER, PATCH as EDIT_ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as ORDER_STATUS } from "@/app/api/admin/orders/[id]/status/route";
import { POST as WEB_ORDER } from "@/app/api/public/orders/route";
import { POST as WEB_REVIEW } from "@/app/api/public/reviews/route";
import { POST as JOIN } from "@/app/api/public/waiting-list/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { availability, conversations, customers, messages, orderLinks, orderPayments, orders, packages, products, reviews, shops, userPermissions, waitingListEntries } from "@/db/schema";
import { createCustomer } from "@/domain/customers";
import { receiveCustomerMessage } from "@/domain/inbox/conversations";
import type { WaitingQuestion } from "@/domain/order-customer-identity-review";
import { resetEnvForTests } from "@/lib/env";
import type { Role } from "@/lib/permissions";
import { provisionAuthenticatedTestUser } from "./auth-fixture";

// The unclear customer workflow as the owner approved it (#1472), through the same requests as the shop and the admin.
// Today is Monday 5 July 2027. Pekka is the saved customer, and Liisa orders with his number. All people are made up.
const SHOP = "shop-main";
const TODAY = "2027-07-05";
const TOMORROW = "2027-07-06";
const PEKKAS_NUMBER = "+358405550101";
const OTHER_NUMBER = "+358405550102";
const liisa = { customerName: "Liisa Laine", mobile: PEKKAS_NUMBER };
const pekkaHimself = { customerName: "Pekka Laine", mobile: PEKKAS_NUMBER };
const directory = mkdtempSync(join(tmpdir(), "metsanilo-customer-examples-"));
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let visitor = 0;
let admin = "";

const answer = async (response: Response) => { const body = await response.json(); return { status: response.status, code: body.code, data: body.data }; };
const request = (path: string, method: string, body?: object, cookie = admin) => new Request(`http://localhost/api/${path}`, {
  method, headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost", "x-forwarded-for": `198.51.100.${++visitor % 250}`, ...(cookie && { cookie }) }, ...(body && { body: JSON.stringify(body) }),
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });
async function signIn(role: Role, refused: string[] = []) {
  const id = `person-${++visitor}`;
  const cookie = (await provisionAuthenticatedTestUser(database, { shopId: SHOP, email: `${id}@example.com`, password: "Valid!pass123", role, id })).headers.get("cookie")!;
  for (const permission of refused) await database.insert(userPermissions).values({ id: `${id}-${permission}`, shopId: SHOP, userId: id, permission, granted: false, updatedAt: new Date().toISOString() });
  return cookie;
}

type Who = { customerName: string; mobile?: string; email?: string; marketingConsent?: boolean };
const orderRow = async (id: string) => (await database.query.orders.findFirst({ where: eq(orders.id, id) }))!;
const customerRow = async (id: string) => (await database.query.customers.findFirst({ where: eq(customers.id, id) }))!;
const reservedMl = async (date = TODAY) => (await database.select().from(availability)).find(({ businessDate }) => businessDate === date)!.reservedMl;
/** An order from the website, as it was saved. */
async function website(who: Who) {
  const { status, data } = await answer(await WEB_ORDER(request("public/orders", "POST", { idempotencyKey: crypto.randomUUID(), locale: "en", productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TODAY, fulfillmentMethod: "PICKUP", ...who }, "")));
  expect(status).toBe(201);
  return (await database.query.orders.findFirst({ where: eq(orders.publicReference, data.publicReference) }))!;
}
const pekka = () => createCustomer(database, { name: "Pekka Laine", mobile: PEKKAS_NUMBER, email: "pekka@example.com" });

const move = async (id: string, status: string, more: object = {}) => answer(await ORDER_STATUS(request(`admin/orders/${id}/status`, "POST", { status, expectedVersion: (await orderRow(id)).version, ...more }), params(id)));
const confirm = (id: string) => move(id, "CONFIRMED", { contactChannel: "PHONE" });
const edit = async (id: string, body: object) => answer(await EDIT_ORDER(request(`admin/orders/${id}`, "PATCH", { expectedVersion: (await orderRow(id)).version, ...body }), params(id)));
/** Paid in cash and picked up. */
async function handOver(id: string) {
  expect((await confirm(id)).status).toBe(200);
  expect(await answer(await PAYMENT(request(`admin/orders/${id}/payment`, "POST", { idempotencyKey: crypto.randomUUID(), amountCents: 3500, method: "CASH" }), params(id)))).toMatchObject({ status: 201 });
  for (const status of ["PICKING", "READY", "PICKED_UP"]) expect((await move(id, status)).status, status).toBe(200);
}
/** The question on the order's page: "Who is ordering?". */
const asked = async (id: string): Promise<WaitingQuestion | undefined> => (await answer(await ORDER(request(`admin/orders/${id}`, "GET"), params(id)))).data.whoOrders;
const give = async (id: string, body: object, cookie = admin, expectedVersion?: number) => answer(await ANSWER(request(`admin/orders/${id}/customer-identity`, "POST", { expectedVersion: expectedVersion ?? (await orderRow(id)).version, answer: body }, cookie), params(id)));
/** "It is Pekka", "they share the number" or "new owner of the number". */
const aboutPekka = async (kind: "CUSTOMER" | "SHARED" | "NEW_OWNER", customerId: string) => ({ answer: kind, customerId, version: (await customerRow(customerId)).version });

const profileOf = async (id: string) => (await answer(await CUSTOMER(request(`admin/customers/${id}`, "GET"), params(id)))).data;
const duplicates = async () => (await answer(await CUSTOMERS(request("admin/customers?view=duplicates", "GET")))).data.items.map(({ name }: { name: string }) => name).sort();
const erase = async (id: string) => answer(await ERASE_CUSTOMER(request(`admin/customers/${id}`, "POST"), params(id)));
/** From the private link of the order, as the customer does after the handover. */
async function writeReview(orderId: string, displayName: string) {
  const { token } = (await database.query.orderLinks.findFirst({ where: eq(orderLinks.orderId, orderId) }))!;
  expect((await answer(await WEB_REVIEW(request("public/reviews", "POST", { displayName, rating: 5, reviewText: "Very good bilberries", linkToken: token, publicationAcknowledgement: true, locale: "en" }, "")))).status).toBe(201);
}

beforeEach(async () => {
  // Before the sign-in below, so that stays valid.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${TODAY}T06:00:00Z`) });
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  Object.assign(process.env, { TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetEnvForTests();
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, waitingListVisible: true, orderPageVisible: true, pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "Ohje", pickupInstructionsEn: "Info", pickupTime: "20:00" });
  await database.insert(products).values({ id: "bilberry", shopId: SHOP, code: "bilberry", slug: "bilberry", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2027-07-01", availableThrough: "2027-08-31" });
  await database.insert(packages).values({ id: "bilberry-5", shopId: SHOP, productId: "bilberry", labelFi: "5 l", labelEn: "5 l", volumeMl: 5000, priceCents: 3500 });
  await database.insert(availability).values([TODAY, TOMORROW].map((businessDate) => ({ id: businessDate, shopId: SHOP, productId: "bilberry", businessDate, capacityMl: 40_000, cutoffOverride: "OPEN" as const, updatedAt: new Date().toISOString() })));
  admin = await signIn("ADMIN");
});
afterEach(() => { closeDatabase(); vi.useRealTimers(); });
afterAll(() => {
  resetEnvForTests();
  rmSync(directory, { recursive: true, force: true });
});

describe("who is ordering (#1472)", () => {
  it("[CUS-01] Nobody has the phone or email: the order makes a new customer, even if somebody has the same name", async () => {
    const saved = await pekka();
    const order = await website({ customerName: "Pekka Laine", mobile: OTHER_NUMBER, email: "another.pekka@example.com" });
    expect(order.customerId).toBeTruthy();
    expect(order.customerId).not.toBe(saved.id);
    expect(await customerRow(order.customerId!)).toMatchObject({ name: "Pekka Laine", mobile: OTHER_NUMBER, email: "another.pekka@example.com" });
    expect(await asked(order.id)).toBeUndefined();
  });

  it("[CUS-02] The phone and name fit a saved customer: the order goes to them at once. A new email stays on the order only", async () => {
    const saved = await pekka();
    const before = await customerRow(saved.id);
    const order = await website({ ...pekkaHimself, email: "new@example.com" });
    expect(order).toMatchObject({ customerId: saved.id, email: "new@example.com" });
    expect(await customerRow(saved.id)).toEqual(before);
    expect((await confirm(order.id)).status).toBe(200);
    // Also for a customer without an email.
    const aino = await createCustomer(database, { name: "Aino Salo", mobile: OTHER_NUMBER });
    expect(await website({ customerName: "Aino Salo", mobile: OTHER_NUMBER, email: "aino@example.com" })).toMatchObject({ customerId: aino.id, email: "aino@example.com" });
    expect((await customerRow(aino.id)).email).toBeNull();
  });

  it("[CUS-03] While staff don't know who is ordering, they can change, decline or cancel the order, but not confirm it", async () => {
    await pekka();
    const [changed, declined, cancelled] = [await website(liisa), await website(liisa), await website(liisa)];
    for (const { id } of [changed, declined, cancelled]) expect(await confirm(id)).toMatchObject({ status: 409, code: "CUSTOMER_IDENTITY_AMBIGUOUS" });
    expect(await reservedMl()).toBe(15_000);

    expect((await edit(changed.id, { fulfillmentDate: TOMORROW })).status).toBe(200);
    expect(await orderRow(changed.id)).toMatchObject({ status: "NEW", customerId: null, fulfillmentDate: TOMORROW });
    expect(await reservedMl(TOMORROW)).toBe(5000);
    expect(await confirm(changed.id)).toMatchObject({ status: 409, code: "CUSTOMER_IDENTITY_AMBIGUOUS" });

    expect((await move(declined.id, "CUSTOMER_DECLINED", { reason: "Changed her mind" })).status).toBe(200);
    expect((await move(cancelled.id, "CANCELLED", { reason: "No answer" })).status).toBe(200);
    expect(await reservedMl()).toBe(0);
  });

  it("[CUS-04] Staff answer \"It is Pekka\": the order goes to Pekka and keeps the name Liisa. The next order from Liisa asks again", async () => {
    const saved = await pekka();
    const order = await website(liisa);
    expect((await give(order.id, await aboutPekka("CUSTOMER", saved.id))).status).toBe(200);
    expect(await orderRow(order.id)).toMatchObject({ customerId: saved.id, customerName: "Liisa Laine" });
    expect((await confirm(order.id)).status).toBe(200);
    const next = await website(liisa);
    expect(next.customerId).toBeNull();
    expect(await asked(next.id)).toMatchObject({ kind: "OWNER", customer: { id: saved.id } });
  });

  it("[CUS-05] The number has a new owner: it moves to a new customer. The old customer keeps their old orders", async () => {
    const saved = await pekka();
    const old = await website(pekkaHimself);
    const order = await website(liisa);
    expect((await give(order.id, await aboutPekka("NEW_OWNER", saved.id))).status).toBe(200);
    const { customerId } = await orderRow(order.id);
    expect(customerId).not.toBe(saved.id);
    expect(await customerRow(customerId!)).toMatchObject({ name: "Liisa Laine", mobile: PEKKAS_NUMBER });
    expect(await customerRow(saved.id)).toMatchObject({ name: "Pekka Laine", mobile: null, email: "pekka@example.com" });
    expect((await orderRow(old.id)).customerId).toBe(saved.id);
    expect((await website(liisa)).customerId).toBe(customerId);
  });

  it("[CUS-06] Staff without the right to change customers can only choose answers that change no saved customer", async () => {
    const saved = await pekka();
    const order = await website(liisa);
    const before = await customerRow(saved.id);
    const staff = await signIn("STAFF", ["customers.write"]);
    for (const kind of ["SHARED", "NEW_OWNER"] as const) expect(await give(order.id, await aboutPekka(kind, saved.id), staff), kind).toMatchObject({ status: 403 });
    expect(await orderRow(order.id)).toMatchObject({ customerId: null, version: 1 });
    expect((await give(order.id, await aboutPekka("CUSTOMER", saved.id), staff)).status).toBe(200);
    expect((await orderRow(order.id)).customerId).toBe(saved.id);
    expect(await customerRow(saved.id)).toEqual(before);
    expect((await profileOf(saved.id)).customer.secondNames).toEqual([]);
  });

  it("[CUS-07] Two staff answer for the same order: the second answer is refused", async () => {
    const saved = await pekka();
    const order = await website(liisa);
    const [first, second] = [await signIn("STAFF"), await signIn("STAFF")];
    const late = await aboutPekka("NEW_OWNER", saved.id);
    expect((await give(order.id, await aboutPekka("CUSTOMER", saved.id), first)).status).toBe(200);
    // With the page as it was, and after reading the order again.
    for (const version of [1, 2]) expect(await give(order.id, late, second, version)).toMatchObject({ status: 409, code: "IDENTITY_REVIEW_NOT_PENDING" });
    expect((await orderRow(order.id)).customerId).toBe(saved.id);
    expect((await customerRow(saved.id)).mobile).toBe(PEKKAS_NUMBER);
  });

  it.each(["CUSTOMER", "SHARED", "NEW_OWNER", "NEW_CUSTOMER"] as const)("[CUS-11] A yes to offers on an unclear order is never saved, even after staff answer who is ordering: %s", async (kind) => {
    // A clear order does save it.
    const clear = await website({ customerName: "Aino Salo", mobile: "+358405550109", marketingConsent: true });
    const saved = await pekka();
    const order = await website({ ...liisa, marketingConsent: true });
    const agreed = async () => (await database.select().from(customers)).filter(({ marketingConsent }) => marketingConsent).map(({ id }) => id);
    expect(await agreed()).toEqual([clear.customerId]);
    // Nobody has the corrected number, so Liisa is new.
    if (kind === "NEW_CUSTOMER") expect((await edit(order.id, { mobile: OTHER_NUMBER })).status).toBe(200);
    expect((await give(order.id, kind === "NEW_CUSTOMER" ? { answer: kind, customerIds: [] } : await aboutPekka(kind, saved.id))).status).toBe(200);
    expect((await orderRow(order.id)).customerId).toBeTruthy();
    expect(await agreed()).toEqual([clear.customerId]);
  });
});

describe("saved customers (#1472)", () => {
  it("[CUS-08] One person is saved twice: staff join the two with a reason. Later orders with either number go to the joined customer", async () => {
    const kept = await pekka();
    const other = await createCustomer(database, { name: "Pekka Laine", mobile: OTHER_NUMBER });
    const old = await website({ customerName: "Pekka Laine", mobile: OTHER_NUMBER });
    const merge = async (more: object) => answer(await CHANGE_CUSTOMER(request(`admin/customers/${kept.id}`, "PATCH", { action: "merge", duplicateId: other.id, primaryVersion: kept.version, duplicateVersion: other.version, ...more }), params(kept.id)));
    expect((await merge({ reason: " " })).status).toBe(422);
    expect(await database.select().from(customers)).toHaveLength(2);
    expect((await merge({ reason: "The same person, he said on the phone" })).status).toBe(200);
    expect((await database.select().from(customers)).map(({ id }) => id)).toEqual([kept.id]);
    expect((await orderRow(old.id)).customerId).toBe(kept.id);
    for (const mobile of [PEKKAS_NUMBER, OTHER_NUMBER]) expect((await website({ customerName: "Pekka Laine", mobile })).customerId, mobile).toBe(kept.id);
  });

  it("[CUS-09] Two people share a number: staff choose \"Keep both\", and the shop stops suggesting to join them", async () => {
    const at = new Date().toISOString();
    await database.insert(customers).values(["Pekka Laine", "Liisa Laine"].map((name) => ({ id: name, shopId: SHOP, name, mobile: PEKKAS_NUMBER, createdAt: at, updatedAt: at })));
    expect(await duplicates()).toEqual(["Liisa Laine", "Pekka Laine"]);
    expect((await answer(await CUSTOMER_IDENTITY(request("admin/customers/x/identity", "POST", { action: "KEEP_SEPARATE", duplicateId: "Liisa Laine", reason: "Husband and wife" }), params("Pekka Laine")))).status).toBe(200);
    expect(await duplicates()).toEqual([]);
    for (const id of ["Pekka Laine", "Liisa Laine"]) expect((await profileOf(id)).identityConflicts, id).toEqual([]);
    expect(await database.select().from(customers)).toHaveLength(2);
  });

  it("[CUS-10] A customer's personal data cannot be erased while they have an open order", async () => {
    const saved = await pekka();
    const { id } = await website(pekkaHimself);
    const refused = async () => {
      expect(await erase(saved.id), (await orderRow(id)).status).toMatchObject({ status: 409, code: "CUSTOMER_HAS_OPEN_ORDERS" });
      expect(await customerRow(saved.id)).toMatchObject({ name: "Pekka Laine", mobile: PEKKAS_NUMBER });
    };
    await refused();
    expect((await confirm(id)).status).toBe(200);
    await refused();
    for (const status of ["PICKING", "READY"]) {
      expect((await move(id, status)).status).toBe(200);
      await refused();
    }
    expect((await move(id, "CANCELLED", { reason: "He can't come" })).status).toBe(200);
    expect((await erase(saved.id)).status).toBe(200);
    expect(JSON.stringify(await customerRow(saved.id))).not.toMatch(/Pekka|pekka|5550101/);
  });
});

describe("what a customer does to other features (#1472)", () => {
  it("[LNK-25] An order moves to another customer: its review moves too. Price, payment and litres stay", async () => {
    const saved = await pekka();
    const other = await createCustomer(database, { name: "Liisa Laine", mobile: OTHER_NUMBER });
    const { id } = await website(pekkaHimself);
    await handOver(id);
    await writeReview(id, "Pekka L.");
    expect(await database.select().from(reviews)).toMatchObject([{ orderId: id, customerId: saved.id }]);
    const before = await orderRow(id);
    const payments = await database.select().from(orderPayments);
    expect(payments).toMatchObject([{ amountCents: 3500 }]);

    const expectMovedTo = async (customerId: string, version: number) => {
      expect(await database.select().from(reviews)).toMatchObject([{ orderId: id, customerId }]);
      expect(await orderRow(id)).toEqual({ ...before, customerId, version, updatedAt: expect.any(String) });
      expect(await database.select().from(orderPayments)).toEqual(payments);
      expect(await reservedMl()).toBe(5000);
    };
    // With "Change customer", and back again in "Edit order".
    expect((await answer(await ORDER_CUSTOMER(request(`admin/orders/${id}/customer`, "PUT", { expectedVersion: before.version, customerId: other.id, writeDetails: false }), params(id)))).status).toBe(200);
    await expectMovedTo(other.id, before.version + 1);
    expect((await edit(id, { customerId: saved.id })).status).toBe(200);
    await expectMovedTo(saved.id, before.version + 2);
  });

  it("[LNK-26] Erasing a customer makes their reviews anonymous, and deletes their chats, waiting places and private order links. The orders stay", async () => {
    const saved = await pekka();
    const people = [{ ...pekkaHimself, chat: "Pekka asks about the day" }, { customerName: "Aino Salo", mobile: OTHER_NUMBER, chat: "Aino asks about the price" }];
    for (const { chat, ...who } of people) {
      const { id } = await website(who);
      await handOver(id);
      await writeReview(id, who.customerName);
      await receiveCustomerMessage(database, { provider: "FAKE", visitorKey: `visitor-of-${who.mobile}-0123456789`, body: chat, idempotencyKey: crypto.randomUUID(), now: new Date(), name: who.customerName, phone: who.mobile });
      // Nobody can wait for a day that has enough litres.
      await database.update(availability).set({ reservedMl: 40_000 }).where(eq(availability.businessDate, TOMORROW));
      expect((await answer(await JOIN(request("public/waiting-list", "POST", { idempotencyKey: crypto.randomUUID(), productId: "bilberry", packageId: "bilberry-5", quantity: 1, fulfillmentDate: TOMORROW, name: who.customerName, phone: who.mobile, language: "en" }, "")))).status).toBe(201);
    }
    const kept = await database.select().from(orders);
    const [his, hers] = ["Pekka Laine", "Aino Salo"].map((name) => kept.find(({ customerName }) => customerName === name)!);
    for (const table of [conversations, messages, waitingListEntries, orderLinks, reviews]) expect(await database.select().from(table)).toHaveLength(2);

    expect((await erase(saved.id)).status).toBe(200);
    // Aino's are still there, and only hers.
    expect((await database.select().from(messages)).map(({ body }) => body)).toEqual(["Aino asks about the price"]);
    expect(await database.select().from(conversations)).toHaveLength(1);
    expect((await database.select().from(waitingListEntries)).map(({ name }) => name)).toEqual(["Aino Salo"]);
    expect((await database.select().from(orderLinks)).map(({ orderId }) => orderId)).toEqual([hers.id]);
    const left = await database.select().from(reviews);
    expect(left.find(({ orderId }) => orderId === his.id)).toMatchObject({ isAnonymous: true, contact: null, rating: 5, originalText: "Very good bilberries" });
    expect(left.find(({ orderId }) => orderId === hers.id)).toMatchObject({ isAnonymous: false });
    expect(JSON.stringify(left.find(({ orderId }) => orderId === his.id))).not.toMatch(/Pekka|5550101/);
    expect(await database.select().from(orders)).toEqual(kept);
  });
});
