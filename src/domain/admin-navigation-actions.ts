import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { notifications } from "@/db/schema";
import { getOrderTriageReasons } from "./order-triage";
import { listManagerOrdersWithPaymentSummary } from "./orders";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { dashboard: boolean; notifications: boolean }) {
  assertAdminActionContext(context);
  const [orderRows, unreadRows] = await Promise.all([
    permissions.dashboard ? listManagerOrdersWithPaymentSummary(database) : Promise.resolve([]),
    permissions.notifications ? database.select({ count: sql<number>`count(*)` }).from(notifications).where(and(eq(notifications.shopId, context.shop.id), sql`${notifications.readAt} IS NULL`)) : Promise.resolve([{ count: 0 }]),
  ]);
  return {
    triageCount: permissions.dashboard ? orderRows.filter((order) => !order.archived && getOrderTriageReasons(order).length > 0).length : 0,
    unreadCount: permissions.notifications ? Number(unreadRows[0]?.count ?? 0) : 0,
  };
}
