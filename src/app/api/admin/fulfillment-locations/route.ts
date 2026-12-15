import type { z } from "zod";
import { createAdminFulfillmentLocation, deleteAdminFulfillmentLocation, listAdminFulfillmentLocations, updateAdminFulfillmentLocation } from "@/domain/admin-fulfillment-actions";
import { DomainError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../module";
import { fulfillmentLocationInput } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.read",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => listAdminFulfillmentLocations(database, { actor, shop: { id: shop.shopId } }),
  });
}

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.manage",
    status: 201,
    parse: async (incoming) => {
      const parsed = fulfillmentLocationInput.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid fulfillment location", 422);
      return parsed.data;
    },
    run: async (value, { database, context: { actor, shop } }) => createAdminFulfillmentLocation(database, { actor, shop: { id: shop.shopId } }, value),
  });
}

export async function PATCH(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.manage",
    parse: async (incoming) => {
      const body = await parseJson<{ id?: string } & Partial<z.infer<typeof fulfillmentLocationInput>>>(incoming);
      if (!body.id) throw new DomainError("VALIDATION_ERROR", "Location id is required", 422);
      const parsed = fulfillmentLocationInput.partial().safeParse(body);
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid fulfillment location", 422);
      return { id: body.id, values: parsed.data };
    },
    run: async (value, { database, context: { actor, shop } }) => updateAdminFulfillmentLocation(database, { actor, shop: { id: shop.shopId } }, value),
  });
}

export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.manage",
    parse: async (incoming) => {
      const id = new URL(incoming.url).searchParams.get("id");
      if (!id) throw new DomainError("VALIDATION_ERROR", "Location id is required", 422);
      return id;
    },
    run: async (id, { database, context: { actor, shop } }) => deleteAdminFulfillmentLocation(database, { actor, shop: { id: shop.shopId } }, id),
  });
}

