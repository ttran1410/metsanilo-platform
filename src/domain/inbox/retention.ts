import { and, eq, inArray, isNotNull, lt, ne, notExists, notInArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { channelContacts, conversationOrders, conversationReads, conversations, customerIdentityKeys, customers, messages } from "@/db/schema";
import { mobileClaimHash } from "../customer-identity";
import { holdActive, oldestKeptMessageTime } from "./conversations";
import { forgetAskedMessages, forgetConversationLinks } from "./waiting-link";

/**
 * How long conversations stay, and what erasing and joining customers do with them (#1201, ADR-0025). Each message is kept
 * 24 months, also when the customer stays; a hold keeps it longer. Erasing a customer leaves no message, name or number.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Deletes contacts with their conversations, messages, read marks and order links. Places in line stay, without the link. */
async function deleteContacts(tx: Transaction, shopId: string, contactIds: string[]) {
  if (!contactIds.length) return 0;
  const ofContacts = tx.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.shopId, shopId), inArray(conversations.contactId, contactIds)));
  const ofConversations = tx.select({ id: messages.id }).from(messages).where(and(eq(messages.shopId, shopId), inArray(messages.conversationId, ofContacts)));
  await forgetConversationLinks(tx, shopId, ofContacts);
  await forgetAskedMessages(tx, shopId, ofConversations);
  await tx.delete(messages).where(and(eq(messages.shopId, shopId), inArray(messages.conversationId, ofContacts)));
  await tx.delete(conversationReads).where(and(eq(conversationReads.shopId, shopId), inArray(conversationReads.conversationId, ofContacts)));
  await tx.delete(conversationOrders).where(and(eq(conversationOrders.shopId, shopId), inArray(conversationOrders.conversationId, ofContacts)));
  await tx.delete(conversations).where(and(eq(conversations.shopId, shopId), inArray(conversations.contactId, contactIds)));
  return (await tx.delete(channelContacts).where(and(eq(channelContacts.shopId, shopId), inArray(channelContacts.id, contactIds)))).rowsAffected;
}

/**
 * For erasing a customer, while the profile still has its number: their conversations, and those that only the system
 * suggested for one of their numbers when no other customer has that number. A conversation that staff unlinked is another
 * person's, so it stays.
 */
export async function eraseConversationsOf(tx: Transaction, shopId: string, customerId: string) {
  const [profile] = await tx.select({ mobile: customers.mobile }).from(customers).where(and(eq(customers.shopId, shopId), eq(customers.id, customerId)));
  const claims = await tx.select({ customerId: customerIdentityKeys.customerId, hash: customerIdentityKeys.identifierHash }).from(customerIdentityKeys)
    .where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.identifierType, "MOBILE")));
  const suggested = await tx.select({ id: channelContacts.id, phone: channelContacts.phone }).from(channelContacts)
    .where(and(eq(channelContacts.shopId, shopId), eq(channelContacts.linkStatus, "SUGGESTED"), eq(channelContacts.linkedBy, "system"), isNotNull(channelContacts.phone)));
  const holders = (phone: string) => new Set(claims.filter(({ hash }) => hash === mobileClaimHash(phone)).map((claim) => claim.customerId));
  const others = suggested.length ? await tx.select({ mobile: customers.mobile }).from(customers)
    .where(and(eq(customers.shopId, shopId), ne(customers.id, customerId), inArray(customers.mobile, suggested.map(({ phone }) => phone!)))) : [];
  const theirs = suggested.filter(({ phone }) => {
    const holding = holders(phone!);
    const isTheirs = phone === profile?.mobile || holding.has(customerId);
    holding.delete(customerId);
    return isTheirs && holding.size === 0 && !others.some(({ mobile }) => mobile === phone);
  }).map(({ id }) => id);
  const linked = await tx.select({ id: channelContacts.id }).from(channelContacts).where(and(eq(channelContacts.shopId, shopId), eq(channelContacts.customerId, customerId)));
  return deleteContacts(tx, shopId, [...linked.map(({ id }) => id), ...theirs]);
}

/** Before the duplicate is deleted: its conversations follow the customer who stays. */
export async function joinConversations(tx: Transaction, shopId: string, primaryId: string, duplicateId: string) {
  return (await tx.update(channelContacts).set({ customerId: primaryId }).where(and(eq(channelContacts.shopId, shopId), eq(channelContacts.customerId, duplicateId)))).rowsAffected;
}

/** Conversations of a customer whose hold has not ended. Their messages stay. */
const heldConversations = (reader: Pick<Database, "select">, shopId: string, today: string) => reader.select({ id: conversations.id }).from(conversations)
  .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
  .innerJoin(customers, eq(customers.id, channelContacts.customerId))
  .where(and(eq(conversations.shopId, shopId), holdActive(today)));

const tooOld = (reader: Pick<Database, "select">, shopId: string, keptFrom: string, today: string) =>
  and(eq(messages.shopId, shopId), lt(messages.createdAt, keptFrom), notInArray(messages.conversationId, heldConversations(reader, shopId, today)));

/** For the cleanup: how many messages are past their 24 months on `today`. */
export async function countOldMessages(database: Database, shopId: string, today: string) {
  return database.$count(messages, tooOld(database, shopId, await oldestKeptMessageTime(database, shopId, today), today));
}

/** Deletes the messages past their 24 months, then each conversation left without a message, with its contact. */
export async function removeOldMessages(tx: Transaction, shopId: string, today: string) {
  const old = tooOld(tx, shopId, await oldestKeptMessageTime(tx, shopId, today), today);
  await forgetAskedMessages(tx, shopId, tx.select({ id: messages.id }).from(messages).where(old));
  const { rowsAffected } = await tx.delete(messages).where(old);
  const empty = await tx.select({ id: conversations.contactId }).from(conversations)
    .where(and(eq(conversations.shopId, shopId), notExists(tx.select({ id: messages.id }).from(messages).where(eq(messages.conversationId, conversations.id)))));
  await deleteContacts(tx, shopId, empty.map(({ id }) => id));
  return rowsAffected;
}
