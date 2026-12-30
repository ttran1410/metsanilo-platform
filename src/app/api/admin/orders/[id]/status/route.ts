import { z } from "zod";
import { fromZodError } from "@/domain/errors";
import { transitionAdminOrder, visibleChangedOrder } from "@/domain/admin-order-actions";
import { CONTACT_CHANNELS } from "@/domain/order-transitions";
import { executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";

const command = z.object({
  status: z.enum(["CONFIRMED", "PICKING", "READY", "OUT_FOR_DELIVERY", "PICKED_UP", "DELIVERED", "CUSTOMER_DECLINED", "CANCELLED", "CANCELLED_BY_CUSTOMER", "REJECTED", "NO_SHOW", "REFUNDED"]),
  expectedVersion: z.number().int().positive(),
  reason: z.string().max(500).optional(),
  contactChannel: z.enum(CONTACT_CHANNELS).optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.transition",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Unable to update order status. Please check your inputs.");
      return parsed.data;
    },
    run: async (input, { database, context: { actor, shop } }) => {
      const actionContext = { actor, shop: { id: shop.shopId } };
      return visibleChangedOrder(database, actionContext, await transitionAdminOrder(database, actionContext, { orderId: (await params).id, ...input }));
    },
  });
}

