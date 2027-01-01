import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as startConversation } from "@/app/api/public/chat/conversations/route";
import { DELETE as endConversation } from "@/app/api/public/chat/conversation/route";
import { POST as orderRoute } from "@/app/api/public/chat/orders/route";
import { POST as questionRoute } from "@/app/api/public/chat/questions/route";
import { POST as websiteRoute } from "@/app/api/public/orders/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, channelContacts, chatDailyCounts, chatUnknownQuestions, conversationOrders, conversations, customerIdentityKeys, customers, messages, notifications, orderCustomerIdentityReviews, orderLinks, orders, packages, products, requestLimitKeys, requestLimits, shops, waitingListEntries } from "@/db/schema";
import { getAdminOrdersForExport } from "@/domain/admin-order-actions";
import * as conversationLinks from "@/domain/inbox/conversation-orders";
import { DEFAULT_ADMIN_ORDERS_SORT } from "@/lib/admin-orders-query";
import { resetEnvForTests } from "@/lib/env";

const SHOP = "shop-main";
/** Saturday 10 July 2027 in Finland, at noon. */
const NOW = "2027-07-10T09:00:00.000Z";
const TODAY = "2027-07-10", MONDAY = "2027-07-12", TUESDAY = "2027-07-13", WEDNESDAY = "2027-07-14";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-chat-orders-"));
let database: Database;
let closeDatabase: () => void;
let number = 0;

const use = (values: Record<string, string>) => { Object.assign(process.env, values); resetEnvForTests(); };
const keyOf = (value: number) => value.toString(16).padStart(64, "0");

type Sent = { key?: string; origin?: string; address?: string };
async function post(route: (request: Request) => Promise<Response>, body: object, { key, origin = "http://localhost", address = `198.51.100.${++number % 250}` }: Sent = {}, method = "POST") {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": address, host: "localhost", origin, ...(key && { cookie: `metsanilo-chat=${key}` }) };
  const response = await route(new Request("http://localhost/api/public/chat/x", { method, headers, ...(method === "POST" && { body: JSON.stringify(body) }) }));
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
}
/** What the summary in the chat shows. */
const shown = ({ packageId = "blue-10", quantity = 1 }: { packageId?: string; quantity?: number }) => ({ shownSubtotalCents: quantity * (packageId === "blue-10" ? 4700 : packageId === "blue-5" ? 2500 : 4500), shownVolumeMl: quantity * (packageId === "blue-10" ? 10_000 : 5_000) });
const order = (extra: { packageId?: string; quantity?: number; [field: string]: unknown } = {}) => ({ ...shown(extra), locale: "fi", productId: "blue", packageId: "blue-10", quantity: 1, fulfillmentDate: MONDAY, fulfillmentMethod: "PICKUP", customerName: "Aino Laine", mobile: "040 555 0110", idempotencyKey: `chat-order-key-${String(++number).padStart(6, "0")}`, ...extra });
const send = (body: object, sent?: Sent) => post(orderRoute, body, sent);
const saved = () => database.select().from(orders);
const reservedMl = async () => (await database.select().from(availability)).reduce((sum, day) => sum + day.reservedMl, 0);
const counted = async () => (await database.select().from(requestLimits)).filter(({ kind }) => kind === "chat_order").reduce((sum, { count }) => sum + count, 0);

