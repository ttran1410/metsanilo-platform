import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Database } from "@/db/client";
import { customerIdentityKeys, customers, orderCustomerIdentityReviews, orders, reviews } from "@/db/schema";
import { addCalendarMonths, dateKeyInTimezone } from "@/lib/format";
import { canonicalMobile, claimHashes } from "./customer-identity";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { FULFILLED_STATUSES, isClosedOrderStatus } from "./order-transitions";
import { facebookUsername, readReviewContact, type ReviewContact, type ReviewContactKind } from "./review-contact";
import { shopLocation } from "./shop-location";
import { realOrder } from "./test-orders";

/**
 * Which order a review belongs to, from the contact that somebody wrote in the shop's form (#1216).
 * Nothing is saved: a typed number does not prove who writes, so the order is taken only when staff publish the review.
 * The rules are in docs/product/reviews.md.
 */

type MatchDatabase = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
type ReviewRow = typeof reviews.$inferSelect;

/** How long after the handover a phone number, an email or a username still finds the order by itself. */
export const REVIEW_MATCH_MONTHS = 3;

const ORDER_COLUMNS = {
  id: orders.id, publicReference: orders.publicReference, status: orders.status, customerId: orders.customerId, customerName: orders.customerName,
  mobile: orders.mobile, email: orders.email, facebookProfile: orders.facebookProfile,
  productNameEn: orders.productNameEn, volumeMl: orders.volumeMl, fulfillmentDate: orders.fulfillmentDate, completedAt: orders.completedAt, historicalEntry: orders.historicalEntry,
};
type MatchedOrder = Pick<typeof orders.$inferSelect, keyof typeof ORDER_COLUMNS>;
type Contacts = Pick<MatchedOrder, "mobile" | "email" | "facebookProfile">;

export type ReviewMatch =
  | { kind: "NONE" }
  /** `choices` counts the orders that could have been chosen, this one too. */
  | { kind: "FOUND"; by: ReviewContactKind; order: MatchedOrder; choices: number }
  | { kind: "OLDER" | "NOT_HANDED_OVER"; by: ReviewContactKind; order: MatchedOrder }
  | { kind: "TAKEN"; by: ReviewContactKind; order: MatchedOrder; reviewId: string }
  | { kind: "SEVERAL_CUSTOMERS"; by: ReviewContactKind; customers: Array<{ id: string; name: string }> };
export type MatchResult = { match: ReviewMatch; /** The one customer that the contact belongs to, also when no order counts. */ customerId: string | null };
const NOTHING: MatchResult = { match: { kind: "NONE" }, customerId: null };

/** Picked up or delivered. Money returned later does not undo it (ADR-0022). */
export const isHandedOver = ({ status }: Pick<MatchedOrder, "status">) => (FULFILLED_STATUSES as readonly string[]).includes(status);

/** The day of the handover in the shop's time zone. Staff typed past orders in later, and some hold the day of typing. */
export const handoverDay = ({ completedAt, fulfillmentDate, historicalEntry }: Pick<MatchedOrder, "completedAt" | "fulfillmentDate" | "historicalEntry">, timezone: string) =>
  completedAt && !historicalEntry ? dateKeyInTimezone(timezone, completedAt) : fulfillmentDate;

/** Nobody decided about its buyer yet, so it is worked out again each time staff look. */
export const isMatchedOnRead = (review: Pick<ReviewRow, "status" | "orderId" | "verifiedBuyer" | "contact">) =>
  (UNDECIDED as readonly string[]).includes(review.status) && !review.orderId && !review.verifiedBuyer && Boolean(review.contact);
const UNDECIDED = ["PENDING", "PENDING_CONFIRMATION", "REJECTED"] as const;
export const matchedOnRead = (shopId: string) => and(eq(reviews.shopId, shopId), inArray(reviews.status, [...UNDECIDED]), isNull(reviews.orderId), eq(reviews.verifiedBuyer, false), sql`${reviews.contact} <> ''`);

/** The review that has each of the orders. A rejected one gives its order back. */
export async function reviewsOfOrders(database: MatchDatabase, shopId: string, orderIds: string[]) {
  const rows = orderIds.length ? await database.select({ id: reviews.id, orderId: reviews.orderId, rating: reviews.rating, status: reviews.status }).from(reviews)
    .where(and(eq(reviews.shopId, shopId), inArray(reviews.orderId, orderIds), ne(reviews.status, "REJECTED"))) : [];
  return new Map(rows.map(({ orderId, ...review }) => [orderId!, review]));
}

const isSameContact = ({ by, value }: ReviewContact, saved: Contacts) =>
  by === "PHONE" ? (canonicalMobile(saved.mobile) ?? saved.mobile) === value
    : by === "EMAIL" ? saved.email?.trim().toLowerCase() === value
      : by === "FACEBOOK" && facebookUsername(saved.facebookProfile) === value;

