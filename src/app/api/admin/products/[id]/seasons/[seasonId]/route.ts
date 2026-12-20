import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../../module";
import { hasUserPermission } from "@/domain/access";
import { DomainError } from "@/domain/errors";
import { deleteAdminSeason, extendAdminSeason, getAdminSeasonSummary, updateAdminSeason } from "@/domain/admin-season-actions";
import { expectedVersionFromQuery, expectedVersionSchema, seasonDateSchema, seasonStatusSchema } from "../../../../seasons/schema";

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

const updateSeasonSchema = z.object({
  action: z.enum(["update", "extend"]).optional().default("update"),
  nameFi: z.string().min(2).max(120).optional(),
  nameEn: z.string().min(2).max(120).optional(),
  startDate: seasonDateSchema.optional(),
  endDate: seasonDateSchema.optional(),
  status: seasonStatusSchema.optional(),
  additionalDays: z.number().min(1).max(90).optional(),
  targetVolumeMl: z.number().int().positive().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
  expectedVersion: expectedVersionSchema.optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; seasonId: string }> }
) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => {
      const parsed = updateSeasonSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid season update payload", 422);
      return parsed.data;
    },
    run: async (input, { database, context: { actor, shop } }) => {
      const { id, seasonId } = await context.params;
      return input.action === "extend"
        ? extendAdminSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, id, input.additionalDays ?? 7)
        : updateAdminSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, id, {
            nameFi: input.nameFi,
            nameEn: input.nameEn,
            startDate: input.startDate,
            endDate: input.endDate,
            status: input.status,
            targetVolumeMl: input.targetVolumeMl,
            notes: input.notes,
            expectedVersion: input.expectedVersion,
          });
    },
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; seasonId: string }> }
) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    // expectedVersion is optional here until the product tracker sends it (#485).
    parse: async (incoming) => ({
      ...(await context.params),
      expectedVersion: new URL(incoming.url).searchParams.has("expectedVersion") ? expectedVersionFromQuery(incoming) : undefined,
    }),
    run: async ({ id, seasonId, expectedVersion }, { database, context: { actor, shop } }) => {
      await deleteAdminSeason(database, { actor, shop: { id: shop.shopId } }, seasonId, id, { expectedVersion });
      return { deleted: true };
    },
  });
}

