import { deleteAdminPaymentMethod, setAdminPaymentMethod } from "@/domain/admin-payment-method-actions";
import { PAYMENT_METHODS } from "@/domain/payment-methods";
import { DomainError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { paymentMethodCommand } from "../schema";

export async function PUT(request: Request, { params }: { params: Promise<{ method: string }> }) {
  const { method } = await params;
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async (incoming) => {
      const parsed = paymentMethodCommand.safeParse({ ...await parseJson<Record<string, unknown>>(incoming), method });
      if (!parsed.success) throw new DomainError("VALIDATION_ERROR", "Invalid payment method", 422);
      return parsed.data;
    },
    run: (input, { database, context }) => {
      const { method: paymentMethod, enabled, ...extra } = input;
      return setAdminPaymentMethod(database, { actor: context.actor, shop: { id: context.shop.shopId } }, paymentMethod, enabled, extra);
    },
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ method: string }> }) {
  const { method } = await params;
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async () => {
      if (!(PAYMENT_METHODS as readonly string[]).includes(method)) throw new DomainError("VALIDATION_ERROR", "Unknown payment method", 422);
      return method;
    },
    run: (paymentMethod, { database, context }) => deleteAdminPaymentMethod(database, { actor: context.actor, shop: { id: context.shop.shopId } }, paymentMethod),
  });
}
