import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { notifications } from "@/db/schema";
import { countAdminTriageOrders } from "./admin-order-actions";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";

export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { dashboard: boolean; notifications: boolean }) {
  assertAdminActionContext(context);
  const [triageCount, unreadRows] = await Promise.all([
    permissions.dashboard ? countAdminTriageOrders(database, context) : Promise.resolve(0),
    permissions.notifications ? database.select({ count: sql<number>`count(*)` }).from(notifications).where(and(eq(notifications.shopId, context.shop.id), sql`${notifications.readAt} IS NULL`)) : Promise.resolve([{ count: 0 }]),
  ]);
  return {
    triageCount,
    unreadCount: permissions.notifications ? Number(unreadRows[0]?.count ?? 0) : 0,
  };
}
