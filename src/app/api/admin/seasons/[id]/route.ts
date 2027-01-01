import { executeAdminRoute, parseJson } from "../../module";
import { hasUserPermission } from "@/domain/access";
import {
  archiveAdminSharedSeason,
  deleteAdminSharedSeason,
  getAdminSharedSeason,
  setAdminSharedSeasonStatus,
  updateAdminSharedSeason,
} from "@/domain/admin-season-actions";
import { loadedFromQuery, parseWith, sharedSeasonCommandSchema } from "../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/**
 * Season detail with its products' harvest windows; order metrics only for staff who can read orders, and what
 * blocks closing or deleting a window (`usage`) only for them and for staff who can change seasons. How many people wait
 * for any new day (`peopleWaiting`) only for staff who can read the waiting list.
 */
export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => (await params).id,
    run: async (seasonId, { database, context: { actor, shop } }) => {
      const includeOrderMetrics = await hasUserPermission(database, actor, "orders.read");
      const includeUsage = includeOrderMetrics || await hasUserPermission(database, actor, "catalog.product.write");
      const includeWaiting = await hasUserPermission(database, actor, "waiting_list.read");
      return getAdminSharedSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, { includeOrderMetrics, includeUsage, includeWaiting });
    },
  });
}

/** `action`: "update" (names, notes, dates, and `harvests` that move with them), "status" (with `harvests` that start with an activated season), or "archive". Every command needs `expectedVersion`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => parseWith(sharedSeasonCommandSchema, await parseJson<unknown>(incoming)),
    run: async (command, { database, context: { actor, shop } }) => {
      const { id } = await params;
      const context = { actor, shop: { id: shop.shopId } };
      if (command.action === "status") return setAdminSharedSeasonStatus(database, context, id, command);
      if (command.action === "archive") return archiveAdminSharedSeason(database, context, id, command);
      return updateAdminSharedSeason(database, context, id, command);
    },
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => ({ id: (await params).id, ...loadedFromQuery(incoming) }),
    run: async ({ id, ...loaded }, { database, context: { actor, shop } }) => {
      await deleteAdminSharedSeason(database, { actor, shop: { id: shop.shopId } }, id, loaded);
      return { deleted: true };
    },
  });
}
