import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";
import { planAdminAvailabilityBatch } from "@/domain/admin-availability-actions";
import { fromZodError } from "@/domain/errors";
import { availabilityPlanBatchCommandSchema } from "../schema";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "availability.write",
    parse: async (incoming) => {
      const parsed = availabilityPlanBatchCommandSchema.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid availability plan batch");
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      if (input.plans.some((plan) => plan.manualSoldOut !== undefined)) {
        await assertAdminPermission(context, "availability.sold_out");
      }
    },
    run: async (input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      return planAdminAvailabilityBatch(database, actionContext, input);
    },
  });
}
