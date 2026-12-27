import { executeAdminRoute } from "../../../module";
import { countAdminOrdersToReview } from "@/domain/admin-season-actions";

export const runtime = "nodejs";

/** How many orders wait in Review orders. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.season_link",
    run: async (_input, { database, context: { actor, shop } }) => countAdminOrdersToReview(database, { actor, shop: { id: shop.shopId } }),
  });
}
