import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orders, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "../errors";
import { linkChatOrder } from "../inbox/conversation-orders";
import { ownConversation } from "../inbox/visitor";
import { normalizeMobile, normalizePostcode } from "../order-input";
import { readOrderInput, submitOrder, type SentOrder } from "../orders";
import { shopCountry } from "../shop-location";

const savedOrder = (database: Database, idempotencyKey: string) => database.query.orders.findFirst({ columns: { id: true }, where: and(eq(orders.shopId, env().SHOP_ID), eq(orders.idempotencyKey, idempotencyKey)) });

/**
 * The customer pressed the last button in the chat (#1210). `submitOrder` makes the order by the rules of the reservation
 * page. A wrong form and an order that is saved already do not count. Sent again after a lost answer, a saved order gets
 * the same answer, also when orders in the chat were turned off since.
 */
export async function orderFromChat(database: Database, unknownInput: unknown, cookieKey: string | null, count: () => Promise<void>): Promise<SentOrder> {
  const input = readOrderInput(unknownInput);
  if (await savedOrder(database, input.idempotencyKey)) return submitOrder(database, input, { entryPoint: "CHAT" });

  const { SHOP_ID: shopId } = env();
  const shop = await database.query.shops.findFirst({ columns: { chatEnabled: true, chatOrdersEnabled: true }, where: eq(shops.id, shopId) });
  if (!shop?.chatEnabled || !shop.chatOrdersEnabled) throw new DomainError("CHAT_OFF", "Orders in the chat are turned off", 409);
  const country = await shopCountry(database, shopId);
  normalizeMobile(input.mobile, country);
  if (input.fulfillmentMethod === "DELIVERY") normalizePostcode(input.postalCode, country);
  await count();
  const sent = await submitOrder(database, input, { entryPoint: "CHAT" });
  await linkToOwnConversation(database, input.idempotencyKey, input.mobile!, cookieKey);
  return sent;
}

/** The order is saved, so a link that fails loses nothing: staff can link it by hand. The customer's answer never says which. */
async function linkToOwnConversation(database: Database, idempotencyKey: string, phone: string, cookieKey: string | null) {
  try {
    const conversationId = await ownConversation(database, cookieKey, phone);
    const order = conversationId && await savedOrder(database, idempotencyKey);
    if (order) await linkChatOrder(database, { shopId: env().SHOP_ID, conversationId, orderId: order.id });
  } catch (error) {
    console.error("Chat order link failed", { errorType: error instanceof Error ? error.name : typeof error });
  }
}
