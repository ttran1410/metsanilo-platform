import { deleteAdminOrderSource, updateAdminOrderSource } from "@/domain/admin-order-source-actions";
import { DomainError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { orderSourceInput } from "../schema";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return executeAdminRoute(request, {
    permission: "settings.sources.manage",
    parse: async (incoming) => {
      if (!id) throw new DomainError("VALIDATION_ERROR", "Source id is required", 422);
      const parsed = orderSourceInput.partial().safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid order source", 422);
      return { id, values: parsed.data };
    },
    run: async ({ id: sourceId, values }, { database, context }) => updateAdminOrderSource(database, { actor: context.actor, shop: { id: context.shop.shopId } }, sourceId, values),
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return executeAdminRoute(request, {
    permission: "settings.sources.manage",
    parse: async () => {
      if (!id) throw new DomainError("VALIDATION_ERROR", "Source id is required", 422);
      return id;
    },
    run: async (sourceId, { database, context }) => deleteAdminOrderSource(database, { actor: context.actor, shop: { id: context.shop.shopId } }, sourceId),
  });
}