/** A first, wide choice in the database. `isSameContact` decides: older numbers are saved in more than one form, and a profile as an address or a name. */
function couldHaveContact(contacts: ReviewContact[], columns: Record<keyof Contacts, SQLiteColumn>): SQL | undefined {
  const values = (by: ReviewContactKind) => contacts.filter((contact) => contact.by === by).map(({ value }) => value);
  const any = (found: string[], condition: SQL) => found.length ? sql`exists (select 1 from json_each(${JSON.stringify(found)}) as typed where ${condition})` : undefined;
  return or(
    any(values("PHONE").map((phone) => phone.slice(-7)), sql`replace(replace(${columns.mobile}, ' ', ''), '-', '') like '%' || typed.value`),
    any(values("EMAIL"), sql`lower(trim(${columns.email})) = typed.value`),
    any(values("FACEBOOK"), sql`instr(lower(${columns.facebookProfile}), typed.value) > 0`),
  );
}

/** Whose contacts they are: of a saved profile, of a profile that was joined into it, or of an order. Erased customers are among them. */
async function findPeople(database: MatchDatabase, shopId: string, contacts: ReviewContact[]) {
  const written = contacts.filter(({ by }) => by !== "ORDER_NUMBER");
  const references = contacts.filter(({ by }) => by === "ORDER_NUMBER").map(({ value }) => value);
  const hashOf = new Map(written.map((contact) => [contact, claimHashes({ mobile: contact.by === "PHONE" ? contact.value : null, email: contact.by === "EMAIL" ? contact.value : null, facebookId: contact.by === "FACEBOOK" && /^\d+$/.test(contact.value) ? contact.value : null })]));
  const hashes = [...hashOf.values()].flat();
  const ofCustomer = couldHaveContact(written, customers);
  const ofOrder = or(couldHaveContact(written, orders), references.length ? inArray(sql`upper(${orders.publicReference})`, references) : undefined);
  const [profiles, claims, writtenOn] = await Promise.all([
    ofCustomer ? database.select({ id: customers.id, mobile: customers.mobile, email: customers.email, facebookProfile: customers.facebookProfile }).from(customers).where(and(eq(customers.shopId, shopId), ofCustomer)) : [],
    hashes.length ? database.select({ customerId: customerIdentityKeys.customerId, hash: customerIdentityKeys.identifierHash }).from(customerIdentityKeys).where(and(eq(customerIdentityKeys.shopId, shopId), inArray(customerIdentityKeys.identifierHash, hashes))) : [],
    ofOrder ? database.select(ORDER_COLUMNS).from(orders).where(and(eq(orders.shopId, shopId), realOrder, ofOrder)) : [],
  ]);
  return (contact: ReviewContact) => {
    const own = writtenOn.filter((order) => contact.by === "ORDER_NUMBER" ? order.publicReference.toUpperCase() === contact.value : isSameContact(contact, order));
    return {
      orders: own,
      customerIds: [...new Set([
        ...profiles.filter((profile) => isSameContact(contact, profile)).map(({ id }) => id),
        ...claims.filter(({ hash }) => hashOf.get(contact)?.includes(hash)).map(({ customerId }) => customerId),
        ...own.flatMap(({ customerId }) => customerId ?? []),
      ])],
    };
  };
}

/** Works out all the reviews with one set of queries. The answer has every review. */
export async function matchReviews(database: MatchDatabase, shopId: string, waiting: Array<Pick<ReviewRow, "id" | "contact" | "createdAt">>): Promise<Map<string, MatchResult>> {
  const results = new Map(waiting.map(({ id }) => [id, NOTHING]));
  if (!waiting.some(({ contact }) => contact)) return results;
  const { country, timezone } = await shopLocation(database, shopId);
  const written = waiting.flatMap((review) => { const contact = readReviewContact(review.contact, country); return contact ? [{ review, contact }] : []; });
  if (!written.length) return results;

  const people = await findPeople(database, shopId, written.map(({ contact }) => contact));
  const found = written.map((one) => ({ ...one, ...people(one.contact) }));
  const customerIds = [...new Set(found.flatMap((one) => one.customerIds))];
  const [profiles, theirOrders] = customerIds.length ? await Promise.all([
    database.select({ id: customers.id, name: customers.name, mobile: customers.mobile }).from(customers).where(and(eq(customers.shopId, shopId), inArray(customers.id, customerIds))),
    database.select(ORDER_COLUMNS).from(orders).where(and(eq(orders.shopId, shopId), realOrder, inArray(orders.customerId, customerIds))),
  ]) : [[], []];
  const orderIds = [...new Set([...theirOrders, ...found.flatMap((one) => one.orders)].map(({ id }) => id))];
  const [taken, unclear] = await Promise.all([
    reviewsOfOrders(database, shopId, orderIds),
    orderIds.length ? database.select({ orderId: orderCustomerIdentityReviews.orderId }).from(orderCustomerIdentityReviews)
      .where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.status, "PENDING"), inArray(orderCustomerIdentityReviews.orderId, orderIds))) : [],
  ]);
  const eligible = new Map(profiles.filter(isCustomerLinkEligible).map((profile) => [profile.id, profile]));
  const unclearIds = new Set(unclear.map(({ orderId }) => orderId));

  for (const { review, contact, orders: own, customerIds: ids } of found) {
    const candidates = ids.flatMap((id) => eligible.get(id) ?? []);
    if (candidates.length > 1) {
      results.set(review.id, { customerId: null, match: { kind: "SEVERAL_CUSTOMERS", by: contact.by, customers: candidates.map(({ id, name }) => ({ id, name })).toSorted((one, other) => one.name.localeCompare(other.name, "fi")) } });
      continue;
    }
    const customerId = candidates[0]?.id ?? null;
    // An order without a customer belongs to the contact on it. One of an erased customer is never found.
    const withoutCustomer = own.filter((order) => !order.customerId);
    const pool = (contact.by === "ORDER_NUMBER" ? own.filter((order) => !order.customerId || order.customerId === customerId)
      : [...theirOrders.filter((order) => customerId && order.customerId === customerId), ...withoutCustomer]).filter(({ id }) => !unclearIds.has(id));
    results.set(review.id, { customerId, match: chooseOrder(contact.by, pool, taken, review.createdAt, timezone) });
  }
  return results;
}