/** A visitor who has written to staff. */
async function writer(phone = "040 555 0110") {
  const key = keyOf(++number);
  await post(startConversation, { visitorKey: key, idempotencyKey: `first-message-${String(number).padStart(6, "0")}`, message: "Hei!", name: "Aino Laine", phone, trail: [] });
  return key;
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, "test.db")}`;
  use({ TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values({ id: SHOP, slug: SHOP, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, contactPhone: "+358401234567", pickupNameFi: "Porin tori", pickupNameEn: "Market", pickupAddress: "Tori 1", pickupInstructionsFi: "", pickupInstructionsEn: "", pickupTime: "16:00" });
  const berry = (id: string, nameFi: string, nameEn: string, more = {}) => ({ id, shopId: SHOP, code: id, slug: id, nameFi, nameEn, availableFrom: "2027-07-01", availableThrough: "2027-07-31", ...more });
  await database.insert(products).values([berry("blue", "Mustikka", "Bilberry"), berry("rasp", "Vadelma", "Raspberry", { showOnReserve: false })]);
  const size = (id: string, productId: string, volumeMl: number, priceCents: number) => ({ id, shopId: SHOP, productId, labelFi: `${volumeMl / 1000} l`, labelEn: `${volumeMl / 1000} l`, volumeMl, priceCents });
  await database.insert(packages).values([size("blue-10", "blue", 10_000, 4700), size("blue-5", "blue", 5_000, 2500), size("rasp-5", "rasp", 5_000, 4500)]);
});
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.setSystemTime(new Date(NOW));
  await database.update(shops).set({ active: true, chatEnabled: true, chatStaffEnabled: true, chatOrdersEnabled: true, orderPageVisible: true, sameDayCutoffEnabled: false });
  for (const table of [orderLinks, orderCustomerIdentityReviews, conversationOrders, notifications, orders, availability, messages, conversations, channelContacts, customerIdentityKeys, customers, auditEntries, requestLimits, requestLimitKeys, chatDailyCounts, chatUnknownQuestions]) await database.delete(table);
  const day = (businessDate: string, capacityMl: number, more = {}) => ({ id: `blue-${businessDate}`, shopId: SHOP, productId: "blue", businessDate, capacityMl, reservedMl: 0, updatedAt: NOW, ...more });
  await database.insert(availability).values([day(TODAY, 50_000), day(MONDAY, 50_000), day(TUESDAY, 5_000), day(WEDNESDAY, 50_000, { acceptsOrders: false }), { ...day(MONDAY, 50_000), id: "rasp-monday", productId: "rasp" }]);
});
afterAll(() => {
  vi.useRealTimers();
  resetEnvForTests();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("the last button of an order in the chat (#1210)", () => {
  it("saves, holds, counts and keeps nothing before it", async () => {
    const asked = await post(questionRoute, { locale: "fi", question: "Haluaisin 10 litraa mustikkaa maanantaiksi" });
    expect(asked.body.data.order).toMatchObject({ step: "method", draft: { productId: "blue", volumeMl: 10_000, date: MONDAY } });
    const last = await post(questionRoute, { locale: "fi", draft: { ...asked.body.data.order.draft, method: "PICKUP" } });
    expect(last.body.data.order).toMatchObject({ step: "details", berry: { size: { packageId: "blue-10", quantity: 1, priceCents: 4700 } } });
    await post(questionRoute, { locale: "fi", question: "kyllä", draft: last.body.data.order.draft });
    await post(questionRoute, { locale: "fi", question: "maija virtanen", draft: last.body.data.order.draft });
    expect([await saved(), await reservedMl(), await database.select().from(chatDailyCounts), await database.select().from(chatUnknownQuestions)]).toEqual([[], 0, [], []]);
  });

  it("makes a new order that knows it came from the chat, and answers as the reservation page does", async () => {
    const chat = await send(order({ quantity: 2 }));
    const website = await post(websiteRoute, order({ quantity: 2 }));
    expect([chat.status, chat.cache]).toEqual([201, "no-store"]);
    const facts = ({ publicReference, linkPath, ...rest }: Record<string, unknown>) => [/^R-/.test(String(publicReference)), typeof linkPath, rest];
    expect(facts(chat.body.data)).toEqual(facts(website.body.data));
    expect((await saved()).map(({ status, orderSource, entryPoint, volumeMl }) => ({ status, orderSource, entryPoint, volumeMl }))).toEqual([
      { status: "NEW", orderSource: "WEBSITE", entryPoint: "CHAT", volumeMl: 20_000 }, { status: "NEW", orderSource: "WEBSITE", entryPoint: null, volumeMl: 20_000 },
    ]);
  });

  it("closes the customer's place on the waiting list, as the reservation page does (#1414)", async () => {
    await database.insert(waitingListEntries).values({ id: "waits", shopId: SHOP, productId: "blue", packageId: "blue-10", quantity: 1, fulfillmentDate: MONDAY, name: "Aino Laine", phone: "+358405550110", language: "fi", source: "WEBSITE", idempotencyKey: "waits-for-monday", createdAt: NOW, updatedAt: NOW });
    await send(order());
    const [{ id }] = await saved();
    expect(await database.select().from(waitingListEntries)).toMatchObject([{ orderId: id, archivedAt: expect.any(String) }]);
  });

  it("is told to staff as Website chat, until they write another way it came in", async () => {
    await send(order());
    const cameIn = async () => (await getAdminOrdersForExport(database, { actor: { id: "anna", role: "STAFF", shopId: SHOP }, shop: { id: SHOP } }, { selectedIds: [(await saved())[0].id], q: "", sort: DEFAULT_ADMIN_ORDERS_SORT, filters: {} })).map((row) => row.cameIn);
    expect(await cameIn()).toEqual(["Website chat"]);
    await database.update(orders).set({ orderSource: "PHONE" });
    expect(await cameIn()).toEqual(["Phone"]);
  });

  it("makes no order at a price or for litres that the summary did not show, and always asks for both (#1365, #1366)", async () => {
    const wish = order();
    for (const wrong of [{ shownSubtotalCents: 4600 }, { shownVolumeMl: 8_000 }]) expect(await send({ ...wish, ...wrong })).toMatchObject({ status: 409, body: { code: "PACKAGE_CHANGED" } });
    for (const missing of ["shownSubtotalCents", "shownVolumeMl"]) expect(await send({ ...wish, [missing]: undefined })).toMatchObject({ status: 422, body: { code: "VALIDATION_ERROR" } });
    expect([await saved(), await reservedMl()]).toEqual([[], 0]);
    expect((await send(wish)).status).toBe(201);
  });

  it("lets no browser say where an order came from", async () => {
    expect((await send(order({ entryPoint: "CHAT" }))).status).toBe(422);
    expect((await post(websiteRoute, order({ entryPoint: "CHAT" }))).status).toBe(201);
    expect((await saved()).map(({ entryPoint }) => entryPoint)).toEqual([null]);
  });

  it("makes one order when it is pressed twice, also at the same moment, and refuses another order with the same key", async () => {
    const body = order();
    const both = await Promise.all([send(body), send(body)]);
    expect(both.map(({ status }) => status)).toEqual([201, 201]);
    const again = await send(body);
    expect(again.body.data).toEqual(both[0].body.data);
    expect((await send({ ...body, quantity: 2 })).body.code).toBe("IDEMPOTENCY_CONFLICT");
    expect([(await saved()).length, await reservedMl()]).toEqual([1, 10_000]);
  });

  it("gives the saved order again after orders in the chat were turned off", async () => {
    const body = order();
    const { body: first } = await send(body);
    await database.update(shops).set({ chatOrdersEnabled: false });
    expect((await send(body)).body.data).toEqual(first.data);
  });

  it("keeps the rules of the reservation page", async () => {
    const refused: [Parameters<typeof order>[0], number, string][] = [
      [{ packageId: "blue-5", quantity: 2 }, 422, "INVALID_QUANTITY"], [{ quantity: 6 }, 409, "CAPACITY_CHANGED"], [{ fulfillmentDate: TUESDAY }, 409, "CAPACITY_CHANGED"], [{ fulfillmentDate: WEDNESDAY }, 409, "DATE_CLOSED"],
      [{ fulfillmentDate: "2027-07-09" }, 409, "DATE_CLOSED"], [{ productId: "rasp", packageId: "rasp-5" }, 404, "NOT_AVAILABLE"], [{ packageId: "rasp-5" }, 404, "NOT_AVAILABLE"],
    ];
    for (const [change, status, code] of refused) {
      const reply = await send(order(change));
      expect([reply.status, reply.body.code], JSON.stringify(change)).toEqual([status, code]);
    }
    await database.update(shops).set({ sameDayCutoffEnabled: true, sameDayCutoffTime: "11:00" });
    expect((await send(order({ fulfillmentDate: TODAY }))).body.code).toBe("SAME_DAY_CUTOFF");
    await database.update(shops).set({ active: false });
    expect((await send(order())).body.code).toBe("SHOP_PAUSED");
    expect([await saved(), await reservedMl()]).toEqual([[], 0]);
  });

  it("is refused while either switch is off, and from another site", async () => {
    for (const off of [{ chatEnabled: true, chatOrdersEnabled: false }, { chatEnabled: false, chatOrdersEnabled: true }]) {
      await database.update(shops).set(off);
      const reply = await send(order());
      expect([reply.status, reply.body.code]).toEqual([409, "CHAT_OFF"]);
    }
    await database.update(shops).set({ chatEnabled: true, chatOrdersEnabled: true });
    expect((await send(order(), { origin: "https://elsewhere.example" })).status).toBe(403);
    expect([await saved(), await counted()]).toEqual([[], 0]);
  });

  it("knows a key again that has spaces around it", async () => {
    const address = "203.0.113.9", body = order();
    const spaced = { ...body, idempotencyKey: ` ${body.idempotencyKey} ` };
    const first = await send(spaced, { address });
    expect([first.status, (await send(spaced, { address })).body.data, (await send(body, { address })).body.data]).toEqual([201, first.body.data, first.body.data]);
    expect([(await saved()).length, await counted()]).toEqual([1, 1]);
  });

  it("counts an attempt on a day that filled up", async () => {
    const address = "203.0.113.8";
    for (let attempt = 0; attempt < 3; attempt++) expect((await send(order({ fulfillmentDate: TUESDAY }), { address })).body.code).toBe("CAPACITY_CHANGED");
    expect((await send(order(), { address })).body.code).toBe("TOO_MANY_REQUESTS");
  });

  it("takes three orders an hour from one visitor, and counts no wrong form and no repeat", async () => {
    const address = "203.0.113.7";
    const wrong: [Parameters<typeof order>[0], string | null][] = [[{ mobile: "12" }, "mobile"], [{ mobile: undefined }, "mobile"], [{ customerName: "A" }, "customerName"], [{ fulfillmentMethod: "DELIVERY" }, "streetAddress"], [{ fulfillmentMethod: "DELIVERY", streetAddress: "Tie 1", postalCode: "1" }, "postalCode"], [{ email: "a@example.com" }, null], [{ marketingConsent: true }, null]];
    for (const [change, field] of wrong) {
      const { status, body } = await send(order(change), { address });
      expect([status, body.code], JSON.stringify(change)).toEqual([422, "VALIDATION_ERROR"]);
      if (field) expect(Object.keys(body.fieldErrors)).toEqual([field]);
    }
    expect(await counted()).toBe(0);
    const bodies = [order(), order(), order()];
    for (const body of [...bodies, bodies[0]]) expect((await send(body, { address })).status).toBe(201);
    expect(await counted()).toBe(3);
    expect((await send(order(), { address })).body.code).toBe("TOO_MANY_REQUESTS");
    // The reservation page still works for them.
    expect((await post(websiteRoute, order(), { address })).status).toBe(201);
  });
});

describe("the link to the customer's own conversation (#1210)", () => {
  const links = () => database.select({ linkedBy: conversationOrders.linkedBy, orderId: conversationOrders.orderId }).from(conversationOrders);
  const linkAudits = () => database.select({ actor: auditEntries.actor, details: auditEntries.detailsJson }).from(auditEntries).where(eq(auditEntries.action, "conversation.order_linked"));

  it("is made for the same browser and number, by the system, and changes nothing about whose conversation it is", async () => {
    const key = await writer();
    const [before] = await database.select().from(channelContacts);
    await send(order({ mobile: "+358 40 555 0110" }), { key });
    const [{ id }] = await saved();
    expect([await links(), await linkAudits()]).toEqual([[{ linkedBy: "system", orderId: id }], [{ actor: "system", details: JSON.stringify({ orderId: id }) }]]);
    expect(await database.select().from(channelContacts)).toEqual([before]);
  });

  it("is never made for another number, another browser, a blocked visitor, an ended chat or an old one, and the answer is the same", async () => {
    const shape = Object.keys((await send(order({ packageId: "blue-5" }), { key: await writer() })).body.data);
    await database.delete(conversationOrders);
    const cases: Record<string, () => Promise<Sent & { mobile?: string }>> = {
      "another number": async () => ({ key: await writer(), mobile: "040 555 0199" }),
      "no cookie": async () => { await writer(); return {}; },
      "a wrong key": async () => { await writer(); return { key: keyOf(999_999) }; },
      blocked: async () => { const key = await writer(); await database.update(channelContacts).set({ blockedAt: NOW, blockedBy: "anna" }); return { key }; },
      ended: async () => { const key = await writer(); await post(endConversation, {}, { key }, "DELETE"); return { key }; },
      old: async () => { const key = await writer(); await database.update(conversations).set({ lastInboundAt: "2027-06-09T08:00:00.000Z" }); return { key }; },
    };
    for (const [name, prepare] of Object.entries(cases)) {
      const { mobile = "040 555 0110", ...sent } = await prepare();
      const reply = await send(order({ mobile, packageId: "blue-5" }), sent);
      expect([reply.status, Object.keys(reply.body.data)], name).toEqual([201, shape]);
      expect(await links(), name).toEqual([]);
      await database.update(channelContacts).set({ blockedAt: null, blockedBy: null });
    }
  });

  it("never costs the order when it fails, and logs no personal data", async () => {
    const key = await writer();
    vi.spyOn(conversationLinks, "linkChatOrder").mockRejectedValue(new Error("no such row: Aino Laine"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await send(order(), { key })).status).toBe(201);
    expect([(await saved()).length, log.mock.calls]).toEqual([1, [["Chat order link failed", { errorType: "Error" }]]]);
  });

  it("is tried again when the database is busy", async () => {
    const key = await writer();
    const run = database.transaction.bind(database);
    let busy = 0;
    const real = conversationLinks.linkChatOrder;
    vi.spyOn(conversationLinks, "linkChatOrder").mockImplementation((_, input) => real(new Proxy(database, {
      get: (target, name) => name === "transaction" ? (...args: Parameters<typeof run>) => busy++ ? run(...args) : Promise.reject(Object.assign(new Error("busy"), { code: "SQLITE_BUSY" })) : Reflect.get(target, name),
    }), input));
    expect((await send(order(), { key })).status).toBe(201);
    expect([busy, (await links()).length]).toEqual([2, 1]);
  });

  it("stays inside the shop", async () => {
    const key = await writer(), body = order();
    await send(body, { key });
    await database.delete(conversationOrders);
    // The same browser, number and order key, but everything saved so far belongs to another shop.
    await database.insert(shops).values({ id: "shop-other", slug: "shop-other", nameFi: "Toinen", nameEn: "Other", timezone: "Europe/Helsinki", active: true, pickupNameFi: "", pickupNameEn: "", pickupAddress: "", pickupInstructionsFi: "", pickupInstructionsEn: "" }).onConflictDoNothing();
    await database.update(channelContacts).set({ shopId: "shop-other" });
    await database.update(conversations).set({ shopId: "shop-other" });
    await database.update(orders).set({ shopId: "shop-other" });
    expect((await send(body, { key })).status).toBe(201);
    expect([(await saved()).map(({ shopId }) => shopId).sort(), await links()]).toEqual([[SHOP, "shop-other"], []]);
  });

  it("does not come back when staff removed it and the browser sends the same order again", async () => {
    const key = await writer(), body = order();
    await send(body, { key });
    await database.delete(conversationOrders);
    expect((await send(body, { key })).status).toBe(201);
    expect(await links()).toEqual([]);
  });
});
