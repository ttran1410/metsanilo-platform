import { z } from "zod";
import { executeAdminRoute } from "../../../module";
import { previewAdminSeasonReconciliation } from "@/domain/admin-season-actions";
import { RECONCILIATION_GROUPS } from "@/domain/season-reconciliation";
import { parseWith } from "../../schema";

export const runtime = "nodejs";

const previewSchema = z.object({
  group: z.enum(RECONCILIATION_GROUPS).default("SUGGESTED"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Orders whose season link needs a review (`?group=`, `?page=`), with the harvests each may be linked to. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.season_link",
    parse: async (incoming) => parseWith(previewSchema, Object.fromEntries(new URL(incoming.url).searchParams)),
    run: async (input, { database, context: { actor, shop } }) => previewAdminSeasonReconciliation(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
