import { z } from "zod";
import { visibleChangedOrder } from "@/domain/admin-order-actions";
import { fromZodError } from "@/domain/errors";
import { changeOrderCustomer } from "@/domain/order-customer-change";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";
const command = z.object({ expectedVersion: z.number().int().positive(), customerId: z.string().trim().min(1).max(100), writeDetails: z.boolean() });

/** Gives the order to another saved customer (#1178). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.update",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Choose a saved customer");
      return parsed.data;
    },
    // The order can get the customer's name and number, which not everybody may see.
    authorize: (_input, { context }) => assertAdminPermission(context, "customers.read"),
    run: async (input, { database, context: { actor, shop } }) => {
      const actionContext = { actor, shop: { id: shop.shopId } };
      return visibleChangedOrder(database, actionContext, await changeOrderCustomer(database, actionContext, { ...input, orderId: (await params).id }));
    },
  });
}
