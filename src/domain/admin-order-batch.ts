import { DomainError } from "@/domain/errors";

export type AdminOrderBatchOperation = "archive" | "unarchive" | "delete";

export type AdminOrderBatchOutcome = {
  id: string;
  status: "succeeded" | "already_done" | "skipped" | "failed" | "not_processed";
  code?: string;
  reason?: string;
};

function classifySkip(operation: AdminOrderBatchOperation, error: DomainError) {
  if (operation === "archive" && error.code === "INVALID_TRANSITION") {
    return { code: error.code, reason: "Active in-flight orders cannot be archived." };
  }
  if (operation === "archive" && error.code === "PAYMENT_DUE") {
    return { code: error.code, reason: "Money is still owed. Take the payment first." };
  }
  if (operation === "archive" && error.code === "MONEY_TO_RETURN") {
    return { code: error.code, reason: "The customer paid too much. Return the extra money first." };
  }
  if (operation === "delete" && error.code === "PAYMENT_EXISTS") {
    return { code: error.code, reason: "The order was paid, so it stays in the sales. Cancel or archive it instead." };
  }
}

function domainFailureReason(operation: AdminOrderBatchOperation, code: string) {
  if (operation === "delete" && code === "VALIDATION_ERROR") return "The order number does not match this order.";
  return code === "NOT_FOUND"
    ? "The order is unavailable in this shop."
    : "This order could not be processed.";
}

export async function processAdminOrderBatch<T extends object>(
  operation: AdminOrderBatchOperation,
  ids: string[],
  processOrder: (id: string) => Promise<T>,
  alreadyDoneReason?: (result: T) => string,
): Promise<AdminOrderBatchOutcome[]> {
  const outcomes: AdminOrderBatchOutcome[] = [];

  for (const [index, id] of ids.entries()) {
    try {
      const result = await processOrder(id);
      const alreadyInRequestedState = "alreadyInRequestedState" in result && result.alreadyInRequestedState === true;
      outcomes.push(alreadyInRequestedState
        ? { id, status: "already_done", reason: alreadyDoneReason?.(result) ?? "Order was already in the requested state." }
        : { id, status: "succeeded" });
    } catch (error) {
      if (error instanceof DomainError && error.status < 500) {
        const skip = classifySkip(operation, error);
        outcomes.push(skip
          ? { id, status: "skipped", code: skip.code, reason: skip.reason }
          : { id, status: "failed", code: error.code, reason: domainFailureReason(operation, error.code) });
        continue;
      }

      outcomes.push({
        id,
        status: "failed",
        code: "INTERNAL_ERROR",
        reason: "Processing stopped after an unexpected failure.",
      });
      outcomes.push(...ids.slice(index + 1).map((remainingId) => ({
        id: remainingId,
        status: "not_processed" as const,
        reason: "Not processed because the batch stopped after an unexpected failure.",
      })));
      break;
    }
  }

  return outcomes;
}

export function summarizeAdminOrderBatch(outcomes: AdminOrderBatchOutcome[]) {
  return {
    succeededCount: outcomes.filter((outcome) => outcome.status === "succeeded").length,
    alreadyDoneCount: outcomes.filter((outcome) => outcome.status === "already_done").length,
    skippedCount: outcomes.filter((outcome) => outcome.status === "skipped").length,
    failedCount: outcomes.filter((outcome) => outcome.status === "failed").length,
    notProcessedCount: outcomes.filter((outcome) => outcome.status === "not_processed").length,
  };
}