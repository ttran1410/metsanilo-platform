import { linkOrder, ordersToLink, unlinkOrder } from "@/domain/inbox/conversation-orders";
import { assertAdminPermission, executeAdminRoute, parseJson, type AdminExecutionContext } from "../../../../module";
import { inboxContext, linkOrderSchema, parseWith, unlinkOrderSchema } from "../../../schema";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };
const mayReadOrders = (_input: unknown, { context }: { context: AdminExecutionContext }) => assertAdminPermission(context, "orders.read");

/** Orders with the visitor's number, to choose from. None without `customers.read`. */
export async function GET(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async () => (await params).id,
    authorize: mayReadOrders,
    run: async (id, { database, context }) => {
      const { context: inbox, rights } = await inboxContext(database, context);
      return ordersToLink(database, inbox, id, rights.canReadCustomers);
    },
  });
}

/** Shows an order beside the conversation. Nothing in the order changes. */
export async function POST(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(linkOrderSchema, await parseJson<unknown>(incoming)) }),
    authorize: mayReadOrders,
    run: async ({ id, input }, { database, context: { actor, shop } }) => linkOrder(database, { actor, shop: { id: shop.shopId } }, id, input),
  });
}

export async function DELETE(request: Request, { params }: Params) {
  return executeAdminRoute(request, {
    permission: "inbox.reply",
    parse: async (incoming) => ({ id: (await params).id, input: parseWith(unlinkOrderSchema, await parseJson<unknown>(incoming)) }),
    authorize: mayReadOrders,
    run: async ({ id, input }, { database, context: { actor, shop } }) => {
      await unlinkOrder(database, { actor, shop: { id: shop.shopId } }, id, input.orderId);
      return null;
    },
  });
}
