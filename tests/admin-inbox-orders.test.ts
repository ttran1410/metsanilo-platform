import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as CUSTOMER } from "@/app/api/admin/customers/[id]/route";
import { DELETE as UNLINK, GET as TO_LINK, POST as LINK } from "@/app/api/admin/inbox/conversations/[id]/orders/route";
import { GET as CONVERSATION } from "@/app/api/admin/inbox/conversations/[id]/route";
import { PUT as MOVE } from "@/app/api/admin/orders/[id]/customer/route";
import { GET as ORDER } from "@/app/api/admin/orders/[id]/route";
import { POST as CREATE } from "@/app/api/admin/orders/external/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, channelContacts, conversationOrders, conversations, customers, messages, orders, packages, products, shops } from "@/db/schema";
import { createCustomer } from "@/domain/customers";
import { answerWhoIsWriting } from "@/domain/inbox/contacts";
import { receiveCustomerMessage } from "@/domain/inbox/conversations";
import { orderStart } from "@/domain/inbox/order-start";
import { resetEnvForTests } from "@/lib/env";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";

/** Orders in a conversation (#1204). Made-up people and numbers. */

const directory = mkdtempSync(join(tmpdir(), "metsanilo-inbox-orders-test-"));
const password = "Disposable-test-password-349!";
const DAY = "2099-08-13";
/** Each lacks one right. */
const without = { noReply: "inbox.reply", noOrders: "orders.read", noInbox: "inbox.read", noCustomers: "customers.read" } as const;
type Person = "admin" | keyof typeof without;
const cookies = {} as Record<Person, string>;
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let count = 0;

