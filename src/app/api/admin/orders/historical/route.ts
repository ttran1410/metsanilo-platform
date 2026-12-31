import { z } from "zod";
import { visibleChangedOrder } from "@/domain/admin-order-actions";
import { createAdminHistoricalOrder } from "@/domain/admin-order-operations-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { assertMayAnswer, customerAnswers } from "../customer-answers";

export const runtime = "nodejs";
// The domain checks the key, so a page opened before it was required gets the message to reload (#766).
const command = z.object({ idempotencyKey: z.string().trim().default(""), productId: z.string(), packageId: z.string(), quantity: z.number().int().min(1).max(100), fulfillmentDate: z.iso.date(), fulfillmentMethod: z.enum(["PICKUP", "DELIVERY"]), customerId: z.string().min(1).optional(), customerAnswers, customerName: z.string(), mobile: z.string().optional(), email: z.string().optional(), facebookProfile: z.string().optional(), streetAddress: z.string().optional(), postalCode: z.string().optional(), city: z.string().optional(), itemSubtotalCents: z.number().int().nonnegative().optional(), deliveryFeeCents: z.number().int().nonnegative().optional(), completedStatus: z.enum(["PICKED_UP", "DELIVERED"]), completedAt: z.iso.datetime({ offset: true }), source: z.enum(["PHONE", "SMS", "WHATSAPP", "FACEBOOK", "WEBSITE", "OTHER"]), reason: z.string().min(2), paymentAmountCents: z.number().int().positive().optional(), paymentMethod: z.enum(["CASH", "BANK_TRANSFER", "MOBILEPAY", "CARD", "OTHER"]).optional() });

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.create",
    status: 201,
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid historical order payload");
      return parsed.data;
    },
    authorize: async (input, { context }) => assertMayAnswer(context, input.customerAnswers),
    run: async (input, { database, context }) => {
      const actionContext = { actor: context.actor, shop: { id: context.shop.shopId } };
      return visibleChangedOrder(database, actionContext, await createAdminHistoricalOrder(database, actionContext, input));
    },
  });
}

