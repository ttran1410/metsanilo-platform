import { listAdminPaymentMethods, setAdminPaymentMethod } from "@/domain/admin-payment-method-actions";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "@/app/api/admin/module";
import { paymentMethodCommand } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.read",
    parse: async () => undefined,
    run: async (_input, { database, context }) => listAdminPaymentMethods(database, { actor: context.actor, shop: { id: context.shop.shopId } }),
  });
}

export async function PUT(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async (input) => {
      const parsed = paymentMethodCommand.safeParse(await parseJson(input));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid payment method");
      return parsed.data;
    },
    run: (input, { database, context }) => {
      const { method, enabled, expectedUpdatedAt, ...details } = input;
      return setAdminPaymentMethod(database, { actor: context.actor, shop: { id: context.shop.shopId } }, method, enabled, details, expectedUpdatedAt);
    },
  });
}
