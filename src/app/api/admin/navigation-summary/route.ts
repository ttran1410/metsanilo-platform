import { hasUserPermission } from "@/domain/access";
import { getAdminNavigationSummary } from "@/domain/admin-navigation-actions";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["orders.read", "notifications.read", "reviews.read", "customers.identity.resolve", "customers.retention.manage", "catalog.product.read", "pickers.read", "picking.pay", "waiting_list.read", "inbox.read"],
    parse: async () => undefined,
    run: async (_input, { database, context }) => {
      const [notifications, orders, reviews, readsCustomers, resolvesIdentity, keepsData, products, pickers, purchases, waitingList, inbox, botAnswers] = await Promise.all([
        hasUserPermission(database, context.actor, "notifications.read"),
        hasUserPermission(database, context.actor, "orders.read"),
        hasUserPermission(database, context.actor, "reviews.read"),
        hasUserPermission(database, context.actor, "customers.read"),
        hasUserPermission(database, context.actor, "customers.identity.resolve"),
        hasUserPermission(database, context.actor, "customers.retention.manage"),
        hasUserPermission(database, context.actor, "catalog.product.read"),
        hasUserPermission(database, context.actor, "pickers.read"),
        hasUserPermission(database, context.actor, "picking.pay"),
        hasUserPermission(database, context.actor, "waiting_list.read"),
        hasUserPermission(database, context.actor, "inbox.read"),
        hasUserPermission(database, context.actor, "inbox.manage"),
      ]);
      return getAdminNavigationSummary(database, { actor: context.actor, shop: { id: context.shop.shopId } }, { orders, notifications, reviews, duplicates: readsCustomers && resolvesIdentity, endingCustomers: readsCustomers && keepsData, products, pickers, purchases, waitingList, inbox, botAnswers });
    },
  });
}
