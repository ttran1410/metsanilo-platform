import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, customers, orderCustomerIdentityReviews, orderLinks, orders, reviews, shops } from "@/db/schema";
import { env } from "@/lib/env";
import { dateKeyInTimezone } from "@/lib/format";
import { PrivateLinkToken, privateLinkEnd } from "@/lib/private-link";
import { shortName } from "@/lib/short-name";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { DomainError } from "./errors";
import { ORDER_LINK_MONTHS } from "./order-link-values";
import { isClosedOrderStatus, type OrderStatus } from "./order-transitions";
import { withBusyRetry } from "./payment-retry";
import { handoverDay, isHandedOver, reviewsOfOrders } from "./review-matching";

/**
 * The customer's private link to one order: the reservation first, then the review form (#1217).
 * The rules are in docs/product/orders.md; the parts for every kind of private link are in `src/lib/private-link.ts`.
 */

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type LinkDatabase = Database | Transaction;

/** What the order page and the customer's history show for one order. */
export type CustomerLink = {
  link:
    | { state: "NONE" }
    /** `path` is null without `orders.update`. `endsAt` is null as long as the order is open. */
    | { state: "OPEN"; path: string | null; endsAt: string | null; reviewAskedAt: string | null; /** The customer sent a review and staff rejected or deleted it, so the form waits until they ask again. */ formClosed: boolean }
    /** With `path`, so a message can be ready before asking for a review opens the link again. */
    | { state: "ENDED"; path: string | null; endedAt: string };
  /** Null when the order has no review that counts, and without `reviews.read`. */
  review: LinkedOrder["review"];
  /** A review of the order was rejected. False without `reviews.read`. */
  reviewRejected: boolean;
  /** Null when staff may ask for a review now. */
  cannotAsk: CannotAsk | null;
};
export type LinkAccess = { canUpdate: boolean; canReadReviews: boolean };

type Stage = "RECEIVED" | "CONFIRMED" | "READY" | "ON_THE_WAY" | "HANDED_OVER" | "CANCELLED" | "NOT_PICKED_UP";
const STAGES: Record<OrderStatus, Stage> = {
  NEW: "RECEIVED", CONFIRMED: "CONFIRMED", PICKING: "CONFIRMED", READY: "READY", OUT_FOR_DELIVERY: "ON_THE_WAY",
  PICKED_UP: "HANDED_OVER", DELIVERED: "HANDED_OVER", REFUNDED: "HANDED_OVER",
  CUSTOMER_DECLINED: "CANCELLED", CANCELLED: "CANCELLED", CANCELLED_BY_CUSTOMER: "CANCELLED", REJECTED: "CANCELLED", NO_SHOW: "NOT_PICKED_UP",
};

/** All that the shop's page may know. A link can be passed on, so there is no full name, phone, email, address or note. */
export type OrderLinkPage =
  | { state: "NOT_FOUND" | "ENDED" }
  | {
    state: "OPEN"; stage: Stage;
    review: ReviewForm;
    /** For the greeting, and for the name field: "Päivi" and "Päivi M." */
    firstName: string; shortName: string;
    publicReference: string;
    productName: { fi: string; en: string }; quantity: number; volumeMl: number;
    fulfillmentDate: string; fulfillmentMethod: "PICKUP" | "DELIVERY";
    /** The day the customer got the berries. Null before that. */
    handedOverOn: string | null;
  };
type ReviewForm = "NOT_YET" | "FORM" | "SENT" | "HIDDEN";

const REFUSALS = {
  PAGE_OFF: ["ORDER_PAGE_OFF", "Customers cannot open their order now. Turn it on in Settings, Storefront first."],
  CUSTOMER_ERASED: ["CUSTOMER_ERASED", "This customer's personal data was erased, so the order has no link."],
  REVIEWS_HIDDEN: ["REVIEWS_HIDDEN", "Reviews are hidden in the shop."],
  REFUNDED: ["ORDER_REFUNDED", "The money for this order was returned, so nobody asks for a review."],
  HAS_REVIEW: ["ORDER_ALREADY_REVIEWED", "This order already has a review. One order verifies one review."],
  NOT_HANDED_OVER: ["ORDER_NOT_HANDED_OVER", "The customer does not have the berries yet. Ask for a review after the order is picked up or delivered."],
  CUSTOMER_UNCLEAR: ["CUSTOMER_IDENTITY_PENDING", "First choose the customer of this order. Then you can ask for a review."],
} as const;
type CannotAsk = keyof typeof REFUSALS;
/** These stop every new link; the others stop only the question about a review. */
const NO_LINK: readonly CannotAsk[] = ["PAGE_OFF", "CUSTOMER_ERASED"];

