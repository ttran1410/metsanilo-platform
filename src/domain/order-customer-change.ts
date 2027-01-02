import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orderCustomerIdentityReviews, orders, reviews } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { canonicalMobile, type CustomerIdentityInput } from "./customer-identity";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { CONTACT_FIELDS } from "./customer-search";
import { DomainError } from "./errors";
import { applyCustomerPlan, lookAtDetails, settleOrderCustomer, type CustomerAnswer } from "./order-customer";

/** A saved order goes to another customer (#1178): staff choose one on the order page, or correct the name and number in Edit order. */

type Order = typeof orders.$inferSelect;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select" | "query">;

const findCustomer = (database: Reader, shopId: string, id: string) => database.query.customers.findFirst({ where: and(eq(customers.shopId, shopId), eq(customers.id, id)) });

/** What goes with the order: its review, and the question who ordered it. The caller saves the order itself. */
export async function moveOrder(tx: Transaction, { id, shopId, customerId: previousCustomerId }: Pick<Order, "id" | "shopId" | "customerId">, customerId: string, actor: string, now: string) {
  await tx.update(reviews).set({ customerId, updatedAt: now }).where(and(eq(reviews.shopId, shopId), eq(reviews.orderId, id)));
  await tx.update(orderCustomerIdentityReviews).set({ status: "RESOLVED", resolvedAt: now, resolvedBy: actor })
    .where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.orderId, id), eq(orderCustomerIdentityReviews.status, "PENDING")));
  await tx.insert(auditEntries).values({ id: randomUUID(), shopId, actor, action: "order.customer_changed", entityType: "order", entityId: id, detailsJson: JSON.stringify({ previousCustomerId, customerId }), createdAt: now });
}

/**
 * Gives a saved order to another saved customer, also after it ended. Neither profile changes. `writeDetails` writes the
 * customer's name and contact details on the order; it keeps its own number when the customer has none.
 */
export async function changeOrderCustomer(database: Database, context: AdminActionContext, input: { orderId: string; expectedVersion: number; customerId: string; writeDetails: boolean }): Promise<Order> {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  return database.transaction(async (tx) => {
    const order = await tx.query.orders.findFirst({ where: and(eq(orders.shopId, shopId), eq(orders.id, input.orderId)) });
    if (!order) throw new DomainError("NOT_FOUND", "Order not found", 404);
    if (order.version !== input.expectedVersion) throw new DomainError("STALE_VERSION", "Order changed", 409);
    if (order.isTest) throw new DomainError("TEST_ORDER", "This is a test order, so it belongs to no customer.", 409);
    if (order.customerId === input.customerId) throw new DomainError("VALIDATION_ERROR", "The order already belongs to this customer.", 422, { customerId: "SAME_CUSTOMER" });
    const customer = await findCustomer(tx, shopId, input.customerId);
    if (!isCustomerLinkEligible(customer)) throw new DomainError("NOT_FOUND", "Customer not found", 404);

    const now = new Date().toISOString();
    const { name, mobile, email, facebookProfile } = customer;
    // An order always keeps a way to reach somebody.
    const contacts = mobile || email || facebookProfile ? { mobile: mobile ?? order.mobile, email, facebookProfile } : {};
    const [changed] = await tx.update(orders).set({ customerId: customer.id, ...(input.writeDetails && { customerName: name, ...contacts }), version: sql`${orders.version} + 1`, updatedAt: now })
      .where(and(eq(orders.shopId, shopId), eq(orders.id, order.id), eq(orders.version, input.expectedVersion))).returning();
    if (!changed) throw new DomainError("STALE_VERSION", "Order changed", 409);
    await moveOrder(tx, order, customer.id, context.actor.id, now);
    return changed;
  });
}

/** The name and contact details an edited order would have. `customerId` is who staff chose, null for somebody else than its customer, and undefined when nobody touched it. */
export type EditedCustomer = Pick<Order, "customerName" | "mobile" | "email" | "facebookProfile"> & { customerId?: string | null; answers?: CustomerAnswer[] };

