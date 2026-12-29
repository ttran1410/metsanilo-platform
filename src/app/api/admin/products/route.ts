import { z } from "zod";
import { createAdminProduct, getAdminProducts, listAdminProducts, moveAdminProduct } from "@/domain/admin-products-actions";
import { PRODUCT_STATUS_FILTERS, PRODUCT_VIEWS, type ProductStatusFilter } from "@/domain/admin-search";
import { DomainError, fromZodError } from "@/domain/errors";
import { hasListQuery, parseAdminListQuery } from "@/lib/admin-list-query";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../module";

export const runtime = "nodejs";
const product = z.object({
  code: z.string().optional(), slug: z.string().optional(), nameFi: z.string(), nameEn: z.string(), descriptionFi: z.string().default(""), descriptionEn: z.string().default(""),
  availableFrom: z.string().optional(), availableThrough: z.string().optional(), active: z.boolean().default(true), showOnHomepage: z.boolean().default(true), showOnReserve: z.boolean().default(true),
  packages: z.array(z.object({ labelFi: z.string(), labelEn: z.string(), volumeMl: z.number().int(), priceCents: z.number().int(), active: z.boolean().default(true), sortOrder: z.number().int().optional(), isDefault: z.boolean().optional() })).min(1),
});
const listFilters = z.object({ view: z.enum(PRODUCT_VIEWS).optional(), seasonId: z.string().min(1).max(100).optional() });
const productMoveCommandSchema = z.object({
  action: z.literal("move"),
  productId: z.string().min(1),
  direction: z.enum(["up", "down"]),
}).strict();

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    run: async (_input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const filters = listFilters.safeParse(params);
      if (!filters.success) throw fromZodError(filters.error, "Invalid product list filter");
      if (!hasListQuery(request) && !filters.data.view && !filters.data.seasonId) return listAdminProducts(database, actionContext);
      const { status } = params;
      return getAdminProducts(database, actionContext, parseAdminListQuery(request), { ...filters.data, status: status && Object.hasOwn(PRODUCT_STATUS_FILTERS, status) ? status as ProductStatusFilter : undefined });
    },
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    status: 201,
    parse: async (incoming) => {
      const parsed = product.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid product command");
      return parsed.data;
    },
    // The one-step create also sets package prices, so it needs package write too (#604 B7).
    authorize: async (_input, { context }) => assertAdminPermission(context, "catalog.package.write"),
    run: async (input, { database, context }) => createAdminProduct(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}

export async function PATCH(request: Request) {
  return executeAdminRoute(request, {
    permission: "catalog.product.write",
    parse: async (incoming) => {
      const parsed = productMoveCommandSchema.safeParse(await parseJson<unknown>(incoming));
      if (parsed.success) return parsed.data;
      throw new DomainError("VALIDATION_ERROR", "Invalid product command", 422);
    },
    run: async ({ productId, direction }, { database, context }) => moveAdminProduct(database, { actor: context.actor, shop: { id: context.shop.shopId } }, productId, direction),
  });
}

