import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, ne, not, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Database } from "@/db/client";
import { auditEntries, channelAccounts, channelContacts, conversationReads, conversations, customers, messages, users } from "@/db/schema";
import { paged, type AdminListQuery } from "@/lib/admin-list-query";
import { env } from "@/lib/env";
import { addCalendarMonths, instantInTimezone } from "@/lib/format";
import { listUserPermissions } from "../access";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { resolveCustomerIdentity } from "../customer-identity";
import { nameFits } from "../customer-search";
import { DomainError } from "../errors";
import { normalizeMobile } from "../order-input";
import { shopCountry } from "../shop-location";
import { shopTimezone, shopToday } from "../shop-time";
import { withoutFields } from "../without-fields";
import { ANSWER_NOT_SEEN_MINUTES, MESSAGE_MAX_LENGTH, MESSAGES_KEPT_MONTHS, type InboxView } from "./inbox-values";

/**
 * The inbox (#1201): one function per event changes a conversation, always in one transaction, so the screen never sets
 * these fields itself. Only the website chat exists so far. Message text is untrusted: it never goes into logs, errors,
 * audit entries or web addresses.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
type Expected = { expectedVersion: number };
/** `messages` or an alias of it. */
type MessageColumns = Record<"id" | "createdAt" | "direction" | "status" | "type", SQLWrapper>;

export type Conversation = Omit<ConversationRow, "shopId">;
export type Message = Omit<MessageRow, "shopId" | "idempotencyKey">;

const shownConversation = (row: ConversationRow): Conversation => withoutFields(row, ["shopId"]);
const shownMessage = (row: MessageRow): Message => withoutFields(row, ["shopId", "idempotencyKey"]);

const notFound = () => new DomainError("NOT_FOUND", "Conversation not found", 404);
const changedMeanwhile = () => new DomainError("STALE_VERSION", "Somebody else changed this conversation. Reload and try again.", 409);
const channelNotAvailable = () => new DomainError("CHANNEL_NOT_AVAILABLE", "This channel cannot be used now", 409);
const keyConflict = () => new DomainError("IDEMPOTENCY_CONFLICT", "Idempotency key already used with different data", 409);

/** The test channel is refused in production, and also on a preview deployment, which runs as production. */
const isProduction = () => process.env.NODE_ENV === "production";

function readBody(body: string | null | undefined, required: boolean) {
  const text = body?.trim() ?? "";
  if (required && !text) throw new DomainError("VALIDATION_ERROR", "Write a message", 422, { body: "REQUIRED" });
  if (text.length > MESSAGE_MAX_LENGTH) throw new DomainError("VALIDATION_ERROR", "The message is too long", 422, { body: "TOO_LONG" });
  return text || null;
}

function readKey(key: string) {
  if (!key?.trim() || key.length > 100) throw new DomainError("VALIDATION_ERROR", "A request key is needed", 422, { idempotencyKey: "REQUIRED" });
  return key;
}

function audit(tx: Pick<Database, "insert">, shopId: string, actor: string, action: string, conversationId: string, details: Record<string, unknown>, createdAt: string) {
  // IDs only: never the text, the name or the number, because the audit log is kept longer than the messages.
  return tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action, entityType: "conversation", entityId: conversationId, detailsJson: JSON.stringify(details), createdAt });
}

/** `messages` under another name, for a subquery that compares two messages. */
const messagesAs = (name: string) => sql`${messages} as ${sql.identifier(name)}`;

/** A reply that went out, or a phone call that staff wrote down. */
const isAnswer = (message: MessageColumns = messages) => sql`((${message.direction} = 'OUT' and ${message.status} != 'FAILED') or ${message.type} = 'CALL')`;
/** `column` came after the message with this time and ID. Messenger can deliver an old message late, so arrival counts. */
const cameAfter = (column: MessageColumns, createdAt: unknown, id: unknown) => sql`(${column.createdAt}, ${column.id}) > (${createdAt}, ${id})`;