function useShop(shopId: string) {
  process.env.SHOP_ID = shopId;
  resetEnvForTests();
}
beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  useShop("shop-main");
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "Tori", pickupNameEn: "Market", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  for (const shopId of ["shop-main", "shop-other"]) {
    await database.insert(products).values({ id: `blue-${shopId}`, shopId, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2099-08-01", availableThrough: "2099-08-31", active: true, showOnHomepage: true, showOnReserve: true });
    await database.insert(packages).values({ id: `five-${shopId}`, shopId, productId: `blue-${shopId}`, labelFi: "5 litraa", labelEn: "5 litres", volumeMl: 5000, priceCents: 4500, active: true, isDefault: true });
  }
  await database.insert(availability).values({ id: "day", shopId: "shop-main", productId: "blue-shop-main", businessDate: DAY, capacityMl: 100_000, cutoffOverride: "OPEN", updatedAt: "2026-01-01T00:00:00.000Z" });
  for (const id of ["admin", "noReply", "noOrders", "noInbox", "noCustomers"] as const) {
    cookies[id] = (await provisionAuthenticatedTestUser(database, { id, shopId: "shop-main", role: id === "admin" ? "ADMIN" : "STAFF", email: `${id.toLowerCase()}@example.test`, password })).headers.get("cookie")!;
    if (id === "admin") continue;
    await setTestPermission(database, { userId: id, permission: without[id], granted: false });
    cookies[id] = (await authenticatedTestRequest(database, `${id.toLowerCase()}@example.test`, password)).headers.get("cookie")!;
  }
});
afterEach(() => { vi.restoreAllMocks(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => { resetEnvForTests(); rmSync(directory, { recursive: true, force: true }); });

type Handler = (request: Request, extra: { params: Promise<{ id: string }> }) => Promise<Response>;
async function call(handler: Handler, method: string, id: string, who: Person | "", body?: unknown) {
  const response = await handler(new Request(`http://localhost/api/admin/${id}`, { method, headers: { cookie: who ? cookies[who] : "", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}
const write = async (name?: string, phone?: string) => (await receiveCustomerMessage(database, { visitorKey: `visitor-key-number-${++count}-0123456789`, body: "Onko mustikoita?", idempotencyKey: `key-${++count}`, provider: "FAKE", name, phone })).conversationId;
const create = (values: object = {}, who: Person = "admin") => call(CREATE as Handler, "POST", "", who, {
  productId: "blue-shop-main", packageId: "five-shop-main", quantity: 1, fulfillmentDate: DAY, fulfillmentMethod: "PICKUP", customerName: "Aino Esimerkki", mobile: "040 555 0101", status: "NEW", source: "WEBSITE", idempotencyKey: `order-${++count}`, ...values,
});
const contactOf = async (id: string) => (await database.select({ contact: channelContacts }).from(conversations).innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId)).where(eq(conversations.id, id)))[0].contact;
const links = () => database.select({ conversationId: conversationOrders.conversationId, orderId: conversationOrders.orderId, linkedBy: conversationOrders.linkedBy }).from(conversationOrders);
const inboxAudit = async () => (await database.select().from(auditEntries).where(eq(auditEntries.entityType, "conversation"))).map(({ action, actor, entityId, detailsJson }) => ({ action, actor, entityId, details: JSON.parse(detailsJson!) }));
const reserved = async () => (await database.select({ reservedMl: availability.reservedMl }).from(availability))[0].reservedMl;
const shown = async (id: string, who: Person = "admin") => (await call(CONVERSATION, "GET", id, who)).body.data;
const boss = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };

describe("a new order from a conversation", () => {
  it("is saved with its link, once for a repeated request, and gives the conversation its customer", async () => {
    const id = await write();
    const order = { conversationId: id, idempotencyKey: "one-order" };
    const made = await create(order);
    expect(made.status).toBe(201);
    expect((await create(order)).body.data.id).toBe(made.body.data.id);
    const { id: orderId, customerId } = made.body.data;
    expect(await database.$count(orders)).toBe(1);
    expect(await reserved()).toBe(5000);
    expect(await links()).toEqual([{ conversationId: id, orderId, linkedBy: "admin" }]);
    const contact = await contactOf(id);
    expect(contact).toMatchObject({ customerId, linkStatus: "LINKED", linkedBy: "admin" });
    expect(await inboxAudit()).toEqual([
      { action: "conversation.order_linked", actor: "admin", entityId: id, details: { orderId } },
      { action: "conversation.customer_linked", actor: "admin", entityId: id, details: { contactId: contact.id, customerId, orderId } },
    ]);
    expect(await shown(id)).toMatchObject({ linkedOrders: [{ id: orderId, productName: "Bilberry", volumeMl: 5000 }], customerLink: { checked: true } });
  });

  it("never replaces the customer the conversation has, or says that somebody checked them", async () => {
    const id = await write("Kaisa Esimerkki", "040 555 0102");
    const before = await contactOf(id);
    expect((await create({ conversationId: id })).status).toBe(201);
    expect(await contactOf(id)).toEqual(before);
    expect((await links()).length).toBe(1);
  });

  it("saves no order, customer or litres when it cannot be linked", async () => {
    useShop("shop-other");
    const elsewhere = await write("Muu Kauppa", "040 555 0199");
    useShop("shop-main");
    const people = await database.$count(customers);
    for (const conversationId of ["missing", elsewhere]) expect((await create({ conversationId })).status, conversationId).toBe(404);
    expect([await database.$count(orders), await database.$count(customers), await reserved(), await links()]).toEqual([0, people, 0, []]);
    expect((await create({ conversationId: await write() }, "noReply")).status).toBe(403);
    expect(await database.$count(orders)).toBe(0);
  });

  it("stays linked, and the conversation keeps its customer, when the order moves to another customer (#1178)", async () => {
    const id = await write();
    const { id: orderId, version } = (await create({ conversationId: id })).body.data;
    const before = [await links(), await contactOf(id)];
    const other = await createCustomer(database, { name: "Pekka Esimerkki", mobile: "+358405550103" });
    expect((await call(MOVE, "PUT", orderId, "admin", { expectedVersion: version, customerId: other.id, writeDetails: true })).status).toBe(200);
    expect([await links(), await contactOf(id)]).toEqual(before);
  });
});

describe("what a new order starts with", () => {
  const start = (id: string, canReadCustomers = true) => orderStart(database, boss, id, canReadCustomers);
  it("is the saved customer when the name fits or somebody checked, and what the visitor typed otherwise", async () => {
    const liisa = await createCustomer(database, { name: "Liisa Koski", mobile: "+358405550111" });
    expect(await start(await write("Liisa", "040 555 0111"))).toMatchObject({ customerId: liisa.id, name: "Liisa Koski", greeting: "Liisa", canAnswer: true });

    const id = await write("Pekka Niemi", "040 555 0111");
    expect(await start(id)).toMatchObject({ customerId: null, title: "Pekka Niemi", name: "Pekka Niemi", phone: "+358405550111", greeting: "Pekka" });
    const contact = await contactOf(id);
    await answerWhoIsWriting(database, boss, id, { expectedVersion: contact.version, answer: { answer: "SHARED", customerId: liisa.id, version: 1 }, canWriteCustomers: true });
    // Pekka orders on Liisa's number, in his own name.
    expect(await start(id)).toMatchObject({ customerId: liisa.id, name: "Pekka Niemi" });
    expect(await start(id, false)).toMatchObject({ customerId: null, name: "Pekka Niemi", greeting: "Pekka" });
  });

  it("greets nobody by name when the visitor gave none", async () => {
    expect(await start(await write())).toMatchObject({ title: null, customerId: null, name: "", phone: "", greeting: "" });
  });
});

describe("linking an order that exists", () => {
  const order = async (values: object = {}) => (await create(values)).body.data as { id: string; publicReference: string; customerId: string };

  it("needs a session, inbox.reply and orders.read, before it looks at the conversation", async () => {
    const id = await write();
    const { id: orderId } = await order();
    for (const target of [id, "missing"]) for (const [handler, method, body] of [[TO_LINK, "GET", undefined], [LINK, "POST", { orderId }], [UNLINK, "DELETE", { orderId }]] as const) {
      expect((await call(handler, method, target, "", body)).status, `${method} without a session`).toBe(401);
      expect((await call(handler, method, target, "noReply", body)).status, `${method} without inbox.reply`).toBe(403);
      expect((await call(handler, method, target, "noOrders", body)).status, `${method} without orders.read`).toBe(403);
    }
    expect(await links()).toEqual([]);
    expect(await shown(id, "noOrders")).not.toHaveProperty("linkedOrders");
  });

  it("offers the orders with the visitor's number, links by ID or number once, and unlinks", async () => {
    const id = await write("Aino Esimerkki", "040 555 0101");
    const [one, two] = [await order(), await order()];
    await order({ customerName: "Pekka Esimerkki", mobile: "040 555 0103" });
    const offered = async () => (await call(TO_LINK, "GET", id, "admin")).body.data.map((item: { id: string }) => item.id).toSorted();
    expect(await offered()).toEqual([one.id, two.id].toSorted());

    const before = await database.select().from(orders);
    expect(await call(LINK, "POST", id, "admin", { orderId: one.id })).toMatchObject({ status: 200, body: { data: { id: one.id } } });
    expect((await call(LINK, "POST", id, "admin", { publicReference: ` ${one.publicReference.toLowerCase()} ` })).status).toBe(200);
    expect(await offered()).toEqual([two.id]);
    expect(await links()).toEqual([{ conversationId: id, orderId: one.id, linkedBy: "admin" }]);
    expect(await database.select().from(orders)).toEqual(before);

    for (let press = 0; press < 2; press++) expect((await call(UNLINK, "DELETE", id, "admin", { orderId: one.id })).status).toBe(200);
    expect(await links()).toEqual([]);
    expect(await inboxAudit()).toEqual(["conversation.order_linked", "conversation.order_unlinked"].map((action) => ({ action, actor: "admin", entityId: id, details: { orderId: one.id } })));
  });

  it("shows nothing found through the saved customer or the number without customers.read, only what staff linked", async () => {
    const id = await write("Aino Esimerkki", "040 555 0101");
    const [linked, open] = [await order(), await order()];
    await call(LINK, "POST", id, "admin", { orderId: linked.id });
    expect((await shown(id)).openOrders.map((one: { id: string }) => one.id).toSorted()).toEqual([linked.id, open.id].toSorted());
    const seen = await shown(id, "noCustomers");
    expect(seen).not.toHaveProperty("openOrders");
    expect(seen.linkedOrders).toMatchObject([{ id: linked.id }]);
    expect(await call(TO_LINK, "GET", id, "noCustomers")).toMatchObject({ status: 200, body: { data: [] } });
    // The answer is the same whether or not the order fits the visitor.
    const stranger = await order({ customerName: "Pekka Esimerkki", mobile: "040 555 0103" });
    for (const { id: orderId, publicReference } of [open, stranger]) {
      const { status, body } = await call(LINK, "POST", id, "noCustomers", { publicReference });
      expect({ status, data: body.data }).toEqual({ status: 200, data: { id: orderId, publicReference } });
    }
  });

  it("refuses bad input, an unknown number, and anything of another shop", async () => {
    const id = await write();
    const { id: orderId, publicReference } = await order();
    await database.update(orders).set({ shopId: "shop-other" }).where(eq(orders.id, orderId));
    for (const body of [{}, { orderId: "" }, { publicReference: " " }, { orderId, publicReference }]) expect((await call(LINK, "POST", id, "admin", body)).status, JSON.stringify(body)).toBe(422);
    for (const body of [{ publicReference: "R-NOBODY" }, { publicReference }, { orderId }]) expect(await call(LINK, "POST", id, "admin", body)).toMatchObject({ status: 422, body: { fieldErrors: { publicReference: "NOT_FOUND" } } });
    useShop("shop-other");
    const elsewhere = await write();
    useShop("shop-main");
    const mine = await order();
    expect((await call(TO_LINK, "GET", elsewhere, "admin")).status).toBe(404);
    expect((await call(LINK, "POST", elsewhere, "admin", { orderId: mine.id })).status).toBe(404);
    expect((await call(UNLINK, "DELETE", elsewhere, "admin", { orderId: mine.id })).status).toBe(404);
    expect(await links()).toEqual([]);
  });
});

describe("the conversation on the order and the customer", () => {
  it("shows with inbox.read only, and not after its messages are too old to keep", async () => {
    const id = await write("Aino Esimerkki", "040 555 0101");
    const { id: orderId, customerId } = (await create({ conversationId: id })).body.data;
    const alone = (await create()).body.data.id;
    const { lastMessageAt } = (await database.select().from(conversations))[0];
    expect((await call(ORDER, "GET", orderId, "admin")).body.data.conversations).toEqual([{ id, lastMessageAt }]);
    expect((await call(CUSTOMER, "GET", customerId, "admin")).body.data.conversations).toEqual([{ id, lastMessageAt }]);
    expect((await call(ORDER, "GET", alone, "admin")).body.data.conversations).toEqual([]);
    for (const [handler, target] of [[ORDER, orderId], [CUSTOMER, customerId]] as const) {
      const { status, body } = await call(handler, "GET", target, "noInbox");
      expect(status).toBe(200);
      expect(body.data).not.toHaveProperty("conversations");
      expect(JSON.stringify(body)).not.toContain(id);
    }
    const old = "2020-01-01T10:00:00.000Z";
    await database.update(messages).set({ createdAt: old });
    await database.update(conversations).set({ lastMessageAt: old });
    expect((await call(ORDER, "GET", orderId, "admin")).body.data.conversations).toEqual([]);
    expect((await call(CUSTOMER, "GET", customerId, "admin")).body.data.conversations).toEqual([]);
  });
});
