import { z } from "zod";
import { listAdminOrderDays } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute } from "../../../module";

export const runtime = "nodejs";

const query = z.object({
  from: z.iso.date(),
  days: z.coerce.number().int().min(1).max(14).default(7),
  orderId: z.string().min(1).optional(),
});

/** The litres left per product and day, for the order form (#947). With `orderId` it answers for a change to that order. */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: new URL(request.url).searchParams.has("orderId") ? "orders.update" : "orders.create",
    parse: async (incoming) => {
      const parsed = query.safeParse(Object.fromEntries(new URL(incoming.url).searchParams));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid days");
      return parsed.data;
    },
    run: async (input, { database, context }) => listAdminOrderDays(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}