async function webChatAccount(tx: Transaction, shopId: string, provider: "OWN" | "FAKE", now: string) {
  if (provider === "FAKE" && isProduction()) throw channelNotAvailable();
  const externalId = provider === "FAKE" ? "test" : "website";
  await tx.insert(channelAccounts).values({
    id: randomUUID(), shopId, channel: "WEB_CHAT", provider, externalId, displayName: provider === "FAKE" ? "Test channel" : "Website chat", createdAt: now, updatedAt: now,
  }).onConflictDoNothing();
  const account = await tx.query.channelAccounts.findFirst({ where: and(eq(channelAccounts.shopId, shopId), eq(channelAccounts.channel, "WEB_CHAT"), eq(channelAccounts.externalId, externalId)) });
  if (!account || account.status !== "CONNECTED") throw channelNotAvailable();
  return account;
}

const visitorHash = (visitorKey: string) => createHash("sha256").update(visitorKey).digest("hex");

/**
 * The customer of a new contact. A number always gives a customer: a new number makes one, a saved number joins that one
 * and changes nothing in the profile. When several customers fit, nobody is linked and staff choose. Nobody has checked a
 * link that `system` made.
 */
async function customerLink(tx: Transaction, shopId: string, name: string, phone: string | null, now: string) {
  if (!phone) return { customerId: null, linkStatus: "UNLINKED" as const, linkedBy: null, linkedAt: null };
  const found = await resolveCustomerIdentity(tx, { shopId, name, mobile: phone, preserveExistingProfile: true, actor: "system", source: "WEB_CHAT" });
  if (found.kind === "CONFLICT") return { customerId: null, linkStatus: "SUGGESTED" as const, linkedBy: "system", linkedAt: now };
  return { customerId: found.customer.id, linkStatus: "LINKED" as const, linkedBy: "system", linkedAt: now };
}

export type CustomerMessage = {
  /** `FAKE` is the test channel. */
  provider?: "OWN" | "FAKE";
  /** The random key in the visitor's cookie. Only its hash is saved. */
  visitorKey: string;
  /** Asked for the first message only; later ones keep what was typed then. */
  name?: string | null;
  phone?: string | null;
  body: string;
  idempotencyKey: string;
  now?: Date;
};

/** A customer writes in the website chat. The same key twice stores the message once. */
export async function receiveCustomerMessage(database: Database, input: CustomerMessage) {
  const { SHOP_ID: shopId } = env();
  const body = readBody(input.body, true);
  const idempotencyKey = readKey(input.idempotencyKey);
  if (!input.visitorKey || input.visitorKey.length < 16) throw new DomainError("VALIDATION_ERROR", "Unknown visitor", 422, { visitorKey: "REQUIRED" });
  const externalId = visitorHash(input.visitorKey);
  const phone = normalizeMobile(input.phone, await shopCountry(database, shopId));
  const name = input.name?.trim() || null;
  if (phone && !name) throw new DomainError("VALIDATION_ERROR", "Write a name", 422, { name: "REQUIRED" });
  const now = (input.now ?? new Date()).toISOString();
  return database.transaction(async (tx) => {
    const account = await webChatAccount(tx, shopId, input.provider ?? "OWN", now);
    const prior = await tx.query.messages.findFirst({ where: and(eq(messages.shopId, shopId), eq(messages.idempotencyKey, idempotencyKey)) });
    if (prior) {
      const contact = await tx.select({ externalId: channelContacts.externalId }).from(conversations).innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
        .where(and(eq(conversations.shopId, shopId), eq(conversations.id, prior.conversationId)));
      if (prior.direction !== "IN" || prior.body !== body || contact[0]?.externalId !== externalId) throw keyConflict();
      return { conversationId: prior.conversationId, messageId: prior.id };
    }
    const contactWhere = and(eq(channelContacts.shopId, shopId), eq(channelContacts.channelAccountId, account.id), eq(channelContacts.externalId, externalId));
    let contact = await tx.query.channelContacts.findFirst({ where: contactWhere });
    if (!contact) {
      const link = await customerLink(tx, shopId, name ?? "", phone, now);
      await tx.insert(channelContacts).values({ id: randomUUID(), shopId, channelAccountId: account.id, externalId, phone, displayName: name, ...link, createdAt: now, updatedAt: now }).onConflictDoNothing();
      contact = (await tx.query.channelContacts.findFirst({ where: contactWhere }))!;
    }
    if (contact.blockedAt) throw new DomainError("CONTACT_BLOCKED", "Messages from here are not accepted. Call the shop.", 409);
    await tx.insert(conversations).values({ id: randomUUID(), shopId, contactId: contact.id, lastMessageAt: now, createdAt: now, updatedAt: now }).onConflictDoNothing();
    const conversation = (await tx.query.conversations.findFirst({ where: and(eq(conversations.shopId, shopId), eq(conversations.contactId, contact.id)) }))!;
    const messageId = randomUUID();
    await tx.insert(messages).values({ id: messageId, shopId, conversationId: conversation.id, channelAccountId: account.id, direction: "IN", type: "TEXT", body, idempotencyKey, status: "RECEIVED", sentAt: now, createdAt: now });
    await tx.update(conversations).set({
      status: "OPEN", waitingSince: conversation.waitingSince ?? now, snoozedUntil: null, closedAt: null, closedBy: null,
      lastInboundAt: now, lastMessageAt: now, lastMessageId: messageId, version: sql`${conversations.version} + 1`, updatedAt: now,
    }).where(and(eq(conversations.id, conversation.id), eq(conversations.shopId, shopId)));
    return { conversationId: conversation.id, messageId };
  });
}

