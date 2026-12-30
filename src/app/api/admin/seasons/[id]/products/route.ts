import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";
import { assignAdminProductsToSeason, getAdminSharedSeason } from "@/domain/admin-season-actions";
import { assignProductsSchema, parseWith } from "../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** The season's product harvest windows; order metrics stay on the season detail. */
export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => (await params).id,
    run: async (seasonId, { database, context: { actor, shop } }) =>
      (await getAdminSharedSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, { includeOrderMetrics: false })).assignments,
  });
}

/** Adds `items`, one or more products with their own harvest windows and litres, to the season: all of them or none. */
export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => parseWith(assignProductsSchema, await parseJson<unknown>(incoming)),
    authorize: async ({ items }, { context }) => {
      if (items.some(({ litres }) => litres)) await assertAdminPermission(context, "availability.write");
    },
    run: async ({ items }, { database, context: { actor, shop } }) =>
      assignAdminProductsToSeason(database, { actor, shop: { id: shop.shopId } }, (await params).id, items),
  });
}
