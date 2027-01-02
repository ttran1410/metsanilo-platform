import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as PROFILE } from "@/app/api/admin/customers/[id]/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { POST as SEND } from "@/app/api/admin/inbox/conversations/[id]/messages/route";
import { GET as CONVERSATION } from "@/app/api/admin/inbox/conversations/[id]/route";
import { POST as CREATE } from "@/app/api/admin/orders/external/route";
import { GET as PLACE, PATCH } from "@/app/api/admin/waiting-list/[id]/route";
import { GET as LIST, POST as ADD } from "@/app/api/admin/waiting-list/route";
import { POST as JOIN } from "@/app/api/public/waiting-list/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, availability, channelAccounts, channelContacts, conversationOrders, conversations, messages, orders, packages, products, shops, waitingListEntries, waitingListRefusedLinks } from "@/db/schema";
import { anonymizeCustomer, createCustomer } from "@/domain/customers";
import { receiveCustomerMessage, sendReply } from "@/domain/inbox/conversations";
import { deleteConversation } from "@/domain/inbox/retention";
import { orderStart } from "@/domain/inbox/order-start";
import { endVisitorConversation, markSeenByVisitor } from "@/domain/inbox/visitor";
import { CHAT_COOKIE } from "@/lib/browser-storage";
import { resetEnvForTests } from "@/lib/env";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";
import { withoutRandomDigits } from "./without-random-digits";

/** The link between the waiting list and the inbox (#1207). Made-up people and numbers. */

const directory = mkdtempSync(join(tmpdir(), "metsanilo-waiting-link-test-"));
const password = "Disposable-test-password-349!";
const FRIDAY = "2099-08-14";
const SATURDAY = "2099-08-15";
const KAISA = "040 555 0132";
/** Each lacks one right. */
const without = { noReply: "inbox.reply", noInbox: "inbox.read", noCustomers: "customers.read", noList: "waiting_list.read", noWrite: "waiting_list.write" } as const;
type Person = "admin" | keyof typeof without;
const people = ["admin", ...Object.keys(without)] as Person[];
const cookies = {} as Record<Person, string>;
let database: Database;
let closeDatabase = () => {};
let testNumber = 0;
let count = 0;

