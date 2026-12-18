import { z } from "zod";
import { fromZodError } from "@/domain/errors";
import { resolveOrderCustomerIdentity } from "@/domain/order-customer-identity-review";
import { executeAdminRoute, parseJson } from "../../../module";

const command = z.object({
  customerId: z.string().trim().min(1),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return executeAdminRoute(request, {
    permission: "customers.identity.resolve",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid identity resolution");
      return { ...parsed.data, orderId: (await params).id };
    },
    run: async (input, { database, context }) => resolveOrderCustomerIdentity(database, {
      actor: context.actor, shop: { id: context.shop.shopId },
    }, input),
  });
}
