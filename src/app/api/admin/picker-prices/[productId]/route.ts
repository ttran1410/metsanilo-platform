import { savePickerPrice } from "@/domain/picker-prices";
import { executeAdminRoute, parseJson } from "../../module";
import { parseWith, savePickerPriceCommand } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ productId: string }> };

/** The usual prices of one berry. */
export async function PUT(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ productId: (await params).productId, input: parseWith(savePickerPriceCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ productId, input }, { database, context: { actor, shop } }) => savePickerPrice(database, { actor, shop: { id: shop.shopId } }, productId, input),
  });
}
