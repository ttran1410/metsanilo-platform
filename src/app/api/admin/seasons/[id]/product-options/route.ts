import { executeAdminRoute } from "../../../module";
import { hasUserPermission } from "@/domain/access";
import { listAdminSeasonProductOptions } from "@/domain/admin-season-actions";

export const runtime = "nodejs";

/** The products that can still join the season, with the harvests whose days they cannot use, and for staff who plan litres the days with litres already owed. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async () => (await params).id,
    run: async (seasonId, { database, context: { actor, shop } }) => listAdminSeasonProductOptions(database, { actor, shop: { id: shop.shopId } }, seasonId, { includeLitres: await hasUserPermission(database, actor, "availability.write") }),
  });
}
