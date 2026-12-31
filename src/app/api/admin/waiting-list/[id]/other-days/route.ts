import { otherWaitingDays } from "@/domain/waiting-list";
import { executeAdminRoute } from "../../../module";

export const runtime = "nodejs";

/** The days in the next two weeks with enough litres for this wish, for "Offer another day". */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "waiting_list.read",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => otherWaitingDays(database, { actor, shop: { id: shop.shopId } }, id),
  });
}
