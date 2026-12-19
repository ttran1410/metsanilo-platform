import { listUserPermissions } from "@/domain/access";
import { getDashboard } from "@/domain/dashboard";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "dashboard.read",
    parse: async () => undefined,
    run: async (_input, { database, context }) => {
      const permissions = await listUserPermissions(database, context.actor);
      return getDashboard(database, {
        actorId: context.actor.id,
        canReadNotifications: permissions.includes("notifications.read"),
        canReadOrders: permissions.includes("orders.read"),
        canReadPayments: permissions.includes("orders.payment.read") || permissions.includes("orders.payment.write"),
        canReadSales: permissions.includes("reports.sales.read"),
      });
    },
  });
}

