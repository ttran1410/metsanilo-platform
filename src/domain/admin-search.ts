import { and, asc, count, desc, eq, gte, isNotNull, isNull, like, lte, or, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, harvestSeasons, orderCustomerIdentityReviews, orderPayments, orders, products, reviews, users, userPermissions } from "@/db/schema";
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

function contains(value: string) {
  return `%${value.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}

/**
 * The one review search: `status` takes one status or a comma-separated group (the Pending tab
 * sends PENDING,PENDING_CONFIRMATION), and `q` matches reviewer and display names, contact,
 * original and display text, order ID or public reference, and product ID, all before pagination.
 * Each row carries its `order` only when the caller may read orders.
 */
export async function searchManagerReviews(database: Database, query: AdminListQuery, filters?: { status?: string; rating?: number; verification?: string; verified?: boolean; productId?: string; source?: string; featured?: boolean; hasReply?: boolean }, canRead: { orders: boolean } = { orders: false }) {
  const shopId = env().SHOP_ID;
  const statuses = filters?.status?.split(",").filter(Boolean) as Array<typeof reviews.status.enumValues[number]> | undefined;
  const filter = and(
    eq(reviews.shopId, shopId),
    statuses?.length ? inArray(reviews.status, statuses) : undefined,
    filters?.rating ? eq(reviews.rating, filters.rating) : undefined,
    filters?.verification ? eq(reviews.verificationType, filters.verification as typeof reviews.verificationType.enumValues[number]) : undefined,
    filters?.verified === undefined ? undefined : eq(reviews.verifiedBuyer, filters.verified),
    filters?.productId ? eq(reviews.productId, filters.productId) : undefined,
    filters?.source ? eq(reviews.source, filters.source as typeof reviews.source.enumValues[number]) : undefined,
    filters?.featured === undefined ? undefined : eq(reviews.featured, filters.featured),
    filters?.hasReply === true ? isNotNull(reviews.sellerReplyText) : undefined,
    query.q
      ? or(
          like(reviews.displayName, contains(query.q)),
          like(reviews.reviewerName, contains(query.q)),
          like(reviews.contact, contains(query.q)),
          like(reviews.originalText, contains(query.q)),
          like(reviews.displayText, contains(query.q)),
          like(reviews.orderId, contains(query.q)),
          inArray(reviews.orderId, database.select({ id: orders.id }).from(orders).where(and(eq(orders.shopId, shopId), like(orders.publicReference, contains(query.q))))),
          like(reviews.productId, contains(query.q)),
        )
      : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(reviews).where(filter);
  const rows = await database.select().from(reviews).where(filter).orderBy(desc(reviews.createdAt)).limit(query.pageSize).offset(query.offset);
  const orderIds = rows.flatMap((review) => review.orderId ?? []);
  const [seasonByOrder, linkedOrders] = await Promise.all([
    loadOrderSeasons(database, orderIds),
    canRead.orders && orderIds.length ? database.query.orders.findMany({ where: and(eq(orders.shopId, shopId), inArray(orders.id, orderIds)), columns: REVIEW_ORDER_COLUMNS }) : [],
  ]);
  const orderById = new Map(linkedOrders.map((order) => [order.id, order]));
  const items = rows.map((review) => ({ ...review, season: seasonByOrder.get(review.orderId ?? "") ?? null, order: orderById.get(review.orderId ?? "") ?? null }));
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
    query.q ? or(like(users.displayName, contains(query.q)), like(users.email, contains(query.q)), like(users.username, contains(query.q))) : undefined,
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
    query.q
      ? or(
          like(orders.publicReference, contains(query.q)),
          like(orders.customerName, contains(query.q)),
          like(orders.mobile, contains(query.q)),
          like(orders.email, contains(query.q)),
        )
      : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(orders).where(filter);
  let rows: (typeof orders.$inferSelect)[];
  if (sort.field === "customer" || sort.field === "ref" || sort.field === "fulfillment" || sort.field === "stage") {
    const allMatchingRows = await database.select().from(orders).where(filter).orderBy(desc(orders.createdAt), asc(orders.id));
    const sourceSortOrderByKey = sort.field === "fulfillment"
      ? await loadAdminOrderSourceSortOrder(database, shopId)
      : undefined;
    rows = sortAdminOrders(allMatchingRows, sort, false, sourceSortOrderByKey).slice(query.offset, query.offset + query.pageSize);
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

export async function searchOrderCommands(database: Database, shopId: string, query: string) {
  return database.select({
    id: orders.id,
    publicReference: orders.publicReference,
    customerName: orders.customerName,
    mobile: orders.mobile,
    status: orders.status,
  }).from(orders).where(and(
    eq(orders.shopId, shopId),
    query ? or(
      like(orders.publicReference, contains(query)),
      like(orders.customerName, contains(query)),
      like(orders.mobile, contains(query)),
      like(orders.email, contains(query)),
    ) : undefined,
  )).orderBy(desc(orders.createdAt), desc(orders.id)).limit(10);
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
      query.q ? or(like(products.nameFi, contains(query.q)), like(products.nameEn, contains(query.q)), like(products.code, contains(query.q)), like(products.slug, contains(query.q))) : undefined,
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

export async function searchAuditEntries(database: Database, query: AdminListQuery) {
  const shopId = env().SHOP_ID;
  const filter = and(eq(auditEntries.shopId, shopId), query.q ? or(like(auditEntries.actor, contains(query.q)), like(auditEntries.action, contains(query.q)), like(auditEntries.entityType, contains(query.q)), like(auditEntries.entityId, contains(query.q)), like(auditEntries.detailsJson, contains(query.q))) : undefined);
  const [{ total }] = await database.select({ total: count() }).from(auditEntries).where(filter);
  const items = await database.select().from(auditEntries).where(filter).orderBy(desc(auditEntries.createdAt)).limit(query.pageSize).offset(query.offset);
  return paged(items, total, query);
}
