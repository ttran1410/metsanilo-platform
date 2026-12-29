import { hasUserPermission } from "@/domain/access";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["orders.read", "notifications.read", "reviews.read", "customers.identity.resolve"],
    parse: async () => undefined,
    run: async (_input, { database, context }) => {
      const [notifications, orders, reviews, readsCustomers, resolvesIdentity] = await Promise.all([
        hasUserPermission(database, context.actor, "notifications.read"),
        hasUserPermission(database, context.actor, "orders.read"),
        hasUserPermission(database, context.actor, "reviews.read"),
        hasUserPermission(database, context.actor, "customers.read"),
        hasUserPermission(database, context.actor, "customers.identity.resolve"),
      ]);
      return getAdminNavigationSummary(database, { actor: context.actor, shop: { id: context.shop.shopId } }, { orders, notifications, reviews, duplicates: readsCustomers && resolvesIdentity });
    },
  });
}

