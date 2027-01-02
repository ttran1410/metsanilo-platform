import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDatabaseConnection, resetDatabaseForTests, type Database } from "@/db/client";
import { auditEntries, channelContacts, conversations, customers, messages, shops, users } from "@/db/schema";
import type { AdminActionContext } from "@/domain/admin-action-context";
import {
  assignConversation, closeConversation, lastMessageTimes, markSeen, markUnread, receiveCustomerMessage, reopenConversation,
  sendReply, snoozeConversation, writeNote, type CustomerMessage,
} from "@/domain/inbox/conversations";
import type { InboxView } from "@/domain/inbox/inbox-values";
import { countNeedingReply, listConversations } from "@/domain/inbox/views";
import { normalizeMobile } from "@/domain/order-input";
import { resetEnvForTests } from "@/lib/env";

// Made-up people and numbers.
const directory = mkdtempSync(join(tmpdir(), "metsanilo-inbox-test-"));
let database: Database;
let closeDatabase: () => void;
let testNumber = 0;

const context = (id: string, shopId = "shop-main"): AdminActionContext => ({ actor: { id, role: "STAFF", shopId }, shop: { id: shopId } });
const anna = context("anna");
const ben = context("ben");
const page = { q: "", page: 1, pageSize: 25, offset: 0 };
const mobile = (typed: string) => normalizeMobile(typed, "FI")!;

let keyNumber = 0;
const key = () => `key-${++keyNumber}`;
const visitor = (name: string) => `visitor-key-of-${name}-0123456789`;
const write = (who: string, body: string, extra: Partial<CustomerMessage> = {}) => receiveCustomerMessage(database, { visitorKey: visitor(who), body, idempotencyKey: key(), provider: "FAKE", ...extra });
const first = (who: string, name: string, phone: string, body = "Onko mustikoita perjantaina?") => write(who, body, { name, phone });
const conversation = async (id: string) => (await database.select().from(conversations).where(eq(conversations.id, id)))[0];
const reply = (as: AdminActionContext, id: string, lastSeenMessageId: string, body = "Kyllä on.", extra = {}) => sendReply(database, as, id, { idempotencyKey: key(), body, lastSeenMessageId, ...extra });
const list = async (as: AdminActionContext, view: InboxView, now?: Date) => listConversations(database, as, page, view, { canReadCustomers: true }, now);
const at = (time: string) => vi.setSystemTime(new Date(time));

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
  const people = [["anna", "STAFF"], ["ben", "STAFF"], ["cara", "CONTENT_CREATOR"]] as const;
  await database.insert(users).values(people.map(([id, role]) => ({ id, shopId: "shop-main", displayName: id, role, createdAt: "2026-01-01T00:00:00.000Z" })));
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-01T09:00:00.000Z") });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); closeDatabase(); resetDatabaseForTests(); });
afterAll(() => rmSync(directory, { recursive: true, force: true }));

describe("the test channel", () => {
  it("receives and answers", async () => {
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const { message } = await reply(anna, conversationId, messageId);
    expect(message).toMatchObject({ direction: "OUT", status: "SENT", sentVia: "INBOX", actor: "anna" });
    expect((await list(anna, "answered")).items.map(({ id }) => id)).toEqual([conversationId]);
  });

  it("is refused in production, both ways", async () => {
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    vi.stubEnv("NODE_ENV", "production");
    await expect(write("kaisa", "Hei taas")).rejects.toMatchObject({ code: "CHANNEL_NOT_AVAILABLE" });
    await expect(reply(anna, conversationId, messageId)).rejects.toMatchObject({ code: "CHANNEL_NOT_AVAILABLE" });
  });
});

