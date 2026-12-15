import { and, asc, count, desc, eq, gte, gt, isNotNull, like, lt, lte, or, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditEntries, orderPayments, orders, products, reviews, users, userPermissions } from "@/db/schema";
import { env } from "@/lib/env";
import type { AdminListQuery } from "@/lib/admin-list-query";
import { paged } from "@/lib/admin-list-query";
import { defaultPermissionsForRole, normalizePermission, type Permission } from "@/lib/permissions";
import { getAdminOrderStatusFilterValues } from "./admin-order-status-filter";
import { sortAdminOrders } from "./admin-order-sort";
import type { AdminOrdersSort } from "@/lib/admin-orders-query";
import { listManagerProducts } from "./products";

function contains(value: string) {
  return `%${value.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}

export async function searchManagerReviews(database: Database, query: AdminListQuery, filters?: { status?: string; rating?: number; verification?: string; productId?: string; source?: string; featured?: boolean; hasReply?: boolean }) {
  const shopId = env().SHOP_ID;
  const filter = and(
    eq(reviews.shopId, shopId),
    filters?.status ? eq(reviews.status, filters.status as typeof reviews.status.enumValues[number]) : undefined,
    filters?.rating ? eq(reviews.rating, filters.rating) : undefined,
    filters?.verification ? eq(reviews.verificationType, filters.verification as typeof reviews.verificationType.enumValues[number]) : undefined,
    filters?.productId ? eq(reviews.productId, filters.productId) : undefined,
    filters?.source ? eq(reviews.source, filters.source as typeof reviews.source.enumValues[number]) : undefined,
    filters?.featured === undefined ? undefined : eq(reviews.featured, filters.featured),
    filters?.hasReply === true ? isNotNull(reviews.sellerReplyText) : undefined,
    query.q
      ? or(
          like(reviews.displayName, contains(query.q)),
          like(reviews.originalText, contains(query.q)),
          like(reviews.displayText, contains(query.q)),
          like(reviews.orderId, contains(query.q)),
          like(reviews.productId, contains(query.q)),
        )
      : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(reviews).where(filter);
  const items = await database.select().from(reviews).where(filter).orderBy(desc(reviews.createdAt)).limit(query.pageSize).offset(query.offset);
  return paged(items, total, query);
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
  const rows = await database.select().from(users).where(filter).orderBy(asc(users.displayName)).limit(query.pageSize).offset(query.offset);
  const ids = rows.map((row) => row.id);
  const grants = ids.length ? await database.select().from(userPermissions).where(and(eq(userPermissions.shopId, targetShopId), inArray(userPermissions.userId, ids))) : [];
  const items = rows.map((user) => {
    const defaults = defaultPermissionsForRole(user.role);
    const userGrants = grants.filter((grant) => grant.userId === user.id);
    const revoked = new Set(userGrants.filter((grant) => !grant.granted).map((grant) => normalizePermission(grant.permission)).filter((permission): permission is Permission => Boolean(permission)));
    const added = userGrants.filter((grant) => grant.granted).map((grant) => normalizePermission(grant.permission)).filter((permission): permission is Permission => Boolean(permission));
    const permissions = [...new Set([...defaults.filter((permission) => !revoked.has(permission)), ...added])];
    return { ...user, permissions, customOverrides: { granted: added.filter((permission) => !defaults.includes(permission)), revoked: [...revoked] } };
  });
  return paged(items, total, query);
}

export async function searchManagerOrders(database: Database, query: AdminListQuery, filters?: { status?: string; fulfillmentMethod?: string; productId?: string; seasonId?: string; archived?: boolean; historicalEntry?: boolean; source?: string; from?: string; to?: string }, sort: AdminOrdersSort = { field: "fulfillment", direction: "desc" }) {
  const shopId = env().SHOP_ID;
  const filter = and(
    eq(orders.shopId, shopId),
    filters?.status ? inArray(orders.status, getAdminOrderStatusFilterValues(filters.status) as Array<typeof orders.status.enumValues[number]>) : undefined,
    filters?.fulfillmentMethod ? eq(orders.fulfillmentMethod, filters.fulfillmentMethod as typeof orders.fulfillmentMethod.enumValues[number]) : undefined,
    filters?.productId ? eq(orders.productId, filters.productId) : undefined,
    filters?.seasonId ? eq(orders.seasonId, filters.seasonId) : undefined,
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
  const needsFinnishCollation = sort.field === "customer" || sort.field === "ref";
  const rows = needsFinnishCollation
    ? sortAdminOrders(
        await database.select().from(orders).where(filter).orderBy(desc(orders.createdAt), asc(orders.id)),
        sort,
      ).slice(query.offset, query.offset + query.pageSize)
    : await (() => {
        const orderRows = database.select().from(orders).where(filter);
        const stableTieBreak = [desc(orders.createdAt), asc(orders.id)];
        if (sort.field === "fulfillment") {
          const fulfillmentDateOrder = sort.direction === "asc" ? asc(orders.fulfillmentDate) : desc(orders.fulfillmentDate);
          return orderRows.orderBy(asc(sql`case when ${orders.fulfillmentDate} is null then 1 else 0 end`), fulfillmentDateOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
        }
        if (sort.field === "source") {
          const sourceOrder = sort.direction === "asc" ? asc(orders.orderSource) : desc(orders.orderSource);
          return orderRows.orderBy(sourceOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
        }
        if (sort.field === "status") {
          const statusOrder = sort.direction === "asc" ? asc(orders.status) : desc(orders.status);
          return orderRows.orderBy(statusOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
        }
        const paidTotal = sql`coalesce((
          select sum(${orderPayments.amountCents})
          from ${orderPayments}
          where ${orderPayments.shopId} = ${orders.shopId}
            and ${orderPayments.orderId} = ${orders.id}
            and ${orderPayments.kind} = 'PAYMENT'
        ), 0)`;
        const paymentStatus = sql`case
          when ${orders.finalTotalCents} is null then 'PENDING_FEE'
          when ${orders.finalTotalCents} > ${paidTotal} then 'UNPAID'
          else 'PAID'
        end`;
        const paymentStatusOrder = sort.direction === "asc" ? asc(paymentStatus) : desc(paymentStatus);
        return orderRows.orderBy(paymentStatusOrder, ...stableTieBreak).limit(query.pageSize).offset(query.offset);
      })();
  const ids = rows.map((row) => row.id);
  const payments = ids.length ? await database.select().from(orderPayments).where(and(eq(orderPayments.shopId, shopId), inArray(orderPayments.orderId, ids))) : [];
  const paid = new Map<string, number>();
  for (const payment of payments) if (payment.kind === "PAYMENT") paid.set(payment.orderId, (paid.get(payment.orderId) ?? 0) + payment.amountCents);
  const items = rows.map((order) => {
    const paidCents = paid.get(order.id) ?? 0;
    const outstandingCents = order.finalTotalCents === null ? null : Math.max(0, order.finalTotalCents - paidCents);
    return { ...order, paidCents, outstandingCents, paymentStatus: outstandingCents === null ? "PENDING_FEE" : outstandingCents > 0 ? "UNPAID" : "PAID" };
  });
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

export async function searchManagerProducts(database: Database, query: AdminListQuery, filters?: { status?: "in_season" | "upcoming" | "archived" }) {
  const shopId = env().SHOP_ID;
  const today = new Date().toISOString().slice(0, 10);
  const filter = and(
    eq(products.shopId, shopId),
    filters?.status === "in_season" ? and(eq(products.active, true), lte(products.availableFrom, today), gte(products.availableThrough, today)) : undefined,
    filters?.status === "upcoming" ? and(eq(products.active, true), gt(products.availableFrom, today)) : undefined,
    filters?.status === "archived" ? or(eq(products.active, false), lt(products.availableThrough, today)) : undefined,
    query.q ? or(like(products.nameFi, contains(query.q)), like(products.nameEn, contains(query.q)), like(products.code, contains(query.q)), like(products.slug, contains(query.q))) : undefined,
  );
  const [{ total }] = await database.select({ total: count() }).from(products).where(filter);
  const rows = await database.select({ id: products.id }).from(products).where(filter).orderBy(asc(products.sortOrder), asc(products.nameFi)).limit(query.pageSize).offset(query.offset);
  const all = rows.length ? await listManagerProducts(database, rows.map((row) => row.id)) : [];
  const byId = new Map(all.map((item) => [item.product.id, item]));
  return paged(rows.map((row) => byId.get(row.id)).filter((item): item is NonNullable<typeof item> => Boolean(item)), total, query);
}

export async function searchAuditEntries(database: Database, query: AdminListQuery) {
  const shopId = env().SHOP_ID;
  const filter = and(eq(auditEntries.shopId, shopId), query.q ? or(like(auditEntries.actor, contains(query.q)), like(auditEntries.action, contains(query.q)), like(auditEntries.entityType, contains(query.q)), like(auditEntries.entityId, contains(query.q)), like(auditEntries.detailsJson, contains(query.q))) : undefined);
  const [{ total }] = await database.select({ total: count() }).from(auditEntries).where(filter);
  const items = await database.select().from(auditEntries).where(filter).orderBy(desc(auditEntries.createdAt)).limit(query.pageSize).offset(query.offset);
  return paged(items, total, query);
}
