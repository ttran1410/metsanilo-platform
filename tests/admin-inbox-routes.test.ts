import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUT as ANSWER } from "@/app/api/admin/inbox/conversations/[id]/customer/route";
import { GET as MESSAGES, POST as REPLY } from "@/app/api/admin/inbox/conversations/[id]/messages/route";
import { POST as NOTE } from "@/app/api/admin/inbox/conversations/[id]/notes/route";
import { PUT as READ } from "@/app/api/admin/inbox/conversations/[id]/read/route";
import { DELETE as REMOVE, GET as ONE, PATCH as CHANGE } from "@/app/api/admin/inbox/conversations/[id]/route";
import { GET as LIST } from "@/app/api/admin/inbox/conversations/route";
import { DELETE as UNBLOCK, POST as BLOCK } from "@/app/api/admin/inbox/contacts/[id]/block/route";
import { GET as DASHBOARD } from "@/app/api/admin/dashboard/route";
import { GET as SUMMARY } from "@/app/api/admin/navigation-summary/route";
import { GET as NOTIFICATIONS } from "@/app/api/admin/notifications/route";
import { GET as UPDATES } from "@/app/api/admin/inbox/updates/route";
import { DELETE as STOP, PUT as WATCH } from "@/app/api/admin/inbox/watch/route";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, channelContacts, chatTopics, conversations, customers, inboxWatch, messages, notifications, shops, users } from "@/db/schema";
import type { AdminActionContext } from "@/domain/admin-action-context";
import { mergeCustomers } from "@/domain/customers";
import { answerWhoIsWriting } from "@/domain/inbox/contacts";
import { closeConversation, receiveCustomerMessage, sendReply, snoozeConversation, type CustomerMessage } from "@/domain/inbox/conversations";
import { countNeedingReply, hasConversations, inboxUpdates, listConversations, type DetailRights } from "@/domain/inbox/views";
import { watchToday } from "@/domain/inbox/watch";
import { resetEnvForTests } from "@/lib/env";
import { addCalendarMonths } from "@/lib/format";
import { askWhoOrdered } from "@/domain/order-customer-identity-review";
import { authenticatedTestRequest, provisionAuthenticatedTestUser, setTestPermission } from "./auth-fixture";

// The question reads every customer of the shop, so it is counted: a refresh must not ask it for nothing.
vi.mock("@/domain/order-customer-identity-review", async (original) => {
  const actual = await original<typeof import("@/domain/order-customer-identity-review")>();
  return { ...actual, askWhoOrdered: vi.fn(actual.askWhoOrdered) };
});

// Made-up people and numbers.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-inbox-routes-test-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;
const password = "Disposable-test-password-349!";
const people = { admin: "ADMIN", manager: "MANAGER", staff: "STAFF", content: "CONTENT_CREATOR", reader: "STAFF", clerk: "STAFF" } as const;
type Person = keyof typeof people;
const cookies = {} as Record<Person, string>;

function useShop(shopId: string) {
  process.env.SHOP_ID = shopId;
  resetEnvForTests();
}

