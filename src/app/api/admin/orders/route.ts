import { parseAdminListQuery } from "@/lib/admin-list-query";
import { hasAdminOrdersListQuery, parseAdminOrdersFilters, parseAdminOrdersSort } from "@/lib/admin-orders-query";
import { getAdminOrders } from "@/domain/admin-order-actions";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.read",
    run: async (_input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      if (hasAdminOrdersListQuery(request)) {
        return getAdminOrders(database, actionContext, {
          list: parseAdminListQuery(request),
          sort: parseAdminOrdersSort(request),
          filters: parseAdminOrdersFilters(request),
        });
      }
      return getAdminOrders(database, actionContext);
    },
  });
}

