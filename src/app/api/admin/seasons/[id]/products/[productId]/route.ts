import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../../module";
import { archiveAdminSeasonMember, deleteAdminSeasonMember, sellAdminHarvestAgain, updateAdminSeasonMember } from "@/domain/admin-season-actions";
import { assignmentIdFromQuery, loadedFromQuery, parseSeasonMemberPatch } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; productId: string }> };

/**
 * `action`: "update" (window, status, target, notes), "archive", or "sell_again" (new days with litres, #1248, which also
 * needs `availability.write`). All need `assignmentId` and `expectedVersion`.
 */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => parseSeasonMemberPatch(await parseJson<unknown>(incoming)),
    authorize: async (command, { context }) => {
      if (command.action === "sell_again") await assertAdminPermission(context, "availability.write");
    },
    run: async (command, { database, context: { actor, shop } }) => {
      const { id, productId } = await params;
      const context = { actor, shop: { id: shop.shopId } };
      if (command.action === "sell_again") return sellAdminHarvestAgain(database, context, id, productId, command);
      if (command.action === "archive") return archiveAdminSeasonMember(database, context, id, productId, command);
      return updateAdminSeasonMember(database, context, id, productId, command);
    },
  });
}

/** Removes an unused product window from the season permanently. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => ({ ...(await params), assignmentId: assignmentIdFromQuery(incoming), ...loadedFromQuery(incoming) }),
    run: async ({ id, productId, assignmentId, ...loaded }, { database, context: { actor, shop } }) => {
      await deleteAdminSeasonMember(database, { actor, shop: { id: shop.shopId } }, id, productId, { assignmentId, ...loaded });
      return { deleted: true };
    },
  });
}