beforeEach(async () => {
  const databaseUrl = `file:${join(directory, `test-${++testNumber}.db`)}`;
  process.env.TURSO_DATABASE_URL = databaseUrl;
  useShop("shop-main");
  resetDatabaseForTests();
  const connection = createDatabaseConnection(databaseUrl);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: join(process.cwd(), "drizzle") });
  await database.insert(shops).values(["shop-main", "shop-other"].map((id) => ({ id, slug: id, nameFi: id, nameEn: id, timezone: "Europe/Helsinki", active: true, pickupNameFi: "T", pickupNameEn: "T", pickupAddress: "T", pickupInstructionsFi: "T", pickupInstructionsEn: "T", pickupTime: "20:00" })));
  for (const [id, role] of Object.entries(people) as Array<[Person, (typeof people)[Person]]>) {
    cookies[id] = (await provisionAuthenticatedTestUser(database, { id, shopId: "shop-main", role, email: `${id}@example.test`, password })).headers.get("cookie")!;
  }
  // Staff who may answer but not see saved customers, and staff who may not change them.
  await setTestPermission(database, { userId: "reader", permission: "customers.read", granted: false });
  await setTestPermission(database, { userId: "clerk", permission: "customers.write", granted: false });
  for (const id of ["reader", "clerk"] as const) cookies[id] = (await authenticatedTestRequest(database, `${id}@example.test`, password)).headers.get("cookie")!;
});
afterEach(() => { vi.restoreAllMocks(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const base = "http://localhost/api/admin/inbox";
type Handler = (request: Request, extra: { params: Promise<{ id: string }> }) => Promise<Response>;
async function call(handler: Handler | ((request: Request) => Promise<Response>), method: string, path: string, who: Person | "", body?: unknown, id = "") {
  const request = new Request(`${base}${path}`, {
    method, headers: { cookie: who ? cookies[who] : "", "content-type": "application/json" },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const response = await (handler as Handler)(request, { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}
const list = (who: Person, query = "") => call(LIST, "GET", `/conversations${query}`, who);
const detail = (who: Person, id: string) => call(ONE, "GET", `/conversations/${id}`, who, undefined, id);
const answer = (who: Person, id: string, body: unknown) => call(ANSWER, "PUT", `/conversations/${id}/customer`, who, body, id);

let keyNumber = 0;
const key = () => `key-${++keyNumber}`;
const write = (who: string, body: string, extra: Partial<CustomerMessage> = {}) =>
  receiveCustomerMessage(database, { visitorKey: `visitor-key-of-${who}-0123456789`, body, idempotencyKey: key(), provider: "FAKE", ...extra });
const contactOf = async (conversationId: string) => {
  const [row] = await database.select({ contact: channelContacts }).from(conversations).innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId)).where(eq(conversations.id, conversationId));
  return row.contact;
};
const conversation = async (id: string) => (await database.select().from(conversations).where(eq(conversations.id, id)))[0];
const as = (id: string): AdminActionContext => ({ actor: { id, role: "ADMIN", shopId: "shop-main" }, shop: { id: "shop-main" } });
/** What the inbox wrote in the audit log; signing in and new customers write there too. */
const inboxAudit = () => database.select().from(auditEntries).where(eq(auditEntries.entityType, "conversation"));
const everything: DetailRights = { canReadCustomers: true, canReadOrders: true, canReply: true, canManage: true };

/** Liisa is a saved customer; Pekka writes with her number, so the system linked him to her and nobody has checked. */
async function pekkaWithLiisasNumber() {
  await database.insert(customers).values({ id: "liisa", shopId: "shop-main", name: "Liisa Koski", mobile: "+358405550111", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
  return write("pekka", "Onko mustikoita?", { name: "Pekka Niemi", phone: "040 555 0111" });
}

describe("who may read and change conversations", () => {
  it("refuses without a session, refuses without the right before looking at the ID, and keeps blocking and deleting for inbox.manage", async () => {
    const { conversationId: id, messageId } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    const { id: contactId, version } = await contactOf(id);
    const requests = (target: string, contact: string) => [
      () => [LIST, "GET", "/conversations", undefined, ""],
      () => [UPDATES, "GET", "/updates", undefined, ""],
      () => [ONE, "GET", `/conversations/${target}`, undefined, target],
      () => [MESSAGES, "GET", `/conversations/${target}/messages`, undefined, target],
      () => [REPLY, "POST", `/conversations/${target}/messages`, { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId }, target],
      () => [NOTE, "POST", `/conversations/${target}/notes`, { kind: "NOTE", body: "Soitan", idempotencyKey: key() }, target],
      () => [CHANGE, "PATCH", `/conversations/${target}`, { action: "close", expectedVersion: 1 }, target],
      () => [READ, "PUT", `/conversations/${target}/read`, { seen: messageId }, target],
      () => [ANSWER, "PUT", `/conversations/${target}/customer`, { expectedVersion: version, answer: { answer: "NOT_THEM" } }, target],
      () => [REMOVE, "DELETE", `/conversations/${target}`, { expectedVersion: 1, reason: "Roskaviesti" }, target],
      () => [BLOCK, "POST", `/contacts/${contact}/block`, { expectedVersion: version }, contact],
      () => [UNBLOCK, "DELETE", `/contacts/${contact}/block`, { expectedVersion: version }, contact],
    ] as const;
    for (const [target, contact] of [[id, contactId], ["missing", "missing"]]) {
      for (const request of requests(target, contact)) {
        const [handler, method, path, body, routeId] = request() as unknown as [Handler, string, string, unknown, string];
        expect((await call(handler, method, path, "", body, routeId)).status, `${method} ${path} without a session`).toBe(401);
        expect((await call(handler, method, path, "content", body, routeId)).status, `${method} ${path} without inbox rights`).toBe(403);
      }
      for (const request of requests(target, contact).slice(-3)) {
        const [handler, method, path, body, routeId] = request() as unknown as [Handler, string, string, unknown, string];
        expect((await call(handler, method, path, "staff", body, routeId)).status, `${method} ${path} without inbox.manage`).toBe(403);
      }
    }
    expect(await inboxAudit()).toEqual([]);
    expect((await list("staff")).status).toBe(200);
    expect((await call(BLOCK, "POST", `/contacts/${contactId}/block`, "manager", { expectedVersion: version }, contactId)).status).toBe(200);
  });

  it("refuses malformed input with field codes", async () => {
    const { conversationId: id } = await write("kaisa", "Hei");
    const { id: contactId } = await contactOf(id);
    expect((await list("admin", "?view=everything")).status).toBe(422);
    expect((await call(MESSAGES, "GET", `/conversations/${id}/messages?limit=0`, "admin", undefined, id)).status).toBe(422);
    expect(await call(MESSAGES, "GET", `/conversations/${id}/messages?before=missing`, "admin", undefined, id)).toMatchObject({ status: 422, body: { fieldErrors: { before: "UNKNOWN" } } });
    expect((await call(CHANGE, "PATCH", `/conversations/${id}`, "admin", "{", id)).status).toBe(422);
    expect((await call(CHANGE, "PATCH", `/conversations/${id}`, "admin", { action: "archive", expectedVersion: 1 }, id)).status).toBe(422);
    expect(await call(CHANGE, "PATCH", `/conversations/${id}`, "admin", { action: "snooze", until: "2000-01-01T00:00:00.000Z", expectedVersion: 1 }, id)).toMatchObject({ status: 422, body: { fieldErrors: { until: "IN_THE_PAST" } } });
    expect((await call(READ, "PUT", `/conversations/${id}/read`, "admin", {}, id)).status).toBe(422);
    expect((await call(READ, "PUT", `/conversations/${id}/read`, "admin", { unread: false }, id)).status).toBe(422);
    expect((await answer("admin", id, { expectedVersion: 1, answer: { answer: "MAYBE" } })).status).toBe(422);
    expect(await call(REPLY, "POST", `/conversations/${id}/messages`, "admin", { body: "x".repeat(5000), idempotencyKey: key(), lastSeenMessageId: "x" }, id)).toMatchObject({ status: 422, body: { fieldErrors: { body: "TOO_LONG" } } });
    expect((await call(REMOVE, "DELETE", `/conversations/${id}`, "admin", { expectedVersion: 1, reason: "x" }, id)).status).toBe(422);
    expect((await call(BLOCK, "POST", `/contacts/${contactId}/block`, "admin", {}, contactId)).status).toBe(422);
  });

  it("refuses a change made on an old version, and changes nothing", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    const { id: contactId } = await contactOf(id);
    const saved = await conversation(id);
    expect(await call(CHANGE, "PATCH", `/conversations/${id}`, "admin", { action: "close", expectedVersion: 9 }, id)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await call(REMOVE, "DELETE", `/conversations/${id}`, "admin", { expectedVersion: 9, reason: "Roskaviesti" }, id)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await call(BLOCK, "POST", `/contacts/${contactId}/block`, "admin", { expectedVersion: 9 }, contactId)).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await answer("admin", id, { expectedVersion: 9, answer: { answer: "NOT_THEM" } })).toMatchObject({ status: 409, body: { code: "STALE_VERSION" } });
    expect(await conversation(id)).toEqual(saved);
    expect(await contactOf(id)).toMatchObject({ version: 1, blockedAt: null, customerId: "liisa" });
  });

  it("never reads or changes another shop's conversation or contact", async () => {
    useShop("shop-other");
    const { conversationId: id, messageId } = await write("muu", "Hei", { name: "Muu Kauppa", phone: "040 555 0199" });
    useShop("shop-main");
    const { id: contactId } = await contactOf(id);
    const saved = await conversation(id);
    expect((await detail("admin", id)).status).toBe(404);
    expect((await call(MESSAGES, "GET", `/conversations/${id}/messages`, "admin", undefined, id)).status).toBe(404);
    expect((await call(REPLY, "POST", `/conversations/${id}/messages`, "admin", { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId }, id)).status).toBe(404);
    expect((await call(NOTE, "POST", `/conversations/${id}/notes`, "admin", { kind: "NOTE", body: "x", idempotencyKey: key() }, id)).status).toBe(404);
    expect((await call(CHANGE, "PATCH", `/conversations/${id}`, "admin", { action: "close", expectedVersion: 1 }, id)).status).toBe(404);
    expect((await call(READ, "PUT", `/conversations/${id}/read`, "admin", { seen: messageId }, id)).status).toBe(404);
    expect((await answer("admin", id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } })).status).toBe(404);
    expect((await call(REMOVE, "DELETE", `/conversations/${id}`, "admin", { expectedVersion: 1, reason: "Roskaviesti" }, id)).status).toBe(404);
    expect((await call(BLOCK, "POST", `/contacts/${contactId}/block`, "admin", { expectedVersion: 1 }, contactId)).status).toBe(404);
    expect((await list("admin", "?view=all")).body.data.total).toBe(0);
    expect(await conversation(id)).toEqual(saved);
    expect(await contactOf(id)).toMatchObject({ version: 1, blockedAt: null });
  });
});

describe("answering", () => {
  it("answers, writes a note, and keeps each person's new messages apart", async () => {
    const { conversationId: id, messageId } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    await write("kaisa", "Onko mustikoita?");
    expect((await list("admin")).body.data).toMatchObject({ items: [{ id, unread: 2 }], summary: { needs_reply: 1 } });
    const [, second] = (await call(MESSAGES, "GET", `/conversations/${id}/messages`, "admin", undefined, id)).body.data.items.reverse();
    expect((await call(READ, "PUT", `/conversations/${id}/read`, "admin", { seen: second.id }, id))).toMatchObject({ status: 200, body: { data: null } });
    expect((await list("admin")).body.data.items[0].unread).toBe(0);
    expect((await list("manager")).body.data.items[0].unread).toBe(2);
    expect((await call(READ, "PUT", `/conversations/${id}/read`, "admin", { unread: true }, id)).status).toBe(200);
    expect((await list("admin")).body.data.items[0].unread).toBe(1);

    expect(await call(NOTE, "POST", `/conversations/${id}/notes`, "staff", { kind: "NOTE", body: "Soitan illalla", idempotencyKey: key() }, id)).toMatchObject({ status: 201, body: { data: { message: { type: "NOTE" } } } });
    expect((await list("admin")).body.data.summary.needs_reply).toBe(1);
    expect((await call(REPLY, "POST", `/conversations/${id}/messages`, "staff", { body: "Kyllä on.", idempotencyKey: key(), lastSeenMessageId: messageId }, id))).toMatchObject({ status: 201, body: { data: { message: { direction: "OUT" } } } });
    // The manager saw only the first message, and a colleague answered since.
    expect(await call(REPLY, "POST", `/conversations/${id}/messages`, "manager", { body: "On.", idempotencyKey: key(), lastSeenMessageId: messageId }, id)).toMatchObject({ status: 409, body: { code: "CONVERSATION_MOVED_ON" } });
    expect((await list("admin", "?view=answered")).body.data.items.map((item: { id: string }) => item.id)).toEqual([id]);
    expect(await call(CHANGE, "PATCH", `/conversations/${id}`, "staff", { action: "assign", userId: "manager", expectedVersion: (await conversation(id)).version }, id)).toMatchObject({ status: 200, body: { data: { assignedUserId: "manager" } } });
    // Only the one who has it is told who else could: everybody who may answer (#1375).
    const colleagues = async (who: Person) => (await call(ONE, "GET", `/conversations/${id}`, who, undefined, id)).body.data.colleagues?.map((person: { id: string }) => person.id).toSorted();
    expect(await colleagues("manager")).toEqual(["admin", "clerk", "reader", "staff"]);
    expect(await colleagues("admin")).toBeUndefined();
  });
});

describe("a visitor from the website chat (#1205)", () => {
  it("shows what they asked the bot in their words, with English topics, and an answer sent as a text message", async () => {
    const { conversationId: id } = await write("kaisa", "Voiko joku muu hakea?", { asked: [{ question: "Haluaisin 10 litraa", topic: "order" }, { question: "Milloin voin noutaa?", topic: "pickup" }, { question: "Onko mustikkaa?", topic: "berry" }, { question: "Entä koira?", topic: null }] });
    await write("kaisa", "Haloo?");
    expect(await call(NOTE, "POST", `/conversations/${id}/notes`, "staff", { kind: "NOTE", body: "Hei", via: "TEXT", idempotencyKey: key() }, id)).toMatchObject({ status: 422, body: { fieldErrors: { via: "ONLY_CALL" } } });
    expect((await call(NOTE, "POST", `/conversations/${id}/notes`, "staff", { kind: "CALL", via: "TEXT", idempotencyKey: key() }, id)).status).toBe(201);
    const items = (await call(MESSAGES, "GET", `/conversations/${id}/messages`, "staff", undefined, id)).body.data.items as Array<{ body: string | null; via?: string; asked?: Array<{ question: string; topic: string }> }>;
    const first = items.find(({ body }) => body === "Voiko joku muu hakea?")!;
    expect(first.asked!.map(({ question }) => question)).toEqual(["Haluaisin 10 litraa", "Milloin voin noutaa?", "Onko mustikkaa?", "Entä koira?"]);
    expect(first.asked!.map(({ topic }) => topic)).toEqual(["Wanted to reserve", expect.stringMatching(/^[A-Z][a-z].* /), "One berry", "No answer"]);
    expect(items.filter(({ asked }) => asked)).toHaveLength(1);
    expect(items.filter(({ via }) => via)).toEqual([expect.objectContaining({ body: null, via: "TEXT" })]);
  });

  it("names an own answer of the shop, also after it was deleted (#1206)", async () => {
    const [mine, gone] = ["custom:11111111-1111-4111-8111-111111111111", "custom:22222222-2222-4222-8222-222222222222"];
    const stamp = "2026-01-01T00:00:00.000Z";
    await database.insert(chatTopics).values([{ shopId: "shop-main", key: mine, questionEn: "Do you have gift cards?", createdAt: stamp, updatedAt: stamp }, { shopId: "shop-other", key: gone, questionEn: "Another shop", createdAt: stamp, updatedAt: stamp }]);
    const { conversationId: id } = await write("kaisa", "Hei", { asked: [{ question: "Lahjakortti?", topic: mine }, { question: "Koira?", topic: gone }] });
    const [first] = (await call(MESSAGES, "GET", `/conversations/${id}/messages`, "staff", undefined, id)).body.data.items;
    expect(first.asked).toEqual([{ question: "Lahjakortti?", topic: "Do you have gift cards?" }, { question: "Koira?", topic: "A deleted answer" }]);
  });

  it("cannot be answered after they ended the chat, and a refused reply leaves them waiting", async () => {
    const { conversationId: id, messageId } = await write("kaisa", "Hei");
    await database.update(channelContacts).set({ externalId: null });
    expect((await detail("staff", id)).body.data).toMatchObject({ reply: { allowed: false, reason: "ENDED" }, waitingSince: expect.any(String) });
    expect(await call(REPLY, "POST", `/conversations/${id}/messages`, "staff", { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId }, id)).toMatchObject({ status: 409, body: { code: "CHANNEL_NOT_AVAILABLE" } });
    expect((await conversation(id)).waitingSince).not.toBeNull();
    expect(await database.$count(messages)).toBe(1);
  });

  it("can be answered until 30 days after their last message, and not later (#1360)", async () => {
    const daysAgo = (days: number, minutes: number) => new Date(Date.now() - days * 86_400_000 + minutes * 60_000);
    const answerTo = ({ conversationId: id, messageId }: { conversationId: string; messageId: string }) => call(REPLY, "POST", `/conversations/${id}/messages`, "staff", { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId }, id);
    const last = await write("kaisa", "Hei", { now: daysAgo(30, 5) });
    expect((await detail("staff", last.conversationId)).body.data.reply).toMatchObject({ allowed: true });
    expect((await answerTo(last)).status).toBe(201);

    const old = await write("olli", "Hei", { now: daysAgo(30, -5) });
    const before = await conversation(old.conversationId);
    expect((await detail("staff", old.conversationId)).body.data).toMatchObject({ reply: { allowed: false, reason: "TOO_OLD" }, waitingSince: expect.any(String) });
    expect(await answerTo(old)).toMatchObject({ status: 409, body: { code: "CHANNEL_NOT_AVAILABLE" } });
    expect(await conversation(old.conversationId)).toEqual(before);
    expect(await database.$count(messages, eq(messages.conversationId, old.conversationId))).toBe(1);
    // A call still counts as the answer.
    expect((await call(NOTE, "POST", `/conversations/${old.conversationId}/notes`, "staff", { kind: "CALL", idempotencyKey: key() }, old.conversationId)).status).toBe(201);
    expect((await conversation(old.conversationId)).waitingSince).toBeNull();
  });

  it("still shows an answer they had not seen when the 30 days ended (#1360)", async () => {
    const { conversationId: id, messageId } = await write("kaisa", "Hei");
    await sendReply(database, as("staff"), id, { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId });
    await database.update(messages).set({ createdAt: new Date(Date.now() - 86_400_000).toISOString() }).where(eq(messages.direction, "OUT"));
    await database.update(messages).set({ createdAt: new Date(Date.now() - 31 * 86_400_000).toISOString() }).where(eq(messages.id, messageId));
    await database.update(conversations).set({ lastInboundAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    expect((await detail("staff", id)).body.data).toMatchObject({ reply: { allowed: false, reason: "TOO_OLD" }, answerNotSeen: true });
    expect((await list("staff")).body.data.items).toMatchObject([{ id, answerNotSeen: true }]);
  });
});

describe("without customers.read", () => {
  it("shows the typed name only, and never finds a conversation by the saved name or number", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    const reader = (await list("reader", "?view=all")).body.data;
    expect(reader.items).toMatchObject([{ id, name: "Pekka Niemi", customerLink: { status: "LINKED", checked: false } }]);
    expect(reader.items[0].customerLink).not.toHaveProperty("customerId");
    expect(reader.items[0].customerLink).not.toHaveProperty("nameFits");
    const shown = (await detail("reader", id)).body.data;
    expect(shown).not.toHaveProperty("customer");
    expect(shown).not.toHaveProperty("question");
    const updates = (await call(UPDATES, "GET", `/updates?view=all&conversationId=${id}`, "reader")).body.data;
    for (const body of [reader, shown, updates]) expect(JSON.stringify(body)).not.toContain("Liisa");
    expect((await list("reader", "?view=all&q=Liisa")).body.data.total).toBe(0);
    expect((await list("reader", "?view=all&q=Koski")).body.data.total).toBe(0);
    expect((await list("reader", "?view=all&q=Pekka")).body.data.total).toBe(1);
    expect((await list("reader", "?view=all&q=mustikoita")).body.data.total).toBe(1);
    expect((await list("admin", "?view=all&q=Liisa")).body.data.total).toBe(1);
    expect((await list("admin", "?view=all")).body.data.items[0]).toMatchObject({ name: "Pekka Niemi", customerLink: { customerId: "liisa", nameFits: false } });
    expect((await detail("admin", id)).body.data).toMatchObject({ name: "Pekka Niemi", customer: { name: "Liisa Koski" } });
    expect((await answer("reader", id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } })).status).toBe(403);
  });
});

describe("who is writing", () => {
  it("asks the question of website orders, refuses a new customer while somebody owns the number, and links on an answer", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    const shown = (await detail("admin", id)).body.data;
    expect(shown).toMatchObject({ customer: { id: "liisa" }, question: { kind: "OWNER", customer: { id: "liisa", version: 1 }, fields: ["mobile"] }, contact: { name: "Pekka Niemi", version: 1 } });
    expect(await answer("admin", id, { expectedVersion: 1, answer: { answer: "NEW_CUSTOMER", customerIds: [] } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN", detail: { question: { kind: "OWNER" } } } });

    // Somebody changed Liisa after the question was shown: the answer about her old version is refused with the new question.
    await database.update(customers).set({ version: 2 }).where(eq(customers.id, "liisa"));
    expect(await answer("admin", id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: "liisa", version: 1 } })).toMatchObject({ status: 409, body: { code: "CUSTOMER_QUESTION_OPEN", detail: { question: { customer: { version: 2 } } } } });
    expect(await answer("admin", id, { expectedVersion: 1, answer: { answer: "CUSTOMER", customerId: "liisa", version: 2 } })).toMatchObject({ status: 200, body: { data: { customerId: "liisa", contact: { version: 2 } } } });
    expect(await contactOf(id)).toMatchObject({ customerId: "liisa", linkStatus: "LINKED", linkedBy: "admin" });
    vi.mocked(askWhoOrdered).mockClear();
    expect((await detail("admin", id)).body.data).toMatchObject({ customerLink: { checked: true }, question: null });
    await call(UPDATES, "GET", `/updates?conversationId=${id}`, "admin");
    expect(askWhoOrdered).not.toHaveBeenCalled();
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "conversation.customer_linked"));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ contactId: (await contactOf(id)).id, customerId: "liisa", answer: "CUSTOMER" });
  });

  it("needs customers.write to share the number or give it to a new owner, and then changes nothing", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    const before = { customers: await database.select().from(customers), contact: await contactOf(id) };
    for (const kind of ["SHARED", "NEW_OWNER"]) {
      expect(await answer("clerk", id, { expectedVersion: 1, answer: { answer: kind, customerId: "liisa", version: 1 } })).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    }
    expect({ customers: await database.select().from(customers), contact: await contactOf(id) }).toEqual(before);
    expect(await inboxAudit()).toEqual([]);
    expect((await answer("staff", id, { expectedVersion: 1, answer: { answer: "NEW_OWNER", customerId: "liisa", version: 1 } })).status).toBe(200);
    const owner = await database.query.customers.findFirst({ where: eq(customers.mobile, "+358405550111") });
    expect(owner).toMatchObject({ name: "Pekka Niemi" });
    expect(await contactOf(id)).toMatchObject({ customerId: owner!.id, linkStatus: "LINKED", linkedBy: "staff" });
  });

  it("unlinks with Not them, and Undo brings back the earlier link as it was, also unchecked", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    const before = await contactOf(id);
    expect(before).toMatchObject({ customerId: "liisa", linkStatus: "LINKED", linkedBy: "system" });
    expect(await answer("staff", id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } })).toMatchObject({ status: 200, body: { data: { customerId: null, contact: { version: 2 } } } });
    expect(await contactOf(id)).toMatchObject({ customerId: null, linkStatus: "UNLINKED", linkedBy: "staff" });
    // Only the person who unlinked can undo it.
    expect(await answer("admin", id, { expectedVersion: 2, answer: { answer: "UNDO" } })).toMatchObject({ status: 409, body: { code: "NOTHING_TO_UNDO" } });
    expect((await answer("staff", id, { expectedVersion: 2, answer: { answer: "UNDO" } })).status).toBe(200);
    expect(await contactOf(id)).toMatchObject({ customerId: "liisa", linkStatus: "LINKED", linkedBy: "system", linkedAt: before.linkedAt, version: 3 });
    expect((await detail("admin", id)).body.data).toMatchObject({ customerLink: { checked: false }, question: { kind: "OWNER" } });
    // Undo works once: the unlink it undid is older than the contact now.
    expect(await answer("staff", id, { expectedVersion: 3, answer: { answer: "UNDO" } })).toMatchObject({ status: 409, body: { code: "NOTHING_TO_UNDO" } });
    expect((await inboxAudit()).map(({ action }) => action)).toEqual(["conversation.customer_unlinked", "conversation.customer_linked"]);
  });

  it("asks again after Not them, so staff can say who it is", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    expect((await answer("staff", id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } })).status).toBe(200);
    expect((await detail("staff", id)).body.data).toMatchObject({ customer: null, customerLink: { status: "UNLINKED", checked: true }, question: { kind: "OWNER", customer: { id: "liisa" } } });
    expect((await answer("staff", id, { expectedVersion: 2, answer: { answer: "NEW_OWNER", customerId: "liisa", version: 1 } })).status).toBe(200);
    const owner = await database.query.customers.findFirst({ where: eq(customers.mobile, "+358405550111") });
    expect(owner).toMatchObject({ name: "Pekka Niemi" });
    expect(await contactOf(id)).toMatchObject({ customerId: owner!.id, linkStatus: "LINKED", linkedBy: "staff" });
    expect((await detail("staff", id)).body.data.question).toBeNull();
  });

  it("asks nothing about a customer that this message made, and asks when somebody else writes with the number", async () => {
    const { conversationId: id } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    expect((await detail("staff", id)).body.data).toMatchObject({ customer: { name: "Kaisa Virta" }, madeHere: true, question: null, canChangeCustomers: true });
    const { conversationId: other } = await write("timo", "Hei", { name: "Timo Ranta", phone: "040 555 0101" });
    expect((await detail("clerk", other)).body.data).toMatchObject({ customer: { name: "Kaisa Virta" }, madeHere: false, question: { kind: "OWNER" }, canChangeCustomers: false });
    const hidden = (await detail("reader", other)).body.data;
    for (const field of ["customer", "question", "madeHere", "canChangeCustomers"]) expect(hidden).not.toHaveProperty(field);
  });

  it("still asks after the customer was joined with a newer profile", async () => {
    const { conversationId: id } = await pekkaWithLiisasNumber();
    await database.insert(customers).values({ id: "liisa-2", shopId: "shop-main", name: "Liisa Koski", email: "liisa@example.test", createdAt: "2999-01-01T00:00:00.000Z", updatedAt: "2999-01-01T00:00:00.000Z" });
    await mergeCustomers(database, "liisa", "liisa-2", "admin", "Same person", { keepOtherName: false, confirmProfilePrecedence: true, primaryVersion: 1, duplicateVersion: 1 });
    expect((await detail("staff", id)).body.data).toMatchObject({ customer: { id: "liisa" }, madeHere: false, question: { kind: "OWNER" } });
  });

  it("refuses to link a visitor who left no number", async () => {
    const { conversationId: id } = await write("anon", "Hei");
    expect(await answer("admin", id, { expectedVersion: 1, answer: { answer: "NEW_CUSTOMER", customerIds: [] } })).toMatchObject({ status: 422, body: { fieldErrors: { answer: "NO_NUMBER" } } });
  });
});

