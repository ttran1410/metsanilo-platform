import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orders } from "@/db/schema";
import { hasUserPermission } from "./access";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { DomainError } from "./errors";
import { settleOrderCustomer, type OrderCustomerInput } from "./order-customer";
import { askAboutEdit, type EditedCustomer } from "./order-customer-change";
import { resolveOrderCustomerIdentity } from "./order-customer-identity-review";
import { normalizeEmail, normalizeMobile } from "./order-input";
import { shopCountry } from "./shop-location";
import { createExternalOrder, createHistoricalOrder } from "./operations";
import { editedContacts } from "./orders";
import { checkOrderDay, listOrderDays } from "./order-day-check";

export async function createAdminHistoricalOrder(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof createHistoricalOrder>[1], "canWriteCustomers" | "canReadCustomers">) {
  assertAdminActionContext(context);
  // Recording money needs its own permission here too (#754); the order alone needs only `orders.create`.
  if (input.paymentAmountCents !== undefined && !await hasUserPermission(database, context.actor, "orders.payment.write")) {
    throw new DomainError("FORBIDDEN", "Permission required: orders.payment.write", 403);
  }
  const [canWriteCustomers, canReadCustomers] = await Promise.all([hasUserPermission(database, context.actor, "customers.write"), hasUserPermission(database, context.actor, "customers.read")]);
  return createHistoricalOrder(database, { ...input, canWriteCustomers, canReadCustomers }, context.actor.id);
}

export async function createAdminExternalOrder(
  database: Database,
  context: AdminActionContext,
  input: Omit<Parameters<typeof createExternalOrder>[1], "actor" | "shopId" | "allowCustomerProfileWrite" | "canReadCustomers" | "canChangeItemPrice">,
) {
  assertAdminActionContext(context);
  // Holding the permission is not a choice: staff ask for the exception on each order (#712).
  if (input.allowDateOverride && !await hasUserPermission(database, context.actor, "orders.override_closed_date")) {
    throw new DomainError("FORBIDDEN", "Permission required: orders.override_closed_date", 403);
  }
  const [allowCustomerProfileWrite, canReadCustomers, canChangeItemPrice] = await Promise.all([
    hasUserPermission(database, context.actor, "customers.write"),
    hasUserPermission(database, context.actor, "customers.read"),
    hasUserPermission(database, context.actor, "orders.pricing"),
  ]);
  return createExternalOrder(database, {
    ...input,
    shopId: context.shop.id,
    actor: context.actor,
    allowCustomerProfileWrite,
    canReadCustomers,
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

/** Staff answer who a website order is for (#1177). */
export async function answerAdminOrderCustomer(database: Database, context: AdminActionContext, input: Omit<Parameters<typeof resolveOrderCustomerIdentity>[2], "canWriteCustomers" | "canReadCustomers">) {
  assertAdminActionContext(context);
  const [canWriteCustomers, canReadCustomers] = await Promise.all([hasUserPermission(database, context.actor, "customers.write"), hasUserPermission(database, context.actor, "customers.read")]);
  return resolveOrderCustomerIdentity(database, context, { ...input, canWriteCustomers, canReadCustomers });
}

/** The question that saving this order would ask (#1176), before anybody saves it. */
export async function checkAdminOrderCustomer(database: Database, context: AdminActionContext, input: Omit<OrderCustomerInput, "shopId" | "canReadCustomers" | "mobile" | "email" | "facebookProfile"> & { mobile?: string; email?: string; facebookProfile?: string }) {
  assertAdminActionContext(context);
  const settled = await settleOrderCustomer(database, {
    ...input, shopId: context.shop.id, mobile: normalizeMobile(input.mobile, await shopCountry(database, context.shop.id)), email: normalizeEmail(input.email), facebookProfile: input.facebookProfile?.trim() || null,
    canReadCustomers: await hasUserPermission(database, context.actor, "customers.read"),
  });
  return "question" in settled ? { question: settled.question, offer: null } : { question: null, offer: settled.offer };
}

/** The question that saving this edited order would ask (#1178), before anybody saves it. A detail that is left out stays. */
export async function checkEditedOrderCustomer(database: Database, context: AdminActionContext, { orderId, customerId, answers, ...contacts }: { orderId: string } & Partial<EditedCustomer>) {
  assertAdminActionContext(context);
  const order = await database.query.orders.findFirst({ where: and(eq(orders.shopId, context.shop.id), eq(orders.id, orderId)) });
  if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
  const edited = editedContacts(order, contacts, await shopCountry(database, context.shop.id));
  return askAboutEdit(database, order, { ...edited, customerId, answers }, await hasUserPermission(database, context.actor, "customers.read"));
}
