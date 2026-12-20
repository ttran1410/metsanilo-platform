import { executeAdminRoute, parseJson } from "../../../../module";
import { archiveAdminSeasonMember, deleteAdminSeasonMember, updateAdminSeasonMember } from "@/domain/admin-season-actions";
import { expectedVersionFromQuery, parseWith, seasonMemberCommandSchema } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string; productId: string }> };

/** `action`: "update" (window, status, target, notes) or "archive". Both need `expectedVersion`. */
export async function PATCH(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => parseWith(seasonMemberCommandSchema, await parseJson<unknown>(incoming)),
    run: async (command, { database, context: { actor, shop } }) => {
      const { id, productId } = await params;
      const context = { actor, shop: { id: shop.shopId } };
      if (command.action === "archive") return archiveAdminSeasonMember(database, context, id, productId, command);
      return updateAdminSeasonMember(database, context, id, productId, command);
    },
  });
}

/** Removes an unused product window from the season permanently. */
export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => ({ ...(await params), expectedVersion: expectedVersionFromQuery(incoming) }),
    run: async ({ id, productId, expectedVersion }, { database, context: { actor, shop } }) => {
      await deleteAdminSeasonMember(database, { actor, shop: { id: shop.shopId } }, id, productId, { expectedVersion });
      return { deleted: true };
    },
  });
}
