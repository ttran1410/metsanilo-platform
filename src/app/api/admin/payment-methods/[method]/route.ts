import { setAdminPaymentMethod } from "@/domain/admin-payment-method-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { paymentMethodCommand } from "../schema";

export async function PUT(request: Request, { params }: { params: Promise<{ method: string }> }) {
  const { method } = await params;
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async (incoming) => {
      const parsed = paymentMethodCommand.safeParse({ ...await parseJson<Record<string, unknown>>(incoming), method });
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid payment method");
      return parsed.data;
    },
    run: (input, { database, context }) => {
      const { method: paymentMethod, enabled, expectedUpdatedAt, ...details } = input;
      return setAdminPaymentMethod(database, { actor: context.actor, shop: { id: context.shop.shopId } }, paymentMethod, enabled, details, expectedUpdatedAt);
    },
  });
}
