import { z } from "zod";
import { deleteAdminOrder } from "@/domain/admin-order-actions";
import { processAdminOrderBatch, summarizeAdminOrderBatch } from "@/domain/admin-order-batch";
import { fromZodError } from "@/domain/errors";
import { executeAdminRoute, parseJson } from "../../module";
import { batchOrderIdsSchema, deletionReasonSchema, orderNumberSchema } from "../batch-utils";

export const runtime = "nodejs";

const command = z.object({
  orders: z.array(z.object({ id: z.string(), publicReference: orderNumberSchema }).strict()).superRefine((orders, check) => {
    const ids = batchOrderIdsSchema.safeParse(orders.map(({ id }) => id));
    for (const issue of ids.error?.issues ?? []) check.addIssue({ code: "custom", message: issue.message });
  }),
  reason: deletionReasonSchema,
}).strict();

export async function POST(request: Request) {
  return executeAdminRoute(request, {
    permission: "orders.delete",
    parse: async (incoming) => {
      const parsed = command.safeParse(await parseJson<unknown>(incoming));
      if (!parsed.success) throw fromZodError(parsed.error, "Invalid batch delete command");
      return parsed.data;
    },
    run: async ({ orders, reason }, { database, context: { actor, shop } }) => {
      const numbers = new Map(orders.map(({ id, publicReference }) => [id, publicReference]));
      const outcomes = await processAdminOrderBatch(
        "delete",
        orders.map(({ id }) => id),
        (id) => deleteAdminOrder(database, { actor, shop: { id: shop.shopId } }, { orderId: id, publicReference: numbers.get(id)!, reason }),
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