/** The conversation, its contact and its channel, read in this shop only. */
async function loadConversation(tx: Pick<Database, "select">, shopId: string, id: string) {
  const [found] = await tx.select({ conversation: conversations, contact: channelContacts, account: channelAccounts }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .where(and(eq(conversations.shopId, shopId), eq(conversations.id, id)));
  if (!found) throw notFound();
  return found;
}

async function current(tx: Pick<Database, "select">, shopId: string, id: string, expectedVersion: number) {
  const found = await loadConversation(tx, shopId, id);
  if (found.conversation.version !== expectedVersion) throw changedMeanwhile();
  return found.conversation;
}

/** Writes the change only if nobody else did meanwhile. */
async function write(tx: Transaction, before: ConversationRow, values: Partial<ConversationRow>, now: string) {
  const [updated] = await tx.update(conversations).set({ ...values, version: before.version + 1, updatedAt: now })
    .where(and(eq(conversations.id, before.id), eq(conversations.shopId, before.shopId), eq(conversations.version, before.version))).returning();
  if (!updated) throw changedMeanwhile();
  return updated;
}

/** An earlier request with the same key in this conversation; another conversation or other text is a conflict. */
async function repeated(tx: Transaction, shopId: string, conversationId: string, idempotencyKey: string, same: (prior: MessageRow) => boolean) {
  const prior = await tx.query.messages.findFirst({ where: and(eq(messages.shopId, shopId), eq(messages.idempotencyKey, idempotencyKey)) });
  if (prior && (prior.conversationId !== conversationId || !same(prior))) throw keyConflict();
  return prior;
}

export type Reply = { idempotencyKey: string; body: string; /** The newest message the person saw. */ lastSeenMessageId: string; /** "Send mine too", after seeing a colleague's answer. */ sendAnyway?: boolean };

/**
 * Staff answer. Refused when a colleague answered after the message the person last saw, until they have seen it. The
 * website chat collects the answer itself, so no provider is called and the message is sent at once.
 */
export async function sendReply(database: Database, context: AdminActionContext, id: string, input: Reply) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  const body = readBody(input.body, true);
  const idempotencyKey = readKey(input.idempotencyKey);
  return database.transaction(async (tx) => {
    const { conversation, contact, account } = await loadConversation(tx, shopId, id);
    const prior = await repeated(tx, shopId, id, idempotencyKey, (message) => message.direction === "OUT" && message.body === body && message.actor === me);
    if (prior) return { message: shownMessage(prior), conversation: shownConversation(conversation) };
    if (account.status !== "CONNECTED" || (account.provider === "FAKE" && isProduction())) throw channelNotAvailable();
    if (contact.blockedAt) throw new DomainError("CONTACT_BLOCKED", "This contact is blocked", 409);
    if (!input.sendAnyway) {
      const seen = await tx.query.messages.findFirst({ where: and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.id, input.lastSeenMessageId ?? "")) });
      if (!seen) throw new DomainError("VALIDATION_ERROR", "Unknown last seen message", 422, { lastSeenMessageId: "UNKNOWN" });
      const answered = await tx.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), cameAfter(messages, seen.createdAt, seen.id), isAnswer(), or(isNull(messages.actor), ne(messages.actor, me)))).orderBy(asc(messages.createdAt), asc(messages.id));
      if (answered.length) throw new DomainError("CONVERSATION_MOVED_ON", "Somebody answered while you were writing", 409, undefined, { messageIds: answered.map((row) => row.id) });
    }
    const now = new Date().toISOString();
    const [message] = await tx.insert(messages).values({
      id: randomUUID(), shopId, conversationId: id, channelAccountId: account.id, direction: "OUT", type: "TEXT", body, idempotencyKey, sentVia: "INBOX", actor: me, status: "SENT", sentAt: now, createdAt: now,
    }).returning();
    const assigned = conversation.assignedUserId ? null : me;
    const updated = await write(tx, conversation, {
      status: "OPEN", waitingSince: null, snoozedUntil: null, closedAt: null, closedBy: null, assignedUserId: conversation.assignedUserId ?? me, lastMessageAt: now, lastMessageId: message.id,
    }, now);
    await audit(tx, shopId, me, "message.sent", id, { messageId: message.id, ...(assigned && { assignedTo: assigned }) }, now);
    return { message: shownMessage(message), conversation: shownConversation(updated) };
  });
}