describe("blocking", () => {
  it("closes the conversation, so it leaves Needs reply, and unblocking leaves it closed", async () => {
    const { conversationId: id } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    await write("pia", "Hei", { name: "Pia Laine", phone: "040 555 0102" });
    expect((await list("manager")).body.data.summary.needs_reply).toBe(2);
    const { contact } = (await detail("manager", id)).body.data;
    expect(await call(BLOCK, "POST", `/contacts/${contact.id}/block`, "manager", { expectedVersion: contact.version }, contact.id)).toMatchObject({ status: 200, body: { data: { version: 2 } } });
    expect((await list("manager")).body.data.summary).toMatchObject({ needs_reply: 1, closed: 1 });
    expect((await list("manager", "?view=closed")).body.data.items).toMatchObject([{ id, blocked: true }]);
    expect((await detail("manager", id)).body.data.reply).toEqual({ allowed: false, reason: "BLOCKED" });
    expect(await call(CHANGE, "PATCH", `/conversations/${id}`, "manager", { action: "reopen", expectedVersion: (await conversation(id)).version }, id)).toMatchObject({ status: 409, body: { code: "CONTACT_BLOCKED" } });
    // Later would open it as waiting when the time comes, and nobody could answer.
    const later = new Date(Date.now() + 3_600_000).toISOString();
    expect(await call(CHANGE, "PATCH", `/conversations/${id}`, "manager", { action: "snooze", until: later, expectedVersion: (await conversation(id)).version }, id)).toMatchObject({ status: 409, body: { code: "CONTACT_BLOCKED" } });
    // A call can be written down, and the conversation stays closed.
    expect((await call(NOTE, "POST", `/conversations/${id}/notes`, "manager", { kind: "CALL", body: "Soitin", idempotencyKey: key() }, id)).status).toBe(201);
    expect(await conversation(id)).toMatchObject({ status: "CLOSED", waitingSince: null, snoozedUntil: null });
    expect((await list("manager")).body.data.summary).toMatchObject({ needs_reply: 1, closed: 1 });
    await expect(write("kaisa", "Haloo?")).rejects.toMatchObject({ code: "CONTACT_BLOCKED" });

    expect((await call(UNBLOCK, "DELETE", `/contacts/${contact.id}/block`, "manager", { expectedVersion: 2 }, contact.id)).status).toBe(200);
    expect(await conversation(id)).toMatchObject({ status: "CLOSED" });
    expect(await contactOf(id)).toMatchObject({ blockedAt: null, version: 3 });
    const audit = await inboxAudit();
    expect(audit.map(({ action, entityType, entityId }) => [action, entityType, entityId])).toEqual([["contact.blocked", "conversation", id], ["contact.unblocked", "conversation", id]]);
  });
});

