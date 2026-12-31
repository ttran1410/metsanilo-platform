import { and, count, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { orders, reviews } from "@/db/schema";
import { canReadOrderPayments, countAdminTriageOrders } from "./admin-order-actions";
import { inProductView } from "./admin-search";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { countPurchasesToPay } from "./berry-purchases";
import { countUnknownQuestions } from "./chat/staff-answers";
import { findDuplicateCustomers } from "./customer-duplicates";
import { countCustomersEndingSoon } from "./customers";
import { countNeedingReply } from "./inbox/views";
import { countUnreadNotifications } from "./notifications";
import { orderOwedSql } from "./order-payment-summary";
import { TRIAGE_CLOSED_STATUSES } from "./order-triage";
import { countPickersToDecide } from "./pickers";
import { listManagerProducts } from "./products";
import { shopToday } from "./shop-time";
import { countWaitingToContact } from "./waiting-list";

/** Work waiting in Orders. Today's number leaves out finished orders, so it reaches zero when the day is done (#944). */
async function countWaitingOrders(database: Database, context: AdminActionContext) {
  const [today, canReadPayments] = await Promise.all([
    shopToday(database, context.shop.id),
    canReadOrderPayments(database, context),
  ]);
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
export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { orders: boolean; notifications: boolean; reviews: boolean; duplicates: boolean; endingCustomers: boolean; products: boolean; pickers: boolean; purchases: boolean; waitingList: boolean; inbox: boolean; /** May teach the website chat. */ botAnswers?: boolean }) {
  assertAdminActionContext(context);
  const [triageCount, unreadCount, waitingOrders, pendingReviews, duplicates, endingCustomerCount, products, pickersToDecideCount, purchasesToPayCount, waitingListToContactCount, inboxCount, unknownQuestionCount] = await Promise.all([
    permissions.orders ? countAdminTriageOrders(database, context) : 0,
    permissions.notifications ? countUnreadNotifications(database, context.actor.id, permissions.orders, { canReadPickers: permissions.pickers, canReadWaitingList: permissions.waitingList, canReadInbox: permissions.inbox }) : 0,
    permissions.orders ? countWaitingOrders(database, context) : undefined,
    permissions.reviews ? countPendingReviews(database, context) : undefined,
    permissions.duplicates ? findDuplicateCustomers(database, context.shop.id) : undefined,
    permissions.endingCustomers ? countCustomersEndingSoon(database) : undefined,
    permissions.products ? listManagerProducts(database, undefined, context.shop.id) : undefined,
    permissions.pickers ? countPickersToDecide(database, context.shop.id) : undefined,
    permissions.purchases ? countPurchasesToPay(database, context.shop.id) : undefined,
    // The shortcut is under Orders.
    permissions.orders && permissions.waitingList ? countWaitingToContact(database, context.shop.id) : undefined,
    permissions.inbox ? countNeedingReply(database, context) : undefined,
    permissions.inbox && permissions.botAnswers ? countUnknownQuestions(database, context.shop.id) : undefined,
  ]);
  return { triageCount, unreadCount, ...waitingOrders, ...pendingReviews, ...(duplicates && { duplicateCustomerCount: duplicates.size }), ...(endingCustomerCount !== undefined && { endingCustomerCount }), ...(products && { productsNeedingWorkCount: products.filter(inProductView.needs_work).length }), ...(pickersToDecideCount !== undefined && { pickersToDecideCount }), ...(purchasesToPayCount !== undefined && { purchasesToPayCount }), ...(waitingListToContactCount !== undefined && { waitingListToContactCount }), ...(inboxCount !== undefined && { inboxCount }), ...(unknownQuestionCount !== undefined && { unknownQuestionCount }) };
}
