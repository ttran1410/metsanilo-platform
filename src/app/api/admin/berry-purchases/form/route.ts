import { getPurchaseForm } from "@/domain/berry-purchases";
import { executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** The team, the berries with a usual price and the days for "Buy berries without a trip". */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => getPurchaseForm(database, { actor, shop: { id: shop.shopId } }),
  });
}
