import { z } from "zod";
import { checkAdminOrderDay } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute } from "../../../module";

export const runtime = "nodejs";

const query = z.object({
  productId: z.string().min(1),
  packageId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(100),
  fulfillmentDate: z.iso.date(),
  orderId: z.string().min(1).optional(),
});

/** The season, litres left and any refusal of a day, before a new order (#825) or, with `orderId`, a change to one (#920) is saved. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: new URL(request.url).searchParams.has("orderId") ? "orders.update" : "orders.create",
    parse: async (incoming) => {
      const parsed = query.safeParse(Object.fromEntries(new URL(incoming.url).searchParams));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid day check");
      return parsed.data;
    },
    run: async (input, { database, context }) => checkAdminOrderDay(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}
