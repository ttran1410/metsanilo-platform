import { randomUUID } from "node:crypto";
import { and, desc, eq, notExists, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { channelContacts, conversationOrders, conversations, customers, orders } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "../admin-action-context";
import { DomainError } from "../errors";
import { withBusyRetry } from "../payment-retry";
import { shopToday } from "../shop-time";
import { writeContact } from "./contacts";
import { audit, holdActive, loadConversation, oldestKeptMessageTime } from "./conversations";
import { realOrder } from "../test-orders";

/**
 * Orders beside a conversation (#1204). A link changes nothing in the order, and it stays when the order moves to another
 * customer (#1178). Audit entries hold IDs only.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** What staff see of an order beside a conversation. */
export const orderSummary = {
  id: orders.id, publicReference: orders.publicReference, status: orders.status, fulfillmentDate: orders.fulfillmentDate, fulfillmentMethod: orders.fulfillmentMethod, productName: orders.productNameEn, volumeMl: orders.volumeMl,
};

/** Linking the same order again changes nothing. */
async function link(tx: Transaction, { shopId, conversationId, orderId, actor, now }: { shopId: string; conversationId: string; orderId: string; actor: string; now: string }) {
  const { rowsAffected } = await tx.insert(conversationOrders).values({ id: randomUUID(), shopId, conversationId, orderId, linkedBy: actor, createdAt: now }).onConflictDoNothing();
  if (rowsAffected) await audit(tx, shopId, actor, "conversation.order_linked", conversationId, { orderId }, now);
}

/**
 * An order that staff made from a conversation, in the order's own transaction: both are saved or neither. A conversation
 * without a customer gets the order's; one that has a customer keeps it.
 */
export async function linkNewOrder(tx: Transaction, input: { shopId: string; conversationId: string; orderId: string; customerId: string | null; actor: string; now: string }) {
  const { shopId, conversationId, customerId, actor, now } = input;
  const { contact } = await loadConversation(tx, shopId, conversationId);
  await link(tx, input);
  if (contact.customerId || !customerId) return;
  await writeContact(tx, contact, { customerId, linkStatus: "LINKED", linkedBy: actor, linkedAt: now }, now);
  await audit(tx, shopId, actor, "conversation.customer_linked", conversationId, { contactId: contact.id, customerId, orderId: input.orderId }, now);
}

/** An order that the customer made in the chat (#1210), linked after it was saved. It changes nothing about whose conversation it is. */
export async function linkChatOrder(database: Database, input: { shopId: string; conversationId: string; orderId: string }) {
  await withBusyRetry(() => database.transaction((tx) => link(tx, { ...input, actor: "system", now: new Date().toISOString() })));
}

/** Links an order that exists, by its ID or its whole number. */
export async function linkOrder(database: Database, context: AdminActionContext, conversationId: string, input: { orderId: string } | { publicReference: string }) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return database.transaction(async (tx) => {
    await loadConversation(tx, shopId, conversationId);
    const which = "orderId" in input ? eq(orders.id, input.orderId) : eq(orders.publicReference, input.publicReference.trim().toUpperCase());
    const [order] = await tx.select({ id: orders.id, publicReference: orders.publicReference }).from(orders).where(and(eq(orders.shopId, shopId), realOrder, which));
    if (!order) throw new DomainError("VALIDATION_ERROR", "No order has this number", 422, { publicReference: "NOT_FOUND" });
    await link(tx, { shopId, conversationId, orderId: order.id, actor: context.actor.id, now: new Date().toISOString() });
    return order;
  });
}

/** Takes the order off the conversation. A second press changes nothing. */
export async function unlinkOrder(database: Database, context: AdminActionContext, conversationId: string, orderId: string) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  await database.transaction(async (tx) => {
    await loadConversation(tx, shopId, conversationId);
    const { rowsAffected } = await tx.delete(conversationOrders).where(and(eq(conversationOrders.shopId, shopId), eq(conversationOrders.conversationId, conversationId), eq(conversationOrders.orderId, orderId)));
    if (rowsAffected) await audit(tx, shopId, context.actor.id, "conversation.order_unlinked", conversationId, { orderId }, new Date().toISOString());
  });
}

/** The orders linked to a conversation, the latest day first. */
export const linkedOrders = (database: Database, shopId: string, conversationId: string) => database.select(orderSummary).from(conversationOrders)
  .innerJoin(orders, eq(orders.id, conversationOrders.orderId))
  .where(and(eq(conversationOrders.shopId, shopId), eq(conversationOrders.conversationId, conversationId), realOrder)).orderBy(desc(orders.fulfillmentDate), desc(orders.id));

/**
 * Orders with the number the visitor typed that are not linked yet, the latest day first. The name on each helps to choose.
 * None without `customers.read`: they would say that the number is known here, and whose it is.
 */
export async function ordersToLink(database: Database, context: AdminActionContext, conversationId: string, canReadCustomers: boolean) {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const { contact } = await loadConversation(database, shopId, conversationId);
  if (!contact.phone || !canReadCustomers) return [];
  return database.select({ ...orderSummary, customerName: orders.customerName }).from(orders)
    .where(and(eq(orders.shopId, shopId), realOrder, eq(orders.mobile, contact.phone), notExists(database.select({ id: conversationOrders.id }).from(conversationOrders)
      .where(and(eq(conversationOrders.conversationId, conversationId), eq(conversationOrders.orderId, orders.id))))))
    .orderBy(desc(orders.fulfillmentDate), desc(orders.id)).limit(10);
}

/** The conversations shown on an order or a customer: only those the inbox still shows (ADR-0025), the newest first. */
async function conversationsWhere(database: Database, shopId: string, where: SQL) {
  const today = await shopToday(database, shopId);
  const keptFrom = await oldestKeptMessageTime(database, shopId, today);
  return database.select({ id: conversations.id, lastMessageAt: conversations.lastMessageAt }).from(conversations)
    .innerJoin(channelContacts, eq(channelContacts.id, conversations.contactId))
    .leftJoin(customers, eq(customers.id, channelContacts.customerId))
    .where(and(eq(conversations.shopId, shopId), where, or(sql`${conversations.lastMessageAt} >= ${keptFrom}`, holdActive(today)))).orderBy(desc(conversations.lastMessageAt), desc(conversations.id));
}
export type ShownConversation = Awaited<ReturnType<typeof conversationsWhere>>[number];
export const conversationsOfOrder = (database: Database, shopId: string, orderId: string) =>
  conversationsWhere(database, shopId, sql`exists (select 1 from ${conversationOrders} where ${conversationOrders.conversationId} = ${conversations.id} and ${conversationOrders.orderId} = ${orderId})`);
export const conversationsOfCustomer = (database: Database, shopId: string, customerId: string) => conversationsWhere(database, shopId, eq(channelContacts.customerId, customerId));
