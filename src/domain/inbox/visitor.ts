import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { channelAccounts, channelContacts, conversations, messages, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { answerHoursOf, waitsTooLong } from "../answer-hours";
import { DomainError } from "../errors";
import { normalizeMobile } from "../order-input";
import { withBusyRetry } from "../payment-retry";
import { shopCountry } from "../shop-location";
import { conversationEnded, firstUnanswered, receiveCustomerMessage, visitorHash, visitorKeyWorks, type CustomerMessage } from "./conversations";

/**
 * The customer's side of a website conversation (#1205). The visitor's key is the only way in: no function takes a
 * conversation's ID, and none tells whether a number or a name is known. Notes, calls and the names of staff never leave.
 */

/** 32 random bytes that the browser makes with the first message. */
export const VISITOR_KEY = /^[0-9a-f]{64}$/;
/** The newest messages the window shows. */
const SHOWN = 100;

export type VisitorMessage = { id: string; from: "CUSTOMER" | "STAFF"; text: string; sentAt: string };
export type VisitorConversation = {
  /** Oldest first. */
  messages: VisitorMessage[];
  /** Answers the customer has not seen. */
  unseen: number;
  /** False when messages to staff were turned off, or this visitor is blocked. */
  canWrite: boolean;
  /** Nobody has answered for too long, counted only in the hours when the shop answers (#1438). */
  late: boolean;
};
/** Counts the request, and throws when there are too many. Called only for a message that is not saved yet. */
type CountRequest = () => Promise<void>;

/** Whether customers can write to staff now. */
export async function staffChat(database: Pick<Database, "query">) {
  const shop = await database.query.shops.findFirst({ columns: { chatEnabled: true, chatStaffEnabled: true }, where: eq(shops.id, env().SHOP_ID) });
  return shop?.chatEnabled === true && shop.chatStaffEnabled === true;
}
export async function assertStaffChat(database: Pick<Database, "query">) {
  if (!await staffChat(database)) throw new DomainError("CHAT_OFF", "Messages to staff are turned off", 409);
}

/** The conversation that a key opens now. An old key, a wrong one and one from another shop find nothing. */
export async function findOpen(database: Database, key: string | null, now = new Date()) {
  if (!key || !VISITOR_KEY.test(key)) return undefined;
  const { SHOP_ID: shopId } = env();
  const [found] = await database.select({ id: conversations.id, contactId: channelContacts.id, phone: channelContacts.phone, status: conversations.status, lastInboundAt: conversations.lastInboundAt, blockedAt: channelContacts.blockedAt, account: channelAccounts.status }).from(channelContacts)
    .innerJoin(conversations, eq(conversations.contactId, channelContacts.id))
    .innerJoin(channelAccounts, eq(channelAccounts.id, channelContacts.channelAccountId))
    .where(and(eq(channelContacts.shopId, shopId), eq(channelContacts.externalId, visitorHash(key)), eq(channelAccounts.channel, "WEB_CHAT"), eq(channelAccounts.provider, "OWN")));
  return found && visitorKeyWorks(found.lastInboundAt, now) ? { ...found, shopId } : undefined;
}
async function open(database: Database, key: string | null) {
  const found = await findOpen(database, key);
  if (!found) throw conversationEnded();
  return found;
}

/**
 * The conversation in the customer's browser, when the number is the same too (accepted by the owner on 31 December 2026):
 * for a place on the waiting list (#1207) and an order from the chat (#1210). On a shared computer another person can use
 * their own number. A lookup that fails links nothing and never stops the request. Only the type is logged: the text can hold data.
 */
export async function ownConversation(database: Database, key: string | null, phone: string) {
  try {
    const chat = await findOpen(database, key);
    return chat && !chat.blockedAt && chat.phone !== null && chat.phone === normalizeMobile(phone, await shopCountry(database, env().SHOP_ID)) ? chat.id : null;
  } catch (error) {
    if (!(error instanceof DomainError)) console.error("Own conversation lookup failed", { errorType: error instanceof Error ? error.name : typeof error });
    return null;
  }
}

/** Whether this very message was saved for this key, so sending it again after a lost answer counts nothing. */
async function wasSaved(database: Database, key: string, { idempotencyKey, body }: Pick<CustomerMessage, "idempotencyKey" | "body">) {
  const [prior] = await database.select({ body: messages.body }).from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .where(and(eq(messages.shopId, env().SHOP_ID), eq(messages.idempotencyKey, idempotencyKey), eq(messages.direction, "IN"), eq(channelContacts.externalId, visitorHash(key))));
  return prior?.body === body.trim();
}

async function waitsForAnswer(database: Database, conversation: { id: string; shopId: string }) {
  const [since, shop] = await Promise.all([firstUnanswered(database, conversation), database.query.shops.findFirst({ columns: { timezone: true, chatAnswerDays: true, chatAnswerFrom: true, chatAnswerTo: true }, where: eq(shops.id, conversation.shopId) })]);
  return since !== null && shop !== undefined && waitsTooLong(since, answerHoursOf(shop), shop.timezone, new Date());
}

/** What the customer may see: their own messages and the answers. */
export async function readVisitorConversation(database: Database, key: string | null): Promise<VisitorConversation> {
  const { id, shopId, status, blockedAt, account } = await open(database, key);
  const answers = and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.type, "TEXT"));
  const rows = await database.select({ id: messages.id, direction: messages.direction, body: messages.body, sentAt: messages.sentAt }).from(messages)
    .where(and(answers, inArray(messages.direction, ["IN", "OUT"]), sql`${messages.status} != 'FAILED'`)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(SHOWN);
  const canWrite = blockedAt === null && account === "CONNECTED" && await staffChat(database);
  return {
    messages: rows.toReversed().map((row) => ({ id: row.id, from: row.direction === "IN" ? "CUSTOMER" : "STAFF", text: row.body ?? "", sentAt: row.sentAt })),
    unseen: await database.$count(messages, and(answers, eq(messages.direction, "OUT"), inArray(messages.status, ["SENT", "DELIVERED"]))),
    canWrite,
    // Also after staff set it for later: the customer still waits. Closing it says that no answer is needed.
    late: canWrite && status !== "CLOSED" && await waitsForAnswer(database, { id, shopId }),
  };
}