async function loadOrders(database: LinkDatabase, condition: SQL) {
  const rows = await database.select({
    order: {
      id: orders.id, publicReference: orders.publicReference, status: orders.status, locale: orders.locale, customerId: orders.customerId, customerName: orders.customerName,
      productId: orders.productId, productNameFi: orders.productNameFi, productNameEn: orders.productNameEn,
      quantity: orders.quantity, volumeMl: orders.volumeMl, fulfillmentDate: orders.fulfillmentDate, fulfillmentMethod: orders.fulfillmentMethod, completedAt: orders.completedAt, historicalEntry: orders.historicalEntry,
    },
    link: { id: orderLinks.id, token: orderLinks.token, createdAt: orderLinks.createdAt, reviewAskedAt: orderLinks.reviewAskedAt, reviewSentAt: orderLinks.reviewSentAt },
    customer: { mobile: customers.mobile },
    customerUnclear: sql<number>`${orderCustomerIdentityReviews.id} is not null`,
    reviewRejected: sql<number>`exists (select 1 from ${reviews} where ${reviews.shopId} = ${orders.shopId} and ${reviews.orderId} = ${orders.id} and ${reviews.status} = 'REJECTED')`,
    shop: { timezone: shops.timezone, orderPageVisible: shops.orderPageVisible, reviewsVisible: shops.reviewsVisible },
  }).from(orders)
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .leftJoin(orderLinks, and(eq(orderLinks.shopId, orders.shopId), eq(orderLinks.orderId, orders.id)))
    .leftJoin(customers, and(eq(customers.shopId, orders.shopId), eq(customers.id, orders.customerId)))
    .leftJoin(orderCustomerIdentityReviews, and(eq(orderCustomerIdentityReviews.shopId, orders.shopId), eq(orderCustomerIdentityReviews.orderId, orders.id), eq(orderCustomerIdentityReviews.status, "PENDING")))
    .where(and(eq(orders.shopId, env().SHOP_ID), condition));
  const taken = await reviewsOfOrders(database, env().SHOP_ID, rows.map(({ order }) => order.id));
  return rows.map(({ link, customer, customerUnclear, reviewRejected, ...row }) => ({
    ...row,
    link: link && { ...link, token: PrivateLinkToken.read(link.token)! },
    erased: Boolean(customer && !isCustomerLinkEligible(customer)),
    customerUnclear: Boolean(customerUnclear),
    review: taken.get(row.order.id) ?? null,
    reviewRejected: Boolean(reviewRejected),
  }));
}
type LinkedOrder = Awaited<ReturnType<typeof loadOrders>>[number];

/** Null while the order is open. A link that was made or asked with after the handover works from that day (owner, 31 December 2026). */
function linkEnd({ order, link, shop: { timezone } }: LinkedOrder & { link: object }) {
  if (!isClosedOrderStatus(order.status)) return null;
  const end = isHandedOver(order) ? handoverDay(order, timezone) : order.fulfillmentDate;
  return privateLinkEnd([end, ...[link.createdAt, link.reviewAskedAt].flatMap((at) => at ? dateKeyInTimezone(timezone, at) : [])], ORDER_LINK_MONTHS, timezone);
}

function whyNotAsk({ order, shop, erased, review, customerUnclear }: LinkedOrder): CannotAsk | null {
  if (!shop.orderPageVisible) return "PAGE_OFF";
  if (erased) return "CUSTOMER_ERASED";
  if (!shop.reviewsVisible) return "REVIEWS_HIDDEN";
  if (order.status === "REFUNDED") return "REFUNDED";
  if (review) return "HAS_REVIEW";
  if (!isHandedOver(order)) return "NOT_HANDED_OVER";
  return customerUnclear ? "CUSTOMER_UNCLEAR" : null;
}

