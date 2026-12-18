import type { Database } from "@/db/client";
import { hasUserPermission } from "./access";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { createExternalOrder, createHistoricalOrder } from "./operations";

export async function createAdminHistoricalOrder(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof createHistoricalOrder>[1], "allowIdentityResolution">) {
  assertAdminActionContext(context);
  const allowIdentityResolution = Boolean(input.customerId) && await hasUserPermission(database, context.actor, "customers.identity.resolve");
  return createHistoricalOrder(database, { ...input, allowIdentityResolution }, context.actor.email?.trim() || context.actor.id);
}

export async function createAdminExternalOrder(
  database: Database,
  context: AdminActionContext,
  input: Omit<Parameters<typeof createExternalOrder>[1], "actor" | "shopId" | "allowDateOverride" | "allowCustomerProfileWrite">,
) {
  assertAdminActionContext(context);
  const [allowDateOverride, allowCustomerProfileWrite] = await Promise.all([
    hasUserPermission(database, context.actor, "orders.override_closed_date"),
    hasUserPermission(database, context.actor, "customers.write"),
  ]);
  return createExternalOrder(database, {
    ...input,
    shopId: context.shop.id,
    actor: context.actor,
    allowDateOverride,
    allowCustomerProfileWrite,
  });
}
