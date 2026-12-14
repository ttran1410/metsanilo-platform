import { getAdminOrderCommands } from "@/domain/admin-order-actions";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.read",
    parse: async (request) => parseAdminListQuery(request).q,
    run: async (query, { database, context }) => getAdminOrderCommands(database, {
      actor: context.actor,
      shop: { id: context.shop.shopId },
    }, query),
  });
}
