import { z } from "zod";
import { answerAdminOrderCustomer } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

const id = z.string().trim().min(1).max(100);
const command = z.object({
  expectedVersion: z.number().int().positive(),
  answer: z.discriminatedUnion("answer", [
    z.object({ answer: z.enum(["CUSTOMER", "SHARED", "NEW_OWNER"]), customerId: id, version: z.number().int().positive() }),
    z.object({ answer: z.literal("NEW_CUSTOMER"), customerIds: z.array(id).max(200) }),
  ]),
});

/** Staff answer who a website order is for (#1177). It belongs to confirming the order, so it needs the same right. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.transition",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid answer about the customer");
      return { ...parsed.data, orderId: (await params).id };
    },
    // Sharing a number and a new owner change a saved customer.
    authorize: async ({ answer: { answer } }, { context }) => { if (answer === "SHARED" || answer === "NEW_OWNER") await assertAdminPermission(context, "customers.write"); },
    run: (input, { database, context }) => answerAdminOrderCustomer(database, { actor: context.actor, shop: { id: context.shop.shopId } }, input),
  });
}
