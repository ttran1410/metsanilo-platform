import { assertAdminPermission, executeAdminRoute, parseJson } from "../../module";
import { availabilityPlanCommandSchema } from "./schema";
import { planAdminAvailability, previewAdminAvailabilityPlan } from "@/domain/admin-availability-actions";
import { DomainError } from "@/domain/errors";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "availability.write",
    parse: async (incoming) => {
      const parsed = availabilityPlanCommandSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid availability plan", 422);
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      if (input.manualSoldOut !== undefined) await assertAdminPermission(context, "availability.sold_out");
    },
    run: async (input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      return input.preview
        ? previewAdminAvailabilityPlan(database, actionContext, input)
        : planAdminAvailability(database, actionContext, input);
    },
  });
}
