"use client";

import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { OrderStatus } from "@/domain/order-transitions";
import { AdminRequestError } from "@/app/admin/shared/admin-response";
import type { AdminOrder } from "../types/admin-order";
import { transitionOrder } from "./order-admin-actions";
import { createBatchNotice, type BatchOutcome, type BulkActionNotice } from "./use-order-bulk-action-controller";

/**
 * Moves each pending order to the target status, one request per order. Like batch archive, it continues past
 * expected rejections (4xx, such as a stale version or an illegal transition) and stops at an unexpected failure,
 * marking the rest not processed. Only moved orders leave the selection, and the list refreshes if any moved.
 */
export function useOrderBulkTransitionController({ pending, reason, onSelectedChange, onPendingClear, onTransitioningChange, onBatchResult, refresh }: { pending: { target: OrderStatus; orders: AdminOrder[] } | null; reason: string; onSelectedChange: Dispatch<SetStateAction<string[]>>; onPendingClear: () => void; onTransitioningChange: (value: boolean) => void; onBatchResult: (result: BulkActionNotice) => void; refresh: () => Promise<void> }) {
  return useCallback(async () => {
    if (!pending) return;
    onTransitioningChange(true);
    const outcomes: BatchOutcome[] = [];
    for (const [index, order] of pending.orders.entries()) {
      const reference = order.publicReference;
      try {
        await transitionOrder({ orderId: order.id, status: pending.target, expectedVersion: order.version, reason }, { announce: false });
        outcomes.push({ id: order.id, reference, status: "succeeded" });
      } catch (error) {
        if (error instanceof AdminRequestError && error.status < 500) {
          outcomes.push({ id: order.id, reference, status: "failed", reason: error.message });
          continue;
        }
        outcomes.push({ id: order.id, reference, status: "failed", reason: "Processing stopped after an unexpected failure." });
        outcomes.push(...pending.orders.slice(index + 1).map((remaining) => ({
          id: remaining.id,
          reference: remaining.publicReference,
          status: "not_processed" as const,
          reason: "Not processed because the batch stopped after an unexpected failure.",
        })));
        break;
      }
    }

    const moved = new Set(outcomes.filter((outcome) => outcome.status === "succeeded").map((outcome) => outcome.id));
    onSelectedChange((currentSelected) => currentSelected.filter((id) => !moved.has(id)));
    onPendingClear();
    onTransitioningChange(false);
    const notice = createBatchNotice("transition", outcomes);
    onBatchResult({ ...notice, summary: `Move to ${pending.target.replaceAll("_", " ")}: ${notice.summary}` });
    if (moved.size > 0) {
      window.dispatchEvent(new Event("metsanilo:orders-refreshed"));
      await refresh();
    }
  }, [onBatchResult, onPendingClear, onSelectedChange, onTransitioningChange, pending, reason, refresh]);
}
