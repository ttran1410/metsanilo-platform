import { hasUserPermission } from "@/domain/access";
import { getDashboard } from "@/domain/dashboard";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "dashboard.read",
    parse: async () => undefined,
    run: async (_input, { database, context }) => {
      const [canReadNotifications, canReadOrders] = await Promise.all([
        hasUserPermission(database, context.actor, "notifications.read"),
        hasUserPermission(database, context.actor, "orders.read"),
      ]);
      return getDashboard(database, {
        actorId: context.actor.id,
        canReadNotifications,
        canReadOrders,
      });
    },
  });
}