function customerLink(row: LinkedOrder, { canUpdate, canReadReviews }: LinkAccess, now: Date): CustomerLink {
  const state = (): CustomerLink["link"] => {
    if (!row.link) return { state: "NONE" };
    const end = linkEnd({ ...row, link: row.link });
    const path = canUpdate ? row.link.token.path(`/${row.order.locale}/order`) : null;
    if (end && end <= now) return { state: "ENDED", path, endedAt: end.toISOString() };
    return { state: "OPEN", path, endsAt: end?.toISOString() ?? null, reviewAskedAt: row.link.reviewAskedAt, formClosed: Boolean(row.link.reviewSentAt) && !row.review };
  };
  return { link: state(), review: canReadReviews ? row.review : null, reviewRejected: canReadReviews && row.reviewRejected, cannotAsk: whyNotAsk(row) };
}

/** Many orders at once, so a customer with 80 orders costs one set of queries. */
export async function customerLinks(database: LinkDatabase, orderIds: string[], access: LinkAccess, now = new Date()): Promise<Map<string, CustomerLink>> {
  if (!orderIds.length) return new Map();
  return new Map((await loadOrders(database, inArray(orders.id, orderIds))).map((row) => [row.order.id, customerLink(row, access, now)]));
}

/** For an order without a link. `actor` is a user, or "public" for the customer's own reservation (#1220). */
export async function createOrderLink(tx: Transaction, { orderId, publicReference, actor, now }: { orderId: string; publicReference: string; actor: string; now: Date }) {
  const token = PrivateLinkToken.make();
  await token.inQuery((secret) => tx.insert(orderLinks).values({ id: randomUUID(), shopId: env().SHOP_ID, orderId, token: secret, createdAt: now.toISOString(), createdBy: actor }));
  await audit(tx, "order.link_created", { orderId, publicReference, actor, now });
  return token;
}

/** Gives staff the order's link, and makes it when there is none. Asking for a review opens the form and starts the months again. Safe to repeat. */
export async function getOrMakeOrderLink(database: Database, { orderId, askForReview, actor, access }: { orderId: string; askForReview: boolean; actor: string; access: LinkAccess }, now = new Date()) {
  return withBusyRetry(() => database.transaction(async (tx) => {
    const row = await loadOrder(tx, orderId);
    const why = whyNotAsk(row);
    if (why && (askForReview || NO_LINK.includes(why))) {
      const [code, message] = REFUSALS[why];
      throw new DomainError(code, message, 409);
    }
    const { publicReference } = row.order;
    if (!row.link) await createOrderLink(tx, { orderId, publicReference, actor, now });
    if (askForReview) {
      await tx.update(orderLinks).set({ reviewAskedAt: now.toISOString(), reviewSentAt: null }).where(and(eq(orderLinks.shopId, env().SHOP_ID), eq(orderLinks.orderId, orderId)));
      await audit(tx, "order.review_asked", { orderId, publicReference, actor, now });
    }
    return customerLink(await loadOrder(tx, orderId), access, now);
  }));
}

/** The address stops at once, and staff can make a new one. Safe to repeat. */
export async function turnOffOrderLink(database: Database, { orderId, actor, access }: { orderId: string; actor: string; access: LinkAccess }, now = new Date()) {
  return withBusyRetry(() => database.transaction(async (tx) => {
    const row = await loadOrder(tx, orderId);
    if (!row.link) return customerLink(row, access, now);
    await forgetOrderLink(tx, env().SHOP_ID, orderId);
    await audit(tx, "order.link_turned_off", { orderId, publicReference: row.order.publicReference, actor, now });
    return customerLink({ ...row, link: null }, access, now);
  }));
}

/** The database deletes the link with its order too, but it is not proven that Turso does (#738). */
export const forgetOrderLink = (tx: Transaction, shopId: string, orderId: string) => tx.delete(orderLinks).where(and(eq(orderLinks.shopId, shopId), eq(orderLinks.orderId, orderId)));

export const forgetOrderLinksOf = async (tx: Transaction, shopId: string, customerId: string) => (await tx.delete(orderLinks)
  .where(and(eq(orderLinks.shopId, shopId), inArray(orderLinks.orderId, tx.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), eq(orders.customerId, customerId))))))).rowsAffected;

