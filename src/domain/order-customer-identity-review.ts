import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { isBusyDatabaseError } from "@/db/busy-error";
import type { Database } from "@/db/client";
import { auditEntries, orderCustomerIdentityReviews, orders } from "@/db/schema";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { hasSameContact } from "./customer-identity";
import type { ContactField } from "./customer-search";
import { DomainError } from "./errors";
import { applyCustomerPlan, lookAtDetails, type AskedCustomer, type CustomerQuestion } from "./order-customer";

/**
 * Who a website order is for (#1177). The customer on the website is never asked: an order that does not fit a saved
 * customer waits without one, and staff answer before they confirm it. The question comes from the order as it is now.
 */

export type WaitingQuestion =
  | { kind: "OWNER"; customer: AskedCustomer; fields: ContactField[]; /** What the customer has no other of. */ emptied: ContactField[] }
  /** `field` is what all of them have. Null when the details belong to different customers. */
  | { kind: "CHOOSE"; field: ContactField | null; customers: AskedCustomer[] }
  | Extract<CustomerQuestion, { kind: "SAME_NAME" }>
  /** Somebody corrected the order or a customer since, and one press finishes it. */
  | { kind: "FITS"; customer: AskedCustomer }
  | { kind: "NEW" };
/** `CUSTOMER` keeps the name on the order and saves nothing on the customer, so the same name asks again. */
export type WaitingAnswer =
  | { answer: "CUSTOMER" | "SHARED" | "NEW_OWNER"; customerId: string; version: number }
  | { answer: "NEW_CUSTOMER"; customerIds: string[] };

type Details = Parameters<typeof lookAtDetails>[1];

/** The question a website order has. `FITS` and `NEW` need no answer while the order is being made. */
export async function askWhoOrdered(database: Parameters<typeof lookAtDetails>[0], input: Details) {
  const { written, isWeak, ownersOf, fits, namesakes, show, askSameName } = await lookAtDetails(database, input);
  const holders = [...new Set(written.flatMap(ownersOf))];
  const ask = (question: WaitingQuestion) => ({ question, holders });
  if (holders.length === 0) return ask({ kind: "NEW" });
  // A Facebook name says little: somebody with the same one may be another person, also when the names fit.
  if (written.every(isWeak) && holders.some(fits)) return ask(await askSameName([...new Set([...holders.filter(fits), ...namesakes])]));
  if (holders.length > 1) return ask({
    kind: "CHOOSE", field: written.find((field) => holders.every((person) => ownersOf(field).includes(person))) ?? null,
    customers: (await show(holders)).sort((one, other) => other.orders - one.orders),
  });
  const [owner] = holders;
  const [customer] = await show(holders);
  if (fits(owner)) return ask({ kind: "FITS", customer });
  const fields = written.filter((field) => ownersOf(field).includes(owner));
  return ask({ kind: "OWNER", customer, fields, emptied: fields.filter((field) => hasSameContact(field, owner[field], input[field])) });
}

/** Whether the answer is about what is asked now, and about the customers as they are now. */
export function isAnswerTo(question: WaitingQuestion, answer: WaitingAnswer) {
  if (answer.answer === "NEW_CUSTOMER") return question.kind === "NEW" || (question.kind === "SAME_NAME" && question.customers.every(({ id }) => answer.customerIds.includes(id)));
  if (answer.answer !== "CUSTOMER" && question.kind !== "OWNER") return false;
  const asked = "customers" in question ? question.customers : "customer" in question ? [question.customer] : [];
  return asked.some(({ id, version }) => id === answer.customerId && version === answer.version);
}

const detailsOf = ({ shopId, customerName, mobile, email, facebookProfile }: typeof orders.$inferSelect): Details => ({ shopId, name: customerName, mobile, email, facebookProfile });

/** What the order page asks. Null once somebody answered. */
export async function getWaitingQuestion(database: Database, order: typeof orders.$inferSelect, canReadCustomers: boolean) {
  return (await askWhoOrdered(database, { ...detailsOf(order), canReadCustomers })).question;
}

export async function resolveOrderCustomerIdentity(
  database: Database,
  context: AdminActionContext,
  input: { orderId: string; expectedVersion: number; answer: WaitingAnswer; /** Whether the caller holds `customers.write`; fails closed. */ canWriteCustomers?: boolean; canReadCustomers?: boolean },
  busyRetry = 0,
): Promise<{ customerId: string; version: number }> {
  assertAdminActionContext(context);
  const shopId = context.shop.id;
  const actor = context.actor.id;
  const { answer } = input;
  return database.transaction(async (tx) => {
    const review = await tx.query.orderCustomerIdentityReviews.findFirst({
      where: and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.orderId, input.orderId), eq(orderCustomerIdentityReviews.status, "PENDING")),
    });
    if (!review) throw new DomainError("IDENTITY_REVIEW_NOT_PENDING", "Somebody already answered who is ordering.", 409);
    // An order that ended needs no customer any more, and an answer could still take a number from somebody.
    const waiting = await tx.query.orders.findFirst({ where: and(eq(orders.shopId, shopId), eq(orders.id, input.orderId), eq(orders.version, input.expectedVersion), eq(orders.status, "NEW"), isNull(orders.customerId)) });
    if (!waiting) throw new DomainError("STALE_VERSION", "Order changed. Reload and try again.", 409);

    const details = detailsOf(waiting);
    const { question, holders } = await askWhoOrdered(tx, { ...details, canReadCustomers: input.canReadCustomers });
    if (!isAnswerTo(question, answer)) throw new DomainError("CUSTOMER_QUESTION_OPEN", "Answer the question about the customer first.", 409, undefined, { question });
    const isOwner = answer.answer === "NEW_OWNER" && question.kind === "OWNER";
    const pickup = waiting.fulfillmentMethod === "PICKUP";
    // A new customer gets what the order says. A saved one stays as they are, as when the website finds them.
    const customer = await applyCustomerPlan(tx, { ...details, actor, canWriteCustomers: input.canWriteCustomers === true }, {
      customerId: answer.answer === "CUSTOMER" || answer.answer === "SHARED" ? answer.customerId : null,
      moves: isOwner ? question.fields.map((field) => ({ field, from: holders[0] })) : [],
      sharedName: answer.answer === "SHARED" ? details.name.trim() : null,
      saves: [],
    }, {
      consentSource: "ORDER_FORM",
      profile: { ...(pickup ? {} : { streetAddress: waiting.streetAddress, postalCode: waiting.postalCode, city: waiting.city }), preferredFulfillmentMethod: waiting.fulfillmentMethod, preferredLanguage: waiting.locale },
    });

    const now = new Date().toISOString();
    const version = input.expectedVersion + 1;
    await tx.update(orders).set({ customerId: customer.id, version, updatedAt: now }).where(and(eq(orders.shopId, shopId), eq(orders.id, waiting.id)));
    await tx.update(orderCustomerIdentityReviews).set({ status: "RESOLVED", resolvedAt: now, resolvedBy: actor })
      .where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.id, review.id)));
    await tx.insert(auditEntries).values({
      id: randomUUID(), shopId, actor, action: "order.customer_identity_resolved", entityType: "order", entityId: waiting.id,
      detailsJson: JSON.stringify({ customerId: customer.id, answer: answer.answer, ...(isOwner && { previousCustomerId: question.customer.id, fields: question.fields }) }), createdAt: now,
    });
    return { customerId: customer.id, version };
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
