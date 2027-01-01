import { z } from "zod";
import { keepAdminOrder, visibleChangedOrder } from "@/domain/admin-order-actions";
import { fromZodError } from "@/domain/errors";
import { CONTACT_CHANNELS } from "@/domain/order-transitions";
import { executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";

const command = z.object({ expectedVersion: z.number().int().positive(), contactChannel: z.enum(CONTACT_CHANNELS).optional() }).strict();

/** Keeps an order that the customer asked to cancel (#1221). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.transition",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Unable to keep the order. Please check your inputs.");
      return parsed.data;
    },
    run: async (input, { database, context: { actor, shop } }) => {
      const actionContext = { actor, shop: { id: shop.shopId } };
      return visibleChangedOrder(database, actionContext, await keepAdminOrder(database, actionContext, { orderId: (await params).id, ...input }));
    },
  });
}