/** What the shop's page shows. A wrong link, one that was turned off, one of another shop and a page that is off all give the same answer. */
export async function readOrderLink(database: LinkDatabase, token: PrivateLinkToken | null, now = new Date()): Promise<OrderLinkPage> {
  const row = await loadByToken(database, token);
  if (!row) return { state: "NOT_FOUND" };
  if (hasEnded(row, now)) return { state: "ENDED" };
  const { order } = row;
  return {
    state: "OPEN", stage: STAGES[order.status], review: reviewForm(row),
    firstName: order.customerName.trim().split(/\s+/)[0], shortName: shortName(order.customerName), publicReference: order.publicReference,
    productName: { fi: order.productNameFi, en: order.productNameEn },
    quantity: order.quantity, volumeMl: order.volumeMl, fulfillmentDate: order.fulfillmentDate, fulfillmentMethod: order.fulfillmentMethod,
    handedOverOn: isHandedOver(order) ? handoverDay(order, row.shop.timezone) : null,
  };
}

/**
 * Lets the customer send the one review of the order. Call it in the transaction that saves the review: when saving fails, the form stays open.
 * Only one request can change an empty `reviewSentAt`, so two presses never save two reviews.
 */
export async function takeReviewRight(tx: Transaction, token: PrivateLinkToken | null, now: Date) {
  const row = await loadByToken(tx, token);
  if (!row) throw new DomainError("ORDER_LINK_NOT_FOUND", "This link does not work.", 404);
  if (hasEnded(row, now)) throw new DomainError("ORDER_LINK_ENDED", "This link has ended.", 410);
  const form = reviewForm(row);
  if (form === "NOT_YET") throw new DomainError("ORDER_NOT_HANDED_OVER", "This order cannot take a review yet.", 409);
  if (form === "HIDDEN") throw new DomainError("REVIEWS_HIDDEN", "The shop does not take reviews now.", 409);
  const taken = form === "FORM" ? await tx.update(orderLinks).set({ reviewSentAt: now.toISOString() })
    .where(and(eq(orderLinks.shopId, env().SHOP_ID), eq(orderLinks.id, row.link.id), isNull(orderLinks.reviewSentAt))).returning({ id: orderLinks.id }) : [];
  if (!taken.length) throw new DomainError("ORDER_LINK_REVIEW_SENT", "This order already has a review.", 409);
  const { id: orderId, customerId, productId, fulfillmentDate } = row.order;
  return { orderId, customerId, productId, fulfillmentDate };
}

/** After the review is sent, only staff open the form again, also when they rejected or deleted it (owner, 31 December 2026). */
function reviewForm({ order, link, shop, review, customerUnclear }: LinkedOrder): ReviewForm {
  if (!isHandedOver(order) || customerUnclear) return "NOT_YET";
  if (!shop.reviewsVisible) return "HIDDEN";
  return review || link?.reviewSentAt ? "SENT" : "FORM";
}

const hasEnded = (row: LinkedOrder & { link: object }, now: Date) => {
  const end = linkEnd(row);
  return end !== null && end <= now;
};

async function loadByToken(database: LinkDatabase, token: PrivateLinkToken | null) {
  if (!token) return null;
  const [found] = await token.inQuery((secret) => database.select({ orderId: orderLinks.orderId }).from(orderLinks).where(and(eq(orderLinks.shopId, env().SHOP_ID), eq(orderLinks.token, secret))));
  if (!found) return null;
  const [row] = await loadOrders(database, eq(orders.id, found.orderId));
  // Erasing deletes the link. An older version of the shop, brought back for a while, would not have.
  return row?.link && row.shop.orderPageVisible && !row.erased ? { ...row, link: row.link } : null;
}

async function loadOrder(tx: Transaction, orderId: string) {
  const [row] = await loadOrders(tx, eq(orders.id, orderId));
  if (!row) throw new DomainError("NOT_FOUND", "Order not found", 404);
  return row;
}

/** Never the token: whoever reads the audit log could open the page. */
const audit = (tx: Transaction, action: "order.link_created" | "order.link_turned_off" | "order.review_asked", { orderId, publicReference, actor, now }: { orderId: string; publicReference: string; actor: string; now: Date }) =>
  tx.insert(auditEntries).values({ id: randomUUID(), shopId: env().SHOP_ID, actor, action, entityType: "order", entityId: orderId, detailsJson: JSON.stringify({ publicReference }), createdAt: now.toISOString() });
