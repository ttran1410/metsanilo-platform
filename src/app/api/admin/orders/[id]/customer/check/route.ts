import { z } from "zod";
import { checkEditedOrderCustomer } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../../../module";
import { customerAnswers } from "../../../customer-answers";

export const runtime = "nodejs";

const text = z.string().trim().max(200).nullable().optional();
const command = z.object({ customerName: z.string().trim().min(2).max(120).optional(), mobile: text, email: text, facebookProfile: text, customerId: z.string().min(1).max(100).nullable().optional(), answers: customerAnswers });

/** The question about the customer that saving this edited order would ask (#1178). Saves nothing; a POST keeps names and numbers out of the address. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.update",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid customer check");
      return parsed.data;
    },
    run: async (input, { database, context }) => checkEditedOrderCustomer(database, { actor: context.actor, shop: { id: context.shop.shopId } }, { ...input, orderId: (await params).id }),
  });
}
