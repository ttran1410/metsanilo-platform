import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { DomainError } from "./errors";
import { createExternalOrder, createHistoricalOrder } from "./operations";
import { checkOrderDay, listOrderDays } from "./order-day-check";

export async function createAdminHistoricalOrder(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof createHistoricalOrder>[1], "allowIdentityResolution">) {
  assertAdminActionContext(context);
  // Recording money needs its own permission here too (#754); the order alone needs only `orders.create`.
  if (input.paymentAmountCents !== undefined && !await hasUserPermission(database, context.actor, "orders.payment.write")) {
    throw new DomainError("FORBIDDEN", "Permission required: orders.payment.write", 403);
  }
  const allowIdentityResolution = Boolean(input.customerId) && await hasUserPermission(database, context.actor, "customers.identity.resolve");
  return createHistoricalOrder(database, { ...input, allowIdentityResolution }, context.actor.email?.trim() || context.actor.id);
}

export async function createAdminExternalOrder(
  database: Database,
  context: AdminActionContext,
  input: Omit<Parameters<typeof createExternalOrder>[1], "actor" | "shopId" | "allowCustomerProfileWrite" | "canChangeItemPrice">,
) {
  assertAdminActionContext(context);
  // Holding the permission is not a choice: staff ask for the exception on each order (#712).
  if (input.allowDateOverride && !await hasUserPermission(database, context.actor, "orders.override_closed_date")) {
    throw new DomainError("FORBIDDEN", "Permission required: orders.override_closed_date", 403);
  }
  const [allowCustomerProfileWrite, canChangeItemPrice] = await Promise.all([
    hasUserPermission(database, context.actor, "customers.write"),
    hasUserPermission(database, context.actor, "orders.pricing"),
  ]);
  return createExternalOrder(database, {
    ...input,
    shopId: context.shop.id,
    actor: context.actor,
    allowCustomerProfileWrite,
    canChangeItemPrice,
  });
}

export function checkAdminOrderDay(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof checkOrderDay>[1], "shopId">) {
  assertAdminActionContext(context);
  return checkOrderDay(database, { ...input, shopId: context.shop.id });
}

export function listAdminOrderDays(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof listOrderDays>[1], "shopId">) {
  assertAdminActionContext(context);
  return listOrderDays(database, { ...input, shopId: context.shop.id });
}