/**
 * Something only staff see. A note changes nothing. A phone call that staff write down is an answer: the customer no
 * longer waits, and the conversation is given to the person if nobody has it.
 */
export async function writeNote(database: Database, context: AdminActionContext, id: string, input: { kind: "NOTE" | "CALL"; body?: string | null; idempotencyKey: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  const body = readBody(input.body, input.kind === "NOTE");
  const idempotencyKey = readKey(input.idempotencyKey);
  return database.transaction(async (tx) => {
    const { conversation, account } = await loadConversation(tx, shopId, id);
    const prior = await repeated(tx, shopId, id, idempotencyKey, (message) => message.type === input.kind && message.body === body && message.actor === me);
    if (prior) return { message: shownMessage(prior), conversation: shownConversation(conversation) };
    const now = new Date().toISOString();
    const [message] = await tx.insert(messages).values({
      id: randomUUID(), shopId, conversationId: id, channelAccountId: account.id, direction: "INTERNAL", type: input.kind, body, idempotencyKey, actor: me, status: "SENT", sentAt: now, createdAt: now,
    }).returning();
    if (input.kind === "NOTE") {
      // Only the preview moves, so a note never makes a colleague's change fail.
      const [updated] = await tx.update(conversations).set({ lastMessageAt: now, lastMessageId: message.id, updatedAt: now }).where(and(eq(conversations.id, id), eq(conversations.shopId, shopId))).returning();
      return { message: shownMessage(message), conversation: shownConversation(updated) };
    }
    const updated = await write(tx, conversation, {
      status: "OPEN", waitingSince: null, snoozedUntil: null, closedAt: null, closedBy: null, assignedUserId: conversation.assignedUserId ?? me, lastMessageAt: now, lastMessageId: message.id,
    }, now);
    return { message: shownMessage(message), conversation: shownConversation(updated) };
  });
}

/** Gives the conversation to a colleague who may answer, or to nobody. */
export async function assignConversation(database: Database, context: AdminActionContext, id: string, input: Expected & { userId: string | null }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  if (input.userId) {
    const person = await database.query.users.findFirst({ columns: { id: true, shopId: true, role: true, active: true }, where: and(eq(users.shopId, shopId), eq(users.id, input.userId)) });
    if (!person?.active || !(await listUserPermissions(database, person)).includes("inbox.reply")) {
      throw new DomainError("VALIDATION_ERROR", "This person cannot answer conversations", 422, { userId: "CANNOT_REPLY" });
    }
  }
  return database.transaction(async (tx) => {
    const before = await current(tx, shopId, id, input.expectedVersion);
    if (before.assignedUserId === input.userId) return shownConversation(before);
    const now = new Date().toISOString();
    const updated = await write(tx, before, { assignedUserId: input.userId }, now);
    await audit(tx, shopId, context.actor.id, "conversation.assigned", id, { from: before.assignedUserId, to: input.userId }, now);
    return shownConversation(updated);
  });
}

/** Hides the conversation until `until`. It comes back when the list is read; there is no timer. */
export async function snoozeConversation(database: Database, context: AdminActionContext, id: string, input: Expected & { until: string }, now = new Date()) {
  assertAdminActionContext(context);
  const until = new Date(input.until);
  if (Number.isNaN(until.getTime()) || until <= now) throw new DomainError("VALIDATION_ERROR", "Choose a time later than now", 422, { until: "IN_THE_PAST" });
  return database.transaction(async (tx) => {
    const before = await current(tx, context.shop.id, id, input.expectedVersion);
    return shownConversation(await write(tx, before, {
      status: "SNOOZED", snoozedUntil: until.toISOString(), waitingSince: null, closedAt: null, closedBy: null, assignedUserId: before.assignedUserId ?? context.actor.id,
    }, now.toISOString()));
  });
}

/** Nothing is left to do. The customer's next message opens it again. */
export async function closeConversation(database: Database, context: AdminActionContext, id: string, input: Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context.shop.id, id, input.expectedVersion);
    if (before.status === "CLOSED") return shownConversation(before);
    const now = new Date().toISOString();
    const updated = await write(tx, before, { status: "CLOSED", waitingSince: null, snoozedUntil: null, closedAt: now, closedBy: context.actor.id }, now);
    await audit(tx, context.shop.id, context.actor.id, "conversation.closed", id, { from: before.status }, now);
    return shownConversation(updated);
  });
}

