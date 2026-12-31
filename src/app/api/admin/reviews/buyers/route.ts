import { z } from "zod";
import { searchAdminReviewBuyers } from "@/domain/admin-review-actions";
import { fromZodError } from "@/domain/errors";
import { assertAdminPermission, executeAdminRoute } from "../../module";

export const runtime = "nodejs";

const querySchema = z.object({ q: z.string().max(160) });

/** The orders and customers a review can belong to. It names both, so it needs both permissions (#1216). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permissions: ["reviews.create", "reviews.moderate"],
    parse: async () => {
      const parsed = querySchema.safeParse({ q: new URL(request.url).searchParams.get("q") ?? undefined });
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid buyer search");
      return parsed.data;
    },
    authorize: async (_input, { context }) => {
      await assertAdminPermission(context, "orders.read");
      await assertAdminPermission(context, "customers.read");
    },
    run: async ({ q }, { database, context }) => searchAdminReviewBuyers(database, { actor: context.actor, shop: { id: context.shop.shopId } }, q),
  });
}