describe("deleting", () => {
  it("refuses while the customer has a hold, then deletes the conversation and keeps the customer", async () => {
    const { conversationId: id } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    const { customerId } = await contactOf(id);
    const { version } = await conversation(id);
    await database.update(customers).set({ retentionHoldUntil: "2999-01-01" }).where(eq(customers.id, customerId!));
    expect(await call(REMOVE, "DELETE", `/conversations/${id}`, "manager", { expectedVersion: version, reason: "Asiakas pyysi" }, id)).toMatchObject({ status: 409, body: { code: "CUSTOMER_RETENTION_HOLD_ACTIVE" } });
    await database.update(customers).set({ retentionHoldUntil: null }).where(eq(customers.id, customerId!));
    expect(await call(REMOVE, "DELETE", `/conversations/${id}`, "manager", { expectedVersion: version, reason: "Asiakas pyysi" }, id)).toMatchObject({ status: 200, body: { data: null } });
    expect(await database.select().from(conversations)).toEqual([]);
    expect(await database.select().from(messages)).toEqual([]);
    expect(await database.select().from(channelContacts)).toEqual([]);
    expect(await database.select({ id: customers.id }).from(customers)).toEqual([{ id: customerId }]);
    const [entry] = await inboxAudit();
    expect(entry).toMatchObject({ action: "conversation.deleted", entityType: "conversation", entityId: id, actor: "manager" });
    expect(JSON.parse(entry.detailsJson!)).toEqual({ contactId: expect.any(String), customerId, reason: "Asiakas pyysi" });
  });
});