/**
 * When the customer started to wait: the first customer message after the last answer, or a later time that came back
 * after it, whichever is first. Null when nobody waits.
 */
async function waitingSinceFromMessages(tx: Reader, conversation: Pick<ConversationRow, "id" | "shopId" | "remindedAt">) {
  const conversationId = conversation.id;
  const last = alias(messages, "last_answer");
  const [first] = await tx.select({ createdAt: messages.createdAt }).from(messages)
    .where(and(eq(messages.shopId, conversation.shopId), eq(messages.conversationId, conversationId), eq(messages.direction, "IN"),
      sql`not exists (select 1 from ${messagesAs("last_answer")} where ${last.conversationId} = ${conversationId} and ${isAnswer(last)} and ${cameAfter(last, messages.createdAt, messages.id)})`))
    .orderBy(asc(messages.createdAt), asc(messages.id)).limit(1);
  const [{ lastAnswer }] = await tx.select({ lastAnswer: sql<string | null>`max(${messages.createdAt})` }).from(messages).where(and(eq(messages.shopId, conversation.shopId), eq(messages.conversationId, conversationId), isAnswer()));
  const reminder = conversation.remindedAt && conversation.remindedAt > (lastAnswer ?? "") ? conversation.remindedAt : null;
  return [first?.createdAt, reminder].filter((time): time is string => !!time).sort()[0] ?? null;
}

