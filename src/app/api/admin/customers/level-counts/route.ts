import { z } from "zod";
import { getAdminCustomerLevelCounts } from "@/domain/admin-customer-actions";
import { fromZodError } from "@/domain/errors";
import { customerLevelsSchema } from "@/app/api/admin/shop-settings/schema";
import { assertAdminPermission, executeAdminRoute } from "../../module";

export const runtime = "nodejs";

/** An address has only text: `periodMonths=all` is all time, null in the settings. */
const query = z.object({
  periodMonths: z.string().transform((value) => value === "all" ? null : Number(value)),
  vipMinOrders: z.coerce.number(), vipMinVolumeMl: z.coerce.number(), regularMinOrders: z.coerce.number(),
}).pipe(customerLevelsSchema);

export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "settings.operational",
    parse: async () => {
      const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid rule for customer levels");
      return parsed.data;
    },
    authorize: async (_input, { context }) => assertAdminPermission(context, "customers.read"),
    run: async (rule, { database, context }) => getAdminCustomerLevelCounts(database, { actor: context.actor, shop: { id: context.shop.shopId } }, rule),
  });
}