describe("storage", () => {
  it("hides messages past their 24 months in the list, the detail, the messages and the search, unless the customer has a hold", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const day = (date: string, offset: number) => new Date(Date.parse(`${date}T12:00:00.000Z`) + offset * 86_400_000);
    const tooOld = day(addCalendarMonths(today, -24), -1);
    const kept = day(addCalendarMonths(today, -24), 1);
    const { conversationId: both } = await write("kaisa", "vanhavanha", { name: "Kaisa Virta", phone: "040 555 0101", now: tooOld });
    await write("kaisa", "tuoretta", { now: kept });
    const { conversationId: old } = await write("pia", "unohdettu", { name: "Pia Laine", phone: "040 555 0102", now: tooOld });
    const bodies = async (id: string) => (await call(MESSAGES, "GET", `/conversations/${id}/messages`, "admin", undefined, id)).body.data.items.map((item: { body: string }) => item.body);

    expect((await list("admin", "?view=all")).body.data.items.map((item: { id: string }) => item.id)).toEqual([both]);
    expect(await bodies(both)).toEqual(["tuoretta"]);
    expect((await detail("admin", old)).status).toBe(404);
    expect((await call(MESSAGES, "GET", `/conversations/${old}/messages`, "admin", undefined, old)).status).toBe(404);
    expect((await list("admin", "?view=all&q=vanhavanha")).body.data.total).toBe(0);
    expect((await list("admin", "?view=all&q=tuoretta")).body.data.total).toBe(1);

    await database.update(customers).set({ retentionHoldUntil: "2999-01-01" });
    expect((await list("admin", "?view=all")).body.data.total).toBe(2);
    expect(await bodies(both)).toEqual(["tuoretta", "vanhavanha"]);
    expect((await detail("admin", old)).status).toBe(200);
    expect((await list("admin", "?view=all&q=vanhavanha")).body.data.total).toBe(1);
  });

  it("deletes messages past their 24 months when somebody opens the inbox, not when it asks again", async () => {
    const { token } = (await call(UPDATES, "GET", "/updates", "staff")).body.data;
    const tooOld = new Date(`${addCalendarMonths(new Date().toISOString().slice(0, 10), -25)}T10:00:00.000Z`);
    await write("pia", "unohdettu", { name: "Pia Laine", phone: "040 555 0102", now: tooOld });
    await call(UPDATES, "GET", `/updates?since=${token}`, "staff");
    expect(await database.select().from(messages)).toHaveLength(1);
    await call(UPDATES, "GET", "/updates", "staff");
    expect(await database.select().from(messages)).toEqual([]);
    const [entry] = await database.select().from(auditEntries).where(eq(auditEntries.action, "data.cleaned_up"));
    expect(JSON.parse(entry.detailsJson!)).toEqual({ startedBy: "INBOX", inboxMessages: 1 });
  });
});