/**
 * Opens a closed conversation or one set for later, also as the Undo of Close and Later. A customer who still waits goes back
 * to Needs reply with the time they started to wait, worked out from the messages.
 */
export async function reopenConversation(database: Database, context: AdminActionContext, id: string, input: Expected) {
  assertAdminActionContext(context);
  return database.transaction(async (tx) => {
    const before = await current(tx, context.shop.id, id, input.expectedVersion);
    if (before.status === "OPEN") return shownConversation(before);
    const now = new Date().toISOString();
    const updated = await write(tx, before, { status: "OPEN", waitingSince: await waitingSinceFromMessages(tx, before), snoozedUntil: null, closedAt: null, closedBy: null }, now);
    if (before.status === "CLOSED") await audit(tx, context.shop.id, context.actor.id, "conversation.reopened", id, {}, now);
    return shownConversation(updated);
  });
}

/** Moves the person's own mark forward to a message they really saw. An older tab can never move it back. */
export async function markSeen(database: Database, context: AdminActionContext, id: string, messageId: string) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const seen = await database.query.messages.findFirst({ where: and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.id, messageId)) });
  if (!seen) throw new DomainError("NOT_FOUND", "Message not found", 404);
  const marked = alias(messages, "marked");
  const now = new Date().toISOString();
  await database.insert(conversationReads).values({ shopId, conversationId: id, userId: context.actor.id, lastReadMessageId: seen.id, readAt: now })
    .onConflictDoUpdate({
      target: [conversationReads.conversationId, conversationReads.userId],
      set: { lastReadMessageId: seen.id, readAt: now },
      setWhere: sql`not exists (select 1 from ${messagesAs("marked")} where ${marked.id} = ${conversationReads.lastReadMessageId} and (${marked.createdAt}, ${marked.id}) >= (${seen.createdAt}, ${seen.id}))`,
    });
}

/** Moves the person's own mark to just before the customer's last message. Only while the customer waits for an answer. */
export async function markUnread(database: Database, context: AdminActionContext, id: string) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return database.transaction(async (tx) => {
    const { conversation } = await loadConversation(tx, shopId, id);
    if (conversation.status !== "OPEN" || !conversation.waitingSince) throw new DomainError("NOTHING_TO_MARK", "Nobody waits for an answer here", 409);
    const [lastIn] = await tx.select().from(messages).where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.direction, "IN"))).orderBy(desc(messages.createdAt), desc(messages.id)).limit(1);
    // A reminder that came back, after the customer's messages were deleted by their 24 months, has nothing to mark.
    if (!lastIn) throw new DomainError("NOTHING_TO_MARK", "Nobody waits for an answer here", 409);
    const [before] = await tx.select({ id: messages.id }).from(messages).where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), sql`(${messages.createdAt}, ${messages.id}) < (${lastIn.createdAt}, ${lastIn.id})`))
      .orderBy(desc(messages.createdAt), desc(messages.id)).limit(1);
    const mine = and(eq(conversationReads.conversationId, id), eq(conversationReads.userId, context.actor.id));
    if (!before) {
      await tx.delete(conversationReads).where(mine);
      return;
    }
    const now = new Date().toISOString();
    await tx.insert(conversationReads).values({ shopId, conversationId: id, userId: context.actor.id, lastReadMessageId: before.id, readAt: now })
      .onConflictDoUpdate({ target: [conversationReads.conversationId, conversationReads.userId], set: { lastReadMessageId: before.id, readAt: now } });
  });
}

/** Conversations set for later whose time has come are open again, waiting since that time. Runs when the list is read. */
async function wakeSnoozed(database: Database, shopId: string, now: string) {
  const due = and(eq(conversations.shopId, shopId), eq(conversations.status, "SNOOZED"), lte(conversations.snoozedUntil, now));
  // The menu asks often, so nothing is written when nothing is due.
  if (!(await database.$count(conversations, due))) return;
  await database.update(conversations).set({ status: "OPEN", waitingSince: sql`${conversations.snoozedUntil}`, remindedAt: sql`${conversations.snoozedUntil}`, snoozedUntil: null, version: sql`${conversations.version} + 1`, updatedAt: now })
    .where(due);
}

