import { deleteOldPurchases, listOldPurchases } from "@/domain/berry-purchases";
import { executeAdminRoute, parseJson } from "../../module";
import { deleteOldPurchasesCommand, parseWith } from "../schema";

export const runtime = "nodejs";

/** The purchases the privacy notice says must be deleted by now, counted by year (#1191). */
export async function GET(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async () => undefined,
    run: async (_input, { database, context: { actor, shop } }) => listOldPurchases(database, { actor, shop: { id: shop.shopId } }),
  });
}

/** Deletes them for good, when they are still as many as the person saw. */
export async function DELETE(request: Request) {
  return executeAdminRoute(request, {
    permission: "picking.pay",
    parse: async (incoming) => parseWith(deleteOldPurchasesCommand, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => deleteOldPurchases(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
