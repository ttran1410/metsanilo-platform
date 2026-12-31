import { assertAdminPermission, executeAdminRoute, parseJson } from "../module";
import { hasUserPermission } from "@/domain/access";
import { cloneAdminSharedSeason, createAdminSharedSeason, listAdminSharedSeasons } from "@/domain/admin-season-actions";
import { cloneSharedSeasonSchema, parseWith, seasonSetupSchema } from "./schema";

export const runtime = "nodejs";

/** Seasons with their product counts; target progress only for staff who can read orders. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    run: async (_input, { database, context: { actor, shop } }) => listAdminSharedSeasons(database, { actor, shop: { id: shop.shopId } }, { includeOrderMetrics: await hasUserPermission(database, actor, "orders.read") }),
  });
}

/**
 * Creates a season, from the guided setup with its berries and their litres in one transaction (#830), or with
 * `action: "clone"` copies one's configuration into a new UPCOMING season. Litres also need `availability.write`.
 */
export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => {
      const payload = await parseJson<unknown>(incoming);
      const isClone = typeof payload === "object" && payload !== null && (payload as { action?: unknown }).action === "clone";
      return isClone
        ? { kind: "clone" as const, input: parseWith(cloneSharedSeasonSchema, payload) }
        : { kind: "create" as const, input: parseWith(seasonSetupSchema, payload) };
    },
    authorize: async (command, { context }) => {
      if (command.kind === "create" && command.input.products?.some(({ litres }) => litres)) await assertAdminPermission(context, "availability.write");
    },
    run: async (command, { database, context: { actor, shop } }) => {
      const context = { actor, shop: { id: shop.shopId } };
      return command.kind === "clone"
        ? cloneAdminSharedSeason(database, context, command.input.sourceSeasonId, command.input)
        : createAdminSharedSeason(database, context, command.input);
    },
  });
}