describe("the menu", () => {
  it("counts people who wait like the list, with one query that writes nothing", async () => {
    expect(await hasConversations(database, "shop-main")).toBe(false);
    expect(await countNeedingReply(database, as("admin"))).toBe(0);
    const waits = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    await write("kaisa", "Onko mustikoita?");
    const later = await write("sari", "Hei");
    const answered = await write("tom", "Hello");
    const closed = await write("marja", "Kiitos");
    // Older than 24 months: never shown, and counted only while the customer has a hold.
    const old = await write("vanha", "Hei", { name: "Ville Vanha", phone: "040 555 0109", now: new Date(`${addCalendarMonths(new Date().toISOString().slice(0, 10), -25)}T10:00:00.000Z`) });
    const now = Date.now();
    await snoozeConversation(database, as("admin"), later.conversationId, { until: new Date(now + 3 * 3_600_000).toISOString(), expectedVersion: (await conversation(later.conversationId)).version });
    await sendReply(database, as("admin"), answered.conversationId, { body: "Yes", idempotencyKey: key(), lastSeenMessageId: answered.messageId });
    await call(CHANGE, "PATCH", `/conversations/${closed.conversationId}`, "admin", { action: "close", expectedVersion: (await conversation(closed.conversationId)).version }, closed.conversationId);
    expect(await hasConversations(database, "shop-main")).toBe(true);
    expect(await hasConversations(database, "shop-other")).toBe(false);

    const select = vi.spyOn(database, "select");
    const update = vi.spyOn(database, "update");
    expect(await countNeedingReply(database, as("admin"))).toBe(1);
    expect(select).toHaveBeenCalledTimes(1);
    // The answer nobody saw in 10 minutes, then the later time.
    expect(await countNeedingReply(database, as("admin"), new Date(now + 11 * 60_000))).toBe(2);
    const evening = new Date(now + 4 * 3_600_000);
    expect(await countNeedingReply(database, as("admin"), evening)).toBe(3);
    expect(update).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect((await conversation(later.conversationId)).status).toBe("SNOOZED");
    await database.update(customers).set({ retentionHoldUntil: "2999-01-01" }).where(eq(customers.id, (await contactOf(old.conversationId)).customerId!));
    expect(await countNeedingReply(database, as("admin"), evening)).toBe(4);
    const { summary } = await listConversations(database, as("admin"), { q: "", page: 1, pageSize: 25, offset: 0 }, "needs_reply", everything, evening);
    expect(summary.needs_reply).toBe(4);
    expect((await conversation(waits.conversationId)).status).toBe("OPEN");
  });

  it("follows inbox.read", async () => {
    await write("kaisa", "Hei");
    expect((await call(SUMMARY, "GET", "/navigation-summary", "staff")).body.data.inboxCount).toBe(1);
    expect((await call(SUMMARY, "GET", "/navigation-summary", "content")).body.data).not.toHaveProperty("inboxCount");
  });
});

