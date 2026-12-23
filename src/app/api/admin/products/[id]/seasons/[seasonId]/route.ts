import { executeAdminRoute, parseJson } from "../../../../module";
import { hasUserPermission } from "@/domain/access";
import { DomainError } from "@/domain/errors";
import { archiveAdminSeason, deleteAdminSeason, getAdminSeasonSummary, updateAdminSeason } from "@/domain/admin-season-actions";
import { expectedVersionFromQuery, parseWith, seasonMemberCommandSchema } from "../../../../seasons/schema";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; seasonId: string }> }
) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => context.params,
    run: async ({ id, seasonId }, { database, context: execContext }) => {
      const includeOrderMetrics = await hasUserPermission(database, execContext.actor, "orders.read");
      const summary = await getAdminSeasonSummary(database, { actor: execContext.actor, shop: { id: execContext.shop.shopId } }, seasonId, { includeOrderMetrics });
      if (summary.season.productId !== id) throw new DomainError("NOT_FOUND", "Harvest season not found", 404);
      return summary;
    },
  });
}

/** `action`: "update" (window, status, target, notes) or "archive". Both need `expectedVersion`. */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; seasonId: string }> }
) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => parseWith(seasonMemberCommandSchema, await parseJson<unknown>(incoming)),
    run: async (command, { database, context: { actor, shop } }) => {
      const { id, seasonId } = await context.params;
      const actionContext = { actor, shop: { id: shop.shopId } };
      return command.action === "archive"
        ? archiveAdminSeason(database, actionContext, seasonId, id, command)
        : updateAdminSeason(database, actionContext, seasonId, id, command);
    },
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; seasonId: string }> }
) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => ({
      ...(await context.params),
      expectedVersion: expectedVersionFromQuery(incoming),
    }),
    run: async ({ id, seasonId, expectedVersion }, { database, context: { actor, shop } }) => {
      await deleteAdminSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, id, { expectedVersion });
      return { deleted: true };
    },
  });
}

