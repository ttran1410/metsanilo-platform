import { z } from "zod";
import { checkAdminOrderCustomer } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../../module";
import { customerAnswers } from "../../customer-answers";

export const runtime = "nodejs";

const text = z.string().trim().max(200);
const command = z.object({ name: text, mobile: text.optional(), email: text.optional(), facebookProfile: text.optional(), customerId: z.string().min(1).max(100).optional(), answers: customerAnswers, past: z.boolean() });

/** The question about the customer that saving a new or past order would ask (#1176). Saves nothing; a POST keeps names and numbers out of the address. */
export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.create",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid customer check");
      return parsed.data;
    },
    run: async (input, { database, context }) => checkAdminOrderCustomer(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}
