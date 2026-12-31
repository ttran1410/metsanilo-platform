import { createPickingTrip, listPickingTrips } from "@/domain/picking-trips";
import { executeAdminRoute, parseJson } from "../module";
import { createTripCommand, parseWith } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.read",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => listPickingTrips(database, { actor, shop: { id: shop.shopId } }),
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "pickers.manage",
    status: 201,
    parse: async (incoming) => parseWith(createTripCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => createPickingTrip(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
