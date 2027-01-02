import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE as endRoute, GET as readRoute } from "@/app/api/public/chat/conversation/route";
import { POST as nextRoute } from "@/app/api/public/chat/conversation/messages/route";
import { POST as seenRoute } from "@/app/api/public/chat/conversation/seen/route";
import { POST as firstRoute } from "@/app/api/public/chat/conversations/route";
import { GET as startRoute } from "@/app/api/public/chat/start/route";
import { createDatabaseConnection, db, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, channelContacts, conversations, customerIdentityKeys, customers, messages, requestLimitKeys, requestLimits, shops, users } from "@/db/schema";
import { blockContact } from "@/domain/inbox/contacts";
import { closeConversation, sendReply, snoozeConversation, writeNote } from "@/domain/inbox/conversations";
import { getConversation } from "@/domain/inbox/views";
import { resetEnvForTests } from "@/lib/env";

const SHOP = "shop-main";
const directory = mkdtempSync(join(tmpdir(), "metsanilo-chat-staff-"));
let database: Database;
let closeDatabase: () => void;
let number = 0;

const use = (values: Record<string, string>) => { Object.assign(process.env, values); resetEnvForTests(); };
const shop = (id: string) => ({ id, slug: id, nameFi: "Kauppa", nameEn: "Shop", timezone: "Europe/Helsinki", active: true, chatEnabled: true, chatStaffEnabled: true, contactPhone: "+358401234567", pickupNameFi: "Nouto", pickupNameEn: "Pickup", pickupAddress: "Tie 1", pickupInstructionsFi: "", pickupInstructionsEn: "" });
const anna = { actor: { id: "anna", role: "STAFF", shopId: SHOP }, shop: { id: SHOP } } as const;

const keyOf = (value: number) => value.toString(16).padStart(64, "0");
const first = (extra: object = {}) => ({ visitorKey: keyOf(++number), idempotencyKey: `first-message-${String(number).padStart(6, "0")}`, message: "Voiko joku muu hakea varaukseni?", name: "Aino Laine", phone: "040 555 0110", trail: [], ...extra });
const next = (message = "Kiitos!") => ({ message, idempotencyKey: `next-message-${String(++number).padStart(6, "0")}` });

type Sent = { key?: string; origin?: string | null; address?: string; https?: boolean; site?: string };
async function call(route: (request: Request) => Promise<Response>, method: string, body?: unknown, { key, origin = "http://localhost", address = `198.51.100.${++number % 250}`, https, site }: Sent = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": address, host: "localhost" };
  if (origin) headers.origin = origin;
  if (key) headers.cookie = `other=1; metsanilo-chat=${key}`;
  if (site) headers["sec-fetch-site"] = site;
  const response = await route(new Request(`${https ? "https" : "http"}://localhost/api/public/chat/x`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }));
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, cookie: response.headers.get("set-cookie"), body: await response.json() };
}
const start = (body: object | string, sent?: Sent) => call(firstRoute, "POST", body, sent);
const write = (key: string | undefined, body: object = next(), sent: Sent = {}) => call(nextRoute, "POST", body, { ...sent, key });
const read = (key?: string, sent: Sent = {}) => call(readRoute, "GET", undefined, { ...sent, key });
const seen = (key: string | undefined, messageId: string, sent: Sent = {}) => call(seenRoute, "POST", { messageId }, { ...sent, key });
const end = (key?: string, sent: Sent = {}) => call(endRoute, "DELETE", undefined, { ...sent, key });
const rows = () => database.select().from(messages);
const answer = async (body = "Kyllä voi.") => {
  // Staff answer later than the message, or the two have the same time and no order.
  vi.setSystemTime(Date.now() + 1_000);
  const [last] = await database.select().from(messages).where(eq(messages.direction, "IN")).orderBy(messages.createdAt).limit(1);
  return (await sendReply(database, anna, last.conversationId, { body, idempotencyKey: `reply-${++number}`, lastSeenMessageId: last.id, sendAnyway: true })).message;
};
const texts = ({ body }: Awaited<ReturnType<typeof read>>) => body.data.messages.map(({ from, text }: { from: string; text: string }) => [from, text]);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const url = `file:${join(directory, "test.db")}`;
  use({ TURSO_DATABASE_URL: url, SHOP_ID: SHOP });
  resetDatabaseForTests();
  const connection = createDatabaseConnection(url);
  database = connection.database;
  closeDatabase = connection.close;
  await migrate(database, { migrationsFolder: "./drizzle" });
  await database.insert(shops).values([shop(SHOP), shop("shop-other")]);
  await database.insert(users).values({ id: "anna", shopId: SHOP, email: "anna@example.test", displayName: "Anna Secretname", role: "STAFF", active: true, createdAt: "2026-01-01T00:00:00.000Z" });
});
beforeEach(async () => {
  vi.setSystemTime(new Date("2027-07-10T09:00:00.000Z"));
  use({ SHOP_ID: SHOP });
  await database.update(shops).set({ chatEnabled: true, chatStaffEnabled: true });
  for (const table of [messages, conversations, channelContacts, customerIdentityKeys, customers, auditEntries, requestLimits, requestLimitKeys]) await database.delete(table);
});
afterAll(() => {
  vi.useRealTimers();
  resetEnvForTests();
  closeDatabase();
  rmSync(directory, { recursive: true, force: true });
});

