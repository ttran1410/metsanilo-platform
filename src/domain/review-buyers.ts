import { and, desc, eq, notInArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customers, orders } from "@/db/schema";
import { isCustomerLinkEligible } from "./customer-link-eligibility";
import { customerIncludes, isEnoughToSearch } from "./customer-search";
import { loadSecondNames } from "./customer-second-names";
import { CAPACITY_RELEASING_STATUSES } from "./order-transitions";
import { facebookUsername, readReviewContact } from "./review-contact";
import { isHandedOver, reviewsOfOrders } from "./review-matching";
import { shopCountry } from "./shop-location";
import { realOrder } from "./test-orders";

export type ReviewBuyerOrder = { id: string; publicReference: string; customerName: string; productNameEn: string; volumeMl: number; fulfillmentDate: string; /** Only a free one can be chosen. */ state: "FREE" | "HAS_REVIEW" | "NOT_HANDED_OVER" };
export type ReviewBuyerCustomer = { id: string; name: string; mobile: string | null; email: string | null; city: string | null };
/** `more` says that there are others: the person writes more. */
export type ReviewBuyers = { orders: { items: ReviewBuyerOrder[]; more: boolean }; customers: { items: ReviewBuyerCustomer[]; more: boolean } };

/** A few at a time (#808). */
const SHOWN = 5;
const few = <Item>(all: Item[]) => ({ items: all.slice(0, SHOWN), more: all.length > SHOWN });

/**
 * Who bought the berries: the orders that fit what staff wrote, the newest first, then the saved customers who have no order,
 * for berries bought before the website (#1216). Staff know a name, a phone number, an email or a Facebook username more often
 * than an order number. Orders that never reached the customer, and erased customers, are left out.
 */
export async function searchReviewBuyers(database: Database, shopId: string, query: string): Promise<ReviewBuyers> {
  const typed = query.trim().replace(/^#/, "");
  if (!isEnoughToSearch(typed)) return { orders: few([]), customers: few([]) };
  const [country, profiles, secondNames, sold] = await Promise.all([
    shopCountry(database, shopId),
    database.select({ id: customers.id, name: customers.name, mobile: customers.mobile, email: customers.email, facebookProfile: customers.facebookProfile, city: customers.city }).from(customers).where(eq(customers.shopId, shopId)).orderBy(customers.name),
    loadSecondNames(database, shopId),
    database.select({
      id: orders.id, publicReference: orders.publicReference, customerId: orders.customerId, customerName: orders.customerName, mobile: orders.mobile, email: orders.email, facebookProfile: orders.facebookProfile,
      productNameEn: orders.productNameEn, volumeMl: orders.volumeMl, fulfillmentDate: orders.fulfillmentDate, status: orders.status,
    }).from(orders).where(and(eq(orders.shopId, shopId), realOrder, notInArray(orders.status, [...CAPACITY_RELEASING_STATUSES]))).orderBy(desc(orders.fulfillmentDate), desc(orders.createdAt)),
  ]);
  const contact = readReviewContact(typed, country);
  // A pasted address and a username written with @ find the profile in the form it was saved in.
  const fits = (person: Parameters<typeof customerIncludes>[1]) => customerIncludes(typed, person, country) || (contact?.by === "FACEBOOK" && facebookUsername(person.facebookProfile) === contact.value);

  const eligible = profiles.filter(isCustomerLinkEligible);
  const eligibleIds = new Set(eligible.map(({ id }) => id));
  const found = eligible.filter((customer) => fits({ ...customer, secondNames: secondNames.get(customer.id) }));
  const foundIds = new Set(found.map(({ id }) => id));
  const matching = sold.filter((order) => (!order.customerId || eligibleIds.has(order.customerId))
    && ((order.customerId && foundIds.has(order.customerId)) || order.publicReference.toLowerCase().includes(typed.toLowerCase()) || fits({ ...order, name: order.customerName })));
  const shown = few(matching);
  const taken = await reviewsOfOrders(database, shopId, shown.items.map(({ id }) => id));
  const buyers = new Set(sold.map(({ customerId }) => customerId));

  return {
    orders: { ...shown, items: shown.items.map(({ id, publicReference, customerName, productNameEn, volumeMl, fulfillmentDate, status }) => ({ id, publicReference, customerName, productNameEn, volumeMl, fulfillmentDate, state: !isHandedOver({ status }) ? "NOT_HANDED_OVER" : taken.has(id) ? "HAS_REVIEW" : "FREE" })) },
    customers: few(found.filter(({ id }) => !buyers.has(id)).map(({ id, name, mobile, email, city }) => ({ id, name, mobile, email, city }))),
  };
}
