import { z } from "zod";
import { executeAdminRoute } from "../../module";
import { hasUserPermission } from "@/domain/access";
import { listAdminProductOptions } from "@/domain/admin-season-actions";
import { parseWith, seasonDateSchema } from "../schema";

export const runtime = "nodejs";

const rangeSchema = z.object({ startDate: seasonDateSchema, endDate: seasonDateSchema })
  .refine(({ startDate, endDate }) => startDate <= endDate, { path: ["endDate"], message: "The last day cannot be before the first day" });

/** For the guided setup (#830): what `[id]/product-options` gives for a season that is not saved yet, by its `startDate` and `endDate`. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => parseWith(rangeSchema, Object.fromEntries(new URL(incoming.url).searchParams)),
    run: async (range, { database, context: { actor, shop } }) => listAdminProductOptions(database, { actor, shop: { id: shop.shopId } }, range, { includeLitres: await hasUserPermission(database, actor, "availability.write") }),
  });
}
