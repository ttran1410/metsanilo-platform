import type { Database } from "@/db/client";
import { countAdminTriageOrders } from "./admin-order-actions";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { countUnreadNotifications } from "./notifications";

/** Header badges: the triage count follows `orders.read` and the unread count follows `notifications.read` (#604 B5). */
export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { orders: boolean; notifications: boolean }) {
  assertAdminActionContext(context);
  const [triageCount, unreadRows] = await Promise.all([
    permissions.orders ? countAdminTriageOrders(database, context) : Promise.resolve(0),
    permissions.notifications ? countUnreadNotifications(database, context.actor.id, permissions.orders) : Promise.resolve(0),
  ]);
  return {
    triageCount,
    unreadCount: permissions.notifications ? unreadRows : 0,
  };
}
