import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../module";
import { hasUserPermission } from "@/domain/access";
import { createAdminSeason, listAdminSeasons } from "@/domain/admin-season-actions";
import { parseWith, seasonDateSchema, seasonStatusSchema } from "../../../seasons/schema";

export const runtime = "nodejs";

const createSeasonSchema = z.object({
  // A missing season is the domain's SEASON_REQUIRED, not a generic validation error.
  sharedSeasonId: z.string().min(1).optional().nullable(),
  nameFi: z.string().min(2).max(120),
  nameEn: z.string().min(2).max(120),
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  status: seasonStatusSchema.optional(),
  targetVolumeMl: z.number().int().positive().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

/** The product's harvests with their seasons; `usage` only for staff who can change them or read orders, its order count only for the latter. `peopleWaiting` only for staff who can read the waiting list. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => (await context.params).id,
    run: async (productId, { database, context: { actor, shop } }) => {
      const includeOrderMetrics = await hasUserPermission(database, actor, "orders.read");
      const includeUsage = includeOrderMetrics || await hasUserPermission(database, actor, "catalog.product.write");
      const includeWaiting = await hasUserPermission(database, actor, "waiting_list.read");
      return listAdminSeasons(database, { actor, shop: { id: shop.shopId } }, productId, { includeUsage, includeOrderMetrics, includeWaiting });
    },
  });
}

/** Adds the product to an existing season. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => parseWith(createSeasonSchema, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) =>
      createAdminSeason(database, { actor, shop: { id: shop.shopId } }, { ...input, productId: (await context.params).id }),
  });
}
