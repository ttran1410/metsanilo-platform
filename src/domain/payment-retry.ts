import { and, eq } from "drizzle-orm";
import { isBusyDatabaseError } from "@/db/busy-error";
import type { Database } from "@/db/client";
import { orderPayments } from "@/db/schema";
import { DomainError } from "./errors";
import { IDEMPOTENCY_KEY_MAX_LENGTH, PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH } from "./order-input";

/** Every payment and refund carries the retry key of its dialog. A page opened before this rule sends none, so the message asks for a reload (#791). */
export function assertPaymentRetryKey(idempotencyKey: string) {
  if (idempotencyKey.length >= PUBLIC_IDEMPOTENCY_KEY_MIN_LENGTH && idempotencyKey.length <= IDEMPOTENCY_KEY_MAX_LENGTH) return;
  throw new DomainError("VALIDATION_ERROR", "Nothing was recorded, because this page is out of date. Reload it, check the payments on the order, then try again.", 422, { idempotencyKey: "INVALID_IDEMPOTENCY_KEY" });
}

/** The row an earlier request with this key recorded, or undefined for a new key. The same key with other content is refused. */
export async function findRecordedPayment(
  database: { query: Database["query"] },
  input: Pick<typeof orderPayments.$inferSelect, "shopId" | "orderId" | "kind" | "amountCents" | "method" | "reference"> & { idempotencyKey: string },
) {
  const recorded = await database.query.orderPayments.findFirst({ where: and(eq(orderPayments.shopId, input.shopId), eq(orderPayments.idempotencyKey, input.idempotencyKey)) });
  if (!recorded) return undefined;
  const sameContent = (["orderId", "kind", "amountCents", "method", "reference"] as const).every((field) => recorded[field] === input[field]);
  if (!sameContent) throw new DomainError("IDEMPOTENCY_CONFLICT", "This dialog already recorded a payment or refund with other details. Close it, reload the order and check its payments.", 409);
  return recorded;
}

/** Runs a payment transaction again while another one holds the database, so concurrent requests with one key all get the one row. */
export async function withBusyRetry<T>(run: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isBusyDatabaseError(error) || attempt >= 10) throw error;
    await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
    return withBusyRetry(run, attempt + 1);
  }
}
