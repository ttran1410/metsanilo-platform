import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customerIdentityKeys, orderCustomerIdentityReviews, orders, reviews, waitingListEntries } from "@/db/schema";
import { forgetDistinctPairs } from "./customer-duplicates";
import { forgetSecondNames } from "./customer-second-names";
import { contactsOf, eraseConversationsOf, joinConversations } from "./inbox/retention";
import { placesLinkedTo } from "./inbox/waiting-link";
import { forgetOrderLinksOf } from "./order-links";
import { unlinkedReviewsAbout } from "./review-matching";
import { waitingPlacesOf } from "./waiting-list";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Erased = { shopId: string; customerId: string; /** ISO time. */ now: string };
type Joined = { shopId: string; /** Stays. */ primaryId: string; /** Is deleted right after. */ duplicateId: string };
/** Each step says how many rows it changed, for the audit entry. */
type TableSteps = { erase: ((tx: Transaction, customer: Erased) => Promise<number>) | "KEPT"; join: (tx: Transaction, customers: Joined) => Promise<number> };

/** The customer's reviews. One linked only through an order has no customer of its own (#818). */
export function reviewsOfCustomer(database: Pick<Database, "select">, shopId: string, customerId: string) {
  const customerOrderIds = database.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), eq(orders.customerId, customerId)));
  return and(eq(reviews.shopId, shopId), or(eq(reviews.customerId, customerId), and(isNull(reviews.customerId), inArray(reviews.orderId, customerOrderIds))));
}

/**
 * The places in line that go with the customer: those with one of their numbers, and those linked to their conversations
 * (#1207). The second kind can have another number, so it may be for somebody else, and the erase dialog says so.
 */
export async function placesOfCustomer(reader: Pick<Database, "select">, shopId: string, customerId: string) {
  const own = await waitingPlacesOf(reader, shopId, customerId);
  const linked = await placesLinkedTo(reader, shopId, await contactsOf(reader, shopId, customerId));
  return { own, otherNumber: linked.filter((id) => !own.includes(id)) };
}

const isCandidate = (customerId: string) => sql`exists (select 1 from json_each(${orderCustomerIdentityReviews.candidateIdsJson}) where value = ${customerId})`;

/**
 * What erasing and joining customers do with every table that is about a customer, by its name in the database (#1194).
 * The only place to add a new one; `tests/customer-records.test.ts` fails for a table that nobody has sorted.
 * The profile itself is changed by `anonymizeCustomer` and `mergeCustomers`.
 * The steps run in this order. Erasing runs them while the profile still has its phone number, so a table that knows
 * a customer only by number can match it. Put such a table before `customer_identity_keys`, which has the other numbers.
 */