describe("the first message to staff (#1205)", () => {
  it("opens a conversation, saves what the bot was asked and sets one cookie that scripts cannot read", async () => {
    const message = first({ trail: [{ question: "Mistä haen marjat?", topic: "pickup" }, { question: "Onko teillä hilloa?", topic: null }] });
    const { status, cookie, body } = await start(message);
    expect(status).toBe(201);
    expect(cookie).toBe(`metsanilo-chat=${message.visitorKey}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
    expect((await start(first(), { https: true })).cookie).toMatch(/; Secure$/);
    expect(body.data).toEqual({ messages: [{ id: expect.any(String), from: "CUSTOMER", text: message.message, sentAt: "2027-07-10T09:00:00.000Z" }], unseen: 0, canWrite: true, late: false });
    const [saved] = await rows();
    expect(JSON.parse(saved.metaJson!)).toEqual({ asked: message.trail, madeCustomer: expect.any(String) });
    expect(await database.select({ waitingSince: conversations.waitingSince }).from(conversations)).toContainEqual({ waitingSince: "2027-07-10T09:00:00.000Z" });
  });

  it("keeps the key itself nowhere: not in the database, an answer or an error", async () => {
    const message = first();
    const answers = [await start(message), await start({ ...message, message: "Muuta" }), await start({ ...message, visitorKey: `${message.visitorKey}zz` }), await read(message.visitorKey)];
    const kept = JSON.stringify([answers.map(({ body }) => body), await rows(), await database.select().from(channelContacts), await database.select().from(auditEntries)]);
    expect(kept).not.toContain(message.visitorKey);
  });

  it("needs a message, a name and a number, and refuses a key of another shape and topics it does not know", async () => {
    const wrong: Array<[object, string]> = [
      [{ message: "  " }, "message"], [{ message: "x".repeat(1001) }, "message"], [{ name: "" }, "name"], [{ phone: "" }, "phone"], [{ phone: "12" }, "mobile"],
      [{ visitorKey: "short" }, "visitorKey"], [{ visitorKey: "G".repeat(64) }, "visitorKey"],
      [{ trail: [{ question: "Hinta?", topic: "We promise 1 €" }] }, "trail.0.topic"], [{ trail: Array.from({ length: 11 }, () => ({ question: "Hinta?", topic: null })) }, "trail"],
    ];
    for (const [change, field] of wrong) {
      const { status, cookie, body } = await start(first(change));
      expect([status, cookie, Object.keys(body.fieldErrors)], JSON.stringify(change).slice(0, 60)).toEqual([422, null, [field]]);
    }
    expect((await start(first({ trail: [{ question: "Hinta?", topic: null, answer: "Ilmainen" }] }))).status).toBe(422);
    expect((await start("x".repeat(17_000))).status).toBe(413);
    expect(await rows()).toEqual([]);
  });

  it("answers the same for a new number, a saved one with another name and one that two customers have", async () => {
    const saved = (id: string, mobile: string) => ({ id, shopId: SHOP, name: "Pekka Virtanen", mobile, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" });
    await database.insert(customers).values([saved("one", "+358405550111"), saved("two", "+358405550112"), saved("three", "+358405550112")]);
    const answers = [];
    for (const phone of ["040 555 0110", "040 555 0111", "040 555 0112"]) {
      const { status, body } = await start(first({ phone }));
      answers.push({ status, data: { ...body.data, messages: body.data.messages.map((message: object) => ({ ...message, id: "" })) } });
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    // And nothing saved about them changed.
    expect((await database.select().from(customers).where(eq(customers.id, "one")))[0]).toMatchObject({ name: "Pekka Virtanen", version: 1 });
  });

  it("makes one customer of a new number that two browsers send at once, and one message of one sent twice at once", async () => {
    const twice = first();
    // All three pass every earlier check before the first one saves. The database then lets one write at a time, as Turso does.
    const run = db().transaction.bind(db());
    const waiting: Array<() => Promise<void>> = [];
    const spy = vi.spyOn(db(), "transaction").mockImplementation((save) => new Promise((resolve, reject) => {
      waiting.push(() => run(save).then(resolve as (value: unknown) => void, reject));
      if (waiting.length === 3) void waiting.reduce((before, next) => before.then(next), Promise.resolve());
    }));
    const answers = await Promise.all([start(twice), start(twice), start(first())]);
    spy.mockRestore();
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect(await database.$count(customers)).toBe(1);
    expect(await database.$count(conversations)).toBe(2);
    expect(await database.$count(messages)).toBe(2);
  });

  it("gives the same conversation when the same message comes again, and neither shows nor adds to it for any other", async () => {
    const message = first();
    await start(message);
    await answer("Vain Ainolle");
    expect(texts(await start(message))).toEqual([["CUSTOMER", message.message], ["STAFF", "Vain Ainolle"]]);
    for (const other of [{ ...message, message: "Muuta" }, { ...message, idempotencyKey: "another-request-key" }]) {
      const { status, cookie, body } = await start(other);
      expect([status, cookie, body.code]).toEqual([409, null, "IDEMPOTENCY_CONFLICT"]);
      expect(JSON.stringify(body)).not.toContain("Ainolle");
    }
    expect(await rows()).toHaveLength(2);
  });

  it("does not make a second conversation for a browser that has one", async () => {
    const message = first();
    await start(message);
    expect(await start(first(), { key: message.visitorKey })).toMatchObject({ status: 409, cookie: null, body: { code: "CONVERSATION_OPEN" } });
    expect(await database.$count(conversations)).toBe(1);
  });
});

describe("the key (#1205)", () => {
  const closed = async (key: string | undefined, messageId = "any") => {
    for (const { status, cookie, body } of [await read(key), await write(key), await seen(key, messageId)]) expect([status, cookie, body.code]).toEqual([404, null, "CONVERSATION_ENDED"]);
    // Ending says the same with and without a conversation.
    expect(await end(key)).toMatchObject({ status: 200, body: { data: null } });
  };

  it("opens nothing when it is missing, wrong, not a key, or another shop's", async () => {
    const message = first();
    await start(message);
    await closed(undefined);
    await closed(keyOf(999_999));
    await closed("' or 1=1");
    use({ SHOP_ID: "shop-other" });
    await closed(message.visitorKey);
    use({ SHOP_ID: SHOP });
    expect((await read(message.visitorKey)).status).toBe(200);
  });

  it("works for 30 days after the customer's last message, which staff's answers do not move", async () => {
    const message = first();
    await start(message);
    vi.setSystemTime(new Date("2027-08-09T08:59:59.000Z"));
    expect(await write(message.visitorKey)).toMatchObject({ status: 201, cookie: expect.stringContaining("Max-Age=2592000") });
    vi.setSystemTime(new Date("2027-09-08T08:59:57.000Z"));
    await answer();
    expect((await read(message.visitorKey)).status).toBe(200);
    vi.setSystemTime(new Date("2027-09-08T08:59:59.000Z"));
    await closed(message.visitorKey);
  });

  it("opens nothing after the chat was ended on the device, also a copy of it, and a new message starts afresh", async () => {
    const message = first();
    await start(message);
    expect((await end(message.visitorKey)).cookie).toMatch(/^metsanilo-chat=; .*Max-Age=0$/);
    await closed(message.visitorKey);
    // Not even the very same first message opens it again.
    expect(await start(message)).toMatchObject({ status: 409, cookie: null });
    // Staff keep it, and it still waits for them.
    expect(await database.select({ status: conversations.status, waitingSince: conversations.waitingSince }).from(conversations)).toEqual([{ status: "OPEN", waitingSince: "2027-07-10T09:00:00.000Z" }]);
    const again = first({ message: "Uusi asia" });
    expect(texts(await start(again, { key: message.visitorKey }))).toEqual([["CUSTOMER", "Uusi asia"]]);
    expect([await database.$count(conversations), await database.$count(customers)]).toEqual([2, 1]);
  });
});

describe("when nobody has answered for 2 hours (#1438)", () => {
  // The first message comes at 12:00 in Helsinki, when the shop answers.
  const late = async (key: string) => (await read(key)).body.data.late;
  const opened = async () => {
    const message = first();
    await start(message);
    const [conversation] = await database.select().from(conversations);
    return { key: message.visitorKey, id: conversation.id, version: conversation.version };
  };

  it("tells the customer, and stops when staff answer or write down a call", async () => {
    const { key, id } = await opened();
    vi.setSystemTime(new Date("2027-07-10T10:59:00.000Z"));
    expect(await late(key)).toBe(false);
    vi.setSystemTime(new Date("2027-07-10T11:00:00.000Z"));
    expect(await late(key)).toBe(true);
    await answer();
    expect(await late(key)).toBe(false);
    await write(key);
    vi.setSystemTime(new Date("2027-07-10T14:00:00.000Z"));
    expect(await late(key)).toBe(true);
    await writeNote(database, anna, id, { kind: "CALL", idempotencyKey: "a-call-that-was-made" });
    expect(await late(key)).toBe(false);
  });

  it("still tells them after staff set it for later, but not after staff closed it or blocked them", async () => {
    const { key, id, version } = await opened();
    vi.setSystemTime(new Date("2027-07-10T11:00:00.000Z"));
    await snoozeConversation(database, anna, id, { expectedVersion: version, until: "2027-07-10T15:00:00.000Z" });
    expect(await late(key)).toBe(true);
    const [contact] = await database.select().from(channelContacts);
    await database.update(channelContacts).set({ blockedAt: "2027-07-10T11:00:00.000Z" });
    expect(await late(key)).toBe(false);
    await database.update(channelContacts).set({ blockedAt: contact.blockedAt });
    const [{ version: now }] = await database.select().from(conversations);
    await closeConversation(database, anna, id, { expectedVersion: now });
    expect(await late(key)).toBe(false);
    // A new question days later starts a new wait.
    vi.setSystemTime(new Date("2027-07-12T09:00:00.000Z"));
    await write(key);
    expect(await late(key)).toBe(false);
  });

  it("counts from the first unanswered message, in the shop's own hours", async () => {
    await database.update(shops).set({ chatAnswerFrom: "13:00" });
    const { key } = await opened();
    vi.setSystemTime(new Date("2027-07-10T11:30:00.000Z"));
    await write(key);
    vi.setSystemTime(new Date("2027-07-10T11:59:00.000Z"));
    expect(await late(key)).toBe(false);
    vi.setSystemTime(new Date("2027-07-10T12:00:00.000Z"));
    expect(await late(key)).toBe(true);
    await database.update(shops).set({ chatAnswerFrom: "08:00" });
  });
});

describe("the conversation (#1205)", () => {
  it("shows the customer their messages and the answers, never a note, a call, the bot's questions or who answered", async () => {
    const message = first({ trail: [{ question: "Salainen kysymys", topic: null }] });
    await start(message);
    const [{ conversationId }] = await rows();
    vi.setSystemTime(new Date("2027-07-10T09:01:00.000Z"));
    await answer("Kyllä voi.");
    await writeNote(database, anna, conversationId, { kind: "NOTE", body: "Vain meille", idempotencyKey: "note-key" });
    await writeNote(database, anna, conversationId, { kind: "CALL", body: "Soitin", idempotencyKey: "call-key" });
    await writeNote(database, anna, conversationId, { kind: "CALL", via: "TEXT", body: "Tekstasin", idempotencyKey: "text-key" });
    const shown = await read(message.visitorKey);
    expect(texts(shown)).toEqual([["CUSTOMER", message.message], ["STAFF", "Kyllä voi."]]);
    expect(JSON.stringify(shown.body)).not.toMatch(/Vain meille|Soitin|Tekstasin|Salainen|Secretname|anna/);
  });

  it("tells staff which answers were seen, up to the one the browser showed", async () => {
    const message = first();
    await start(message);
    vi.setSystemTime(new Date("2027-07-10T09:01:00.000Z"));
    const one = await answer("Yksi");
    vi.setSystemTime(new Date("2027-07-10T09:02:00.000Z"));
    const two = await answer("Kaksi");
    expect((await read(message.visitorKey)).body.data.unseen).toBe(2);
    expect((await seen(message.visitorKey, one.id)).status).toBe(200);
    expect((await read(message.visitorKey)).body.data.unseen).toBe(1);
    const statuses = Object.fromEntries((await rows()).map(({ id, status }) => [id, status]));
    expect([statuses[one.id], statuses[two.id]]).toEqual(["READ", "SENT"]);
    const other = first();
    await start(other);
    expect((await seen(other.visitorKey, two.id)).status).toBe(422);
  });

  it("lets staff finish and the customer read when messages are turned off in the middle, and refuses more", async () => {
    const message = first();
    await start(message);
    await database.update(shops).set({ chatStaffEnabled: false });
    expect(await write(message.visitorKey)).toMatchObject({ status: 409, body: { code: "CHAT_OFF" } });
    expect(await start(first())).toMatchObject({ status: 409, body: { code: "CHAT_OFF" } });
    vi.setSystemTime(new Date("2027-07-10T09:01:00.000Z"));
    const { id } = await answer("Vielä yksi vastaus");
    const shown = await read(message.visitorKey);
    expect(texts(shown).at(-1)).toEqual(["STAFF", "Vielä yksi vastaus"]);
    expect(shown.body.data.canWrite).toBe(false);
    expect((await seen(message.visitorKey, id)).status).toBe(200);
    // The whole chat off means the same.
    await database.update(shops).set({ chatEnabled: false, chatStaffEnabled: true });
    expect(await write(message.visitorKey)).toMatchObject({ status: 409, body: { code: "CHAT_OFF" } });
  });

  it("refuses a blocked visitor, who still reads what was said", async () => {
    const message = first();
    await start(message);
    const [contact] = await database.select().from(channelContacts);
    await blockContact(database, anna, contact.id, { expectedVersion: contact.version });
    expect(await write(message.visitorKey)).toMatchObject({ status: 409, body: { code: "CONTACT_BLOCKED" } });
    expect((await read(message.visitorKey)).body.data.canWrite).toBe(false);
  });
});

describe("what is refused (#1205)", () => {
  it("another website cannot write, read, mark or end in the customer's name, and nothing is saved", async () => {
    const message = first();
    await start(message);
    const before = await rows();
    for (const origin of ["https://example.invalid", null]) {
      for (const { status, cookie } of [await start(first(), { origin }), await write(message.visitorKey, next(), { origin }), await seen(message.visitorKey, "x", { origin }), await end(message.visitorKey, { origin })]) expect([status, cookie]).toEqual([403, null]);
    }
    expect((await read(message.visitorKey, { site: "cross-site" })).status).toBe(403);
    expect(await rows()).toEqual(before);
    expect((await read(message.visitorKey)).status).toBe(200);
  });

  it("the 4th new conversation in an hour from one connection; a wrong form or the same message again does not count", async () => {
    const address = "203.0.113.9";
    const message = first();
    for (let index = 0; index < 5; index++) for (const wrong of [{ name: "" }, { phone: "12" }]) expect((await start(first(wrong), { address })).status).toBe(422);
    for (let index = 0; index < 5; index++) expect((await start(message, { address })).status).toBe(201);
    expect([(await start(first(), { address })).status, (await start(first(), { address })).status]).toEqual([201, 201]);
    expect(await start(first(), { address })).toMatchObject({ status: 429, cookie: null, body: { code: "TOO_MANY_REQUESTS" } });
    expect((await start(first(), { address: "203.0.113.10" })).status).toBe(201);
  });

  it("the 21st message in 10 minutes from one connection; the same one again does not count", async () => {
    const address = "203.0.113.9";
    const { visitorKey } = first();
    await start({ ...first(), visitorKey });
    const same = next();
    for (let index = 0; index < 5; index++) expect((await write(visitorKey, same, { address })).status).toBe(201);
    for (let index = 1; index < 20; index++) expect((await write(visitorKey, next(), { address })).status).toBe(201);
    expect(await write(visitorKey, next(), { address })).toMatchObject({ status: 429, body: { code: "TOO_MANY_REQUESTS" } });
    expect(await database.$count(messages)).toBe(21);
  });
});

it("says at the start whether staff can be written to, and the country of the number (#1205)", async () => {
  const opened = async () => (await (await startRoute(new Request("http://localhost/api/public/chat/start?locale=fi"))).json()).data.writeToStaff;
  expect(await opened()).toEqual({ country: "FI", promise: { fi: "Vastaamme yleensä saman päivän aikana.", en: "We usually answer the same day." } });
  await database.update(shops).set({ chatPromiseEn: "We answer in two days." }).where(eq(shops.id, "shop-main"));
  expect((await opened()).promise.en).toBe("We answer in two days.");
  await database.update(shops).set({ chatStaffEnabled: false });
  expect(await opened()).toBeNull();
});

describe("the language of a conversation (#1376)", () => {
  const language = async () => {
    const [{ id }] = await database.select().from(conversations);
    return (await getConversation(database, anna, id, { canReadCustomers: false, canReadOrders: false, canReply: true, canManage: false })).language;
  };
  const later = () => vi.setSystemTime(Date.now() + 1_000);

  it("is the one of the page the customer last wrote on", async () => {
    const message = first({ locale: "en" });
    await start(message);
    expect(await language()).toBe("en");
    later();
    await write(message.visitorKey, { ...next("Kiitos!"), locale: "fi" });
    expect(await language()).toBe("fi");
    // A page that was open before the language was sent.
    later();
    await write(message.visitorKey, next("Vielä yksi"));
    expect(await language()).toBe("fi");
  });

  it("is unknown when no message says", async () => {
    await start(first());
    expect(await language()).toBeNull();
  });
});
