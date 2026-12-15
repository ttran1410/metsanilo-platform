import { z } from "zod";
import { deleteAdminOrder } from "@/domain/admin-order-actions";
import { processAdminOrderBatch, summarizeAdminOrderBatch } from "@/domain/admin-order-batch";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { batchOrderIdsSchema } from "../batch-utils";

export const runtime = "nodejs";

const command = z.object({ ids: batchOrderIdsSchema }).strict();

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.delete",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid batch delete command");
      return parsed.data;
    },
    run: async ({ ids }, { database, context: { actor, shop } }) => {
      const outcomes = await processAdminOrderBatch(
        "delete",
        ids,
        (id) => deleteAdminOrder(database, { actor, shop: { id: shop.shopId } }, id),
      );
      const deleted = outcomes.filter((outcome) => outcome.status === "succeeded");
      const skippedPaid = outcomes.filter((outcome) => outcome.status === "skipped" && outcome.code === "PAYMENT_EXISTS");
      return {
        ...summarizeAdminOrderBatch(outcomes),
        outcomes,
        deletedCount: deleted.length,
        deletedIds: deleted.map((outcome) => outcome.id),
        skippedPaidCount: skippedPaid.length,
        skippedPaidIds: skippedPaid.map((outcome) => outcome.id),
      };
    },
  });
}