export const CUSTOMER_RECORDS = {
  order_links: {
    // The page behind a link shows the name on the order, so the link goes although the order stays (#1217).
    erase: (tx, { shopId, customerId }) => forgetOrderLinksOf(tx, shopId, customerId),
    // They follow their order.
    join: async () => 0,
  },
  orders: {
    // An order keeps its own name and contact details (ADR-0019) until #1267.
    erase: "KEPT",
    join: async (tx, { shopId, primaryId, duplicateId }) => (await tx.update(orders).set({ customerId: primaryId }).where(and(eq(orders.shopId, shopId), eq(orders.customerId, duplicateId)))).rowsAffected,
  },
  reviews: {
    erase: async (tx, { shopId, customerId, now }) => {
      // Two customers can share a username. Nobody knows which of them wrote, so only the contact goes (#1216).
      const unlinked = await unlinkedReviewsAbout(tx, shopId, customerId);
      const cleared = unlinked.length ? (await tx.update(reviews).set({ contact: null, updatedAt: now }).where(and(eq(reviews.shopId, shopId), inArray(reviews.id, unlinked)))).rowsAffected : 0;
      return cleared + (await tx.update(reviews).set({
        displayName: "Anonymous customer", reviewerName: null, isAnonymous: true, contact: null, publicNameConsentNote: null, updatedAt: now,
      }).where(reviewsOfCustomer(tx, shopId, customerId))).rowsAffected;
    },
    join: async (tx, { shopId, primaryId, duplicateId }) => (await tx.update(reviews).set({ customerId: primaryId }).where(and(eq(reviews.shopId, shopId), eq(reviews.customerId, duplicateId)))).rowsAffected,
  },
  customer_second_names: {
    erase: (tx, { shopId, customerId }) => forgetSecondNames(tx, shopId, customerId),
    // `mergeCustomers` saves the ones that staff keep on the primary (#1175).
    join: (tx, { shopId, duplicateId }) => forgetSecondNames(tx, shopId, duplicateId),
  },
  customer_distinct_pairs: {
    erase: (tx, { shopId, customerId }) => forgetDistinctPairs(tx, shopId, [customerId]),
    join: (tx, { shopId, primaryId, duplicateId }) => forgetDistinctPairs(tx, shopId, [primaryId, duplicateId]),
  },
  waiting_list_entries: {
    // A place has no customer, only a number and maybe a conversation (#1195, #1207). Runs before the conversations go.
    erase: async (tx, { shopId, customerId }) => {
      const { own, otherNumber } = await placesOfCustomer(tx, shopId, customerId);
      return own.length + otherNumber.length ? (await tx.delete(waitingListEntries).where(and(eq(waitingListEntries.shopId, shopId), inArray(waitingListEntries.id, [...own, ...otherNumber])))).rowsAffected : 0;
    },
    join: async () => 0,
  },
  channel_contacts: {
    // With their conversations, messages, read marks and order links (#1201). Matches numbers, so it runs before the claims go.
    erase: (tx, { shopId, customerId }) => eraseConversationsOf(tx, shopId, customerId),
    join: (tx, { shopId, primaryId, duplicateId }) => joinConversations(tx, shopId, primaryId, duplicateId),
  },
  customer_identity_keys: {
    erase: async (tx, { shopId, customerId }) => (await tx.delete(customerIdentityKeys).where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.customerId, customerId)))).rowsAffected,
    // The duplicate's identity claims follow the surviving customer, so an order placed later with one of its identifiers
    // resolves to the primary instead of recreating the duplicate. Deleting the duplicate would otherwise cascade the
    // claims away. The shop-wide unique claim index guarantees none of them is already owned by the primary.
    join: async (tx, { shopId, primaryId, duplicateId }) => (await tx.update(customerIdentityKeys).set({ customerId: primaryId }).where(and(eq(customerIdentityKeys.shopId, shopId), eq(customerIdentityKeys.customerId, duplicateId)))).rowsAffected,
  },
  order_customer_identity_reviews: {
    erase: async (tx, { shopId, customerId }) => (await tx.update(orderCustomerIdentityReviews).set({
      candidateIdsJson: sql`(select json_group_array(value) from json_each(${orderCustomerIdentityReviews.candidateIdsJson}) where value != ${customerId})`,
    }).where(and(eq(orderCustomerIdentityReviews.shopId, shopId), isCandidate(customerId)))).rowsAffected,
    join: async (tx, { shopId, primaryId, duplicateId }) => (await tx.update(orderCustomerIdentityReviews).set({
      candidateIdsJson: sql`(select json_group_array(candidate) from (
        select distinct case when value = ${duplicateId} then ${primaryId} else value end as candidate
        from json_each(${orderCustomerIdentityReviews.candidateIdsJson})
      ))`,
    }).where(and(eq(orderCustomerIdentityReviews.shopId, shopId), eq(orderCustomerIdentityReviews.status, "PENDING"), isCandidate(duplicateId)))).rowsAffected,
  },
} satisfies Record<string, TableSteps>;

type Changed = Record<keyof typeof CUSTOMER_RECORDS, number>;
const RECORDS = Object.entries(CUSTOMER_RECORDS) as Array<[keyof Changed, TableSteps]>;

export async function eraseCustomerRecords(tx: Transaction, customer: Erased): Promise<Changed> {
  const changed = {} as Changed;
  for (const [table, { erase }] of RECORDS) changed[table] = erase === "KEPT" ? 0 : await erase(tx, customer);
  return changed;
}

/** Before the duplicate is deleted. */
export async function joinCustomerRecords(tx: Transaction, joined: Joined): Promise<Changed> {
  const changed = {} as Changed;
  for (const [table, { join }] of RECORDS) changed[table] = await join(tx, joined);
  return changed;
}
