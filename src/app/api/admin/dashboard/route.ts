import { listUserPermissions } from "@/domain/access";
import { getDashboard } from "@/domain/dashboard";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "dashboard.read",
    run: async (_input, { database, context }) => {
      const permissions = await listUserPermissions(database, context.actor);
      return getDashboard(database, {
        canReadOrders: permissions.includes("orders.read"),
        canReadPayments: permissions.includes("orders.payment.read") || permissions.includes("orders.payment.write"),
        canReadWaitingList: permissions.includes("waiting_list.read"),
        inbox: permissions.includes("inbox.read") ? { context: { actor: context.actor, shop: { id: context.shop.shopId } }, canReadCustomers: permissions.includes("customers.read") } : undefined,
      });
    },
  });
}
