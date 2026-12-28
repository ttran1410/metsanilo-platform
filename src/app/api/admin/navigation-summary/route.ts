import { hasUserPermission } from "@/domain/access";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["orders.read", "notifications.read", "reviews.read"],
    parse: async () => undefined,
    run: async (_input, { database, context }) => {
      const [notifications, orders, reviews] = await Promise.all([
        hasUserPermission(database, context.actor, "notifications.read"),
        hasUserPermission(database, context.actor, "orders.read"),
        hasUserPermission(database, context.actor, "reviews.read"),
      ]);
      return getAdminNavigationSummary(database, { actor: context.actor, shop: { id: context.shop.shopId } }, { orders, notifications, reviews });
    },
  });
}

