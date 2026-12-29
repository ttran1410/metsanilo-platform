import { z } from "zod";
import { handOverAdminOrder, visibleChangedOrder } from "@/domain/admin-order-actions";
import { fromZodError } from "@/domain/errors";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";
const command = z.object({
  expectedVersion: z.number().int().positive(),
  // The domain checks its length, with the same message as a payment.
  idempotencyKey: z.string().default(""),
  /** Left out for "Hand over, pay later". */
  payment: z.object({
    amountCents: z.number().int().positive(),
    method: z.enum(["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"]),
    reference: z.string().max(200).optional(),
  }).strict().optional(),
}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "orders.transition",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid handover");
      return parsed.data;
    },
    authorize: async (input, { context }) => {
      if (input.payment) await assertAdminPermission(context, "orders.payment.write");
    },
    run: async (input, { database, context: { actor, shop } }) => {
      const actionContext = { actor, shop: { id: shop.shopId } };
      const { order, payment } = await handOverAdminOrder(database, actionContext, { orderId: (await params).id, ...input });
      return { order: await visibleChangedOrder(database, actionContext, order), payment };
    },
  });
}
