import { and, count, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orders, reviews } from "@/db/schema";
import { todayInTimezone } from "@/lib/format";
import { canReadOrderPayments, countAdminTriageOrders } from "./admin-order-actions";
import { inProductView } from "./admin-search";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { findDuplicateCustomers } from "./customer-duplicates";
import { countUnreadNotifications } from "./notifications";
import { orderOwedSql } from "./order-payment-summary";
import { TRIAGE_CLOSED_STATUSES } from "./order-triage";
import { listManagerProducts } from "./products";

/** Work waiting in Orders. Today's number leaves out finished orders, so it reaches zero when the day is done (#944). */
async function countWaitingOrders(database: Database, context: AdminActionContext) {
  const [shop, canReadPayments] = await Promise.all([
    database.query.shops.findFirst({ where: (table, { eq }) => eq(table.id, context.shop.id), columns: { timezone: true } }),
    canReadOrderPayments(database, context),
  ]);
  const today = todayInTimezone(shop?.timezone ?? "Europe/Helsinki");
  const closed = sql.join(TRIAGE_CLOSED_STATUSES.map((status) => sql`${status}`), sql`, `);
  const [row] = await database.select({
    ordersTodayCount: sql<number>`count(case when ${orders.fulfillmentDate} = ${today} and ${orders.status} not in (${closed}) then 1 end)`.mapWith(Number),
    toConfirmCount: sql<number>`count(case when ${orders.status} = 'NEW' then 1 end)`.mapWith(Number),
    ...(canReadPayments && { unpaidCount: sql<number>`count(case when ${orderOwedSql} then 1 end)`.mapWith(Number) }),
  }).from(orders).where(and(eq(orders.shopId, context.shop.id), eq(orders.archived, false)));
  return row;
}

async function countPendingReviews(database: Database, context: AdminActionContext) {
  const [row] = await database.select({ pendingReviewCount: count() }).from(reviews)
    .where(and(eq(reviews.shopId, context.shop.id), inArray(reviews.status, ["PENDING", "PENDING_CONFIRMATION"])));
  return row;
}

/**
 * Counts for the menu and the header. The triage count follows `orders.read` and the unread count `notifications.read` (#604 B5).
 * The menu's counts are left out when the person may not read them.
 */
export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { orders: boolean; notifications: boolean; reviews: boolean; duplicates: boolean; products: boolean }) {
  assertAdminActionContext(context);
  const [triageCount, unreadCount, waitingOrders, pendingReviews, duplicates, products] = await Promise.all([
    permissions.orders ? countAdminTriageOrders(database, context) : 0,
    permissions.notifications ? countUnreadNotifications(database, context.actor.id, permissions.orders) : 0,
    permissions.orders ? countWaitingOrders(database, context) : undefined,
    permissions.reviews ? countPendingReviews(database, context) : undefined,
    permissions.duplicates ? findDuplicateCustomers(database, context.shop.id) : undefined,
    permissions.products ? listManagerProducts(database, undefined, context.shop.id) : undefined,
  ]);
  return { triageCount, unreadCount, ...waitingOrders, ...pendingReviews, ...(duplicates && { duplicateCustomerCount: duplicates.size }), ...(products && { productsNeedingWorkCount: products.filter(inProductView.needs_work).length }) };
}
