import { z } from "zod";
import { getOrMakeAdminOrderLink, turnOffAdminOrderLink } from "@/domain/admin-order-actions";
import { fromZodError } from "@/domain/errors";
import { assertAdminPermission, executeAdminRoute, parseJson } from "../../../module";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string }> };
const command = z.object({ askForReview: z.boolean().default(false) }).strict();

/** The customer's private link to the order (#1217): gives the one there is, or makes it. Safe to repeat. */
export async function POST(request: Request, { params }: RouteContext) {
  return executeAdminRoute(request, {
    permission: "orders.update",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid link request");
      return parsed.data;
    },
    authorize: async ({ askForReview }, { context }) => {
      if (askForReview) await assertAdminPermission(context, "reviews.create");
    },
    run: async ({ askForReview }, { database, context: { actor, shop } }) =>
      getOrMakeAdminOrderLink(database, { actor, shop: { id: shop.shopId } }, { orderId: (await params).id, askForReview }),
  });
}

/** Turns the link off. Safe to repeat. */
export async function DELETE(request: Request, { params }: RouteContext) {
  return executeAdminRoute(request, {
    permission: "orders.update",
    run: async (_input, { database, context: { actor, shop } }) => turnOffAdminOrderLink(database, { actor, shop: { id: shop.shopId } }, (await params).id),
  });
}
