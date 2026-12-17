import type { Database } from "@/db/client";
import { countAdminTriageOrders } from "./admin-order-actions";
import { assertAdminActionContext, type AdminActionContext } from "./admin-action-context";
import { countUnreadNotifications } from "./notifications";

export async function getAdminNavigationSummary(database: Database, context: AdminActionContext, permissions: { dashboard: boolean; notifications: boolean; orders?: boolean }) {
  assertAdminActionContext(context);
  const [triageCount, unreadRows] = await Promise.all([
    permissions.dashboard ? countAdminTriageOrders(database, context) : Promise.resolve(0),
    permissions.notifications ? countUnreadNotifications(database, context.actor.id, permissions.orders ?? false) : Promise.resolve(0),
  ]);
  return {
    triageCount,
    unreadCount: permissions.notifications ? unreadRows : 0,
  };
}
