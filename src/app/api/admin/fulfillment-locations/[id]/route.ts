import { deleteAdminFulfillmentLocation, updateAdminFulfillmentLocation } from "@/domain/admin-fulfillment-actions";
import { DomainError, fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { fulfillmentLocationUpdate } from "../schema";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.manage",
    parse: async (incoming) => {
      if (!id) throw new DomainError("VALIDATION_ERROR", "Location id is required", 422);
      const parsed = fulfillmentLocationUpdate.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid fulfillment location");
      const { expectedUpdatedAt, ...values } = parsed.data;
      return { id, values, expectedUpdatedAt };
    },
    run: async (input, { database, context: { actor, shop } }) => updateAdminFulfillmentLocation(database, { actor, shop: { id: shop.shopId } }, input),
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return executeAdminRoute(request, {
    permission: "settings.fulfillment.manage",
    parse: async () => {
      if (!id) throw new DomainError("VALIDATION_ERROR", "Location id is required", 422);
      return id;
    },
    run: async (locationId, { database, context: { actor, shop } }) => deleteAdminFulfillmentLocation(database, { actor, shop: { id: shop.shopId } }, locationId),
  });
}