export type FirstMessage = Required<Pick<CustomerMessage, "visitorKey" | "body" | "idempotencyKey" | "asked">> & { name: string; phone: string };

/**
 * The customer writes to staff for the first time. The browser made the key, so sending the same message again after a lost
 * answer finds the same conversation; any other message with a key that is in use is refused. `cookieKey` is what the
 * browser has already: a page that did not know of its conversation gets `CONVERSATION_OPEN`, never a second one.
 */
export async function startVisitorConversation(database: Database, input: FirstMessage, cookieKey: string | null, count: CountRequest) {
  if (!await wasSaved(database, input.visitorKey, input)) {
    await assertStaffChat(database);
    if (await findOpen(database, cookieKey)) throw new DomainError("CONVERSATION_OPEN", "There is a conversation on this device already", 409);
    // A wrong number is refused before it counts, so three typing mistakes do not stop the customer for an hour.
    normalizeMobile(input.phone, await shopCountry(database, env().SHOP_ID));
    await count();
    await withBusyRetry(() => receiveCustomerMessage(database, { ...input, conversation: "NEW" }));
  }
  return readVisitorConversation(database, input.visitorKey);
}

/** The customer writes more. */
export async function writeAsVisitor(database: Database, key: string | null, input: Pick<CustomerMessage, "body" | "idempotencyKey">, count: CountRequest) {
  await open(database, key);
  if (!await wasSaved(database, key!, input)) {
    await assertStaffChat(database);
    await count();
    await withBusyRetry(() => receiveCustomerMessage(database, { ...input, visitorKey: key!, conversation: "OPEN" }));
  }
  return readVisitorConversation(database, key);
}

/** The browser showed the answers up to this one. */
export async function markSeenByVisitor(database: Database, key: string | null, messageId: string) {
  const { id, shopId } = await open(database, key);
  const [last] = await database.select({ id: messages.id, createdAt: messages.createdAt }).from(messages).where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.id, messageId), eq(messages.direction, "OUT")));
  if (!last) throw new DomainError("VALIDATION_ERROR", "Unknown message", 422, { messageId: "UNKNOWN" });
  await database.update(messages).set({ status: "READ" }).where(and(eq(messages.shopId, shopId), eq(messages.conversationId, id), eq(messages.direction, "OUT"),
    inArray(messages.status, ["SENT", "DELIVERED"]), sql`(${messages.createdAt}, ${messages.id}) <= (${last.createdAt}, ${last.id})`));
}

/** Ends the chat on this device: the key opens nothing any more, also a copy of it. Staff keep the conversation. */
export async function endVisitorConversation(database: Database, key: string | null) {
  const found = await findOpen(database, key);
  if (found) await database.update(channelContacts).set({ externalId: null, updatedAt: new Date().toISOString() }).where(and(eq(channelContacts.shopId, found.shopId), eq(channelContacts.id, found.contactId)));
}
