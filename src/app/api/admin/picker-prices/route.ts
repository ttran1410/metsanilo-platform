import { listPickerPrices } from "@/domain/picker-prices";
import { executeAdminRoute } from "../module";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.read",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => listPickerPrices(database, { actor, shop: { id: shop.shopId } }),
  });
}
