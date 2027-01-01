import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orderSources } from "@/db/schema";
import { DEFAULT_ORDER_SOURCES } from "@/lib/order-sources";
import { DomainError } from "./errors";

/** One of the six that every shop starts with. */
export const isBuiltInSource = (key: string) => DEFAULT_ORDER_SOURCES.some((source) => source.key === key);

/**
 * Staff may save an order with a built-in source, also a switched-off one because the form starts with Phone, or with an
 * active one that the shop added in Settings (#1430). Call it after the check for a repeated request.
 */
export async function assertOrderSource(reader: Pick<Database, "query">, shopId: string, key: string) {
  if (isBuiltInSource(key)) return;
  const own = await reader.query.orderSources.findFirst({ where: and(eq(orderSources.shopId, shopId), eq(orderSources.key, key), eq(orderSources.active, true)), columns: { id: true } });
  if (!own) throw new DomainError("VALIDATION_ERROR", "This way to order is not in use any more. Choose another one in Came in by.", 422, { source: "NOT_IN_USE" });
}