describe("updates", () => {
  const input = (conversationId?: string, since?: string) => ({ query: { q: "", page: 1, pageSize: 25, offset: 0 }, view: "needs_reply" as const, conversationId, since });

  it("sends nothing while nothing changed, and the screen when it did", async () => {
    const { conversationId: id } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    const first = await call(UPDATES, "GET", `/updates?conversationId=${id}`, "admin");
    expect(first.body.data).toMatchObject({ changed: true, list: { items: [{ id }] }, conversation: { detail: { id }, messages: { items: [{ body: "Hei" }] } } });
    // For the ready texts, and who sees Block and Delete (#1204).
    expect(first.body.data).toMatchObject({ canReply: true, canManage: true, conversation: { detail: { pickup: { fi: { name: "T", address: "T", time: "20:00" }, en: { name: "T" } } } } });
    expect((await call(UPDATES, "GET", "/updates", "staff")).body.data).toMatchObject({ canReply: true, canManage: false });
    expect((await call(UPDATES, "GET", `/updates?conversationId=${id}&since=${first.body.data.token}`, "admin")).body.data).toEqual({ changed: false, token: first.body.data.token });
    await write("kaisa", "Haloo?");
    expect((await call(UPDATES, "GET", `/updates?conversationId=${id}&since=${first.body.data.token}`, "admin")).body.data.changed).toBe(true);
  });

  it("catches what does not change the conversation: an answer not seen, the link, the block, a new name and a deletion", async () => {
    const { conversationId: id, messageId } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    await sendReply(database, as("admin"), id, { body: "Kyllä", idempotencyKey: key(), lastSeenMessageId: messageId });
    const start = Date.now();
    const at = (minutes: number) => new Date(start + minutes * 60_000);
    const look = (since: string | undefined, minutes = 1) => inboxUpdates(database, as("admin"), input(id, since), everything, at(minutes));
    let { token } = await look(undefined);
    expect(await look(token, 5)).toMatchObject({ changed: false });

    // Ten minutes later the website answer nobody saw is back under Needs reply.
    const unseen = await look(token, 11);
    expect(unseen).toMatchObject({ changed: true, list: { items: [{ id, answerNotSeen: true }] } });
    token = unseen.token;

    const steps: Array<() => Promise<unknown>> = [
      () => answerWhoIsWriting(database, as("admin"), id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } }),
      () => answerWhoIsWriting(database, as("admin"), id, { expectedVersion: 2, answer: { answer: "UNDO" } }),
      () => database.update(customers).set({ name: "Kaisa Virta-Koski" }),
      () => database.update(users).set({ displayName: "Uusi nimi" }).where(eq(users.id, "admin")),
      () => database.update(channelContacts).set({ blockedAt: new Date().toISOString() }),
    ];
    for (const step of steps) {
      await step();
      const next = await look(token, 12);
      expect(next.changed).toBe(true);
      token = next.token;
    }
    await database.delete(messages);
    await database.delete(conversations);
    expect(await look(token, 12)).toMatchObject({ changed: true, conversation: null, list: { items: [] } });
  });

  it("wakes a conversation whose later time ended", async () => {
    const { conversationId: id } = await write("kaisa", "Hei", { name: "Kaisa Virta", phone: "040 555 0101" });
    const now = new Date();
    await snoozeConversation(database, as("admin"), id, { expectedVersion: (await conversation(id)).version, until: new Date(now.getTime() + 3_600_000).toISOString() }, now);
    const { token } = await inboxUpdates(database, as("admin"), input(id), everything, new Date(now.getTime() + 1_800_000));
    const woken = await inboxUpdates(database, as("admin"), input(id, token), everything, new Date(now.getTime() + 7_200_000));
    expect(woken).toMatchObject({ changed: true, list: { items: [{ id, status: "OPEN" }] } });
    expect(await conversation(id)).toMatchObject({ status: "OPEN" });
  });
});

describe("privacy", () => {
  it("puts no name, message text or search words into logs, errors or the audit log", async () => {
    const logged: unknown[] = [];
    for (const method of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => { logged.push(args); });
    const { conversationId: id, messageId } = await write("zyx", "Sentinelbody kysyy", { name: "Sentinelname Zyx", phone: "040 555 0177" });
    const responses = [
      await list("admin", "?view=all&q=Sentinelquery"),
      await list("admin", "?view=all&q=Sentinelname"),
      await call(REPLY, "POST", `/conversations/${id}/messages`, "admin", { body: "Sentinelreply", idempotencyKey: key(), lastSeenMessageId: messageId }, id),
      await call(REPLY, "POST", `/conversations/${id}/messages`, "admin", { body: `Sentinelreply ${"x".repeat(5000)}`, idempotencyKey: key(), lastSeenMessageId: messageId }, id),
      await call(REPLY, "POST", `/conversations/${id}/messages`, "admin", { body: "Sentinelreply", idempotencyKey: key(), lastSeenMessageId: "Sentinelbody" }, id),
      await answer("admin", id, { expectedVersion: 1, answer: { answer: "NOT_THEM" } }),
      await call(REMOVE, "DELETE", `/conversations/${id}`, "admin", { expectedVersion: 9, reason: "Roskaviesti" }, id),
    ];
    const errors = responses.filter(({ status }) => status >= 400).map(({ body }) => body);
    expect(errors).toHaveLength(3);
    const audit = await database.select().from(auditEntries);
    expect(audit.filter(({ entityType }) => entityType === "conversation").length).toBeGreaterThan(0);
    for (const text of [JSON.stringify(logged), JSON.stringify(errors), JSON.stringify(audit)]) {
      for (const sentinel of ["Sentinelbody", "Sentinelname", "Sentinelquery", "Sentinelreply", "555 0177", "5550177"]) expect(text).not.toContain(sentinel);
    }
  });
});

describe("watching today", () => {
  const watch = (who: Person | "", body: unknown) => call(WATCH, "PUT", "/watch", who, body);
  const stop = (who: Person | "") => call(STOP, "DELETE", "/watch", who);
  const watcher = async (who: Person = "admin") => (await list(who)).body.data.watcher;

  it("takes the person from the login; the first press counts, Take over needs who was shown, and only the watcher stops", async () => {
    const [{ name }] = await database.select({ name: users.displayName }).from(users).where(eq(users.id, "staff"));
    expect(await watcher()).toBeNull();
    expect(await watch("staff", { shown: null })).toMatchObject({ status: 200, body: { data: { userId: "staff", name } } });
    expect(await watcher("reader")).toMatchObject({ userId: "staff", name });
    // Pressing again changes nothing.
    expect((await watch("staff", { shown: null })).status).toBe(200);
    // A colleague who still saw nobody is told who watches.
    expect(await watch("manager", { shown: null })).toMatchObject({ status: 409, body: { code: "WATCH_CHANGED", detail: { watcher: { userId: "staff" } } } });
    expect(await watch("manager", { shown: "staff" })).toMatchObject({ status: 200, body: { data: { userId: "manager" } } });
    // A take-over of somebody who no longer watches is refused.
    expect(await watch("admin", { shown: "staff" })).toMatchObject({ status: 409, body: { code: "WATCH_CHANGED", detail: { watcher: { userId: "manager" } } } });
    expect(await stop("staff")).toMatchObject({ status: 409, body: { code: "WATCH_CHANGED" } });
    expect(await watcher()).toMatchObject({ userId: "manager" });
    expect(await stop("manager")).toMatchObject({ status: 200, body: { data: null } });
    expect(await watcher()).toBeNull();
    expect((await stop("manager")).status).toBe(200);
  });

  it("needs inbox.reply and never takes a name from the page", async () => {
    expect((await watch("", { shown: null })).status).toBe(401);
    expect((await stop("")).status).toBe(401);
    expect((await watch("content", { shown: null })).status).toBe(403);
    expect((await stop("content")).status).toBe(403);
    expect((await watch("staff", { shown: null, userId: "admin" })).status).toBe(422);
    expect((await watch("staff", { shown: null, name: "Joku" })).status).toBe(422);
    expect((await watch("staff", "{")).status).toBe(422);
    expect(await database.select().from(inboxWatch)).toEqual([]);
  });

  it("lasts the shop's day, and the next press forgets earlier days", async () => {
    // 22:30 in UTC is already the next day in Helsinki.
    const evening = new Date("2027-07-01T22:30:00.000Z");
    await watchToday(database, as("staff"), { shown: null }, evening);
    expect(await database.select({ date: inboxWatch.date }).from(inboxWatch)).toEqual([{ date: "2027-07-02" }]);
    const shownAt = async (at: Date) => (await listConversations(database, as("admin"), { q: "", page: 1, pageSize: 25, offset: 0 }, "needs_reply", everything, at)).watcher;
    expect(await shownAt(new Date("2027-07-02T20:59:00.000Z"))).toMatchObject({ userId: "staff" });
    expect(await shownAt(new Date("2027-07-02T21:00:00.000Z"))).toBeNull();
    await watchToday(database, as("manager"), { shown: null }, new Date("2027-07-03T08:00:00.000Z"));
    expect(await database.select({ date: inboxWatch.date, userId: inboxWatch.userId }).from(inboxWatch)).toEqual([{ date: "2027-07-03", userId: "manager" }]);
  });

  it("shows in the updates", async () => {
    const first = (await call(UPDATES, "GET", "/updates", "admin")).body.data;
    await watch("staff", { shown: null });
    const next = (await call(UPDATES, "GET", `/updates?since=${first.token}`, "admin")).body.data;
    expect(next).toMatchObject({ changed: true, list: { watcher: { userId: "staff" } } });
  });
});

