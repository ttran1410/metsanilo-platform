import { listBerryPurchases, recordPurchaseWithoutTrip } from "@/domain/berry-purchases";
import { parseAdminListQuery } from "@/lib/admin-list-query";
import { executeAdminRoute, parseJson } from "../module";
import { parseWith, purchaseFilters, purchaseWithoutTripCommand } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async () => ({ query: parseAdminListQuery(request), filters: parseWith(purchaseFilters, Object.fromEntries(new URL(request.url).searchParams)) }),
    run: async ({ query, filters }, { database, context: { actor, shop } }) => listBerryPurchases(database, { actor, shop: { id: shop.shopId } }, query, filters),
  });
}

/** Berries without a trip. Litres on a trip go to `/api/admin/picking-trips/{id}/purchases`, which needs another permission. */
export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    status: 201,
    parse: async (incoming) => parseWith(purchaseWithoutTripCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => recordPurchaseWithoutTrip(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
