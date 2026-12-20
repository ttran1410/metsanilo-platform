import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../module";
import { DomainError } from "@/domain/errors";
import { cloneAdminSeason, createAdminSeason, listAdminSeasons } from "@/domain/admin-season-actions";
import { seasonDateSchema, seasonStatusSchema } from "../../../seasons/schema";

export const runtime = "nodejs";

const createSeasonSchema = z.object({
  sharedSeasonId: z.string().min(1).optional().nullable(),
  nameFi: z.string().min(2).max(120),
  nameEn: z.string().min(2).max(120),
  startDate: seasonDateSchema,
  endDate: seasonDateSchema,
  status: seasonStatusSchema.optional(),
  targetVolumeMl: z.number().int().positive().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

const cloneSeasonSchema = z.object({
  action: z.literal("clone"),
  sourceSeasonId: z.string().min(1),
  nameFi: z.string().min(2).max(120).optional(),
  nameEn: z.string().min(2).max(120).optional(),
  startDate: seasonDateSchema.optional(),
  endDate: seasonDateSchema.optional(),
  status: seasonStatusSchema.optional(),
  targetVolumeMl: z.number().int().positive().optional().nullable(),
  notes: z.string().max(2000).optional().nullable(),
});

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => (await context.params).id,
    run: async (productId, { database, context: execContext }) =>
      listAdminSeasons(database, { actor: execContext.actor, shop: { id: execContext.shop.shopId } }, productId),
  });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => parseJson<unknown>(incoming),
    run: async (payload, { database, context: { actor, shop } }) => {
      const { id } = await context.params;
      const clone = cloneSeasonSchema.safeParse(payload);
      if (clone.success) return cloneAdminSeason(database, { actor, shop: { id: shop.shopId } }, clone.data.sourceSeasonId, clone.data, id);
      const parsed = createSeasonSchema.safeParse(payload);
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid season inputs", 422);
      return createAdminSeason(database, { actor, shop: { id: shop.shopId } }, { ...parsed.data, productId: id });
    },
  });
}