describe("the dashboard and the bell (#1203)", () => {
  const dashboard = async (who: Person) => (await call(DASHBOARD, "GET", "/../dashboard", who)).body.data;
  const bell = async (who: Person) => (await call(NOTIFICATIONS, "GET", "/../notifications?state=ALL", who)).body.data;
  const unread = async (who: Person) => (await call(SUMMARY, "GET", "/../navigation-summary", who)).body.data.unreadCount;
  /** The clerk loses the inbox. A changed right ends the session, so they sign in again. */
  async function withoutInbox() {
    await setTestPermission(database, { userId: "clerk", permission: "inbox.read", granted: false });
    cookies.clerk = (await authenticatedTestRequest(database, "clerk@example.test", password)).headers.get("cookie")!;
  }

  it("shows nothing before the first conversation, then who waits, by the reader's rights, and whether nobody watches", async () => {
    await withoutInbox();
    expect(await dashboard("staff")).not.toHaveProperty("inbox");

    const now = Date.now();
    await pekkaWithLiisasNumber();
    await database.insert(customers).values({ id: "sari", shopId: "shop-main", name: "Sari Anneli Niemi", mobile: "+358405550222", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
    const sari = await write("sari", "Hei", { name: "Sari Niemi", phone: "040 555 0222", now: new Date(now - 60 * 60_000) });
    const olli = await write("olli", "Moi", { name: "Olli Salo", now: new Date(now - 2 * 60 * 60_000) });
    await sendReply(database, as("staff"), olli.conversationId, { idempotencyKey: key(), body: "Kyllä", lastSeenMessageId: olli.messageId });
    await database.update(messages).set({ createdAt: new Date(now - 30 * 60_000).toISOString() }).where(eq(messages.direction, "OUT"));
    const answered = await write("eeva", "Kiitos", { name: "Eeva Aho" });
    await closeConversation(database, as("staff"), answered.conversationId, { expectedVersion: (await conversation(answered.conversationId)).version });

    // While customers cannot write, nobody has to watch, but those who wrote still wait (#1205).
    for (const off of [{ chatEnabled: false, chatStaffEnabled: false }, { chatEnabled: true, chatStaffEnabled: false }, { chatEnabled: false, chatStaffEnabled: true }]) {
      await database.update(shops).set(off).where(eq(shops.id, "shop-main"));
      expect((await dashboard("staff")).inbox).toMatchObject({ total: 3, nobodyWatches: false });
    }
    await database.update(shops).set({ chatEnabled: true, chatStaffEnabled: true }).where(eq(shops.id, "shop-main"));
    const { inbox } = await dashboard("staff");
    expect(inbox).toMatchObject({ total: 3, nobodyWatches: true });
    expect(inbox.items.find(({ id }: { id: string }) => id === sari.conversationId)).toEqual({ id: sari.conversationId, name: "Sari Anneli Niemi", answerNotSeen: false, late: false });
    expect(inbox.items.map(({ answerNotSeen }: { answerNotSeen: boolean }) => answerNotSeen).filter(Boolean)).toHaveLength(1);
    expect((await dashboard("reader")).inbox.items.map(({ name }: { name: string }) => name).sort()).toEqual(["Olli Salo", "Pekka Niemi", "Sari Niemi"]);
    expect(await dashboard("clerk")).not.toHaveProperty("inbox");

    await watchToday(database, as("staff"), { shown: null });
    expect((await dashboard("staff")).inbox.nobodyWatches).toBe(false);
  });

  it("rings once when a conversation starts and when a closed one opens again, and never says who wrote or what", async () => {
    await withoutInbox();
    const { conversationId: id } = await write("kaisa", "Salainen viesti", { name: "Kaisa Virta", phone: "040 555 0101" });
    await write("kaisa", "Vielä yksi");
    const alerts = () => database.select().from(notifications);
    expect(await alerts()).toHaveLength(1);
    await closeConversation(database, as("staff"), id, { expectedVersion: (await conversation(id)).version });
    await write("kaisa", "Uusi kysymys");
    expect(await alerts()).toHaveLength(2);
    // Every field in full: nothing in it can be the name, the number or the text.
    const started = await database.select({ id: messages.id, body: messages.body }).from(messages).where(eq(messages.conversationId, id));
    const alertOf = (body: string) => ({ id: expect.any(String), shopId: "shop-main", eventKey: `conversation:${id}:${started.find((message) => message.body === body)!.id}`, category: "NEW_CONVERSATION", title: "New conversation", body: "Somebody wrote in the website chat.", orderId: null, pickerId: null, createdAt: expect.any(String) });
    expect(await alerts()).toEqual([alertOf("Salainen viesti"), alertOf("Uusi kysymys")]);

    expect((await bell("staff")).items[0]).toMatchObject({ category: "NEW_CONVERSATION", title: "New conversation", deepLink: "/admin/inbox" });
    expect(await unread("staff")).toBe(2);
    expect(await bell("clerk")).toMatchObject({ items: [], unreadCount: 0, allCount: 0, categories: [] });
    expect(await unread("clerk")).toBe(0);

    // The inbox left the menu with its last conversation, so its alerts leave too.
    const { version } = await conversation(id);
    expect((await call(REMOVE, "DELETE", `/conversations/${id}`, "manager", { expectedVersion: version, reason: "Roskaviesti" }, id)).status).toBe(200);
    expect(await bell("staff")).toMatchObject({ items: [], unreadCount: 0, allCount: 0 });
    expect(await unread("staff")).toBe(0);
    expect(await dashboard("staff")).not.toHaveProperty("inbox");
  });
});
