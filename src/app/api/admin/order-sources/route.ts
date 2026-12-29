import type { z } from "zod";
import { createAdminOrderSource, deleteAdminOrderSource, listAdminOrderSources, updateAdminOrderSource } from "@/domain/admin-order-source-actions";
import { DomainError, fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "@/app/api/admin/module";
import { orderSourceInput, orderSourceUpdate } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    // Order screens need the shop's source list as reference data, not only Settings (#604 B1).
    permissions: ["orders.read", "settings.sources.read"],
    parse: async () => undefined,
    run: async (_, { database, context }) => listAdminOrderSources(database, { actor: context.actor, shop: { id: context.shop.shopId } }),
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.sources.manage",
    status: 201,
    parse: async (incoming) => {
      const parsed = orderSourceInput.safeParse(await parseJson(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid order source");
      return parsed.data;
    },
    run: async (value, { database, context }) => createAdminOrderSource(database, { actor: context.actor, shop: { id: context.shop.shopId } }, value),
  });
}

export async function PATCH(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.sources.manage",
    parse: async (incoming) => {
      const body = (await parseJson(incoming)) as { id?: string } & z.infer<typeof orderSourceUpdate>;
      if (!body.id) throw new DomainError("VALIDATION_ERROR", "Source id is required", 422);
      const parsed = orderSourceUpdate.safeParse(body);
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid order source");
      const { expectedUpdatedAt, ...values } = parsed.data;
      return { id: body.id, values, expectedUpdatedAt };
    },
    run: async ({ id, values, expectedUpdatedAt }, { database, context }) => updateAdminOrderSource(database, { actor: context.actor, shop: { id: context.shop.shopId } }, id, values, expectedUpdatedAt),
  });
}

export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.sources.manage",
    parse: async (incoming) => {
      const id = new URL(incoming.url).searchParams.get("id");
      if (!id) throw new DomainError("VALIDATION_ERROR", "Source id is required", 422);
      return id;
    },
    run: async (id, { database, context }) => deleteAdminOrderSource(database, { actor: context.actor, shop: { id: context.shop.shopId } }, id),
  });
}