/** The first instant that is still kept: messages that came before it are too old and never shown (ADR-0025). */
export async function oldestKeptMessageTime(reader: Reader, shopId: string, today: string) {
  return instantInTimezone(addCalendarMonths(today, -MESSAGES_KEPT_MONTHS), "00:00", await shopTimezone(reader, shopId)).toISOString();
}

/** A customer whose hold has not ended keeps their messages. */
export const holdActive = (today: string) => sql`${customers.retentionHoldUntil} is not null and ${customers.retentionHoldUntil} > ${today}`;

/** The conversations staff see, with a count for each view and the reader's own number of new messages. */
export async function listConversations(database: Database, context: AdminActionContext, query: AdminListQuery, view: InboxView = "needs_reply", now = new Date()) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const me = context.actor.id;
  await wakeSnoozed(database, shopId, now.toISOString());
  const today = await shopToday(database, shopId, now);
  const keptFrom = await oldestKeptMessageTime(database, shopId, today);
  const notSeenBefore = new Date(now.getTime() - ANSWER_NOT_SEEN_MINUTES * 60_000).toISOString();

  const lastOut = alias(messages, "last_out");
  const later = alias(messages, "later_answer");
  const answer = alias(messages, "answer");
  const mark = alias(messages, "mark");
  const unseenAnswer = sql`exists (select 1 from ${messagesAs("last_out")} where ${lastOut.conversationId} = ${conversations.id} and ${lastOut.direction} = 'OUT'
    and ${lastOut.status} not in ('READ', 'FAILED') and ${lastOut.createdAt} <= ${notSeenBefore}
    and not exists (select 1 from ${messagesAs("later_answer")} where ${later.conversationId} = ${conversations.id} and (${later.direction} = 'OUT' or ${later.type} = 'CALL') and ${cameAfter(later, lastOut.createdAt, lastOut.id)}))`;
  /** A website answer that nobody has seen in 10 minutes shows under Needs reply, not Answered. */
  const answerNotSeen = and(eq(conversations.status, "OPEN"), isNull(conversations.waitingSince), eq(channelAccounts.channel, "WEB_CHAT"), unseenAnswer)!;
  const views: Record<InboxView, SQL> = {
    needs_reply: and(eq(conversations.status, "OPEN"), or(isNotNull(conversations.waitingSince), answerNotSeen))!,
    mine: and(eq(conversations.assignedUserId, me), ne(conversations.status, "CLOSED"))!,
    answered: and(eq(conversations.status, "OPEN"), isNull(conversations.waitingSince), not(answerNotSeen))!,
    later: eq(conversations.status, "SNOOZED"),
    closed: eq(conversations.status, "CLOSED"),
    all: isNull(channelContacts.blockedAt),
  };
  const shown = and(eq(conversations.shopId, shopId), or(sql`${conversations.lastMessageAt} >= ${keptFrom}`, holdActive(today)));

  const sum = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);
  const [summary] = await database.select({
    needs_reply: sum(views.needs_reply), mine: sum(views.mine), answered: sum(views.answered), later: sum(views.later), closed: sum(views.closed), all: sum(views.all),
  }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .where(shown);

  const total = summary[view];
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const effective = { ...query, page, offset: (page - 1) * query.pageSize };
  const lastAnswerAt = sql`(select max(${answer.createdAt}) from ${messagesAs("answer")} where ${answer.conversationId} = ${conversations.id} and ${isAnswer(answer)})`;
  const markedAt = sql`(select ${mark.createdAt} from ${conversationReads} inner join ${messagesAs("mark")} on ${mark.id} = ${conversationReads.lastReadMessageId}
    where ${conversationReads.conversationId} = ${conversations.id} and ${conversationReads.userId} = ${me})`;
  const unread = sql<number>`case when ${conversations.status} = 'CLOSED' then 0 else (select count(*) from ${messages} where ${messages.conversationId} = ${conversations.id}
    and ${messages.direction} = 'IN' and ${messages.createdAt} > coalesce(${lastAnswerAt}, '') and ${messages.createdAt} > coalesce(${markedAt}, '')) end`.mapWith(Number);
  const assignee = alias(users, "assignee");
  const rows = await database.select({
    conversation: conversations, contact: channelContacts, channel: channelAccounts.channel,
    customer: { id: customers.id, name: customers.name },
    assignee: { id: assignee.id, name: assignee.displayName },
    preview: { type: messages.type, body: messages.body, direction: messages.direction },
    unread, answerNotSeen: sql<number>`case when ${answerNotSeen} then 1 else 0 end`.mapWith(Number),
  }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .leftJoin(assignee, eq(assignee.id, conversations.assignedUserId))
    .leftJoin(messages, eq(messages.id, conversations.lastMessageId))
    .where(and(shown, views[view]))
    // The person who has waited longest comes first; elsewhere the newest.
    .orderBy(...(view === "needs_reply" ? [asc(sql`coalesce(${conversations.waitingSince}, ${conversations.lastMessageAt})`)] : [desc(conversations.lastMessageAt)]), asc(conversations.id))
    .limit(query.pageSize).offset(effective.offset);

  const items = rows.map((row) => ({
    id: row.conversation.id,
    version: row.conversation.version,
    channel: row.channel,
    /** The customer's name, else what the visitor typed. */
    name: row.customer?.name ?? row.contact.displayName,
    preview: row.preview && { kind: row.preview.type, text: row.preview.body?.slice(0, 200) ?? null, from: row.preview.direction === "IN" ? "CUSTOMER" as const : row.preview.direction === "OUT" ? "STAFF" as const : "NOTE" as const },
    status: row.conversation.status,
    waitingSince: row.conversation.waitingSince,
    snoozedUntil: row.conversation.snoozedUntil,
    lastMessageAt: row.conversation.lastMessageAt,
    assignee: row.assignee?.id ? { id: row.assignee.id, name: row.assignee.name } : null,
    /** New to the reader: customer messages after their own mark and after the last answer. */
    unread: row.unread,
    answerNotSeen: row.answerNotSeen === 1,
    customerLink: {
      status: row.contact.linkStatus,
      customerId: row.contact.customerId,
      /** False while only the system linked it: staff must still ask who is writing (#1176). */
      checked: row.contact.linkedBy !== null && row.contact.linkedBy !== "system",
      /** Whether the name the visitor typed fits the saved customer's. Null without both. */
      nameFits: row.customer?.name && row.contact.displayName ? nameFits(row.contact.displayName, row.customer.name) : null,
    },
  }));
  return { ...paged(items, total, effective), summary };
}

/** For the menu: people who wait for a reply, never the number of new messages. */
export async function countNeedingReply(database: Database, context: AdminActionContext, now = new Date()) {
  const { summary } = await listConversations(database, context, { q: "", page: 1, pageSize: 1, offset: 0 }, "needs_reply", now);
  return summary.needs_reply;
}

/**
 * The last day each customer was in touch: a customer message, a reply or a written-down call. A note does not count.
 * Only conversations linked to the customer count, because only those are theirs for sure.
 */
export async function lastMessageTimes(reader: Reader, shopId: string, customerIds?: string[]) {
  const rows = await reader.select({ customerId: channelContacts.customerId, at: sql<string>`max(${messages.createdAt})` }).from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .where(and(eq(messages.shopId, shopId), eq(channelContacts.linkStatus, "LINKED"), isNotNull(channelContacts.customerId),
      customerIds ? inArray(channelContacts.customerId, customerIds) : undefined, or(eq(messages.direction, "IN"), isAnswer())))
    .groupBy(channelContacts.customerId);
  return new Map(rows.map(({ customerId, at }) => [customerId!, at]));
}