function chooseOrder(by: ReviewContactKind, pool: MatchedOrder[], taken: Map<string, { id: string }>, sentAt: string, timezone: string): ReviewMatch {
  const newestFirst = pool.map((order) => ({ order, day: handoverDay(order, timezone) }))
    .toSorted((one, other) => other.day.localeCompare(one.day) || (other.order.completedAt ?? "").localeCompare(one.order.completedAt ?? "") || one.order.id.localeCompare(other.order.id));
  const finished = newestFirst.filter(({ order }) => isHandedOver(order));
  const free = finished.filter(({ order }) => !taken.has(order.id));
  // Counted from the day the review was sent, so waiting for staff never makes an order too old.
  const sentOn = dateKeyInTimezone(timezone, sentAt);
  const inTime = free.filter(({ day }) => by === "ORDER_NUMBER" || sentOn <= addCalendarMonths(day, REVIEW_MATCH_MONTHS));
  if (inTime.length) return { kind: "FOUND", by, order: inTime[0].order, choices: inTime.length };
  if (free.length) return { kind: "OLDER", by, order: free[0].order };
  if (finished.length) return { kind: "TAKEN", by, order: finished[0].order, reviewId: taken.get(finished[0].order.id)!.id };
  const open = newestFirst.find(({ order }) => !isClosedOrderStatus(order.status));
  return open ? { kind: "NOT_HANDED_OVER", by, order: open.order } : { kind: "NONE" };
}

/** What staff see of a match. Whose order it is and what was bought need `orders.read` and `customers.read`; the rest says only how the buyer stands. */
export function describeMatch(match: ReviewMatch, canRead: { orders: boolean; customers: boolean }) {
  const all = canRead.orders && canRead.customers;
  const order = "order" in match ? match.order : null;
  return {
    kind: match.kind,
    by: "by" in match ? match.by : null,
    /** The publishing names it, so that nobody publishes with another order than the one on the screen. */
    orderId: order?.id ?? null,
    order: order && all ? { id: order.id, publicReference: order.publicReference, fulfillmentDate: order.fulfillmentDate, productNameEn: order.productNameEn, volumeMl: order.volumeMl, customerName: order.customerName } : null,
    choices: match.kind === "FOUND" ? match.choices : 0,
    reviewId: match.kind === "TAKEN" ? match.reviewId : null,
    customers: match.kind === "SEVERAL_CUSTOMERS" && all ? match.customers.map(({ name }) => name) : [],
  };
}

/** The reviews without a buyer whose typed contact is this customer's. Erasing the customer clears it there too. Call it while the profile still has its contacts. */
export async function unlinkedReviewsAbout(database: MatchDatabase, shopId: string, customerId: string) {
  const rows = await database.select({ id: reviews.id, contact: reviews.contact }).from(reviews)
    .where(and(eq(reviews.shopId, shopId), isNull(reviews.customerId), isNull(reviews.orderId), sql`${reviews.contact} <> ''`));
  if (!rows.length) return [];
  const { country } = await shopLocation(database, shopId);
  const written = rows.flatMap(({ id, contact: typed }) => { const contact = readReviewContact(typed, country); return contact ? [{ id, contact }] : []; });
  if (!written.length) return [];
  const people = await findPeople(database, shopId, written.map(({ contact }) => contact));
  return written.filter(({ contact }) => people(contact).customerIds.includes(customerId)).map(({ id }) => id);
}
