import { cancelPurchase, getBerryPurchase, payPurchase } from "@/domain/berry-purchases";
import { executeAdminRoute, parseJson } from "../../module";
import { changePurchaseCommand, parseWith } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => getBerryPurchase(database, { actor, shop: { id: shop.shopId } }, id),
  });
}

/** `pay` marks it as paid, `cancel` takes a wrong record out of every sum. There is no way to change or delete one. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changePurchaseCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      return change.action === "pay" ? payPurchase(database, context, id, change) : cancelPurchase(database, context, id, change);
    },
  });
}
