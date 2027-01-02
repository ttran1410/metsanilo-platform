import { z } from "zod";
import { getAdminProductDetail, archiveProduct, deleteProduct, restoreProduct, updateProduct } from "@/domain/admin-products-actions";
import { hasUserPermission } from "@/domain/access";
import { DomainError, fromZodError } from "@/domain/errors";
import { OFF_SEASON_DISPLAYS, PRODUCT_COLORS } from "@/domain/products";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";

export const runtime = "nodejs";
// A field left out keeps its value. `expected` holds the values the form loaded for the fields it changes.
const update = z.object({
  code: z.string(), slug: z.string(), nameFi: z.string(), nameEn: z.string(), descriptionFi: z.string(), descriptionEn: z.string(),
  availableFrom: z.string(), availableThrough: z.string(), active: z.boolean(), showOnHomepage: z.boolean(), showOnReserve: z.boolean(), offSeasonDisplay: z.enum(OFF_SEASON_DISPLAYS),
  color: z.enum(PRODUCT_COLORS),
}).partial();
const command = z.discriminatedUnion("action", [z.object({ action: z.literal("update"), product: update, expected: update.extend({ color: z.enum(PRODUCT_COLORS).nullable().optional() }).optional() }), z.object({ action: z.literal("active"), active: z.boolean() }), z.object({ action: z.literal("delete") })]);

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.read",
    parse: async () => (await params).id,
    run: async (productId, { database, context }) => {
      const detail = await getAdminProductDetail(database, { actor: context.actor, shop: { id: context.shop.shopId } }, productId, await hasUserPermission(database, context.actor, "waiting_list.read"));
      if (!detail) throw new DomainError("NOT_FOUND", "Product not found", 404);
      return detail;
    },
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permissions: ["catalog.product.copy", "catalog.product.write", "catalog.product.delete"],
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid product command");
      return parsed.data;
    },
    // An update needs copy or write before the product is looked up (#764); the domain then checks each field (#603).
    authorize: async (input, { database, context }) => {
      if (input.action === "update" && await hasUserPermission(database, context.actor, "catalog.product.copy")) return;
      await assertAdminPermission(context, input.action === "delete" ? "catalog.product.delete" : "catalog.product.write");
    },
    run: async (input, { database, context }) => {
      const { id } = await params;
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      if (input.action === "delete") return deleteProduct(database, actionContext, id);
      if (input.action === "active") return input.active ? restoreProduct(database, actionContext, id) : archiveProduct(database, actionContext, id);
      const [canEditCopy, canEditProduct] = await Promise.all([hasUserPermission(database, context.actor, "catalog.product.copy"), hasUserPermission(database, context.actor, "catalog.product.write")]);
      return updateProduct(database, actionContext, id, input.product, { canEditCopy, canEditProduct }, input.expected);
    },
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "catalog.product.delete",
    parse: async () => (await params).id,
    run: async (productId, { database, context }) => deleteProduct(database, { actor: context.actor, shop: { id: context.shop.shopId } }, productId),
  });
}
