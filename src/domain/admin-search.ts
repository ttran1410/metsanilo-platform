import { and, asc, count, desc, eq, gte, isNotNull, isNull, lte, or, inArray, notInArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { customers, harvestSeasons, orderCustomerIdentityReviews, orderPayments, orders, products, reviews, users, userPermissions } from "@/db/schema";
import { env } from "@/lib/env";
import type { AdminListQuery } from "@/lib/admin-list-query";
import { paged } from "@/lib/admin-list-query";
import { resolveUserPermissions } from "@/lib/permissions";
import { getAdminOrderStatusFilterValues } from "./admin-order-status-filter";
import { loadAdminOrderSourceSortOrder, sortAdminOrders } from "./admin-order-sort";
import type { AdminOrdersSort } from "@/lib/admin-orders-query";
import { listManagerProducts } from "./products";
import { REVIEW_ORDER_COLUMNS } from "./reviews";
import { loadOrderSeasons, orderScopeFilter } from "./season-reporting";
import { orderPaymentStatusSql, withPaymentStatus } from "./order-payment-summary";
import type { PhoneCountry } from "./phone-number";
import { describeMatch, isMatchedOnRead, matchReviews, matchedOnRead } from "./review-matching";
import { shopCountry } from "./shop-location";
import { matchesText } from "./text-search";

/** `getAdminOrders` searches the same fields in the views it filters in memory. */
const matchesOrder = (query: string, country: PhoneCountry) => matchesText(query, [orders.publicReference, orders.customerName, orders.mobile, orders.email], { column: orders.mobile, country });

/**
 * The one review search: `status` takes one status or a comma-separated group (the Pending tab
 * sends PENDING,PENDING_CONFIRMATION), and `q` matches reviewer and display names, contact,
 * original and display text, order ID or public reference, and product ID, all before pagination.
 * Each row carries its `order` only when the caller may read orders, and its `customer` only when they may read customers.
 */
export async function searchManagerReviews(database: Database, query: AdminListQuery, filters?: { status?: string; rating?: number; verification?: string; verified?: boolean; productId?: string; source?: string; featured?: boolean; hasReply?: boolean }, canRead: { orders: boolean; customers: boolean } = { orders: false, customers: false }) {
  const shopId = env().SHOP_ID;
  // The buyer of a waiting review is not saved yet, so the filter asks the same function as the rows (#1216).
  const undecided = filters?.verified === undefined ? [] : await database.select({ id: reviews.id, contact: reviews.contact, createdAt: reviews.createdAt }).from(reviews).where(matchedOnRead(shopId));
  const foundIds = [...await matchReviews(database, shopId, undecided)].flatMap(([id, { match }]) => match.kind === "FOUND" ? [id] : []);
  const statuses = filters?.status?.split(",").filter(Boolean) as Array<typeof reviews.status.enumValues[number]> | undefined;
  const filter = and(
    eq(reviews.shopId, shopId),
    statuses?.length ? inArray(reviews.status, statuses) : undefined,
    filters?.rating ? eq(reviews.rating, filters.rating) : undefined,
    filters?.verification ? eq(reviews.verificationType, filters.verification as typeof reviews.verificationType.enumValues[number]) : undefined,
    filters?.verified === undefined ? undefined : filters.verified ? or(eq(reviews.verifiedBuyer, true), inArray(reviews.id, foundIds)) : and(eq(reviews.verifiedBuyer, false), notInArray(reviews.id, foundIds)),
    filters?.productId ? eq(reviews.productId, filters.productId) : undefined,
    filters?.source ? eq(reviews.source, filters.source as typeof reviews.source.enumValues[number]) : undefined,
    filters?.featured === undefined ? undefined : eq(reviews.featured, filters.featured),
    filters?.hasReply === true ? isNotNull(reviews.sellerReplyText) : undefined,
    query.q
      ? or(
          matchesText(query.q, [reviews.displayName, reviews.reviewerName, reviews.contact, reviews.originalText, reviews.displayText, reviews.orderId, reviews.productId], { column: reviews.contact, country: await shopCountry(database, shopId) }),
          inArray(reviews.orderId, database.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), matchesText(query.q, [orders.publicReference])))),
        )
      : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(reviews).where(filter);
  const rows = await database.select().from(reviews).where(filter).orderBy(desc(reviews.createdAt)).limit(query.pageSize).offset(query.offset);
  const orderIds = rows.flatMap((review) => review.orderId ?? []);
  const customerIds = rows.flatMap((review) => review.customerId ?? []);
  const [seasonByOrder, linkedOrders, linkedCustomers, matches] = await Promise.all([
    loadOrderSeasons(database, orderIds),
    canRead.orders && orderIds.length ? database.query.orders.findMany({ where: and(eq(orders.shopId, shopId), inArray(orders.id, orderIds)), columns: REVIEW_ORDER_COLUMNS }) : [],
    canRead.customers && customerIds.length ? database.query.customers.findMany({ where: and(eq(customers.shopId, shopId), inArray(customers.id, customerIds)), columns: { id: true, name: true } }) : [],
    matchReviews(database, shopId, rows.filter(isMatchedOnRead)),
  ]);
  const orderById = new Map(linkedOrders.map((order) => [order.id, order]));
  const customerById = new Map(linkedCustomers.map((customer) => [customer.id, customer]));
  const items = rows.map((review) => {
    const found = matches.get(review.id);
    return { ...review, season: seasonByOrder.get(review.orderId ?? "") ?? null, order: orderById.get(review.orderId ?? "") ?? null, customer: customerById.get(review.customerId ?? "") ?? null, match: found ? describeMatch(found.match, canRead) : null };
  });
  // Tab counters describe the whole shop, independent of the page, tab, and search.
  const countWhere = (condition: ReturnType<typeof sql>) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`.mapWith(Number);
  const [summary] = await database.select({
    pending: countWhere(sql`${reviews.status} in ('PENDING', 'PENDING_CONFIRMATION')`),
    approved: countWhere(sql`${reviews.status} = 'APPROVED'`),
    featured: countWhere(sql`${reviews.status} = 'APPROVED' and ${reviews.featured} = 1`),
    rejected: countWhere(sql`${reviews.status} = 'REJECTED'`),
    all: count(),
  }).from(reviews).where(eq(reviews.shopId, shopId));
  return { ...paged(items, total, query), summary };
}

export async function searchUsers(
  database: Database,
  query: AdminListQuery,
  filters?: { role?: string; active?: boolean },
  shopId: string = env().SHOP_ID
) {
  const targetShopId = shopId;
  const filter = and(
    eq(users.shopId, targetShopId),
    filters?.role ? eq(users.role, filters.role as typeof users.role.enumValues[number]) : undefined,
    filters?.active === undefined ? undefined : eq(users.active, filters.active),
    query.q ? matchesText(query.q, [users.displayName, users.email, users.username]) : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(users).where(filter);
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / query.pageSize)));
  const effectiveQuery = { ...query, page, offset: (page - 1) * query.pageSize };
  const rows = await database.select().from(users).where(filter).orderBy(asc(users.displayName), asc(users.id)).limit(query.pageSize).offset(effectiveQuery.offset);
  const ids = rows.map((row) => row.id);
  const grants = ids.length ? await database.select().from(userPermissions).where(and(eq(userPermissions.shopId, targetShopId), inArray(userPermissions.userId, ids))) : [];
  const items = rows.map((user) => {
    const userGrants = grants.filter((grant) => grant.userId === user.id);
    return { ...user, ...resolveUserPermissions(user.role, userGrants) };
  });
  // Tab counters describe the whole shop, independent of the page, tab, and search.
  const [counts] = await database.select({
    all: count(),
    active: sql<number>`coalesce(sum(${users.active}), 0)`.mapWith(Number),
    suspended: sql<number>`coalesce(sum(1 - ${users.active}), 0)`.mapWith(Number),
  }).from(users).where(eq(users.shopId, targetShopId));
  return { ...paged(items, total, effectiveQuery), counts };
}

export async function searchManagerOrders(database: Database, query: AdminListQuery, filters?: { status?: string; fulfillmentMethod?: string; productId?: string; seasonId?: string; sharedSeasonId?: string; archived?: boolean; historicalEntry?: boolean; source?: string; from?: string; to?: string }, sort: AdminOrdersSort = { field: "fulfillment", direction: "desc" }) {
  const shopId = env().SHOP_ID;
  const filter = and(
    eq(orders.shopId, shopId),
    filters?.status ? inArray(orders.status, getAdminOrderStatusFilterValues(filters.status) as Array<typeof orders.status.enumValues[number]>) : undefined,
    filters?.fulfillmentMethod ? eq(orders.fulfillmentMethod, filters.fulfillmentMethod as typeof orders.fulfillmentMethod.enumValues[number]) : undefined,
    orderScopeFilter(filters),
    filters?.archived === undefined ? undefined : eq(orders.archived, filters.archived),
    filters?.historicalEntry === undefined ? undefined : eq(orders.historicalEntry, filters.historicalEntry),
    filters?.source ? eq(orders.orderSource, filters.source as typeof orders.orderSource.enumValues[number]) : undefined,
    filters?.from ? gte(orders.fulfillmentDate, filters.from) : undefined,
    filters?.to ? lte(orders.fulfillmentDate, filters.to) : undefined,
    query.q ? matchesOrder(query.q, await shopCountry(database, shopId)) : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(orders).where(filter);
  let rows: (typeof orders.$inferSelect)[];
  if (sort.field === "customer" || sort.field === "ref" || sort.field === "fulfillment" || sort.field === "stage") {
    const allMatchingRows = await database.select().from(orders).where(filter).orderBy(desc(orders.createdAt), asc(orders.id));
    const sourceSortOrderByKey = sort.field === "fulfillment"
      ? await loadAdminOrderSourceSortOrder(database, shopId)
      : undefined;
    rows = sortAdminOrders(allMatchingRows, sort, null, sourceSortOrderByKey).slice(query.offset, query.offset + query.pageSize);
  } else {
    const orderRows = database.select().from(orders).where(filter);
    const stableTieBreak = [desc(orders.createdAt), asc(orders.id)];
    if (sort.field === "source") {
      const sourceOrder = sort.direction === "asc" ? asc(orders.orderSource) : desc(orders.orderSource);
      rows = await orderRows.orderBy(sourceOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
    } else if (sort.field === "status") {
      const statusOrder = sort.direction === "asc" ? asc(orders.status) : desc(orders.status);
      rows = await orderRows.orderBy(statusOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
    } else {
      const paymentStatusOrder = sort.direction === "asc" ? asc(orderPaymentStatusSql) : desc(orderPaymentStatusSql);
      rows = await orderRows.orderBy(paymentStatusOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
    }
  }
  const ids = rows.map((row) => row.id);
  const [payments, identityReviews] = ids.length ? await Promise.all([
    database.select().from(orderPayments).where(and(eq(orderPayments.shopId, shopId), inArray(orderPayments.orderId, ids))),
    database.select({ orderId: orderCustomerIdentityReviews.orderId }).from(orderCustomerIdentityReviews).where(and(
      eq(orderCustomerIdentityReviews.shopId, shopId), inArray(orderCustomerIdentityReviews.orderId, ids),
      eq(orderCustomerIdentityReviews.status, "PENDING"),
    )),
  ]) : [[], []];
  const pendingIdentity = new Set(identityReviews.map((review) => review.orderId));
  const items = withPaymentStatus(rows, payments).map((order) => ({ ...order, pendingIdentityReview: pendingIdentity.has(order.id) }));
  return paged(items, total, query);
}

export const PRODUCT_VIEWS = ["all", "selling", "needs_work", "archived"] as const;
export type ProductView = typeof PRODUCT_VIEWS[number];
export type ProductListFilters = { view?: ProductView; seasonId?: string };
type ManagerProduct = Awaited<ReturnType<typeof listManagerProducts>>[number];

/** A product that sells without a photo is in both Selling and Needs work. Archived ones are only in Archived. */
export const inProductView: Record<ProductView, (item: Pick<ManagerProduct, "product" | "gaps" | "selling">) => boolean> = {
  all: ({ product }) => product.active,
  selling: ({ selling }) => selling,
  needs_work: ({ product, gaps }) => product.active && gaps.length > 0,
  archived: ({ product }) => !product.active,
};

/** Every product's state is computed before filtering, so the total, the pages and the shop-wide counts agree. */
export async function searchManagerProducts(database: Database, query: AdminListQuery, filters: ProductListFilters = {}, shopId: string = env().SHOP_ID) {
  const inSeason = filters.seasonId && database.select({ id: harvestSeasons.productId }).from(harvestSeasons)
    .where(and(eq(harvestSeasons.shopId, shopId), eq(harvestSeasons.sharedSeasonId, filters.seasonId), isNull(harvestSeasons.archivedAt)));
  const [all, matching] = await Promise.all([
    listManagerProducts(database, undefined, shopId),
    database.select({ id: products.id }).from(products).where(and(
      eq(products.shopId, shopId),
      query.q ? matchesText(query.q, [products.nameFi, products.nameEn, products.code, products.slug]) : undefined,
      inSeason ? inArray(products.id, inSeason) : undefined,
    )).orderBy(asc(products.sortOrder), asc(products.nameFi), asc(products.id)),
  ]);
  const { view } = filters;
  const byId = new Map(all.map((item) => [item.product.id, item]));
  const rows = matching.flatMap(({ id }) => byId.get(id) ?? [])
    .filter((item) => !view || inProductView[view](item));
  const countView = (name: ProductView) => all.filter(inProductView[name]).length;
  return {
    ...paged(rows.slice(query.offset, query.offset + query.pageSize), rows.length, query),
    viewCounts: { all: countView("all"), selling: countView("selling"), needsWork: countView("needs_work"), archived: countView("archived") },
  };
}
