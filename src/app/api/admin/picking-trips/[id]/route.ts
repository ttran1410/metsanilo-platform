import { cancelPickingTrip, changePickingTrip, changePickingTripPrices, getPickingTrip } from "@/domain/picking-trips";
import { executeAdminRoute, parseJson } from "../../module";
import { changeTripCommand, parseWith } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "picking.read",
    parse: async () => (await params).id,
    run: async (id, { database, context: { actor, shop } }) => getPickingTrip(database, { actor, shop: { id: shop.shopId } }, id),
  });
}

/** One change at a time: the day, time, place and places (`change`), the `prices`, or `cancel`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    parse: async (incoming) => ({ id: (await params).id, change: parseWith(changeTripCommand, await parseJson<unknown>(incoming)) }),
    run: async ({ id, change }, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      if (change.action === "prices") return changePickingTripPrices(database, context, id, change);
      if (change.action === "cancel") return cancelPickingTrip(database, context, id, change);
      return changePickingTrip(database, context, id, change);
    },
  });
}
