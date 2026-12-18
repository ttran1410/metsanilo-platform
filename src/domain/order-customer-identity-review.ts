import { isBusyDatabaseError } from "@/db/busy-error";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orderCustomerIdentityReviews, orders } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { DomainError } from "./errors";

export async function resolveOrderCustomerIdentity(
  database: Database,
  context: AdminActionContext,
  input: { orderId: string; customerId: string; expectedVersion: number; reason: string },
  busyRetry = 0,
): Promise<{ customerId: string; version: number }> {
  assertAdminActionContext(context);
  const reason = input.reason.trim();
  if (!reason) throw new DomainError("VALIDATION_ERROR", "A resolution reason is required.", 422);
  const shopId = context.shop.id;
  const actor = context.actor.email || context.actor.id;
  return database.transaction(async (tx) => {
    const review = await tx.query.orderCustomerIdentityReviews.findFirst({
      where: and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.orderId, input.orderId), eq(orderCustomerIdentityReviews.status, "PENDING")),
    });
    if (!review) throw new DomainError("IDENTITY_REVIEW_NOT_PENDING", "No pending identity review exists.", 409);

    const customer = await tx.query.customers.findFirst({
      where: and(eq(customers.shopId, shopId), eq(customers.id, input.customerId)),
    });
    if (!isCustomerLinkEligible(customer)) {
      throw new DomainError("NOT_FOUND", "Customer not found", 404);
    }
    const now = new Date().toISOString();
    const [order] = await tx.update(orders).set({
      customerId: customer.id,
      version: input.expectedVersion + 1,
      updatedAt: now,
    }).where(and(
      eq(orders.shopId, shopId),
      eq(orders.id, input.orderId),
      eq(orders.version, input.expectedVersion),
      isNull(orders.customerId),
    )).returning();
    if (!order) throw new DomainError("STALE_VERSION", "Order changed. Reload and try again.", 409);
    await tx.update(orderCustomerIdentityReviews).set({
      status: "RESOLVED",
      resolvedAt: now,
      resolvedBy: actor,
    }).where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.id, review.id)));
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId, actor, action: "order.customer_identity_resolved",
      entityType: "order", entityId: order.id,
      detailsJson: JSON.stringify({ customerId: customer.id, reason }), createdAt: now,
    });
    return { customerId: customer.id, version: order.version };
  }).catch(async (error: unknown) => {
    if (!isBusyDatabaseError(error)) throw error;
    if (busyRetry >= 4) {
      throw new DomainError("IDENTITY_REVIEW_BUSY", "The order is being updated. Reload and try again.", 409);
    }
    await new Promise((resolve) => setTimeout(resolve, 15 * (busyRetry + 1)));
    return resolveOrderCustomerIdentity(database, context, input, busyRetry + 1);
  });
}

export const pendingOrderIdentityReview = sql`exists (
  select 1 from ${orderCustomerIdentityReviews}
  where "order_customer_identity_reviews"."shop_id" = "orders"."shop_id"
    and "order_customer_identity_reviews"."order_id" = "orders"."id"
    and "order_customer_identity_reviews"."status" = 'PENDING'
)`;

