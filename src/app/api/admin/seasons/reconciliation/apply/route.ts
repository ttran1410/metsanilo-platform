import { z } from "zod";
import { executeAdminRoute, parseJson } from "../../../module";
import { applyAdminSeasonReconciliation } from "@/domain/admin-season-actions";
import { RECONCILIATION_BATCH_SIZE } from "@/domain/season-reconciliation";
import { expectedVersionSchema, parseWith } from "../../schema";

export const runtime = "nodejs";

const id = z.string().min(1);
const applySchema = z.strictObject({
  reason: z.string().trim().min(2).max(500),
  choices: z.array(z.union([
    z.strictObject({ orderId: id, expectedVersion: expectedVersionSchema, assignmentId: id, assignmentVersion: expectedVersionSchema }),
    z.strictObject({ orderId: id, expectedVersion: expectedVersionSchema, assignmentId: z.null() }),
  ])).min(1).max(RECONCILIATION_BATCH_SIZE),
});

/** Links reviewed orders to harvests, or removes links (`assignmentId: null`), all or nothing. Safe to retry. */
export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.season_link",
    parse: async (incoming) => parseWith(applySchema, await parseJson<unknown>(incoming)),
    run: async (input, { database, context: { actor, shop } }) => applyAdminSeasonReconciliation(database, { actor, shop: { id: shop.shopId } }, input),
  });
}
