import { executeAdminRoute, parseJson } from "../../../module";
import { assignAdminProductToSeason, getAdminSharedSeason } from "@/domain/admin-season-actions";
import { assignProductSchema, parseWith } from "../../schema";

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

/** Adds a product to the season with its own harvest window. */
export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => parseWith(assignProductSchema, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) =>
      assignAdminProductToSeason(database, { actor, shop: { id: shop.shopId } }, (await params).id, input),
  });
}
