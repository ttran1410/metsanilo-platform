import { recordTripAnswerByPhone } from "@/domain/picking-trips";
import { executeAdminRoute, parseJson } from "../../../../module";
import { parseWith, tripAnswerCommand } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; pickerId: string }> };

/** A yes or a no that somebody said on the phone. */
export async function PUT(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "picking.write",
    parse: async (incoming) => ({ ...(await params), input: parseWith(tripAnswerCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, pickerId, input }, { database, context: { actor, shop } }) => recordTripAnswerByPhone(database, { actor, shop: { id: shop.shopId } }, id, pickerId, input),
  });
}