/** Null when the edit has nothing to do with the customer, for a test order, which has none (#1509), and for a website order that waits: its own page asks who ordered it. */
async function readEdit(database: Reader, order: Order, { customerId, answers, ...next }: EditedCustomer, canReadCustomers: boolean) {
  if (order.isTest) return null;
  const moves = customerId !== undefined && customerId !== order.customerId;
  const renamed = next.customerName !== order.customerName;
  const changed = CONTACT_FIELDS.filter((field) => next[field] !== order[field]);
  if (!moves) {
    if (!renamed && changed.length === 0) return null;
    if (!order.customerId || !isCustomerLinkEligible(await findCustomer(database, order.shopId, order.customerId))) return null;
  }
  const kept = moves ? [] : [...(renamed ? [] : ["name" as const]), ...CONTACT_FIELDS.filter((field) => !changed.includes(field))];
  const { customerName: name, ...contacts } = next;
  const details = { shopId: order.shopId, name, ...contacts };
  // Without `customers.read` the order can only go to somebody whom its own name or details point to, as the questions do.
  if (moves && customerId && !canReadCustomers) {
    const { owners, namesakes } = await lookAtDetails(database, { ...details, canReadCustomers });
    if (![...owners.values(), namesakes].flat().some(({ id }) => id === customerId)) throw new DomainError("FORBIDDEN", "Permission required: customers.read", 403);
  }
  return { details, changed, input: { ...details, customerId: (moves ? customerId : order.customerId) ?? undefined, answers, kept, past: order.historicalEntry, canReadCustomers } };
}

/** The question that saving the edited order would ask. Changes nothing. */
export async function askAboutEdit(database: Database, order: Order, edited: EditedCustomer, canReadCustomers: boolean) {
  const edit = await readEdit(database, order, edited, canReadCustomers);
  const settled = edit && await settleOrderCustomer(database, edit.input);
  return !settled ? { question: null, offer: null } : "question" in settled ? { question: settled.question, offer: null } : { question: null, offer: settled.offer };
}

/**
 * Finds the customer of an edited order, or makes them, in the transaction that saves it. Without an answer that fits, it
 * throws the question and nothing is saved. `saveProfile` runs before the answers change a saved customer, whose version it checks.
 */
export async function takeEditedCustomer(
  tx: Transaction, order: Order, edited: EditedCustomer,
  { actor, canWriteCustomers, canReadCustomers, profile, saveProfile }: { actor: string; canWriteCustomers: boolean; canReadCustomers: boolean; profile: CustomerIdentityInput["profile"]; saveProfile?: (customerId: string | null) => Promise<void> },
): Promise<{ customerId: string | null; answers: CustomerAnswer[] }> {
  const edit = await readEdit(tx, order, edited, canReadCustomers);
  if (!edit) {
    await saveProfile?.(order.customerId);
    return { customerId: order.customerId, answers: [] };
  }
  const settled = await settleOrderCustomer(tx, edit.input);
  if ("question" in settled) throw new DomainError("CUSTOMER_QUESTION_OPEN", "Answer the question about the customer first.", 409, undefined, { question: settled.question });
  const { plan } = settled;
  if (plan.customerId) await saveProfile?.(plan.customerId);

  const stays = plan.customerId !== null && plan.customerId === order.customerId;
  const readable = { ...edited, mobile: canonicalMobile(edited.mobile) };
  const written = (stays ? edit.changed : CONTACT_FIELDS).filter((field) => readable[field]);
  // A saved customer learns a detail they have none of, as from a new order. What the order had already says nothing new.
  const learns = canWriteCustomers && !order.historicalEntry && written.length > 0;
  if (stays && !learns && !plan.sharedName && plan.saves.length === 0) return { customerId: plan.customerId, answers: plan.answers };
  const contacts = plan.customerId && learns ? { mobile: null, email: null, facebookProfile: null, ...Object.fromEntries(written.map((field) => [field, readable[field]])) } : {};
  const customer = await applyCustomerPlan(tx, { ...edit.details, ...contacts, actor, canWriteCustomers }, plan, { consentSource: "ADMIN", profile: stays ? undefined : profile, preserveExistingProfile: !learns });
  return { customerId: customer.id, answers: plan.answers };
}