describe("receiving", () => {
  it("stores the same message once, and refuses its key with other text or from another visitor", async () => {
    const message = { visitorKey: visitor("kaisa"), body: "Hei", idempotencyKey: "same-key", provider: "FAKE" as const, name: "Kaisa Virta", phone: "040 555 0101" };
    const once = await receiveCustomerMessage(database, message);
    expect(await receiveCustomerMessage(database, message)).toEqual(once);
    expect(await database.$count(messages)).toBe(1);
    await expect(receiveCustomerMessage(database, { ...message, body: "Moi" })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    await expect(receiveCustomerMessage(database, { ...message, visitorKey: visitor("timo") })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("makes a customer for a new number, without consent, and says where the customer came from", async () => {
    await first("kaisa", "Kaisa Virta", "040 555 0101");
    const [customer] = await database.select().from(customers);
    expect(customer).toMatchObject({ name: "Kaisa Virta", mobile: mobile("040 555 0101"), marketingConsent: false, marketingConsentStatus: "NOT_CONSENTED" });
    const [contact] = await database.select().from(channelContacts);
    expect(contact).toMatchObject({ customerId: customer.id, linkStatus: "LINKED", linkedBy: "system" });
    const [created] = await database.select().from(auditEntries).where(eq(auditEntries.action, "customer.created"));
    expect(JSON.parse(created.detailsJson)).toEqual({ source: "WEB_CHAT" });
  });

  it("joins a saved number to its customer without changing the profile, and keeps what the visitor typed", async () => {
    const saved = { id: "aino", shopId: "shop-main", name: "Aino Laine", mobile: mobile("040 555 0102"), city: "Pori", notes: "Soittaa ennen", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
    await database.insert(customers).values(saved);
    // Two people, or one person on two devices, with one number: a conversation each.
    const pekka = await first("pekka", "Pekka", "0405550102");
    at("2027-07-01T09:01:00.000Z");
    const aino = await first("aino", "Aino Laine", "+358 40 555 0102");
    expect(pekka.conversationId).not.toBe(aino.conversationId);
    expect(await database.select().from(customers)).toEqual([expect.objectContaining({ ...saved, version: 1 })]);
    const rows = (await list(anna, "needs_reply")).items;
    expect(rows.map(({ name, customerLink }) => ({ name, customerLink }))).toEqual([
      // Nobody checked the link and the name does not fit, so the row keeps what was typed (#1203).
      { name: "Pekka", customerLink: { status: "LINKED", customerId: "aino", checked: false, nameFits: false } },
      { name: "Aino Laine", customerLink: { status: "LINKED", customerId: "aino", checked: false, nameFits: true } },
    ]);
    expect((await database.select({ name: channelContacts.displayName }).from(channelContacts)).map(({ name }) => name).toSorted()).toEqual(["Aino Laine", "Pekka"]);
  });

  it("links nobody when several customers fit, and nobody without a number", async () => {
    const number = mobile("040 555 0103");
    await database.insert(customers).values(["one", "two"].map((id) => ({ id, shopId: "shop-main", name: id, mobile: number, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" })));
    await first("pia", "Pia", "040 555 0103");
    await write("anon", "Hei");
    const contacts = await database.select().from(channelContacts);
    expect(contacts.map(({ customerId, linkStatus, linkedBy }) => ({ customerId, linkStatus, linkedBy })).toSorted((a, b) => a.linkStatus.localeCompare(b.linkStatus))).toEqual([
      { customerId: null, linkStatus: "SUGGESTED", linkedBy: "system" },
      { customerId: null, linkStatus: "UNLINKED", linkedBy: null },
    ]);
    expect(await database.$count(customers)).toBe(2);
  });

  it("refuses a blocked visitor", async () => {
    await first("kaisa", "Kaisa Virta", "040 555 0101");
    await database.update(channelContacts).set({ blockedAt: "2027-07-01T09:00:00.000Z", blockedBy: "anna" });
    await expect(write("kaisa", "Hei taas")).rejects.toMatchObject({ code: "CONTACT_BLOCKED" });
  });
});

describe("needs reply", () => {
  it("waits from the first unanswered message, until somebody answers, and a new message opens a closed conversation", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:05:00.000Z");
    const second = await write("kaisa", "Tai lauantaina?");
    expect((await conversation(conversationId)).waitingSince).toBe("2027-07-01T09:00:00.000Z");
    await reply(anna, conversationId, second.messageId);
    expect(await conversation(conversationId)).toMatchObject({ waitingSince: null, status: "OPEN", assignedUserId: "anna" });
    const { version } = await conversation(conversationId);
    await closeConversation(database, ben, conversationId, { expectedVersion: version });
    at("2027-07-02T08:00:00.000Z");
    await write("kaisa", "Kiitos!");
    expect(await conversation(conversationId)).toMatchObject({ status: "OPEN", waitingSince: "2027-07-02T08:00:00.000Z", closedAt: null, assignedUserId: "anna" });
  });

  it("refuses a reply when a colleague answered after what the person saw, until they saw it or send anyway", async () => {
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:01:00.000Z");
    const { message: annas } = await reply(anna, conversationId, messageId);
    await expect(reply(ben, conversationId, messageId, "Ei ole.")).rejects.toMatchObject({ code: "CONVERSATION_MOVED_ON", detail: { messageIds: [annas.id] } });
    // A written-down call is an answer too.
    at("2027-07-01T09:02:00.000Z");
    const { message: call } = await writeNote(database, anna, conversationId, { kind: "CALL", idempotencyKey: key() });
    await expect(reply(ben, conversationId, annas.id, "Ei ole.")).rejects.toMatchObject({ code: "CONVERSATION_MOVED_ON" });
    at("2027-07-01T09:03:00.000Z");
    await expect(reply(ben, conversationId, call.id, "Ei ole.")).resolves.toBeDefined();
    at("2027-07-01T09:04:00.000Z");
    await expect(reply(ben, conversationId, messageId, "Ja vielä.", { sendAnyway: true })).resolves.toBeDefined();
    // Your own earlier answer never stops you.
    at("2027-07-01T09:05:00.000Z");
    await expect(reply(ben, conversationId, call.id, "Ja vielä yksi.")).resolves.toBeDefined();
  });

  it("sends a reply once for the same key, and refuses the key with other text", async () => {
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const input = { idempotencyKey: "reply-key", body: "Kyllä on.", lastSeenMessageId: messageId };
    const once = await sendReply(database, anna, conversationId, input);
    expect((await sendReply(database, anna, conversationId, input)).message.id).toBe(once.message.id);
    await expect(sendReply(database, anna, conversationId, { ...input, body: "Ei ole." })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await database.$count(messages)).toBe(2);
    const sent = await database.select().from(auditEntries).where(eq(auditEntries.action, "message.sent"));
    expect(sent.map(({ entityType, entityId, actor, detailsJson }) => ({ entityType, entityId, actor, details: JSON.parse(detailsJson) }))).toEqual([
      { entityType: "conversation", entityId: conversationId, actor: "anna", details: { messageId: once.message.id, assignedTo: "anna" } },
    ]);
  });

  it("counts a written-down call as an answer, and a note as nothing", async () => {
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const before = await conversation(conversationId);
    await writeNote(database, anna, conversationId, { kind: "NOTE", body: "Soitan illalla", idempotencyKey: key() });
    expect(await conversation(conversationId)).toMatchObject({ waitingSince: before.waitingSince, assignedUserId: null, version: before.version });
    await writeNote(database, ben, conversationId, { kind: "CALL", idempotencyKey: key() });
    expect(await conversation(conversationId)).toMatchObject({ waitingSince: null, status: "OPEN", assignedUserId: "ben" });
    await expect(writeNote(database, anna, conversationId, { kind: "NOTE", body: " ", idempotencyKey: key() })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("counts an answer sent as a text message like a call, once for the same key, which a call cannot use again", async () => {
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const text = { kind: "CALL" as const, via: "TEXT" as const, idempotencyKey: "text-key" };
    const { message } = await writeNote(database, ben, conversationId, text);
    expect(await conversation(conversationId)).toMatchObject({ waitingSince: null, assignedUserId: "ben" });
    expect((await writeNote(database, ben, conversationId, text)).message.id).toBe(message.id);
    await expect(writeNote(database, ben, conversationId, { kind: "CALL", idempotencyKey: "text-key" })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await database.$count(messages)).toBe(2);
    expect((await list(anna, "answered")).items[0].preview).toMatchObject({ kind: "CALL", via: "TEXT" });
  });
});

describe("later, close and undo", () => {
  it("brings a conversation set for later back when the list is read, waiting since that time", async () => {
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const { version } = await conversation(conversationId);
    await snoozeConversation(database, anna, conversationId, { expectedVersion: version, until: "2027-07-01T12:00:00.000Z" });
    expect(await conversation(conversationId)).toMatchObject({ status: "SNOOZED", waitingSince: null, assignedUserId: "anna" });
    expect((await list(anna, "later")).summary).toMatchObject({ later: 1, needs_reply: 0 });
    at("2027-07-01T12:00:00.000Z");
    const now = await list(ben, "needs_reply");
    expect(now.items.map(({ id, waitingSince }) => ({ id, waitingSince }))).toEqual([{ id: conversationId, waitingSince: "2027-07-01T12:00:00.000Z" }]);
    expect(now.summary.later).toBe(0);
    await expect(snoozeConversation(database, anna, conversationId, { expectedVersion: (await conversation(conversationId)).version, until: "2027-07-01T11:00:00.000Z" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("undoes Close and Later with the time the customer started to wait after the last answer", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:10:00.000Z");
    await reply(anna, conversationId, messageId);
    at("2027-07-01T09:20:00.000Z");
    await write("kaisa", "Entä lauantaina?");
    at("2027-07-01T09:30:00.000Z");
    await write("kaisa", "Tai sunnuntaina?");
    const opened = await conversation(conversationId);
    const closed = await closeConversation(database, anna, conversationId, { expectedVersion: opened.version });
    expect(closed).toMatchObject({ status: "CLOSED", waitingSince: null, closedBy: "anna" });
    const undone = await reopenConversation(database, anna, conversationId, { expectedVersion: closed.version });
    expect(undone).toMatchObject({ status: "OPEN", waitingSince: "2027-07-01T09:20:00.000Z", closedAt: null, closedBy: null });
    const later = await snoozeConversation(database, anna, conversationId, { expectedVersion: undone.version, until: "2027-07-02T09:00:00.000Z" });
    expect(await reopenConversation(database, anna, conversationId, { expectedVersion: later.version })).toMatchObject({ status: "OPEN", waitingSince: "2027-07-01T09:20:00.000Z", snoozedUntil: null });
    expect((await database.select({ action: auditEntries.action }).from(auditEntries).where(eq(auditEntries.entityId, conversationId))).map(({ action }) => action))
      .toEqual(["message.sent", "conversation.closed", "conversation.reopened"]);
  });

  it("keeps a reminder that came back when Close or Later is undone", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:10:00.000Z");
    const { conversation: answered } = await reply(anna, conversationId, messageId);
    await snoozeConversation(database, anna, conversationId, { expectedVersion: answered.version, until: "2027-07-05T06:00:00.000Z" });
    at("2027-07-05T07:00:00.000Z");
    await list(anna, "needs_reply");
    const woken = await conversation(conversationId);
    expect(woken).toMatchObject({ status: "OPEN", waitingSince: "2027-07-05T06:00:00.000Z" });
    const closed = await closeConversation(database, anna, conversationId, { expectedVersion: woken.version });
    const undone = await reopenConversation(database, anna, conversationId, { expectedVersion: closed.version });
    expect(undone).toMatchObject({ status: "OPEN", waitingSince: "2027-07-05T06:00:00.000Z" });
    const later = await snoozeConversation(database, anna, conversationId, { expectedVersion: undone.version, until: "2027-07-06T06:00:00.000Z" });
    expect(await reopenConversation(database, anna, conversationId, { expectedVersion: later.version })).toMatchObject({ waitingSince: "2027-07-05T06:00:00.000Z" });
    // An answer after the reminder settles it.
    at("2027-07-05T08:00:00.000Z");
    const { conversation: settled } = await reply(anna, conversationId, messageId, "Vielä yksi", { sendAnyway: true });
    const closedAgain = await closeConversation(database, anna, conversationId, { expectedVersion: settled.version });
    expect(await reopenConversation(database, anna, conversationId, { expectedVersion: closedAgain.version })).toMatchObject({ waitingSince: null });
  });

  it("undoes Close of an answered conversation to Answered", async () => {
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:01:00.000Z");
    const { conversation: answered } = await reply(anna, conversationId, messageId);
    const closed = await closeConversation(database, anna, conversationId, { expectedVersion: answered.version });
    expect(await reopenConversation(database, anna, conversationId, { expectedVersion: closed.version })).toMatchObject({ status: "OPEN", waitingSince: null });
  });

  it("refuses a change made on an old version, and gives a conversation only to somebody who may answer", async () => {
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const { version } = await conversation(conversationId);
    await write("kaisa", "Hei?");
    await expect(closeConversation(database, anna, conversationId, { expectedVersion: version })).rejects.toMatchObject({ code: "STALE_VERSION" });
    const fresh = (await conversation(conversationId)).version;
    await expect(assignConversation(database, anna, conversationId, { expectedVersion: fresh, userId: "cara" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(assignConversation(database, anna, conversationId, { expectedVersion: fresh, userId: "nobody" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await assignConversation(database, anna, conversationId, { expectedVersion: fresh, userId: "ben" });
    expect((await list(ben, "mine")).items.map(({ id, assignee }) => ({ id, assignee }))).toEqual([{ id: conversationId, assignee: { id: "ben", name: "ben" } }]);
    const [assigned] = await database.select().from(auditEntries).where(eq(auditEntries.action, "conversation.assigned"));
    expect(JSON.parse(assigned.detailsJson)).toEqual({ from: null, to: "ben" });
  });
});

describe("new, for each person", () => {
  it("counts customer messages after your own mark and after the last answer, and leaves a colleague's count alone", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId, messageId: one } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:01:00.000Z");
    const { messageId: two } = await write("kaisa", "Ja toinen");
    const unread = async (as: AdminActionContext) => (await list(as, "all")).items[0].unread;
    expect([await unread(anna), await unread(ben)]).toEqual([2, 2]);
    await markSeen(database, anna, conversationId, two);
    // An old tab can never bring messages back.
    await markSeen(database, anna, conversationId, one);
    expect([await unread(anna), await unread(ben)]).toEqual([0, 2]);
    expect((await conversation(conversationId)).waitingSince).toBe("2027-07-01T09:00:00.000Z");
    await markUnread(database, anna, conversationId);
    expect(await unread(anna)).toBe(1);
    at("2027-07-01T09:02:00.000Z");
    await reply(ben, conversationId, two);
    expect([await unread(anna), await unread(ben)]).toEqual([0, 0]);
    await expect(markUnread(database, anna, conversationId)).rejects.toMatchObject({ code: "NOTHING_TO_MARK" });
    at("2027-07-01T09:03:00.000Z");
    await write("kaisa", "Kiitos");
    // A new colleague without a mark sees only what nobody answered, never the whole history.
    await database.insert(users).values({ id: "dan", shopId: "shop-main", displayName: "dan", role: "STAFF", createdAt: "2026-01-01T00:00:00.000Z" });
    expect([await unread(anna), await unread(context("dan"))]).toEqual([1, 1]);
    await expect(markSeen(database, anna, conversationId, "missing")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("late (#1438)", () => {
  it("marks who has waited 2 hours of the time when the shop answers, until staff answer", async () => {
    // 19:00 in Helsinki. The shop answers from 8 to 20.
    at("2027-07-01T16:00:00.000Z");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const marks = async (view: "needs_reply" | "answered" = "needs_reply") => (await list(anna, view)).items.map(({ lateSince }) => lateSince !== null);
    at("2027-07-02T05:59:00.000Z");
    expect(await marks()).toEqual([false]);
    at("2027-07-02T06:00:00.000Z");
    expect(await marks()).toEqual([true]);
    // Other hours count at once: here the shop opens at 10.
    await database.update(shops).set({ chatAnswerFrom: "10:00" }).where(eq(shops.id, "shop-main"));
    expect(await marks()).toEqual([false]);
    await database.update(shops).set({ chatAnswerFrom: "08:00" }).where(eq(shops.id, "shop-main"));
    await reply(anna, conversationId, messageId);
    expect(await marks("answered")).toEqual([false]);
  });

  it("counts from the customer's message after Later, and not at all for a reminder of somebody who has an answer", async () => {
    const lateSince = async () => (await list(anna, "needs_reply")).items.map((item) => [item.id, item.lateSince]);
    at("2027-07-01T09:00:00.000Z");
    const kaisa = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const timo = await first("timo", "Timo Ranta", "040 555 0104");
    at("2027-07-01T09:05:00.000Z");
    await reply(anna, timo.conversationId, timo.messageId);
    await database.update(messages).set({ status: "READ" }).where(eq(messages.direction, "OUT"));
    for (const { conversationId } of [kaisa, timo]) await snoozeConversation(database, anna, conversationId, { expectedVersion: (await conversation(conversationId)).version, until: "2027-07-01T12:00:00.000Z" });
    at("2027-07-01T15:00:00.000Z");
    expect(Object.fromEntries(await lateSince())).toEqual({ [kaisa.conversationId]: "2027-07-01T09:00:00.000Z", [timo.conversationId]: null });
    // Writing again while it was set for later does not start it again either.
    await snoozeConversation(database, anna, kaisa.conversationId, { expectedVersion: (await conversation(kaisa.conversationId)).version, until: "2027-07-02T12:00:00.000Z" });
    await write("kaisa", "Haloo?");
    expect(Object.fromEntries(await lateSince())[kaisa.conversationId]).toBe("2027-07-01T09:00:00.000Z");
  });

  it("starts again with the next message after Close, and goes back with Undo", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T12:00:00.000Z");
    const closed = await closeConversation(database, anna, conversationId, { expectedVersion: (await conversation(conversationId)).version });
    const undone = await reopenConversation(database, anna, conversationId, { expectedVersion: closed.version });
    expect((await list(anna, "needs_reply")).items[0].lateSince).toBe("2027-07-01T09:00:00.000Z");
    await closeConversation(database, anna, conversationId, { expectedVersion: undone.version });
    at("2027-07-03T09:00:00.000Z");
    await write("kaisa", "Uusi asia");
    expect((await list(anna, "needs_reply")).items[0].lateSince).toBeNull();
  });
});

describe("answer not seen", () => {
  it("shows a website answer nobody has seen in 10 minutes under Needs reply, until it is read or staff call", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const { message } = await reply(anna, conversationId, messageId);
    at("2027-07-01T09:09:59.000Z");
    expect((await list(anna, "answered")).items.map(({ id, answerNotSeen }) => ({ id, answerNotSeen }))).toEqual([{ id: conversationId, answerNotSeen: false }]);
    at("2027-07-01T09:10:00.000Z");
    const late = await list(anna, "needs_reply");
    expect(late.items.map(({ id, answerNotSeen }) => ({ id, answerNotSeen }))).toEqual([{ id: conversationId, answerNotSeen: true }]);
    expect(late.summary).toMatchObject({ needs_reply: 1, answered: 0 });
    await database.update(messages).set({ status: "READ" }).where(eq(messages.id, message.id));
    expect((await list(anna, "needs_reply")).summary).toMatchObject({ needs_reply: 0, answered: 1 });
    await database.update(messages).set({ status: "SENT" }).where(eq(messages.id, message.id));
    at("2027-07-01T09:11:00.000Z");
    await writeNote(database, anna, conversationId, { kind: "CALL", idempotencyKey: key() });
    expect((await list(anna, "needs_reply")).summary).toMatchObject({ needs_reply: 0, answered: 1 });
  });

  it("shows it at once when the visitor ended the chat, but not an answer they saw, and refuses another reply", async () => {
    at("2027-07-01T09:00:00.000Z");
    const kaisa = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const timo = await first("timo", "Timo Ranta", "040 555 0104");
    const { message } = await reply(anna, timo.conversationId, timo.messageId);
    await database.update(messages).set({ status: "READ" }).where(eq(messages.id, message.id));
    at("2027-07-01T09:01:00.000Z");
    const answer = await reply(anna, kaisa.conversationId, kaisa.messageId);
    expect((await list(anna, "needs_reply")).summary).toMatchObject({ needs_reply: 0, answered: 2 });
    await database.update(channelContacts).set({ externalId: null });
    expect((await list(anna, "needs_reply")).items.map(({ id, answerNotSeen }) => ({ id, answerNotSeen }))).toEqual([{ id: kaisa.conversationId, answerNotSeen: true }]);
    expect(await countNeedingReply(database, anna)).toBe(1);
    await expect(reply(anna, kaisa.conversationId, answer.message.id, "Haloo?")).rejects.toMatchObject({ code: "CHANNEL_NOT_AVAILABLE" });
    at("2027-07-01T09:02:00.000Z");
    await writeNote(database, anna, kaisa.conversationId, { kind: "CALL", via: "TEXT", idempotencyKey: key() });
    expect((await list(anna, "needs_reply")).summary).toMatchObject({ needs_reply: 0, answered: 2 });
    expect(await countNeedingReply(database, anna)).toBe(0);
  });

  it("lists the longest wait first", async () => {
    at("2027-07-01T09:00:00.000Z");
    const kaisa = await first("kaisa", "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:05:00.000Z");
    const timo = await first("timo", "Timo Ranta", "040 555 0104");
    at("2027-07-01T09:06:00.000Z");
    await write("kaisa", "Haloo?");
    expect((await list(anna, "needs_reply")).items.map(({ id }) => id)).toEqual([kaisa.conversationId, timo.conversationId]);
    expect((await list(anna, "all")).items.map(({ id }) => id)).toEqual([kaisa.conversationId, timo.conversationId]);
  });
});

describe("storage", () => {
  it("never shows a conversation whose messages are past 24 months, unless the customer has a hold", async () => {
    at("2025-06-30T20:59:59.000Z");
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    // The shop's day 2025-07-01 starts at 21:00 UTC the day before, and is kept.
    at("2025-06-30T21:00:00.000Z");
    const edge = await first("timo", "Timo Ranta", "040 555 0104");
    at("2027-07-01T09:00:00.000Z");
    expect((await list(anna, "all")).items.map(({ id }) => id)).toEqual([edge.conversationId]);
    await database.update(customers).set({ retentionHoldUntil: "2027-07-02" });
    expect((await list(anna, "all")).items.map(({ id }) => id)).toEqual([edge.conversationId, conversationId]);
  });

  it("counts the last customer message, reply and call of a linked customer, and not a note", async () => {
    at("2027-07-01T09:00:00.000Z");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    const [{ id: customerId }] = await database.select({ id: customers.id }).from(customers);
    at("2027-07-01T10:00:00.000Z");
    await reply(anna, conversationId, messageId);
    at("2027-07-01T11:00:00.000Z");
    await writeNote(database, anna, conversationId, { kind: "NOTE", body: "Muistiinpano", idempotencyKey: key() });
    expect(await lastMessageTimes(database, "shop-main")).toEqual(new Map([[customerId, "2027-07-01T10:00:00.000Z"]]));
    expect(await lastMessageTimes(database, "shop-other")).toEqual(new Map());
  });
});

describe("shop isolation", () => {
  it("never reads or changes another shop's conversation", async () => {
    useShop("shop-other");
    const { conversationId, messageId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    useShop("shop-main");
    const { version } = await conversation(conversationId);
    const expected = { expectedVersion: version };
    const refused = [
      () => reply(anna, conversationId, messageId),
      () => writeNote(database, anna, conversationId, { kind: "NOTE", body: "x", idempotencyKey: key() }),
      () => assignConversation(database, anna, conversationId, { ...expected, userId: null }),
      () => snoozeConversation(database, anna, conversationId, { ...expected, until: "2027-07-02T09:00:00.000Z" }),
      () => closeConversation(database, anna, conversationId, expected),
      () => reopenConversation(database, anna, conversationId, expected),
      () => markSeen(database, anna, conversationId, messageId),
      () => markUnread(database, anna, conversationId),
    ];
    for (const attempt of refused) await expect(attempt()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await list(anna, "all")).total).toBe(0);
    expect(await conversation(conversationId)).toMatchObject({ version, status: "OPEN" });
    expect(await database.$count(messages)).toBe(1);
    // The same visitor in this shop starts a conversation of its own.
    const here = await write("kaisa", "Hei");
    expect(here.conversationId).not.toBe(conversationId);
    await expect(sendReply(database, context("anna", "shop-other"), here.conversationId, { idempotencyKey: key(), body: "x", lastSeenMessageId: here.messageId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("a quiet chat closes by itself", () => {
  const later = (days: number) => new Date(Date.parse("2027-07-01T09:00:00.000Z") + days * 86_400_000);
  /** Answered, and the customer has seen the answer, unless `seen` is false. */
  async function answered(who = "kaisa", { seen = true } = {}) {
    // The message comes before the answer: with the same time, which one came first would be decided by their random ids.
    at("2027-07-01T08:59:00.000Z");
    const { conversationId, messageId } = await first(who, "Kaisa Virta", "040 555 0101");
    at("2027-07-01T09:00:00.000Z");
    const { message } = await reply(anna, conversationId, messageId);
    if (seen) await database.update(messages).set({ status: "READ" }).where(eq(messages.id, message.id));
    return conversationId;
  }
  const ids = async (view: InboxView, now: Date) => (await list(anna, view, now)).items.map(({ id }) => id);

  it("after 30 days without anything, with nobody as the one who closed it", async () => {
    const id = await answered();
    expect(await ids("answered", later(29))).toEqual([id]);
    expect((await conversation(id)).status).toBe("OPEN");
    const before = await conversation(id);
    expect(await ids("closed", later(30))).toEqual([id]);
    expect(await conversation(id)).toMatchObject({ status: "CLOSED", waitingSince: null, unansweredSince: null, closedAt: later(30).toISOString(), closedBy: null, version: before.version + 1 });
  });

  it("also after a phone call was written down", async () => {
    const { conversationId } = await first("kaisa", "Kaisa Virta", "040 555 0101");
    await writeNote(database, anna, conversationId, { kind: "CALL", idempotencyKey: key() });
    expect(await ids("closed", later(30))).toEqual([conversationId]);
  });

  it("never while the customer waits, the answer is not seen, or it is set for later", async () => {
    const waiting = (await first("timo", "Timo Testi", "040 555 0104")).conversationId;
    const unseen = await answered("liisa", { seen: false });
    const snoozed = await answered("mikko");
    await snoozeConversation(database, anna, snoozed, { expectedVersion: (await conversation(snoozed)).version, until: later(60).toISOString() });
    expect(await ids("closed", later(45))).toEqual([]);
    expect((await ids("needs_reply", later(45))).toSorted()).toEqual([waiting, unseen].toSorted());
    expect(await ids("later", later(45))).toEqual([snoozed]);
  });

  it("cannot be reached by the website key any more, which ended in the same 30 days", async () => {
    const id = await answered();
    await list(anna, "closed", later(30));
    at(later(31).toISOString());
    await expect(write("kaisa", "Hei taas", { conversation: "OPEN" })).rejects.toMatchObject({ code: "CONVERSATION_ENDED" });
    expect((await conversation(id)).status).toBe("CLOSED");
  });

  it("opens again when a message comes to the same contact, as on a channel without an ending key", async () => {
    const id = await answered();
    await list(anna, "closed", later(30));
    at(later(31).toISOString());
    await write("kaisa", "Hei taas");
    expect(await conversation(id)).toMatchObject({ status: "OPEN", closedAt: null, waitingSince: later(31).toISOString() });
  });

  it("gives 30 more days when staff open it again or write a note", async () => {
    const id = await answered();
    await list(anna, "closed", later(30));
    at(later(40).toISOString());
    await reopenConversation(database, anna, id, { expectedVersion: (await conversation(id)).version });
    expect(await ids("answered", later(69))).toEqual([id]);
    at(later(69).toISOString());
    await writeNote(database, anna, id, { kind: "NOTE", body: "Kysy vielä", idempotencyKey: key() });
    expect(await ids("answered", later(98))).toEqual([id]);
    expect(await ids("closed", later(99))).toEqual([id]);
  });

  it("leaves another shop's chat alone", async () => {
    const id = await answered();
    useShop("shop-other");
    await listConversations(database, context("otto", "shop-other"), page, "closed", { canReadCustomers: true }, later(45));
    expect((await conversation(id)).status).toBe("OPEN");
  });
});
