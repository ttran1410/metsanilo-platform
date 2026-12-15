import { z } from "zod";
import { archiveAdminOrder, unarchiveAdminOrder } from "@/domain/admin-order-actions";
import { processAdminOrderBatch, summarizeAdminOrderBatch } from "@/domain/admin-order-batch";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { batchOrderIdsSchema } from "../batch-utils";

export const runtime = "nodejs";

const command = z.object({
  ids: batchOrderIdsSchema,
  action: z.enum(["archive", "unarchive"]).optional().default("archive"),
}).strict();

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.archive",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid batch archive command");
      return parsed.data;
    },
    run: async ({ ids, action }, { database, context: { actor, shop } }) => {
      const outcomes = await processAdminOrderBatch(
        action,
        ids,
        (id) => action === "unarchive"
          ? unarchiveAdminOrder(database, { actor, shop: { id: shop.shopId } }, id)
          : archiveAdminOrder(database, { actor, shop: { id: shop.shopId } }, id),
        () => action === "archive" ? "Order is already archived." : "Order is already unarchived.",
      );
      const completed = outcomes.filter((outcome) => outcome.status === "succeeded" || outcome.status === "already_done");
      const skippedActive = outcomes.filter((outcome) => outcome.status === "skipped" && outcome.code === "INVALID_TRANSITION");
      return {
        action,
        ...summarizeAdminOrderBatch(outcomes),
        outcomes,
        processedCount: completed.length,
        processedIds: completed.map((outcome) => outcome.id),
        skippedActiveCount: skippedActive.length,
        skippedActiveIds: skippedActive.map((outcome) => outcome.id),
      };
    },
  });
}

