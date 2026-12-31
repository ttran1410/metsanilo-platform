import { recordTripPurchase } from "@/domain/berry-purchases";
import { parseWith, tripPurchaseCommand } from "../../../berry-purchases/schema";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Litres of one picker on this trip. Marking them as paid at once needs `picking.pay` too. */
export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "picking.write",
    status: 201,
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(tripPurchaseCommand, await parseJson<unknown>(incoming)) }),
    authorize: async ({ input }, { context }) => { if (input.paidMethod) await assertAdminPermission(context, "picking.pay"); },
    run: async ({ id, input }, { database, context: { actor, shop } }) => recordTripPurchase(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}