function useShop(shopId: string) { process.env.SHOP_ID = shopId; resetEnvForTests(); }
beforeEach(async () => {
  const url = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = url;
  useShop("shop-main");
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  for (const id of ["shop-main", "shop-other"]) {
    await database.insert(shops).values({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00", waitingListVisible: true, chatEnabled: true, chatStaffEnabled: true });
    await database.insert(products).values({ id: `blue-${id}`, shopId: id, code: "BLUE", slug: "blue", nameFi: "Mustikka", nameEn: "Bilberry", availableFrom: "2000-01-01", availableThrough: "2099-12-31", active: true, showOnHomepage: true, showOnReserve: true });
    await database.insert(packages).values({ id: `five-${id}`, shopId: id, productId: `blue-${id}`, labelFi: "5 l", labelEn: "5 L", volumeMl: 5000, priceCents: 4500, active: true, isDefault: true });
    await database.insert(availability).values([FRIDAY, SATURDAY].map((date) => ({ id: `${id}-${date}`, shopId: id, productId: `blue-${id}`, businessDate: date, capacityMl: 20000, reservedMl: 20000, updatedAt: "2026-01-01T00:00:00.000Z" })));
  }
  for (const id of people) {
    cookies[id] = (await provisionAuthenticatedTestUser(database, { id, shopId: "shop-main", role: id === "admin" ? "ADMIN" : "STAFF", email: `${id.toLowerCase()}@example.test`, password })).headers.get("cookie")!;
    if (id === "admin") continue;
    await setTestPermission(database, { userId: id, permission: without[id], granted: false });
    cookies[id] = (await authenticatedTestRequest(database, `${id.toLowerCase()}@example.test`, password)).headers.get("cookie")!;
  }
});
afterEach(() => { vi.restoreAllMocks(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => { resetEnvForTests(); rmSync(directory, { recursive: true, force: true }); });

const boss = { actor: { id: "admin", role: "ADMIN" as const, shopId: "shop-main" }, shop: { id: "shop-main" } };
const newKey = () => (++count).toString(16).padStart(64, "a");
/** A chat on the website, and the key in that browser. */
async function chat(name = "Kaisa Esimerkki", phone: string | undefined = KAISA) {
  const key = newKey();
  const { conversationId: id } = await receiveCustomerMessage(database, { visitorKey: key, body: "Onko mustikoita?", idempotencyKey: `message-${++count}`, name, phone });
  return { id, key };
}
async function joinList(values: object = {}, key?: string) {
  const response = await JOIN(new Request("http://localhost/api/public/waiting-list", {
    method: "POST", headers: { "content-type": "application/json", host: "localhost", origin: "http://localhost", "x-forwarded-for": `198.51.100.${++count % 250}`, ...(key && { cookie: `other=1; ${CHAT_COOKIE}=${key}` }) },
    body: JSON.stringify({ productId: `blue-${process.env.SHOP_ID}`, packageId: `five-${process.env.SHOP_ID}`, quantity: 1, fulfillmentDate: FRIDAY, name: "Kaisa Esimerkki", phone: KAISA, language: "fi", idempotencyKey: `joining-key-${++count}-0123456789`, ...values }),
  }));
  const { data, code } = await response.json();
  return { status: response.status, data, code, cookie: response.headers.get("set-cookie") };
}
type Handler = (request: Request, extra: { params: Promise<{ id: string }> }) => Promise<Response>;
async function call(handler: Handler, method: string, id: string, who: Person | "" = "admin", body?: unknown) {
  const response = await handler(new Request(`http://localhost/api/admin/x${id && `/${id}`}`, { method, headers: { cookie: who ? cookies[who] : "", "content-type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) }), { params: Promise.resolve({ id }) });
  const answer = await response.json();
  return { status: response.status, code: answer.code as string | undefined, data: answer.data, body: answer };
}
const places = () => database.select().from(waitingListEntries).orderBy(waitingListEntries.createdAt);
const onlyPlace = async () => { const rows = await places(); expect(rows).toHaveLength(1); return rows[0]; };
const change = async (action: string, conversationId?: string, who: Person | "" = "admin", expectedVersion?: number) => {
  const { id, version } = await onlyPlace();
  return call(PATCH, "PATCH", id, who, { action, expectedVersion: expectedVersion ?? version, ...(conversationId && { conversationId }) });
};
const beside = async (id: string, who: Person = "admin") => (await call(CONVERSATION, "GET", id, who)).data.waiting;
const inList = async (id: string, who: Person = "admin") => (await call(PLACE, "GET", id, who)).data.conversation;
const linkAudit = async () => (await database.select().from(auditEntries).where(eq(auditEntries.entityType, "waiting_list_entry")).orderBy(sql`rowid`))
  .filter(({ action }) => /link|refus/.test(action)).map(({ action, actor, detailsJson }) => ({ action: action.replace("waiting_list.", ""), actor, details: JSON.parse(detailsJson!) }));
const refusedPairs = () => database.$count(waitingListRefusedLinks);

describe("a customer who joins from the shop", () => {
  it("is linked to the chat in the same browser with the same number, and the conversation does not move", async () => {
    const { id, key } = await chat();
    await sendReply(database, boss, id, { body: "Hei", idempotencyKey: "reply-1", lastSeenMessageId: (await database.select().from(messages))[0].id });
    const before = await database.select().from(conversations);
    // The number is written another way.
    expect((await joinList({ phone: "+358 40 5550132" }, key)).status).toBe(201);
    expect(await onlyPlace()).toMatchObject({ conversationId: id, version: 1, createdBy: null });
    expect(await database.select().from(conversations)).toEqual(before);
    expect(await linkAudit()).toEqual([{ action: "linked", actor: "system", details: { conversationId: id } }]);
  });

  it("gets the same answer whatever the browser and the number are, and only one of them links", async () => {
    const fine = await chat();
    const old = await chat("Kaisa Esimerkki");
    await database.update(conversations).set({ lastInboundAt: "2020-01-01T00:00:00.000Z" }).where(eq(conversations.id, old.id));
    const ended = await chat("Kaisa Esimerkki");
    await endVisitorConversation(database, ended.key);
    const blocked = await chat("Kaisa Esimerkki");
    await database.update(channelContacts).set({ blockedAt: "2026-01-01T00:00:00.000Z" }).where(eq(channelContacts.id, (await database.select().from(conversations).where(eq(conversations.id, blocked.id)))[0].contactId));
    const another = await chat("Pekka Esimerkki", "040 555 0133");
    useShop("shop-other");
    const elsewhere = await chat();
    useShop("shop-main");
    const cases: Array<[string, string | undefined, string | null]> = [
      ["no cookie", undefined, null], ["another number", another.key, null], ["an old key", old.key, null], ["an ended chat", ended.key, null],
      ["a blocked visitor", blocked.key, null], ["another shop's key", elsewhere.key, null], ["not a key", "nonsense", null], ["the same browser and number", fine.key, fine.id],
    ];
    const answers = [];
    for (const [name, key, linkedTo] of cases) {
      await database.delete(waitingListEntries);
      answers.push(await joinList({}, key));
      expect((await onlyPlace()).conversationId, name).toBe(linkedTo);
    }
    expect(new Set(answers.map((answer) => JSON.stringify(answer)))).toEqual(new Set([JSON.stringify({ status: 201, data: { received: true }, cookie: null })]));
  });

  it("is never linked to a place that was there before, so nobody can turn another person's messages to themselves", async () => {
    await joinList();
    // Somebody else types Kaisa's number in a chat and in the form.
    const { key } = await chat("Joku Muu");
    expect((await joinList({}, key)).status).toBe(201);
    expect((await onlyPlace()).conversationId).toBeNull();
    expect(await linkAudit()).toEqual([]);
  });

  it("is saved without a link when the chat cannot be looked up", async () => {
    const { key } = await chat();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await database.run(sql`alter table channel_accounts rename to channel_accounts_away`);
    expect(await joinList({}, key)).toMatchObject({ status: 201, data: { received: true } });
    expect((await onlyPlace()).conversationId).toBeNull();
    expect(log.mock.calls).toEqual([["Own conversation lookup failed", { errorType: expect.any(String) }]]);
  });
});

describe("the same number", () => {
  it("only suggests, on both sides, until staff say that it is the same person", async () => {
    await joinList();
    const { id } = await chat();
    const place = await onlyPlace();
    expect(await beside(id)).toMatchObject({ canChange: true, places: [], lines: [], suggested: { id: place.id, name: "Kaisa Esimerkki", wantedMl: 5000 } });
    expect(await inList(place.id)).toMatchObject({ linked: null, suggested: { id, state: "WAITS" } });
    expect((await call(LIST as Handler, "GET", "")).data.items).toMatchObject([{ id: place.id, conversation: { linked: null, suggested: { id } } }]);

    const linked = await change("LINK", id);
    expect(linked).toMatchObject({ status: 200, data: { id: place.id, version: 2 } });
    expect((await change("LINK", id)).data.version).toBe(2);
    expect(await beside(id)).toMatchObject({ suggested: null, places: [{ id: place.id }], lines: [{ kind: "JOINED", at: place.createdAt, wish: { productName: "Bilberry", wantedMl: 5000, fulfillmentDate: FRIDAY } }] });
    expect(await inList(place.id)).toMatchObject({ linked: { id, state: "WAITS" }, suggested: null });
    expect(await linkAudit()).toEqual([{ action: "linked", actor: "admin", details: { conversationId: id } }]);
  });

  it("is asked about once for each conversation", async () => {
    await joinList();
    const first = await chat();
    const second = await chat("Liisa Esimerkki");
    const { id } = await onlyPlace();
    expect((await inList(id)).suggested.id).toBe(second.id);
    expect((await change("REFUSE_LINK", second.id)).status).toBe(200);
    expect((await change("REFUSE_LINK", second.id)).status).toBe(200);
    expect(await refusedPairs()).toBe(1);
    expect((await beside(second.id)).suggested).toBeNull();
    expect((await beside(first.id)).suggested.id).toBe(id);
    expect((await inList(id)).suggested.id).toBe(first.id);
    expect((await linkAudit()).map(({ action }) => action)).toEqual(["link_refused"]);

    expect((await change("UNDO_LINK")).status).toBe(200);
    expect((await beside(second.id)).suggested.id).toBe(id);
    expect(await change("UNDO_LINK")).toMatchObject({ status: 409, code: "NOTHING_TO_UNDO" });
  });

  it("never links another number, a blocked visitor, another shop's conversation, a second conversation or the Archive", async () => {
    await joinList();
    const other = await chat("Pekka Esimerkki", "040 555 0133");
    const noNumber = (await receiveCustomerMessage(database, { visitorKey: newKey(), body: "Hei", idempotencyKey: "no-number", provider: "FAKE" })).conversationId;
    useShop("shop-other");
    const elsewhere = await chat();
    useShop("shop-main");
    const { id } = await chat();
    for (const action of ["LINK", "REFUSE_LINK"]) {
      expect(await change(action, other.id), action).toMatchObject({ status: 422, body: { fieldErrors: { conversationId: "OTHER_NUMBER" } } });
      expect((await change(action, noNumber)).status).toBe(422);
      expect((await change(action, elsewhere.id)).status).toBe(404);
    }
    const block = (blockedAt: string | null) => database.update(channelContacts).set({ blockedAt }).where(eq(channelContacts.phone, "+358405550132"));
    await block("2026-01-01T00:00:00.000Z");
    expect(await change("LINK", id)).toMatchObject({ status: 409, code: "CONTACT_BLOCKED" });
    expect([(await beside(id)).suggested, (await inList((await onlyPlace()).id)).suggested]).toEqual([null, null]);
    await block(null);
    await database.update(waitingListEntries).set({ archivedAt: new Date().toISOString() });
    expect((await change("LINK", id)).code).toBe("INVALID_TRANSITION");
    expect([(await beside(id)).suggested, (await inList((await onlyPlace()).id)).suggested]).toEqual([null, null]);
    await database.update(waitingListEntries).set({ archivedAt: null });
    expect((await change("LINK", id)).status).toBe(200);
    expect((await change("LINK", (await chat()).id)).code).toBe("WAITING_PLACE_LINKED");
    expect(await onlyPlace()).toMatchObject({ conversationId: id, version: 2 });
  });
});

describe("unlinking", () => {
  it("does not bring the suggestion straight back, and Undo links again", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    expect(await change("UNLINK")).toMatchObject({ status: 200, data: { version: 2 } });
    expect(await beside(id)).toMatchObject({ places: [], suggested: null, lines: [] });
    expect((await change("UNLINK")).data.version).toBe(2);
    expect((await change("UNDO_LINK")).data.version).toBe(3);
    expect([(await onlyPlace()).conversationId, await refusedPairs()]).toEqual([id, 0]);
    expect((await linkAudit()).map(({ action, actor }) => [action, actor])).toEqual([["linked", "system"], ["unlinked", "admin"], ["linked", "admin"]]);
  });

  it("is undone only by the person who did it, and only while nothing changed since", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    await change("UNLINK");
    // Staff have every right here except the customer list.
    expect((await change("UNDO_LINK", undefined, "noCustomers")).code).toBe("NOTHING_TO_UNDO");
    const { id: placeId, version } = await onlyPlace();
    await call(PATCH, "PATCH", placeId, "admin", { action: "ASKED", via: "TEXT", expectedVersion: version });
    expect(await change("UNDO_LINK", undefined, "admin", version)).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect((await change("UNDO_LINK")).code).toBe("NOTHING_TO_UNDO");
    expect((await onlyPlace()).conversationId).toBeNull();
    // The number is still the same, so staff can link it on purpose, and the refusal is forgotten.
    expect((await change("LINK", id)).status).toBe(200);
    expect(await refusedPairs()).toBe(0);
  });
});

describe("Add to waiting list", () => {
  const wish = { productId: "blue-shop-main", packageId: "five-shop-main", quantity: 1, fulfillmentDate: FRIDAY, name: "Kaisa Esimerkki", phone: KAISA, language: "fi" };
  const add = (values: object, who: Person | "" = "admin") => call(ADD as Handler, "POST", "", who, { ...wish, idempotencyKey: `staff-key-${++count}-0123456789`, ...values });

  it("links at once, also with another number, and says who added it", async () => {
    const { id } = await chat();
    expect((await add({ conversationId: id, phone: "040 555 0139" })).status).toBe(201);
    expect(await onlyPlace()).toMatchObject({ conversationId: id, source: "WEBSITE", createdBy: "admin", phone: "+358405550139" });
    expect(await beside(id)).toMatchObject({ places: [{ phone: "+358405550139" }], lines: [{ kind: "ADDED" }] });
    expect(await linkAudit()).toEqual([{ action: "linked", actor: "admin", details: { conversationId: id } }]);
  });

  it("links the place the number has already, but never takes it from another conversation", async () => {
    await joinList();
    const { id } = await chat();
    expect((await add({ conversationId: id })).status).toBe(201);
    expect(await onlyPlace()).toMatchObject({ conversationId: id, version: 2 });
    expect(await add({ conversationId: (await chat()).id, name: "Joku Muu" })).toMatchObject({ status: 409, code: "WAITING_PLACE_LINKED" });
    // Without a conversation the link stays.
    expect((await add({ source: "PHONE" })).status).toBe(201);
    expect(await onlyPlace()).toMatchObject({ conversationId: id, name: "Kaisa Esimerkki" });
  });

  it("adds nobody without the right, the conversation, or a clear origin", async () => {
    const { id } = await chat();
    expect((await add({ conversationId: id }, "")).status).toBe(401);
    for (const who of ["noReply", "noWrite"] as const) expect((await add({ conversationId: id }, who)).status, who).toBe(403);
    expect((await add({ source: "PHONE" }, "noReply")).status).toBe(201);
    await database.delete(waitingListEntries);
    expect((await add({ conversationId: "missing" })).status).toBe(404);
    for (const values of [{}, { source: "PHONE", conversationId: id }, { conversationId: "" }]) expect((await add(values)).status).toBe(422);
    await database.update(channelContacts).set({ blockedAt: "2026-01-01T00:00:00.000Z" });
    expect((await add({ conversationId: id })).code).toBe("CONTACT_BLOCKED");
    expect(await places()).toEqual([]);
  });
});

describe("who may see and do what", () => {
  it("leaves out what a person may not see", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    await joinList({ fulfillmentDate: SATURDAY });
    const [linked, same] = await places();
    const seen = async (who: Person) => { const waiting = await beside(id, who); return waiting && [waiting.canChange, waiting.places.length, waiting.suggested?.id ?? null, waiting.lines.length]; };
    expect(await seen("admin")).toEqual([true, 1, same.id, 1]);
    expect(await seen("noList")).toBeUndefined();
    expect(await seen("noCustomers")).toEqual([true, 1, null, 1]);
    for (const who of ["noReply", "noWrite"] as const) expect(await seen(who), who).toEqual([false, 1, same.id, 1]);

    const list = (await call(LIST as Handler, "GET", "", "noInbox")).data;
    expect(JSON.stringify([list, (await call(PLACE, "GET", linked.id, "noInbox")).data, (await call(PLACE, "GET", same.id, "noInbox")).data])).not.toMatch(/"conversation"|conversationId/);
    expect([await inList(linked.id, "noCustomers"), await inList(same.id, "noCustomers")]).toMatchObject([{ linked: { id, state: "WAITS" }, suggested: null }, { linked: null, suggested: null }]);
  });

  it("refuses an answer without the rights before anything is looked up, and one that is not complete", async () => {
    const { id } = await chat();
    await joinList();
    for (const [who, status] of [["", 401], ["noWrite", 403], ["noReply", 403], ["noCustomers", 403]] as const) {
      for (const conversationId of [id, "missing"]) for (const action of ["LINK", "REFUSE_LINK"]) expect((await change(action, conversationId, who)).status, `${who} ${action}`).toBe(status);
    }
    for (const who of ["noWrite", "noReply"] as const) for (const action of ["UNLINK", "UNDO_LINK"]) expect((await change(action, undefined, who)).status, `${who} ${action}`).toBe(403);
    for (const action of ["LINK", "REFUSE_LINK"]) expect((await change(action)).status).toBe(422);
    expect(await change("LINK", id, "admin", 9)).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect((await call(PATCH, "PATCH", "missing", "admin", { action: "LINK", conversationId: id, expectedVersion: 1 })).status).toBe(404);
    expect((await onlyPlace()).version).toBe(1);
  });

  it("keeps names, numbers and words out of the audit log", async () => {
    const { id } = await chat();
    await joinList();
    await change("REFUSE_LINK", id); await change("UNDO_LINK"); await change("LINK", id); await change("UNLINK");
    const log = withoutRandomDigits(await database.select().from(auditEntries).where(eq(auditEntries.entityType, "waiting_list_entry")));
    expect(log).not.toMatch(/Kaisa|0132|mustikoita/);
    expect((await linkAudit()).length).toBe(4);
  });
});

describe("asking in the chat", () => {
  /** A place linked to its conversation, and one try to ask. */
  async function linkedPlace() {
    const talk = await chat();
    await joinList({}, talk.key);
    return talk;
  }
  const newest = async (id: string) => (await database.select().from(conversations).where(eq(conversations.id, id)))[0].lastMessageId!;
  async function ask(id: string, values: Record<string, unknown> = {}, who: Person | "" = "admin") {
    const place = await onlyPlace();
    return call(SEND, "POST", id, who, { body: "Haluatko ne vielä?", idempotencyKey: `ask-${++count}`, lastSeenMessageId: await newest(id), ...values, waitingEntry: { id: place.id, expectedVersion: place.version, ...values.waitingEntry as object } });
  }
  const answersSent = () => database.$count(messages, eq(messages.direction, "OUT"));
  const nothingHappened = async () => { expect(await answersSent()).toBe(0); expect(await onlyPlace()).toMatchObject({ askedAt: null, askedVia: null, askedMessageId: null, version: 1 }); };
  const askedState = async (who: Person = "admin") => (await inList((await onlyPlace()).id, who)).linked.asked;

  it("saves the message and the question together, once for a repeated request", async () => {
    const { id } = await linkedPlace();
    const lastSeenMessageId = await newest(id);
    const request = { idempotencyKey: "ask-once", lastSeenMessageId, waitingEntry: { expectedVersion: 1 } };
    const first = await ask(id, request);
    expect(first.status).toBe(201);
    const place = await onlyPlace();
    expect(place).toMatchObject({ askedVia: "CHAT", askedMessageId: first.data.message.id, askedOtherDay: false, noAnswerAt: null, version: 2 });
    expect((await ask(id, request)).data.message.id).toBe(first.data.message.id);
    expect(await answersSent()).toBe(1);
    expect(await onlyPlace()).toEqual(place);
    const log = await database.select().from(auditEntries).where(eq(auditEntries.action, "waiting_list.asked"));
    expect(log.map(({ actor, detailsJson }) => [actor, JSON.parse(detailsJson!)])).toEqual([["admin", { via: "CHAT", otherDay: false, messageId: first.data.message.id }]]);
    // The answered conversation is beside the place at once.
    expect((await beside(id)).places[0].conversation.linked).toMatchObject({ waits: false, closed: null, asked: "NOT_SEEN" });
  });

  it("saves neither when the place changed, is not linked here, or is in the Archive", async () => {
    const { id } = await linkedPlace();
    expect(await ask(id, { waitingEntry: { expectedVersion: 4 } })).toMatchObject({ status: 409, code: "STALE_VERSION" });
    const other = await chat("Pekka Esimerkki", "040 555 0133");
    expect(await ask(other.id)).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect((await ask(id, { waitingEntry: { id: "missing", expectedVersion: 1 } })).status).toBe(404);
    await nothingHappened();
    await database.update(waitingListEntries).set({ archivedAt: new Date().toISOString() });
    expect(await ask(id)).toMatchObject({ status: 409, code: "INVALID_TRANSITION" });
    await nothingHappened();
  });

  it("stops for a newer message of the customer or a colleague, also when the request says to send anyway", async () => {
    const { id, key } = await linkedPlace();
    const seen = await newest(id);
    await receiveCustomerMessage(database, { visitorKey: key, body: "En tarvitse enää", idempotencyKey: "no-more" });
    // A plain reply stops only for a colleague, so this is the question's own rule.
    for (const sendAnyway of [undefined, true]) expect(await ask(id, { lastSeenMessageId: seen, sendAnyway })).toMatchObject({ status: 409, code: "CONVERSATION_MOVED_ON" });
    await nothingHappened();
    expect((await call(SEND, "POST", id, "admin", { body: "Selvä", idempotencyKey: "plain", lastSeenMessageId: seen })).status).toBe(201);
    expect(await ask(id, { lastSeenMessageId: seen }, "noList")).toMatchObject({ code: "CONVERSATION_MOVED_ON" });
    expect((await ask(id)).status).toBe(201);
  });

  it("asks nobody who could not answer there, and says why beside the place", async () => {
    const { id, key } = await linkedPlace();
    const closed = async () => (await beside(id)).places[0].conversation.linked.closed;
    for (const off of [{ chatStaffEnabled: false }, { chatEnabled: false }]) {
      await database.update(shops).set(off).where(eq(shops.id, "shop-main"));
      expect(await ask(id)).toMatchObject({ status: 409, code: "CHAT_OFF" });
      expect(await closed()).toBe("OFF");
      await database.update(shops).set({ chatEnabled: true, chatStaffEnabled: true });
    }
    // The waiting list itself may be off: staff still finish with those who wait.
    await database.update(shops).set({ waitingListVisible: false });
    expect(await closed()).toBeNull();
    await database.update(channelAccounts).set({ status: "PAUSED" });
    expect(await ask(id)).toMatchObject({ status: 409, code: "CHANNEL_NOT_AVAILABLE" });
    expect(await closed()).toBe("OFF");
    await database.update(channelAccounts).set({ status: "CONNECTED" });
    await endVisitorConversation(database, key);
    expect(await ask(id)).toMatchObject({ status: 409, code: "CHANNEL_NOT_AVAILABLE" });
    expect(await closed()).toBe("NOT_OPEN");
    await database.update(channelContacts).set({ blockedAt: new Date().toISOString() });
    expect(await closed()).toBe("BLOCKED");
    await nothingHappened();
  });

  it("needs inbox.reply and waiting_list.write, before anything is looked up", async () => {
    const { id } = await linkedPlace();
    for (const [who, status] of [["", 401], ["noReply", 403], ["noWrite", 403]] as const) {
      for (const target of [{}, { waitingEntry: { id: "missing", expectedVersion: 1 } }]) expect((await ask(id, target, who)).status, who).toBe(status);
    }
    for (const waitingEntry of [{ expectedVersion: 0 }, { id: "" }, { otherDay: "yes" }]) expect((await ask(id, { waitingEntry })).status).toBe(422);
    await nothingHappened();
  });

  it("knows whether the question was seen and answered, until the person is asked another way", async () => {
    const { id, key } = await linkedPlace();
    expect(await askedState()).toBeNull();
    const { data } = await ask(id, { waitingEntry: { otherDay: true } });
    expect((await onlyPlace()).askedOtherDay).toBe(true);
    expect(await askedState()).toBe("NOT_SEEN");
    await markSeenByVisitor(database, key, data.message.id);
    expect(await askedState()).toBe("SEEN");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await receiveCustomerMessage(database, { visitorKey: key, body: "Kyllä", idempotencyKey: "yes" });
    expect(await askedState()).toBe("ANSWERED");
    // Nothing about the answer for somebody without the inbox.
    expect(JSON.stringify((await call(PLACE, "GET", (await onlyPlace()).id, "noInbox")).data)).not.toMatch(/ANSWERED|conversation/);
    const place = await onlyPlace();
    expect((await call(PATCH, "PATCH", place.id, "admin", { action: "ASKED", via: "PHONE", expectedVersion: place.version })).status).toBe(200);
    expect(await onlyPlace()).toMatchObject({ askedVia: "PHONE", askedMessageId: null });
    expect(await askedState()).toBeNull();
    // Only the message itself can say "in the chat".
    expect((await change("ASKED", undefined, "admin")).status).toBe(422);
  });
});

describe("Make the order", () => {
  const free = () => database.update(availability).set({ capacityMl: 40000, cutoffOverride: "OPEN" }).where(eq(availability.shopId, "shop-main"));
  const order = async (values: object = {}, who: Person = "admin") => {
    const { id, version } = await onlyPlace();
    return call(CREATE as Handler, "POST", "", who, { productId: "blue-shop-main", packageId: "five-shop-main", quantity: 1, fulfillmentDate: FRIDAY, fulfillmentMethod: "PICKUP", customerName: "Kaisa Esimerkki", mobile: KAISA, status: "NEW", source: "WEBSITE", idempotencyKey: `order-key-${++count}-0123456789`, waitingEntry: { id, expectedVersion: version }, ...values });
  };

  it("closes the place and links the order in one step, or saves no order when the link is another one", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    const other = await chat("Pekka Esimerkki", "040 555 0133");
    await free();
    expect(await order({ conversationId: other.id })).toMatchObject({ status: 409, code: "STALE_VERSION" });
    expect([await database.$count(orders), (await onlyPlace()).archivedAt, await database.$count(conversationOrders)]).toEqual([0, null, 0]);
    const saved = await order({ conversationId: id });
    expect(saved.status).toBe(201);
    expect(await onlyPlace()).toMatchObject({ orderId: saved.data.id, conversationId: id });
    expect(await database.select({ conversationId: conversationOrders.conversationId, orderId: conversationOrders.orderId }).from(conversationOrders)).toEqual([{ conversationId: id, orderId: saved.data.id }]);
    expect((await beside(id)).lines.map(({ kind }: { kind: string }) => kind)).toEqual(["JOINED", "ORDERED"]);
  });

  it("keeps the place open and links nothing when the price or the litres changed since the form showed them (#1367)", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    await free();
    expect(await order({ conversationId: id, shownVolumeMl: 1 })).toMatchObject({ status: 409, code: "PACKAGE_CHANGED" });
    expect([await database.$count(orders), (await onlyPlace()).archivedAt, await database.$count(conversationOrders)]).toEqual([0, null, 0]);
  });

  it("closes the place without a link for somebody who may not answer in the inbox", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    await free();
    expect((await order({ conversationId: id }, "noReply")).status).toBe(403);
    expect((await order({}, "noReply")).status).toBe(201);
    expect([(await onlyPlace()).orderId !== null, await database.$count(conversationOrders)]).toEqual([true, 0]);
  });

  it("starts with the conversation's customer only when the place is theirs", async () => {
    const { id } = await chat();
    const start = async (name: string, phone: string) => (await orderStart(database, boss, id, true, { name, phone })).customerId;
    const { customerId } = await orderStart(database, boss, id, true);
    expect(customerId).not.toBeNull();
    expect(await start("Kaisa Esimerkki", "+358405550132")).toBe(customerId);
    expect(await start("Pekka Virtanen", "+358405550132")).toBeNull();
    expect(await start("Kaisa Esimerkki", "+358405550133")).toBeNull();
  });
});

describe("the dashboard", () => {
  it("has one row for a person whose berries are free and who waits for an answer, by what the reader may see", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    // The same number without a link stays two rows.
    await joinList({ fulfillmentDate: SATURDAY, name: "Pekka Esimerkki" });
    await database.update(availability).set({ capacityMl: 40000, cutoffOverride: "OPEN" });
    const [linked, same] = await places();
    const board = async (who: Person = "admin") => { const { waitingList, inbox } = (await call(DASHBOARD as unknown as Handler, "GET", "", who)).data; return { waiting: waitingList?.map((row: { id: string }) => row.id), inbox: inbox?.items }; };
    const free = { productId: "blue-shop-main", productNameEn: "Bilberry", wantedMl: 5000 };
    expect(await board()).toEqual({ waiting: [same.id], inbox: [expect.objectContaining({ id, free })] });
    expect((await board("noInbox"))).toEqual({ waiting: [linked.id, same.id], inbox: undefined });
    expect((await board("noList")).inbox[0]).not.toHaveProperty("free");
    expect(JSON.stringify((await call(DASHBOARD as unknown as Handler, "GET", "", "noInbox")).data)).not.toContain("conversationId");
    // Answered: nobody waits in the inbox, so the waiting list's row is there again.
    await sendReply(database, boss, id, { body: "Hei", idempotencyKey: "hello", lastSeenMessageId: (await database.select().from(messages))[0].id });
    expect(await board()).toEqual({ waiting: [linked.id, same.id], inbox: [] });
  });
});

describe("deleting", () => {
  it("keeps the other half: a conversation without its place, a place without its conversation", async () => {
    const { id, key } = await chat();
    await joinList({}, key);
    const [{ version: expectedVersion }] = await database.select().from(conversations);
    await deleteConversation(database, boss, id, { expectedVersion, reason: "Spam" });
    expect((await onlyPlace()).conversationId).toBeNull();
    const second = await chat();
    await change("LINK", second.id);
    await database.delete(waitingListEntries);
    expect(await beside(second.id)).toMatchObject({ places: [], suggested: null, lines: [] });
  });

  it("lets a release that does not know the refused pairs delete either half", async () => {
    await joinList();
    const { id } = await chat();
    await change("REFUSE_LINK", id);
    await database.run(sql`delete from messages`);
    await database.run(sql`delete from conversations where id = ${id}`);
    expect(await refusedPairs()).toBe(0);
    await change("REFUSE_LINK", (await chat()).id);
    expect(await refusedPairs()).toBe(1);
    await database.run(sql`delete from waiting_list_entries`);
    expect(await refusedPairs()).toBe(0);
  });

  it("erases the places linked to the customer's conversations too, and the profile says so before", async () => {
    const { id: customerId } = await createCustomer(database, { name: "Kaisa Esimerkki", mobile: "+358405550132" });
    const { id } = await chat();
    const wish = { productId: "blue-shop-main", packageId: "five-shop-main", quantity: 1, language: "fi" as const, fulfillmentDate: FRIDAY };
    // Kaisa's own place, one she asked for her neighbour, and one that has nothing to do with her.
    await joinList({ fulfillmentDate: SATURDAY });
    await call(ADD as Handler, "POST", "", "admin", { ...wish, name: "Pekka Esimerkki", phone: "040 555 0133", conversationId: id, idempotencyKey: "staff-key-neighbour" });
    await joinList({ name: "Liisa Esimerkki", phone: "040 555 0134" });
    const profile = async (who: Person) => (await call(PROFILE, "GET", customerId, who)).data;
    expect((await profile("admin")).erasablePlaces).toEqual({ all: 2, otherNumber: 1 });
    // Her conversation goes too (#1401). Everybody who may erase is told how many, also without the inbox.
    expect(await profile("admin")).toMatchObject({ erasableConversationCount: 1 });
    await setTestPermission(database, { userId: "noInbox", permission: "customers.anonymize", granted: true });
    // A changed permission signs the person out.
    cookies.noInbox = (await authenticatedTestRequest(database, "noinbox@example.test", password)).headers.get("cookie")!;
    const eraser = await profile("noInbox");
    expect(eraser).toMatchObject({ erasableConversationCount: 1 });
    expect(eraser).not.toHaveProperty("conversations");
    expect(await profile("noList")).not.toHaveProperty("erasableConversationCount");
    // Staff may not erase, so they are not told.
    expect(await profile("noList")).not.toHaveProperty("erasablePlaces");
    await anonymizeCustomer(database, customerId, "admin");
    expect((await places()).map(({ name }) => name)).toEqual(["Liisa Esimerkki"]);
    expect(await database.$count(conversations)).toBe(0);
  });
});
